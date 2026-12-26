/**
 * CHARTSCAN QA — Reporting & Export Helpers
 * Generates CSV exports for indexed records, quarantined reports, audit events,
 * and batch QA summaries with optional PHI identifier masking.
 */

import { csvEscape, maskIdentifier, redactPhiRecord } from './audit';
import type { AuditEvent, BatchResult, IndexRecord, QAReport } from './models';

export function buildIndexedCsv(records: IndexRecord[], redact: boolean): string {
  const rows = redact ? records.map(redactPhiRecord) : records;
  const header = [
    'barcode',
    'record_id',
    'source_file',
    'patient_id',
    'document_type',
    'document_date',
    'page_count',
    'ocr_confidence',
    'classification_confidence',
    'quality_status',
    'quality_score',
    'indexed_at',
  ];
  return [
    header.join(','),
    ...rows.map((r) =>
      [
        r.barcode,
        r.record_id,
        r.source_file,
        r.patient_id,
        r.document_type,
        r.document_date,
        r.page_count,
        r.ocr_confidence,
        r.classification_confidence,
        r.quality_status,
        r.quality_score ?? '',
        r.indexed_at,
      ]
        .map(csvEscape)
        .join(',')
    ),
  ].join('\n');
}

export function buildQuarantineCsv(reports: QAReport[], redact: boolean): string {
  const header = [
    'report_id',
    'source_file',
    'action',
    'quality_status',
    'classification',
    'patient_id',
    'extracted_date',
    'retry_count',
    'error_count',
    'warning_count',
    'primary_issue_code',
    'primary_issue_message',
    'lifecycle_state',
    'created_at',
  ];
  return [
    header.join(','),
    ...reports.map((r) => {
      const patient = redact && r.extracted_patient_id ? maskIdentifier(r.extracted_patient_id) : r.extracted_patient_id;
      return [
        r.report_id,
        r.source_file,
        r.action,
        r.quality_status,
        r.classification,
        patient ?? '',
        r.extracted_date ?? '',
        r.retry_count,
        r.error_count,
        r.warning_count,
        r.findings[0]?.code ?? '',
        r.findings[0]?.message ?? '',
        r.lifecycle_state ?? '',
        r.created_at,
      ]
        .map(csvEscape)
        .join(',');
    }),
  ].join('\n');
}

export function buildAuditCsv(events: AuditEvent[]): string {
  const header = [
    'event_id',
    'timestamp',
    'event_type',
    'actor',
    'source_file',
    'batch_id',
    'report_id',
    'summary',
  ];
  return [
    header.join(','),
    ...events.map((e) =>
      [
        e.event_id,
        e.timestamp,
        e.event_type,
        e.actor,
        e.source_file ?? '',
        e.batch_id ?? '',
        e.report_id ?? '',
        e.summary,
      ]
        .map(csvEscape)
        .join(',')
    ),
  ].join('\n');
}

export function buildBatchCsv(batch: BatchResult, redact: boolean): string {
  const header = [
    'batch_id',
    'source_file',
    'action',
    'quality_status',
    'classification',
    'patient_id',
    'barcode',
    'ocr_confidence',
    'sharpness',
    'retry_count',
    'error_count',
    'warning_count',
    'lifecycle_state',
  ];
  return [
    header.join(','),
    ...batch.reports.map((r) => {
      const patient =
        redact && r.extracted_patient_id
          ? maskIdentifier(r.extracted_patient_id)
          : r.extracted_patient_id ?? '';
      return [
        batch.batch_id,
        r.source_file,
        r.action,
        r.quality_status,
        r.classification,
        patient,
        r.index_record?.barcode ?? '',
        r.metrics.ocr_confidence ?? '',
        r.metrics.sharpness ?? '',
        r.retry_count,
        r.error_count,
        r.warning_count,
        r.lifecycle_state ?? '',
      ]
        .map(csvEscape)
        .join(',');
    }),
  ].join('\n');
}
