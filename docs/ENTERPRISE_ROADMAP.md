# CHARTSCAN QA — Enterprise Architecture Audit & Roadmap

**Company:** Cloud Dynasty · *Beyond Boundaries. Beyond Time.*  
**Current Runtime:** Node.js 22, Express, React 18, Vite 6, TypeScript (migrated from original Python CLI/library)

---

## A. Existing Project Audit

| Module | Role | Current Status |
|---|---|---|
| `src/chartscan/models.ts` | Domain enums & record interfaces | Working; originally 13 document types, 4 scan statuses, single-level findings |
| `src/chartscan/config.ts` | Operational thresholds, keywords & Cloud Dynasty tokens | Working; supports runtime updates via `POST /api/config` |
| `src/chartscan/qaEngine.ts` | Heuristic QA evaluation (sharpness, contrast, brightness, skew, coverage, OCR) | Working; evaluates text & supplied image metrics; now being upgraded for explicit metric provenance & weighted scoring |
| `src/chartscan/classifier.ts` | Keyword document classification + MRN & date extraction | Working; ISO date parsing bug already fixed |
| `src/chartscan/indexer.ts` | Deterministic `CD-<SHA256>` barcode generation & index validation | Working; matches original Python barcode output (`CD-348CE86E6C46`) |
| `src/chartscan/pipeline.ts` | Closed-loop orchestrator (`ingest → QA → classify → retry/quarantine/index`) | Working; includes `remediateDocument()` |
| `src/chartscan/audit.ts` | Persistent append-only JSONL audit log | Added in this phase |
| `server.ts` | Express REST API + Vite middleware on port 3000 | Working; file-confined workspace paths |
| `src/App.tsx` + `src/components/*` | Cloud Dynasty operational dashboard | Working; Overview, Quarantine, Indexed Charts, Intake, Batch Reports, Thresholds |
| `demo_workspace/` | Local JSON workspace (`inbox`, `indexed`, `quarantine`, `reports`, `audit`) | Working for dev/demo; ephemeral on container sleep |

**Key existing strengths:**
- Zero-dependency deterministic SHA-256 barcode generation (`CD-...`).
- Bounded retry loop (`max_auto_retry`) preventing infinite retry loops on permanently unreadable scans.
- Explicit quarantine remediation (`POST /api/remediate`) promoting fixed records and removing stale quarantine files.
- Verified parity tests migrated from pytest to `node:test`.

---

## B. Feature Gap Analysis

| Capability | Current | Target Enterprise State | Gap / Dependency |
|---|---|---|---|
| Ingestion formats | `.txt`, `.json`, text+metrics payloads | PDF, multi-page TIFF, JPG/PNG, ZIP, folder watch, async queues | Needs PDF/image parser + binary object storage |
| Scan QA & OCR | Text-derived + supplied image metrics | Real computer vision (OpenCV/sharpness/blur/shadow) + pluggable OCR (Tesseract/PaddleOCR) | Requires native CV/OCR worker service or cloud OCR API |
| Classification | Keyword matching (12 types + UNKNOWN) | 18 clinical types, multi-signal scoring, ambiguity detection, page boundary detection, optional AI | Hybrid rules + page-level splitting implemented now; LLM optional later |
| Metadata extraction | MRN + single document date | Name, DOB, Encounter, Admission/Discharge/Service dates, Provider, Department, Facility, Accession, field confidence, conflict checks | Core regex/rule extraction + conflict detection implemented now |
| Persistence | Local filesystem JSON (`demo_workspace/`) | PostgreSQL (or Firestore) with migrations, full-text search, version history | Requires hosted DB provisioning |
| Human review & audit | Remediation drawer | Persistent append-only audit trail, `MANUAL_REVIEW` state, reviewer notes/identity, approve/reject | Append-only JSONL audit + review endpoint implemented now |
| Security & auth | Single-tenant workspace, no login | RBAC, strong auth, session security, encryption at rest, PHI redaction on exports | Export PHI redaction & path confinement implemented now; auth/RBAC requires IdP/Firebase Auth |
| AI intelligence | None | Optional provider-independent summarization, OCR correction, anomaly checks | Requires server-side model API key & human approval policy |
| Healthcare interop | JSON export | HL7 v2, FHIR R4, EHR/DMS connectors, S3-compatible storage | Requires hospital credentials & integration specs |

---

## C. Proposed Enterprise Architecture

```
[Web UI: React + TypeScript + Cloud Dynasty Tokens]
        │  HTTPS / REST
[API Gateway: Express / Node.js 22 (current) or FastAPI Worker]
        ├── Auth & RBAC Middleware (Phase 4 — requires IdP)
        ├── Input Validation & Path Confinement
        ├── Pipeline Engine (`src/chartscan/`)
        │     ├── File Integrity & SHA-256 Duplicate Check
        │     ├── OCR Provider Interface (Text / Future Tesseract / Cloud OCR)
        │     ├── Multi-Signal Hybrid Classifier + Page Boundary Detector
        │     ├── Clinical Metadata Extractor + Conflict Detector
        │     ├── Weighted Multi-Level QA Engine (`PASS|WARNING|MANUAL_REVIEW|FAIL|QUARANTINE`)
        │     ├── Auto-Indexer (`CD-` barcode + validation gates)
        │     └── Append-Only Audit Logger
        ├── Export Engine (JSON / CSV with optional PHI Redaction)
        └── Storage Adapter
              ├── Current: Local JSON / JSONL workspace (`demo_workspace/`)
              └── Target: PostgreSQL (records + FTS + audit) + Object Storage (binaries)
```

---

## D. Prioritized 9-Phase Implementation Roadmap

1. **Phase 1 — Existing Architecture Audit** *(Complete)*: Codebase audit, gap analysis, roadmap, ISO date bug fix.
2. **Phase 2 — Core Engine Enhancement** *(In Progress — implemented in this turn)*:
   - Expand clinical taxonomy from 13 to 18 types (`ED_NOTE`, `ANESTHESIA_RECORD`, `PATHOLOGY_REPORT`, `REFERRAL`, `INSURANCE_DOC`, `OTHER`).
   - Hybrid multi-signal classifier with alternative scores, ambiguity detection, and multi-page boundary detection.
   - Multi-field patient & clinical metadata extractor with field-level confidence scores and conflicting MRN/patient ID detection.
   - Weighted multi-level QA engine with `MANUAL_REVIEW` status, page-level finding attribution, actionable correction recommendations, and explicit metric provenance (`provided` / `estimated` / `unavailable` — never fabricated).
3. **Phase 3 — Workflow & Persistent Audit / Database Foundation** *(Started)*:
   - SHA-256 content hashing and exact duplicate document detection.
   - Append-only JSONL audit trail (`demo_workspace/audit/audit_log.jsonl`) + `GET /api/audit`.
   - Human review endpoint (`POST /api/review`) for approve / reject / request re-scan with reviewer notes and identity.
   - Export endpoints (`GET /api/export/indexed.csv`, `GET /api/export/audit.json`) with optional PHI redaction (`?redact=true`).
   - *Next:* Migrate from filesystem JSON to PostgreSQL/Cloud SQL or Firestore for durable multi-user storage.
4. **Phase 4 — Enterprise Backend & Auth**: Authentication, RBAC (Admin, HIM Reviewer, Scanner Operator, Auditor), background job queue, rate limiting.
5. **Phase 5 — Premium Frontend Expansion**: Audit Log view, Export controls (with PHI redaction option), Manual Review queue actions, Metadata/Conflict/Provenance display in drawer.
6. **Phase 6 — Real OCR & Computer Vision Worker**: Pluggable OCR provider (`tesseract`, `paddleocr`, cloud OCR) + OpenCV image metric measurement on uploaded PDF/TIFF/PNG/JPG.
7. **Phase 7 — Optional AI Intelligence Layer**: Provider-independent structured summarization, extraction assistance, and anomaly flags (never overwriting source records).
8. **Phase 8 — Security, Interop & Performance**: HL7 v2 / FHIR R4 export mapping, encrypted storage, structured observability, load/edge-case testing.
9. **Phase 9 — Production Readiness**: Containerization, CI/CD, backups, retention enforcement, formal compliance assessment (HIPAA / Indian DPDP Act).

---

## E. Risks, Dependencies & Breaking Changes

- **Runtime constraint**: AI Studio runs Node.js 22 on ephemeral disk — filesystem workspace data resets on container sleep until a persistent database is provisioned.
- **No fabricated CV metrics**: Until binary image/PDF files and an OCR/CV backend (e.g., OpenCV + Tesseract) are wired, image metrics (`sharpness`, `contrast`, `brightness`, `skew_degrees`, `page_coverage`) are explicitly labeled `provided` (when supplied in input) or `unavailable` (when omitted) rather than silently invented.
- **No unverified compliance claims**: HIPAA and Indian data protection readiness require deployment-level legal agreements (BAA/DPA), encryption KMS, IAM/RBAC, network controls, and independent audits.
- **Backward compatibility**: All 13 original `DocumentType` enum values, existing REST endpoints (`/api/health`, `/api/workspace`, `/api/config`, `/api/demo`, `/api/process`, `/api/batch`, `/api/remediate`, `/api/reports/:batchId`), and deterministic `CD-` barcode generation remain unchanged.

---

## F. First Five Highest-Value Improvements (Implemented Now)

1. **Multi-level QA engine with `MANUAL_REVIEW`, weighted score, recommendations, and explicit metric provenance** (no hidden critical errors, no fabricated image defaults).
2. **Expanded 18-type clinical classifier with ambiguity scoring and multi-page boundary detection**.
3. **Multi-field patient/clinical metadata extraction with field-level confidence and conflicting MRN detection**.
4. **SHA-256 duplicate document detection + persistent append-only audit trail + human review endpoint (`POST /api/review`)**.
5. **PHI-redactable CSV/JSON export endpoints (`GET /api/export/indexed.csv`, `GET /api/export/audit.json`) and file validation guards**.
