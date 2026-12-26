/**
 * CHARTSCAN QA — Full-Text Search, Filters & Saved Searches Engine
 */

import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { IndexRecord, QAReport } from './models';

export interface SearchQuery {
  q?: string;
  document_type?: string;
  mrn?: string;
  barcode?: string;
  facility?: string;
  department?: string;
  provider?: string;
  action?: string;
  date_from?: string;
  date_to?: string;
  sort?: 'newest' | 'oldest' | 'ocr_desc' | 'file_asc';
  page?: number;
  limit?: number;
}

export interface SearchHit {
  id: string;
  source_file: string;
  action: string;
  quality_status: string;
  document_type: string;
  patient_id: string | null;
  document_date: string | null;
  barcode: string | null;
  ocr_confidence: number | null;
  quality_score: number | null;
  provider: string | null;
  department: string | null;
  facility: string | null;
  created_at: string;
  match_snippet: string | null;
  report: QAReport;
  index_record: IndexRecord | null;
}

export interface SearchResponse {
  total: number;
  page: number;
  limit: number;
  total_pages: number;
  hits: SearchHit[];
}

export interface SavedSearch {
  id: string;
  name: string;
  query: SearchQuery;
  created_at: string;
}

function buildSnippet(text: string, needle: string): string | null {
  if (!text || !needle) return null;
  const idx = text.toLowerCase().indexOf(needle.toLowerCase());
  if (idx === -1) return null;
  const start = Math.max(0, idx - 32);
  const end = Math.min(text.length, idx + needle.length + 48);
  const prefix = start > 0 ? '…' : '';
  const suffix = end < text.length ? '…' : '';
  return `${prefix}${text.slice(start, end).replace(/\s+/g, ' ').trim()}${suffix}`;
}

export function searchDocuments(
  indexedReports: QAReport[],
  quarantinedReports: QAReport[],
  indexedRecords: IndexRecord[],
  params: SearchQuery
): SearchResponse {
  const recordByFile = new Map<string, IndexRecord>();
  for (const rec of indexedRecords) {
    recordByFile.set(rec.source_file, rec);
  }

  const allReports = [...indexedReports, ...quarantinedReports];
  const q = (params.q ?? '').trim().toLowerCase();
  const mrn = (params.mrn ?? '').trim().toLowerCase();
  const barcode = (params.barcode ?? '').trim().toLowerCase();
  const docType = (params.document_type ?? '').trim().toUpperCase();
  const facility = (params.facility ?? '').trim().toLowerCase();
  const department = (params.department ?? '').trim().toLowerCase();
  const provider = (params.provider ?? '').trim().toLowerCase();
  const action = (params.action ?? '').trim().toUpperCase();
  const dateFrom = (params.date_from ?? '').trim();
  const dateTo = (params.date_to ?? '').trim();

  const matches: SearchHit[] = [];

  for (const r of allReports) {
    const rec = r.index_record ?? recordByFile.get(r.source_file) ?? null;
    const effectiveMrn = r.extracted_patient_id ?? rec?.patient_id ?? null;
    const effectiveDate = r.extracted_date ?? rec?.document_date ?? null;
    const effectiveBarcode = rec?.barcode ?? null;
    const meta = r.clinical_metadata ?? rec?.clinical_metadata;
    const docProvider = meta?.provider_name?.value ?? null;
    const docDept = meta?.department?.value ?? null;
    const docFacility = meta?.facility?.value ?? null;

    if (docType && docType !== 'ALL' && r.classification !== docType) continue;
    if (action && action !== 'ALL' && r.action !== action) continue;
    if (mrn && !(effectiveMrn ?? '').toLowerCase().includes(mrn)) continue;
    if (barcode && !(effectiveBarcode ?? '').toLowerCase().includes(barcode)) continue;
    if (facility && !(docFacility ?? '').toLowerCase().includes(facility)) continue;
    if (department && !(docDept ?? '').toLowerCase().includes(department)) continue;
    if (provider && !(docProvider ?? '').toLowerCase().includes(provider)) continue;
    if (dateFrom && (!effectiveDate || effectiveDate < dateFrom)) continue;
    if (dateTo && (!effectiveDate || effectiveDate > dateTo)) continue;

    let snippet: string | null = null;
    if (q) {
      const hay = [
        r.source_file,
        effectiveMrn ?? '',
        effectiveBarcode ?? '',
        r.classification,
        docProvider ?? '',
        docDept ?? '',
        docFacility ?? '',
        meta?.encounter_id?.value ?? '',
        r.ocr_text_preview ?? '',
      ]
        .join(' ')
        .toLowerCase();
      if (!hay.includes(q)) continue;
      snippet = buildSnippet(r.ocr_text_preview || '', q);
    }

    matches.push({
      id: r.report_id,
      source_file: r.source_file,
      action: r.action,
      quality_status: r.quality_status,
      document_type: r.classification,
      patient_id: effectiveMrn,
      document_date: effectiveDate,
      barcode: effectiveBarcode,
      ocr_confidence: r.metrics?.ocr_confidence ?? rec?.ocr_confidence ?? null,
      quality_score: r.quality_score ?? rec?.quality_score ?? null,
      provider: docProvider,
      department: docDept,
      facility: docFacility,
      created_at: r.created_at,
      match_snippet: snippet,
      report: r,
      index_record: rec,
    });
  }

  const sort = params.sort ?? 'newest';
  matches.sort((a, b) => {
    switch (sort) {
      case 'oldest':
        return a.created_at.localeCompare(b.created_at);
      case 'ocr_desc':
        return (b.ocr_confidence ?? -1) - (a.ocr_confidence ?? -1);
      case 'file_asc':
        return a.source_file.localeCompare(b.source_file);
      default:
        return b.created_at.localeCompare(a.created_at);
    }
  });

  const limit = Math.min(100, Math.max(1, Number(params.limit) || 20));
  const total = matches.length;
  const totalPages = Math.max(1, Math.ceil(total / limit));
  const page = Math.min(totalPages, Math.max(1, Number(params.page) || 1));
  const start = (page - 1) * limit;

  return {
    total,
    page,
    limit,
    total_pages: totalPages,
    hits: matches.slice(start, start + limit),
  };
}

export class SavedSearchStore {
  private readonly filePath: string;

  constructor(baseDir: string) {
    const dir = path.join(baseDir, 'config');
    fs.mkdirSync(dir, { recursive: true });
    this.filePath = path.join(dir, 'saved_searches.json');
  }

  list(): SavedSearch[] {
    if (!fs.existsSync(this.filePath)) return [];
    try {
      return JSON.parse(fs.readFileSync(this.filePath, 'utf-8')) as SavedSearch[];
    } catch {
      return [];
    }
  }

  add(name: string, query: SearchQuery): SavedSearch {
    const list = this.list();
    const item: SavedSearch = {
      id: randomUUID(),
      name: name.trim(),
      query,
      created_at: new Date().toISOString(),
    };
    list.unshift(item);
    fs.writeFileSync(this.filePath, JSON.stringify(list.slice(0, 50), null, 2), 'utf-8');
    return item;
  }

  remove(id: string): boolean {
    const list = this.list();
    const filtered = list.filter((s) => s.id !== id);
    if (filtered.length === list.length) return false;
    fs.writeFileSync(this.filePath, JSON.stringify(filtered, null, 2), 'utf-8');
    return true;
  }
}
