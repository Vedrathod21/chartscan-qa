"""
CHARTSCAN QA — Closed-Loop Pipeline
Ingest → QA → Classify → Index (or Quarantine / Retry)
"""

from __future__ import annotations

import json
import shutil
from pathlib import Path
from typing import Any, Dict, List, Optional, Union

from .classifier import DocumentClassifier
from .config import ChartScanConfig
from .indexer import AutoIndexer
from .models import (
    BatchResult,
    DocumentType,
    QAReport,
    ScanQuality,
)
from .qa_engine import ScanQAEngine


class ChartScanPipeline:
    """
    Closed-loop scan QA + auto-indexing orchestrator.

    Input unit is a dict:
      {
        "file": "progress_note_001.txt",   # or path
        "text": "... OCR or extracted text ...",
        "metrics": { optional image metrics },
        "ocr_confidence": optional float,
        "page_count": optional int,
      }
    """

    def __init__(
        self,
        config: Optional[ChartScanConfig] = None,
        base_dir: Optional[Union[str, Path]] = None,
    ):
        self.config = config or ChartScanConfig()
        self.base_dir = Path(base_dir) if base_dir else Path.cwd() / "chartscan_workspace"
        self.config.ensure_dirs(self.base_dir)

        self.qa = ScanQAEngine(self.config)
        self.classifier = DocumentClassifier(self.config)
        self.indexer = AutoIndexer(self.config)

    def process_document(
        self,
        item: Dict[str, Any],
        retry_count: int = 0,
    ) -> QAReport:
        source_file = str(item.get("file") or item.get("source_file") or "unknown")
        text = item.get("text") or ""
        metrics = item.get("metrics")
        ocr_conf = item.get("ocr_confidence")
        page_count = int(item.get("page_count") or 1)

        # 1. Quality evaluation
        status, findings, norm_metrics = self.qa.evaluate(
            text=text,
            metrics=metrics,
            ocr_confidence=ocr_conf,
        )

        # 2. Classification + field extraction
        doc_type, class_conf = self.classifier.classify(text)
        patient_id = self.classifier.extract_patient_id(text)
        doc_date = self.classifier.extract_document_date(text)

        report = QAReport(
            source_file=source_file,
            quality_status=status,
            findings=findings,
            metrics=norm_metrics,
            classification=doc_type,
            classification_confidence=class_conf,
            extracted_patient_id=patient_id,
            extracted_date=doc_date,
            ocr_text_preview=(text or "")[:500],
            retry_count=retry_count,
        )

        # 3. Closed-loop decision
        if status == ScanQuality.FAIL:
            if retry_count < self.config.max_auto_retry and self._is_retryable(findings):
                report.action = "RETRY"
                report.quality_status = ScanQuality.FAIL
            elif self.config.quarantine_on_fail:
                report.action = "QUARANTINED"
                report.quality_status = ScanQuality.QUARANTINE
                self._quarantine(source_file, report)
            else:
                report.action = "FAILED"
            return report

        # WARNING still allowed to index if classification & IDs OK
        # 4. Build index record
        record = self.indexer.build_record(
            source_file=source_file,
            document_type=doc_type,
            classification_confidence=class_conf,
            quality_status=status if status != ScanQuality.WARNING else ScanQuality.PASS,
            patient_id=patient_id,
            document_date=doc_date,
            ocr_confidence=norm_metrics.get("ocr_confidence", 0.0),
            page_count=page_count,
        )

        validation_errors = self.indexer.validate_for_index(record)
        if validation_errors:
            from .models import FindingSeverity, QAFinding

            for msg in validation_errors:
                report.findings.append(
                    QAFinding(
                        code="INDEX_VALIDATION",
                        message=msg,
                        severity=FindingSeverity.ERROR,
                    )
                )
            if self.config.quarantine_on_fail:
                report.action = "QUARANTINED"
                report.quality_status = ScanQuality.QUARANTINE
                self._quarantine(source_file, report)
            else:
                report.action = "FAILED"
            return report

        # 5. Promote to indexed
        if self.config.promote_on_pass:
            report.action = "INDEXED"
            report.quality_status = (
                ScanQuality.PASS if status != ScanQuality.WARNING else ScanQuality.WARNING
            )
            report.index_record = record
            self._promote(source_file, report, record)
        else:
            report.action = "PASSED_NOT_PROMOTED"
            report.index_record = record

        return report

    def process_batch(self, items: List[Dict[str, Any]]) -> BatchResult:
        batch = BatchResult()
        for item in items:
            report = self.process_document(item)
            # Exhaust bounded retries for retryable quality failures
            while report.action == "RETRY":
                report = self.process_document(item, retry_count=report.retry_count + 1)
            batch.reports.append(report)
        batch.finalize()
        self._write_batch_report(batch)
        return batch

    def _is_retryable(self, findings) -> bool:
        # Skew / brightness / contrast can sometimes be fixed by re-scan
        retry_codes = {
            "QA_SKEW_HIGH",
            "QA_BRIGHTNESS_LOW",
            "QA_BRIGHTNESS_HIGH",
            "QA_CONTRAST_LOW",
            "QA_SHARPNESS_LOW",
        }
        return any(f.code in retry_codes for f in findings)

    def _quarantine(self, source_file: str, report: QAReport) -> None:
        qdir = self.base_dir / self.config.quarantine_dir
        qdir.mkdir(parents=True, exist_ok=True)
        out = qdir / f"{Path(source_file).stem}_qa.json"
        out.write_text(report.to_json(), encoding="utf-8")

    def _promote(self, source_file: str, report: QAReport, record) -> None:
        idir = self.base_dir / self.config.indexed_dir
        idir.mkdir(parents=True, exist_ok=True)
        stem = Path(source_file).stem
        (idir / f"{stem}_index.json").write_text(record.to_json(), encoding="utf-8")
        (idir / f"{stem}_qa.json").write_text(report.to_json(), encoding="utf-8")

    def _write_batch_report(self, batch: BatchResult) -> None:
        rdir = self.base_dir / self.config.reports_dir
        rdir.mkdir(parents=True, exist_ok=True)
        path = rdir / f"batch_{batch.batch_id}.json"
        path.write_text(batch.to_json(), encoding="utf-8")
        summary_path = rdir / f"batch_{batch.batch_id}_summary.json"
        summary_path.write_text(json.dumps(batch.summary(), indent=2), encoding="utf-8")
