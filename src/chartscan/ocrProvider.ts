/**
 * CHARTSCAN QA — OCR Provider Abstraction
 * Clean pluggable provider interface so external engines (Tesseract, PaddleOCR, EasyOCR, OpenCV)
 * can be integrated via sidecar URL without fabricating missing image or OCR metrics.
 */

import type { MetricSource } from './models';

export interface OCRProviderRequest {
  fileName: string;
  contentType: string;
  buffer: Buffer;
  providedText?: string;
}

export interface OCRProviderResult {
  provider: string;
  status: 'ok' | 'unavailable' | 'error';
  text: string;
  ocr_confidence: number | null;
  metrics: Record<string, number> | null;
  metric_source: MetricSource;
  warnings: string[];
  detail: string;
}

export interface OCRProvider {
  readonly id: string;
  readonly name: string;
  isConfigured(): boolean;
  extract(req: OCRProviderRequest): Promise<OCRProviderResult>;
}

/**
 * Extracts text directly from UTF-8 TXT/JSON payloads.
 * Marks image metrics as unavailable because raw text carries no pixel data.
 */
export class PlainTextOCRProvider implements OCRProvider {
  readonly id = 'plain_text';
  readonly name = 'Plain Text / Pre-Extracted OCR Provider';

  isConfigured(): boolean {
    return true;
  }

  async extract(req: OCRProviderRequest): Promise<OCRProviderResult> {
    const isText =
      req.contentType.startsWith('text/') ||
      req.contentType === 'application/json' ||
      /\.(txt|json)$/i.test(req.fileName);

    if (!isText) {
      return {
        provider: this.id,
        status: 'unavailable',
        text: req.providedText ?? '',
        ocr_confidence: null,
        metrics: null,
        metric_source: 'unavailable',
        warnings: ['Plain-text provider cannot run OCR on binary image/PDF files.'],
        detail: 'Requires configured external OCR/CV worker for binary scans.',
      };
    }

    const decoded = req.providedText ?? req.buffer.toString('utf-8');
    return {
      provider: this.id,
      status: 'ok',
      text: decoded,
      ocr_confidence: null,
      metrics: null,
      metric_source: 'unavailable',
      warnings: [],
      detail: 'Extracted UTF-8 text directly; no raster image metrics available.',
    };
  }
}

/**
 * Adapter stub for an external HTTP OCR & Computer Vision worker (e.g. Tesseract/OpenCV FastAPI sidecar).
 * Strictly reports unavailable when OCR_WORKER_URL is unset; never fabricates OCR output or CV scores.
 */
export class ExternalHTTPOCRProvider implements OCRProvider {
  readonly id = 'external_http_ocr';
  readonly name = 'External OCR & Computer Vision Worker';

  constructor(private readonly workerUrl: string | undefined = process.env.OCR_WORKER_URL) {}

  isConfigured(): boolean {
    return Boolean(this.workerUrl && /^https?:\/\//i.test(this.workerUrl.trim()));
  }

  async extract(req: OCRProviderRequest): Promise<OCRProviderResult> {
    if (!this.isConfigured()) {
      return {
        provider: this.id,
        status: 'unavailable',
        text: req.providedText ?? '',
        ocr_confidence: null,
        metrics: null,
        metric_source: 'unavailable',
        warnings: ['External OCR/CV worker is not configured (set OCR_WORKER_URL).'],
        detail: 'No binary OCR engine configured; metrics remain unavailable.',
      };
    }

    const endpoint = `${this.workerUrl!.trim().replace(/\/+$/, '')}/extract`;
    try {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 15000);
      const response = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          file_name: req.fileName,
          content_type: req.contentType,
          content_base64: req.buffer.toString('base64'),
        }),
        signal: controller.signal,
      });
      clearTimeout(timeout);

      if (!response.ok) {
        return {
          provider: this.id,
          status: 'error',
          text: req.providedText ?? '',
          ocr_confidence: null,
          metrics: null,
          metric_source: 'unavailable',
          warnings: [`External OCR worker returned HTTP ${response.status}.`],
          detail: 'OCR worker request failed; no metrics fabricated.',
        };
      }

      const data = (await response.json()) as {
        text?: string;
        ocr_confidence?: number;
        metrics?: Record<string, number>;
      };

      const validMetrics =
        data.metrics && typeof data.metrics === 'object' ? data.metrics : null;

      return {
        provider: this.id,
        status: 'ok',
        text: typeof data.text === 'string' ? data.text : '',
        ocr_confidence:
          typeof data.ocr_confidence === 'number' && Number.isFinite(data.ocr_confidence)
            ? data.ocr_confidence
            : null,
        metrics: validMetrics,
        metric_source: validMetrics ? 'provided' : 'unavailable',
        warnings: [],
        detail: `Processed by external worker (${endpoint}).`,
      };
    } catch (err) {
      return {
        provider: this.id,
        status: 'error',
        text: req.providedText ?? '',
        ocr_confidence: null,
        metrics: null,
        metric_source: 'unavailable',
        warnings: [
          `External OCR worker error: ${err instanceof Error ? err.message : 'unknown error'}`,
        ],
        detail: 'Could not reach external OCR worker.',
      };
    }
  }
}

export class OCRProviderRegistry {
  private readonly providers: OCRProvider[];

  constructor(providers?: OCRProvider[]) {
    this.providers = providers ?? [new PlainTextOCRProvider(), new ExternalHTTPOCRProvider()];
  }

  listStatus(): { id: string; name: string; configured: boolean }[] {
    return this.providers.map((p) => ({
      id: p.id,
      name: p.name,
      configured: p.isConfigured(),
    }));
  }

  async extractWithFallback(req: OCRProviderRequest): Promise<OCRProviderResult> {
    const warnings: string[] = [];
    for (const provider of this.providers) {
      if (!provider.isConfigured()) {
        warnings.push(`${provider.name}: not configured.`);
        continue;
      }
      const result = await provider.extract(req);
      if (result.status === 'ok') {
        return {
          ...result,
          warnings: [...warnings, ...result.warnings],
        };
      }
      warnings.push(...result.warnings);
    }

    return {
      provider: 'none',
      status: 'unavailable',
      text: req.providedText ?? '',
      ocr_confidence: null,
      metrics: null,
      metric_source: 'unavailable',
      warnings,
      detail: 'No configured OCR provider could extract text from this file type.',
    };
  }
}
