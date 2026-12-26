# CHARTSCAN QA

**Cloud Dynasty** · Beyond Boundaries. Beyond Time.

Closed-loop **Scan QA + Auto-Indexing** for hybrid clinical documentation.

Hospitals with hybrid records spend significant labor preparing, scanning, quality-checking, labeling, and indexing residual paper. The operational gap is not scanning itself — it is reliable **document classification / indexing** and **closed-loop QA** that prevents downstream chart retrieval failures.

CHARTSCAN QA closes that loop:

1. **Ingest** residual scanned page text (or OCR output)
2. **Evaluate** scan quality (sharpness, contrast, brightness, skew, coverage, OCR confidence)
3. **Classify** document type (progress note, H&P, discharge summary, operative report, …)
4. **Extract** patient ID / MRN and document date
5. **Index** when quality + identity gates pass — or **quarantine** for re-scan
6. **Report** batch metrics for operations

## Quick start

```bash
# From project root
pip install -e ".[dev]"

# Run unit + integration tests
pytest -v

# Run demonstration batch
python -m chartscan.cli --demo --workspace ./demo_workspace
```

## Architecture (closed loop)

```
Ingest → Scan QA → Classify → Validate Index Fields
                │                    │
                ├─ FAIL / retryable → RETRY (bounded)
                ├─ FAIL             → QUARANTINE
                └─ PASS / WARNING   → INDEX (promote)
```

## Brand

Designed under **Cloud Dynasty** identity:

- Eternal · Celestial · Sovereign · Intelligent
- Palette: Infinite Black, Midnight Navy, Dynasty Gold, Cosmic Blue, Nebula Violet
- Tagline: *Beyond Boundaries. Beyond Time.*

## License

Proprietary — Cloud Dynasty. All rights reserved.
