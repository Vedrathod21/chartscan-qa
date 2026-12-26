/**
 * CHARTSCAN QA — Phase 9 Checksummed Workspace Backup & Integrity Verification
 * Captures indexed records, quarantined reports, batch summaries, and audit events
 * into a SHA-256 verified JSON snapshot under demo_workspace/backups/.
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { AuditEvent, BatchSummary, IndexRecord, QAReport } from './models';

export interface WorkspaceBackupPayload {
  schema_version: '1.0';
  created_at: string;
  counts: {
    indexed_records: number;
    indexed_reports: number;
    quarantined_reports: number;
    batch_summaries: number;
    audit_events: number;
  };
  data: {
    indexed_records: IndexRecord[];
    indexed_reports: QAReport[];
    quarantined_reports: QAReport[];
    batch_summaries: BatchSummary[];
    audit_events: AuditEvent[];
  };
}

export interface BackupManifest {
  backup_file: string;
  created_at: string;
  size_bytes: number;
  sha256: string;
  counts: WorkspaceBackupPayload['counts'];
}

export interface BackupVerificationResult {
  backup_file: string;
  valid: boolean;
  expected_sha256: string | null;
  computed_sha256: string | null;
  error: string | null;
  counts: WorkspaceBackupPayload['counts'] | null;
}

const SAFE_BACKUP_NAME = /^backup_[0-9T\-Z_]+\.json$/;

function backupsDirFor(workspaceDir: string): string {
  const dir = path.resolve(workspaceDir, 'backups');
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

function sha256String(input: string): string {
  return crypto.createHash('sha256').update(input, 'utf-8').digest('hex');
}

export function createWorkspaceBackup(opts: {
  workspaceDir: string;
  indexedRecords: IndexRecord[];
  indexedReports: QAReport[];
  quarantinedReports: QAReport[];
  batchSummaries: BatchSummary[];
  auditEvents: AuditEvent[];
}): BackupManifest {
  const dir = backupsDirFor(opts.workspaceDir);
  const now = new Date();
  const stamp = now.toISOString().replace(/[:.]/g, '-');
  const fileName = `backup_${stamp}.json`;
  const filePath = path.resolve(dir, fileName);
  if (!filePath.startsWith(dir + path.sep)) {
    throw new Error('Invalid backup path.');
  }

  const payload: WorkspaceBackupPayload = {
    schema_version: '1.0',
    created_at: now.toISOString(),
    counts: {
      indexed_records: opts.indexedRecords.length,
      indexed_reports: opts.indexedReports.length,
      quarantined_reports: opts.quarantinedReports.length,
      batch_summaries: opts.batchSummaries.length,
      audit_events: opts.auditEvents.length,
    },
    data: {
      indexed_records: opts.indexedRecords,
      indexed_reports: opts.indexedReports,
      quarantined_reports: opts.quarantinedReports,
      batch_summaries: opts.batchSummaries,
      audit_events: opts.auditEvents,
    },
  };

  const payloadJson = JSON.stringify(payload);
  const sha256 = sha256String(payloadJson);
  const envelope = JSON.stringify({ sha256, payload }, null, 2);
  fs.writeFileSync(filePath, envelope, 'utf-8');

  return {
    backup_file: fileName,
    created_at: payload.created_at,
    size_bytes: Buffer.byteLength(envelope, 'utf-8'),
    sha256,
    counts: payload.counts,
  };
}

export function listWorkspaceBackups(workspaceDir: string): BackupManifest[] {
  const dir = path.resolve(workspaceDir, 'backups');
  if (!fs.existsSync(dir)) return [];

  const manifests: BackupManifest[] = [];
  for (const file of fs.readdirSync(dir)) {
    if (!SAFE_BACKUP_NAME.test(file)) continue;
    const full = path.resolve(dir, file);
    if (!full.startsWith(dir + path.sep)) continue;
    try {
      const stat = fs.statSync(full);
      const parsed = JSON.parse(fs.readFileSync(full, 'utf-8')) as {
        sha256?: string;
        payload?: WorkspaceBackupPayload;
      };
      if (!parsed.payload || !parsed.sha256) continue;
      manifests.push({
        backup_file: file,
        created_at: parsed.payload.created_at,
        size_bytes: stat.size,
        sha256: parsed.sha256,
        counts: parsed.payload.counts,
      });
    } catch {
      // Skip unreadable backup file
    }
  }
  return manifests.sort((a, b) => b.created_at.localeCompare(a.created_at));
}

export function verifyWorkspaceBackup(
  workspaceDir: string,
  backupFile: string
): BackupVerificationResult {
  const safeName = path.basename(backupFile);
  if (!SAFE_BACKUP_NAME.test(safeName)) {
    return {
      backup_file: safeName,
      valid: false,
      expected_sha256: null,
      computed_sha256: null,
      error: 'Invalid backup filename format.',
      counts: null,
    };
  }
  const dir = path.resolve(workspaceDir, 'backups');
  const full = path.resolve(dir, safeName);
  if (!full.startsWith(dir + path.sep) || !fs.existsSync(full)) {
    return {
      backup_file: safeName,
      valid: false,
      expected_sha256: null,
      computed_sha256: null,
      error: 'Backup file not found.',
      counts: null,
    };
  }

  try {
    const parsed = JSON.parse(fs.readFileSync(full, 'utf-8')) as {
      sha256?: string;
      payload?: WorkspaceBackupPayload;
    };
    if (!parsed.sha256 || !parsed.payload) {
      return {
        backup_file: safeName,
        valid: false,
        expected_sha256: parsed.sha256 ?? null,
        computed_sha256: null,
        error: 'Backup envelope is missing sha256 or payload.',
        counts: null,
      };
    }
    const computed = sha256String(JSON.stringify(parsed.payload));
    const match = computed === parsed.sha256;
    return {
      backup_file: safeName,
      valid: match,
      expected_sha256: parsed.sha256,
      computed_sha256: computed,
      error: match ? null : 'SHA-256 checksum mismatch — backup may be corrupted or tampered with.',
      counts: parsed.payload.counts,
    };
  } catch (err) {
    return {
      backup_file: safeName,
      valid: false,
      expected_sha256: null,
      computed_sha256: null,
      error: err instanceof Error ? err.message : 'Failed to parse backup file.',
      counts: null,
    };
  }
}
