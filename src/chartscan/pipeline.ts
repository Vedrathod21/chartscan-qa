/**
 * CHARTSCAN QA — Closed-Loop Pipeline
 * Ingest → QA → Classify → Index (or Quarantine / Retry)
 */

import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DocumentClassifier } from './classifier';
import { type ChartScanConfig, createDefaultConfig } from './config';
import { AutoIndexer } from './indexer';
import {
  type BatchResult,
  type BatchSummary,
  type DocumentInput,
  FindingSeverity,
  type IndexRecord,
  type QAFinding,
  type QAReport,
  ScanQuality,
  countErrors,
  countWarnings,
} from './models';
import { ScanQAEngine } from './qaEngine';

const RETRY_CODES = new Set([
  'QA_SKEW_HIGH',
  'QA_BRIGHTNESS_LOW',
  'QA_BRIGHTNESS_HIGH',
  'QA_CONTRAST_LOW',
  'QA_SHARPNESS_LOW',
]);

function stemOf(filename: string): string {
  const base = path.basename(filename);
  const ext = path.extname(base);
  return ext ? base.slice(0, -ext.length) : base;
}

export class ChartScanPipeline {
  readonly config: ChartScanConfig;
  readonly baseDir: string;
  readonly qa: ScanQAEngine;
  readonly classifier: DocumentClassifier;
  readonly indexer: AutoIndexer;

  constructor(config?: ChartScanConfig, baseDir?: string) {
    this.config = config ?? createDefaultConfig();
    this.baseDir = baseDir ?? path.join(process.cwd(), 'demo_workspace');
    this.ensureDirs();
    this.qa = new ScanQAEngine(this.config);
    this.classifier = new DocumentClassifier(this.config);
    this.indexer = new AutoIndexer(this.config);
  }

  ensureDirs(): void {
    const dirs = [
      this.config.ingest_dir,
      this.config.quarantine_dir,
      this.config.indexed_dir,
      this.config.reports_dir,
    ];
    for (const d of dirs) {
      fs.mkdirSync(path.join(this.baseDir, d), { recursive: true });
    }
  }

  processDocument(item: DocumentInput, retryCount = 0): QAReport {
    const sourceFile = String(item.file || item.source_file || 'unknown');
    const text = item.text || '';
    const metrics = item.metrics;
    const ocrConf = item.ocr_confidence;
    const pageCount = Number(item.page_count || 1);

    // 1. Quality evaluation
    const { status, findings, metrics: normMetrics } = this.qa.evaluate(
      text,
      metrics,
      ocrConf
    );

    // 2. Classification + field extraction
    const [docType, classConf] = this.classifier.classify(text);
    const patientId = this.classifier.extractPatientId(text);
    const docDate = this.classifier.extractDocumentDate(text);

    const report: QAReport = {
      report_id: randomUUID(),
      source_file: sourceFile,
      quality_status: status,
      findings: [...findings],
      metrics: normMetrics,
      classification: docType,
      classification_confidence: classConf,
      extracted_patient_id: patientId,
      extracted_date: docDate,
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
      return report;
    };

    // 3. Closed-loop decision
    if (status === ScanQuality.FAIL) {
      if (retryCount < this.config.max_auto_retry && this.isRetryable(findings)) {
        report.action = 'RETRY';
        report.quality_status = ScanQuality.FAIL;
      } else if (this.config.quarantine_on_fail) {
        report.action = 'QUARANTINED';
        report.quality_status = ScanQuality.QUARANTINE;
        finalizeCounts();
        this.quarantine(sourceFile, report);
        return report;
      } else {
        report.action = 'FAILED';
      }
      return finalizeCounts();
    }

    // 4. Build index record
    const record = this.indexer.buildRecord({
      source_file: sourceFile,
      document_type: docType,
      classification_confidence: classConf,
      quality_status: status === ScanQuality.WARNING ? ScanQuality.PASS : status,
      patient_id: patientId,
      document_date: docDate,
      ocr_confidence: normMetrics.ocr_confidence ?? 0.0,
      page_count: pageCount,
    });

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
        });
      }
      if (this.config.quarantine_on_fail) {
        report.action = 'QUARANTINED';
        report.quality_status = ScanQuality.QUARANTINE;
        finalizeCounts();
        this.quarantine(sourceFile, report);
        return report;
      } else {
        report.action = 'FAILED';
      }
      return finalizeCounts();
    }

    // 5. Promote to indexed
    if (this.config.promote_on_pass) {
      report.action = 'INDEXED';
      report.quality_status = status === ScanQuality.WARNING ? ScanQuality.WARNING : ScanQuality.PASS;
      report.index_record = record;
      finalizeCounts();
      this.promote(sourceFile, report, record);
    } else {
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
    const indexed = reports.filter((r) => r.action === 'INDEXED').length;

    const batch: BatchResult = {
      batch_id: batchId,
      total,
      passed,
      failed,
      quarantined,
      indexed,
      pass_rate: total ? Math.round((passed / total) * 10000) / 10000 : 0.0,
      started_at: startedAt,
      finished_at: finishedAt,
      reports,
    };

    this.writeBatchReport(batch);
    return batch;
  }

  private isRetryable(findings: QAFinding[]): boolean {
    return findings.some((f) => RETRY_CODES.has(f.code));
  }

  private quarantine(sourceFile: string, report: QAReport): void {
    const qdir = path.join(this.baseDir, this.config.quarantine_dir);
    fs.mkdirSync(qdir, { recursive: true });
    const out = path.join(qdir, `${stemOf(sourceFile)}_qa.json`);
    fs.writeFileSync(out, JSON.stringify(report, null, 2), 'utf-8');
  }

  private promote(sourceFile: string, report: QAReport, record: IndexRecord): void {
    const idir = path.join(this.baseDir, this.config.indexed_dir);
    fs.mkdirSync(idir, { recursive: true });
    const stem = stemOf(sourceFile);
    fs.writeFileSync(path.join(idir, `${stem}_index.json`), JSON.stringify(record, null, 2), 'utf-8');
    fs.writeFileSync(path.join(idir, `${stem}_qa.json`), JSON.stringify(report, null, 2), 'utf-8');
  }

  private writeBatchReport(batch: BatchResult): void {
    const rdir = path.join(this.baseDir, this.config.reports_dir);
    fs.mkdirSync(rdir, { recursive: true });
    const summary: BatchSummary = {
      batch_id: batch.batch_id,
      total: batch.total,
      passed: batch.passed,
      failed: batch.failed,
      quarantined: batch.quarantined,
      indexed: batch.indexed,
      pass_rate: batch.pass_rate,
      started_at: batch.started_at,
      finished_at: batch.finished_at,
    };
    fs.writeFileSync(
      path.join(rdir, `batch_${batch.batch_id}.json`),
      JSON.stringify(batch, null, 2),
      'utf-8'
    );
    fs.writeFileSync(
      path.join(rdir, `batch_${batch.batch_id}_summary.json`),
      JSON.stringify(summary, null, 2),
      'utf-8'
    );
  }
}

export function readWorkspaceSnapshot(baseDir: string, config?: ChartScanConfig) {
  const cfg = config ?? createDefaultConfig();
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

  return {
    indexedRecords,
    indexedReports,
    quarantinedReports,
    batchSummaries,
    latestBatch: batchReports[0] ?? null,
    config: cfg,
  };
}
