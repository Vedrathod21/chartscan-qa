"""
CHARTSCAN QA — Test Suite
Verified unit + integration tests for closed-loop scan QA + auto-indexing.
"""

from __future__ import annotations

import json
import sys
from pathlib import Path

import pytest

# Ensure src is importable
ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "src"))

from chartscan.config import ChartScanConfig
from chartscan.classifier import DocumentClassifier
from chartscan.qa_engine import ScanQAEngine
from chartscan.indexer import AutoIndexer
from chartscan.pipeline import ChartScanPipeline
from chartscan.models import DocumentType, ScanQuality, FindingSeverity


# ---------------------------------------------------------------------------
# Classifier
# ---------------------------------------------------------------------------

def test_classify_progress_note():
    clf = DocumentClassifier()
    text = "PROGRESS NOTE\nMRN: 12345\nPatient is stable. SOAP note complete."
    dtype, conf = clf.classify(text)
    assert dtype == DocumentType.PROGRESS_NOTE
    assert conf >= 0.65


def test_classify_discharge_summary():
    clf = DocumentClassifier()
    text = "DISCHARGE SUMMARY\nHospital course was uncomplicated."
    dtype, conf = clf.classify(text)
    assert dtype == DocumentType.DISCHARGE_SUMMARY
    assert conf >= 0.65


def test_classify_unknown():
    clf = DocumentClassifier()
    dtype, conf = clf.classify("Random text with no clinical headers at all.")
    assert dtype == DocumentType.UNKNOWN


def test_extract_patient_id():
    clf = DocumentClassifier()
    text = "Medical Record Number: MRN-4829103\nSome notes."
    assert clf.extract_patient_id(text) == "MRN-4829103"


def test_extract_date_us():
    clf = DocumentClassifier()
    text = "Date: 03/15/2024\nNotes follow."
    assert clf.extract_document_date(text) == "2024-03-15"


# ---------------------------------------------------------------------------
# QA Engine
# ---------------------------------------------------------------------------

def test_qa_pass_good_scan():
    engine = ScanQAEngine()
    status, findings, metrics = engine.evaluate(
        text="Progress note with adequate content for testing quality gates.",
        metrics={
            "sharpness": 70,
            "contrast": 45,
            "brightness": 55,
            "skew_degrees": 1.0,
            "page_coverage": 0.85,
        },
        ocr_confidence=80,
    )
    assert status == ScanQuality.PASS
    assert metrics["ocr_confidence"] == 80


def test_qa_fail_blurry():
    engine = ScanQAEngine()
    status, findings, _ = engine.evaluate(
        text="bad",
        metrics={
            "sharpness": 10,
            "contrast": 5,
            "brightness": 10,
            "skew_degrees": 12,
            "page_coverage": 0.2,
        },
        ocr_confidence=20,
    )
    assert status == ScanQuality.FAIL
    codes = {f.code for f in findings}
    assert "QA_SHARPNESS_LOW" in codes
    assert "QA_NEARLY_BLANK" in codes or "QA_OCR_CONFIDENCE_LOW" in codes


def test_qa_warning_skew():
    engine = ScanQAEngine()
    status, findings, _ = engine.evaluate(
        text="A reasonably long clinical note that should pass most gates except skew.",
        metrics={
            "sharpness": 70,
            "contrast": 40,
            "brightness": 50,
            "skew_degrees": 7.0,
            "page_coverage": 0.85,
        },
        ocr_confidence=75,
    )
    assert status in (ScanQuality.WARNING, ScanQuality.FAIL)
    assert any(f.code == "QA_SKEW_HIGH" for f in findings)


# ---------------------------------------------------------------------------
# Indexer
# ---------------------------------------------------------------------------

def test_indexer_barcode_deterministic():
    idx = AutoIndexer()
    b1 = idx.generate_barcode("a.txt", "P1", DocumentType.PROGRESS_NOTE)
    b2 = idx.generate_barcode("a.txt", "P1", DocumentType.PROGRESS_NOTE)
    assert b1 == b2
    assert b1.startswith("CD-")


def test_indexer_validation_requires_patient():
    idx = AutoIndexer()
    rec = idx.build_record(
        source_file="x.txt",
        document_type=DocumentType.PROGRESS_NOTE,
        classification_confidence=0.9,
        quality_status=ScanQuality.PASS,
        patient_id=None,
    )
    errors = idx.validate_for_index(rec)
    assert any("patient_id" in e.lower() for e in errors)


# ---------------------------------------------------------------------------
# Pipeline (integration)
# ---------------------------------------------------------------------------

def test_pipeline_indexes_good_document(tmp_path):
    pipe = ChartScanPipeline(base_dir=tmp_path)
    item = {
        "file": "good_progress.txt",
        "text": (
            "PROGRESS NOTE\nMRN: MRN-999001\nDate: 05/01/2024\n"
            "Patient is recovering well. Continue plan of care."
        ),
        "metrics": {
            "sharpness": 75,
            "contrast": 50,
            "brightness": 55,
            "skew_degrees": 0.5,
            "page_coverage": 0.9,
        },
        "ocr_confidence": 90,
    }
    report = pipe.process_document(item)
    assert report.action == "INDEXED"
    assert report.classification == DocumentType.PROGRESS_NOTE
    assert report.extracted_patient_id == "MRN-999001"
    assert report.index_record is not None
    assert (tmp_path / "indexed" / "good_progress_index.json").exists()


def test_pipeline_quarantines_bad_scan(tmp_path):
    pipe = ChartScanPipeline(base_dir=tmp_path)
    item = {
        "file": "bad_scan.txt",
        "text": "xx",
        "metrics": {
            "sharpness": 5,
            "contrast": 5,
            "brightness": 5,
            "skew_degrees": 20,
            "page_coverage": 0.1,
        },
        "ocr_confidence": 10,
    }
    # Closed-loop: first attempt may RETRY; exhaust retries via batch path
    batch = pipe.process_batch([item])
    report = batch.reports[0]
    assert report.action == "QUARANTINED"
    assert report.quality_status == ScanQuality.QUARANTINE
    assert (tmp_path / "quarantine" / "bad_scan_qa.json").exists()


def test_pipeline_batch_summary(tmp_path):
    pipe = ChartScanPipeline(base_dir=tmp_path)
    items = [
        {
            "file": "a.txt",
            "text": "PROGRESS NOTE\nMRN: A1\nDate: 01/01/2024\nStable patient notes here.",
            "metrics": {
                "sharpness": 70,
                "contrast": 40,
                "brightness": 50,
                "skew_degrees": 1,
                "page_coverage": 0.85,
            },
            "ocr_confidence": 80,
        },
        {
            "file": "b.txt",
            "text": "x",
            "metrics": {
                "sharpness": 5,
                "contrast": 5,
                "brightness": 5,
                "skew_degrees": 15,
                "page_coverage": 0.1,
            },
            "ocr_confidence": 10,
        },
    ]
    batch = pipe.process_batch(items)
    assert batch.total == 2
    assert batch.indexed >= 1
    assert batch.quarantined >= 1
    summary = batch.summary()
    assert "batch_id" in summary
    assert (tmp_path / "reports").exists()


def test_cli_demo_runs(tmp_path, monkeypatch, capsys):
    from chartscan.cli import main

    rc = main(["--demo", "--workspace", str(tmp_path)])
    captured = capsys.readouterr()
    assert "CHARTSCAN QA" in captured.out
    assert "Cloud Dynasty" in captured.out
    assert rc in (0, 2)  # 2 if any failed (expected in demo)
