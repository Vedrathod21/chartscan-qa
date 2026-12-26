"""
CHARTSCAN QA — Scan Quality Engine
Closed-loop quality checks on scanned document text/metrics.
Works with pure-Python heuristics so tests run without scanners or OCR hardware.
"""

from __future__ import annotations

import math
import re
from typing import Dict, List, Optional, Tuple

from .config import ChartScanConfig
from .models import FindingSeverity, QAFinding, ScanQuality


class ScanQAEngine:
    """
    Evaluate scan quality from:
    - provided image metrics (sharpness, contrast, brightness, skew, coverage)
    - OCR text quality (confidence, readable ratio, blank ratio)
    """

    def __init__(self, config: Optional[ChartScanConfig] = None):
        self.config = config or ChartScanConfig()

    def evaluate(
        self,
        text: str,
        metrics: Optional[Dict[str, float]] = None,
        ocr_confidence: Optional[float] = None,
    ) -> Tuple[ScanQuality, List[QAFinding], Dict[str, float]]:
        """
        Returns (status, findings, normalized_metrics).
        """
        metrics = dict(metrics or {})
        findings: List[QAFinding] = []

        # Derive text-based metrics if not supplied
        if "ocr_confidence" not in metrics:
            metrics["ocr_confidence"] = (
                float(ocr_confidence)
                if ocr_confidence is not None
                else self._estimate_ocr_confidence(text)
            )
        if "readable_ratio" not in metrics:
            metrics["readable_ratio"] = self._readable_ratio(text)
        if "blank_ratio" not in metrics:
            metrics["blank_ratio"] = 1.0 - metrics["readable_ratio"]
        if "char_count" not in metrics:
            metrics["char_count"] = float(len(text or ""))

        # Image-style metrics defaults (for text-only demos)
        metrics.setdefault("sharpness", 70.0)
        metrics.setdefault("contrast", 50.0)
        metrics.setdefault("brightness", 55.0)
        metrics.setdefault("skew_degrees", 0.5)
        metrics.setdefault("page_coverage", 0.85)

        cfg = self.config

        # --- Sharpness ---
        if metrics["sharpness"] < cfg.min_sharpness:
            findings.append(
                QAFinding(
                    code="QA_SHARPNESS_LOW",
                    message=f"Sharpness {metrics['sharpness']:.1f} below minimum {cfg.min_sharpness}",
                    severity=FindingSeverity.ERROR,
                    metric="sharpness",
                    value=metrics["sharpness"],
                    threshold=cfg.min_sharpness,
                )
            )

        # --- Contrast ---
        if metrics["contrast"] < cfg.min_contrast:
            findings.append(
                QAFinding(
                    code="QA_CONTRAST_LOW",
                    message=f"Contrast {metrics['contrast']:.1f} below minimum {cfg.min_contrast}",
                    severity=FindingSeverity.ERROR,
                    metric="contrast",
                    value=metrics["contrast"],
                    threshold=cfg.min_contrast,
                )
            )

        # --- Brightness ---
        if metrics["brightness"] < cfg.min_brightness:
            findings.append(
                QAFinding(
                    code="QA_BRIGHTNESS_LOW",
                    message=f"Brightness {metrics['brightness']:.1f} too dark (min {cfg.min_brightness})",
                    severity=FindingSeverity.ERROR,
                    metric="brightness",
                    value=metrics["brightness"],
                    threshold=cfg.min_brightness,
                )
            )
        elif metrics["brightness"] > cfg.max_brightness:
            findings.append(
                QAFinding(
                    code="QA_BRIGHTNESS_HIGH",
                    message=f"Brightness {metrics['brightness']:.1f} too bright (max {cfg.max_brightness})",
                    severity=FindingSeverity.WARNING,
                    metric="brightness",
                    value=metrics["brightness"],
                    threshold=cfg.max_brightness,
                )
            )

        # --- Skew ---
        if abs(metrics["skew_degrees"]) > cfg.max_skew_degrees:
            findings.append(
                QAFinding(
                    code="QA_SKEW_HIGH",
                    message=f"Skew {metrics['skew_degrees']:.1f}° exceeds ±{cfg.max_skew_degrees}°",
                    severity=FindingSeverity.WARNING,
                    metric="skew_degrees",
                    value=metrics["skew_degrees"],
                    threshold=cfg.max_skew_degrees,
                )
            )

        # --- Page coverage ---
        if metrics["page_coverage"] < cfg.min_page_coverage:
            findings.append(
                QAFinding(
                    code="QA_COVERAGE_LOW",
                    message=f"Page coverage {metrics['page_coverage']:.2f} below {cfg.min_page_coverage}",
                    severity=FindingSeverity.ERROR,
                    metric="page_coverage",
                    value=metrics["page_coverage"],
                    threshold=cfg.min_page_coverage,
                )
            )

        # --- OCR confidence ---
        if metrics["ocr_confidence"] < cfg.min_ocr_confidence:
            findings.append(
                QAFinding(
                    code="QA_OCR_CONFIDENCE_LOW",
                    message=(
                        f"OCR confidence {metrics['ocr_confidence']:.1f} "
                        f"below minimum {cfg.min_ocr_confidence}"
                    ),
                    severity=FindingSeverity.ERROR,
                    metric="ocr_confidence",
                    value=metrics["ocr_confidence"],
                    threshold=cfg.min_ocr_confidence,
                )
            )

        # --- Nearly blank page ---
        if metrics["char_count"] < 30:
            findings.append(
                QAFinding(
                    code="QA_NEARLY_BLANK",
                    message="Document appears nearly blank (very low character count)",
                    severity=FindingSeverity.CRITICAL,
                    metric="char_count",
                    value=metrics["char_count"],
                    threshold=30.0,
                )
            )

        # --- Garbled OCR (high symbol noise) ---
        if metrics["readable_ratio"] < 0.45 and metrics["char_count"] > 50:
            findings.append(
                QAFinding(
                    code="QA_OCR_GARBLED",
                    message="High proportion of non-readable characters — possible poor scan",
                    severity=FindingSeverity.ERROR,
                    metric="readable_ratio",
                    value=metrics["readable_ratio"],
                    threshold=0.45,
                )
            )

        # Decide status
        critical = any(f.severity == FindingSeverity.CRITICAL for f in findings)
        errors = any(f.severity == FindingSeverity.ERROR for f in findings)
        warnings = any(f.severity == FindingSeverity.WARNING for f in findings)

        if critical or errors:
            status = ScanQuality.FAIL
        elif warnings:
            status = ScanQuality.WARNING
        else:
            status = ScanQuality.PASS

        return status, findings, metrics

    def _estimate_ocr_confidence(self, text: str) -> float:
        """Heuristic OCR confidence from text cleanliness."""
        if not text or len(text.strip()) < 10:
            return 20.0
        ratio = self._readable_ratio(text)
        # Map readable_ratio 0–1 to confidence ~20–95
        return round(20.0 + ratio * 75.0, 2)

    def _readable_ratio(self, text: str) -> float:
        if not text:
            return 0.0
        readable = sum(1 for c in text if c.isalnum() or c.isspace() or c in ".,;:/-()#")
        return readable / max(len(text), 1)
