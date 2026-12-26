/**
 * CHARTSCAN QA — Append-Only Audit Trail & PHI Redaction Helpers
 */

import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { AuditEvent, AuditEventType, IndexRecord } from './models';

export class AuditLogger {
  private readonly logPath: string;

  constructor(baseDir: string, auditDir = 'audit') {
    const dir = path.join(baseDir, auditDir);
    fs.mkdirSync(dir, { recursive: true });
    this.logPath = path.join(dir, 'audit_log.jsonl');
  }

  append(event: {
    event_type: AuditEventType;
    actor?: string;
    source_file?: string | null;
    batch_id?: string | null;
    report_id?: string | null;
    summary: string;
    details?: Record<string, unknown>;
  }): AuditEvent {
    const entry: AuditEvent = {
      event_id: randomUUID(),
      timestamp: new Date().toISOString(),
      event_type: event.event_type,
      actor: event.actor || 'system',
      source_file: event.source_file ?? null,
      batch_id: event.batch_id ?? null,
      report_id: event.report_id ?? null,
      summary: event.summary,
      details: event.details,
    };
    fs.appendFileSync(this.logPath, `${JSON.stringify(entry)}\n`, 'utf-8');
    return entry;
  }

  readRecent(limit = 100): AuditEvent[] {
    if (!fs.existsSync(this.logPath)) return [];
    const lines = fs
      .readFileSync(this.logPath, 'utf-8')
      .split('\n')
      .map((l) => l.trim())
      .filter(Boolean);
    const events: AuditEvent[] = [];
    for (const line of lines.slice(-Math.max(1, limit))) {
      try {
        events.push(JSON.parse(line) as AuditEvent);
      } catch {
        // Skip corrupt lines without breaking audit viewing
      }
    }
    return events.reverse();
  }
}

export function maskIdentifier(value: string | null | undefined): string | null {
  if (!value) return null;
  if (value.length <= 4) return '****';
  return `${'*'.repeat(Math.max(4, value.length - 4))}${value.slice(-4)}`;
}

export function redactPhiRecord(record: IndexRecord): IndexRecord {
  const cloned: IndexRecord = {
    ...record,
    patient_id: maskIdentifier(record.patient_id),
    clinical_metadata: record.clinical_metadata
      ? {
          ...record.clinical_metadata,
          patient_id: record.clinical_metadata.patient_id
            ? {
                ...record.clinical_metadata.patient_id,
                value: maskIdentifier(record.clinical_metadata.patient_id.value) ?? '****',
              }
            : null,
          patient_name: record.clinical_metadata.patient_name
            ? { ...record.clinical_metadata.patient_name, value: '[REDACTED]' }
            : null,
          dob: record.clinical_metadata.dob
            ? { ...record.clinical_metadata.dob, value: '[REDACTED]' }
            : null,
          conflicting_patient_ids: record.clinical_metadata.conflicting_patient_ids.map(
            (id) => maskIdentifier(id) ?? '****'
          ),
        }
      : undefined,
  };
  return cloned;
}

export function csvEscape(value: unknown): string {
  const raw = value === null || value === undefined ? '' : String(value);
  const isFormulaRisk =
    typeof value === 'string' &&
    (/^[=+\t\r@]/.test(raw) || (/^-/.test(raw) && !/^-\d+(\.\d+)?$/.test(raw)));
  const s = isFormulaRisk ? `'${raw}` : raw;
  if (/[",\n\r]/.test(s)) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}
