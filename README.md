<!--
  README.md — CHARTSCAN QA (Cloud Dynasty)
  Built from the Universal Cyberpunk Project Template.
  Clean GitHub-flavoured Markdown; no custom CSS or JavaScript required.
-->

<!-- ========================= HERO / BRANDING ========================= -->
<div align="center">

<img src="https://placehold.co/1200x320/080B18/00F5FF?text=CHARTSCAN+QA+%C2%B7+CLOUD+DYNASTY" alt="CHARTSCAN QA — Cloud Dynasty futuristic project banner" width="100%" />

<h1>⚡ CHARTSCAN QA</h1>

<p>
  <strong>Closed-loop Scan QA and auto-indexing for hybrid clinical documentation — built under Cloud Dynasty (<em>Beyond Boundaries. Beyond Time.</em>).</strong>
</p>

<p>
  <a href="docs/ENTERPRISE_ROADMAP.md">📚 Documentation</a> ·
  <a href="https://github.com/Vedrathod21/chartscan-qa/discussions">💬 Discussions</a> ·
  <a href="https://github.com/Vedrathod21/chartscan-qa/issues">🐛 Report an Issue</a>
</p>

<p>
  <img src="https://img.shields.io/github/stars/Vedrathod21/chartscan-qa?style=for-the-badge&logo=github&color=00F5FF&label=STARS" alt="GitHub stars" />
  <img src="https://img.shields.io/github/forks/Vedrathod21/chartscan-qa?style=for-the-badge&logo=github&color=9D4EDD&label=FORKS" alt="GitHub forks" />
  <img src="https://img.shields.io/github/issues/Vedrathod21/chartscan-qa?style=for-the-badge&logo=github&color=FF4D9D&label=ISSUES" alt="Open issues" />
  <img src="https://img.shields.io/badge/license-Proprietary-00D1B2?style=for-the-badge" alt="Project license" />
</p>

<p>
  <img src="https://img.shields.io/badge/status-Active-00F5FF?style=flat-square" alt="Project status" />
  <img src="https://img.shields.io/badge/version-1.0.0-9D4EDD?style=flat-square" alt="Project version" />
  <img src="https://img.shields.io/badge/platform-Node.js%20%C2%B7%20Web%20%C2%B7%20Docker-FF4D9D?style=flat-square" alt="Supported platforms" />
</p>

<p>
  Validate residual scanned paper, classify clinical documents across 18 types, block patient ID conflicts, route failed scans through bounded retries and human remediation, and promote verified records with deterministic <code>CD-</code> barcodes and an append-only audit trail.
</p>

</div>

---

## 🧭 Navigation

- [🧑‍🔬 Introduction](#-introduction--who-i-am)
- [🎁 What You Build](#-what-you-build)
- [📌 Project Overview](#-what-is-this-project)
- [🎯 Problem Statement](#-problem-statement)
- [✨ Features](#-features)
- [🛠️ Tech Stack](#️-tech-stack)
- [📥 Installation](#-installation)
- [🚀 How to Use](#-how-to-use)
- [🏗️ Project Architecture](#️-project-architecture)
- [📊 Experiments & Benchmarks](#-engineering-experiments--benchmarks)
- [💡 Why Use This Project?](#-why-use-this-project)
- [🗺️ Roadmap](#️-roadmap)
- [❓ FAQ](#-frequently-asked-questions-faq)
- [🤝 Contributing](#-contributing)
- [🐛 Issues & Feedback](#-issues-and-feedback)
- [📄 License](#-license)
- [⭐ Support](#-support)
- [👤 Author](#-author--credits)

---

## 🧑‍🔬 Introduction — Who I Am

Hello! I'm **Rathod Ved Manishkumar**, an independent technology enthusiast passionate about innovation, programming, artificial intelligence, and building useful digital solutions.
I enjoy exploring emerging technologies, learning new concepts, experimenting with ideas, and developing projects that can solve real-world problems.

My mission is to explore the possibilities of technology and contribute to the open-source community by building meaningful, practical, and innovative projects.

### Areas of Interest

- Artificial Intelligence (AI), Generative AI, and Large Language Models (LLMs)
- Agentic AI, AI agents, and intelligent systems
- Software development, automation, and productivity
- Open-source technology and developer tools
- Research, innovation, and emerging technologies
- Human emotional systems

### What I Do

- Explore modern technologies and AI innovations.
- Build and experiment with software projects.
- Research AI-powered tools and applications.
- Explore automation and intelligent systems.
- Learn through practical implementation.
- Share knowledge and contribute to open-source projects.

### My Technology Perspective

I am particularly interested in understanding how AI, intelligent agents, automation, and modern software technologies can work together to create useful solutions.

### Open-Source Vision

I believe open-source technology makes innovation accessible to everyone. My vision is to build, improve, and share projects that developers, learners, and technology enthusiasts can explore and benefit from.

### Collaboration

I welcome opportunities to connect with developers, researchers, innovators, and open-source enthusiasts. I am always interested in learning, exchanging ideas, and exploring meaningful collaborations.

### Personal Philosophy

- Keep learning.
- Think creatively.
- Build practically.
- Experiment continuously.
- Share knowledge.
- Innovate responsibly.
- Quality over quantity.
- Faith over time.
- Trust beyond time.
- Beyond boundaries.
- Beyond time.

*Exploring Technology. Building Ideas. Creating Possibilities.*

---

## 🎁 What You Build

- **Core domain:** Healthcare document intelligence, closed-loop scan quality assurance, and clinical auto-indexing
- **Primary capability:** Evaluates scanned/ingested clinical documents with explicit metric provenance, classifies 18 document types, extracts MRN and ISO dates, flags patient ID conflicts, routes defects through retry/quarantine/human remediation, and promotes verified records with deterministic `CD-` barcodes
- **Target audience:** Hospital HIM (Health Information Management) teams, clinical informatics engineers, document intake developers, and healthcare workflow researchers
- **Main outcome:** Fewer misfiled or illegible chart images entering electronic retrieval indexes, with auditable history and interoperability previews (FHIR R4 & HL7 v2 `MDM^T02`)
- **Project type:** Full-stack web application + REST API + modular TypeScript processing engine (Node.js + Express + React + Vite)

---

## 🚀 What Is This Project?

**CHARTSCAN QA** is a full-stack clinical document quality assurance and auto-indexing platform created under **Cloud Dynasty**. It helps hospitals and developers manage residual paper workflows in hybrid documentation environments by enforcing explicit quality gates, hybrid classification, patient conflict blocking, human review queues, versioned indexing, full-text search, operational analytics, and append-only audit logging.

### At a Glance

| Item | Details |
| :--- | :--- |
| **Project** | CHARTSCAN QA |
| **Brand** | Cloud Dynasty — *Beyond Boundaries. Beyond Time.* |
| **Category** | Clinical Document Intelligence / Scan QA & Auto-Indexing |
| **Main purpose** | Closed-loop scan QA, quarantine remediation, and deterministic chart indexing |
| **Audience** | HIM teams, clinical informatics specialists, and healthcare software engineers |
| **Current version** | `1.0.0` |
| **Status** | Active |
| **License** | Proprietary — Cloud Dynasty (no `LICENSE` file in repository root) |
| **Documentation** | [`docs/ENTERPRISE_ROADMAP.md`](docs/ENTERPRISE_ROADMAP.md), [`docs/PRODUCTION_READINESS.md`](docs/PRODUCTION_READINESS.md) |

---

## 🎯 Problem Statement

Hospitals operating with hybrid documentation (EHR + residual paper generated on units) face real operational challenges:

1. **High manual labor:** Prepping, scanning, visually checking, labeling/barcoding, and indexing residual paper creates bottlenecks.
2. **Chart retrieval failures:** Misfiled, low-quality, skewed, or unindexed scans break downstream clinical retrieval when records are needed.
3. **Unreliable metrics & silent errors:** Pipelines that hide missing image metrics or fabricate confidence scores mask poor scan quality until a clinician opens the chart.
4. **Conflicting identifiers:** Multi-page packets and unit paperwork can contain missing or conflicting MRNs, leading to misattribution risk.

### Our Approach

CHARTSCAN QA enforces a closed-loop gate before any document enters the retrieval index:

- Marks missing image metrics explicitly unavailable instead of fabricating binary scan scores.
- Separates unit scan/prep defects from labeling, classification, or MRN gaps using structured root causes.
- Validates dates strictly (rejecting impossible calendar dates like `99/99/2025`), detects multi-page boundaries, and blocks conflicting MRNs.
- Routes retryable failures through bounded automatic retries and pushes persistent defects to a human **Quarantine & Remediation** queue.
- Writes deterministic `CD-` barcodes, immutable index version snapshots, and append-only JSONL audit events upon promotion.

---

## ✨ Features

| Feature | Description |
| :--- | :--- |
| ⚡ **Closed-Loop QA Pipeline** | Evaluates sharpness, contrast, brightness, skew, coverage, and OCR confidence with weighted checks and explicit metric provenance. |
| 🧠 **Hybrid Classification & Metadata** | Maps text to 18 clinical document types, detects multi-page packet boundaries, extracts MRN and normalized ISO dates, and blocks conflicting patient IDs. |
| 🔌 **OCR Provider Chain & Interoperability** | Supports pluggable OCR providers (`PlainTextOCRProvider`, optional `ExternalHTTPOCRProvider`), FHIR R4 `DocumentReference` mapping, HL7 v2.5.1 `MDM^T02` preview formatting, and HMAC-SHA256 outbound webhooks. |
| 🛡️ **Security, Auth & Exports** | Includes `crypto.scrypt` password hashing, HMAC-SHA256 signed HTTP-only cookies, 6-role RBAC (`CHARTSCAN_REQUIRE_AUTH=true`), sliding-window rate limiting, iframe-safe security headers, SSRF-guarded webhook URLs, CSV formula-injection escaping, and optional PHI-redacted CSV exports. |
| 🧩 **Search, Analytics & Advisory AI** | Provides full-text search with saved searches, operational analytics, SHA-256 checksummed workspace backups, immutable index version history, and optional server-side advisory AI analysis (`GEMINI_API_KEY` via `@google/genai`). |
| 🌌 **Cloud Dynasty UI Architecture** | Built with the Celestial Sovereignty palette (`#030509`, `#080F1D`, `#D9E0E8`, `#F4F3EF`, `#AAB7C8`, `#C8A96B`, `#315D91`, `#6550A0`), 5-font typographic system, Midnight Glass header, platinum underline navigation, metallic light-sweep actions, reduced-motion support, and a dedicated **Cloud Dynasty** showcase tab. |

> **Honest Scope Note:** Local versioned JSON/JSONL persistence is used in this workspace (Cloud SQL was explicitly declined). External Tesseract/OpenCV OCR sidecars, live S3/HL7 MLLP connections, third-party penetration testing, and formal HIPAA/DPDP compliance certifications require external infrastructure and organizational sign-off.

---

## 🛠️ Tech Stack

| Layer | Technology | Purpose |
| :--- | :--- | :--- |
| **Language** | TypeScript `5.7.3` | End-to-end typed domain engine, API server, and UI |
| **Runtime** | Node.js `v22` (`tsx 4.19.3`) | Server execution, TypeScript runtime, and test runner |
| **Backend** | Express `4.21.2` | REST API, security headers, rate limiting, and Vite dev middleware |
| **Frontend** | React `18.3.1`, Vite `6.2.0`, Tailwind CSS `4.0.9`, `lucide-react` | SPA workspace, analytics panels, remediation drawer, and Cloud Dynasty UI |
| **AI SDK (Optional)** | `@google/genai 2.4.0` | Server-side advisory clinical document analysis when `GEMINI_API_KEY` is configured |
| **Persistence** | Local versioned JSON / JSONL (`demo_workspace/`) | Records, batch reports, audit trail, index version snapshots, and SHA-256 backups |
| **Infrastructure** | Docker & Docker Compose | Containerized single-service deployment (`Dockerfile`, `docker-compose.yml`) |
| **Testing** | Node.js Test Runner (`node:test` via `tsx --test`) | 33 automated unit, integration, security, edge-case, and micro-benchmark tests |

### ❤️‍🔥 Technical Expertise — Verified Technologies

<p align="left">
  <img src="https://skillicons.dev/icons?i=ts,nodejs,express,react,vite,tailwind,docker&theme=dark" alt="Technologies used in this project: TypeScript, Node.js, Express, React, Vite, Tailwind CSS, Docker" />
</p>

<sub>Verification note: The icons above summarize technologies confirmed in <code>package.json</code>, <code>Dockerfile</code>, and source files. Confirm dependencies directly when auditing deployments.</sub>

---

## 📥 Installation

### Prerequisites

- **Node.js** `22+` (verified in this workspace with `v22.24.0`)
- **npm** `10+` (verified with `10.9.9`)
- **Docker** (optional, for containerized deployment)
- **External services:** None required for local operation. `GEMINI_API_KEY`, `OCR_WORKER_URL`, `S3_ENDPOINT`, `S3_BUCKET`, and `HL7_MLLP_HOST` are all optional.

### Clone the Repository

```bash
git clone https://github.com/Vedrathod21/chartscan-qa.git
cd chartscan-qa
```

### Install Dependencies

```bash
npm install
```

### Configure Environment

```bash
cp .env.example .env
```

Actual environment variables defined in `.env.example`:

```env
PORT=3000
NODE_ENV=development
CHARTSCAN_REQUIRE_AUTH=false
CHARTSCAN_SESSION_SECRET=
OCR_WORKER_URL=
CHARTSCAN_WORKSPACE_DIR=demo_workspace
CHARTSCAN_MAX_UPLOAD_MB=25
GEMINI_API_KEY=
S3_ENDPOINT=
S3_BUCKET=
HL7_MLLP_HOST=
```

Never commit secrets, access tokens, passwords, private keys, or patient data.

---

## 🚀 How to Use

### Quick Start

```bash
# Run the automated test suite
npm test

# Type-check TypeScript
npm run lint

# Start the Express + Vite app on port 3000 (0.0.0.0)
npm run dev
```

Build for production:

```bash
npm run build
```

Run with Docker Compose:

```bash
CHARTSCAN_SESSION_SECRET="$(openssl rand -hex 32)" docker compose up --build -d
```

### Example

```bash
# Check server health
curl -sS http://localhost:3000/api/health

# Process a single clinical document payload
curl -X POST "http://localhost:3000/api/process" \
  -H "Content-Type: application/json" \
  -d '{
    "source_file": "progress_note_001.txt",
    "text": "Progress Note\nPatient ID: MRN-100245\nDate: 2026-04-10\nPatient resting comfortably. Follow up tomorrow.",
    "metrics": { "sharpness": 78, "contrast": 72, "brightness": 145, "skew_angle": 0.4, "text_coverage": 0.42, "ocr_confidence": 91 }
  }'
```

### API Usage

| Group | Method | Endpoint | Description |
| :--- | :--- | :--- | :--- |
| **Health & Ops** | `GET` | `/api/health`, `/api/readiness`, `/api/storage/status`, `/api/index-versions` | Liveness, runtime metrics, storage backend status, and immutable index version history |
| **Pipeline** | `GET` / `POST` | `/api/workspace`, `/api/demo`, `/api/process`, `/api/batch`, `/api/ingest/file`, `/api/remediate`, `/api/review` | Snapshot retrieval, demo batch, single/batch processing, binary magic-byte intake, remediation, and human review decisions |
| **Thresholds** | `GET` / `POST` | `/api/config`, `/api/config/reset` | Inspect, update, or reset QA gate thresholds |
| **Jobs** | `GET` / `POST` | `/api/jobs`, `/api/jobs/batch`, `/api/jobs/:jobId`, `/api/jobs/:jobId/cancel` | Async batch processing queue status and cancellation |
| **Search & Analytics** | `GET` / `POST` / `DELETE` | `/api/search`, `/api/saved-searches`, `/api/saved-searches/:id`, `/api/analytics` | Full-text search, saved queries, and operational analytics |
| **Auth & RBAC** | `GET` / `POST` | `/api/auth/me`, `/api/auth/setup`, `/api/auth/login`, `/api/auth/logout`, `/api/rbac/roles`, `/api/users` | First-run admin bootstrap, scrypt login, HMAC session cookies, 6-role RBAC matrix, and user management |
| **AI (Optional)** | `GET` / `POST` | `/api/ai/status`, `/api/ai/analyze` | Server-side advisory clinical document assist (requires `GEMINI_API_KEY`) |
| **Integrations** | `GET` / `POST` / `DELETE` | `/api/integrations`, `/api/ocr/providers`, `/api/fhir/document-reference/:recordId`, `/api/hl7/mdm/:recordId`, `/api/webhooks`, `/api/webhooks/:id`, `/api/webhooks/test` | OCR provider chain, FHIR R4 JSON, HL7 v2.5.1 `MDM^T02` preview, and HMAC-signed outbound webhooks |
| **Exports & Backups** | `GET` / `POST` | `/api/export/indexed.csv`, `/api/export/quarantine.csv`, `/api/export/batch/:batchId.csv`, `/api/export/audit.csv`, `/api/export/audit.json`, `/api/backups`, `/api/backups/:file/verify` | CSV/JSON exports (supports `?redact=true`) and SHA-256 checksummed workspace backup verification |
| **Reports** | `GET` | `/api/reports/:batchId`, `/api/audit`, `/api/demo-items` | Historical batch reports, audit events, and demo payloads |

---

## 🏗️ Project Architecture

CHARTSCAN QA uses a **layered, modular client-server architecture**: a React + Vite frontend backed by an Express API and a self-contained TypeScript clinical processing engine in `src/chartscan/`.

### Architecture Layers

| Layer | Responsibility | Actual Modules |
| :--- | :--- | :--- |
| **Input Layer** | Receives uploads and requests, enforces magic bytes, extension allowlists, size limits, rate limits, and auth/RBAC. | `server.ts`, `src/chartscan/ingestion.ts`, `src/chartscan/security.ts`, `src/chartscan/auth.ts`, `src/components/IngestPanel.tsx` |
| **Processing Layer** | Normalizes content via OCR provider chain, validates binary upload integrity, detects duplicates, and manages async job queues. | `src/chartscan/ocrProvider.ts`, `src/chartscan/stateMachine.ts`, `src/chartscan/config.ts` |
| **Logic Layer** | Applies weighted QA gates, 18-type classification, MRN/date extraction, conflict detection, deterministic `CD-` barcoding, search, analytics, and optional advisory AI. | `src/chartscan/pipeline.ts`, `src/chartscan/qaEngine.ts`, `src/chartscan/classifier.ts`, `src/chartscan/indexer.ts`, `src/chartscan/search.ts`, `src/chartscan/analytics.ts`, `src/chartscan/aiIntelligence.ts` |
| **Output Layer** | Stores versioned JSON/JSONL records, append-only audit logs, SHA-256 backups, exports redacted CSV/JSON, FHIR R4 / HL7 v2 previews, webhooks, and renders the UI. | `src/chartscan/repository.ts`, `src/chartscan/audit.ts`, `src/chartscan/backup.ts`, `src/chartscan/exporter.ts`, `src/chartscan/interop.ts`, `src/chartscan/integrations.ts`, `src/App.tsx`, `src/components/*` |

### System Workflow

```mermaid
flowchart TD
    A["⌨️ Input Layer\n(Magic-Byte + SHA-256 + Rate Limits)"] --> B["⚙️ Processing Layer\n(OCR Chain + Weighted Scan QA)"]
    B --> C["🧠 Logic Layer\n(18-Type Classify + MRN Conflict + Date Check)"]
    C --> D["📤 Output Layer\n(CD- Barcode + Versioned Index + Audit Trail)"]
    D -. "Retry / Quarantine / Human Remediation" .-> A

    style A fill:#101B35,stroke:#00F5FF,color:#FFFFFF
    style B fill:#17142E,stroke:#9D4EDD,color:#FFFFFF
    style C fill:#24132C,stroke:#FF4D9D,color:#FFFFFF
    style D fill:#102B2A,stroke:#00D1B2,color:#FFFFFF
```

### Repository Structure

```text
chartscan-qa/
├── demo/
│   └── sample_documents.json
├── demo_workspace/              # Runtime JSON/JSONL records, reports, audit logs, versions, backups
├── docs/
│   ├── CD_UAMMPIEO_REPORT.md
│   ├── DEMO_RUN.txt
│   ├── ENTERPRISE_ROADMAP.md
│   ├── INFINITY_DYNASTY_EXECUTION_REPORT.md
│   ├── PRODUCTION_READINESS.md
│   └── TEST_RESULTS.txt
├── public/
│   └── assets/
├── src/
│   ├── chartscan/               # 21 modular TypeScript engine & security modules
│   │   ├── aiIntelligence.ts
│   │   ├── analytics.ts
│   │   ├── audit.ts
│   │   ├── auth.ts
│   │   ├── backup.ts
│   │   ├── classifier.ts
│   │   ├── config.ts
│   │   ├── demoItems.ts
│   │   ├── exporter.ts
│   │   ├── indexer.ts
│   │   ├── ingestion.ts
│   │   ├── integrations.ts
│   │   ├── interop.ts
│   │   ├── models.ts
│   │   ├── ocrProvider.ts
│   │   ├── pipeline.ts
│   │   ├── qaEngine.ts
│   │   ├── repository.ts
│   │   ├── search.ts
│   │   ├── security.ts
│   │   └── stateMachine.ts
│   ├── components/              # 8 React UI components including Cloud Dynasty showcase
│   │   ├── AnalyticsPanel.tsx
│   │   ├── DynastyBrandView.tsx
│   │   ├── DynastyEmblem.tsx
│   │   ├── EnterpriseOpsPanel.tsx
│   │   ├── IngestPanel.tsx
│   │   ├── ReportDetailDrawer.tsx
│   │   ├── SearchPanel.tsx
│   │   └── ThresholdsPanel.tsx
│   ├── utils/
│   │   └── qaAnalytics.ts
│   ├── App.tsx
│   ├── index.css
│   ├── main.tsx
│   └── types.ts
├── tests/
│   └── chartscan.test.ts
├── .dockerignore
├── .env.example
├── Dockerfile
├── docker-compose.yml
├── index.html
├── metadata.json
├── package.json
├── README.md
├── server.ts
├── tsconfig.json
└── vite.config.ts
```

---

## 📊 Engineering Experiments & Benchmarks

| Experiment | Environment | Metric | Result |
| :--- | :--- | :--- | :--- |
| **Automated verification suite** (`npm test`) | Node.js `v22.24.0`, npm `10.9.9`, Linux container | Pass count / total runtime | `33 / 33 passed` (`2156.57 ms`) |
| **Synthetic 50-document throughput micro-benchmark** (test #33) | Node.js `v22.24.0`, local JSON/JSONL workspace | Total elapsed time for 50 synthetic docs | `225.55 ms` |
| **TypeScript static check** (`npm run lint`) | TypeScript `5.7.3` (`tsc --noEmit`) | Compiler errors | `0 errors` |
| **External OCR/CV sidecar latency** | Tesseract / PaddleOCR / OpenCV worker | Real image OCR throughput | *Planned / not yet benchmarked* |

**Reproducibility:** Run `npm test && npm run lint && npm run build` from the repository root. Micro-benchmark results reflect single-process synthetic text documents in local storage, not real scanned TIFF/PDF OCR or hospital-scale concurrent traffic.

---

## 💡 Why Use This Project?

- **Practical purpose:** Addresses the exact hybrid documentation bottleneck — scan QA gating, root-cause separation, MRN conflict blocking, and reliable chart indexing.
- **Developer experience:** Clean TypeScript modules, zero external database requirement to run locally, single-command dev server (`npm run dev`), and 33 fast automated tests.
- **Extensibility:** Pluggable OCR provider registry, configurable QA thresholds, HMAC-signed webhook registry, FHIR R4 / HL7 v2 formatters, and optional Gemini advisory assist.
- **Transparency:** Explicit metric provenance, append-only audit logs, immutable index versions, and documented gaps in [`docs/PRODUCTION_READINESS.md`](docs/PRODUCTION_READINESS.md).
- **Use-case fit:** Ideal for clinical informatics prototypes, HIM workflow pilots, and engineering teams designing closed-loop document intake gates.

---

## 🗺️ Roadmap

- [x] Core closed-loop Scan QA engine, 18-type classifier, MRN conflict check, and deterministic `CD-` barcoding
- [x] Human review/quarantine remediation drawer, full-text search, saved searches, and operational analytics
- [x] Binary upload validation (magic bytes + SHA-256), OCR provider chain, async job queue, and redacted CSV exports
- [x] `crypto.scrypt` authentication, HMAC sessions, 6-role RBAC, immutable index version history, and SHA-256 backups
- [x] Optional server-side advisory AI analysis (`@google/genai`), FHIR R4 JSON, HL7 v2.5.1 `MDM^T02` preview, and HMAC webhooks
- [x] Security hardening (rate limiting, CSV formula escaping, date validation, Docker setup) and Cloud Dynasty UI architecture
- [ ] Add external OCR / Computer Vision worker sidecar (Tesseract / PaddleOCR / OpenCV) integration tests
- [ ] Add live S3-compatible object storage and HL7 v2 MLLP transport connectors (when infrastructure is supplied)
- [ ] Add repository governance files (`LICENSE`, `CONTRIBUTING.md`, `SECURITY.md`, `.github/ISSUE_TEMPLATE/`)
- [ ] Conduct external penetration testing and formal HIPAA/DPDP compliance assessment before clinical production use

*Roadmap items are intentions, not delivery commitments.*

---

## ❓ Frequently Asked Questions (FAQ)

### What is CHARTSCAN QA?

CHARTSCAN QA is a closed-loop scan quality assurance and auto-indexing web application for hybrid clinical documentation. It checks document quality, classifies clinical types, prevents MRN conflicts, routes defects for human remediation, and indexes passing records with deterministic barcodes.

### Is this project free?

This repository is marked **Proprietary — Cloud Dynasty** and does not currently include an open-source `LICENSE` file in the root directory. Contact the author before redistributing or using it commercially.

### How can I install it?

Follow the [Installation](#-installation) section: install Node.js 22+, run `npm install`, optionally copy `.env.example` to `.env`, and start with `npm run dev`.

### Can developers contribute?

Discussion, bug reports, and improvement proposals are welcome via GitHub issues or contacting the author. A formal `CONTRIBUTING.md` guide has not yet been added.

### Is it suitable for beginners?

Yes, if you are familiar with basic Node.js, TypeScript, and REST APIs. The local workspace runs with zero external databases or API keys, and `npm test` exercises the entire engine in ~2 seconds.

### Does it support APIs or integrations?

Yes. The server exposes REST endpoints for processing, search, analytics, auth/RBAC, CSV/JSON exports, FHIR R4 `DocumentReference` JSON, HL7 v2.5.1 `MDM^T02` message previews, HMAC-signed outbound webhooks, and optional `GEMINI_API_KEY`-backed advisory AI analysis. Live S3 storage, MLLP transport, and external OCR sidecars are configuration hooks that require external services.

---

## 🤝 Contributing

Contributions, suggestions, documentation improvements, and bug reports are welcome:

1. Check existing issues and discussions on GitHub.
2. Fork the repository.
3. Create a focused feature or fix branch.
4. Make changes and add or update tests in `tests/chartscan.test.ts`.
5. Run `npm test`, `npm run lint`, and `npm run build`.
6. Open a pull request with a clear explanation.

---

## 🐛 Issues and Feedback

Found a bug or have a feature request?

- Search existing [issues](https://github.com/Vedrathod21/chartscan-qa/issues) before opening a new one.
- Include steps to reproduce, expected behavior, actual behavior, Node.js/OS versions, and sanitized logs.
- **Never** publish credentials, secrets, or real patient data (PHI) in public issues.

---

## 📄 License

**Proprietary — Cloud Dynasty. All rights reserved.**

No separate `LICENSE` file currently exists in the repository root. Do not assume this project is open source or grant reuse permissions without explicit authorization from the author.

---

## ⭐ Support

If this project is useful:

- ⭐ Star the repository
- 🍴 Fork it and experiment
- 🐛 Report reproducible issues
- 💡 Suggest improvements
- 📣 Share it with developers who may benefit

<div align="center">

<p><strong>BUILD · EXPERIMENT · ITERATE · SHARE</strong></p>
<p><sub>CHARTSCAN QA — Cloud Dynasty · Beyond Boundaries. Beyond Time. · Built on Vision. United by Purpose. Defined by Infinity.</sub></p>
<p><a href="#-chartscan-qa">⬆ Back to top</a></p>

</div>

---

## 👤 Author & Credits

**Rathod Ved Manishkumar**
Independent technology enthusiast exploring AI, software development, automation, and open-source innovation.

- **GitHub:** [https://github.com/Vedrathod21](https://github.com/Vedrathod21)
- **LinkedIn:** [https://www.linkedin.com/in/ved-rathod-583b6b37a/](https://www.linkedin.com/in/ved-rathod-583b6b37a/)
- **Email:** [vedrathod2003@gmail.com](mailto:vedrathod2003@gmail.com)
- **Blog:** [https://vedrathod2003.blogspot.com](https://vedrathod2003.blogspot.com)
- **Instagram:** [https://www.instagram.com/vx_dyncarch_21/](https://www.instagram.com/vx_dyncarch_21/)

### Acknowledgements

Built with TypeScript, Node.js, Express, React, Vite, Tailwind CSS, `lucide-react`, `@google/genai`, and Docker.

<!-- ========================= SEO & PUBLISHING CHECKLIST =========================
Primary keyword: clinical document scan QA
Secondary keywords: hybrid clinical documentation, medical record auto-indexing, chart retrieval QA
Technology keywords: TypeScript, Node.js, Express, React, Vite, Tailwind CSS, Docker
Use-case keywords: hospital HIM workflow, quarantine remediation, FHIR R4 DocumentReference, HL7 v2 MDM^T02
SEO note: GitHub repository descriptions, topics, README content, and social preview can improve clarity and discoverability. They do not guarantee search ranking. Do not add hidden keyword stuffing or misleading metadata.
End of README -->
