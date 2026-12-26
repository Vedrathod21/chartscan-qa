/**
 * CHARTSCAN QA — Configuration
 * Cloud Dynasty Design Tokens & Operational Thresholds
 */

export interface ChartScanConfig {
  brand: string;
  product: string;
  tagline: string;

  // Quality thresholds (0–100)
  min_sharpness: number;
  min_contrast: number;
  min_brightness: number;
  max_brightness: number;
  min_ocr_confidence: number;
  max_skew_degrees: number;
  min_page_coverage: number;

  // Weighted quality scoring
  quality_weights: Record<string, number>;

  // Classification
  classification_confidence_threshold: number;
  ambiguity_margin: number;
  unknown_label: string;

  // Indexing
  require_patient_id: boolean;
  require_document_date: boolean;
  require_document_type: boolean;
  auto_barcode_if_missing: boolean;
  flag_duplicate_content: boolean;
  manual_review_on_ambiguity: boolean;

  // Closed-loop
  max_auto_retry: number;
  quarantine_on_fail: boolean;
  promote_on_pass: boolean;

  // File validation limits
  max_text_bytes: number;
  allowed_extensions: string[];

  // Paths
  ingest_dir: string;
  quarantine_dir: string;
  indexed_dir: string;
  reports_dir: string;
  audit_dir: string;

  // Document type keywords (18 clinical hybrid record types)
  type_keywords: Record<string, string[]>;

  // Cloud Dynasty colour tokens
  colors: Record<string, string>;
}

export function createDefaultConfig(overrides?: Partial<ChartScanConfig>): ChartScanConfig {
  const base: ChartScanConfig = {
    brand: 'Cloud Dynasty',
    product: 'CHARTSCAN QA',
    tagline: 'Beyond Boundaries. Beyond Time.',

    min_sharpness: 40.0,
    min_contrast: 25.0,
    min_brightness: 20.0,
    max_brightness: 90.0,
    min_ocr_confidence: 55.0,
    max_skew_degrees: 5.0,
    min_page_coverage: 0.7,

    quality_weights: {
      ocr_confidence: 0.3,
      sharpness: 0.2,
      contrast: 0.15,
      brightness: 0.1,
      skew_degrees: 0.1,
      page_coverage: 0.15,
    },

    classification_confidence_threshold: 0.65,
    ambiguity_margin: 0.08,
    unknown_label: 'UNKNOWN',

    require_patient_id: true,
    require_document_date: false,
    require_document_type: true,
    auto_barcode_if_missing: true,
    flag_duplicate_content: true,
    manual_review_on_ambiguity: true,

    max_auto_retry: 2,
    quarantine_on_fail: true,
    promote_on_pass: true,

    max_text_bytes: 5 * 1024 * 1024,
    allowed_extensions: ['.txt', '.json', '.pdf', '.png', '.jpg', '.jpeg', '.tif', '.tiff'],

    ingest_dir: 'inbox',
    quarantine_dir: 'quarantine',
    indexed_dir: 'indexed',
    reports_dir: 'reports',
    audit_dir: 'audit',

    type_keywords: {
      PROGRESS_NOTE: ['progress note', 'progress notes', 'daily progress', 'soap note'],
      H_AND_P: ['history and physical', 'h&p', 'history & physical', 'admission h&p'],
      DISCHARGE_SUMMARY: ['discharge summary', 'discharge note', 'hospital course'],
      OPERATIVE_REPORT: ['operative report', 'op report', 'operative note', 'surgery report'],
      CONSULT: ['consultation', 'consult note', 'consult report'],
      LAB_RESULT: ['laboratory', 'lab result', 'lab report', 'blood chemistry', 'cbc', 'bmp'],
      RADIOLOGY: ['radiology', 'imaging report', 'x-ray', 'ct scan', 'mri', 'ultrasound'],
      MEDICATION_LIST: ['medication list', 'med list', 'current medications', 'rx list'],
      CONSENT: ['informed consent', 'consent form', 'procedure consent'],
      ORDER: ['physician order', 'order sheet', 'orders'],
      NURSING_NOTE: ['nursing note', 'nurse note', 'nursing assessment'],
      FACE_SHEET: ['face sheet', 'facesheet', 'demographic', 'admission sheet'],
      ED_NOTE: ['emergency department', 'ed note', 'er note', 'triage note', 'emergency medicine'],
      ANESTHESIA_RECORD: ['anesthesia record', 'anesthesia note', 'pre-anesthesia', 'intraoperative anesthesia'],
      PATHOLOGY_REPORT: ['pathology report', 'surgical pathology', 'histopathology', 'biopsy report', 'cytology'],
      REFERRAL: ['referral', 'referral form', 'specialist referral', 'referred to'],
      INSURANCE_DOC: ['insurance', 'authorization', 'pre-authorization', 'explanation of benefits', 'policy number'],
    },

    colors: {
      black: '#030509',
      midnight: '#080F1D',
      surface: '#101827',
      ivory: '#F4F3EF',
      muted: '#929CAB',
      silver: '#D9E0E8',
      platinum: '#AAB7C8',
      gold: '#C8A96B',
      blue: '#315D91',
      violet: '#6550A0',
      border: '#252F3D',
    },
  };

  if (!overrides) return base;
  return {
    ...base,
    ...overrides,
    quality_weights: overrides.quality_weights ?? base.quality_weights,
    allowed_extensions: overrides.allowed_extensions ?? base.allowed_extensions,
    type_keywords: overrides.type_keywords ?? base.type_keywords,
    colors: overrides.colors ?? base.colors,
  };
}
