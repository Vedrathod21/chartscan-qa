"""
CHARTSCAN QA — Auto-Indexer
Builds structured index records and barcode tokens for chart retrieval.
"""

from __future__ import annotations

import hashlib
from typing import Optional

from .config import ChartScanConfig
from .models import DocumentType, IndexRecord, ScanQuality


class AutoIndexer:
    """Create and validate index records for hybrid clinical documents."""

    def __init__(self, config: Optional[ChartScanConfig] = None):
        self.config = config or ChartScanConfig()

    def build_record(
        self,
        source_file: str,
        document_type: DocumentType,
        classification_confidence: float,
        quality_status: ScanQuality,
        patient_id: Optional[str] = None,
        document_date: Optional[str] = None,
        ocr_confidence: float = 0.0,
        page_count: int = 1,
        barcode: Optional[str] = None,
        extra_metadata: Optional[dict] = None,
    ) -> IndexRecord:
        if barcode is None and self.config.auto_barcode_if_missing:
            barcode = self.generate_barcode(source_file, patient_id, document_type)

        return IndexRecord(
            source_file=source_file,
            patient_id=patient_id,
            document_type=document_type,
            document_date=document_date,
            page_count=page_count,
            barcode=barcode,
            classification_confidence=classification_confidence,
            ocr_confidence=ocr_confidence,
            quality_status=quality_status,
            metadata=extra_metadata or {},
        )

    def validate_for_index(self, record: IndexRecord) -> list[str]:
        """Return list of blocking validation errors (empty = OK to index)."""
        errors: list[str] = []
        cfg = self.config

        if cfg.require_patient_id and not record.patient_id:
            errors.append("Missing patient_id / MRN")

        if cfg.require_document_type and record.document_type == DocumentType.UNKNOWN:
            errors.append("Document type UNKNOWN — classification failed")

        if cfg.require_document_date and not record.document_date:
            errors.append("Missing document date")

        if record.quality_status in (ScanQuality.FAIL, ScanQuality.QUARANTINE):
            errors.append(f"Quality status blocks indexing: {record.quality_status.value}")

        return errors

    @staticmethod
    def generate_barcode(
        source_file: str,
        patient_id: Optional[str],
        document_type: DocumentType,
    ) -> str:
        """Deterministic barcode-like token for indexing without physical barcode."""
        seed = f"{source_file}|{patient_id or 'NA'}|{document_type.value}"
        digest = hashlib.sha256(seed.encode("utf-8")).hexdigest()[:12].upper()
        return f"CD-{digest}"
