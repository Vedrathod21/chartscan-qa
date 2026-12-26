/**
 * CHARTSCAN QA — Closed-Loop Pipeline
 * Ingest → File Validation → Duplicate Check → QA → Hybrid Classify → Metadata → Index / Review / Quarantine
 */

import { createHash, randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { AuditLogger } from './audit';
import { DocumentClassifier } from './classifier';
import { type ChartScanConfig, createDefaultConfig } from './config';
import { AutoIndexer } from './indexer';
import {
  type AuditEvent,
  type BatchResult,
  type BatchSummary,
  type DocumentInput,
  DocumentType,
  FindingSeverity,
  type IndexRecord,
  type QAFinding,
  type QAReport,
  ScanQuality,
  countErrors,
  countWarnings,
} from './models';
import { ScanQAEngine } from './qaEngine';
import { LocalJsonVersionRepository } from './repository';
import { ProcessingLifecycle, ProcessingState } from './stateMachine';

const RETRY_CODES = new Set([
  'QA_SKEW_HIGH',
  'QA_BRIGHTNESS_LOW',
  'QA_BRIGHTNESS_HIGH',
  'QA_CONTRAST_LOW',
  'QA_SHARPNESS_LOW',
]);

function stemOf(filename: string): string {
  const safeBase = path.basename(filename).replace(/[^a-zA-Z0-9._\-]/g, '_');
  const ext = path.extname(safeBase);
  return ext ? safeBase.slice(0, -ext.length) : safeBase;
}

function sha256Text(text: string): string {
  return createHash('sha256').update(text.trim(), 'utf-8').digest('hex');
}

function ensureInside(baseDir: string, targetPath: string): string {
  const resolvedBase = path.resolve(baseDir);
  const resolvedTarget = path.resolve(targetPath);
  if (!resolvedTarget.startsWith(resolvedBase + path.sep) && resolvedTarget !== resolvedBase) {
    throw new Error('Resolved path escapes workspace directory');
  }
  return resolvedTarget;
}

export class ChartScanPipeline {
  readonly config: ChartScanConfig;
  readonly baseDir: string;
  readonly qa: ScanQAEngine;
  readonly classifier: DocumentClassifier;
  readonly indexer: AutoIndexer;
  readonly audit: AuditLogger;
  readonly versions: LocalJsonVersionRepository;

  constructor(config?: ChartScanConfig, baseDir?: string) {
    this.config = config ?? createDefaultConfig();
    this.baseDir = path.resolve(baseDir ?? path.join(process.cwd(), 'demo_workspace'));
    this.ensureDirs();
    this.qa = new ScanQAEngine(this.config);
    this.classifier = new DocumentClassifier(this.config);
    this.indexer = new AutoIndexer(this.config);
    this.audit = new AuditLogger(this.baseDir, this.config.audit_dir);
    this.versions = new LocalJsonVersionRepository(this.baseDir);
  }

  ensureDirs(): void {
    const dirs = [
      this.config.ingest_dir,
      this.config.quarantine_dir,
      this.config.indexed_dir,
      this.config.reports_dir,
      this.config.audit_dir,
    ];
    for (const d of dirs) {
      fs.mkdirSync(ensureInside(this.baseDir, path.join(this.baseDir, d)), { recursive: true });
    }
  }

  private findDuplicateSource(contentHash: string, currentFile: string): string | null {
    if (!this.config.flag_duplicate_content || !contentHash) return null;
    const idir = path.join(this.baseDir, this.config.indexed_dir);
    if (!fs.existsSync(idir)) return null;
    for (const file of fs.readdirSync(idir)) {
      if (!file.endsWith('_index.json')) continue;
      try {
        const rec = JSON.parse(fs.readFileSync(path.join(idir, file), 'utf-8')) as IndexRecord;
        if (rec.content_hash === contentHash && rec.source_file !== currentFile) {
          return rec.source_file;
        }
      } catch {
        // Ignore unreadable record
      }
    }
    return null;
  }

  processDocument(item: DocumentInput, retryCount = 0): QAReport {
    const sourceFile = String(item.file || item.source_file || 'unknown');
    const text = item.text || '';
    const metrics = item.metrics;
    const ocrConf = item.ocr_confidence;
    const pageCount = Number(item.page_count || 1);
    const contentHash = sha256Text(text);
    const lifecycle = new ProcessingLifecycle(
      ProcessingState.UPLOADED,
      retryCount > 0 ? `Retry attempt ${retryCount}` : 'Document submitted'
    );
    lifecycle.transition(ProcessingState.VALIDATING, 'Checking file extension, size, and duplicates');

    // 1. Quality evaluation (explicit metric provenance + weighted score)
    lifecycle.transition(ProcessingState.OCR_PROCESSING, 'Evaluating OCR text and scan metrics');
    const {
      status,
      quality_score,
      findings: qaFindings,
      metrics: normMetrics,
      metric_sources,
    } = this.qa.evaluate(text, metrics, ocrConf);

    const findings: QAFinding[] = [...qaFindings];

    // 2. File size / extension checks (non-breaking warning on text-only items)
    const ext = path.extname(sourceFile).toLowerCase();
    if (ext && !this.config.allowed_extensions.includes(ext)) {
      findings.push({
        code: 'FILE_UNSUPPORTED_EXT',
        message: `File extension "${ext}" is outside configured ingest extensions.`,
        severity: FindingSeverity.WARNING,
        metric: null,
        value: null,
        threshold: null,
        recommendation: `Supported extensions: ${this.config.allowed_extensions.join(', ')}.`,
      });
    }

    if (Buffer.byteLength(text, 'utf-8') > this.config.max_text_bytes) {
      findings.push({
        code: 'FILE_SIZE_EXCEEDED',
        message: 'Document text payload exceeds maximum configured size.',
        severity: FindingSeverity.ERROR,
        metric: 'bytes',
        value: Buffer.byteLength(text, 'utf-8'),
        threshold: this.config.max_text_bytes,
        recommendation: 'Split large documents into smaller page batches before upload.',
      });
    }

    // 3. Exact duplicate detection (warns without silently discarding)
    const duplicateOf = this.findDuplicateSource(contentHash, sourceFile);
    if (duplicateOf) {
      findings.push({
        code: 'DUPLICATE_DOCUMENT',
        message: `Content matches previously indexed document "${duplicateOf}".`,
        severity: FindingSeverity.WARNING,
        metric: null,
        value: null,
        threshold: null,
        recommendation: 'Verify whether this upload is a duplicate scan before promoting.',
      });
    }

    // 4. Hybrid classification + multi-field clinical metadata extraction
    lifecycle.transition(ProcessingState.CLASSIFYING, 'Running multi-signal classification and page boundaries');
    const detailedClass = this.classifier.classifyDetailed(text);
    lifecycle.transition(ProcessingState.METADATA_EXTRACTION, 'Extracting patient and clinical metadata');
    const clinicalMetadata = this.classifier.extractClinicalMetadata(text);
    lifecycle.transition(ProcessingState.QUALITY_CHECK, 'Verifying quality gates and conflict rules');
    const patientId = clinicalMetadata.patient_id?.value ?? null;
    const docDate = clinicalMetadata.document_date?.value ?? null;

    // Never silently assign an uncertain patient when conflicting MRNs exist
    const hasPatientConflict = clinicalMetadata.conflicting_patient_ids.length > 1;
    if (hasPatientConflict) {
      findings.push({
        code: 'INDEX_PATIENT_CONFLICT',
        message: `Conflicting patient identifiers detected: ${clinicalMetadata.conflicting_patient_ids.join(', ')}.`,
        severity: FindingSeverity.ERROR,
        metric: null,
        value: clinicalMetadata.conflicting_patient_ids.length,
        threshold: 1,
        recommendation: 'Verify the correct patient MRN manually before indexing.',
      });
    }

    const report: QAReport = {
      report_id: randomUUID(),
      source_file: sourceFile,
      quality_status: status,
      quality_score,
      findings,
      metrics: normMetrics,
      metric_sources,
      classification: detailedClass.document_type,
      classification_confidence: detailedClass.confidence,
      classification_alternatives: detailedClass.alternatives,
      classification_ambiguous: detailedClass.ambiguous,
      page_classifications: detailedClass.page_classifications,
      extracted_patient_id: hasPatientConflict ? null : patientId,
      extracted_date: docDate,
      clinical_metadata: clinicalMetadata,
      content_hash: contentHash,
      duplicate_of: duplicateOf,
      ocr_text_preview: text.slice(0, 500),
      index_record: null,
      retry_count: retryCount,
      action: 'NONE',
      created_at: new Date().toISOString(),
      error_count: 0,
      warning_count: 0,
    };

    const finalizeCounts = () => {
      report.error_count = countErrors(report.findings);
      report.warning_count = countWarnings(report.findings);
      report.lifecycle_state = lifecycle.current;
      report.lifecycle_history = lifecycle.history;
      report.dead_letter = lifecycle.isDeadLetter(retryCount, this.config.max_auto_retry);
      return report;
    };

    const effectivePageCount = Math.max(pageCount, detailedClass.page_classifications.length || 1);

    // 5. Closed-loop decision — scan quality failures
    if (status === ScanQuality.FAIL) {
      if (retryCount < this.config.max_auto_retry && this.isRetryable(findings)) {
        lifecycle.transition(ProcessingState.RETRY_PENDING, 'Retryable scan quality defect');
        report.action = 'RETRY';
        report.quality_status = ScanQuality.FAIL;
        return finalizeCounts();
      }
      if (this.config.quarantine_on_fail) {
        lifecycle.transition(ProcessingState.QUARANTINED, 'QA gate failure after bounded retries');
        report.action = 'QUARANTINED';
        report.quality_status = ScanQuality.QUARANTINE;
        finalizeCounts();
        this.quarantine(sourceFile, report);
        this.audit.append({
          event_type: 'QUARANTINED',
          source_file: sourceFile,
          report_id: report.report_id,
          summary: `Quarantined ${sourceFile} after ${retryCount} retries (QA gate failure).`,
          details: { error_count: report.error_count, quality_score: report.quality_score },
        });
        return report;
      }
      lifecycle.transition(ProcessingState.FAILED, 'QA gate failure');
      report.action = 'FAILED';
      return finalizeCounts();
    }

    // Conflicting MRNs must always stop for human review / quarantine
    if (hasPatientConflict) {
      lifecycle.transition(
        this.config.quarantine_on_fail ? ProcessingState.QUARANTINED : ProcessingState.FAILED,
        'Conflicting patient identifiers detected'
      );
      report.action = this.config.quarantine_on_fail ? 'QUARANTINED' : 'FAILED';
      report.quality_status = this.config.quarantine_on_fail
        ? ScanQuality.QUARANTINE
        : ScanQuality.FAIL;
      finalizeCounts();
      if (this.config.quarantine_on_fail) this.quarantine(sourceFile, report);
      this.audit.append({
        event_type: 'CONFLICT_DETECTED',
        source_file: sourceFile,
        report_id: report.report_id,
        summary: `Patient identifier conflict on ${sourceFile}: ${clinicalMetadata.conflicting_patient_ids.join(', ')}`,
      });
      return report;
    }

    lifecycle.transition(ProcessingState.VALIDATION, 'Validating index record gates');

    // Ambiguous classification routes to manual review queue when configured
    if (detailedClass.ambiguous && this.config.manual_review_on_ambiguity) {
      lifecycle.transition(ProcessingState.HUMAN_REVIEW, 'Ambiguous document classification');
      report.findings.push({
        code: 'CLASSIFICATION_AMBIGUOUS',
        message: `Top document type matches are within ambiguity margin (${detailedClass.alternatives
          .slice(0, 2)
          .map((a) => `${a.document_type} ${(a.confidence * 100).toFixed(0)}%`)
          .join(' vs ')}).`,
        severity: FindingSeverity.WARNING,
        metric: 'classification_confidence',
        value: detailedClass.confidence,
        threshold: this.config.classification_confidence_threshold,
        recommendation: 'Confirm document type in Quarantine / Manual Review before indexing.',
      });
      report.action = 'MANUAL_REVIEW';
      report.quality_status = ScanQuality.MANUAL_REVIEW;
      finalizeCounts();
      this.quarantine(sourceFile, report);
      this.audit.append({
        event_type: 'MANUAL_REVIEW_REQUIRED',
        source_file: sourceFile,
        report_id: report.report_id,
        summary: `Ambiguous classification routed ${sourceFile} to manual review.`,
      });
      return report;
    }

    // 6. Build index record & validate mandatory gates
    const record = this.indexer.buildRecord({
      source_file: sourceFile,
      document_type: detailedClass.document_type,
      classification_confidence: detailedClass.confidence,
      quality_status: status === ScanQuality.WARNING ? ScanQuality.PASS : status,
      patient_id: patientId,
      document_date: docDate,
      ocr_confidence: normMetrics.ocr_confidence ?? 0.0,
      page_count: effectivePageCount,
    });
    record.content_hash = contentHash;
    record.quality_score = quality_score;
    record.clinical_metadata = clinicalMetadata;

    const validationErrors = this.indexer.validateForIndex(record);
    if (validationErrors.length > 0) {
      for (const msg of validationErrors) {
        report.findings.push({
          code: 'INDEX_VALIDATION',
          message: msg,
          severity: FindingSeverity.ERROR,
          metric: null,
          value: null,
          threshold: null,
          recommendation: 'Provide missing required metadata in Remediation or re-scan document.',
        });
      }
      if (this.config.quarantine_on_fail) {
        lifecycle.transition(ProcessingState.QUARANTINED, 'Missing required index metadata');
        report.action = 'QUARANTINED';
        report.quality_status = ScanQuality.QUARANTINE;
        finalizeCounts();
        this.quarantine(sourceFile, report);
        this.audit.append({
          event_type: 'QUARANTINED',
          source_file: sourceFile,
          report_id: report.report_id,
          summary: `Quarantined ${sourceFile} due to missing index fields.`,
          details: { validation_errors: validationErrors },
        });
      } else {
        lifecycle.transition(ProcessingState.FAILED, 'Missing required index metadata');
        report.action = 'FAILED';
        finalizeCounts();
      }
      return report;
    }

    // 7. Promote to indexed
    if (this.config.promote_on_pass) {
      lifecycle.transition(ProcessingState.INDEXED, 'All QA and indexing gates passed');
      report.action = 'INDEXED';
      report.quality_status = status === ScanQuality.WARNING ? ScanQuality.WARNING : ScanQuality.PASS;
      report.index_record = record;
      finalizeCounts();
      this.promote(sourceFile, report, record);
      if (duplicateOf) {
        this.audit.append({
          event_type: 'DUPLICATE_DETECTED',
          source_file: sourceFile,
          report_id: report.report_id,
          summary: `Duplicate content flagged for ${sourceFile} (matches ${duplicateOf}).`,
        });
      }
      this.audit.append({
        event_type: 'INDEXED',
        source_file: sourceFile,
        report_id: report.report_id,
        summary: `Indexed ${sourceFile} as ${record.document_type} (${record.barcode ?? 'no barcode'}).`,
      });
    } else {
      lifecycle.transition(ProcessingState.APPROVED, 'Passed QA (auto-promote disabled)');
      report.action = 'PASSED_NOT_PROMOTED';
      report.index_record = record;
      finalizeCounts();
    }

    return report;
  }

  processBatch(items: DocumentInput[]): BatchResult {
    const startedAt = new Date().toISOString();
    const batchId = randomUUID();
    const reports: QAReport[] = [];

    for (const item of items) {
      let report = this.processDocument(item);
      while (report.action === 'RETRY') {
        report = this.processDocument(item, report.retry_count + 1);
      }
      reports.push(report);
    }

    const finishedAt = new Date().toISOString();
    const total = reports.length;
    const passed = reports.filter((r) => r.quality_status === ScanQuality.PASS).length;
    const failed = reports.filter((r) => r.quality_status === ScanQuality.FAIL).length;
    const quarantined = reports.filter((r) => r.quality_status === ScanQuality.QUARANTINE).length;
    const manualReview = reports.filter((r) => r.quality_status === ScanQuality.MANUAL_REVIEW).length;
    const indexed = reports.filter((r) => r.action === 'INDEXED').length;
    const duplicates = reports.filter((r) => Boolean(r.duplicate_of)).length;

    const batch: BatchResult = {
      batch_id: batchId,
      total,
      passed,
      failed,
      quarantined,
      manual_review: manualReview,
      indexed,
      duplicates,
      pass_rate: total ? Math.round((passed / total) * 10000) / 10000 : 0.0,
      started_at: startedAt,
      finished_at: finishedAt,
      reports,
    };

    this.writeBatchReport(batch);
    this.audit.append({
      event_type: 'BATCH_COMPLETED',
      batch_id: batchId,
      summary: `Batch completed: ${indexed} indexed, ${quarantined} quarantined, ${manualReview} manual review, ${duplicates} duplicates.`,
    });
    return batch;
  }

  remediateDocument(params: {
    file: string;
    text: string;
    metrics?: Partial<Record<string, number>>;
    ocr_confidence?: number;
    page_count?: number;
    previous_retry_count?: number;
    override_patient_id?: string | null;
    override_document_type?: string | null;
    override_document_date?: string | null;
    reviewer?: string | null;
    review_notes?: string | null;
  }): QAReport {
    const sourceFile = String(params.file || 'unknown');
    const text = params.text || '';
    const pageCount = Number(params.page_count || 1);
    const retryCount = Number(params.previous_retry_count || 0) + 1;
    const contentHash = sha256Text(text);
    const reviewer = params.reviewer?.trim() || 'him_reviewer';

    const { status, quality_score, findings, metrics: normMetrics, metric_sources } =
      this.qa.evaluate(text, params.metrics, params.ocr_confidence);

    const detailedClass = this.classifier.classifyDetailed(text);
    let docType = detailedClass.document_type;
    let classConf = detailedClass.confidence;
    const overrideType = params.override_document_type?.trim().toUpperCase();
    if (
      overrideType &&
      Object.values(DocumentType).includes(overrideType as DocumentType) &&
      overrideType !== DocumentType.UNKNOWN
    ) {
      docType = overrideType as DocumentType;
      classConf = 1.0;
    }

    const clinicalMetadata = this.classifier.extractClinicalMetadata(text);
    const patientId = params.override_patient_id?.trim()
      ? params.override_patient_id.trim().toUpperCase()
      : clinicalMetadata.patient_id?.value ?? null;

    const docDate = params.override_document_date?.trim()
      ? DocumentClassifier.normalizeDate(params.override_document_date.trim())
      : clinicalMetadata.document_date?.value ?? null;

    const report: QAReport = {
      report_id: randomUUID(),
      source_file: sourceFile,
      quality_status: status,
      quality_score,
      findings: [...findings],
      metrics: normMetrics,
      metric_sources,
      classification: docType,
      classification_confidence: classConf,
      classification_alternatives: detailedClass.alternatives,
      classification_ambiguous: false,
      page_classifications: detailedClass.page_classifications,
      extracted_patient_id: patientId,
      extracted_date: docDate,
      clinical_metadata: clinicalMetadata,
      content_hash: contentHash,
      ocr_text_preview: text.slice(0, 500),
      index_record: null,
      retry_count: retryCount,
      action: 'NONE',
      reviewer,
      review_notes: params.review_notes ?? null,
      reviewed_at: new Date().toISOString(),
      created_at: new Date().toISOString(),
      error_count: 0,
      warning_count: 0,
    };

    const finalizeCounts = () => {
      report.error_count = countErrors(report.findings);
      report.warning_count = countWarnings(report.findings);
      return report;
    };

    if (status === ScanQuality.FAIL) {
      report.action = this.config.quarantine_on_fail ? 'QUARANTINED' : 'FAILED';
      report.quality_status = this.config.quarantine_on_fail
        ? ScanQuality.QUARANTINE
        : ScanQuality.FAIL;
      finalizeCounts();
      if (this.config.quarantine_on_fail) this.quarantine(sourceFile, report);
      this.audit.append({
        event_type: 'REMEDIATED',
        actor: reviewer,
        source_file: sourceFile,
        report_id: report.report_id,
        summary: `Remediation attempt for ${sourceFile} still failed QA gates.`,
      });
      return report;
    }

    const record = this.indexer.buildRecord({
      source_file: sourceFile,
      document_type: docType,
      classification_confidence: classConf,
      quality_status: status === ScanQuality.WARNING ? ScanQuality.PASS : status,
      patient_id: patientId,
      document_date: docDate,
      ocr_confidence: normMetrics.ocr_confidence ?? 0.0,
      page_count: pageCount,
      extra_metadata: {
        remediated: true,
        remediated_at: new Date().toISOString(),
        reviewer,
        review_notes: params.review_notes ?? null,
        manual_overrides: {
          patient_id: Boolean(params.override_patient_id?.trim()),
          document_type: Boolean(overrideType && overrideType !== DocumentType.UNKNOWN),
          document_date: Boolean(params.override_document_date?.trim()),
        },
      },
    });
    record.content_hash = contentHash;
    record.quality_score = quality_score;
    record.clinical_metadata = clinicalMetadata;

    const validationErrors = this.indexer.validateForIndex(record);
    if (validationErrors.length > 0) {
      for (const msg of validationErrors) {
        report.findings.push({
          code: 'INDEX_VALIDATION',
          message: msg,
          severity: FindingSeverity.ERROR,
          metric: null,
          value: null,
          threshold: null,
          recommendation: 'Provide missing required field before promoting.',
        });
      }
      report.action = this.config.quarantine_on_fail ? 'QUARANTINED' : 'FAILED';
      report.quality_status = this.config.quarantine_on_fail
        ? ScanQuality.QUARANTINE
        : ScanQuality.FAIL;
      finalizeCounts();
      if (this.config.quarantine_on_fail) this.quarantine(sourceFile, report);
      return report;
    }

    report.action = this.config.promote_on_pass ? 'INDEXED' : 'PASSED_NOT_PROMOTED';
    report.quality_status = status === ScanQuality.WARNING ? ScanQuality.WARNING : ScanQuality.PASS;
    report.index_record = record;
    finalizeCounts();
    if (this.config.promote_on_pass) {
      this.promote(sourceFile, report, record);
    }
    this.audit.append({
      event_type: 'REMEDIATED',
      actor: reviewer,
      source_file: sourceFile,
      report_id: report.report_id,
      summary: `Remediated and indexed ${sourceFile} as ${record.document_type} (${record.barcode ?? 'no barcode'}).`,
      details: { reviewer, notes: params.review_notes ?? null },
    });
    return report;
  }

  recordReviewDecision(params: {
    file: string;
    decision: 'REJECT' | 'RESCAN';
    reviewer?: string | null;
    notes?: string | null;
  }): QAReport | null {
    const stem = stemOf(params.file);
    const qPath = ensureInside(
      this.baseDir,
      path.join(this.baseDir, this.config.quarantine_dir, `${stem}_qa.json`)
    );
    if (!fs.existsSync(qPath)) return null;

    const existing = JSON.parse(fs.readFileSync(qPath, 'utf-8')) as QAReport;
    const reviewer = params.reviewer?.trim() || 'him_reviewer';
    existing.reviewer = reviewer;
    existing.review_notes = params.notes?.trim() || null;
    existing.reviewed_at = new Date().toISOString();
    if (params.decision === 'REJECT') {
      existing.action = 'REJECTED';
      existing.quality_status = ScanQuality.FAIL;
    } else {
      existing.action = 'QUARANTINED';
      existing.quality_status = ScanQuality.QUARANTINE;
      existing.findings.push({
        code: 'REVIEW_RESCAN_REQUESTED',
        message: existing.review_notes || 'Reviewer requested physical re-scan from originating unit.',
        severity: FindingSeverity.WARNING,
        metric: null,
        value: null,
        threshold: null,
        recommendation: 'Re-scan source paper at 300 DPI and re-upload.',
      });
      existing.warning_count = countWarnings(existing.findings);
    }
    fs.writeFileSync(qPath, JSON.stringify(existing, null, 2), 'utf-8');
    this.audit.append({
      event_type: params.decision === 'REJECT' ? 'REVIEW_REJECTED' : 'RESCAN_REQUESTED',
      actor: reviewer,
      source_file: existing.source_file,
      report_id: existing.report_id,
      summary:
        params.decision === 'REJECT'
          ? `Rejected ${existing.source_file}`
          : `Requested re-scan for ${existing.source_file}`,
      details: { notes: existing.review_notes },
    });
    return existing;
  }

  private isRetryable(findings: QAFinding[]): boolean {
    return findings.some((f) => RETRY_CODES.has(f.code));
  }

  private quarantine(sourceFile: string, report: QAReport): void {
    const qdir = ensureInside(this.baseDir, path.join(this.baseDir, this.config.quarantine_dir));
    fs.mkdirSync(qdir, { recursive: true });
    const out = ensureInside(qdir, path.join(qdir, `${stemOf(sourceFile)}_qa.json`));
    fs.writeFileSync(out, JSON.stringify(report, null, 2), 'utf-8');
  }

  private promote(sourceFile: string, report: QAReport, record: IndexRecord): void {
    const idir = ensureInside(this.baseDir, path.join(this.baseDir, this.config.indexed_dir));
    fs.mkdirSync(idir, { recursive: true });
    const stem = stemOf(sourceFile);
    fs.writeFileSync(
      ensureInside(idir, path.join(idir, `${stem}_index.json`)),
      JSON.stringify(record, null, 2),
      'utf-8'
    );
    fs.writeFileSync(
      ensureInside(idir, path.join(idir, `${stem}_qa.json`)),
      JSON.stringify(report, null, 2),
      'utf-8'
    );
    this.versions.recordVersion(record, {
      reason: report.reviewer ? 'REMEDIATION_PROMOTION' : 'PIPELINE_PROMOTION',
      actor: report.reviewer ?? 'system',
    });
    const staleQuarantine = ensureInside(
      this.baseDir,
      path.join(this.baseDir, this.config.quarantine_dir, `${stem}_qa.json`)
    );
    if (fs.existsSync(staleQuarantine)) {
      fs.unlinkSync(staleQuarantine);
    }
  }

  private writeBatchReport(batch: BatchResult): void {
    const rdir = ensureInside(this.baseDir, path.join(this.baseDir, this.config.reports_dir));
    fs.mkdirSync(rdir, { recursive: true });
    const summary: BatchSummary = {
      batch_id: batch.batch_id,
      total: batch.total,
      passed: batch.passed,
      failed: batch.failed,
      quarantined: batch.quarantined,
      manual_review: batch.manual_review,
      indexed: batch.indexed,
      duplicates: batch.duplicates,
      pass_rate: batch.pass_rate,
      started_at: batch.started_at,
      finished_at: batch.finished_at,
    };
    fs.writeFileSync(
      ensureInside(rdir, path.join(rdir, `batch_${batch.batch_id}.json`)),
      JSON.stringify(batch, null, 2),
      'utf-8'
    );
    fs.writeFileSync(
      ensureInside(rdir, path.join(rdir, `batch_${batch.batch_id}_summary.json`)),
      JSON.stringify(summary, null, 2),
      'utf-8'
    );
  }
}

export function readWorkspaceSnapshot(baseDir: string, config?: ChartScanConfig) {
  const cfg = config ?? createDefaultConfig();
  const audit = new AuditLogger(baseDir, cfg.audit_dir);

  const readJsonFiles = <T>(dirName: string, filterFn: (name: string) => boolean): T[] => {
    const full = path.join(baseDir, dirName);
    if (!fs.existsSync(full)) return [];
    const results: T[] = [];
    for (const file of fs.readdirSync(full).sort()) {
      if (file.endsWith('.json') && filterFn(file)) {
        try {
          const raw = fs.readFileSync(path.join(full, file), 'utf-8');
          results.push(JSON.parse(raw) as T);
        } catch {
          // Ignore malformed JSON files
        }
      }
    }
    return results;
  };

  const indexedRecords = readJsonFiles<IndexRecord>(cfg.indexed_dir, (f) =>
    f.endsWith('_index.json')
  );
  const indexedReports = readJsonFiles<QAReport>(cfg.indexed_dir, (f) =>
    f.endsWith('_qa.json')
  );
  const quarantinedReports = readJsonFiles<QAReport>(cfg.quarantine_dir, (f) =>
    f.endsWith('_qa.json')
  );
  const batchSummaries = readJsonFiles<BatchSummary>(cfg.reports_dir, (f) =>
    f.endsWith('_summary.json')
  ).sort((a, b) => b.started_at.localeCompare(a.started_at));

  const batchReports = readJsonFiles<BatchResult>(cfg.reports_dir, (f) =>
    f.startsWith('batch_') && !f.endsWith('_summary.json')
  ).sort((a, b) => b.started_at.localeCompare(a.started_at));

  const auditEvents: AuditEvent[] = audit.readRecent(100);

  return {
    indexedRecords,
    indexedReports,
    quarantinedReports,
    batchSummaries,
    latestBatch: batchReports[0] ?? null,
    auditEvents,
    config: cfg,
  };
}
