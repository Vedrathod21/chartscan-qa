"""
CHARTSCAN QA — Document Classifier
Keyword + pattern based clinical document type classification.
Designed for hybrid paper residual charts (no GPU dependency).
"""

from __future__ import annotations

import re
from typing import Dict, List, Optional, Tuple

from .config import ChartScanConfig
from .models import DocumentType


class DocumentClassifier:
    """
    Classify scanned clinical text into DocumentType.
    Uses weighted keyword matching + simple structural cues.
    """

    def __init__(self, config: Optional[ChartScanConfig] = None):
        self.config = config or ChartScanConfig()
        self._compiled: Dict[DocumentType, List[re.Pattern]] = {}
        self._build_patterns()

    def _build_patterns(self) -> None:
        for label, keywords in self.config.type_keywords.items():
            dtype = DocumentType[label] if label in DocumentType.__members__ else DocumentType.UNKNOWN
            patterns = [
                re.compile(re.escape(kw), re.IGNORECASE) for kw in keywords
            ]
            self._compiled[dtype] = patterns

    def classify(self, text: str) -> Tuple[DocumentType, float]:
        """
        Returns (DocumentType, confidence 0–1).
        Confidence is normalized hit-score.
        """
        if not text or not text.strip():
            return DocumentType.UNKNOWN, 0.0

        text_lower = text.lower()
        scores: Dict[DocumentType, float] = {}

        for dtype, patterns in self._compiled.items():
            hits = 0
            for p in patterns:
                if p.search(text_lower):
                    hits += 1
            if hits:
                # Weight by number of distinct keyword hits vs total keywords
                scores[dtype] = hits / max(len(patterns), 1)

        if not scores:
            return DocumentType.UNKNOWN, 0.0

        best = max(scores.items(), key=lambda x: x[1])
        dtype, raw = best

        # Any keyword hit is meaningful; scale confidence upward.
        # raw is hits/patterns (often small). Map: 1 hit -> ~0.7, more hits higher.
        base = min(0.95, 0.55 + raw * 0.5)

        # Boost if document title appears near top of page
        head = text_lower[:400]
        boost = 0.0
        for pat in self._compiled.get(dtype, []):
            if pat.search(head):
                boost = 0.2
                break

        confidence = min(1.0, base + boost)
        if confidence < self.config.classification_confidence_threshold:
            return DocumentType.UNKNOWN, confidence

        return dtype, round(confidence, 4)

    def extract_patient_id(self, text: str) -> Optional[str]:
        """Common hospital MRN / patient ID patterns."""
        patterns = [
            r"(?:MRN|Medical\s*Record\s*(?:No|Number|#)|Patient\s*ID|Pt\.?\s*ID)\s*[:#]?\s*([A-Z0-9\-]{2,20})",
            r"(?:MRN)\s*([A-Z0-9\-]{2,15})",
            r"Patient\s*(?:#|No\.?)\s*([A-Z0-9\-]{2,20})",
        ]
        for pat in patterns:
            m = re.search(pat, text, re.IGNORECASE)
            if m:
                return m.group(1).strip().upper()
        return None

    def extract_document_date(self, text: str) -> Optional[str]:
        """Extract likely document/service date (ISO-ish)."""
        # Prefer labeled dates
        labeled = re.search(
            r"(?:Date|DOS|Service\s*Date|Document\s*Date|Admission\s*Date)\s*[:\-]?\s*"
            r"(\d{1,2}[/\-\.]\d{1,2}[/\-\.]\d{2,4}|\d{4}[/\-\.]\d{1,2}[/\-\.]\d{1,2})",
            text,
            re.IGNORECASE,
        )
        if labeled:
            return self._normalize_date(labeled.group(1))

        # Fallback first date-looking token
        m = re.search(
            r"\b(\d{1,2}[/\-\.]\d{1,2}[/\-\.]\d{2,4})\b",
            text,
        )
        if m:
            return self._normalize_date(m.group(1))
        return None

    @staticmethod
    def _normalize_date(raw: str) -> str:
        raw = raw.replace(".", "/").replace("-", "/")
        parts = raw.split("/")
        if len(parts) != 3:
            return raw
        a, b, c = parts
        if len(c) == 2:
            c = "20" + c if int(c) < 50 else "19" + c
        # Assume US MDY if first part <= 12
        if int(a) <= 12 and int(b) <= 31:
            return f"{c}-{int(a):02d}-{int(b):02d}"
        # Assume YMD already
        if len(a) == 4:
            return f"{a}-{int(b):02d}-{int(c):02d}"
        return f"{c}-{int(a):02d}-{int(b):02d}"
