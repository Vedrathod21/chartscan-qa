/**
 * CHARTSCAN QA — Hybrid Clinical Document Classifier & Metadata Extractor
 * Multi-signal rule classification, ambiguity detection, page boundaries,
 * and multi-field patient/clinical metadata extraction with conflict detection.
 */

import { type ChartScanConfig, createDefaultConfig } from './config';
import {
  type ClassificationAlternative,
  type ClinicalMetadata,
  DocumentType,
  type ExtractedField,
  type PageClassification,
} from './models';

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export interface DetailedClassification {
  document_type: DocumentType;
  confidence: number;
  alternatives: ClassificationAlternative[];
  ambiguous: boolean;
  page_classifications: PageClassification[];
}

export class DocumentClassifier {
  readonly config: ChartScanConfig;
  private readonly compiled: Map<DocumentType, RegExp[]> = new Map();

  constructor(config?: ChartScanConfig) {
    this.config = config ?? createDefaultConfig();
    this.buildPatterns();
  }

  private buildPatterns(): void {
    for (const [label, keywords] of Object.entries(this.config.type_keywords)) {
      const dtype = Object.values(DocumentType).includes(label as DocumentType)
        ? (label as DocumentType)
        : DocumentType.UNKNOWN;
      const patterns = keywords.map((kw) => new RegExp(escapeRegex(kw), 'i'));
      this.compiled.set(dtype, patterns);
    }
  }

  /** Backward-compatible single-label classification. */
  classify(text: string): [DocumentType, number] {
    const detailed = this.classifyDetailed(text);
    return [detailed.document_type, detailed.confidence];
  }

  /** Multi-signal classification with alternatives, ambiguity flag, and page boundaries. */
  classifyDetailed(text: string): DetailedClassification {
    if (!text || !text.trim()) {
      return {
        document_type: DocumentType.UNKNOWN,
        confidence: 0.0,
        alternatives: [],
        ambiguous: false,
        page_classifications: [],
      };
    }

    const pages = DocumentClassifier.splitPages(text);
    const pageClassifications: PageClassification[] = [];
    let prevType: DocumentType | null = null;

    pages.forEach((pageText, idx) => {
      const res = this.scoreText(pageText);
      const isBoundary =
        idx === 0 ||
        (res.document_type !== DocumentType.UNKNOWN &&
          prevType !== null &&
          res.document_type !== prevType);
      pageClassifications.push({
        page_number: idx + 1,
        document_type: res.document_type,
        confidence: res.confidence,
        char_count: pageText.length,
        boundary_start: isBoundary,
      });
      if (res.document_type !== DocumentType.UNKNOWN) {
        prevType = res.document_type;
      }
    });

    const overall = this.scoreText(text);
    const top2 = overall.alternatives;
    const ambiguous =
      top2.length >= 2 &&
      overall.document_type !== DocumentType.UNKNOWN &&
      Math.abs(top2[0].confidence - top2[1].confidence) < this.config.ambiguity_margin &&
      top2[1].confidence >= this.config.classification_confidence_threshold;

    return {
      document_type: overall.document_type,
      confidence: overall.confidence,
      alternatives: overall.alternatives,
      ambiguous,
      page_classifications: pageClassifications,
    };
  }

  private scoreText(text: string): {
    document_type: DocumentType;
    confidence: number;
    alternatives: ClassificationAlternative[];
  } {
    const textLower = text.toLowerCase();
    const head = textLower.slice(0, 400);
    const candidates: ClassificationAlternative[] = [];

    for (const [dtype, patterns] of this.compiled.entries()) {
      let hits = 0;
      let headerHit = false;
      for (const p of patterns) {
        if (p.test(textLower)) {
          hits += 1;
          if (!headerHit && p.test(head)) {
            headerHit = true;
          }
        }
      }
      if (hits > 0) {
        const raw = hits / Math.max(patterns.length, 1);
        const base = Math.min(0.95, 0.55 + raw * 0.5);
        const boost = headerHit ? 0.2 : 0.0;
        const confidence = Math.round(Math.min(1.0, base + boost) * 10000) / 10000;
        candidates.push({ document_type: dtype, confidence, hits });
      }
    }

    if (candidates.length === 0) {
      return { document_type: DocumentType.UNKNOWN, confidence: 0.0, alternatives: [] };
    }

    candidates.sort((a, b) => {
      if (b.confidence !== a.confidence) return b.confidence - a.confidence;
      return b.hits - a.hits;
    });

    const best = candidates[0];
    if (best.confidence < this.config.classification_confidence_threshold) {
      return {
        document_type: DocumentType.UNKNOWN,
        confidence: best.confidence,
        alternatives: candidates.slice(0, 3),
      };
    }

    return {
      document_type: best.document_type,
      confidence: best.confidence,
      alternatives: candidates.slice(0, 3),
    };
  }

  static splitPages(text: string): string[] {
    if (!text) return [];
    const byFormFeed = text.split(/\f+/);
    if (byFormFeed.length > 1) {
      return byFormFeed.map((p) => p.trim()).filter((p) => p.length > 0);
    }
    const byMarker = text.split(/(?:^|\n)\s*[-=]{3,}\s*Page\s+\d+\s*[-=]{3,}\s*(?:\n|$)/i);
    if (byMarker.length > 1) {
      return byMarker.map((p) => p.trim()).filter((p) => p.length > 0);
    }
    return [text.trim()];
  }

  extractPatientId(text: string): string | null {
    const patterns = [
      /(?:MRN|Medical\s*Record\s*(?:No|Number|#)|Patient\s*ID|Pt\.?\s*ID)\s*[:#]?\s*([A-Z0-9\-]{2,20})/i,
      /(?:MRN)\s*([A-Z0-9\-]{2,15})/i,
      /Patient\s*(?:#|No\.?)\s*([A-Z0-9\-]{2,20})/i,
    ];
    for (const pat of patterns) {
      const m = text.match(pat);
      if (m?.[1]) {
        return m[1].trim().toUpperCase();
      }
    }
    return null;
  }

  extractAllPatientIds(text: string): string[] {
    const found = new Set<string>();
    const patterns = [
      /(?:MRN|Medical\s*Record\s*(?:No|Number|#)|Patient\s*ID|Pt\.?\s*ID)\s*[:#]?\s*([A-Z0-9\-]{2,20})/gi,
      /Patient\s*(?:#|No\.?)\s*([A-Z0-9\-]{2,20})/gi,
    ];
    for (const pat of patterns) {
      for (const m of text.matchAll(pat)) {
        if (m[1]) {
          found.add(m[1].trim().toUpperCase());
        }
      }
    }
    return Array.from(found);
  }

  extractDocumentDate(text: string): string | null {
    const labeled = text.match(
      /(?:Date|DOS|Service\s*Date|Document\s*Date|Admission\s*Date)\s*[:\-]?\s*(\d{1,2}[/\-.]\d{1,2}[/\-.]\d{2,4}|\d{4}[/\-.]\d{1,2}[/\-.]\d{1,2})/i
    );
    if (labeled?.[1]) {
      const iso = DocumentClassifier.normalizeDate(labeled[1]);
      return DocumentClassifier.isValidIsoDate(iso) ? iso : null;
    }

    const fallback = text.match(/\b(\d{1,2}[/\-.]\d{1,2}[/\-.]\d{2,4})\b/);
    if (fallback?.[1]) {
      const iso = DocumentClassifier.normalizeDate(fallback[1]);
      return DocumentClassifier.isValidIsoDate(iso) ? iso : null;
    }
    return null;
  }

  extractClinicalMetadata(text: string): ClinicalMetadata {
    const extract = (
      pattern: RegExp,
      sourcePattern: string,
      confidence: number,
      transform?: (val: string) => string
    ): ExtractedField | null => {
      const m = text.match(pattern);
      if (!m?.[1]) return null;
      const cleaned = m[1].trim();
      if (!cleaned) return null;
      return {
        value: transform ? transform(cleaned) : cleaned,
        confidence,
        source_pattern: sourcePattern,
      };
    };

    const allIds = this.extractAllPatientIds(text);
    const primaryMrn = this.extractPatientId(text);
    const primaryDate = this.extractDocumentDate(text);

    const metadata: ClinicalMetadata = {
      patient_id: primaryMrn
        ? {
            value: primaryMrn,
            confidence: allIds.length > 1 ? 0.45 : 0.92,
            source_pattern: 'labeled_mrn',
          }
        : null,
      patient_name: extract(
        /(?:Patient\s*Name|Pt\.?\s*Name)\s*[:\-]\s*([A-Za-z][A-Za-z ,.'\-]{1,60}?)(?=\n|$|MRN|DOB|Date|Age|Sex)/i,
        'labeled_patient_name',
        0.85
      ),
      dob: extract(
        /(?:DOB|Date\s*of\s*Birth)\s*[:\-]?\s*(\d{1,2}[/\-.]\d{1,2}[/\-.]\d{2,4}|\d{4}[/\-.]\d{1,2}[/\-.]\d{1,2})/i,
        'labeled_dob',
        0.9,
        DocumentClassifier.normalizeDate
      ),
      encounter_id: extract(
        /(?:Encounter\s*(?:ID|No\.?|#)|Visit\s*(?:ID|No\.?|#)|CSN)\s*[:#]?\s*([A-Z0-9\-]{3,24})/i,
        'labeled_encounter_id',
        0.88,
        (v) => v.toUpperCase()
      ),
      admission_date: extract(
        /(?:Admission\s*Date|Admit\s*Date|DOA)\s*[:\-]?\s*(\d{1,2}[/\-.]\d{1,2}[/\-.]\d{2,4}|\d{4}[/\-.]\d{1,2}[/\-.]\d{1,2})/i,
        'labeled_admission_date',
        0.88,
        DocumentClassifier.normalizeDate
      ),
      discharge_date: extract(
        /(?:Discharge\s*Date|DOD)\s*[:\-]?\s*(\d{1,2}[/\-.]\d{1,2}[/\-.]\d{2,4}|\d{4}[/\-.]\d{1,2}[/\-.]\d{1,2})/i,
        'labeled_discharge_date',
        0.88,
        DocumentClassifier.normalizeDate
      ),
      service_date: extract(
        /(?:Service\s*Date|DOS)\s*[:\-]?\s*(\d{1,2}[/\-.]\d{1,2}[/\-.]\d{2,4}|\d{4}[/\-.]\d{1,2}[/\-.]\d{1,2})/i,
        'labeled_service_date',
        0.88,
        DocumentClassifier.normalizeDate
      ),
      document_date: primaryDate
        ? {
            value: primaryDate,
            confidence: 0.85,
            source_pattern: 'labeled_or_first_date',
          }
        : null,
      provider_name: extract(
        /(?:Provider|Physician|Attending|Author|Signed\s*by)\s*[:\-]\s*([A-Za-z][A-Za-z ,.'\-]{1,60}?)(?=\n|$|Department|Facility|Date)/i,
        'labeled_provider',
        0.8
      ),
      department: extract(
        /(?:Department|Unit|Service\s*Line)\s*[:\-]\s*([A-Za-z0-9][A-Za-z0-9 &/\-]{1,40}?)(?=\n|$|Facility|Provider|Date)/i,
        'labeled_department',
        0.8
      ),
      facility: extract(
        /(?:Facility|Hospital|Clinic|Center)\s*[:\-]\s*([A-Za-z0-9][A-Za-z0-9 &.,'\-]{1,60}?)(?=\n|$|Department|Provider|Date)/i,
        'labeled_facility',
        0.8
      ),
      accession_number: extract(
        /(?:Accession\s*(?:No\.?|Number|#)?)\s*[:#]?\s*([A-Z0-9\-]{3,24})/i,
        'labeled_accession',
        0.86,
        (v) => v.toUpperCase()
      ),
      conflicting_patient_ids: allIds.length > 1 ? allIds : [],
      missing_recommended_fields: [],
    };

    const missing: string[] = [];
    if (!metadata.patient_id) missing.push('patient_id');
    if (!metadata.document_date) missing.push('document_date');
    if (!metadata.encounter_id) missing.push('encounter_id');
    if (!metadata.provider_name) missing.push('provider_name');
    metadata.missing_recommended_fields = missing;

    return metadata;
  }

  static normalizeDate(raw: string): string {
    const normalized = raw.replace(/\./g, '/').replace(/-/g, '/');
    const parts = normalized.split('/');
    if (parts.length !== 3) return raw;
    let [a, b, c] = parts;
    const ai = Number.parseInt(a, 10);
    const bi = Number.parseInt(b, 10);
    if (a.length === 4) {
      const di = Number.parseInt(c, 10);
      return `${a}-${String(bi).padStart(2, '0')}-${String(di).padStart(2, '0')}`;
    }
    if (c.length === 2) {
      c = Number.parseInt(c, 10) < 50 ? `20${c}` : `19${c}`;
    }
    if (ai <= 12 && bi <= 31) {
      return `${c}-${String(ai).padStart(2, '0')}-${String(bi).padStart(2, '0')}`;
    }
    return `${c}-${String(ai).padStart(2, '0')}-${String(bi).padStart(2, '0')}`;
  }

  static isValidIsoDate(iso: string): boolean {
    const m = iso.match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (!m) return false;
    const year = Number.parseInt(m[1], 10);
    const month = Number.parseInt(m[2], 10);
    const day = Number.parseInt(m[3], 10);
    if (year < 1900 || year > 2100 || month < 1 || month > 12 || day < 1 || day > 31) {
      return false;
    }
    const d = new Date(Date.UTC(year, month - 1, day));
    return d.getUTCFullYear() === year && d.getUTCMonth() === month - 1 && d.getUTCDate() === day;
  }
}
