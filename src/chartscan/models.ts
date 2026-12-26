/**
 * CHARTSCAN QA — Domain Models
 * Closed-loop scan quality, classification, metadata extraction, and indexing records.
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
  ED_NOTE = 'ED_NOTE',
  ANESTHESIA_RECORD = 'ANESTHESIA_RECORD',
  PATHOLOGY_REPORT = 'PATHOLOGY_REPORT',
  REFERRAL = 'REFERRAL',
  INSURANCE_DOC = 'INSURANCE_DOC',
  OTHER = 'OTHER',
  UNKNOWN = 'UNKNOWN',
}

export enum ScanQuality {
  PASS = 'PASS',
  FAIL = 'FAIL',
  WARNING = 'WARNING',
  QUARANTINE = 'QUARANTINE',
  MANUAL_REVIEW = 'MANUAL_REVIEW',
}

export enum FindingSeverity {
  INFO = 'INFO',
  WARNING = 'WARNING',
  ERROR = 'ERROR',
  CRITICAL = 'CRITICAL',
}

export type MetricSource = 'provided' | 'estimated' | 'unavailable';

export interface QAFinding {
  code: string;
  message: string;
  severity: FindingSeverity;
  metric: string | null;
  value: number | null;
  threshold: number | null;
  affected_page?: number | null;
  recommendation?: string | null;
}

export interface ClassificationAlternative {
  document_type: DocumentType;
  confidence: number;
  hits: number;
}

export interface PageClassification {
  page_number: number;
  document_type: DocumentType;
  confidence: number;
  char_count: number;
  boundary_start: boolean;
}

export interface ExtractedField {
  value: string;
  confidence: number;
  source_pattern: string;
}

export interface ClinicalMetadata {
  patient_id?: ExtractedField | null;
  patient_name?: ExtractedField | null;
  dob?: ExtractedField | null;
  encounter_id?: ExtractedField | null;
  admission_date?: ExtractedField | null;
  discharge_date?: ExtractedField | null;
  service_date?: ExtractedField | null;
  document_date?: ExtractedField | null;
  provider_name?: ExtractedField | null;
  department?: ExtractedField | null;
  facility?: ExtractedField | null;
  accession_number?: ExtractedField | null;
  conflicting_patient_ids: string[];
  missing_recommended_fields: string[];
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
  content_hash?: string;
  quality_score?: number | null;
  clinical_metadata?: ClinicalMetadata;
  metadata: Record<string, unknown>;
}

export interface QAReport {
  report_id: string;
  source_file: string;
  quality_status: ScanQuality;
  quality_score?: number | null;
  findings: QAFinding[];
  metrics: Record<string, number>;
  metric_sources?: Record<string, MetricSource>;
  classification: DocumentType;
  classification_confidence: number;
  classification_alternatives?: ClassificationAlternative[];
  classification_ambiguous?: boolean;
  page_classifications?: PageClassification[];
  extracted_patient_id: string | null;
  extracted_date: string | null;
  clinical_metadata?: ClinicalMetadata;
  content_hash?: string;
  duplicate_of?: string | null;
  ocr_text_preview: string;
  index_record: IndexRecord | null;
  retry_count: number;
  action:
    | 'INDEXED'
    | 'QUARANTINED'
    | 'MANUAL_REVIEW'
    | 'APPROVED'
    | 'REJECTED'
    | 'RETRY'
    | 'FAILED'
    | 'PASSED_NOT_PROMOTED'
    | 'NONE';
  reviewer?: string | null;
  review_notes?: string | null;
  reviewed_at?: string | null;
  lifecycle_state?: string;
  lifecycle_history?: { from: string | null; to: string; at: string; reason: string }[];
  dead_letter?: boolean;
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
  manual_review?: number;
  indexed: number;
  duplicates?: number;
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

export type AuditEventType =
  | 'DOCUMENT_INGESTED'
  | 'QA_EVALUATED'
  | 'DUPLICATE_DETECTED'
  | 'CONFLICT_DETECTED'
  | 'INDEXED'
  | 'QUARANTINED'
  | 'MANUAL_REVIEW_REQUIRED'
  | 'REMEDIATED'
  | 'REVIEW_APPROVED'
  | 'REVIEW_REJECTED'
  | 'RESCAN_REQUESTED'
  | 'BATCH_COMPLETED'
  | 'CONFIG_UPDATED'
  | 'EXPORT_GENERATED'
  | 'AUTH_EVENT'
  | 'JOB_EVENT'
  | 'AI_ASSISTED_ANALYSIS'
  | 'WEBHOOK_DISPATCHED';

export interface AuditEvent {
  event_id: string;
  timestamp: string;
  event_type: AuditEventType;
  actor: string;
  source_file?: string | null;
  batch_id?: string | null;
  report_id?: string | null;
  summary: string;
  details?: Record<string, unknown>;
}

export function countErrors(findings: QAFinding[]): number {
  return findings.filter(
    (f) => f.severity === FindingSeverity.ERROR || f.severity === FindingSeverity.CRITICAL
  ).length;
}

export function countWarnings(findings: QAFinding[]): number {
  return findings.filter((f) => f.severity === FindingSeverity.WARNING).length;
}
