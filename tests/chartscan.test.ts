import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import {
  UserStore,
  hasPermission,
  signSessionToken,
  verifyPassword,
  verifySessionToken,
} from '../src/chartscan/auth';
import { DocumentClassifier } from '../src/chartscan/classifier';
import { DEMO_ITEMS } from '../src/chartscan/demoItems';
import {
  buildAuditCsv,
  buildBatchCsv,
  buildIndexedCsv,
  buildQuarantineCsv,
} from '../src/chartscan/exporter';
import { AutoIndexer } from '../src/chartscan/indexer';
import { ProcessingJobQueue, validateUploadBuffer } from '../src/chartscan/ingestion';
import { DocumentType, ScanQuality } from '../src/chartscan/models';
import { validateAIAnalysisPayload } from '../src/chartscan/aiIntelligence';
import {
  WebhookStore,
  getStorageBackendStatus,
  signWebhookPayload,
  toHl7MdmMessage,
  validateWebhookUrl,
} from '../src/chartscan/integrations';
import { OCRProviderRegistry } from '../src/chartscan/ocrProvider';
import { ChartScanPipeline } from '../src/chartscan/pipeline';
import { ScanQAEngine } from '../src/chartscan/qaEngine';
import { csvEscape } from '../src/chartscan/audit';
import {
  createWorkspaceBackup,
  listWorkspaceBackups,
  verifyWorkspaceBackup,
} from '../src/chartscan/backup';
import { LocalJsonVersionRepository } from '../src/chartscan/repository';
import { RuntimeMetrics, SlidingWindowRateLimiter } from '../src/chartscan/security';

function withTempDir(fn: (dir: string) => void) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'chartscan-test-'));
  try {
    fn(dir);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

test('classify progress note', () => {
  const clf = new DocumentClassifier();
  const [dtype, conf] = clf.classify('PROGRESS NOTE\nMRN: 12345\nPatient is stable. SOAP note complete.');
  assert.equal(dtype, DocumentType.PROGRESS_NOTE);
  assert.ok(conf >= 0.65);
});

test('classify discharge summary', () => {
  const clf = new DocumentClassifier();
  const [dtype, conf] = clf.classify('DISCHARGE SUMMARY\nHospital course was uncomplicated.');
  assert.equal(dtype, DocumentType.DISCHARGE_SUMMARY);
  assert.ok(conf >= 0.65);
});

test('classify unknown', () => {
  const clf = new DocumentClassifier();
  const [dtype] = clf.classify('Random text with no clinical headers at all.');
  assert.equal(dtype, DocumentType.UNKNOWN);
});

test('extract patient id', () => {
  const clf = new DocumentClassifier();
  assert.equal(clf.extractPatientId('Medical Record Number: MRN-4829103\nSome notes.'), 'MRN-4829103');
});

test('extract date us', () => {
  const clf = new DocumentClassifier();
  assert.equal(clf.extractDocumentDate('Date: 03/15/2024\nNotes follow.'), '2024-03-15');
});

test('qa pass good scan', () => {
  const engine = new ScanQAEngine();
  const res = engine.evaluate(
    'Progress note with adequate content for testing quality gates.',
    { sharpness: 70, contrast: 45, brightness: 55, skew_degrees: 1.0, page_coverage: 0.85 },
    80
  );
  assert.equal(res.status, ScanQuality.PASS);
  assert.equal(res.metrics.ocr_confidence, 80);
});

test('qa fail blurry', () => {
  const engine = new ScanQAEngine();
  const res = engine.evaluate(
    'bad',
    { sharpness: 10, contrast: 5, brightness: 10, skew_degrees: 12, page_coverage: 0.2 },
    20
  );
  assert.equal(res.status, ScanQuality.FAIL);
  const codes = new Set(res.findings.map((f) => f.code));
  assert.ok(codes.has('QA_SHARPNESS_LOW'));
  assert.ok(codes.has('QA_NEARLY_BLANK') || codes.has('QA_OCR_CONFIDENCE_LOW'));
});

test('qa warning skew', () => {
  const engine = new ScanQAEngine();
  const res = engine.evaluate(
    'A reasonably long clinical note that should pass most gates except skew.',
    { sharpness: 70, contrast: 40, brightness: 50, skew_degrees: 7.0, page_coverage: 0.85 },
    75
  );
  assert.ok(res.status === ScanQuality.WARNING || res.status === ScanQuality.FAIL);
  assert.ok(res.findings.some((f) => f.code === 'QA_SKEW_HIGH'));
});

test('indexer barcode deterministic and matches Python output', () => {
  const b1 = AutoIndexer.generateBarcode('a.txt', 'P1', DocumentType.PROGRESS_NOTE);
  const b2 = AutoIndexer.generateBarcode('a.txt', 'P1', DocumentType.PROGRESS_NOTE);
  assert.equal(b1, b2);
  assert.ok(b1.startsWith('CD-'));
  const demoBarcode = AutoIndexer.generateBarcode(
    'progress_note_good.txt',
    'MRN-4829103',
    DocumentType.PROGRESS_NOTE
  );
  assert.equal(demoBarcode, 'CD-348CE86E6C46');
});

test('indexer validation requires patient', () => {
  const idx = new AutoIndexer();
  const rec = idx.buildRecord({
    source_file: 'x.txt',
    document_type: DocumentType.PROGRESS_NOTE,
    classification_confidence: 0.9,
    quality_status: ScanQuality.PASS,
    patient_id: null,
  });
  const errors = idx.validateForIndex(rec);
  assert.ok(errors.some((e) => e.toLowerCase().includes('patient_id')));
});

test('pipeline indexes good document', () => {
  withTempDir((dir) => {
    const pipe = new ChartScanPipeline(undefined, dir);
    const report = pipe.processDocument({
      file: 'good_progress.txt',
      text: 'PROGRESS NOTE\nMRN: MRN-999001\nDate: 05/01/2024\nPatient is recovering well. Continue plan of care.',
      metrics: { sharpness: 75, contrast: 50, brightness: 55, skew_degrees: 0.5, page_coverage: 0.9 },
      ocr_confidence: 90,
    });
    assert.equal(report.action, 'INDEXED');
    assert.equal(report.classification, DocumentType.PROGRESS_NOTE);
    assert.equal(report.extracted_patient_id, 'MRN-999001');
    assert.ok(report.index_record);
    assert.ok(fs.existsSync(path.join(dir, 'indexed', 'good_progress_index.json')));
  });
});

test('pipeline quarantines bad scan after retries', () => {
  withTempDir((dir) => {
    const pipe = new ChartScanPipeline(undefined, dir);
    const batch = pipe.processBatch([
      {
        file: 'bad_scan.txt',
        text: 'xx',
        metrics: { sharpness: 5, contrast: 5, brightness: 5, skew_degrees: 20, page_coverage: 0.1 },
        ocr_confidence: 10,
      },
    ]);
    const report = batch.reports[0];
    assert.equal(report.action, 'QUARANTINED');
    assert.equal(report.quality_status, ScanQuality.QUARANTINE);
    assert.equal(report.retry_count, 2);
    assert.ok(fs.existsSync(path.join(dir, 'quarantine', 'bad_scan_qa.json')));
  });
});

test('pipeline demo batch matches expected metrics', () => {
  withTempDir((dir) => {
    const pipe = new ChartScanPipeline(undefined, dir);
    const batch = pipe.processBatch(DEMO_ITEMS);
    assert.equal(batch.total, 5);
    assert.equal(batch.passed, 3);
    assert.equal(batch.failed, 0);
    assert.equal(batch.quarantined, 2);
    assert.equal(batch.indexed, 3);
    assert.equal(batch.pass_rate, 0.6);
    assert.ok(fs.existsSync(path.join(dir, 'reports', `batch_${batch.batch_id}.json`)));
  });
});

test('extract date ISO YYYY-MM-DD', () => {
  const clf = new DocumentClassifier();
  assert.equal(clf.extractDocumentDate('Service Date: 2024-04-02\nDischarge summary.'), '2024-04-02');
});

test('remediate quarantined document promotes to indexed and removes stale quarantine', () => {
  withTempDir((dir) => {
    const pipe = new ChartScanPipeline(undefined, dir);
    const initial = pipe.processBatch([
      {
        file: 'missing_mrn.txt',
        text: 'Clinical note without header or identifier.',
        metrics: { sharpness: 72, contrast: 45, brightness: 52, skew_degrees: 0.5, page_coverage: 0.85 },
        ocr_confidence: 82,
      },
    ]);
    assert.equal(initial.reports[0].action, 'QUARANTINED');
    assert.ok(fs.existsSync(path.join(dir, 'quarantine', 'missing_mrn_qa.json')));

    const fixed = pipe.remediateDocument({
      file: 'missing_mrn.txt',
      text: 'Clinical note without header or identifier.',
      metrics: { sharpness: 72, contrast: 45, brightness: 52, skew_degrees: 0.5, page_coverage: 0.85 },
      ocr_confidence: 82,
      previous_retry_count: initial.reports[0].retry_count,
      override_patient_id: 'MRN-774411',
      override_document_type: 'PROGRESS_NOTE',
      override_document_date: '2024-04-02',
    });
    assert.equal(fixed.action, 'INDEXED');
    assert.equal(fixed.extracted_patient_id, 'MRN-774411');
    assert.equal(fixed.extracted_date, '2024-04-02');
    assert.ok(fixed.index_record?.barcode?.startsWith('CD-'));
    assert.ok(fs.existsSync(path.join(dir, 'indexed', 'missing_mrn_index.json')));
    assert.ok(!fs.existsSync(path.join(dir, 'quarantine', 'missing_mrn_qa.json')));
  });
});

test('classify expanded clinical document types', () => {
  const clf = new DocumentClassifier();
  const [edType] = clf.classify('EMERGENCY DEPARTMENT NOTE\nTriage note completed. MRN: 1001');
  const [pathType] = clf.classify('SURGICAL PATHOLOGY REPORT\nBiopsy report negative.');
  assert.equal(edType, DocumentType.ED_NOTE);
  assert.equal(pathType, DocumentType.PATHOLOGY_REPORT);
});

test('detect multi-page boundaries across mixed clinical packet', () => {
  const clf = new DocumentClassifier();
  const text =
    '--- Page 1 ---\nHISTORY AND PHYSICAL\nMRN: MRN-660120\nAdmission H&P.\n' +
    '--- Page 2 ---\nRADIOLOGY REPORT\nChest x-ray clear.\n' +
    '--- Page 3 ---\nCONSENT FORM\nInformed consent signed.';
  const res = clf.classifyDetailed(text);
  assert.equal(res.page_classifications.length, 3);
  assert.equal(res.page_classifications[0].document_type, DocumentType.H_AND_P);
  assert.equal(res.page_classifications[1].document_type, DocumentType.RADIOLOGY);
  assert.equal(res.page_classifications[1].boundary_start, true);
  assert.equal(res.page_classifications[2].document_type, DocumentType.CONSENT);
  assert.equal(res.page_classifications[2].boundary_start, true);
});

test('extract multi-field clinical metadata and detect conflicting MRNs', () => {
  const clf = new DocumentClassifier();
  const text =
    'EMERGENCY DEPARTMENT NOTE\n' +
    'Patient Name: Jane Doe\n' +
    'DOB: 04/12/1980\n' +
    'MRN: MRN-112233\n' +
    'Encounter ID: ENC-9901\n' +
    'Provider: Dr. R. Patel\n' +
    'Department: Emergency\n' +
    'Previous sheet listed Patient ID: PT-445566.';
  const meta = clf.extractClinicalMetadata(text);
  assert.equal(meta.patient_name?.value, 'Jane Doe');
  assert.equal(meta.dob?.value, '1980-04-12');
  assert.equal(meta.encounter_id?.value, 'ENC-9901');
  assert.equal(meta.provider_name?.value, 'Dr. R. Patel');
  assert.deepEqual(meta.conflicting_patient_ids.sort(), ['MRN-112233', 'PT-445566']);
});

test('qa engine marks missing image metrics unavailable and never hides errors behind score', () => {
  const engine = new ScanQAEngine();
  const res = engine.evaluate('Progress note text with adequate readable characters.');
  assert.equal(res.metric_sources.sharpness, 'unavailable');
  assert.equal(res.metrics.sharpness, undefined);
  assert.ok(res.findings.some((f) => f.code === 'QA_IMAGE_METRICS_UNAVAILABLE'));

  const failRes = engine.evaluate(
    'Progress note text with adequate readable characters and good length.',
    { sharpness: 10, contrast: 80, brightness: 55, skew_degrees: 0.2, page_coverage: 0.95 },
    96
  );
  assert.equal(failRes.status, ScanQuality.FAIL);
  assert.ok((failRes.quality_score ?? 0) > 60);
});

test('pipeline blocks conflicting patient IDs, flags duplicates, and writes audit trail', () => {
  withTempDir((dir) => {
    const pipe = new ChartScanPipeline(undefined, dir);

    const conflict = pipe.processDocument({
      file: 'conflict.txt',
      text: 'PROGRESS NOTE\nMRN: MRN-111\nOther Patient ID: PT-222\nStable patient note.',
      metrics: { sharpness: 75, contrast: 50, brightness: 54, skew_degrees: 0.5, page_coverage: 0.9 },
      ocr_confidence: 90,
    });
    assert.equal(conflict.action, 'QUARANTINED');
    assert.ok(conflict.findings.some((f) => f.code === 'INDEX_PATIENT_CONFLICT'));

    const first = pipe.processDocument({
      file: 'note_v1.txt',
      text: 'PROGRESS NOTE\nMRN: MRN-500\nDate: 2025-01-10\nPatient doing well today.',
      metrics: { sharpness: 75, contrast: 50, brightness: 54, skew_degrees: 0.5, page_coverage: 0.9 },
      ocr_confidence: 90,
    });
    const dup = pipe.processDocument({
      file: 'note_v2_dup.txt',
      text: 'PROGRESS NOTE\nMRN: MRN-500\nDate: 2025-01-10\nPatient doing well today.',
      metrics: { sharpness: 75, contrast: 50, brightness: 54, skew_degrees: 0.5, page_coverage: 0.9 },
      ocr_confidence: 90,
    });
    assert.equal(first.action, 'INDEXED');
    assert.equal(dup.duplicate_of, 'note_v1.txt');
    assert.ok(pipe.audit.readRecent(20).length >= 3);
  });
});

test('review decision and PHI redaction work as expected', async () => {
  const { maskIdentifier, redactPhiRecord } = await import('../src/chartscan/audit');
  assert.equal(maskIdentifier('MRN-4829103'), '*******9103');
  assert.equal(maskIdentifier('A1'), '****');

  withTempDir((dir) => {
    const pipe = new ChartScanPipeline(undefined, dir);
    const first = pipe.processDocument({
      file: 'needs_rescan.txt',
      text: 'Unknown clinical narrative without patient id.',
      metrics: { sharpness: 70, contrast: 45, brightness: 52, skew_degrees: 0.5, page_coverage: 0.85 },
      ocr_confidence: 80,
    });
    assert.equal(first.action, 'QUARANTINED');
    const updated = pipe.recordReviewDecision({
      file: 'needs_rescan.txt',
      decision: 'RESCAN',
      reviewer: 'qa_lead',
      notes: 'Staple covered header',
    });
    assert.equal(updated?.reviewer, 'qa_lead');
    assert.ok(updated?.findings.some((f) => f.code === 'REVIEW_RESCAN_REQUESTED'));

    const indexed = pipe.processDocument({
      file: 'clean_note.txt',
      text: 'PROGRESS NOTE\nMRN: MRN-4829103\nPatient Name: John Smith\nDOB: 01/02/1975\nStable.',
      metrics: { sharpness: 75, contrast: 50, brightness: 54, skew_degrees: 0.5, page_coverage: 0.9 },
      ocr_confidence: 90,
    });
    assert.ok(indexed.index_record);
    const redacted = redactPhiRecord(indexed.index_record!);
    assert.equal(redacted.patient_id, '*******9103');
    assert.equal(redacted.clinical_metadata?.patient_name?.value, '[REDACTED]');
    assert.equal(redacted.clinical_metadata?.dob?.value, '[REDACTED]');
  });
});

test('processing state machine enforces valid transitions and dead-letter check', async () => {
  const { ProcessingLifecycle, ProcessingState } = await import('../src/chartscan/stateMachine');
  const lc = new ProcessingLifecycle();
  lc.transition(ProcessingState.VALIDATING, 'validate');
  lc.transition(ProcessingState.OCR_PROCESSING, 'ocr');
  lc.transition(ProcessingState.CLASSIFYING, 'classify');
  lc.transition(ProcessingState.METADATA_EXTRACTION, 'extract');
  lc.transition(ProcessingState.QUALITY_CHECK, 'qa');
  lc.transition(ProcessingState.VALIDATION, 'check gates');
  lc.transition(ProcessingState.INDEXED, 'promoted');
  assert.equal(lc.current, ProcessingState.INDEXED);
  assert.throws(() => lc.transition(ProcessingState.UPLOADED, 'illegal'));

  const dl = new ProcessingLifecycle(ProcessingState.QUARANTINED, 'exhausted');
  assert.equal(dl.isDeadLetter(2, 2), true);
  assert.equal(dl.isDeadLetter(1, 2), false);
});

test('search engine, saved searches, analytics, and FHIR R4 DocumentReference mapping', async () => {
  const { searchDocuments, SavedSearchStore } = await import('../src/chartscan/search');
  const { computeWorkspaceAnalytics } = await import('../src/chartscan/analytics');
  const { toFhirDocumentReference } = await import('../src/chartscan/interop');
  const { readWorkspaceSnapshot } = await import('../src/chartscan/pipeline');

  withTempDir((dir) => {
    const pipe = new ChartScanPipeline(undefined, dir);
    const batch = pipe.processBatch(DEMO_ITEMS);
    assert.equal(batch.total, 5);
    assert.ok(batch.reports[0].lifecycle_history && batch.reports[0].lifecycle_history.length >= 5);

    const snap = readWorkspaceSnapshot(dir);
    const hits = searchDocuments(snap.indexedReports, snap.quarantinedReports, snap.indexedRecords, {
      q: 'pneumonia',
      page: 1,
      limit: 10,
    });
    assert.equal(hits.total, 1);
    assert.equal(hits.hits[0].source_file, 'discharge_summary_good.txt');
    assert.ok(hits.hits[0].match_snippet?.toLowerCase().includes('pneumonia'));

    const saved = new SavedSearchStore(dir);
    const item = saved.add('Pneumonia discharges', { q: 'pneumonia' });
    assert.equal(saved.list().length, 1);
    assert.equal(saved.remove(item.id), true);
    assert.equal(saved.list().length, 0);

    const analytics = computeWorkspaceAnalytics(snap);
    assert.equal(analytics.total_documents, 5);
    assert.equal(analytics.indexed_count, 3);
    assert.equal(analytics.quarantined_count, 2);
    assert.equal(analytics.sharpness_sample_count, 5);

    const rec = snap.indexedRecords.find((r) => r.document_type === DocumentType.PROGRESS_NOTE)!;
    const fhir = toFhirDocumentReference(rec);
    assert.equal(fhir.resourceType, 'DocumentReference');
    assert.equal(fhir.type.coding[0].code, '11506-3');
    assert.equal(fhir.identifier[0].value, rec.barcode);
  });
});

test('file validation checks magic bytes, corrupt files, duplicates, and page count', () => {
  // Valid PDF header with 2 page markers
  const pdfBuf = Buffer.from('%PDF-1.4\n1 0 obj << /Type /Page >> endobj\n2 0 obj << /Type /Page >> endobj\n');
  const pdfValid = validateUploadBuffer({ fileName: 'chart.pdf', buffer: pdfBuf });
  assert.equal(pdfValid.valid, true);
  assert.equal(pdfValid.detected_format, 'pdf');
  assert.equal(pdfValid.page_count, 2);
  assert.equal(pdfValid.page_count_source, 'estimated');

  // Spoofed PDF rejected
  const fakePdf = validateUploadBuffer({ fileName: 'spoof.pdf', buffer: Buffer.from('not a pdf') });
  assert.equal(fakePdf.valid, false);
  assert.equal(fakePdf.corrupt, true);

  // Unsupported format rejected
  const exe = validateUploadBuffer({ fileName: 'malware.exe', buffer: Buffer.from('MZ') });
  assert.equal(exe.valid, false);

  // Duplicate SHA-256 detected
  const txtBuf = Buffer.from('PROGRESS NOTE\fSecond page');
  const first = validateUploadBuffer({ fileName: 'note.txt', buffer: txtBuf });
  assert.equal(first.valid, true);
  assert.equal(first.page_count, 2);
  assert.equal(first.page_count_source, 'exact');

  const dup = validateUploadBuffer({
    fileName: 'note_copy.txt',
    buffer: txtBuf,
    knownHashes: new Set([first.sha256]),
  });
  assert.equal(dup.duplicate, true);
});

test('OCR provider fallback never fabricates image metrics for binary files', async () => {
  const registry = new OCRProviderRegistry();
  const binaryResult = await registry.extractWithFallback({
    fileName: 'scan.png',
    contentType: 'image/png',
    buffer: Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  });
  assert.equal(binaryResult.status, 'unavailable');
  assert.equal(binaryResult.metrics, null);
  assert.equal(binaryResult.metric_source, 'unavailable');

  const textResult = await registry.extractWithFallback({
    fileName: 'note.txt',
    contentType: 'text/plain',
    buffer: Buffer.from('PROGRESS NOTE\nMRN: 1001'),
  });
  assert.equal(textResult.status, 'ok');
  assert.equal(textResult.metric_source, 'unavailable');
  assert.ok(textResult.text.includes('PROGRESS NOTE'));
});

test('scrypt auth, HMAC sessions, RBAC matrix, job queue, and redacted CSV exports', async () => {
  let tmpDir = '';
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'chartscan-p4-'));
  tmpDir = dir;
  try {
    const store = new UserStore(dir);
    assert.equal(store.count(), 0);
    const admin = store.createUser({
      username: 'him.admin',
      display_name: 'HIM Lead',
      password: 'CorrectHorseBatteryStaple!9',
      role: 'ADMIN',
    });
    assert.equal(admin.role, 'ADMIN');

    const stored = store.findByUsername('him.admin')!;
    assert.equal(verifyPassword('CorrectHorseBatteryStaple!9', stored.salt_hex, stored.password_hash_hex), true);
    assert.equal(verifyPassword('wrong-password', stored.salt_hex, stored.password_hash_hex), false);

    assert.equal(hasPermission('ADMIN', 'users:manage'), true);
    assert.equal(hasPermission('VIEWER', 'documents:export_phi'), false);
    assert.equal(hasPermission('SCAN_OPERATOR', 'documents:ingest'), true);
    assert.equal(hasPermission('SCAN_OPERATOR', 'documents:review'), false);

    const token = signSessionToken({
      user_id: admin.user_id,
      username: admin.username,
      role: admin.role,
      exp: Date.now() + 60_000,
    });
    const verified = verifySessionToken(token);
    assert.equal(verified?.username, 'him.admin');
    assert.equal(verifySessionToken(`${token}tampered`), null);

    // Job queue + cancel
    const queue = new ProcessingJobQueue(dir);
    const job = queue.enqueueBatch({
      label: 'Unit test job',
      items: DEMO_ITEMS,
      runner: (items) => new ChartScanPipeline(undefined, dir).processBatch(items),
    });
    await new Promise((r) => setTimeout(r, 150));
    const finished = queue.get(job.job_id);
    assert.equal(finished?.status, 'COMPLETED');
    assert.equal(finished?.indexed_count, 3);

    const cancelable = queue.enqueueBatch({
      label: 'Cancelled job',
      items: DEMO_ITEMS,
      runner: (items) => new ChartScanPipeline(undefined, dir).processBatch(items),
    });
    const cancelled = queue.cancel(cancelable.job_id);
    assert.equal(cancelled?.status, 'CANCELLED');

    // CSV exports with PHI masking
    const pipe = new ChartScanPipeline(undefined, dir);
    const batch = pipe.processBatch(DEMO_ITEMS);
    const idxRecords = batch.reports.flatMap((r) => (r.index_record ? [r.index_record] : []));
    const idxCsv = buildIndexedCsv(idxRecords, true);
    assert.ok(idxCsv.includes('****'));
    assert.ok(!idxCsv.includes('7721045'));

    const qCsv = buildQuarantineCsv(
      batch.reports.filter((r) => r.action === 'QUARANTINED'),
      true
    );
    assert.ok(qCsv.includes('primary_issue_code'));

    const batchCsv = buildBatchCsv(batch, true);
    assert.ok(batchCsv.includes(batch.batch_id));

    const auditCsv = buildAuditCsv([
      {
        event_id: 'e1',
        timestamp: new Date().toISOString(),
        event_type: 'AUTH_EVENT',
        actor: 'him.admin',
        summary: 'Test event',
      },
    ]);
    assert.ok(auditCsv.includes('AUTH_EVENT'));
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Phase 5 index versioning records immutable version history on promotion and re-index', () => {
  withTempDir((dir) => {
    const pipe = new ChartScanPipeline(undefined, dir);
    pipe.processBatch([DEMO_ITEMS[0]]);
    pipe.processBatch([DEMO_ITEMS[0]]);
    const repo = new LocalJsonVersionRepository(dir);
    const versions = repo.listVersions(DEMO_ITEMS[0].file);
    assert.equal(versions.length, 2);
    assert.equal(versions[0].version, 2);
    assert.equal(versions[1].version, 1);
    assert.equal(versions[0].barcode, versions[1].barcode);

    const status = getStorageBackendStatus();
    assert.equal(status.active_backend, 'local_json');
    assert.equal(status.cloud_sql_enabled, false);
  });
});

test('Phase 6 AI analysis validator enforces advisory schema and safe defaults', () => {
  const parsed = validateAIAnalysisPayload({
    suggested_document_type: 'DISCHARGE_SUMMARY',
    confidence_label: 'high',
    summary: 'Patient discharged home after pneumonia treatment.',
    missing_information: ['provider_name'],
    ocr_correction_suggestions: [],
    extracted_entities: {
      mrn: '7721045',
      service_date: '2024-04-02',
      provider: null,
      department: 'Internal Medicine',
      facility: null,
    },
    safety_note: '',
  });
  assert.equal(parsed.advisory_only, true);
  assert.equal(parsed.suggested_document_type, 'DISCHARGE_SUMMARY');
  assert.equal(parsed.extracted_entities.mrn, '7721045');
  assert.equal(parsed.extracted_entities.provider, null);
  assert.ok(parsed.safety_note.toLowerCase().includes('verify'));
});

test('Phase 7 HL7 v2 MDM^T02 formatter, webhook URL safety, HMAC signing, and CRUD', () => {
  withTempDir((dir) => {
    const pipe = new ChartScanPipeline(undefined, dir);
    const batch = pipe.processBatch([DEMO_ITEMS[0]]);
    const rec = batch.reports[0].index_record!;
    const hl7 = toHl7MdmMessage(rec);
    assert.ok(hl7.startsWith('MSH|^~\\&|CHARTSCAN_QA|CLOUD_DYNASTY'));
    assert.ok(hl7.includes('MDM^T02^MDM_T02'));
    assert.ok(hl7.includes(rec.barcode!));

    // Reject localhost/private network webhooks
    assert.throws(() => validateWebhookUrl('http://127.0.0.1:8080/hook'));
    assert.throws(() => validateWebhookUrl('http://169.254.169.254/latest/meta-data'));
    assert.throws(() => validateWebhookUrl('ftp://example.org/hook'));
    assert.equal(validateWebhookUrl('https://hooks.example.org/chartscan').hostname, 'hooks.example.org');

    const sig = signWebhookPayload('{"event":"test"}', 'my-secret');
    assert.ok(sig.startsWith('sha256='));

    const store = new WebhookStore(dir);
    const created = store.add({
      name: 'Hospital SIEM',
      url: 'https://hooks.example.org/chartscan',
      events: ['document.indexed'],
      signing_secret: 'super-secret-value',
    });
    assert.equal(created.has_secret, true);
    assert.equal((created as { signing_secret?: string }).signing_secret, undefined);
    assert.equal(store.listPublic().length, 1);
    assert.equal(store.remove(created.id), true);
    assert.equal(store.listPublic().length, 0);
  });
});

test('Phase 8 security: CSV formula injection, rate limiter, and path traversal defense', () => {
  // Spreadsheet formula injection neutralized
  assert.equal(csvEscape('=SUM(A1:A10)'), "'=SUM(A1:A10)");
  assert.equal(csvEscape('+cmd'), "'+cmd");
  assert.equal(csvEscape('@calc'), "'@calc");
  assert.equal(csvEscape('-42'), '-42'); // legitimate numeric string preserved
  assert.equal(csvEscape('-cmd'), "'-cmd");

  // Rate limiter blocks once window quota is exhausted
  const limiter = new SlidingWindowRateLimiter({
    windowMs: 1000,
    maxRequests: 2,
    keyPrefix: 'unit',
  });
  assert.equal(limiter.allow('1.2.3.4', 1000).allowed, true);
  assert.equal(limiter.allow('1.2.3.4', 1010).allowed, true);
  assert.equal(limiter.allow('1.2.3.4', 1020).allowed, false);
  assert.equal(limiter.allow('1.2.3.4', 2500).allowed, true);

  // Path traversal filename sanitized
  const traversal = validateUploadBuffer({
    fileName: '../../../etc/passwd.txt',
    buffer: Buffer.from('PROGRESS NOTE\nMRN: 1001'),
  });
  assert.equal(traversal.file_name.includes('..'), false);
  assert.equal(traversal.file_name.includes('/'), false);
});

test('Phase 8 edge cases: empty doc, NUL text, malformed date, 3-way conflict, 25-page packet', () => {
  const clf = new DocumentClassifier();
  assert.equal(clf.extractDocumentDate('Date: 99/99/2025'), null);

  const nullText = validateUploadBuffer({
    fileName: 'binary_as_txt.txt',
    buffer: Buffer.from([0x41, 0x00, 0x42]),
  });
  assert.equal(nullText.valid, false);
  assert.equal(nullText.corrupt, true);

  const multiMeta = clf.extractClinicalMetadata(
    'MRN: MRN-1111\nPatient ID: PT-2222\nMedical Record Number: MRN-3333'
  );
  assert.ok(multiMeta.conflicting_patient_ids.length >= 2);

  const pages25 = Array.from({ length: 25 }, (_, i) => `--- Page ${i + 1} ---\nPROGRESS NOTE\nMRN: MRN-500`).join('\n');
  const pageRes = validateUploadBuffer({
    fileName: 'large_packet.txt',
    buffer: Buffer.from(pages25),
  });
  assert.equal(pageRes.valid, true);
  assert.equal(pageRes.page_count, 25);
  assert.equal(pageRes.page_count_source, 'exact');

  withTempDir((dir) => {
    const pipe = new ChartScanPipeline(undefined, dir);
    const emptyRes = pipe.processDocument({ file: 'empty_note.txt', text: '' });
    assert.equal(emptyRes.action, 'QUARANTINED');
  });
});

test('Phase 9 backup creation, SHA-256 verification, tamper detection, and readiness probe', () => {
  withTempDir((dir) => {
    const pipe = new ChartScanPipeline(undefined, dir);
    const batch = pipe.processBatch(DEMO_ITEMS);
    const idxRecords = batch.reports.flatMap((r) => (r.index_record ? [r.index_record] : []));

    const manifest = createWorkspaceBackup({
      workspaceDir: dir,
      indexedRecords: idxRecords,
      indexedReports: batch.reports.filter((r) => r.action === 'INDEXED'),
      quarantinedReports: batch.reports.filter((r) => r.action === 'QUARANTINED'),
      batchSummaries: [batch],
      auditEvents: [],
    });

    assert.equal(listWorkspaceBackups(dir).length, 1);
    const ok = verifyWorkspaceBackup(dir, manifest.backup_file);
    assert.equal(ok.valid, true);

    // Tamper with backup file and confirm checksum catches it
    const backupPath = path.join(dir, 'backups', manifest.backup_file);
    const tampered = fs.readFileSync(backupPath, 'utf-8').replace('progress_note_good.txt', 'tampered.txt');
    fs.writeFileSync(backupPath, tampered, 'utf-8');
    const bad = verifyWorkspaceBackup(dir, manifest.backup_file);
    assert.equal(bad.valid, false);
    assert.ok(bad.error?.includes('mismatch'));

    // Reject traversal backup filename
    assert.equal(verifyWorkspaceBackup(dir, '../secrets.json').valid, false);

    // Real readiness snapshot
    const snap = new RuntimeMetrics().snapshot(dir);
    assert.equal(snap.status, 'ready');
    assert.equal(snap.workspace_writable, true);
    assert.ok(snap.memory_rss_mb > 0);
  });
});

test('Phase 8 throughput micro-benchmark processes 50 synthetic documents cleanly', () => {
  withTempDir((dir) => {
    const docs = Array.from({ length: 50 }, (_, i) => ({
      file: `bench_note_${i + 1}.txt`,
      text: `PROGRESS NOTE\nMRN: MRN-90${String(i).padStart(4, '0')}\nDate: 2025-04-10\nPatient stable, follow-up planned.`,
      metrics: { sharpness: 70, contrast: 45, brightness: 52, skew_degrees: 0.8, page_coverage: 0.86 },
      ocr_confidence: 88,
    }));
    const start = performance.now();
    const pipe = new ChartScanPipeline(undefined, dir);
    const batch = pipe.processBatch(docs);
    const elapsedMs = performance.now() - start;
    assert.equal(batch.total, 50);
    assert.equal(batch.indexed, 50);
    assert.ok(elapsedMs < 10_000, `Expected 50-doc batch under 10s, got ${elapsedMs.toFixed(1)}ms`);
  });
});
