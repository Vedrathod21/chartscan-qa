/**
 * CHARTSCAN QA — File Ingestion Validation, Integrity Hashing & Background Job Queue
 * Validates file format, size, magic bytes, SHA-256 content integrity, duplicates,
 * and tracks background batch jobs with cancellation and status history.
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { BatchResult, DocumentInput } from './models';

export type SupportedFormat = 'txt' | 'json' | 'pdf' | 'png' | 'jpeg' | 'tiff' | 'unknown';

export interface FileValidationResult {
  valid: boolean;
  file_name: string;
  extension: string;
  detected_format: SupportedFormat;
  content_type: string;
  size_bytes: number;
  sha256: string;
  page_count: number | null;
  page_count_source: 'exact' | 'estimated' | 'unavailable';
  corrupt: boolean;
  duplicate: boolean;
  issues: string[];
}

export const SUPPORTED_EXTENSIONS = new Set([
  '.txt',
  '.json',
  '.pdf',
  '.png',
  '.jpg',
  '.jpeg',
  '.tif',
  '.tiff',
]);

const DEFAULT_MAX_BYTES = Math.max(1, Number(process.env.CHARTSCAN_MAX_UPLOAD_MB) || 25) * 1024 * 1024;

function detectMagicFormat(buffer: Buffer, ext: string): { format: SupportedFormat; contentType: string } {
  if (buffer.length >= 5 && buffer.subarray(0, 5).toString('ascii') === '%PDF-') {
    return { format: 'pdf', contentType: 'application/pdf' };
  }
  if (
    buffer.length >= 8 &&
    buffer[0] === 0x89 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x4e &&
    buffer[3] === 0x47 &&
    buffer[4] === 0x0d &&
    buffer[5] === 0x0a &&
    buffer[6] === 0x1a &&
    buffer[7] === 0x0a
  ) {
    return { format: 'png', contentType: 'image/png' };
  }
  if (buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return { format: 'jpeg', contentType: 'image/jpeg' };
  }
  if (
    buffer.length >= 4 &&
    ((buffer[0] === 0x49 && buffer[1] === 0x49 && buffer[2] === 0x2a && buffer[3] === 0x00) ||
      (buffer[0] === 0x4d && buffer[1] === 0x4d && buffer[2] === 0x00 && buffer[3] === 0x2a))
  ) {
    return { format: 'tiff', contentType: 'image/tiff' };
  }
  if (ext === '.json') return { format: 'json', contentType: 'application/json' };
  if (ext === '.txt') return { format: 'txt', contentType: 'text/plain' };
  return { format: 'unknown', contentType: 'application/octet-stream' };
}

function estimatePdfPages(buffer: Buffer): number | null {
  const sample = buffer.toString('latin1');
  const matches = sample.match(/\/Type\s*\/Page(?!s)\b/g);
  return matches && matches.length > 0 ? matches.length : null;
}

function countTextPages(text: string): number {
  const formFeeds = (text.match(/\f/g) || []).length;
  if (formFeeds > 0) return formFeeds + 1;
  const pageMarkers = text.match(/---\s*Page\s+\d+\s*---/gi);
  if (pageMarkers && pageMarkers.length > 0) return pageMarkers.length;
  return 1;
}

export function validateUploadBuffer(opts: {
  fileName: string;
  buffer: Buffer;
  maxBytes?: number;
  knownHashes?: Set<string>;
}): FileValidationResult {
  const safeName = path.basename(opts.fileName || 'upload.bin').replace(/[^\w.\- ]+/g, '_');
  const ext = path.extname(safeName).toLowerCase();
  const maxBytes = opts.maxBytes ?? DEFAULT_MAX_BYTES;
  const sha256 = crypto.createHash('sha256').update(opts.buffer).digest('hex');
  const issues: string[] = [];
  let corrupt = false;

  if (!SUPPORTED_EXTENSIONS.has(ext)) {
    issues.push(`Unsupported file extension "${ext || '(none)'}". Allowed: txt, json, pdf, png, jpg, jpeg, tif, tiff.`);
  }

  if (opts.buffer.length === 0) {
    corrupt = true;
    issues.push('File is empty (0 bytes).');
  } else if (opts.buffer.length > maxBytes) {
    issues.push(`File size (${opts.buffer.length} bytes) exceeds limit (${maxBytes} bytes).`);
  }

  const detected = detectMagicFormat(opts.buffer, ext);

  // Check magic-byte mismatch for binary extensions
  if (ext === '.pdf' && detected.format !== 'pdf') {
    corrupt = true;
    issues.push('File claims to be PDF but missing %PDF- signature header.');
  } else if (ext === '.png' && detected.format !== 'png') {
    corrupt = true;
    issues.push('File claims to be PNG but missing PNG magic signature.');
  } else if ((ext === '.jpg' || ext === '.jpeg') && detected.format !== 'jpeg') {
    corrupt = true;
    issues.push('File claims to be JPEG but missing JPEG SOI signature.');
  } else if ((ext === '.tif' || ext === '.tiff') && detected.format !== 'tiff') {
    corrupt = true;
    issues.push('File claims to be TIFF but missing TIFF byte-order header.');
  } else if (ext === '.json' && opts.buffer.length > 0) {
    try {
      JSON.parse(opts.buffer.toString('utf-8'));
    } catch {
      corrupt = true;
      issues.push('JSON payload is malformed or corrupt.');
    }
  } else if (ext === '.txt' && opts.buffer.length > 0) {
    if (opts.buffer.includes(0x00)) {
      corrupt = true;
      issues.push('Text file contains NUL bytes and may be binary or corrupt.');
    }
  }

  let pageCount: number | null = null;
  let pageCountSource: FileValidationResult['page_count_source'] = 'unavailable';
  if (!corrupt) {
    if (detected.format === 'pdf') {
      pageCount = estimatePdfPages(opts.buffer);
      pageCountSource = pageCount !== null ? 'estimated' : 'unavailable';
    } else if (detected.format === 'txt') {
      pageCount = countTextPages(opts.buffer.toString('utf-8'));
      pageCountSource = 'exact';
    } else if (detected.format === 'png' || detected.format === 'jpeg') {
      pageCount = 1;
      pageCountSource = 'exact';
    } else if (detected.format === 'json') {
      pageCount = 1;
      pageCountSource = 'estimated';
    }
  }

  const duplicate = Boolean(opts.knownHashes?.has(sha256));
  if (duplicate) {
    issues.push(`Duplicate content detected (SHA-256 ${sha256.slice(0, 12)} already seen).`);
  }

  const valid =
    SUPPORTED_EXTENSIONS.has(ext) &&
    opts.buffer.length > 0 &&
    opts.buffer.length <= maxBytes &&
    !corrupt;

  return {
    valid,
    file_name: safeName,
    extension: ext,
    detected_format: detected.format,
    content_type: detected.contentType,
    size_bytes: opts.buffer.length,
    sha256,
    page_count: pageCount,
    page_count_source: pageCountSource,
    corrupt,
    duplicate,
    issues,
  };
}

export type JobStatus = 'QUEUED' | 'PROCESSING' | 'COMPLETED' | 'FAILED' | 'CANCELLED';

export interface ProcessingJob {
  job_id: string;
  label: string;
  status: JobStatus;
  total_items: number;
  processed_items: number;
  indexed_count: number;
  quarantined_count: number;
  batch_id: string | null;
  error: string | null;
  created_at: string;
  started_at: string | null;
  finished_at: string | null;
  created_by: string | null;
}

/**
 * Lightweight file-backed asynchronous job queue for batch processing visibility and cancellation.
 * Designed for single-node runtime; swap with Redis/BullMQ or Cloud Tasks for horizontal workers.
 */
export class ProcessingJobQueue {
  private readonly jobsPath: string;
  private readonly jobsDir: string;
  private readonly jobs = new Map<string, ProcessingJob>();
  private readonly cancelledIds = new Set<string>();

  constructor(workspaceDir: string) {
    this.jobsDir = path.resolve(workspaceDir, 'jobs');
    this.jobsPath = path.join(this.jobsDir, 'jobs.json');
    this.load();
  }

  private load() {
    if (!fs.existsSync(this.jobsPath)) return;
    try {
      const parsed = JSON.parse(fs.readFileSync(this.jobsPath, 'utf-8')) as ProcessingJob[];
      if (Array.isArray(parsed)) {
        for (const job of parsed) {
          this.jobs.set(job.job_id, job);
        }
      }
    } catch {
      // Ignore corrupt job cache rather than crashing server startup
    }
  }

  private persist() {
    fs.mkdirSync(this.jobsDir, { recursive: true });
    const list = Array.from(this.jobs.values())
      .sort((a, b) => b.created_at.localeCompare(a.created_at))
      .slice(0, 100);
    fs.writeFileSync(this.jobsPath, JSON.stringify(list, null, 2), 'utf-8');
  }

  list(): ProcessingJob[] {
    return Array.from(this.jobs.values()).sort((a, b) => b.created_at.localeCompare(a.created_at));
  }

  get(jobId: string): ProcessingJob | null {
    return this.jobs.get(jobId) ?? null;
  }

  cancel(jobId: string): ProcessingJob | null {
    const job = this.jobs.get(jobId);
    if (!job) return null;
    if (job.status === 'COMPLETED' || job.status === 'FAILED') return job;
    this.cancelledIds.add(jobId);
    job.status = 'CANCELLED';
    job.finished_at = new Date().toISOString();
    this.persist();
    return job;
  }

  enqueueBatch(opts: {
    label: string;
    items: DocumentInput[];
    createdBy?: string | null;
    runner: (items: DocumentInput[]) => BatchResult;
  }): ProcessingJob {
    const jobId = crypto.randomUUID();
    const job: ProcessingJob = {
      job_id: jobId,
      label: opts.label || `Batch (${opts.items.length} docs)`,
      status: 'QUEUED',
      total_items: opts.items.length,
      processed_items: 0,
      indexed_count: 0,
      quarantined_count: 0,
      batch_id: null,
      error: null,
      created_at: new Date().toISOString(),
      started_at: null,
      finished_at: null,
      created_by: opts.createdBy ?? null,
    };
    this.jobs.set(jobId, job);
    this.persist();

    setImmediate(() => {
      if (this.cancelledIds.has(jobId)) return;
      job.status = 'PROCESSING';
      job.started_at = new Date().toISOString();
      this.persist();

      try {
        const result = opts.runner(opts.items);
        if (this.cancelledIds.has(jobId)) return;
        job.processed_items = result.total;
        job.indexed_count = result.indexed;
        job.quarantined_count = result.quarantined;
        job.batch_id = result.batch_id;
        job.status = 'COMPLETED';
        job.finished_at = new Date().toISOString();
      } catch (err) {
        job.status = 'FAILED';
        job.error = err instanceof Error ? err.message : 'Batch execution error';
        job.finished_at = new Date().toISOString();
      } finally {
        this.persist();
      }
    });

    return job;
  }
}
