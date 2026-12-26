/**
 * CHARTSCAN QA — Auto-Indexer
 * Builds structured index records and barcode tokens for chart retrieval.
 */

import { createHash, randomUUID } from 'node:crypto';
import { type ChartScanConfig, createDefaultConfig } from './config';
import { DocumentType, type IndexRecord, ScanQuality } from './models';

export interface BuildRecordParams {
  source_file: string;
  document_type: DocumentType;
  classification_confidence: number;
  quality_status: ScanQuality;
  patient_id?: string | null;
  document_date?: string | null;
  ocr_confidence?: number;
  page_count?: number;
  barcode?: string | null;
  extra_metadata?: Record<string, unknown>;
}

export class AutoIndexer {
  readonly config: ChartScanConfig;

  constructor(config?: ChartScanConfig) {
    this.config = config ?? createDefaultConfig();
  }

  buildRecord(params: BuildRecordParams): IndexRecord {
    const patientId = params.patient_id ?? null;
    let barcode = params.barcode ?? null;
    if (barcode === null && this.config.auto_barcode_if_missing) {
      barcode = AutoIndexer.generateBarcode(
        params.source_file,
        patientId,
        params.document_type
      );
    }

    return {
      record_id: randomUUID(),
      source_file: params.source_file,
      patient_id: patientId,
      document_type: params.document_type,
      document_date: params.document_date ?? null,
      page_count: params.page_count ?? 1,
      barcode,
      classification_confidence: params.classification_confidence,
      ocr_confidence: params.ocr_confidence ?? 0.0,
      quality_status: params.quality_status,
      indexed_at: new Date().toISOString(),
      metadata: params.extra_metadata ?? {},
    };
  }

  validateForIndex(record: IndexRecord): string[] {
    const errors: string[] = [];
    const cfg = this.config;

    if (cfg.require_patient_id && !record.patient_id) {
      errors.push('Missing patient_id / MRN');
    }

    if (cfg.require_document_type && record.document_type === DocumentType.UNKNOWN) {
      errors.push('Document type UNKNOWN — classification failed');
    }

    if (cfg.require_document_date && !record.document_date) {
      errors.push('Missing document date');
    }

    if (
      record.quality_status === ScanQuality.FAIL ||
      record.quality_status === ScanQuality.QUARANTINE
    ) {
      errors.push(`Quality status blocks indexing: ${record.quality_status}`);
    }

    return errors;
  }

  static generateBarcode(
    sourceFile: string,
    patientId: string | null,
    documentType: DocumentType
  ): string {
    const seed = `${sourceFile}|${patientId || 'NA'}|${documentType}`;
    const digest = createHash('sha256').update(seed, 'utf-8').digest('hex').slice(0, 12).toUpperCase();
    return `CD-${digest}`;
  }
}
