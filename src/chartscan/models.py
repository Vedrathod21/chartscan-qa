"""
CHARTSCAN QA — Domain Models
Closed-loop scan quality, classification, and indexing records.
"""

from __future__ import annotations

from dataclasses import dataclass, field, asdict
from datetime import datetime, timezone
from enum import Enum
from typing import Any, Dict, List, Optional
import json
import uuid


class DocumentType(str, Enum):
    PROGRESS_NOTE = "PROGRESS_NOTE"
    H_AND_P = "H_AND_P"
    DISCHARGE_SUMMARY = "DISCHARGE_SUMMARY"
    OPERATIVE_REPORT = "OPERATIVE_REPORT"
    CONSULT = "CONSULT"
    LAB_RESULT = "LAB_RESULT"
    RADIOLOGY = "RADIOLOGY"
    MEDICATION_LIST = "MEDICATION_LIST"
    CONSENT = "CONSENT"
    ORDER = "ORDER"
    NURSING_NOTE = "NURSING_NOTE"
    FACE_SHEET = "FACE_SHEET"
    UNKNOWN = "UNKNOWN"


class ScanQuality(str, Enum):
    PASS = "PASS"
    FAIL = "FAIL"
    WARNING = "WARNING"
    QUARANTINE = "QUARANTINE"


class FindingSeverity(str, Enum):
    INFO = "INFO"
    WARNING = "WARNING"
    ERROR = "ERROR"
    CRITICAL = "CRITICAL"


@dataclass
class QAFinding:
    code: str
    message: str
    severity: FindingSeverity
    metric: Optional[str] = None
    value: Optional[float] = None
    threshold: Optional[float] = None

    def to_dict(self) -> Dict[str, Any]:
        return {
            "code": self.code,
            "message": self.message,
            "severity": self.severity.value,
            "metric": self.metric,
            "value": self.value,
            "threshold": self.threshold,
        }


@dataclass
class IndexRecord:
    """Structured index entry for EHR / chart retrieval."""

    record_id: str = field(default_factory=lambda: str(uuid.uuid4()))
    source_file: str = ""
    patient_id: Optional[str] = None
    document_type: DocumentType = DocumentType.UNKNOWN
    document_date: Optional[str] = None  # ISO date if known
    page_count: int = 1
    barcode: Optional[str] = None
    classification_confidence: float = 0.0
    ocr_confidence: float = 0.0
    quality_status: ScanQuality = ScanQuality.FAIL
    indexed_at: str = field(
        default_factory=lambda: datetime.now(timezone.utc).isoformat()
    )
    metadata: Dict[str, Any] = field(default_factory=dict)

    def to_dict(self) -> Dict[str, Any]:
        d = asdict(self)
        d["document_type"] = self.document_type.value
        d["quality_status"] = self.quality_status.value
        return d

    def to_json(self) -> str:
        return json.dumps(self.to_dict(), indent=2)


@dataclass
class QAReport:
    """Per-document closed-loop QA report."""

    report_id: str = field(default_factory=lambda: str(uuid.uuid4()))
    source_file: str = ""
    quality_status: ScanQuality = ScanQuality.FAIL
    findings: List[QAFinding] = field(default_factory=list)
    metrics: Dict[str, float] = field(default_factory=dict)
    classification: DocumentType = DocumentType.UNKNOWN
    classification_confidence: float = 0.0
    extracted_patient_id: Optional[str] = None
    extracted_date: Optional[str] = None
    ocr_text_preview: str = ""
    index_record: Optional[IndexRecord] = None
    retry_count: int = 0
    action: str = "NONE"  # INDEXED | QUARANTINED | RETRY
    created_at: str = field(
        default_factory=lambda: datetime.now(timezone.utc).isoformat()
    )

    def error_count(self) -> int:
        return sum(
            1
            for f in self.findings
            if f.severity in (FindingSeverity.ERROR, FindingSeverity.CRITICAL)
        )

    def warning_count(self) -> int:
        return sum(1 for f in self.findings if f.severity == FindingSeverity.WARNING)

    def to_dict(self) -> Dict[str, Any]:
        return {
            "report_id": self.report_id,
            "source_file": self.source_file,
            "quality_status": self.quality_status.value,
            "findings": [f.to_dict() for f in self.findings],
            "metrics": self.metrics,
            "classification": self.classification.value,
            "classification_confidence": self.classification_confidence,
            "extracted_patient_id": self.extracted_patient_id,
            "extracted_date": self.extracted_date,
            "ocr_text_preview": self.ocr_text_preview[:500],
            "index_record": self.index_record.to_dict() if self.index_record else None,
            "retry_count": self.retry_count,
            "action": self.action,
            "created_at": self.created_at,
            "error_count": self.error_count(),
            "warning_count": self.warning_count(),
        }

    def to_json(self) -> str:
        return json.dumps(self.to_dict(), indent=2)


@dataclass
class BatchResult:
    """Aggregate result for a batch of scans."""

    batch_id: str = field(default_factory=lambda: str(uuid.uuid4()))
    total: int = 0
    passed: int = 0
    failed: int = 0
    quarantined: int = 0
    indexed: int = 0
    reports: List[QAReport] = field(default_factory=list)
    started_at: str = field(
        default_factory=lambda: datetime.now(timezone.utc).isoformat()
    )
    finished_at: Optional[str] = None

    def finalize(self) -> None:
        self.finished_at = datetime.now(timezone.utc).isoformat()
        self.total = len(self.reports)
        self.passed = sum(
            1 for r in self.reports if r.quality_status == ScanQuality.PASS
        )
        self.failed = sum(
            1 for r in self.reports if r.quality_status == ScanQuality.FAIL
        )
        self.quarantined = sum(
            1 for r in self.reports if r.quality_status == ScanQuality.QUARANTINE
        )
        self.indexed = sum(1 for r in self.reports if r.action == "INDEXED")

    def summary(self) -> Dict[str, Any]:
        return {
            "batch_id": self.batch_id,
            "total": self.total,
            "passed": self.passed,
            "failed": self.failed,
            "quarantined": self.quarantined,
            "indexed": self.indexed,
            "pass_rate": round(self.passed / self.total, 4) if self.total else 0.0,
            "started_at": self.started_at,
            "finished_at": self.finished_at,
        }

    def to_dict(self) -> Dict[str, Any]:
        return {
            **self.summary(),
            "reports": [r.to_dict() for r in self.reports],
        }

    def to_json(self) -> str:
        return json.dumps(self.to_dict(), indent=2)
