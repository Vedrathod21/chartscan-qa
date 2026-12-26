"""
CHARTSCAN QA — Command Line Interface
Cloud Dynasty
"""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

from .config import ChartScanConfig
from .pipeline import ChartScanPipeline


def load_items_from_dir(inbox: Path) -> list:
    items = []
    for p in sorted(inbox.glob("*")):
        if p.suffix.lower() in {".txt", ".json"}:
            if p.suffix.lower() == ".json":
                data = json.loads(p.read_text(encoding="utf-8"))
                if isinstance(data, list):
                    items.extend(data)
                else:
                    items.append(data)
            else:
                items.append({"file": p.name, "text": p.read_text(encoding="utf-8")})
    return items


def main(argv=None) -> int:
    parser = argparse.ArgumentParser(
        prog="chartscan",
        description="CHARTSCAN QA — Closed-loop Scan QA + Auto-Indexing (Cloud Dynasty)",
    )
    parser.add_argument(
        "--workspace",
        default="chartscan_workspace",
        help="Base workspace directory",
    )
    parser.add_argument(
        "--demo",
        action="store_true",
        help="Run built-in demonstration batch",
    )
    parser.add_argument(
        "--inbox",
        default=None,
        help="Directory of .txt / .json documents to process",
    )
    parser.add_argument(
        "--json",
        action="store_true",
        help="Print full batch JSON to stdout",
    )
    args = parser.parse_args(argv)

    config = ChartScanConfig()
    pipeline = ChartScanPipeline(config=config, base_dir=args.workspace)

    if args.demo:
        items = _demo_items()
    elif args.inbox:
        items = load_items_from_dir(Path(args.inbox))
    else:
        parser.print_help()
        return 1

    batch = pipeline.process_batch(items)
    summary = batch.summary()

    print("=" * 60)
    print("  CHARTSCAN QA  |  Cloud Dynasty")
    print("  Beyond Boundaries. Beyond Time.")
    print("=" * 60)
    print(f"  Batch ID     : {summary['batch_id']}")
    print(f"  Total        : {summary['total']}")
    print(f"  Passed       : {summary['passed']}")
    print(f"  Failed       : {summary['failed']}")
    print(f"  Quarantined  : {summary['quarantined']}")
    print(f"  Indexed      : {summary['indexed']}")
    print(f"  Pass rate    : {summary['pass_rate'] * 100:.1f}%")
    print("=" * 60)

    for r in batch.reports:
        print(
            f"  [{r.action:12}] {r.source_file:30} "
            f"type={r.classification.value:18} "
            f"status={r.quality_status.value}"
        )

    if args.json:
        print(batch.to_json())

    return 0 if summary["failed"] == 0 else 2


def _demo_items():
    return [
        {
            "file": "progress_note_good.txt",
            "text": (
                "PROGRESS NOTE\n"
                "MRN: MRN-4829103\n"
                "Date: 03/15/2024\n"
                "Patient is stable. Vitals within normal limits. "
                "Continue current plan of care. SOAP note documented."
            ),
            "metrics": {
                "sharpness": 72.0,
                "contrast": 48.0,
                "brightness": 55.0,
                "skew_degrees": 0.8,
                "page_coverage": 0.88,
            },
            "ocr_confidence": 88.0,
        },
        {
            "file": "discharge_summary_good.txt",
            "text": (
                "DISCHARGE SUMMARY\n"
                "Medical Record Number: 7721045\n"
                "Service Date: 2024-04-02\n"
                "Hospital course: Patient admitted for pneumonia. "
                "Treated with antibiotics. Ready for discharge home."
            ),
            "metrics": {
                "sharpness": 65.0,
                "contrast": 42.0,
                "brightness": 50.0,
                "skew_degrees": 1.2,
                "page_coverage": 0.90,
            },
            "ocr_confidence": 82.0,
        },
        {
            "file": "blurry_scan_fail.txt",
            "text": "pr0gress n0te  ##@@  unreadable  ???  ",
            "metrics": {
                "sharpness": 18.0,
                "contrast": 12.0,
                "brightness": 15.0,
                "skew_degrees": 8.5,
                "page_coverage": 0.40,
            },
            "ocr_confidence": 28.0,
        },
        {
            "file": "operative_report_good.txt",
            "text": (
                "OPERATIVE REPORT\n"
                "Patient ID: PT-99102\n"
                "Date: 01/22/2024\n"
                "Procedure: Laparoscopic cholecystectomy. "
                "No complications. Specimens sent to pathology."
            ),
            "metrics": {
                "sharpness": 80.0,
                "contrast": 55.0,
                "brightness": 58.0,
                "skew_degrees": 0.3,
                "page_coverage": 0.92,
            },
            "ocr_confidence": 91.0,
        },
        {
            "file": "unknown_no_mrn.txt",
            "text": (
                "This is a scanned page with clinical narrative but no clear "
                "document header and no patient identifier visible on the page."
            ),
            "metrics": {
                "sharpness": 60.0,
                "contrast": 40.0,
                "brightness": 52.0,
                "skew_degrees": 1.0,
                "page_coverage": 0.80,
            },
            "ocr_confidence": 70.0,
        },
    ]


if __name__ == "__main__":
    sys.exit(main())
