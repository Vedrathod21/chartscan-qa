/**
 * CHARTSCAN QA — Document Classifier
 * Keyword + pattern based clinical document type classification.
 */

import { type ChartScanConfig, createDefaultConfig } from './config';
import { DocumentType } from './models';

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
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

  classify(text: string): [DocumentType, number] {
    if (!text || !text.trim()) {
      return [DocumentType.UNKNOWN, 0.0];
    }

    const textLower = text.toLowerCase();
    const scores = new Map<DocumentType, number>();

    for (const [dtype, patterns] of this.compiled.entries()) {
      let hits = 0;
      for (const p of patterns) {
        if (p.test(textLower)) {
          hits += 1;
        }
      }
      if (hits > 0) {
        scores.set(dtype, hits / Math.max(patterns.length, 1));
      }
    }

    if (scores.size === 0) {
      return [DocumentType.UNKNOWN, 0.0];
    }

    let bestType = DocumentType.UNKNOWN;
    let bestRaw = -1;
    for (const [dtype, score] of scores.entries()) {
      if (score > bestRaw) {
        bestType = dtype;
        bestRaw = score;
      }
    }

    const base = Math.min(0.95, 0.55 + bestRaw * 0.5);
    const head = textLower.slice(0, 400);
    let boost = 0.0;
    for (const pat of this.compiled.get(bestType) ?? []) {
      if (pat.test(head)) {
        boost = 0.2;
        break;
      }
    }

    const confidence = Math.min(1.0, base + boost);
    if (confidence < this.config.classification_confidence_threshold) {
      return [DocumentType.UNKNOWN, confidence];
    }

    return [bestType, Math.round(confidence * 10000) / 10000];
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

  extractDocumentDate(text: string): string | null {
    const labeled = text.match(
      /(?:Date|DOS|Service\s*Date|Document\s*Date|Admission\s*Date)\s*[:\-]?\s*(\d{1,2}[/\-.]\d{1,2}[/\-.]\d{2,4}|\d{4}[/\-.]\d{1,2}[/\-.]\d{1,2})/i
    );
    if (labeled?.[1]) {
      return DocumentClassifier.normalizeDate(labeled[1]);
    }

    const fallback = text.match(/\b(\d{1,2}[/\-.]\d{1,2}[/\-.]\d{2,4})\b/);
    if (fallback?.[1]) {
      return DocumentClassifier.normalizeDate(fallback[1]);
    }
    return null;
  }

  static normalizeDate(raw: string): string {
    const normalized = raw.replace(/\./g, '/').replace(/-/g, '/');
    const parts = normalized.split('/');
    if (parts.length !== 3) return raw;
    let [a, b, c] = parts;
    if (c.length === 2) {
      c = Number.parseInt(c, 10) < 50 ? `20${c}` : `19${c}`;
    }
    const ai = Number.parseInt(a, 10);
    const bi = Number.parseInt(b, 10);
    const ci = Number.parseInt(c, 10);
    if (ai <= 12 && bi <= 31) {
      return `${c}-${String(ai).padStart(2, '0')}-${String(bi).padStart(2, '0')}`;
    }
    if (a.length === 4) {
      return `${a}-${String(bi).padStart(2, '0')}-${String(ci).padStart(2, '0')}`;
    }
    return `${c}-${String(ai).padStart(2, '0')}-${String(bi).padStart(2, '0')}`;
  }
}
