import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { DocumentClassifier } from '../src/chartscan/classifier';
import { DEMO_ITEMS } from '../src/chartscan/demoItems';
import { AutoIndexer } from '../src/chartscan/indexer';
import { DocumentType, ScanQuality } from '../src/chartscan/models';
import { ChartScanPipeline } from '../src/chartscan/pipeline';
import { ScanQAEngine } from '../src/chartscan/qaEngine';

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
