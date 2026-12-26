"""
CHARTSCAN QA — Configuration
Cloud Dynasty Design Tokens & Operational Thresholds
"""

from dataclasses import dataclass, field
from typing import Dict, List, Optional
from pathlib import Path


@dataclass
class ChartScanConfig:
    """Operational configuration for closed-loop scan QA + auto-indexing."""

    # Brand
    brand: str = "Cloud Dynasty"
    product: str = "CHARTSCAN QA"
    tagline: str = "Beyond Boundaries. Beyond Time."

    # Quality thresholds (0–100)
    min_sharpness: float = 40.0
    min_contrast: float = 25.0
    min_brightness: float = 20.0
    max_brightness: float = 90.0
    min_ocr_confidence: float = 55.0
    max_skew_degrees: float = 5.0
    min_page_coverage: float = 0.70  # fraction of page with content

    # Classification
    classification_confidence_threshold: float = 0.65
    unknown_label: str = "UNKNOWN"

    # Indexing
    require_patient_id: bool = True
    require_document_date: bool = False
    require_document_type: bool = True
    auto_barcode_if_missing: bool = True

    # Closed-loop
    max_auto_retry: int = 2
    quarantine_on_fail: bool = True
    promote_on_pass: bool = True

    # Paths
    ingest_dir: str = "inbox"
    quarantine_dir: str = "quarantine"
    indexed_dir: str = "indexed"
    reports_dir: str = "reports"

    # Document type keywords (clinical hybrid common set)
    type_keywords: Dict[str, List[str]] = field(default_factory=lambda: {
        "PROGRESS_NOTE": ["progress note", "progress notes", "daily progress", "soap note"],
        "H_AND_P": ["history and physical", "h&p", "history & physical", "admission h&p"],
        "DISCHARGE_SUMMARY": ["discharge summary", "discharge note", "hospital course"],
        "OPERATIVE_REPORT": ["operative report", "op report", "operative note", "surgery report"],
        "CONSULT": ["consultation", "consult note", "consult report"],
        "LAB_RESULT": ["laboratory", "lab result", "lab report", "pathology"],
        "RADIOLOGY": ["radiology", "imaging report", "x-ray", "ct scan", "mri", "ultrasound"],
        "MEDICATION_LIST": ["medication list", "med list", "current medications", "rx list"],
        "CONSENT": ["informed consent", "consent form", "procedure consent"],
        "ORDER": ["physician order", "order sheet", "orders"],
        "NURSING_NOTE": ["nursing note", "nurse note", "nursing assessment"],
        "FACE_SHEET": ["face sheet", "facesheet", "demographic", "admission sheet"],
    })

    # Cloud Dynasty colour tokens (for reports / UI)
    colors: Dict[str, str] = field(default_factory=lambda: {
        "black": "#030509",
        "midnight": "#080F1D",
        "surface": "#101827",
        "ivory": "#F4F3EF",
        "muted": "#929CAB",
        "silver": "#D9E0E8",
        "platinum": "#AAB7C8",
        "gold": "#C8A96B",
        "blue": "#315D91",
        "violet": "#6550A0",
        "border": "#252F3D",
    })

    def ensure_dirs(self, base: Path) -> None:
        for d in (self.ingest_dir, self.quarantine_dir, self.indexed_dir, self.reports_dir):
            (base / d).mkdir(parents=True, exist_ok=True)
