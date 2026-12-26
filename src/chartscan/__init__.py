"""
CHARTSCAN QA — Closed-loop Scan QA + Auto-Indexing
Cloud Dynasty | Beyond Boundaries. Beyond Time.
"""

__version__ = "1.0.0"
__brand__ = "Cloud Dynasty"
__product__ = "CHARTSCAN QA"

from .models import (
    DocumentType,
    ScanQuality,
    IndexRecord,
    QAFinding,
    QAReport,
    BatchResult,
)
from .classifier import DocumentClassifier
from .qa_engine import ScanQAEngine
from .indexer import AutoIndexer
from .pipeline import ChartScanPipeline
from .config import ChartScanConfig

__all__ = [
    "DocumentType",
    "ScanQuality",
    "IndexRecord",
    "QAFinding",
    "QAReport",
    "BatchResult",
    "DocumentClassifier",
    "ScanQAEngine",
    "AutoIndexer",
    "ChartScanPipeline",
    "ChartScanConfig",
    "__version__",
]
