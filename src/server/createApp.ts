/**
 * CHARTSCAN QA — Reusable Express Application Factory
 * Shared by both local/Docker server (`server.ts`) and Vercel Serverless Function (`api/index.ts`).
 * Intentionally free of Vite imports and `app.listen()` so serverless bundles stay lean.
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import express, { type Express, type Request, type Response } from 'express';
import { analyzeDocumentWithAI, getAIUsageStats } from '../chartscan/aiIntelligence';
import { computeWorkspaceAnalytics } from '../chartscan/analytics';
import { AuditLogger } from '../chartscan/audit';
import {
  type AuthenticatedRequest,
  ROLE_PERMISSIONS,
  SESSION_COOKIE_NAME,
  UserStore,
  type UserRole,
  attachSession,
  isAuthRequired,
  requirePermission,
  signSessionToken,
  verifyPassword,
} from '../chartscan/auth';
import {
  createWorkspaceBackup,
  listWorkspaceBackups,
  verifyWorkspaceBackup,
} from '../chartscan/backup';
import { type ChartScanConfig, createDefaultConfig } from '../chartscan/config';
import { DEMO_ITEMS } from '../chartscan/demoItems';
import {
  buildAuditCsv,
  buildBatchCsv,
  buildIndexedCsv,
  buildQuarantineCsv,
} from '../chartscan/exporter';
import { ProcessingJobQueue, validateUploadBuffer } from '../chartscan/ingestion';
import {
  SUPPORTED_WEBHOOK_EVENTS,
  WebhookStore,
  getStorageBackendStatus,
  toHl7MdmMessage,
} from '../chartscan/integrations';
import { getIntegrationCapabilities, toFhirDocumentReference } from '../chartscan/interop';
import type { DocumentInput } from '../chartscan/models';
import { OCRProviderRegistry } from '../chartscan/ocrProvider';
import { ChartScanPipeline, readWorkspaceSnapshot } from '../chartscan/pipeline';
import { LocalJsonVersionRepository } from '../chartscan/repository';
import { SavedSearchStore, type SearchQuery, searchDocuments } from '../chartscan/search';
import {
  RuntimeMetrics,
  SlidingWindowRateLimiter,
  securityHeaders,
} from '../chartscan/security';

const SAFE_BATCH_ID = /^[a-f0-9-]{8,64}$/i;
const WORKSPACE_SUBDIRS = ['audit', 'config', 'inbox', 'indexed', 'quarantine', 'reports'] as const;

export function isVercelRuntime(): boolean {
  return Boolean(process.env.VERCEL);
}

/**
 * Resolves a writable workspace directory:
 * 1. Explicit `CHARTSCAN_WORKSPACE_DIR` override
 * 2. Ephemeral `/tmp/chartscan_workspace` on Vercel (where `/var/task` is read-only)
 * 3. Local `./demo_workspace` for Node.js / Docker runtimes
 */
export function resolveWorkspaceDir(): string {
  const override = process.env.CHARTSCAN_WORKSPACE_DIR?.trim();
  if (override) {
    return path.resolve(override);
  }
  if (isVercelRuntime()) {
    return path.join(os.tmpdir(), 'chartscan_workspace');
  }
  return path.resolve(process.cwd(), 'demo_workspace');
}

function ensureWorkspaceReady(workspaceDir: string) {
  const seedDir = path.resolve(process.cwd(), 'demo_workspace');
  if (isVercelRuntime() && workspaceDir !== seedDir && fs.existsSync(seedDir)) {
    const marker = path.join(workspaceDir, '.seeded');
    if (!fs.existsSync(marker)) {
      try {
        fs.mkdirSync(workspaceDir, { recursive: true });
        fs.cpSync(seedDir, workspaceDir, { recursive: true, force: false });
        fs.writeFileSync(marker, new Date().toISOString(), 'utf-8');
      } catch {
        // Fallback to empty directories below if seed copy fails
      }
    }
  }
  for (const sub of WORKSPACE_SUBDIRS) {
    try {
      fs.mkdirSync(path.join(workspaceDir, sub), { recursive: true });
    } catch {
      // Readiness probe reports writability status accurately
    }
  }
}

function toFiniteNumber(value: unknown, fallback: number, min: number, max: number): number {
  const num = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(num)) return fallback;
  return Math.min(max, Math.max(min, num));
}

function normalizeDocumentInput(raw: unknown): DocumentInput | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  const file =
    typeof obj.file === 'string' && obj.file.trim()
      ? path.basename(obj.file.trim())
      : typeof obj.source_file === 'string' && obj.source_file.trim()
        ? path.basename(obj.source_file.trim())
        : 'uploaded_document.txt';

  const metrics: Record<string, number> = {};
  if (obj.metrics && typeof obj.metrics === 'object') {
    for (const [k, v] of Object.entries(obj.metrics as Record<string, unknown>)) {
      const n = Number(v);
      if (Number.isFinite(n)) metrics[k] = n;
    }
  }

  const ocrConfidence =
    obj.ocr_confidence !== undefined && obj.ocr_confidence !== null && obj.ocr_confidence !== ''
      ? Number(obj.ocr_confidence)
      : undefined;

  return {
    file,
    text: typeof obj.text === 'string' ? obj.text : '',
    metrics: Object.keys(metrics).length > 0 ? metrics : undefined,
    ocr_confidence:
      ocrConfidence !== undefined && Number.isFinite(ocrConfidence) ? ocrConfidence : undefined,
    page_count:
      obj.page_count !== undefined && Number.isFinite(Number(obj.page_count))
        ? Math.max(1, Math.floor(Number(obj.page_count)))
        : 1,
  };
}

export function createChartScanApp(options?: { workspaceDir?: string }): Express {
  const app = express();
  const WORKSPACE_DIR = options?.workspaceDir ?? resolveWorkspaceDir();
  const SAMPLE_DOCS_PATH = path.resolve(process.cwd(), 'demo', 'sample_documents.json');
  const isEphemeral = isVercelRuntime() && !process.env.CHARTSCAN_WORKSPACE_DIR?.trim();
  const secureCookie = process.env.NODE_ENV === 'production' || isVercelRuntime();

  ensureWorkspaceReady(WORKSPACE_DIR);

  let currentConfig: ChartScanConfig = createDefaultConfig();
  const jobQueue = new ProcessingJobQueue(WORKSPACE_DIR);
  const ocrRegistry = new OCRProviderRegistry();
  const userStore = new UserStore(WORKSPACE_DIR);
  const runtimeMetrics = new RuntimeMetrics();
  const apiLimiter = new SlidingWindowRateLimiter({
    windowMs: 60_000,
    maxRequests: 240,
    keyPrefix: 'api',
  });
  const loginLimiter = new SlidingWindowRateLimiter({
    windowMs: 15 * 60_000,
    maxRequests: 20,
    keyPrefix: 'login',
  });
  const aiLimiter = new SlidingWindowRateLimiter({
    windowMs: 60_000,
    maxRequests: 30,
    keyPrefix: 'ai',
  });

  app.set('trust proxy', 1);
  app.disable('x-powered-by');
  app.use(securityHeaders);
  app.use(runtimeMetrics.middleware());
  app.use('/api/', apiLimiter.middleware());
  app.use(express.json({ limit: isVercelRuntime() ? '4mb' : '35mb' }));
  app.use(attachSession);

  app.get('/api/health', (_req: Request, res: Response) => {
    res.json({
      status: 'ok',
      product: currentConfig.product,
      brand: currentConfig.brand,
      runtime: isVercelRuntime() ? 'vercel-serverless' : 'node-server',
      workspace_mode: isEphemeral ? 'ephemeral-tmp' : 'local-fs',
      workspace: path.basename(WORKSPACE_DIR),
    });
  });

  app.get('/api/readiness', (_req: Request, res: Response) => {
    const snap = runtimeMetrics.snapshot(WORKSPACE_DIR);
    res.status(snap.status === 'ready' ? 200 : 503).json(snap);
  });

  app.get('/api/workspace', requirePermission('documents:read'), (_req: Request, res: Response) => {
    try {
      const snapshot = readWorkspaceSnapshot(WORKSPACE_DIR, currentConfig);
      res.json(snapshot);
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to read workspace' });
    }
  });

  app.get('/api/audit', requirePermission('audit:read'), (req: Request, res: Response) => {
    const limit = Math.min(500, Math.max(1, Number(req.query.limit) || 100));
    const logger = new AuditLogger(WORKSPACE_DIR, currentConfig.audit_dir);
    res.json({ events: logger.readRecent(limit) });
  });

  app.get('/api/config', (_req: Request, res: Response) => {
    res.json(currentConfig);
  });

  app.post('/api/config', requirePermission('config:write'), (req: Request, res: Response) => {
    const body = (req.body ?? {}) as Record<string, unknown>;
    currentConfig = createDefaultConfig({
      ...currentConfig,
      min_sharpness: toFiniteNumber(body.min_sharpness, currentConfig.min_sharpness, 0, 100),
      min_contrast: toFiniteNumber(body.min_contrast, currentConfig.min_contrast, 0, 100),
      min_brightness: toFiniteNumber(body.min_brightness, currentConfig.min_brightness, 0, 100),
      max_brightness: toFiniteNumber(body.max_brightness, currentConfig.max_brightness, 0, 100),
      min_ocr_confidence: toFiniteNumber(body.min_ocr_confidence, currentConfig.min_ocr_confidence, 0, 100),
      max_skew_degrees: toFiniteNumber(body.max_skew_degrees, currentConfig.max_skew_degrees, 0, 45),
      min_page_coverage: toFiniteNumber(body.min_page_coverage, currentConfig.min_page_coverage, 0, 1),
      classification_confidence_threshold: toFiniteNumber(
        body.classification_confidence_threshold,
        currentConfig.classification_confidence_threshold,
        0,
        1
      ),
      ambiguity_margin: toFiniteNumber(body.ambiguity_margin, currentConfig.ambiguity_margin, 0, 0.5),
      max_auto_retry: Math.round(
        toFiniteNumber(body.max_auto_retry, currentConfig.max_auto_retry, 0, 10)
      ),
      require_patient_id:
        typeof body.require_patient_id === 'boolean'
          ? body.require_patient_id
          : currentConfig.require_patient_id,
      require_document_date:
        typeof body.require_document_date === 'boolean'
          ? body.require_document_date
          : currentConfig.require_document_date,
      require_document_type:
        typeof body.require_document_type === 'boolean'
          ? body.require_document_type
          : currentConfig.require_document_type,
      auto_barcode_if_missing:
        typeof body.auto_barcode_if_missing === 'boolean'
          ? body.auto_barcode_if_missing
          : currentConfig.auto_barcode_if_missing,
      flag_duplicate_content:
        typeof body.flag_duplicate_content === 'boolean'
          ? body.flag_duplicate_content
          : currentConfig.flag_duplicate_content,
      manual_review_on_ambiguity:
        typeof body.manual_review_on_ambiguity === 'boolean'
          ? body.manual_review_on_ambiguity
          : currentConfig.manual_review_on_ambiguity,
      quarantine_on_fail:
        typeof body.quarantine_on_fail === 'boolean'
          ? body.quarantine_on_fail
          : currentConfig.quarantine_on_fail,
      promote_on_pass:
        typeof body.promote_on_pass === 'boolean'
          ? body.promote_on_pass
          : currentConfig.promote_on_pass,
    });
    const logger = new AuditLogger(WORKSPACE_DIR, currentConfig.audit_dir);
    logger.append({
      event_type: 'CONFIG_UPDATED',
      summary: 'Updated operational QA and indexing thresholds.',
    });
    res.json(currentConfig);
  });

  app.post('/api/config/reset', requirePermission('config:write'), (_req: Request, res: Response) => {
    currentConfig = createDefaultConfig();
    const logger = new AuditLogger(WORKSPACE_DIR, currentConfig.audit_dir);
    logger.append({
      event_type: 'CONFIG_UPDATED',
      summary: 'Reset operational thresholds to defaults.',
    });
    res.json(currentConfig);
  });

  app.get('/api/demo-items', (_req: Request, res: Response) => {
    let sampleDocuments: DocumentInput[] = [];
    if (fs.existsSync(SAMPLE_DOCS_PATH)) {
      try {
        sampleDocuments = JSON.parse(fs.readFileSync(SAMPLE_DOCS_PATH, 'utf-8')) as DocumentInput[];
      } catch {
        sampleDocuments = [];
      }
    }
    res.json({ demoItems: DEMO_ITEMS, sampleDocuments });
  });

  app.post('/api/demo', requirePermission('documents:ingest'), (_req: Request, res: Response) => {
    const pipeline = new ChartScanPipeline(currentConfig, WORKSPACE_DIR);
    const batch = pipeline.processBatch(DEMO_ITEMS);
    const snapshot = readWorkspaceSnapshot(WORKSPACE_DIR, currentConfig);
    res.json({ batch, snapshot });
  });

  app.post('/api/process', requirePermission('documents:ingest'), (req: Request, res: Response) => {
    const item = normalizeDocumentInput(req.body);
    if (!item) {
      res.status(400).json({ error: 'Invalid document payload' });
      return;
    }
    const pipeline = new ChartScanPipeline(currentConfig, WORKSPACE_DIR);
    const batch = pipeline.processBatch([item]);
    const report = batch.reports[0];
    const snapshot = readWorkspaceSnapshot(WORKSPACE_DIR, currentConfig);
    res.json({ report, batch, snapshot });
  });

  app.post('/api/batch', requirePermission('documents:ingest'), (req: Request, res: Response) => {
    const rawItems = Array.isArray(req.body) ? req.body : req.body?.items;
    if (!Array.isArray(rawItems) || rawItems.length === 0) {
      res.status(400).json({ error: 'Expected a non-empty array of documents' });
      return;
    }
    const items = rawItems
      .map(normalizeDocumentInput)
      .filter((item): item is DocumentInput => item !== null);
    if (items.length === 0) {
      res.status(400).json({ error: 'No valid documents found in batch payload' });
      return;
    }
    const pipeline = new ChartScanPipeline(currentConfig, WORKSPACE_DIR);
    const batch = pipeline.processBatch(items);
    const snapshot = readWorkspaceSnapshot(WORKSPACE_DIR, currentConfig);
    res.json({ batch, snapshot });
  });

  app.post('/api/remediate', requirePermission('documents:review'), (req: Request, res: Response) => {
    const body = (req.body ?? {}) as Record<string, unknown>;
    const explicitFile =
      typeof body.file === 'string' && body.file.trim()
        ? path.basename(body.file.trim())
        : typeof body.source_file === 'string' && body.source_file.trim()
          ? path.basename(body.source_file.trim())
          : null;
    if (!explicitFile) {
      res.status(400).json({ error: 'Remediation requires a source file name' });
      return;
    }
    const normalized = normalizeDocumentInput({ ...body, file: explicitFile });
    if (!normalized || !normalized.file) {
      res.status(400).json({ error: 'Invalid remediation payload' });
      return;
    }
    const pipeline = new ChartScanPipeline(currentConfig, WORKSPACE_DIR);
    const report = pipeline.remediateDocument({
      file: normalized.file,
      text: normalized.text ?? '',
      metrics: normalized.metrics,
      ocr_confidence: normalized.ocr_confidence,
      page_count: normalized.page_count,
      previous_retry_count:
        typeof body.previous_retry_count === 'number' ? body.previous_retry_count : 0,
      override_patient_id:
        typeof body.override_patient_id === 'string' ? body.override_patient_id : null,
      override_document_type:
        typeof body.override_document_type === 'string' ? body.override_document_type : null,
      override_document_date:
        typeof body.override_document_date === 'string' ? body.override_document_date : null,
      reviewer: typeof body.reviewer === 'string' ? body.reviewer : null,
      review_notes: typeof body.review_notes === 'string' ? body.review_notes : null,
    });
    const snapshot = readWorkspaceSnapshot(WORKSPACE_DIR, currentConfig);
    res.json({ report, snapshot });
  });

  app.post('/api/review', requirePermission('documents:review'), (req: Request, res: Response) => {
    const body = (req.body ?? {}) as Record<string, unknown>;
    const file = typeof body.file === 'string' && body.file.trim() ? path.basename(body.file.trim()) : null;
    const decision = body.decision === 'REJECT' || body.decision === 'RESCAN' ? body.decision : null;
    if (!file || !decision) {
      res.status(400).json({ error: 'Expected file and decision (REJECT or RESCAN)' });
      return;
    }
    const pipeline = new ChartScanPipeline(currentConfig, WORKSPACE_DIR);
    const updated = pipeline.recordReviewDecision({
      file,
      decision,
      reviewer: typeof body.reviewer === 'string' ? body.reviewer : null,
      notes: typeof body.notes === 'string' ? body.notes : null,
    });
    if (!updated) {
      res.status(404).json({ error: 'Quarantined document not found' });
      return;
    }
    const snapshot = readWorkspaceSnapshot(WORKSPACE_DIR, currentConfig);
    res.json({ report: updated, snapshot });
  });

  app.get('/api/export/indexed.csv', requirePermission('documents:export'), (req: AuthenticatedRequest, res: Response) => {
    const redactRequested = req.query.redact === 'true' || req.query.redact === '1';
    const canExportPhi = !isAuthRequired() || (req.chartscanUser ? ROLE_PERMISSIONS[req.chartscanUser.role].includes('documents:export_phi') : false);
    const redact = redactRequested || !canExportPhi;
    const snapshot = readWorkspaceSnapshot(WORKSPACE_DIR, currentConfig);
    const csv = buildIndexedCsv(snapshot.indexedRecords, redact);

    const logger = new AuditLogger(WORKSPACE_DIR, currentConfig.audit_dir);
    logger.append({
      event_type: 'EXPORT_GENERATED',
      actor: req.chartscanUser?.username ?? 'system',
      summary: `Exported ${snapshot.indexedRecords.length} indexed records as CSV (PHI redacted: ${redact}).`,
    });

    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="chartscan_indexed${redact ? '_redacted' : ''}.csv"`
    );
    res.send(csv);
  });

  app.get('/api/export/quarantine.csv', requirePermission('documents:export'), (req: AuthenticatedRequest, res: Response) => {
    const redact = req.query.redact === 'true' || req.query.redact === '1';
    const snapshot = readWorkspaceSnapshot(WORKSPACE_DIR, currentConfig);
    const csv = buildQuarantineCsv(snapshot.quarantinedReports, redact);

    const logger = new AuditLogger(WORKSPACE_DIR, currentConfig.audit_dir);
    logger.append({
      event_type: 'EXPORT_GENERATED',
      actor: req.chartscanUser?.username ?? 'system',
      summary: `Exported ${snapshot.quarantinedReports.length} quarantined reports as CSV (PHI redacted: ${redact}).`,
    });

    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="chartscan_quarantine${redact ? '_redacted' : ''}.csv"`
    );
    res.send(csv);
  });

  app.get('/api/export/audit.csv', requirePermission('audit:read'), (_req: Request, res: Response) => {
    const logger = new AuditLogger(WORKSPACE_DIR, currentConfig.audit_dir);
    const events = logger.readRecent(500);
    const csv = buildAuditCsv(events);
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="chartscan_audit_log.csv"');
    res.send(csv);
  });

  app.get('/api/export/audit.json', requirePermission('audit:read'), (_req: Request, res: Response) => {
    const logger = new AuditLogger(WORKSPACE_DIR, currentConfig.audit_dir);
    const events = logger.readRecent(500);
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="chartscan_audit_log.json"');
    res.json({ exported_at: new Date().toISOString(), count: events.length, events });
  });

  app.get('/api/export/batch/:batchId.csv', requirePermission('documents:export'), (req: Request, res: Response) => {
    const batchId = req.params.batchId;
    if (!SAFE_BATCH_ID.test(batchId)) {
      res.status(400).json({ error: 'Invalid batch ID' });
      return;
    }
    const reportsRoot = path.resolve(WORKSPACE_DIR, currentConfig.reports_dir);
    const reportPath = path.resolve(reportsRoot, `batch_${batchId}.json`);
    if (!reportPath.startsWith(reportsRoot + path.sep) || !fs.existsSync(reportPath)) {
      res.status(404).json({ error: 'Batch report not found' });
      return;
    }
    const redact = req.query.redact === 'true' || req.query.redact === '1';
    const batchData = JSON.parse(fs.readFileSync(reportPath, 'utf-8'));
    const csv = buildBatchCsv(batchData, redact);
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="batch_${batchId}${redact ? '_redacted' : ''}.csv"`
    );
    res.send(csv);
  });

  app.get('/api/search', (req: Request, res: Response) => {
    const snapshot = readWorkspaceSnapshot(WORKSPACE_DIR, currentConfig);
    const sortRaw = String(req.query.sort ?? 'newest');
    const sort: SearchQuery['sort'] =
      sortRaw === 'oldest' || sortRaw === 'ocr_desc' || sortRaw === 'file_asc' ? sortRaw : 'newest';
    const result = searchDocuments(
      snapshot.indexedReports,
      snapshot.quarantinedReports,
      snapshot.indexedRecords,
      {
        q: typeof req.query.q === 'string' ? req.query.q : undefined,
        document_type: typeof req.query.type === 'string' ? req.query.type : undefined,
        mrn: typeof req.query.mrn === 'string' ? req.query.mrn : undefined,
        barcode: typeof req.query.barcode === 'string' ? req.query.barcode : undefined,
        facility: typeof req.query.facility === 'string' ? req.query.facility : undefined,
        department: typeof req.query.department === 'string' ? req.query.department : undefined,
        provider: typeof req.query.provider === 'string' ? req.query.provider : undefined,
        action: typeof req.query.action === 'string' ? req.query.action : undefined,
        date_from: typeof req.query.date_from === 'string' ? req.query.date_from : undefined,
        date_to: typeof req.query.date_to === 'string' ? req.query.date_to : undefined,
        sort,
        page: Number(req.query.page) || 1,
        limit: Number(req.query.limit) || 20,
      }
    );
    res.json(result);
  });

  app.get('/api/saved-searches', (_req: Request, res: Response) => {
    const store = new SavedSearchStore(WORKSPACE_DIR);
    res.json({ savedSearches: store.list() });
  });

  app.post('/api/saved-searches', (req: Request, res: Response) => {
    const body = (req.body ?? {}) as Record<string, unknown>;
    const name = typeof body.name === 'string' ? body.name.trim() : '';
    if (!name) {
      res.status(400).json({ error: 'Saved search requires a name' });
      return;
    }
    const query = (body.query && typeof body.query === 'object' ? body.query : {}) as SearchQuery;
    const store = new SavedSearchStore(WORKSPACE_DIR);
    const created = store.add(name, query);
    res.status(201).json({ savedSearch: created, savedSearches: store.list() });
  });

  app.delete('/api/saved-searches/:id', (req: Request, res: Response) => {
    const store = new SavedSearchStore(WORKSPACE_DIR);
    const ok = store.remove(req.params.id);
    if (!ok) {
      res.status(404).json({ error: 'Saved search not found' });
      return;
    }
    res.json({ deleted: true, savedSearches: store.list() });
  });

  app.get('/api/analytics', (_req: Request, res: Response) => {
    const snapshot = readWorkspaceSnapshot(WORKSPACE_DIR, currentConfig);
    const analytics = computeWorkspaceAnalytics({
      indexedRecords: snapshot.indexedRecords,
      indexedReports: snapshot.indexedReports,
      quarantinedReports: snapshot.quarantinedReports,
      batchSummaries: snapshot.batchSummaries,
    });
    res.json(analytics);
  });

  app.get('/api/ocr/providers', (_req: Request, res: Response) => {
    res.json({ providers: ocrRegistry.listStatus() });
  });

  app.post('/api/ingest/file', requirePermission('documents:ingest'), async (req: AuthenticatedRequest, res: Response) => {
    const body = (req.body ?? {}) as Record<string, unknown>;
    const fileName = typeof body.file_name === 'string' ? body.file_name.trim() : '';
    const contentBase64 = typeof body.content_base64 === 'string' ? body.content_base64 : '';
    const autoProcess = body.auto_process !== false;

    if (!fileName || !contentBase64) {
      res.status(400).json({ error: 'Expected file_name and content_base64' });
      return;
    }

    let buffer: Buffer;
    try {
      buffer = Buffer.from(contentBase64, 'base64');
    } catch {
      res.status(400).json({ error: 'Invalid base64 payload' });
      return;
    }

    const snapshotBefore = readWorkspaceSnapshot(WORKSPACE_DIR, currentConfig);
    const knownHashes = new Set(
      [...snapshotBefore.indexedReports, ...snapshotBefore.quarantinedReports]
        .map((r) => r.content_hash)
        .filter((h): h is string => Boolean(h))
    );

    const validation = validateUploadBuffer({
      fileName,
      buffer,
      knownHashes,
    });

    const logger = new AuditLogger(WORKSPACE_DIR, currentConfig.audit_dir);
    if (!validation.valid) {
      logger.append({
        event_type: 'DOCUMENT_INGESTED',
        actor: req.chartscanUser?.username ?? 'system',
        source_file: validation.file_name,
        summary: `Rejected invalid upload (${validation.issues.join(' ')})`,
      });
      res.status(400).json({ validation, ocr: null, report: null });
      return;
    }

    const ocr = await ocrRegistry.extractWithFallback({
      fileName: validation.file_name,
      contentType: validation.content_type,
      buffer,
    });

    if (!autoProcess || ocr.status !== 'ok') {
      logger.append({
        event_type: 'DOCUMENT_INGESTED',
        actor: req.chartscanUser?.username ?? 'system',
        source_file: validation.file_name,
        summary: `Validated ${validation.detected_format.toUpperCase()} (${validation.size_bytes} bytes, SHA-256 ${validation.sha256.slice(0, 12)}). OCR status: ${ocr.status}.`,
      });
      res.json({ validation, ocr, report: null, snapshot: snapshotBefore });
      return;
    }

    let items: DocumentInput[] = [];
    if (validation.detected_format === 'json') {
      try {
        const parsed = JSON.parse(ocr.text);
        const list = Array.isArray(parsed) ? parsed : [parsed];
        items = list
          .map(normalizeDocumentInput)
          .filter((item): item is DocumentInput => item !== null);
      } catch {
        res.status(400).json({ error: 'JSON document array could not be normalized' });
        return;
      }
    } else {
      items = [
        {
          file: validation.file_name,
          text: ocr.text,
          metrics: ocr.metrics ?? undefined,
          ocr_confidence: ocr.ocr_confidence ?? undefined,
          page_count: validation.page_count ?? 1,
        },
      ];
    }

    const pipeline = new ChartScanPipeline(currentConfig, WORKSPACE_DIR);
    const batch = pipeline.processBatch(items);
    const snapshot = readWorkspaceSnapshot(WORKSPACE_DIR, currentConfig);
    res.json({
      validation,
      ocr,
      report: batch.reports[0] ?? null,
      batch,
      snapshot,
    });
  });

  app.get('/api/jobs', requirePermission('documents:read'), (_req: Request, res: Response) => {
    res.json({ jobs: jobQueue.list() });
  });

  app.get('/api/jobs/:jobId', requirePermission('documents:read'), (req: Request, res: Response) => {
    const job = jobQueue.get(req.params.jobId);
    if (!job) {
      res.status(404).json({ error: 'Job not found' });
      return;
    }
    res.json({ job });
  });

  app.post('/api/jobs/batch', requirePermission('documents:ingest'), (req: AuthenticatedRequest, res: Response) => {
    const rawItems = Array.isArray(req.body) ? req.body : req.body?.items;
    const label = typeof req.body?.label === 'string' ? req.body.label.trim() : '';
    if (!Array.isArray(rawItems) || rawItems.length === 0) {
      res.status(400).json({ error: 'Expected a non-empty items array' });
      return;
    }
    const items = rawItems
      .map(normalizeDocumentInput)
      .filter((item): item is DocumentInput => item !== null);
    if (items.length === 0) {
      res.status(400).json({ error: 'No valid documents in batch job' });
      return;
    }
    const job = jobQueue.enqueueBatch({
      label: label || `Background batch (${items.length} docs)`,
      items,
      createdBy: req.chartscanUser?.username ?? 'system',
      runner: (docs) => {
        const pipeline = new ChartScanPipeline(currentConfig, WORKSPACE_DIR);
        return pipeline.processBatch(docs);
      },
    });
    const logger = new AuditLogger(WORKSPACE_DIR, currentConfig.audit_dir);
    logger.append({
      event_type: 'JOB_EVENT',
      actor: req.chartscanUser?.username ?? 'system',
      summary: `Queued background batch job ${job.job_id.slice(0, 8)} (${items.length} docs).`,
    });
    res.status(202).json({ job });
  });

  app.post('/api/jobs/:jobId/cancel', requirePermission('jobs:manage'), (req: AuthenticatedRequest, res: Response) => {
    const job = jobQueue.cancel(req.params.jobId);
    if (!job) {
      res.status(404).json({ error: 'Job not found' });
      return;
    }
    const logger = new AuditLogger(WORKSPACE_DIR, currentConfig.audit_dir);
    logger.append({
      event_type: 'JOB_EVENT',
      actor: req.chartscanUser?.username ?? 'system',
      summary: `Cancelled job ${job.job_id.slice(0, 8)}.`,
    });
    res.json({ job });
  });

  app.get('/api/auth/me', (req: AuthenticatedRequest, res: Response) => {
    const user = req.chartscanUser ? userStore.findById(req.chartscanUser.user_id) : null;
    res.json({
      auth_required: isAuthRequired(),
      setup_required: userStore.count() === 0,
      user: user
        ? {
            user_id: user.user_id,
            username: user.username,
            display_name: user.display_name,
            role: user.role,
            permissions: ROLE_PERMISSIONS[user.role],
          }
        : null,
    });
  });

  app.post('/api/auth/setup', (req: Request, res: Response) => {
    if (userStore.count() > 0) {
      res.status(409).json({ error: 'Initial administrator account already exists.' });
      return;
    }
    const body = (req.body ?? {}) as Record<string, unknown>;
    const username = typeof body.username === 'string' ? body.username : '';
    const password = typeof body.password === 'string' ? body.password : '';
    const display_name = typeof body.display_name === 'string' ? body.display_name : undefined;
    try {
      const created = userStore.createUser({ username, display_name, password, role: 'ADMIN' });
      const token = signSessionToken({
        user_id: created.user_id,
        username: created.username,
        role: created.role,
        exp: Date.now() + 8 * 60 * 60 * 1000,
      });
      res.cookie(SESSION_COOKIE_NAME, token, {
        httpOnly: true,
        sameSite: 'lax',
        secure: secureCookie,
        maxAge: 8 * 60 * 60 * 1000,
      });
      const logger = new AuditLogger(WORKSPACE_DIR, currentConfig.audit_dir);
      logger.append({
        event_type: 'AUTH_EVENT',
        actor: created.username,
        summary: 'Bootstrapped initial ADMIN account.',
      });
      res.status(201).json({ user: created });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to create admin' });
    }
  });

  app.post('/api/auth/login', loginLimiter.middleware(), (req: Request, res: Response) => {
    const body = (req.body ?? {}) as Record<string, unknown>;
    const username = typeof body.username === 'string' ? body.username : '';
    const password = typeof body.password === 'string' ? body.password : '';
    const user = userStore.findByUsername(username);
    if (!user || !verifyPassword(password, user.salt_hex, user.password_hash_hex)) {
      res.status(401).json({ error: 'Invalid username or password.' });
      return;
    }
    const token = signSessionToken({
      user_id: user.user_id,
      username: user.username,
      role: user.role,
      exp: Date.now() + 8 * 60 * 60 * 1000,
    });
    res.cookie(SESSION_COOKIE_NAME, token, {
      httpOnly: true,
      sameSite: 'lax',
      secure: secureCookie,
      maxAge: 8 * 60 * 60 * 1000,
    });
    const logger = new AuditLogger(WORKSPACE_DIR, currentConfig.audit_dir);
    logger.append({
      event_type: 'AUTH_EVENT',
      actor: user.username,
      summary: `User signed in (${user.role}).`,
    });
    res.json({
      user: {
        user_id: user.user_id,
        username: user.username,
        display_name: user.display_name,
        role: user.role,
        permissions: ROLE_PERMISSIONS[user.role],
      },
    });
  });

  app.post('/api/auth/logout', (req: AuthenticatedRequest, res: Response) => {
    res.clearCookie(SESSION_COOKIE_NAME);
    if (req.chartscanUser) {
      const logger = new AuditLogger(WORKSPACE_DIR, currentConfig.audit_dir);
      logger.append({
        event_type: 'AUTH_EVENT',
        actor: req.chartscanUser.username,
        summary: 'User signed out.',
      });
    }
    res.json({ ok: true });
  });

  app.get('/api/rbac/roles', (_req: Request, res: Response) => {
    res.json({ roles: ROLE_PERMISSIONS });
  });

  app.get('/api/users', requirePermission('users:manage'), (_req: Request, res: Response) => {
    res.json({ users: userStore.listPublic() });
  });

  app.post('/api/users', requirePermission('users:manage'), (req: AuthenticatedRequest, res: Response) => {
    const body = (req.body ?? {}) as Record<string, unknown>;
    try {
      const created = userStore.createUser({
        username: typeof body.username === 'string' ? body.username : '',
        display_name: typeof body.display_name === 'string' ? body.display_name : undefined,
        password: typeof body.password === 'string' ? body.password : '',
        role: (typeof body.role === 'string' ? body.role : 'VIEWER') as UserRole,
      });
      const logger = new AuditLogger(WORKSPACE_DIR, currentConfig.audit_dir);
      logger.append({
        event_type: 'AUTH_EVENT',
        actor: req.chartscanUser?.username ?? 'system',
        summary: `Created user ${created.username} (${created.role}).`,
      });
      res.status(201).json({ user: created });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to create user' });
    }
  });

  app.get('/api/integrations', (_req: Request, res: Response) => {
    res.json({ integrations: getIntegrationCapabilities() });
  });

  app.get('/api/fhir/document-reference/:recordId', requirePermission('documents:read'), (req: Request, res: Response) => {
    const snapshot = readWorkspaceSnapshot(WORKSPACE_DIR, currentConfig);
    const rec = snapshot.indexedRecords.find((r) => r.record_id === req.params.recordId);
    if (!rec) {
      res.status(404).json({ error: 'Indexed record not found' });
      return;
    }
    res.json(toFhirDocumentReference(rec));
  });

  app.get('/api/hl7/mdm/:recordId', requirePermission('documents:read'), (req: Request, res: Response) => {
    const snapshot = readWorkspaceSnapshot(WORKSPACE_DIR, currentConfig);
    const rec = snapshot.indexedRecords.find((r) => r.record_id === req.params.recordId);
    if (!rec) {
      res.status(404).json({ error: 'Indexed record not found' });
      return;
    }
    res.setHeader('Content-Type', 'text/plain; charset=utf-8');
    res.send(toHl7MdmMessage(rec).replace(/\r/g, '\n'));
  });

  app.get('/api/storage/status', (_req: Request, res: Response) => {
    res.json(getStorageBackendStatus());
  });

  app.get('/api/index-versions', requirePermission('documents:read'), (req: Request, res: Response) => {
    const repo = new LocalJsonVersionRepository(WORKSPACE_DIR);
    const sourceFile = typeof req.query.source_file === 'string' ? req.query.source_file : undefined;
    res.json({ backend: repo.backend, versions: repo.listVersions(sourceFile) });
  });

  app.get('/api/ai/status', (_req: Request, res: Response) => {
    res.json(getAIUsageStats());
  });

  app.post('/api/ai/analyze', aiLimiter.middleware(), requirePermission('documents:read'), async (req: AuthenticatedRequest, res: Response) => {
    const body = (req.body ?? {}) as Record<string, unknown>;
    const sourceFile = typeof body.source_file === 'string' ? path.basename(body.source_file.trim()) : 'document.txt';
    const text = typeof body.text === 'string' ? body.text : '';
    if (!text.trim()) {
      res.status(400).json({ error: 'Text is required for AI-assisted analysis.' });
      return;
    }
    try {
      const analysis = await analyzeDocumentWithAI({ sourceFile, text });
      const logger = new AuditLogger(WORKSPACE_DIR, currentConfig.audit_dir);
      logger.append({
        event_type: 'AI_ASSISTED_ANALYSIS',
        actor: req.chartscanUser?.username ?? 'system',
        source_file: sourceFile,
        summary: `Advisory AI analysis (${analysis.model}, ${analysis.prompt_version}) suggested ${analysis.suggested_document_type}.`,
      });
      res.json({ analysis });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'AI analysis failed.';
      const status = message.includes('GEMINI_API_KEY') ? 503 : 502;
      res.status(status).json({ error: message });
    }
  });

  app.get('/api/webhooks', requirePermission('config:write'), (_req: Request, res: Response) => {
    const store = new WebhookStore(WORKSPACE_DIR);
    res.json({
      supported_events: SUPPORTED_WEBHOOK_EVENTS,
      webhooks: store.listPublic(),
    });
  });

  app.post('/api/webhooks', requirePermission('config:write'), (req: AuthenticatedRequest, res: Response) => {
    const body = (req.body ?? {}) as Record<string, unknown>;
    const store = new WebhookStore(WORKSPACE_DIR);
    try {
      const created = store.add({
        name: typeof body.name === 'string' ? body.name : '',
        url: typeof body.url === 'string' ? body.url : '',
        events: Array.isArray(body.events)
          ? body.events.filter((x): x is string => typeof x === 'string')
          : [],
        signing_secret: typeof body.signing_secret === 'string' ? body.signing_secret : undefined,
      });
      const logger = new AuditLogger(WORKSPACE_DIR, currentConfig.audit_dir);
      logger.append({
        event_type: 'WEBHOOK_DISPATCHED',
        actor: req.chartscanUser?.username ?? 'system',
        summary: `Registered webhook "${created.name}" for events: ${created.events.join(', ')}.`,
      });
      res.status(201).json({ webhook: created, webhooks: store.listPublic() });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Invalid webhook payload' });
    }
  });

  app.delete('/api/webhooks/:id', requirePermission('config:write'), (req: Request, res: Response) => {
    const store = new WebhookStore(WORKSPACE_DIR);
    const ok = store.remove(req.params.id);
    if (!ok) {
      res.status(404).json({ error: 'Webhook not found' });
      return;
    }
    res.json({ deleted: true, webhooks: store.listPublic() });
  });

  app.post('/api/webhooks/test', requirePermission('config:write'), async (req: AuthenticatedRequest, res: Response) => {
    const event =
      typeof req.body?.event === 'string' ? req.body.event : 'document.indexed';
    const store = new WebhookStore(WORKSPACE_DIR);
    const deliveries = await store.dispatch(event, {
      test: true,
      message: 'CHARTSCAN QA webhook connectivity check',
    });
    const logger = new AuditLogger(WORKSPACE_DIR, currentConfig.audit_dir);
    logger.append({
      event_type: 'WEBHOOK_DISPATCHED',
      actor: req.chartscanUser?.username ?? 'system',
      summary: `Dispatched test webhook event "${event}" to ${deliveries.length} subscriber(s).`,
    });
    res.json({ event, deliveries });
  });

  app.get('/api/backups', requirePermission('audit:read'), (_req: Request, res: Response) => {
    res.json({ backups: listWorkspaceBackups(WORKSPACE_DIR) });
  });

  app.post('/api/backups', requirePermission('config:write'), (req: AuthenticatedRequest, res: Response) => {
    const snapshot = readWorkspaceSnapshot(WORKSPACE_DIR, currentConfig);
    const manifest = createWorkspaceBackup({
      workspaceDir: WORKSPACE_DIR,
      indexedRecords: snapshot.indexedRecords,
      indexedReports: snapshot.indexedReports,
      quarantinedReports: snapshot.quarantinedReports,
      batchSummaries: snapshot.batchSummaries,
      auditEvents: snapshot.auditEvents,
    });
    const logger = new AuditLogger(WORKSPACE_DIR, currentConfig.audit_dir);
    logger.append({
      event_type: 'EXPORT_GENERATED',
      actor: req.chartscanUser?.username ?? 'system',
      summary: `Created checksummed workspace backup ${manifest.backup_file} (SHA-256 ${manifest.sha256.slice(0, 12)}).`,
    });
    res.status(201).json({ backup: manifest, backups: listWorkspaceBackups(WORKSPACE_DIR) });
  });

  app.get('/api/backups/:file/verify', requirePermission('audit:read'), (req: Request, res: Response) => {
    const result = verifyWorkspaceBackup(WORKSPACE_DIR, req.params.file);
    res.status(result.valid ? 200 : result.error === 'Backup file not found.' ? 404 : 400).json(result);
  });

  app.get('/api/reports/:batchId', (req: Request, res: Response) => {
    const batchId = req.params.batchId;
    if (!SAFE_BATCH_ID.test(batchId)) {
      res.status(400).json({ error: 'Invalid batch ID' });
      return;
    }
    const reportsRoot = path.resolve(WORKSPACE_DIR, currentConfig.reports_dir);
    const reportPath = path.resolve(reportsRoot, `batch_${batchId}.json`);
    if (!reportPath.startsWith(reportsRoot + path.sep) || !fs.existsSync(reportPath)) {
      res.status(404).json({ error: 'Batch report not found' });
      return;
    }
    const data = JSON.parse(fs.readFileSync(reportPath, 'utf-8'));
    res.json(data);
  });

  app.use('/api', (_req: Request, res: Response) => {
    res.status(404).json({ error: 'API route not found' });
  });

  return app;
}
