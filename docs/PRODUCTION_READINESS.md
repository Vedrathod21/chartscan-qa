# CHARTSCAN QA — Production Readiness, Security & Operations Guide (Phases 8–9)

**Brand:** Cloud Dynasty (*Beyond Boundaries. Beyond Time.*)  
**Version:** 1.0 (Covers Phases 1–9 implementation status)

---

## 1. Deployment Packaging

- **Dockerfile:** Multi-stage Node 22 Alpine build, runs as non-root `node` user, exposes port `3000`, includes `HEALTHCHECK` against `/api/health`.
- **docker-compose.yml:** Runs `chartscan-qa` with persistent volume `/app/demo_workspace`, enforces required `CHARTSCAN_SESSION_SECRET`, and includes commented templates for optional `ocr-worker` and `postgres` services.
- **.env.example:** Documents all environment variables without real secrets.

```bash
# Local production run
npm ci
npm run build
CHARTSCAN_REQUIRE_AUTH=true CHARTSCAN_SESSION_SECRET="$(openssl rand -hex 32)" npm start

# Container run
CHARTSCAN_SESSION_SECRET="$(openssl rand -hex 32)" docker compose up --build -d
```

---

## 2. Security Controls Implemented in Code

| Control | Implementation |
| --- | --- |
| Password hashing | Node `crypto.scrypt` with random 16-byte per-user salt & `timingSafeEqual` (`src/chartscan/auth.ts`) |
| Session tokens | HMAC-SHA256 signed HTTP-only cookies (`SameSite=Lax`, `Secure` in production) |
| RBAC matrix | 6 least-privilege roles (`ADMIN`, `HIM_SUPERVISOR`, `QA_REVIEWER`, `SCAN_OPERATOR`, `AUDITOR`, `VIEWER`) |
| Security headers | `X-Content-Type-Options: nosniff`, `Referrer-Policy`, `Permissions-Policy`, `X-DNS-Prefetch-Control: off`, `x-powered-by` disabled |
| Rate limiting | Sliding-window limiter: 240/min (`/api/*`), 20/15min (`/api/auth/login`), 30/min (`/api/ai/analyze`) |
| Upload safety | Extension allowlist, size limit, magic-byte checks (PDF/PNG/JPEG/TIFF), corrupt JSON/NUL text rejection, SHA-256 integrity hash |
| Path confinement | `path.basename` sanitization + workspace prefix check on reports, backups, versions, and quarantine files |
| CSV injection protection | `csvEscape` prefixes leading `=`, `+`, `@`, tab, CR, and non-numeric `-` strings with `'` |
| Outbound webhook safety | Blocks localhost/private/link-local targets (`127.0.0.1`, `10.x`, `169.254.x`, etc.), HMAC-SHA256 request signing |
| PHI minimization | `?redact=true` CSV masking; forced redaction when RBAC role lacks `documents:export_phi` |
| Audit trail | Append-only JSONL under `demo_workspace/audit/audit_log.jsonl` |

---

## 3. Observability & Backups

- **Liveness:** `GET /api/health`
- **Readiness & runtime stats:** `GET /api/readiness` (live uptime, Node version, workspace writability probe, RSS/heap MB, total/API/5xx request counts — no fabricated metrics).
- **Checksummed backups:**
  - `POST /api/backups` creates a SHA-256 checksummed snapshot under `demo_workspace/backups/`.
  - `GET /api/backups` lists manifests.
  - `GET /api/backups/:file/verify` recomputes SHA-256 to detect tampering or corruption.

---

## 4. Troubleshooting Guide

1. **`401 Unauthorized` on API calls:** `CHARTSCAN_REQUIRE_AUTH=true` is enabled. Bootstrap an initial `ADMIN` via `POST /api/auth/setup` (when zero users exist) or sign in via `POST /api/auth/login`.
2. **`503` on `/api/ai/analyze`:** `GEMINI_API_KEY` is not set in the server environment secrets. Add it via your platform secrets manager; never hardcode it or pass it to the browser.
3. **Binary PDF/TIFF/PNG metrics show `unavailable`:** No external OCR/CV worker is configured. Set `OCR_WORKER_URL` to a real Tesseract/PaddleOCR/OpenCV sidecar service.
4. **Backup verification fails:** Restore from the latest verified off-host backup; do not overwrite audit logs.

---

## 5. Honest Compliance & Production Gap Statement

This repository implements **application-level technical controls** only. It does **not** certify HIPAA, DPDP, SOC 2, or ISO 27001 compliance. Before processing real patient health information (PHI), organizations must complete:

- TLS 1.2+/1.3 termination, reverse proxy hardening, and centralized SIEM log forwarding.
- Encrypted durable database (e.g. managed PostgreSQL) & encrypted object storage with KMS key rotation.
- Business Associate Agreements (BAAs) / Data Processing Agreements (DPAs) with hosting, AI, and OCR vendors.
- Independent third-party penetration testing, load testing under real hospital peak volume, and disaster recovery restore drills.
- Formal HIM, Clinical Safety Officer, and Legal/Compliance sign-off on retention and breach notification procedures.
