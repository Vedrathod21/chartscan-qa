/**
 * CHARTSCAN QA — Repository Abstraction & Index Version History (Phase 5 Local Persistence)
 * Provides a clean storage interface backed by local JSON/JSONL files when Cloud SQL / PostgreSQL
 * is not enabled. Tracks immutable version snapshots whenever an indexed record is created or updated
 * so re-indexing and rollback history remain auditable.
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { IndexRecord } from './models';

export interface IndexVersionEntry {
  version_id: string;
  version: number;
  record_id: string;
  source_file: string;
  barcode: string | null;
  patient_id: string | null;
  document_type: string;
  document_date: string | null;
  reason: string;
  actor: string;
  created_at: string;
  snapshot: IndexRecord;
}

export interface DocumentRepository {
  readonly backend: 'local_json' | 'postgresql';
  recordVersion(record: IndexRecord, opts?: { reason?: string; actor?: string }): IndexVersionEntry;
  listVersions(sourceFile?: string): IndexVersionEntry[];
}

function safeKey(value: string): string {
  return path.basename(value).replace(/[^\w.\-]+/g, '_');
}

export class LocalJsonVersionRepository implements DocumentRepository {
  readonly backend = 'local_json' as const;
  private readonly versionsDir: string;

  constructor(workspaceDir: string) {
    this.versionsDir = path.resolve(workspaceDir, 'index_versions');
  }

  private filePathFor(sourceFile: string): string {
    const target = path.resolve(this.versionsDir, `${safeKey(sourceFile)}.versions.json`);
    if (!target.startsWith(this.versionsDir + path.sep)) {
      throw new Error('Invalid source file path for version store.');
    }
    return target;
  }

  recordVersion(
    record: IndexRecord,
    opts?: { reason?: string; actor?: string }
  ): IndexVersionEntry {
    fs.mkdirSync(this.versionsDir, { recursive: true });
    const existing = this.listVersions(record.source_file);
    const nextVersion = existing.length > 0 ? existing[0].version + 1 : 1;

    const entry: IndexVersionEntry = {
      version_id: crypto.randomUUID(),
      version: nextVersion,
      record_id: record.record_id,
      source_file: record.source_file,
      barcode: record.barcode,
      patient_id: record.patient_id,
      document_type: record.document_type,
      document_date: record.document_date,
      reason: opts?.reason ?? (nextVersion === 1 ? 'INITIAL_INDEX' : 'REINDEX_UPDATE'),
      actor: opts?.actor ?? 'system',
      created_at: new Date().toISOString(),
      snapshot: record,
    };

    const updated = [entry, ...existing].slice(0, 50);
    fs.writeFileSync(this.filePathFor(record.source_file), JSON.stringify(updated, null, 2), 'utf-8');
    return entry;
  }

  listVersions(sourceFile?: string): IndexVersionEntry[] {
    if (!fs.existsSync(this.versionsDir)) return [];

    if (sourceFile) {
      const target = this.filePathFor(sourceFile);
      if (!fs.existsSync(target)) return [];
      try {
        const parsed = JSON.parse(fs.readFileSync(target, 'utf-8')) as IndexVersionEntry[];
        return Array.isArray(parsed)
          ? parsed.sort((a, b) => b.version - a.version)
          : [];
      } catch {
        return [];
      }
    }

    const all: IndexVersionEntry[] = [];
    for (const file of fs.readdirSync(this.versionsDir)) {
      if (!file.endsWith('.versions.json')) continue;
      const full = path.resolve(this.versionsDir, file);
      if (!full.startsWith(this.versionsDir + path.sep)) continue;
      try {
        const parsed = JSON.parse(fs.readFileSync(full, 'utf-8')) as IndexVersionEntry[];
        if (Array.isArray(parsed)) all.push(...parsed);
      } catch {
        // Ignore corrupt version file
      }
    }
    return all.sort((a, b) => b.created_at.localeCompare(a.created_at));
  }
}
