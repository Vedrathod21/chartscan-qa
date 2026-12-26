/**
 * CHARTSCAN QA — Intelligent Multi-Level Scan Quality Engine
 * Evaluates scan quality with explicit metric provenance (never fabricates missing CV metrics),
 * weighted quality scoring (without hiding critical failures), and actionable recommendations.
 */

import { type ChartScanConfig, createDefaultConfig } from './config';
import {
  FindingSeverity,
  type MetricSource,
  type QAFinding,
  ScanQuality,
} from './models';

export interface QAEvaluationResult {
  status: ScanQuality;
  quality_score: number | null;
  findings: QAFinding[];
  metrics: Record<string, number>;
  metric_sources: Record<string, MetricSource>;
}

const IMAGE_METRIC_KEYS = [
  'sharpness',
  'contrast',
  'brightness',
  'skew_degrees',
  'page_coverage',
] as const;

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
    const metricSources: Record<string, MetricSource> = {};

    if (inputMetrics) {
      for (const [k, v] of Object.entries(inputMetrics)) {
        if (typeof v === 'number' && Number.isFinite(v)) {
          metrics[k] = v;
          metricSources[k] = 'provided';
        }
      }
    }

    const findings: QAFinding[] = [];
    const safeText = text || '';

    if (metrics.ocr_confidence === undefined) {
      if (typeof ocrConfidence === 'number' && Number.isFinite(ocrConfidence)) {
        metrics.ocr_confidence = ocrConfidence;
        metricSources.ocr_confidence = 'provided';
      } else {
        metrics.ocr_confidence = this.estimateOcrConfidence(safeText);
        metricSources.ocr_confidence = 'estimated';
      }
    }

    if (metrics.readable_ratio === undefined) {
      metrics.readable_ratio = this.readableRatio(safeText);
      metricSources.readable_ratio = 'estimated';
    }
    if (metrics.blank_ratio === undefined) {
      metrics.blank_ratio = 1.0 - metrics.readable_ratio;
      metricSources.blank_ratio = 'estimated';
    }
    if (metrics.char_count === undefined) {
      metrics.char_count = safeText.length;
      metricSources.char_count = 'provided';
    }

    // Track missing computer-vision metrics explicitly as unavailable (never fabricate values)
    for (const key of IMAGE_METRIC_KEYS) {
      if (metrics[key] === undefined) {
        metricSources[key] = 'unavailable';
      }
    }

    const cfg = this.config;

    // --- Sharpness (evaluated only when provided) ---
    if (metrics.sharpness !== undefined && metrics.sharpness < cfg.min_sharpness) {
      findings.push({
        code: 'QA_SHARPNESS_LOW',
        message: `Sharpness ${metrics.sharpness.toFixed(1)} below minimum ${cfg.min_sharpness.toFixed(1)}`,
        severity: FindingSeverity.ERROR,
        metric: 'sharpness',
        value: metrics.sharpness,
        threshold: cfg.min_sharpness,
        affected_page: 1,
        recommendation: 'Re-scan document at 300 DPI or higher with autofocus/flatbed glass cleaned.',
      });
    }

    // --- Contrast ---
    if (metrics.contrast !== undefined && metrics.contrast < cfg.min_contrast) {
      findings.push({
        code: 'QA_CONTRAST_LOW',
        message: `Contrast ${metrics.contrast.toFixed(1)} below minimum ${cfg.min_contrast.toFixed(1)}`,
        severity: FindingSeverity.ERROR,
        metric: 'contrast',
        value: metrics.contrast,
        threshold: cfg.min_contrast,
        affected_page: 1,
        recommendation: 'Increase scanner contrast/gamma or enable adaptive thresholding before OCR.',
      });
    }

    // --- Brightness ---
    if (metrics.brightness !== undefined) {
      if (metrics.brightness < cfg.min_brightness) {
        findings.push({
          code: 'QA_BRIGHTNESS_LOW',
          message: `Brightness ${metrics.brightness.toFixed(1)} too dark (min ${cfg.min_brightness.toFixed(1)})`,
          severity: FindingSeverity.ERROR,
          metric: 'brightness',
          value: metrics.brightness,
          threshold: cfg.min_brightness,
          affected_page: 1,
          recommendation: 'Increase scanner exposure/brightness and verify lid closure to eliminate shadows.',
        });
      } else if (metrics.brightness > cfg.max_brightness) {
        findings.push({
          code: 'QA_BRIGHTNESS_HIGH',
          message: `Brightness ${metrics.brightness.toFixed(1)} too bright (max ${cfg.max_brightness.toFixed(1)})`,
          severity: FindingSeverity.WARNING,
          metric: 'brightness',
          value: metrics.brightness,
          threshold: cfg.max_brightness,
          affected_page: 1,
          recommendation: 'Lower scanner exposure to recover faint ink or pencil annotations.',
        });
      }
    }

    // --- Skew ---
    if (
      metrics.skew_degrees !== undefined &&
      Math.abs(metrics.skew_degrees) > cfg.max_skew_degrees
    ) {
      findings.push({
        code: 'QA_SKEW_HIGH',
        message: `Skew ${metrics.skew_degrees.toFixed(1)}° exceeds ±${cfg.max_skew_degrees.toFixed(1)}°`,
        severity: FindingSeverity.WARNING,
        metric: 'skew_degrees',
        value: metrics.skew_degrees,
        threshold: cfg.max_skew_degrees,
        affected_page: 1,
        recommendation: 'Apply deskew correction or realign paper guides in the feeder tray.',
      });
    }

    // --- Page coverage ---
    if (
      metrics.page_coverage !== undefined &&
      metrics.page_coverage < cfg.min_page_coverage
    ) {
      findings.push({
        code: 'QA_COVERAGE_LOW',
        message: `Page coverage ${metrics.page_coverage.toFixed(2)} below ${cfg.min_page_coverage}`,
        severity: FindingSeverity.ERROR,
        metric: 'page_coverage',
        value: metrics.page_coverage,
        threshold: cfg.min_page_coverage,
        affected_page: 1,
        recommendation: 'Check for folded corners, cropped edges, or wrong page size setting on scanner.',
      });
    }

    // --- OCR confidence ---
    if (metrics.ocr_confidence < cfg.min_ocr_confidence) {
      findings.push({
        code: 'QA_OCR_CONFIDENCE_LOW',
        message: `OCR confidence ${metrics.ocr_confidence.toFixed(1)} below minimum ${cfg.min_ocr_confidence.toFixed(1)}`,
        severity: FindingSeverity.ERROR,
        metric: 'ocr_confidence',
        value: metrics.ocr_confidence,
        threshold: cfg.min_ocr_confidence,
        affected_page: 1,
        recommendation: 'Re-scan at higher resolution or route to manual HIM review.',
      });
    }

    // --- Nearly blank page ---
    if (metrics.char_count < 30) {
      findings.push({
        code: 'QA_NEARLY_BLANK',
        message: 'Document appears nearly blank (very low character count)',
        severity: FindingSeverity.CRITICAL,
        metric: 'char_count',
        value: metrics.char_count,
        threshold: 30.0,
        affected_page: 1,
        recommendation: 'Verify document orientation (blank back side vs missing content) and re-scan.',
      });
    }

    // --- Garbled OCR ---
    if (metrics.readable_ratio < 0.45 && metrics.char_count > 50) {
      findings.push({
        code: 'QA_OCR_GARBLED',
        message: 'High proportion of non-readable characters — possible poor scan',
        severity: FindingSeverity.ERROR,
        metric: 'readable_ratio',
        value: metrics.readable_ratio,
        threshold: 0.45,
        affected_page: 1,
        recommendation: 'Re-run OCR with updated language model or request original paper re-scan.',
      });
    }

    // Informational note when image metrics are not attached (transparency, non-blocking)
    const unavailableImageKeys = IMAGE_METRIC_KEYS.filter(
      (k) => metricSources[k] === 'unavailable'
    );
    if (unavailableImageKeys.length > 0) {
      findings.push({
        code: 'QA_IMAGE_METRICS_UNAVAILABLE',
        message: `No image-level metrics supplied for: ${unavailableImageKeys.join(', ')} (text-only evaluation).`,
        severity: FindingSeverity.INFO,
        metric: null,
        value: null,
        threshold: null,
        affected_page: null,
        recommendation: 'Provide scanned image metrics or attach an OCR/CV worker for full visual QA.',
      });
    }

    const qualityScore = this.computeWeightedScore(metrics);

    // Critical/Error findings ALWAYS fail regardless of weighted quality_score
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

    return {
      status,
      quality_score: qualityScore,
      findings,
      metrics,
      metric_sources: metricSources,
    };
  }

  private computeWeightedScore(metrics: Record<string, number>): number | null {
    const w = this.config.quality_weights;
    let totalWeight = 0;
    let weightedSum = 0;

    const add = (key: string, normalized0to100: number | null) => {
      const weight = w[key] ?? 0;
      if (normalized0to100 === null || weight <= 0) return;
      const clamped = Math.max(0, Math.min(100, normalized0to100));
      weightedSum += clamped * weight;
      totalWeight += weight;
    };

    add('ocr_confidence', metrics.ocr_confidence ?? null);
    add('sharpness', metrics.sharpness ?? null);
    add('contrast', metrics.contrast ?? null);
    add(
      'brightness',
      metrics.brightness !== undefined
        ? Math.max(0, 100 - Math.abs(metrics.brightness - 55) * 1.8)
        : null
    );
    add(
      'skew_degrees',
      metrics.skew_degrees !== undefined
        ? Math.max(0, 100 - Math.abs(metrics.skew_degrees) * 10)
        : null
    );
    add(
      'page_coverage',
      metrics.page_coverage !== undefined ? metrics.page_coverage * 100 : null
    );

    if (totalWeight === 0) return null;
    return Math.round((weightedSum / totalWeight) * 10) / 10;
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
