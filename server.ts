/**
 * CHARTSCAN QA — Express Server & Vite Middleware
 * Runs on port 3000 (0.0.0.0) for AI Studio Web runtime.
 */

import fs from 'node:fs';
import path from 'node:path';
import express, { type Request, type Response } from 'express';
import { createServer as createViteServer } from 'vite';
import { type ChartScanConfig, createDefaultConfig } from './src/chartscan/config';
import { DEMO_ITEMS } from './src/chartscan/demoItems';
import type { DocumentInput } from './src/chartscan/models';
import { ChartScanPipeline, readWorkspaceSnapshot } from './src/chartscan/pipeline';

const PORT = Number(process.env.PORT || 3000);
const HOST = '0.0.0.0';
const WORKSPACE_DIR = path.resolve(process.cwd(), 'demo_workspace');
const SAMPLE_DOCS_PATH = path.resolve(process.cwd(), 'demo', 'sample_documents.json');
const SAFE_BATCH_ID = /^[a-f0-9-]{8,64}$/i;

let currentConfig: ChartScanConfig = createDefaultConfig();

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
      ? obj.file.trim()
      : typeof obj.source_file === 'string' && obj.source_file.trim()
        ? obj.source_file.trim()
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

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '5mb' }));

  app.get('/api/health', (_req: Request, res: Response) => {
    res.json({
      status: 'ok',
      product: currentConfig.product,
      brand: currentConfig.brand,
      workspace: 'demo_workspace',
    });
  });

  app.get('/api/workspace', (_req: Request, res: Response) => {
    try {
      const snapshot = readWorkspaceSnapshot(WORKSPACE_DIR, currentConfig);
      res.json(snapshot);
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to read workspace' });
    }
  });

  app.get('/api/config', (_req: Request, res: Response) => {
    res.json(currentConfig);
  });

  app.post('/api/config', (req: Request, res: Response) => {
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
      quarantine_on_fail:
        typeof body.quarantine_on_fail === 'boolean'
          ? body.quarantine_on_fail
          : currentConfig.quarantine_on_fail,
      promote_on_pass:
        typeof body.promote_on_pass === 'boolean'
          ? body.promote_on_pass
          : currentConfig.promote_on_pass,
    });
    res.json(currentConfig);
  });

  app.post('/api/config/reset', (_req: Request, res: Response) => {
    currentConfig = createDefaultConfig();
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

  app.post('/api/demo', (_req: Request, res: Response) => {
    const pipeline = new ChartScanPipeline(currentConfig, WORKSPACE_DIR);
    const batch = pipeline.processBatch(DEMO_ITEMS);
    const snapshot = readWorkspaceSnapshot(WORKSPACE_DIR, currentConfig);
    res.json({ batch, snapshot });
  });

  app.post('/api/process', (req: Request, res: Response) => {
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

  app.post('/api/batch', (req: Request, res: Response) => {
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

  app.get('/api/reports/:batchId', (req: Request, res: Response) => {
    const batchId = req.params.batchId;
    if (!SAFE_BATCH_ID.test(batchId)) {
      res.status(400).json({ error: 'Invalid batch ID' });
      return;
    }
    const reportPath = path.join(WORKSPACE_DIR, currentConfig.reports_dir, `batch_${batchId}.json`);
    if (!fs.existsSync(reportPath)) {
      res.status(404).json({ error: 'Batch report not found' });
      return;
    }
    const data = JSON.parse(fs.readFileSync(reportPath, 'utf-8'));
    res.json(data);
  });

  const isProd = process.env.NODE_ENV === 'production' && fs.existsSync(path.resolve(process.cwd(), 'dist'));
  if (isProd) {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req: Request, res: Response) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  } else {
    const vite = await createViteServer({
      server: { middlewareMode: true, host: HOST, port: PORT, allowedHosts: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  app.listen(PORT, HOST, () => {
    console.log(`CHARTSCAN QA server listening on http://${HOST}:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start CHARTSCAN QA server:', err);
  process.exit(1);
});
