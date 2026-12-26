/**
 * CHARTSCAN QA — Domain Models
 * Closed-loop scan quality, classification, and indexing records.
 */

export enum DocumentType {
  PROGRESS_NOTE = 'PROGRESS_NOTE',
  H_AND_P = 'H_AND_P',
  DISCHARGE_SUMMARY = 'DISCHARGE_SUMMARY',
  OPERATIVE_REPORT = 'OPERATIVE_REPORT',
  CONSULT = 'CONSULT',
  LAB_RESULT = 'LAB_RESULT',
  RADIOLOGY = 'RADIOLOGY',
  MEDICATION_LIST = 'MEDICATION_LIST',
  CONSENT = 'CONSENT',
  ORDER = 'ORDER',
  NURSING_NOTE = 'NURSING_NOTE',
  FACE_SHEET = 'FACE_SHEET',
  UNKNOWN = 'UNKNOWN',
}

export enum ScanQuality {
  PASS = 'PASS',
  FAIL = 'FAIL',
  WARNING = 'WARNING',
  QUARANTINE = 'QUARANTINE',
}

export enum FindingSeverity {
  INFO = 'INFO',
  WARNING = 'WARNING',
  ERROR = 'ERROR',
  CRITICAL = 'CRITICAL',
}

export interface QAFinding {
  code: string;
  message: string;
  severity: FindingSeverity;
  metric: string | null;
  value: number | null;
  threshold: number | null;
}

export interface IndexRecord {
  record_id: string;
  source_file: string;
  patient_id: string | null;
  document_type: DocumentType;
  document_date: string | null;
  page_count: number;
  barcode: string | null;
  classification_confidence: number;
  ocr_confidence: number;
  quality_status: ScanQuality;
  indexed_at: string;
  metadata: Record<string, unknown>;
}

export interface QAReport {
  report_id: string;
  source_file: string;
  quality_status: ScanQuality;
  findings: QAFinding[];
  metrics: Record<string, number>;
  classification: DocumentType;
  classification_confidence: number;
  extracted_patient_id: string | null;
  extracted_date: string | null;
  ocr_text_preview: string;
  index_record: IndexRecord | null;
  retry_count: number;
  action: 'INDEXED' | 'QUARANTINED' | 'RETRY' | 'FAILED' | 'PASSED_NOT_PROMOTED' | 'NONE';
  created_at: string;
  error_count: number;
  warning_count: number;
}

export interface BatchSummary {
  batch_id: string;
  total: number;
  passed: number;
  failed: number;
  quarantined: number;
  indexed: number;
  pass_rate: number;
  started_at: string;
  finished_at: string | null;
}

export interface BatchResult extends BatchSummary {
  reports: QAReport[];
}

export interface DocumentInput {
  file?: string;
  source_file?: string;
  text?: string;
  metrics?: Partial<Record<string, number>>;
  ocr_confidence?: number;
  page_count?: number;
}

export function countErrors(findings: QAFinding[]): number {
  return findings.filter(
    (f) => f.severity === FindingSeverity.ERROR || f.severity === FindingSeverity.CRITICAL
  ).length;
}

export function countWarnings(findings: QAFinding[]): number {
  return findings.filter((f) => f.severity === FindingSeverity.WARNING).length;
}
