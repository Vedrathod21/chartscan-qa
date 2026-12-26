/**
 * CHARTSCAN QA — Scan Quality Engine
 * Closed-loop quality checks on scanned document text/metrics.
 */

import { type ChartScanConfig, createDefaultConfig } from './config';
import { FindingSeverity, type QAFinding, ScanQuality } from './models';

export interface QAEvaluationResult {
  status: ScanQuality;
  findings: QAFinding[];
  metrics: Record<string, number>;
}

export class ScanQAEngine {
  readonly config: ChartScanConfig;

  constructor(config?: ChartScanConfig) {
    this.config = config ?? createDefaultConfig();
  }

  evaluate(
    text: string,
    inputMetrics?: Partial<Record<string, number>>,
    ocrConfidence?: number
  ): QAEvaluationResult {
    const metrics: Record<string, number> = {};
    if (inputMetrics) {
      for (const [k, v] of Object.entries(inputMetrics)) {
        if (typeof v === 'number' && Number.isFinite(v)) {
          metrics[k] = v;
        }
      }
    }

    const findings: QAFinding[] = [];
    const safeText = text || '';

    if (metrics.ocr_confidence === undefined) {
      metrics.ocr_confidence =
        typeof ocrConfidence === 'number' && Number.isFinite(ocrConfidence)
          ? ocrConfidence
          : this.estimateOcrConfidence(safeText);
    }
    if (metrics.readable_ratio === undefined) {
      metrics.readable_ratio = this.readableRatio(safeText);
    }
    if (metrics.blank_ratio === undefined) {
      metrics.blank_ratio = 1.0 - metrics.readable_ratio;
    }
    if (metrics.char_count === undefined) {
      metrics.char_count = safeText.length;
    }

    metrics.sharpness ??= 70.0;
    metrics.contrast ??= 50.0;
    metrics.brightness ??= 55.0;
    metrics.skew_degrees ??= 0.5;
    metrics.page_coverage ??= 0.85;

    const cfg = this.config;

    // Sharpness
    if (metrics.sharpness < cfg.min_sharpness) {
      findings.push({
        code: 'QA_SHARPNESS_LOW',
        message: `Sharpness ${metrics.sharpness.toFixed(1)} below minimum ${cfg.min_sharpness.toFixed(1)}`,
        severity: FindingSeverity.ERROR,
        metric: 'sharpness',
        value: metrics.sharpness,
        threshold: cfg.min_sharpness,
      });
    }

    // Contrast
    if (metrics.contrast < cfg.min_contrast) {
      findings.push({
        code: 'QA_CONTRAST_LOW',
        message: `Contrast ${metrics.contrast.toFixed(1)} below minimum ${cfg.min_contrast.toFixed(1)}`,
        severity: FindingSeverity.ERROR,
        metric: 'contrast',
        value: metrics.contrast,
        threshold: cfg.min_contrast,
      });
    }

    // Brightness
    if (metrics.brightness < cfg.min_brightness) {
      findings.push({
        code: 'QA_BRIGHTNESS_LOW',
        message: `Brightness ${metrics.brightness.toFixed(1)} too dark (min ${cfg.min_brightness.toFixed(1)})`,
        severity: FindingSeverity.ERROR,
        metric: 'brightness',
        value: metrics.brightness,
        threshold: cfg.min_brightness,
      });
    } else if (metrics.brightness > cfg.max_brightness) {
      findings.push({
        code: 'QA_BRIGHTNESS_HIGH',
        message: `Brightness ${metrics.brightness.toFixed(1)} too bright (max ${cfg.max_brightness.toFixed(1)})`,
        severity: FindingSeverity.WARNING,
        metric: 'brightness',
        value: metrics.brightness,
        threshold: cfg.max_brightness,
      });
    }

    // Skew
    if (Math.abs(metrics.skew_degrees) > cfg.max_skew_degrees) {
      findings.push({
        code: 'QA_SKEW_HIGH',
        message: `Skew ${metrics.skew_degrees.toFixed(1)}° exceeds ±${cfg.max_skew_degrees.toFixed(1)}°`,
        severity: FindingSeverity.WARNING,
        metric: 'skew_degrees',
        value: metrics.skew_degrees,
        threshold: cfg.max_skew_degrees,
      });
    }

    // Page coverage
    if (metrics.page_coverage < cfg.min_page_coverage) {
      findings.push({
        code: 'QA_COVERAGE_LOW',
        message: `Page coverage ${metrics.page_coverage.toFixed(2)} below ${cfg.min_page_coverage}`,
        severity: FindingSeverity.ERROR,
        metric: 'page_coverage',
        value: metrics.page_coverage,
        threshold: cfg.min_page_coverage,
      });
    }

    // OCR confidence
    if (metrics.ocr_confidence < cfg.min_ocr_confidence) {
      findings.push({
        code: 'QA_OCR_CONFIDENCE_LOW',
        message: `OCR confidence ${metrics.ocr_confidence.toFixed(1)} below minimum ${cfg.min_ocr_confidence.toFixed(1)}`,
        severity: FindingSeverity.ERROR,
        metric: 'ocr_confidence',
        value: metrics.ocr_confidence,
        threshold: cfg.min_ocr_confidence,
      });
    }

    // Nearly blank page
    if (metrics.char_count < 30) {
      findings.push({
        code: 'QA_NEARLY_BLANK',
        message: 'Document appears nearly blank (very low character count)',
        severity: FindingSeverity.CRITICAL,
        metric: 'char_count',
        value: metrics.char_count,
        threshold: 30.0,
      });
    }

    // Garbled OCR
    if (metrics.readable_ratio < 0.45 && metrics.char_count > 50) {
      findings.push({
        code: 'QA_OCR_GARBLED',
        message: 'High proportion of non-readable characters — possible poor scan',
        severity: FindingSeverity.ERROR,
        metric: 'readable_ratio',
        value: metrics.readable_ratio,
        threshold: 0.45,
      });
    }

    const critical = findings.some((f) => f.severity === FindingSeverity.CRITICAL);
    const errors = findings.some((f) => f.severity === FindingSeverity.ERROR);
    const warnings = findings.some((f) => f.severity === FindingSeverity.WARNING);

    let status: ScanQuality;
    if (critical || errors) {
      status = ScanQuality.FAIL;
    } else if (warnings) {
      status = ScanQuality.WARNING;
    } else {
      status = ScanQuality.PASS;
    }

    return { status, findings, metrics };
  }

  estimateOcrConfidence(text: string): number {
    if (!text || text.trim().length < 10) {
      return 20.0;
    }
    const ratio = this.readableRatio(text);
    return Math.round((20.0 + ratio * 75.0) * 100) / 100;
  }

  readableRatio(text: string): number {
    if (!text) return 0.0;
    let readable = 0;
    for (const c of text) {
      if (/[a-zA-Z0-9\s.,;:/\-()#]/.test(c)) {
        readable += 1;
      }
    }
    return readable / Math.max(text.length, 1);
  }
}
