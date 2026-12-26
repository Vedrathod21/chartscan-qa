// src/server/createApp.ts
import fs10 from "node:fs";
import os from "node:os";
import path10 from "node:path";
import express from "express";

// src/chartscan/aiIntelligence.ts
import { GoogleGenAI } from "@google/genai";
var AI_PROMPT_VERSION = "chartscan-clinical-assist-v1.0";
var AI_MODEL_ID = "gemini-helium";
var RESPONSE_SCHEMA = {
  type: "object",
  properties: {
    suggested_document_type: {
      type: "string",
      description: "Clinical document type label (e.g. PROGRESS_NOTE, DISCHARGE_SUMMARY, LAB_RESULT, UNKNOWN)."
    },
    confidence_label: {
      type: "string",
      enum: ["high", "medium", "low"]
    },
    summary: {
      type: "string",
      description: "Concise factual summary strictly grounded in the provided text. Never invent clinical facts."
    },
    missing_information: {
      type: "array",
      items: { type: "string" },
      description: "Recommended indexing or clinical header fields missing from the text."
    },
    ocr_correction_suggestions: {
      type: "array",
      items: { type: "string" },
      description: "Likely OCR artifacts or typo corrections clearly marked as suggestions."
    },
    extracted_entities: {
      type: "object",
      properties: {
        mrn: { type: ["string", "null"] },
        service_date: { type: ["string", "null"] },
        provider: { type: ["string", "null"] },
        department: { type: ["string", "null"] },
        facility: { type: ["string", "null"] }
      },
      required: ["mrn", "service_date", "provider", "department", "facility"]
    },
    safety_note: {
      type: "string",
      description: "Reminder that human HIM verification is required before updating the official chart."
    }
  },
  required: [
    "suggested_document_type",
    "confidence_label",
    "summary",
    "missing_information",
    "ocr_correction_suggestions",
    "extracted_entities",
    "safety_note"
  ]
};
var usageStats = {
  total_calls: 0,
  successful_calls: 0,
  failed_calls: 0,
  last_call_at: null
};
function isAIConfigured() {
  return Boolean(process.env.GEMINI_API_KEY && process.env.GEMINI_API_KEY.trim().length > 0);
}
function getAIUsageStats() {
  return {
    ...usageStats,
    model: AI_MODEL_ID,
    prompt_version: AI_PROMPT_VERSION,
    configured: isAIConfigured()
  };
}
function getClient() {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) {
    throw new Error("AI assistance requires GEMINI_API_KEY configured in server environment secrets.");
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: { headers: { "User-Agent": "aistudio-build" } }
  });
}
function validateAIAnalysisPayload(raw) {
  if (!raw || typeof raw !== "object") {
    throw new Error("Model returned non-object JSON payload.");
  }
  const obj = raw;
  const entitiesRaw = obj.extracted_entities && typeof obj.extracted_entities === "object" ? obj.extracted_entities : {};
  const conf = obj.confidence_label === "high" || obj.confidence_label === "medium" || obj.confidence_label === "low" ? obj.confidence_label : "low";
  const asNullableStr = (v) => typeof v === "string" && v.trim() ? v.trim() : null;
  const asStringArr = (v) => Array.isArray(v) ? v.filter((x) => typeof x === "string" && x.trim().length > 0) : [];
  return {
    model: AI_MODEL_ID,
    prompt_version: AI_PROMPT_VERSION,
    generated_at: (/* @__PURE__ */ new Date()).toISOString(),
    advisory_only: true,
    suggested_document_type: typeof obj.suggested_document_type === "string" ? obj.suggested_document_type.trim() : "UNKNOWN",
    confidence_label: conf,
    summary: typeof obj.summary === "string" ? obj.summary.trim() : "",
    missing_information: asStringArr(obj.missing_information),
    ocr_correction_suggestions: asStringArr(obj.ocr_correction_suggestions),
    extracted_entities: {
      mrn: asNullableStr(entitiesRaw.mrn),
      service_date: asNullableStr(entitiesRaw.service_date),
      provider: asNullableStr(entitiesRaw.provider),
      department: asNullableStr(entitiesRaw.department),
      facility: asNullableStr(entitiesRaw.facility)
    },
    safety_note: typeof obj.safety_note === "string" && obj.safety_note.trim() ? obj.safety_note.trim() : "AI-assisted output only. Verify against the original scanned image before indexing."
  };
}
async function analyzeDocumentWithAI(opts) {
  const ai = getClient();
  const trimmed = opts.text.trim();
  if (!trimmed) {
    throw new Error("Cannot run AI analysis on empty text.");
  }
  usageStats.total_calls += 1;
  usageStats.last_call_at = (/* @__PURE__ */ new Date()).toISOString();
  try {
    const interaction = await ai.interactions.create({
      model: AI_MODEL_ID,
      store: false,
      system_instruction: "You are a clinical document indexing assistant for Health Information Management (HIM) review. Analyze ONLY the provided OCR text. Never invent diagnoses, medications, dates, MRNs, or clinical facts. If a field is absent or ambiguous, return null and list it in missing_information. Do not make clinical treatment decisions.",
      input: `Source file: ${opts.sourceFile}

OCR TEXT:
${trimmed.slice(0, 16e3)}`,
      generation_config: { thinking_level: "low" },
      response_format: {
        type: "text",
        mime_type: "application/json",
        schema: RESPONSE_SCHEMA
      }
    });
    const jsonText = interaction.output_text?.trim();
    if (!jsonText) {
      throw new Error("AI model returned an empty response.");
    }
    const parsed = JSON.parse(jsonText);
    const validated = validateAIAnalysisPayload(parsed);
    usageStats.successful_calls += 1;
    return validated;
  } catch (err) {
    usageStats.failed_calls += 1;
    throw err;
  }
}

// src/chartscan/analytics.ts
function computeWorkspaceAnalytics(params) {
  const { indexedRecords, indexedReports, quarantinedReports, batchSummaries } = params;
  const allReports = [...indexedReports, ...quarantinedReports];
  const totalDocs = allReports.length;
  const totalPages = indexedRecords.reduce((sum, r) => sum + (r.page_count || 1), 0) + quarantinedReports.reduce((sum, r) => sum + (r.page_classifications?.length || 1), 0);
  const manualReviewCount = quarantinedReports.filter(
    (r) => r.action === "MANUAL_REVIEW"
  ).length;
  const rejectedCount = quarantinedReports.filter((r) => r.action === "REJECTED").length;
  const duplicateCount = allReports.filter((r) => Boolean(r.duplicate_of)).length;
  const conflictCount = allReports.filter(
    (r) => r.findings.some((f) => f.code === "INDEX_PATIENT_CONFLICT")
  ).length;
  const avg = (nums) => nums.length > 0 ? Math.round(nums.reduce((a, b) => a + b, 0) / nums.length * 100) / 100 : null;
  const ocrVals = allReports.map((r) => r.metrics?.ocr_confidence).filter((v) => typeof v === "number" && Number.isFinite(v));
  const sharpnessVals = allReports.map((r) => r.metrics?.sharpness).filter((v) => typeof v === "number" && Number.isFinite(v));
  const scoreVals = allReports.map((r) => r.quality_score).filter((v) => typeof v === "number" && Number.isFinite(v));
  const retriedDocs = allReports.filter((r) => (r.retry_count ?? 0) > 0).length;
  const typeMap = /* @__PURE__ */ new Map();
  for (const r of allReports) {
    typeMap.set(r.classification, (typeMap.get(r.classification) ?? 0) + 1);
  }
  const documentTypes = Array.from(typeMap.entries()).sort((a, b) => b[1] - a[1]).map(([type, count]) => ({
    type,
    count,
    share: totalDocs > 0 ? count / totalDocs : 0
  }));
  const codeMap = /* @__PURE__ */ new Map();
  let totalFailures = 0;
  for (const r of quarantinedReports) {
    for (const f of r.findings) {
      if (f.severity === "ERROR" || f.severity === "CRITICAL") {
        codeMap.set(f.code, (codeMap.get(f.code) ?? 0) + 1);
        totalFailures += 1;
      }
    }
  }
  const failureCodes = Array.from(codeMap.entries()).sort((a, b) => b[1] - a[1]).map(([code, count]) => ({
    code,
    count,
    share: totalFailures > 0 ? count / totalFailures : 0
  }));
  const dayMap = /* @__PURE__ */ new Map();
  for (const r of indexedReports) {
    const day = (r.created_at || "").slice(0, 10) || "unknown";
    const curr = dayMap.get(day) ?? { indexed: 0, quarantined: 0 };
    curr.indexed += 1;
    dayMap.set(day, curr);
  }
  for (const r of quarantinedReports) {
    const day = (r.created_at || "").slice(0, 10) || "unknown";
    const curr = dayMap.get(day) ?? { indexed: 0, quarantined: 0 };
    curr.quarantined += 1;
    dayMap.set(day, curr);
  }
  const dailyVolume = Array.from(dayMap.entries()).sort((a, b) => a[0].localeCompare(b[0])).map(([date, counts]) => ({ date, ...counts }));
  const deptMap = /* @__PURE__ */ new Map();
  const facMap = /* @__PURE__ */ new Map();
  for (const r of allReports) {
    const d = r.clinical_metadata?.department?.value;
    if (d) deptMap.set(d, (deptMap.get(d) ?? 0) + 1);
    const f = r.clinical_metadata?.facility?.value;
    if (f) facMap.set(f, (facMap.get(f) ?? 0) + 1);
  }
  return {
    total_documents: totalDocs,
    total_pages: totalPages,
    indexed_count: indexedRecords.length,
    quarantined_count: quarantinedReports.length,
    manual_review_count: manualReviewCount,
    rejected_count: rejectedCount,
    duplicate_count: duplicateCount,
    conflict_count: conflictCount,
    total_batches: batchSummaries.length,
    retrieval_ready_rate: totalDocs > 0 ? Math.round(indexedRecords.length / totalDocs * 1e3) / 10 : null,
    mean_ocr_confidence: avg(ocrVals),
    mean_sharpness: avg(sharpnessVals),
    sharpness_sample_count: sharpnessVals.length,
    mean_quality_score: avg(scoreVals),
    retry_rate: totalDocs > 0 ? Math.round(retriedDocs / totalDocs * 1e3) / 10 : null,
    document_types: documentTypes,
    failure_codes: failureCodes,
    daily_volume: dailyVolume,
    departments: Array.from(deptMap.entries()).sort((a, b) => b[1] - a[1]).map(([name, count]) => ({ name, count })),
    facilities: Array.from(facMap.entries()).sort((a, b) => b[1] - a[1]).map(([name, count]) => ({ name, count }))
  };
}

// src/chartscan/audit.ts
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
var AuditLogger = class {
  logPath;
  constructor(baseDir, auditDir = "audit") {
    const dir = path.join(baseDir, auditDir);
    fs.mkdirSync(dir, { recursive: true });
    this.logPath = path.join(dir, "audit_log.jsonl");
  }
  append(event) {
    const entry = {
      event_id: randomUUID(),
      timestamp: (/* @__PURE__ */ new Date()).toISOString(),
      event_type: event.event_type,
      actor: event.actor || "system",
      source_file: event.source_file ?? null,
      batch_id: event.batch_id ?? null,
      report_id: event.report_id ?? null,
      summary: event.summary,
      details: event.details
    };
    fs.appendFileSync(this.logPath, `${JSON.stringify(entry)}
`, "utf-8");
    return entry;
  }
  readRecent(limit = 100) {
    if (!fs.existsSync(this.logPath)) return [];
    const lines = fs.readFileSync(this.logPath, "utf-8").split("\n").map((l) => l.trim()).filter(Boolean);
    const events = [];
    for (const line of lines.slice(-Math.max(1, limit))) {
      try {
        events.push(JSON.parse(line));
      } catch {
      }
    }
    return events.reverse();
  }
};
function maskIdentifier(value) {
  if (!value) return null;
  if (value.length <= 4) return "****";
  return `${"*".repeat(Math.max(4, value.length - 4))}${value.slice(-4)}`;
}
function redactPhiRecord(record) {
  const cloned = {
    ...record,
    patient_id: maskIdentifier(record.patient_id),
    clinical_metadata: record.clinical_metadata ? {
      ...record.clinical_metadata,
      patient_id: record.clinical_metadata.patient_id ? {
        ...record.clinical_metadata.patient_id,
        value: maskIdentifier(record.clinical_metadata.patient_id.value) ?? "****"
      } : null,
      patient_name: record.clinical_metadata.patient_name ? { ...record.clinical_metadata.patient_name, value: "[REDACTED]" } : null,
      dob: record.clinical_metadata.dob ? { ...record.clinical_metadata.dob, value: "[REDACTED]" } : null,
      conflicting_patient_ids: record.clinical_metadata.conflicting_patient_ids.map(
        (id) => maskIdentifier(id) ?? "****"
      )
    } : void 0
  };
  return cloned;
}
function csvEscape(value) {
  const raw = value === null || value === void 0 ? "" : String(value);
  const isFormulaRisk = typeof value === "string" && (/^[=+\t\r@]/.test(raw) || /^-/.test(raw) && !/^-\d+(\.\d+)?$/.test(raw));
  const s = isFormulaRisk ? `'${raw}` : raw;
  if (/[",\n\r]/.test(s)) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

// src/chartscan/auth.ts
import crypto from "node:crypto";
import fs2 from "node:fs";
import path2 from "node:path";
var ROLE_PERMISSIONS = {
  ADMIN: [
    "documents:read",
    "documents:ingest",
    "documents:review",
    "documents:export",
    "documents:export_phi",
    "config:write",
    "audit:read",
    "jobs:manage",
    "users:manage"
  ],
  HIM_SUPERVISOR: [
    "documents:read",
    "documents:ingest",
    "documents:review",
    "documents:export",
    "documents:export_phi",
    "config:write",
    "audit:read",
    "jobs:manage"
  ],
  QA_REVIEWER: [
    "documents:read",
    "documents:review",
    "documents:export",
    "jobs:manage"
  ],
  SCAN_OPERATOR: ["documents:read", "documents:ingest"],
  AUDITOR: ["documents:read", "documents:export", "audit:read"],
  VIEWER: ["documents:read"]
};
var SESSION_COOKIE_NAME = "chartscan_session";
function isAuthRequired() {
  return process.env.CHARTSCAN_REQUIRE_AUTH === "true";
}
function hasPermission(role, perm) {
  return ROLE_PERMISSIONS[role]?.includes(perm) ?? false;
}
function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  const derived = crypto.scryptSync(password, salt, 64);
  return {
    salt_hex: salt.toString("hex"),
    password_hash_hex: derived.toString("hex")
  };
}
function verifyPassword(password, saltHex, expectedHashHex) {
  try {
    const salt = Buffer.from(saltHex, "hex");
    const expected = Buffer.from(expectedHashHex, "hex");
    const actual = crypto.scryptSync(password, salt, expected.length);
    return actual.length === expected.length && crypto.timingSafeEqual(actual, expected);
  } catch {
    return false;
  }
}
function toPublicUser(user) {
  const { salt_hex: _s, password_hash_hex: _h, ...pub } = user;
  return pub;
}
function getSessionSecret() {
  const envSecret = process.env.CHARTSCAN_SESSION_SECRET?.trim();
  if (envSecret && envSecret.length >= 16) {
    return crypto.createHash("sha256").update(envSecret).digest();
  }
  if (!ephemeralSecret) {
    ephemeralSecret = crypto.randomBytes(32);
  }
  return ephemeralSecret;
}
var ephemeralSecret = null;
function signSessionToken(payload) {
  const body = Buffer.from(JSON.stringify(payload)).toString("base64url");
  const sig = crypto.createHmac("sha256", getSessionSecret()).update(body).digest("base64url");
  return `${body}.${sig}`;
}
function verifySessionToken(token) {
  if (!token || !token.includes(".")) return null;
  const parts = token.split(".");
  if (parts.length !== 2) return null;
  const [body, sig] = parts;
  const expectedSig = crypto.createHmac("sha256", getSessionSecret()).update(body).digest("base64url");
  const sigBuf = Buffer.from(sig);
  const expBuf = Buffer.from(expectedSig);
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    return null;
  }
  try {
    const payload = JSON.parse(Buffer.from(body, "base64url").toString("utf-8"));
    if (!payload.user_id || !payload.role || typeof payload.exp !== "number") return null;
    if (Date.now() > payload.exp) return null;
    return payload;
  } catch {
    return null;
  }
}
function parseCookies(cookieHeader) {
  const out = {};
  if (!cookieHeader) return out;
  for (const part of cookieHeader.split(";")) {
    const idx = part.indexOf("=");
    if (idx <= 0) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    try {
      out[key] = decodeURIComponent(val);
    } catch {
      out[key] = val;
    }
  }
  return out;
}
var UserStore = class {
  usersPath;
  configDir;
  constructor(workspaceDir) {
    this.configDir = path2.resolve(workspaceDir, "config");
    this.usersPath = path2.join(this.configDir, "users.json");
  }
  readAll() {
    if (!fs2.existsSync(this.usersPath)) return [];
    try {
      const parsed = JSON.parse(fs2.readFileSync(this.usersPath, "utf-8"));
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }
  writeAll(users) {
    fs2.mkdirSync(this.configDir, { recursive: true });
    fs2.writeFileSync(this.usersPath, JSON.stringify(users, null, 2), "utf-8");
  }
  count() {
    return this.readAll().length;
  }
  listPublic() {
    return this.readAll().map(toPublicUser);
  }
  findByUsername(username) {
    const normalized = username.trim().toLowerCase();
    return this.readAll().find((u) => u.username.toLowerCase() === normalized) ?? null;
  }
  findById(userId) {
    return this.readAll().find((u) => u.user_id === userId) ?? null;
  }
  createUser(opts) {
    const username = opts.username.trim();
    if (!/^[a-zA-Z0-9._-]{3,40}$/.test(username)) {
      throw new Error("Username must be 3-40 alphanumeric characters (._- allowed).");
    }
    if (opts.password.length < 10) {
      throw new Error("Password must be at least 10 characters.");
    }
    if (!ROLE_PERMISSIONS[opts.role]) {
      throw new Error("Invalid role.");
    }
    const users = this.readAll();
    if (users.some((u) => u.username.toLowerCase() === username.toLowerCase())) {
      throw new Error("Username already exists.");
    }
    const { salt_hex, password_hash_hex } = hashPassword(opts.password);
    const created = {
      user_id: crypto.randomUUID(),
      username,
      display_name: opts.display_name?.trim() || username,
      role: opts.role,
      salt_hex,
      password_hash_hex,
      created_at: (/* @__PURE__ */ new Date()).toISOString()
    };
    users.push(created);
    this.writeAll(users);
    return toPublicUser(created);
  }
};
function attachSession(req, _res, next) {
  const cookies = parseCookies(req.headers.cookie);
  const authHeader = req.headers.authorization;
  let token = cookies[SESSION_COOKIE_NAME];
  if (!token && typeof authHeader === "string" && authHeader.startsWith("Bearer ")) {
    token = authHeader.slice(7).trim();
  }
  req.chartscanUser = verifySessionToken(token);
  next();
}
function requirePermission(perm) {
  return (req, res, next) => {
    if (!isAuthRequired()) {
      if (req.chartscanUser && !hasPermission(req.chartscanUser.role, perm)) {
        res.status(403).json({ error: `Role ${req.chartscanUser.role} lacks permission ${perm}.` });
        return;
      }
      next();
      return;
    }
    if (!req.chartscanUser) {
      res.status(401).json({ error: "Authentication required." });
      return;
    }
    if (!hasPermission(req.chartscanUser.role, perm)) {
      res.status(403).json({ error: `Role ${req.chartscanUser.role} lacks permission ${perm}.` });
      return;
    }
    next();
  };
}

// src/chartscan/backup.ts
import crypto2 from "node:crypto";
import fs3 from "node:fs";
import path3 from "node:path";
var SAFE_BACKUP_NAME = /^backup_[0-9T\-Z_]+\.json$/;
function backupsDirFor(workspaceDir) {
  const dir = path3.resolve(workspaceDir, "backups");
  fs3.mkdirSync(dir, { recursive: true });
  return dir;
}
function sha256String(input) {
  return crypto2.createHash("sha256").update(input, "utf-8").digest("hex");
}
function createWorkspaceBackup(opts) {
  const dir = backupsDirFor(opts.workspaceDir);
  const now = /* @__PURE__ */ new Date();
  const stamp = now.toISOString().replace(/[:.]/g, "-");
  const fileName = `backup_${stamp}.json`;
  const filePath = path3.resolve(dir, fileName);
  if (!filePath.startsWith(dir + path3.sep)) {
    throw new Error("Invalid backup path.");
  }
  const payload = {
    schema_version: "1.0",
    created_at: now.toISOString(),
    counts: {
      indexed_records: opts.indexedRecords.length,
      indexed_reports: opts.indexedReports.length,
      quarantined_reports: opts.quarantinedReports.length,
      batch_summaries: opts.batchSummaries.length,
      audit_events: opts.auditEvents.length
    },
    data: {
      indexed_records: opts.indexedRecords,
      indexed_reports: opts.indexedReports,
      quarantined_reports: opts.quarantinedReports,
      batch_summaries: opts.batchSummaries,
      audit_events: opts.auditEvents
    }
  };
  const payloadJson = JSON.stringify(payload);
  const sha256 = sha256String(payloadJson);
  const envelope = JSON.stringify({ sha256, payload }, null, 2);
  fs3.writeFileSync(filePath, envelope, "utf-8");
  return {
    backup_file: fileName,
    created_at: payload.created_at,
    size_bytes: Buffer.byteLength(envelope, "utf-8"),
    sha256,
    counts: payload.counts
  };
}
function listWorkspaceBackups(workspaceDir) {
  const dir = path3.resolve(workspaceDir, "backups");
  if (!fs3.existsSync(dir)) return [];
  const manifests = [];
  for (const file of fs3.readdirSync(dir)) {
    if (!SAFE_BACKUP_NAME.test(file)) continue;
    const full = path3.resolve(dir, file);
    if (!full.startsWith(dir + path3.sep)) continue;
    try {
      const stat = fs3.statSync(full);
      const parsed = JSON.parse(fs3.readFileSync(full, "utf-8"));
      if (!parsed.payload || !parsed.sha256) continue;
      manifests.push({
        backup_file: file,
        created_at: parsed.payload.created_at,
        size_bytes: stat.size,
        sha256: parsed.sha256,
        counts: parsed.payload.counts
      });
    } catch {
    }
  }
  return manifests.sort((a, b) => b.created_at.localeCompare(a.created_at));
}
function verifyWorkspaceBackup(workspaceDir, backupFile) {
  const safeName = path3.basename(backupFile);
  if (!SAFE_BACKUP_NAME.test(safeName)) {
    return {
      backup_file: safeName,
      valid: false,
      expected_sha256: null,
      computed_sha256: null,
      error: "Invalid backup filename format.",
      counts: null
    };
  }
  const dir = path3.resolve(workspaceDir, "backups");
  const full = path3.resolve(dir, safeName);
  if (!full.startsWith(dir + path3.sep) || !fs3.existsSync(full)) {
    return {
      backup_file: safeName,
      valid: false,
      expected_sha256: null,
      computed_sha256: null,
      error: "Backup file not found.",
      counts: null
    };
  }
  try {
    const parsed = JSON.parse(fs3.readFileSync(full, "utf-8"));
    if (!parsed.sha256 || !parsed.payload) {
      return {
        backup_file: safeName,
        valid: false,
        expected_sha256: parsed.sha256 ?? null,
        computed_sha256: null,
        error: "Backup envelope is missing sha256 or payload.",
        counts: null
      };
    }
    const computed = sha256String(JSON.stringify(parsed.payload));
    const match = computed === parsed.sha256;
    return {
      backup_file: safeName,
      valid: match,
      expected_sha256: parsed.sha256,
      computed_sha256: computed,
      error: match ? null : "SHA-256 checksum mismatch \u2014 backup may be corrupted or tampered with.",
      counts: parsed.payload.counts
    };
  } catch (err) {
    return {
      backup_file: safeName,
      valid: false,
      expected_sha256: null,
      computed_sha256: null,
      error: err instanceof Error ? err.message : "Failed to parse backup file.",
      counts: null
    };
  }
}

// src/chartscan/config.ts
function createDefaultConfig(overrides) {
  const base = {
    brand: "Cloud Dynasty",
    product: "CHARTSCAN QA",
    tagline: "Beyond Boundaries. Beyond Time.",
    min_sharpness: 40,
    min_contrast: 25,
    min_brightness: 20,
    max_brightness: 90,
    min_ocr_confidence: 55,
    max_skew_degrees: 5,
    min_page_coverage: 0.7,
    quality_weights: {
      ocr_confidence: 0.3,
      sharpness: 0.2,
      contrast: 0.15,
      brightness: 0.1,
      skew_degrees: 0.1,
      page_coverage: 0.15
    },
    classification_confidence_threshold: 0.65,
    ambiguity_margin: 0.08,
    unknown_label: "UNKNOWN",
    require_patient_id: true,
    require_document_date: false,
    require_document_type: true,
    auto_barcode_if_missing: true,
    flag_duplicate_content: true,
    manual_review_on_ambiguity: true,
    max_auto_retry: 2,
    quarantine_on_fail: true,
    promote_on_pass: true,
    max_text_bytes: 5 * 1024 * 1024,
    allowed_extensions: [".txt", ".json", ".pdf", ".png", ".jpg", ".jpeg", ".tif", ".tiff"],
    ingest_dir: "inbox",
    quarantine_dir: "quarantine",
    indexed_dir: "indexed",
    reports_dir: "reports",
    audit_dir: "audit",
    type_keywords: {
      PROGRESS_NOTE: ["progress note", "progress notes", "daily progress", "soap note"],
      H_AND_P: ["history and physical", "h&p", "history & physical", "admission h&p"],
      DISCHARGE_SUMMARY: ["discharge summary", "discharge note", "hospital course"],
      OPERATIVE_REPORT: ["operative report", "op report", "operative note", "surgery report"],
      CONSULT: ["consultation", "consult note", "consult report"],
      LAB_RESULT: ["laboratory", "lab result", "lab report", "blood chemistry", "cbc", "bmp"],
      RADIOLOGY: ["radiology", "imaging report", "x-ray", "ct scan", "mri", "ultrasound"],
      MEDICATION_LIST: ["medication list", "med list", "current medications", "rx list"],
      CONSENT: ["informed consent", "consent form", "procedure consent"],
      ORDER: ["physician order", "order sheet", "orders"],
      NURSING_NOTE: ["nursing note", "nurse note", "nursing assessment"],
      FACE_SHEET: ["face sheet", "facesheet", "demographic", "admission sheet"],
      ED_NOTE: ["emergency department", "ed note", "er note", "triage note", "emergency medicine"],
      ANESTHESIA_RECORD: ["anesthesia record", "anesthesia note", "pre-anesthesia", "intraoperative anesthesia"],
      PATHOLOGY_REPORT: ["pathology report", "surgical pathology", "histopathology", "biopsy report", "cytology"],
      REFERRAL: ["referral", "referral form", "specialist referral", "referred to"],
      INSURANCE_DOC: ["insurance", "authorization", "pre-authorization", "explanation of benefits", "policy number"]
    },
    colors: {
      black: "#030509",
      midnight: "#080F1D",
      surface: "#101827",
      ivory: "#F4F3EF",
      muted: "#929CAB",
      silver: "#D9E0E8",
      platinum: "#AAB7C8",
      gold: "#C8A96B",
      blue: "#315D91",
      violet: "#6550A0",
      border: "#252F3D"
    }
  };
  if (!overrides) return base;
  return {
    ...base,
    ...overrides,
    quality_weights: overrides.quality_weights ?? base.quality_weights,
    allowed_extensions: overrides.allowed_extensions ?? base.allowed_extensions,
    type_keywords: overrides.type_keywords ?? base.type_keywords,
    colors: overrides.colors ?? base.colors
  };
}

// src/chartscan/demoItems.ts
var DEMO_ITEMS = [
  {
    file: "progress_note_good.txt",
    text: "PROGRESS NOTE\nMRN: MRN-4829103\nDate: 03/15/2024\nPatient is stable. Vitals within normal limits. Continue current plan of care. SOAP note documented.",
    metrics: {
      sharpness: 72,
      contrast: 48,
      brightness: 55,
      skew_degrees: 0.8,
      page_coverage: 0.88
    },
    ocr_confidence: 88
  },
  {
    file: "discharge_summary_good.txt",
    text: "DISCHARGE SUMMARY\nMedical Record Number: 7721045\nService Date: 2024-04-02\nHospital course: Patient admitted for pneumonia. Treated with antibiotics. Ready for discharge home.",
    metrics: {
      sharpness: 65,
      contrast: 42,
      brightness: 50,
      skew_degrees: 1.2,
      page_coverage: 0.9
    },
    ocr_confidence: 82
  },
  {
    file: "blurry_scan_fail.txt",
    text: "pr0gress n0te  ##@@  unreadable  ???  ",
    metrics: {
      sharpness: 18,
      contrast: 12,
      brightness: 15,
      skew_degrees: 8.5,
      page_coverage: 0.4
    },
    ocr_confidence: 28
  },
  {
    file: "operative_report_good.txt",
    text: "OPERATIVE REPORT\nPatient ID: PT-99102\nDate: 01/22/2024\nProcedure: Laparoscopic cholecystectomy. No complications. Specimens sent to pathology.",
    metrics: {
      sharpness: 80,
      contrast: 55,
      brightness: 58,
      skew_degrees: 0.3,
      page_coverage: 0.92
    },
    ocr_confidence: 91
  },
  {
    file: "unknown_no_mrn.txt",
    text: "This is a scanned page with clinical narrative but no clear document header and no patient identifier visible on the page.",
    metrics: {
      sharpness: 60,
      contrast: 40,
      brightness: 52,
      skew_degrees: 1,
      page_coverage: 0.8
    },
    ocr_confidence: 70
  }
];

// src/chartscan/exporter.ts
function buildIndexedCsv(records, redact) {
  const rows = redact ? records.map(redactPhiRecord) : records;
  const header = [
    "barcode",
    "record_id",
    "source_file",
    "patient_id",
    "document_type",
    "document_date",
    "page_count",
    "ocr_confidence",
    "classification_confidence",
    "quality_status",
    "quality_score",
    "indexed_at"
  ];
  return [
    header.join(","),
    ...rows.map(
      (r) => [
        r.barcode,
        r.record_id,
        r.source_file,
        r.patient_id,
        r.document_type,
        r.document_date,
        r.page_count,
        r.ocr_confidence,
        r.classification_confidence,
        r.quality_status,
        r.quality_score ?? "",
        r.indexed_at
      ].map(csvEscape).join(",")
    )
  ].join("\n");
}
function buildQuarantineCsv(reports, redact) {
  const header = [
    "report_id",
    "source_file",
    "action",
    "quality_status",
    "classification",
    "patient_id",
    "extracted_date",
    "retry_count",
    "error_count",
    "warning_count",
    "primary_issue_code",
    "primary_issue_message",
    "lifecycle_state",
    "created_at"
  ];
  return [
    header.join(","),
    ...reports.map((r) => {
      const patient = redact && r.extracted_patient_id ? maskIdentifier(r.extracted_patient_id) : r.extracted_patient_id;
      return [
        r.report_id,
        r.source_file,
        r.action,
        r.quality_status,
        r.classification,
        patient ?? "",
        r.extracted_date ?? "",
        r.retry_count,
        r.error_count,
        r.warning_count,
        r.findings[0]?.code ?? "",
        r.findings[0]?.message ?? "",
        r.lifecycle_state ?? "",
        r.created_at
      ].map(csvEscape).join(",");
    })
  ].join("\n");
}
function buildAuditCsv(events) {
  const header = [
    "event_id",
    "timestamp",
    "event_type",
    "actor",
    "source_file",
    "batch_id",
    "report_id",
    "summary"
  ];
  return [
    header.join(","),
    ...events.map(
      (e) => [
        e.event_id,
        e.timestamp,
        e.event_type,
        e.actor,
        e.source_file ?? "",
        e.batch_id ?? "",
        e.report_id ?? "",
        e.summary
      ].map(csvEscape).join(",")
    )
  ].join("\n");
}
function buildBatchCsv(batch, redact) {
  const header = [
    "batch_id",
    "source_file",
    "action",
    "quality_status",
    "classification",
    "patient_id",
    "barcode",
    "ocr_confidence",
    "sharpness",
    "retry_count",
    "error_count",
    "warning_count",
    "lifecycle_state"
  ];
  return [
    header.join(","),
    ...batch.reports.map((r) => {
      const patient = redact && r.extracted_patient_id ? maskIdentifier(r.extracted_patient_id) : r.extracted_patient_id ?? "";
      return [
        batch.batch_id,
        r.source_file,
        r.action,
        r.quality_status,
        r.classification,
        patient,
        r.index_record?.barcode ?? "",
        r.metrics.ocr_confidence ?? "",
        r.metrics.sharpness ?? "",
        r.retry_count,
        r.error_count,
        r.warning_count,
        r.lifecycle_state ?? ""
      ].map(csvEscape).join(",");
    })
  ].join("\n");
}

// src/chartscan/ingestion.ts
import crypto3 from "node:crypto";
import fs4 from "node:fs";
import path4 from "node:path";
var SUPPORTED_EXTENSIONS = /* @__PURE__ */ new Set([
  ".txt",
  ".json",
  ".pdf",
  ".png",
  ".jpg",
  ".jpeg",
  ".tif",
  ".tiff"
]);
var DEFAULT_MAX_BYTES = Math.max(1, Number(process.env.CHARTSCAN_MAX_UPLOAD_MB) || 25) * 1024 * 1024;
function detectMagicFormat(buffer, ext) {
  if (buffer.length >= 5 && buffer.subarray(0, 5).toString("ascii") === "%PDF-") {
    return { format: "pdf", contentType: "application/pdf" };
  }
  if (buffer.length >= 8 && buffer[0] === 137 && buffer[1] === 80 && buffer[2] === 78 && buffer[3] === 71 && buffer[4] === 13 && buffer[5] === 10 && buffer[6] === 26 && buffer[7] === 10) {
    return { format: "png", contentType: "image/png" };
  }
  if (buffer.length >= 3 && buffer[0] === 255 && buffer[1] === 216 && buffer[2] === 255) {
    return { format: "jpeg", contentType: "image/jpeg" };
  }
  if (buffer.length >= 4 && (buffer[0] === 73 && buffer[1] === 73 && buffer[2] === 42 && buffer[3] === 0 || buffer[0] === 77 && buffer[1] === 77 && buffer[2] === 0 && buffer[3] === 42)) {
    return { format: "tiff", contentType: "image/tiff" };
  }
  if (ext === ".json") return { format: "json", contentType: "application/json" };
  if (ext === ".txt") return { format: "txt", contentType: "text/plain" };
  return { format: "unknown", contentType: "application/octet-stream" };
}
function estimatePdfPages(buffer) {
  const sample = buffer.toString("latin1");
  const matches = sample.match(/\/Type\s*\/Page(?!s)\b/g);
  return matches && matches.length > 0 ? matches.length : null;
}
function countTextPages(text) {
  const formFeeds = (text.match(/\f/g) || []).length;
  if (formFeeds > 0) return formFeeds + 1;
  const pageMarkers = text.match(/---\s*Page\s+\d+\s*---/gi);
  if (pageMarkers && pageMarkers.length > 0) return pageMarkers.length;
  return 1;
}
function validateUploadBuffer(opts) {
  const safeName = path4.basename(opts.fileName || "upload.bin").replace(/[^\w.\- ]+/g, "_");
  const ext = path4.extname(safeName).toLowerCase();
  const maxBytes = opts.maxBytes ?? DEFAULT_MAX_BYTES;
  const sha256 = crypto3.createHash("sha256").update(opts.buffer).digest("hex");
  const issues = [];
  let corrupt = false;
  if (!SUPPORTED_EXTENSIONS.has(ext)) {
    issues.push(`Unsupported file extension "${ext || "(none)"}". Allowed: txt, json, pdf, png, jpg, jpeg, tif, tiff.`);
  }
  if (opts.buffer.length === 0) {
    corrupt = true;
    issues.push("File is empty (0 bytes).");
  } else if (opts.buffer.length > maxBytes) {
    issues.push(`File size (${opts.buffer.length} bytes) exceeds limit (${maxBytes} bytes).`);
  }
  const detected = detectMagicFormat(opts.buffer, ext);
  if (ext === ".pdf" && detected.format !== "pdf") {
    corrupt = true;
    issues.push("File claims to be PDF but missing %PDF- signature header.");
  } else if (ext === ".png" && detected.format !== "png") {
    corrupt = true;
    issues.push("File claims to be PNG but missing PNG magic signature.");
  } else if ((ext === ".jpg" || ext === ".jpeg") && detected.format !== "jpeg") {
    corrupt = true;
    issues.push("File claims to be JPEG but missing JPEG SOI signature.");
  } else if ((ext === ".tif" || ext === ".tiff") && detected.format !== "tiff") {
    corrupt = true;
    issues.push("File claims to be TIFF but missing TIFF byte-order header.");
  } else if (ext === ".json" && opts.buffer.length > 0) {
    try {
      JSON.parse(opts.buffer.toString("utf-8"));
    } catch {
      corrupt = true;
      issues.push("JSON payload is malformed or corrupt.");
    }
  } else if (ext === ".txt" && opts.buffer.length > 0) {
    if (opts.buffer.includes(0)) {
      corrupt = true;
      issues.push("Text file contains NUL bytes and may be binary or corrupt.");
    }
  }
  let pageCount = null;
  let pageCountSource = "unavailable";
  if (!corrupt) {
    if (detected.format === "pdf") {
      pageCount = estimatePdfPages(opts.buffer);
      pageCountSource = pageCount !== null ? "estimated" : "unavailable";
    } else if (detected.format === "txt") {
      pageCount = countTextPages(opts.buffer.toString("utf-8"));
      pageCountSource = "exact";
    } else if (detected.format === "png" || detected.format === "jpeg") {
      pageCount = 1;
      pageCountSource = "exact";
    } else if (detected.format === "json") {
      pageCount = 1;
      pageCountSource = "estimated";
    }
  }
  const duplicate = Boolean(opts.knownHashes?.has(sha256));
  if (duplicate) {
    issues.push(`Duplicate content detected (SHA-256 ${sha256.slice(0, 12)} already seen).`);
  }
  const valid = SUPPORTED_EXTENSIONS.has(ext) && opts.buffer.length > 0 && opts.buffer.length <= maxBytes && !corrupt;
  return {
    valid,
    file_name: safeName,
    extension: ext,
    detected_format: detected.format,
    content_type: detected.contentType,
    size_bytes: opts.buffer.length,
    sha256,
    page_count: pageCount,
    page_count_source: pageCountSource,
    corrupt,
    duplicate,
    issues
  };
}
var ProcessingJobQueue = class {
  jobsPath;
  jobsDir;
  jobs = /* @__PURE__ */ new Map();
  cancelledIds = /* @__PURE__ */ new Set();
  constructor(workspaceDir) {
    this.jobsDir = path4.resolve(workspaceDir, "jobs");
    this.jobsPath = path4.join(this.jobsDir, "jobs.json");
    this.load();
  }
  load() {
    if (!fs4.existsSync(this.jobsPath)) return;
    try {
      const parsed = JSON.parse(fs4.readFileSync(this.jobsPath, "utf-8"));
      if (Array.isArray(parsed)) {
        for (const job of parsed) {
          this.jobs.set(job.job_id, job);
        }
      }
    } catch {
    }
  }
  persist() {
    fs4.mkdirSync(this.jobsDir, { recursive: true });
    const list = Array.from(this.jobs.values()).sort((a, b) => b.created_at.localeCompare(a.created_at)).slice(0, 100);
    fs4.writeFileSync(this.jobsPath, JSON.stringify(list, null, 2), "utf-8");
  }
  list() {
    return Array.from(this.jobs.values()).sort((a, b) => b.created_at.localeCompare(a.created_at));
  }
  get(jobId) {
    return this.jobs.get(jobId) ?? null;
  }
  cancel(jobId) {
    const job = this.jobs.get(jobId);
    if (!job) return null;
    if (job.status === "COMPLETED" || job.status === "FAILED") return job;
    this.cancelledIds.add(jobId);
    job.status = "CANCELLED";
    job.finished_at = (/* @__PURE__ */ new Date()).toISOString();
    this.persist();
    return job;
  }
  enqueueBatch(opts) {
    const jobId = crypto3.randomUUID();
    const job = {
      job_id: jobId,
      label: opts.label || `Batch (${opts.items.length} docs)`,
      status: "QUEUED",
      total_items: opts.items.length,
      processed_items: 0,
      indexed_count: 0,
      quarantined_count: 0,
      batch_id: null,
      error: null,
      created_at: (/* @__PURE__ */ new Date()).toISOString(),
      started_at: null,
      finished_at: null,
      created_by: opts.createdBy ?? null
    };
    this.jobs.set(jobId, job);
    this.persist();
    setImmediate(() => {
      if (this.cancelledIds.has(jobId)) return;
      job.status = "PROCESSING";
      job.started_at = (/* @__PURE__ */ new Date()).toISOString();
      this.persist();
      try {
        const result = opts.runner(opts.items);
        if (this.cancelledIds.has(jobId)) return;
        job.processed_items = result.total;
        job.indexed_count = result.indexed;
        job.quarantined_count = result.quarantined;
        job.batch_id = result.batch_id;
        job.status = "COMPLETED";
        job.finished_at = (/* @__PURE__ */ new Date()).toISOString();
      } catch (err) {
        job.status = "FAILED";
        job.error = err instanceof Error ? err.message : "Batch execution error";
        job.finished_at = (/* @__PURE__ */ new Date()).toISOString();
      } finally {
        this.persist();
      }
    });
    return job;
  }
};

// src/chartscan/integrations.ts
import crypto4 from "node:crypto";
import fs5 from "node:fs";
import path5 from "node:path";
var SUPPORTED_WEBHOOK_EVENTS = [
  "document.indexed",
  "document.quarantined",
  "document.remediated",
  "batch.completed"
];
var PRIVATE_HOST_RE = /^(localhost|127\.\d+\.\d+\.\d+|0\.0\.0\.0|10\.\d+\.\d+\.\d+|192\.168\.\d+\.\d+|172\.(1[6-9]|2\d|3[0-1])\.\d+\.\d+|169\.254\.\d+\.\d+|\[::1\])$/i;
function validateWebhookUrl(rawUrl) {
  let parsed;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    throw new Error("Invalid webhook URL format.");
  }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    throw new Error("Webhook URL must use http:// or https://.");
  }
  if (PRIVATE_HOST_RE.test(parsed.hostname)) {
    throw new Error("Webhook URL cannot target localhost or private network addresses.");
  }
  return parsed;
}
function signWebhookPayload(payloadJson, secret) {
  return `sha256=${crypto4.createHmac("sha256", secret).update(payloadJson).digest("hex")}`;
}
var WebhookStore = class {
  filePath;
  configDir;
  constructor(workspaceDir) {
    this.configDir = path5.resolve(workspaceDir, "config");
    this.filePath = path5.join(this.configDir, "webhooks.json");
  }
  readAll() {
    if (!fs5.existsSync(this.filePath)) return [];
    try {
      const parsed = JSON.parse(fs5.readFileSync(this.filePath, "utf-8"));
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }
  writeAll(items) {
    fs5.mkdirSync(this.configDir, { recursive: true });
    fs5.writeFileSync(this.filePath, JSON.stringify(items, null, 2), "utf-8");
  }
  listPublic() {
    return this.readAll().map(({ signing_secret: _s, ...pub }) => pub);
  }
  add(opts) {
    const validatedUrl = validateWebhookUrl(opts.url);
    const name = opts.name.trim();
    if (!name) throw new Error("Webhook name is required.");
    const events = opts.events.filter(
      (e) => SUPPORTED_WEBHOOK_EVENTS.includes(e)
    );
    if (events.length === 0) {
      throw new Error("Select at least one valid webhook event.");
    }
    const secret = opts.signing_secret?.trim();
    const record = {
      id: crypto4.randomUUID(),
      name: name.slice(0, 80),
      url: validatedUrl.toString(),
      events,
      has_secret: Boolean(secret),
      signing_secret: secret || void 0,
      enabled: true,
      created_at: (/* @__PURE__ */ new Date()).toISOString()
    };
    const all = this.readAll();
    all.push(record);
    this.writeAll(all);
    const { signing_secret: _s, ...pub } = record;
    return pub;
  }
  remove(id) {
    const all = this.readAll();
    const next = all.filter((w) => w.id !== id);
    if (next.length === all.length) return false;
    this.writeAll(next);
    return true;
  }
  async dispatch(event, data) {
    const targets = this.readAll().filter((w) => w.enabled && w.events.includes(event));
    const results = [];
    const payload = JSON.stringify({
      event,
      sent_at: (/* @__PURE__ */ new Date()).toISOString(),
      source: "CHARTSCAN QA",
      data
    });
    for (const target of targets) {
      const headers = {
        "Content-Type": "application/json",
        "X-ChartScan-Event": event
      };
      if (target.signing_secret) {
        headers["X-ChartScan-Signature"] = signWebhookPayload(payload, target.signing_secret);
      }
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 5e3);
      try {
        validateWebhookUrl(target.url);
        const resp = await fetch(target.url, {
          method: "POST",
          headers,
          body: payload,
          redirect: "error",
          signal: controller.signal
        });
        results.push({
          webhook_id: target.id,
          url: target.url,
          ok: resp.ok,
          status_code: resp.status,
          error: resp.ok ? null : `HTTP ${resp.status}`,
          delivered_at: (/* @__PURE__ */ new Date()).toISOString()
        });
      } catch (err) {
        results.push({
          webhook_id: target.id,
          url: target.url,
          ok: false,
          status_code: null,
          error: err instanceof Error ? err.message : "Delivery failed",
          delivered_at: (/* @__PURE__ */ new Date()).toISOString()
        });
      } finally {
        clearTimeout(timeout);
      }
    }
    return results;
  }
};
function hl7Escape(value) {
  if (!value) return "";
  return value.replace(/[|\^~\\&]/g, " ").replace(/[\r\n]+/g, " ").trim();
}
function hl7Timestamp(iso) {
  const d = iso ? new Date(iso) : /* @__PURE__ */ new Date();
  if (Number.isNaN(d.getTime())) return "20260101000000";
  const pad = (n) => String(n).padStart(2, "0");
  return `${d.getUTCFullYear()}${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}${pad(d.getUTCHours())}${pad(d.getUTCMinutes())}${pad(d.getUTCSeconds())}`;
}
function toHl7MdmMessage(record) {
  const ts = hl7Timestamp(record.indexed_at);
  const msgId = `CSQA-${record.record_id.slice(0, 8).toUpperCase()}`;
  const docDate = record.document_date ? record.document_date.replace(/-/g, "") : ts.slice(0, 8);
  const mrn = hl7Escape(record.patient_id);
  const barcode = hl7Escape(record.barcode);
  const docType = hl7Escape(record.document_type);
  const sourceFile = hl7Escape(record.source_file);
  const provider = hl7Escape(record.clinical_metadata?.provider_name?.value);
  const segments = [
    `MSH|^~\\&|CHARTSCAN_QA|CLOUD_DYNASTY|EHR_RECEIVER|HOSPITAL|${ts}||MDM^T02^MDM_T02|${msgId}|P|2.5.1`,
    `EVN|T02|${ts}`,
    `PID|1||${mrn}^^^MRN||UNKNOWN`,
    `TXA|1|${docType}|TX|${docDate}||${docDate}|${docDate}|||${provider}||${barcode}||||${sourceFile}|AV`
  ];
  return segments.join("\r");
}
function getStorageBackendStatus() {
  const s3Endpoint = process.env.S3_ENDPOINT?.trim();
  const s3Bucket = process.env.S3_BUCKET?.trim();
  const hl7Host = process.env.HL7_MLLP_HOST?.trim();
  const onVercel = Boolean(process.env.VERCEL);
  return {
    active_backend: "local_json",
    cloud_sql_enabled: false,
    s3_configured: Boolean(s3Endpoint && s3Bucket),
    s3_bucket: s3Bucket || null,
    hl7_mllp_configured: Boolean(hl7Host),
    note: onVercel ? "Running on Vercel serverless: using ephemeral /tmp JSON/JSONL workspace (resets on cold start). Configure external object storage or database for durable production retention." : "Using local versioned JSON/JSONL storage (Cloud SQL declined). Configure S3_ENDPOINT/S3_BUCKET or HL7_MLLP_HOST to enable external targets."
  };
}

// src/chartscan/interop.ts
var LOINC_MAP = {
  PROGRESS_NOTE: { code: "11506-3", display: "Progress note" },
  H_AND_P: { code: "34117-2", display: "History and physical note" },
  DISCHARGE_SUMMARY: { code: "18842-5", display: "Discharge summary" },
  OPERATIVE_REPORT: { code: "11504-8", display: "Surgical operation note" },
  CONSULT: { code: "11488-4", display: "Consultation note" },
  LAB_RESULT: { code: "11502-2", display: "Laboratory report" },
  RADIOLOGY: { code: "18748-4", display: "Diagnostic imaging study" },
  MEDICATION_LIST: { code: "52471-0", display: "Medications" },
  CONSENT: { code: "59284-0", display: "Patient consent" },
  ORDER: { code: "28636-9", display: "Orders" },
  NURSING_NOTE: { code: "34746-8", display: "Nurse note" },
  ED_NOTE: { code: "34111-5", display: "Emergency department note" },
  PATHOLOGY_REPORT: { code: "11526-1", display: "Pathology study" }
};
function toFhirDocumentReference(record) {
  const loinc = LOINC_MAP[record.document_type] ?? {
    code: "34133-9",
    display: record.document_type
  };
  return {
    resourceType: "DocumentReference",
    id: record.record_id,
    status: "current",
    docStatus: record.quality_status === "PASS" ? "final" : "preliminary",
    type: {
      coding: [
        {
          system: "http://loinc.org",
          code: loinc.code,
          display: loinc.display
        }
      ],
      text: record.document_type
    },
    subject: record.patient_id ? {
      identifier: {
        system: "urn:cloud-dynasty:chartscan:mrn",
        value: record.patient_id
      }
    } : void 0,
    date: record.document_date || record.indexed_at,
    identifier: record.barcode ? [
      {
        system: "urn:cloud-dynasty:chartscan:barcode",
        value: record.barcode
      }
    ] : [],
    description: record.source_file,
    content: [
      {
        attachment: {
          contentType: "text/plain",
          title: record.source_file,
          hash: record.content_hash
        }
      }
    ],
    extension: [
      {
        url: "urn:cloud-dynasty:chartscan:classification-confidence",
        valueDecimal: record.classification_confidence
      },
      {
        url: "urn:cloud-dynasty:chartscan:ocr-confidence",
        valueDecimal: record.ocr_confidence
      }
    ]
  };
}
function getIntegrationCapabilities() {
  return [
    {
      id: "fhir_r4_export",
      name: "FHIR R4 DocumentReference Export",
      status: "available",
      detail: "Generates standards-aligned JSON mapping for indexed records (LOINC-coded)."
    },
    {
      id: "csv_phi_redaction",
      name: "CSV / JSON Batch & Audit Export",
      status: "available",
      detail: "Supports optional PHI masking on MRN, patient name, and DOB."
    },
    {
      id: "hl7_v2_listener",
      name: "HL7 v2 ADT/MDM Connector",
      status: "requires_configuration",
      detail: "Requires hospital interface engine endpoint and credentials."
    },
    {
      id: "ocr_cv_worker",
      name: "External OCR & Computer Vision Worker (Tesseract / OpenCV)",
      status: "requires_configuration",
      detail: "Optional sidecar service for binary PDF/TIFF/image metric extraction."
    },
    {
      id: "postgresql_storage",
      name: "PostgreSQL / Cloud SQL Durable Storage",
      status: "requires_configuration",
      detail: "Workspace currently uses local JSON/JSONL storage; provision database for multi-user durability."
    }
  ];
}

// src/chartscan/ocrProvider.ts
var PlainTextOCRProvider = class {
  id = "plain_text";
  name = "Plain Text / Pre-Extracted OCR Provider";
  isConfigured() {
    return true;
  }
  async extract(req) {
    const isText = req.contentType.startsWith("text/") || req.contentType === "application/json" || /\.(txt|json)$/i.test(req.fileName);
    if (!isText) {
      return {
        provider: this.id,
        status: "unavailable",
        text: req.providedText ?? "",
        ocr_confidence: null,
        metrics: null,
        metric_source: "unavailable",
        warnings: ["Plain-text provider cannot run OCR on binary image/PDF files."],
        detail: "Requires configured external OCR/CV worker for binary scans."
      };
    }
    const decoded = req.providedText ?? req.buffer.toString("utf-8");
    return {
      provider: this.id,
      status: "ok",
      text: decoded,
      ocr_confidence: null,
      metrics: null,
      metric_source: "unavailable",
      warnings: [],
      detail: "Extracted UTF-8 text directly; no raster image metrics available."
    };
  }
};
var ExternalHTTPOCRProvider = class {
  constructor(workerUrl = process.env.OCR_WORKER_URL) {
    this.workerUrl = workerUrl;
  }
  id = "external_http_ocr";
  name = "External OCR & Computer Vision Worker";
  isConfigured() {
    return Boolean(this.workerUrl && /^https?:\/\//i.test(this.workerUrl.trim()));
  }
  async extract(req) {
    if (!this.isConfigured()) {
      return {
        provider: this.id,
        status: "unavailable",
        text: req.providedText ?? "",
        ocr_confidence: null,
        metrics: null,
        metric_source: "unavailable",
        warnings: ["External OCR/CV worker is not configured (set OCR_WORKER_URL)."],
        detail: "No binary OCR engine configured; metrics remain unavailable."
      };
    }
    const endpoint = `${this.workerUrl.trim().replace(/\/+$/, "")}/extract`;
    try {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 15e3);
      const response = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          file_name: req.fileName,
          content_type: req.contentType,
          content_base64: req.buffer.toString("base64")
        }),
        signal: controller.signal
      });
      clearTimeout(timeout);
      if (!response.ok) {
        return {
          provider: this.id,
          status: "error",
          text: req.providedText ?? "",
          ocr_confidence: null,
          metrics: null,
          metric_source: "unavailable",
          warnings: [`External OCR worker returned HTTP ${response.status}.`],
          detail: "OCR worker request failed; no metrics fabricated."
        };
      }
      const data = await response.json();
      const validMetrics = data.metrics && typeof data.metrics === "object" ? data.metrics : null;
      return {
        provider: this.id,
        status: "ok",
        text: typeof data.text === "string" ? data.text : "",
        ocr_confidence: typeof data.ocr_confidence === "number" && Number.isFinite(data.ocr_confidence) ? data.ocr_confidence : null,
        metrics: validMetrics,
        metric_source: validMetrics ? "provided" : "unavailable",
        warnings: [],
        detail: `Processed by external worker (${endpoint}).`
      };
    } catch (err) {
      return {
        provider: this.id,
        status: "error",
        text: req.providedText ?? "",
        ocr_confidence: null,
        metrics: null,
        metric_source: "unavailable",
        warnings: [
          `External OCR worker error: ${err instanceof Error ? err.message : "unknown error"}`
        ],
        detail: "Could not reach external OCR worker."
      };
    }
  }
};
var OCRProviderRegistry = class {
  providers;
  constructor(providers) {
    this.providers = providers ?? [new PlainTextOCRProvider(), new ExternalHTTPOCRProvider()];
  }
  listStatus() {
    return this.providers.map((p) => ({
      id: p.id,
      name: p.name,
      configured: p.isConfigured()
    }));
  }
  async extractWithFallback(req) {
    const warnings = [];
    for (const provider of this.providers) {
      if (!provider.isConfigured()) {
        warnings.push(`${provider.name}: not configured.`);
        continue;
      }
      const result = await provider.extract(req);
      if (result.status === "ok") {
        return {
          ...result,
          warnings: [...warnings, ...result.warnings]
        };
      }
      warnings.push(...result.warnings);
    }
    return {
      provider: "none",
      status: "unavailable",
      text: req.providedText ?? "",
      ocr_confidence: null,
      metrics: null,
      metric_source: "unavailable",
      warnings,
      detail: "No configured OCR provider could extract text from this file type."
    };
  }
};

// src/chartscan/pipeline.ts
import { createHash as createHash2, randomUUID as randomUUID3 } from "node:crypto";
import fs7 from "node:fs";
import path7 from "node:path";

// src/chartscan/models.ts
var DocumentType = /* @__PURE__ */ ((DocumentType2) => {
  DocumentType2["PROGRESS_NOTE"] = "PROGRESS_NOTE";
  DocumentType2["H_AND_P"] = "H_AND_P";
  DocumentType2["DISCHARGE_SUMMARY"] = "DISCHARGE_SUMMARY";
  DocumentType2["OPERATIVE_REPORT"] = "OPERATIVE_REPORT";
  DocumentType2["CONSULT"] = "CONSULT";
  DocumentType2["LAB_RESULT"] = "LAB_RESULT";
  DocumentType2["RADIOLOGY"] = "RADIOLOGY";
  DocumentType2["MEDICATION_LIST"] = "MEDICATION_LIST";
  DocumentType2["CONSENT"] = "CONSENT";
  DocumentType2["ORDER"] = "ORDER";
  DocumentType2["NURSING_NOTE"] = "NURSING_NOTE";
  DocumentType2["FACE_SHEET"] = "FACE_SHEET";
  DocumentType2["ED_NOTE"] = "ED_NOTE";
  DocumentType2["ANESTHESIA_RECORD"] = "ANESTHESIA_RECORD";
  DocumentType2["PATHOLOGY_REPORT"] = "PATHOLOGY_REPORT";
  DocumentType2["REFERRAL"] = "REFERRAL";
  DocumentType2["INSURANCE_DOC"] = "INSURANCE_DOC";
  DocumentType2["OTHER"] = "OTHER";
  DocumentType2["UNKNOWN"] = "UNKNOWN";
  return DocumentType2;
})(DocumentType || {});
function countErrors(findings) {
  return findings.filter(
    (f) => f.severity === "ERROR" /* ERROR */ || f.severity === "CRITICAL" /* CRITICAL */
  ).length;
}
function countWarnings(findings) {
  return findings.filter((f) => f.severity === "WARNING" /* WARNING */).length;
}

// src/chartscan/classifier.ts
function escapeRegex(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
var DocumentClassifier = class _DocumentClassifier {
  config;
  compiled = /* @__PURE__ */ new Map();
  constructor(config) {
    this.config = config ?? createDefaultConfig();
    this.buildPatterns();
  }
  buildPatterns() {
    for (const [label, keywords] of Object.entries(this.config.type_keywords)) {
      const dtype = Object.values(DocumentType).includes(label) ? label : "UNKNOWN" /* UNKNOWN */;
      const patterns = keywords.map((kw) => new RegExp(escapeRegex(kw), "i"));
      this.compiled.set(dtype, patterns);
    }
  }
  /** Backward-compatible single-label classification. */
  classify(text) {
    const detailed = this.classifyDetailed(text);
    return [detailed.document_type, detailed.confidence];
  }
  /** Multi-signal classification with alternatives, ambiguity flag, and page boundaries. */
  classifyDetailed(text) {
    if (!text || !text.trim()) {
      return {
        document_type: "UNKNOWN" /* UNKNOWN */,
        confidence: 0,
        alternatives: [],
        ambiguous: false,
        page_classifications: []
      };
    }
    const pages = _DocumentClassifier.splitPages(text);
    const pageClassifications = [];
    let prevType = null;
    pages.forEach((pageText, idx) => {
      const res = this.scoreText(pageText);
      const isBoundary = idx === 0 || res.document_type !== "UNKNOWN" /* UNKNOWN */ && prevType !== null && res.document_type !== prevType;
      pageClassifications.push({
        page_number: idx + 1,
        document_type: res.document_type,
        confidence: res.confidence,
        char_count: pageText.length,
        boundary_start: isBoundary
      });
      if (res.document_type !== "UNKNOWN" /* UNKNOWN */) {
        prevType = res.document_type;
      }
    });
    const overall = this.scoreText(text);
    const top2 = overall.alternatives;
    const ambiguous = top2.length >= 2 && overall.document_type !== "UNKNOWN" /* UNKNOWN */ && Math.abs(top2[0].confidence - top2[1].confidence) < this.config.ambiguity_margin && top2[1].confidence >= this.config.classification_confidence_threshold;
    return {
      document_type: overall.document_type,
      confidence: overall.confidence,
      alternatives: overall.alternatives,
      ambiguous,
      page_classifications: pageClassifications
    };
  }
  scoreText(text) {
    const textLower = text.toLowerCase();
    const head = textLower.slice(0, 400);
    const candidates = [];
    for (const [dtype, patterns] of this.compiled.entries()) {
      let hits = 0;
      let headerHit = false;
      for (const p of patterns) {
        if (p.test(textLower)) {
          hits += 1;
          if (!headerHit && p.test(head)) {
            headerHit = true;
          }
        }
      }
      if (hits > 0) {
        const raw = hits / Math.max(patterns.length, 1);
        const base = Math.min(0.95, 0.55 + raw * 0.5);
        const boost = headerHit ? 0.2 : 0;
        const confidence = Math.round(Math.min(1, base + boost) * 1e4) / 1e4;
        candidates.push({ document_type: dtype, confidence, hits });
      }
    }
    if (candidates.length === 0) {
      return { document_type: "UNKNOWN" /* UNKNOWN */, confidence: 0, alternatives: [] };
    }
    candidates.sort((a, b) => {
      if (b.confidence !== a.confidence) return b.confidence - a.confidence;
      return b.hits - a.hits;
    });
    const best = candidates[0];
    if (best.confidence < this.config.classification_confidence_threshold) {
      return {
        document_type: "UNKNOWN" /* UNKNOWN */,
        confidence: best.confidence,
        alternatives: candidates.slice(0, 3)
      };
    }
    return {
      document_type: best.document_type,
      confidence: best.confidence,
      alternatives: candidates.slice(0, 3)
    };
  }
  static splitPages(text) {
    if (!text) return [];
    const byFormFeed = text.split(/\f+/);
    if (byFormFeed.length > 1) {
      return byFormFeed.map((p) => p.trim()).filter((p) => p.length > 0);
    }
    const byMarker = text.split(/(?:^|\n)\s*[-=]{3,}\s*Page\s+\d+\s*[-=]{3,}\s*(?:\n|$)/i);
    if (byMarker.length > 1) {
      return byMarker.map((p) => p.trim()).filter((p) => p.length > 0);
    }
    return [text.trim()];
  }
  extractPatientId(text) {
    const patterns = [
      /(?:MRN|Medical\s*Record\s*(?:No|Number|#)|Patient\s*ID|Pt\.?\s*ID)\s*[:#]?\s*([A-Z0-9\-]{2,20})/i,
      /(?:MRN)\s*([A-Z0-9\-]{2,15})/i,
      /Patient\s*(?:#|No\.?)\s*([A-Z0-9\-]{2,20})/i
    ];
    for (const pat of patterns) {
      const m = text.match(pat);
      if (m?.[1]) {
        return m[1].trim().toUpperCase();
      }
    }
    return null;
  }
  extractAllPatientIds(text) {
    const found = /* @__PURE__ */ new Set();
    const patterns = [
      /(?:MRN|Medical\s*Record\s*(?:No|Number|#)|Patient\s*ID|Pt\.?\s*ID)\s*[:#]?\s*([A-Z0-9\-]{2,20})/gi,
      /Patient\s*(?:#|No\.?)\s*([A-Z0-9\-]{2,20})/gi
    ];
    for (const pat of patterns) {
      for (const m of text.matchAll(pat)) {
        if (m[1]) {
          found.add(m[1].trim().toUpperCase());
        }
      }
    }
    return Array.from(found);
  }
  extractDocumentDate(text) {
    const labeled = text.match(
      /(?:Date|DOS|Service\s*Date|Document\s*Date|Admission\s*Date)\s*[:\-]?\s*(\d{1,2}[/\-.]\d{1,2}[/\-.]\d{2,4}|\d{4}[/\-.]\d{1,2}[/\-.]\d{1,2})/i
    );
    if (labeled?.[1]) {
      const iso = _DocumentClassifier.normalizeDate(labeled[1]);
      return _DocumentClassifier.isValidIsoDate(iso) ? iso : null;
    }
    const fallback = text.match(/\b(\d{1,2}[/\-.]\d{1,2}[/\-.]\d{2,4})\b/);
    if (fallback?.[1]) {
      const iso = _DocumentClassifier.normalizeDate(fallback[1]);
      return _DocumentClassifier.isValidIsoDate(iso) ? iso : null;
    }
    return null;
  }
  extractClinicalMetadata(text) {
    const extract = (pattern, sourcePattern, confidence, transform) => {
      const m = text.match(pattern);
      if (!m?.[1]) return null;
      const cleaned = m[1].trim();
      if (!cleaned) return null;
      return {
        value: transform ? transform(cleaned) : cleaned,
        confidence,
        source_pattern: sourcePattern
      };
    };
    const allIds = this.extractAllPatientIds(text);
    const primaryMrn = this.extractPatientId(text);
    const primaryDate = this.extractDocumentDate(text);
    const metadata = {
      patient_id: primaryMrn ? {
        value: primaryMrn,
        confidence: allIds.length > 1 ? 0.45 : 0.92,
        source_pattern: "labeled_mrn"
      } : null,
      patient_name: extract(
        /(?:Patient\s*Name|Pt\.?\s*Name)\s*[:\-]\s*([A-Za-z][A-Za-z ,.'\-]{1,60}?)(?=\n|$|MRN|DOB|Date|Age|Sex)/i,
        "labeled_patient_name",
        0.85
      ),
      dob: extract(
        /(?:DOB|Date\s*of\s*Birth)\s*[:\-]?\s*(\d{1,2}[/\-.]\d{1,2}[/\-.]\d{2,4}|\d{4}[/\-.]\d{1,2}[/\-.]\d{1,2})/i,
        "labeled_dob",
        0.9,
        _DocumentClassifier.normalizeDate
      ),
      encounter_id: extract(
        /(?:Encounter\s*(?:ID|No\.?|#)|Visit\s*(?:ID|No\.?|#)|CSN)\s*[:#]?\s*([A-Z0-9\-]{3,24})/i,
        "labeled_encounter_id",
        0.88,
        (v) => v.toUpperCase()
      ),
      admission_date: extract(
        /(?:Admission\s*Date|Admit\s*Date|DOA)\s*[:\-]?\s*(\d{1,2}[/\-.]\d{1,2}[/\-.]\d{2,4}|\d{4}[/\-.]\d{1,2}[/\-.]\d{1,2})/i,
        "labeled_admission_date",
        0.88,
        _DocumentClassifier.normalizeDate
      ),
      discharge_date: extract(
        /(?:Discharge\s*Date|DOD)\s*[:\-]?\s*(\d{1,2}[/\-.]\d{1,2}[/\-.]\d{2,4}|\d{4}[/\-.]\d{1,2}[/\-.]\d{1,2})/i,
        "labeled_discharge_date",
        0.88,
        _DocumentClassifier.normalizeDate
      ),
      service_date: extract(
        /(?:Service\s*Date|DOS)\s*[:\-]?\s*(\d{1,2}[/\-.]\d{1,2}[/\-.]\d{2,4}|\d{4}[/\-.]\d{1,2}[/\-.]\d{1,2})/i,
        "labeled_service_date",
        0.88,
        _DocumentClassifier.normalizeDate
      ),
      document_date: primaryDate ? {
        value: primaryDate,
        confidence: 0.85,
        source_pattern: "labeled_or_first_date"
      } : null,
      provider_name: extract(
        /(?:Provider|Physician|Attending|Author|Signed\s*by)\s*[:\-]\s*([A-Za-z][A-Za-z ,.'\-]{1,60}?)(?=\n|$|Department|Facility|Date)/i,
        "labeled_provider",
        0.8
      ),
      department: extract(
        /(?:Department|Unit|Service\s*Line)\s*[:\-]\s*([A-Za-z0-9][A-Za-z0-9 &/\-]{1,40}?)(?=\n|$|Facility|Provider|Date)/i,
        "labeled_department",
        0.8
      ),
      facility: extract(
        /(?:Facility|Hospital|Clinic|Center)\s*[:\-]\s*([A-Za-z0-9][A-Za-z0-9 &.,'\-]{1,60}?)(?=\n|$|Department|Provider|Date)/i,
        "labeled_facility",
        0.8
      ),
      accession_number: extract(
        /(?:Accession\s*(?:No\.?|Number|#)?)\s*[:#]?\s*([A-Z0-9\-]{3,24})/i,
        "labeled_accession",
        0.86,
        (v) => v.toUpperCase()
      ),
      conflicting_patient_ids: allIds.length > 1 ? allIds : [],
      missing_recommended_fields: []
    };
    const missing = [];
    if (!metadata.patient_id) missing.push("patient_id");
    if (!metadata.document_date) missing.push("document_date");
    if (!metadata.encounter_id) missing.push("encounter_id");
    if (!metadata.provider_name) missing.push("provider_name");
    metadata.missing_recommended_fields = missing;
    return metadata;
  }
  static normalizeDate(raw) {
    const normalized = raw.replace(/\./g, "/").replace(/-/g, "/");
    const parts = normalized.split("/");
    if (parts.length !== 3) return raw;
    let [a, b, c] = parts;
    const ai = Number.parseInt(a, 10);
    const bi = Number.parseInt(b, 10);
    if (a.length === 4) {
      const di = Number.parseInt(c, 10);
      return `${a}-${String(bi).padStart(2, "0")}-${String(di).padStart(2, "0")}`;
    }
    if (c.length === 2) {
      c = Number.parseInt(c, 10) < 50 ? `20${c}` : `19${c}`;
    }
    if (ai <= 12 && bi <= 31) {
      return `${c}-${String(ai).padStart(2, "0")}-${String(bi).padStart(2, "0")}`;
    }
    return `${c}-${String(ai).padStart(2, "0")}-${String(bi).padStart(2, "0")}`;
  }
  static isValidIsoDate(iso) {
    const m = iso.match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (!m) return false;
    const year = Number.parseInt(m[1], 10);
    const month = Number.parseInt(m[2], 10);
    const day = Number.parseInt(m[3], 10);
    if (year < 1900 || year > 2100 || month < 1 || month > 12 || day < 1 || day > 31) {
      return false;
    }
    const d = new Date(Date.UTC(year, month - 1, day));
    return d.getUTCFullYear() === year && d.getUTCMonth() === month - 1 && d.getUTCDate() === day;
  }
};

// src/chartscan/indexer.ts
import { createHash, randomUUID as randomUUID2 } from "node:crypto";
var AutoIndexer = class _AutoIndexer {
  config;
  constructor(config) {
    this.config = config ?? createDefaultConfig();
  }
  buildRecord(params) {
    const patientId = params.patient_id ?? null;
    let barcode = params.barcode ?? null;
    if (barcode === null && this.config.auto_barcode_if_missing) {
      barcode = _AutoIndexer.generateBarcode(
        params.source_file,
        patientId,
        params.document_type
      );
    }
    return {
      record_id: randomUUID2(),
      source_file: params.source_file,
      patient_id: patientId,
      document_type: params.document_type,
      document_date: params.document_date ?? null,
      page_count: params.page_count ?? 1,
      barcode,
      classification_confidence: params.classification_confidence,
      ocr_confidence: params.ocr_confidence ?? 0,
      quality_status: params.quality_status,
      indexed_at: (/* @__PURE__ */ new Date()).toISOString(),
      metadata: params.extra_metadata ?? {}
    };
  }
  validateForIndex(record) {
    const errors = [];
    const cfg = this.config;
    if (cfg.require_patient_id && !record.patient_id) {
      errors.push("Missing patient_id / MRN");
    }
    if (cfg.require_document_type && record.document_type === "UNKNOWN" /* UNKNOWN */) {
      errors.push("Document type UNKNOWN \u2014 classification failed");
    }
    if (cfg.require_document_date && !record.document_date) {
      errors.push("Missing document date");
    }
    if (record.quality_status === "FAIL" /* FAIL */ || record.quality_status === "QUARANTINE" /* QUARANTINE */) {
      errors.push(`Quality status blocks indexing: ${record.quality_status}`);
    }
    return errors;
  }
  static generateBarcode(sourceFile, patientId, documentType) {
    const seed = `${sourceFile}|${patientId || "NA"}|${documentType}`;
    const digest = createHash("sha256").update(seed, "utf-8").digest("hex").slice(0, 12).toUpperCase();
    return `CD-${digest}`;
  }
};

// src/chartscan/qaEngine.ts
var IMAGE_METRIC_KEYS = [
  "sharpness",
  "contrast",
  "brightness",
  "skew_degrees",
  "page_coverage"
];
var ScanQAEngine = class {
  config;
  constructor(config) {
    this.config = config ?? createDefaultConfig();
  }
  evaluate(text, inputMetrics, ocrConfidence) {
    const metrics = {};
    const metricSources = {};
    if (inputMetrics) {
      for (const [k, v] of Object.entries(inputMetrics)) {
        if (typeof v === "number" && Number.isFinite(v)) {
          metrics[k] = v;
          metricSources[k] = "provided";
        }
      }
    }
    const findings = [];
    const safeText = text || "";
    if (metrics.ocr_confidence === void 0) {
      if (typeof ocrConfidence === "number" && Number.isFinite(ocrConfidence)) {
        metrics.ocr_confidence = ocrConfidence;
        metricSources.ocr_confidence = "provided";
      } else {
        metrics.ocr_confidence = this.estimateOcrConfidence(safeText);
        metricSources.ocr_confidence = "estimated";
      }
    }
    if (metrics.readable_ratio === void 0) {
      metrics.readable_ratio = this.readableRatio(safeText);
      metricSources.readable_ratio = "estimated";
    }
    if (metrics.blank_ratio === void 0) {
      metrics.blank_ratio = 1 - metrics.readable_ratio;
      metricSources.blank_ratio = "estimated";
    }
    if (metrics.char_count === void 0) {
      metrics.char_count = safeText.length;
      metricSources.char_count = "provided";
    }
    for (const key of IMAGE_METRIC_KEYS) {
      if (metrics[key] === void 0) {
        metricSources[key] = "unavailable";
      }
    }
    const cfg = this.config;
    if (metrics.sharpness !== void 0 && metrics.sharpness < cfg.min_sharpness) {
      findings.push({
        code: "QA_SHARPNESS_LOW",
        message: `Sharpness ${metrics.sharpness.toFixed(1)} below minimum ${cfg.min_sharpness.toFixed(1)}`,
        severity: "ERROR" /* ERROR */,
        metric: "sharpness",
        value: metrics.sharpness,
        threshold: cfg.min_sharpness,
        affected_page: 1,
        recommendation: "Re-scan document at 300 DPI or higher with autofocus/flatbed glass cleaned."
      });
    }
    if (metrics.contrast !== void 0 && metrics.contrast < cfg.min_contrast) {
      findings.push({
        code: "QA_CONTRAST_LOW",
        message: `Contrast ${metrics.contrast.toFixed(1)} below minimum ${cfg.min_contrast.toFixed(1)}`,
        severity: "ERROR" /* ERROR */,
        metric: "contrast",
        value: metrics.contrast,
        threshold: cfg.min_contrast,
        affected_page: 1,
        recommendation: "Increase scanner contrast/gamma or enable adaptive thresholding before OCR."
      });
    }
    if (metrics.brightness !== void 0) {
      if (metrics.brightness < cfg.min_brightness) {
        findings.push({
          code: "QA_BRIGHTNESS_LOW",
          message: `Brightness ${metrics.brightness.toFixed(1)} too dark (min ${cfg.min_brightness.toFixed(1)})`,
          severity: "ERROR" /* ERROR */,
          metric: "brightness",
          value: metrics.brightness,
          threshold: cfg.min_brightness,
          affected_page: 1,
          recommendation: "Increase scanner exposure/brightness and verify lid closure to eliminate shadows."
        });
      } else if (metrics.brightness > cfg.max_brightness) {
        findings.push({
          code: "QA_BRIGHTNESS_HIGH",
          message: `Brightness ${metrics.brightness.toFixed(1)} too bright (max ${cfg.max_brightness.toFixed(1)})`,
          severity: "WARNING" /* WARNING */,
          metric: "brightness",
          value: metrics.brightness,
          threshold: cfg.max_brightness,
          affected_page: 1,
          recommendation: "Lower scanner exposure to recover faint ink or pencil annotations."
        });
      }
    }
    if (metrics.skew_degrees !== void 0 && Math.abs(metrics.skew_degrees) > cfg.max_skew_degrees) {
      findings.push({
        code: "QA_SKEW_HIGH",
        message: `Skew ${metrics.skew_degrees.toFixed(1)}\xB0 exceeds \xB1${cfg.max_skew_degrees.toFixed(1)}\xB0`,
        severity: "WARNING" /* WARNING */,
        metric: "skew_degrees",
        value: metrics.skew_degrees,
        threshold: cfg.max_skew_degrees,
        affected_page: 1,
        recommendation: "Apply deskew correction or realign paper guides in the feeder tray."
      });
    }
    if (metrics.page_coverage !== void 0 && metrics.page_coverage < cfg.min_page_coverage) {
      findings.push({
        code: "QA_COVERAGE_LOW",
        message: `Page coverage ${metrics.page_coverage.toFixed(2)} below ${cfg.min_page_coverage}`,
        severity: "ERROR" /* ERROR */,
        metric: "page_coverage",
        value: metrics.page_coverage,
        threshold: cfg.min_page_coverage,
        affected_page: 1,
        recommendation: "Check for folded corners, cropped edges, or wrong page size setting on scanner."
      });
    }
    if (metrics.ocr_confidence < cfg.min_ocr_confidence) {
      findings.push({
        code: "QA_OCR_CONFIDENCE_LOW",
        message: `OCR confidence ${metrics.ocr_confidence.toFixed(1)} below minimum ${cfg.min_ocr_confidence.toFixed(1)}`,
        severity: "ERROR" /* ERROR */,
        metric: "ocr_confidence",
        value: metrics.ocr_confidence,
        threshold: cfg.min_ocr_confidence,
        affected_page: 1,
        recommendation: "Re-scan at higher resolution or route to manual HIM review."
      });
    }
    if (metrics.char_count < 30) {
      findings.push({
        code: "QA_NEARLY_BLANK",
        message: "Document appears nearly blank (very low character count)",
        severity: "CRITICAL" /* CRITICAL */,
        metric: "char_count",
        value: metrics.char_count,
        threshold: 30,
        affected_page: 1,
        recommendation: "Verify document orientation (blank back side vs missing content) and re-scan."
      });
    }
    if (metrics.readable_ratio < 0.45 && metrics.char_count > 50) {
      findings.push({
        code: "QA_OCR_GARBLED",
        message: "High proportion of non-readable characters \u2014 possible poor scan",
        severity: "ERROR" /* ERROR */,
        metric: "readable_ratio",
        value: metrics.readable_ratio,
        threshold: 0.45,
        affected_page: 1,
        recommendation: "Re-run OCR with updated language model or request original paper re-scan."
      });
    }
    const unavailableImageKeys = IMAGE_METRIC_KEYS.filter(
      (k) => metricSources[k] === "unavailable"
    );
    if (unavailableImageKeys.length > 0) {
      findings.push({
        code: "QA_IMAGE_METRICS_UNAVAILABLE",
        message: `No image-level metrics supplied for: ${unavailableImageKeys.join(", ")} (text-only evaluation).`,
        severity: "INFO" /* INFO */,
        metric: null,
        value: null,
        threshold: null,
        affected_page: null,
        recommendation: "Provide scanned image metrics or attach an OCR/CV worker for full visual QA."
      });
    }
    const qualityScore = this.computeWeightedScore(metrics);
    const critical = findings.some((f) => f.severity === "CRITICAL" /* CRITICAL */);
    const errors = findings.some((f) => f.severity === "ERROR" /* ERROR */);
    const warnings = findings.some((f) => f.severity === "WARNING" /* WARNING */);
    let status;
    if (critical || errors) {
      status = "FAIL" /* FAIL */;
    } else if (warnings) {
      status = "WARNING" /* WARNING */;
    } else {
      status = "PASS" /* PASS */;
    }
    return {
      status,
      quality_score: qualityScore,
      findings,
      metrics,
      metric_sources: metricSources
    };
  }
  computeWeightedScore(metrics) {
    const w = this.config.quality_weights;
    let totalWeight = 0;
    let weightedSum = 0;
    const add = (key, normalized0to100) => {
      const weight = w[key] ?? 0;
      if (normalized0to100 === null || weight <= 0) return;
      const clamped = Math.max(0, Math.min(100, normalized0to100));
      weightedSum += clamped * weight;
      totalWeight += weight;
    };
    add("ocr_confidence", metrics.ocr_confidence ?? null);
    add("sharpness", metrics.sharpness ?? null);
    add("contrast", metrics.contrast ?? null);
    add(
      "brightness",
      metrics.brightness !== void 0 ? Math.max(0, 100 - Math.abs(metrics.brightness - 55) * 1.8) : null
    );
    add(
      "skew_degrees",
      metrics.skew_degrees !== void 0 ? Math.max(0, 100 - Math.abs(metrics.skew_degrees) * 10) : null
    );
    add(
      "page_coverage",
      metrics.page_coverage !== void 0 ? metrics.page_coverage * 100 : null
    );
    if (totalWeight === 0) return null;
    return Math.round(weightedSum / totalWeight * 10) / 10;
  }
  estimateOcrConfidence(text) {
    if (!text || text.trim().length < 10) {
      return 20;
    }
    const ratio = this.readableRatio(text);
    return Math.round((20 + ratio * 75) * 100) / 100;
  }
  readableRatio(text) {
    if (!text) return 0;
    let readable = 0;
    for (const c of text) {
      if (/[a-zA-Z0-9\s.,;:/\-()#]/.test(c)) {
        readable += 1;
      }
    }
    return readable / Math.max(text.length, 1);
  }
};

// src/chartscan/repository.ts
import crypto5 from "node:crypto";
import fs6 from "node:fs";
import path6 from "node:path";
function safeKey(value) {
  return path6.basename(value).replace(/[^\w.\-]+/g, "_");
}
var LocalJsonVersionRepository = class {
  backend = "local_json";
  versionsDir;
  constructor(workspaceDir) {
    this.versionsDir = path6.resolve(workspaceDir, "index_versions");
  }
  filePathFor(sourceFile) {
    const target = path6.resolve(this.versionsDir, `${safeKey(sourceFile)}.versions.json`);
    if (!target.startsWith(this.versionsDir + path6.sep)) {
      throw new Error("Invalid source file path for version store.");
    }
    return target;
  }
  recordVersion(record, opts) {
    fs6.mkdirSync(this.versionsDir, { recursive: true });
    const existing = this.listVersions(record.source_file);
    const nextVersion = existing.length > 0 ? existing[0].version + 1 : 1;
    const entry = {
      version_id: crypto5.randomUUID(),
      version: nextVersion,
      record_id: record.record_id,
      source_file: record.source_file,
      barcode: record.barcode,
      patient_id: record.patient_id,
      document_type: record.document_type,
      document_date: record.document_date,
      reason: opts?.reason ?? (nextVersion === 1 ? "INITIAL_INDEX" : "REINDEX_UPDATE"),
      actor: opts?.actor ?? "system",
      created_at: (/* @__PURE__ */ new Date()).toISOString(),
      snapshot: record
    };
    const updated = [entry, ...existing].slice(0, 50);
    fs6.writeFileSync(this.filePathFor(record.source_file), JSON.stringify(updated, null, 2), "utf-8");
    return entry;
  }
  listVersions(sourceFile) {
    if (!fs6.existsSync(this.versionsDir)) return [];
    if (sourceFile) {
      const target = this.filePathFor(sourceFile);
      if (!fs6.existsSync(target)) return [];
      try {
        const parsed = JSON.parse(fs6.readFileSync(target, "utf-8"));
        return Array.isArray(parsed) ? parsed.sort((a, b) => b.version - a.version) : [];
      } catch {
        return [];
      }
    }
    const all = [];
    for (const file of fs6.readdirSync(this.versionsDir)) {
      if (!file.endsWith(".versions.json")) continue;
      const full = path6.resolve(this.versionsDir, file);
      if (!full.startsWith(this.versionsDir + path6.sep)) continue;
      try {
        const parsed = JSON.parse(fs6.readFileSync(full, "utf-8"));
        if (Array.isArray(parsed)) all.push(...parsed);
      } catch {
      }
    }
    return all.sort((a, b) => b.created_at.localeCompare(a.created_at));
  }
};

// src/chartscan/stateMachine.ts
var ALLOWED_TRANSITIONS = {
  ["UPLOADED" /* UPLOADED */]: ["VALIDATING" /* VALIDATING */, "CANCELLED" /* CANCELLED */],
  ["VALIDATING" /* VALIDATING */]: [
    "OCR_PROCESSING" /* OCR_PROCESSING */,
    "FAILED" /* FAILED */,
    "QUARANTINED" /* QUARANTINED */,
    "CANCELLED" /* CANCELLED */
  ],
  ["OCR_PROCESSING" /* OCR_PROCESSING */]: [
    "CLASSIFYING" /* CLASSIFYING */,
    "RETRY_PENDING" /* RETRY_PENDING */,
    "FAILED" /* FAILED */,
    "QUARANTINED" /* QUARANTINED */,
    "CANCELLED" /* CANCELLED */
  ],
  ["CLASSIFYING" /* CLASSIFYING */]: [
    "METADATA_EXTRACTION" /* METADATA_EXTRACTION */,
    "HUMAN_REVIEW" /* HUMAN_REVIEW */,
    "FAILED" /* FAILED */,
    "CANCELLED" /* CANCELLED */
  ],
  ["METADATA_EXTRACTION" /* METADATA_EXTRACTION */]: [
    "QUALITY_CHECK" /* QUALITY_CHECK */,
    "HUMAN_REVIEW" /* HUMAN_REVIEW */,
    "QUARANTINED" /* QUARANTINED */,
    "FAILED" /* FAILED */,
    "CANCELLED" /* CANCELLED */
  ],
  ["QUALITY_CHECK" /* QUALITY_CHECK */]: [
    "VALIDATION" /* VALIDATION */,
    "RETRY_PENDING" /* RETRY_PENDING */,
    "QUARANTINED" /* QUARANTINED */,
    "FAILED" /* FAILED */,
    "CANCELLED" /* CANCELLED */
  ],
  ["VALIDATION" /* VALIDATION */]: [
    "INDEXED" /* INDEXED */,
    "APPROVED" /* APPROVED */,
    "HUMAN_REVIEW" /* HUMAN_REVIEW */,
    "QUARANTINED" /* QUARANTINED */,
    "FAILED" /* FAILED */
  ],
  ["HUMAN_REVIEW" /* HUMAN_REVIEW */]: [
    "APPROVED" /* APPROVED */,
    "INDEXED" /* INDEXED */,
    "REJECTED" /* REJECTED */,
    "QUARANTINED" /* QUARANTINED */,
    "VALIDATING" /* VALIDATING */
  ],
  ["APPROVED" /* APPROVED */]: ["INDEXED" /* INDEXED */],
  ["RETRY_PENDING" /* RETRY_PENDING */]: [
    "OCR_PROCESSING" /* OCR_PROCESSING */,
    "QUALITY_CHECK" /* QUALITY_CHECK */,
    "QUARANTINED" /* QUARANTINED */,
    "FAILED" /* FAILED */,
    "CANCELLED" /* CANCELLED */
  ],
  ["INDEXED" /* INDEXED */]: ["VALIDATING" /* VALIDATING */],
  ["FAILED" /* FAILED */]: ["VALIDATING" /* VALIDATING */, "QUARANTINED" /* QUARANTINED */],
  ["QUARANTINED" /* QUARANTINED */]: [
    "VALIDATING" /* VALIDATING */,
    "HUMAN_REVIEW" /* HUMAN_REVIEW */,
    "REJECTED" /* REJECTED */,
    "INDEXED" /* INDEXED */
  ],
  ["REJECTED" /* REJECTED */]: ["VALIDATING" /* VALIDATING */],
  ["CANCELLED" /* CANCELLED */]: []
};
function canTransition(from, to) {
  return ALLOWED_TRANSITIONS[from]?.includes(to) ?? false;
}
var ProcessingLifecycle = class {
  current;
  history = [];
  constructor(initial = "UPLOADED" /* UPLOADED */, reason = "Document received") {
    this.current = initial;
    this.history.push({
      from: null,
      to: initial,
      at: (/* @__PURE__ */ new Date()).toISOString(),
      reason
    });
  }
  transition(to, reason) {
    if (!canTransition(this.current, to)) {
      throw new Error(`Invalid state transition: ${this.current} \u2192 ${to}`);
    }
    const prev = this.current;
    this.current = to;
    this.history.push({
      from: prev,
      to,
      at: (/* @__PURE__ */ new Date()).toISOString(),
      reason
    });
    return this;
  }
  isDeadLetter(retryCount, maxAutoRetry) {
    return (this.current === "QUARANTINED" /* QUARANTINED */ || this.current === "FAILED" /* FAILED */) && retryCount >= maxAutoRetry;
  }
};

// src/chartscan/pipeline.ts
var RETRY_CODES = /* @__PURE__ */ new Set([
  "QA_SKEW_HIGH",
  "QA_BRIGHTNESS_LOW",
  "QA_BRIGHTNESS_HIGH",
  "QA_CONTRAST_LOW",
  "QA_SHARPNESS_LOW"
]);
function stemOf(filename) {
  const safeBase = path7.basename(filename).replace(/[^a-zA-Z0-9._\-]/g, "_");
  const ext = path7.extname(safeBase);
  return ext ? safeBase.slice(0, -ext.length) : safeBase;
}
function sha256Text(text) {
  return createHash2("sha256").update(text.trim(), "utf-8").digest("hex");
}
function ensureInside(baseDir, targetPath) {
  const resolvedBase = path7.resolve(baseDir);
  const resolvedTarget = path7.resolve(targetPath);
  if (!resolvedTarget.startsWith(resolvedBase + path7.sep) && resolvedTarget !== resolvedBase) {
    throw new Error("Resolved path escapes workspace directory");
  }
  return resolvedTarget;
}
var ChartScanPipeline = class {
  config;
  baseDir;
  qa;
  classifier;
  indexer;
  audit;
  versions;
  constructor(config, baseDir) {
    this.config = config ?? createDefaultConfig();
    this.baseDir = path7.resolve(baseDir ?? path7.join(process.cwd(), "demo_workspace"));
    this.ensureDirs();
    this.qa = new ScanQAEngine(this.config);
    this.classifier = new DocumentClassifier(this.config);
    this.indexer = new AutoIndexer(this.config);
    this.audit = new AuditLogger(this.baseDir, this.config.audit_dir);
    this.versions = new LocalJsonVersionRepository(this.baseDir);
  }
  ensureDirs() {
    const dirs = [
      this.config.ingest_dir,
      this.config.quarantine_dir,
      this.config.indexed_dir,
      this.config.reports_dir,
      this.config.audit_dir
    ];
    for (const d of dirs) {
      fs7.mkdirSync(ensureInside(this.baseDir, path7.join(this.baseDir, d)), { recursive: true });
    }
  }
  findDuplicateSource(contentHash, currentFile) {
    if (!this.config.flag_duplicate_content || !contentHash) return null;
    const idir = path7.join(this.baseDir, this.config.indexed_dir);
    if (!fs7.existsSync(idir)) return null;
    for (const file of fs7.readdirSync(idir)) {
      if (!file.endsWith("_index.json")) continue;
      try {
        const rec = JSON.parse(fs7.readFileSync(path7.join(idir, file), "utf-8"));
        if (rec.content_hash === contentHash && rec.source_file !== currentFile) {
          return rec.source_file;
        }
      } catch {
      }
    }
    return null;
  }
  processDocument(item, retryCount = 0) {
    const sourceFile = String(item.file || item.source_file || "unknown");
    const text = item.text || "";
    const metrics = item.metrics;
    const ocrConf = item.ocr_confidence;
    const pageCount = Number(item.page_count || 1);
    const contentHash = sha256Text(text);
    const lifecycle = new ProcessingLifecycle(
      "UPLOADED" /* UPLOADED */,
      retryCount > 0 ? `Retry attempt ${retryCount}` : "Document submitted"
    );
    lifecycle.transition("VALIDATING" /* VALIDATING */, "Checking file extension, size, and duplicates");
    lifecycle.transition("OCR_PROCESSING" /* OCR_PROCESSING */, "Evaluating OCR text and scan metrics");
    const {
      status,
      quality_score,
      findings: qaFindings,
      metrics: normMetrics,
      metric_sources
    } = this.qa.evaluate(text, metrics, ocrConf);
    const findings = [...qaFindings];
    const ext = path7.extname(sourceFile).toLowerCase();
    if (ext && !this.config.allowed_extensions.includes(ext)) {
      findings.push({
        code: "FILE_UNSUPPORTED_EXT",
        message: `File extension "${ext}" is outside configured ingest extensions.`,
        severity: "WARNING" /* WARNING */,
        metric: null,
        value: null,
        threshold: null,
        recommendation: `Supported extensions: ${this.config.allowed_extensions.join(", ")}.`
      });
    }
    if (Buffer.byteLength(text, "utf-8") > this.config.max_text_bytes) {
      findings.push({
        code: "FILE_SIZE_EXCEEDED",
        message: "Document text payload exceeds maximum configured size.",
        severity: "ERROR" /* ERROR */,
        metric: "bytes",
        value: Buffer.byteLength(text, "utf-8"),
        threshold: this.config.max_text_bytes,
        recommendation: "Split large documents into smaller page batches before upload."
      });
    }
    const duplicateOf = this.findDuplicateSource(contentHash, sourceFile);
    if (duplicateOf) {
      findings.push({
        code: "DUPLICATE_DOCUMENT",
        message: `Content matches previously indexed document "${duplicateOf}".`,
        severity: "WARNING" /* WARNING */,
        metric: null,
        value: null,
        threshold: null,
        recommendation: "Verify whether this upload is a duplicate scan before promoting."
      });
    }
    lifecycle.transition("CLASSIFYING" /* CLASSIFYING */, "Running multi-signal classification and page boundaries");
    const detailedClass = this.classifier.classifyDetailed(text);
    lifecycle.transition("METADATA_EXTRACTION" /* METADATA_EXTRACTION */, "Extracting patient and clinical metadata");
    const clinicalMetadata = this.classifier.extractClinicalMetadata(text);
    lifecycle.transition("QUALITY_CHECK" /* QUALITY_CHECK */, "Verifying quality gates and conflict rules");
    const patientId = clinicalMetadata.patient_id?.value ?? null;
    const docDate = clinicalMetadata.document_date?.value ?? null;
    const hasPatientConflict = clinicalMetadata.conflicting_patient_ids.length > 1;
    if (hasPatientConflict) {
      findings.push({
        code: "INDEX_PATIENT_CONFLICT",
        message: `Conflicting patient identifiers detected: ${clinicalMetadata.conflicting_patient_ids.join(", ")}.`,
        severity: "ERROR" /* ERROR */,
        metric: null,
        value: clinicalMetadata.conflicting_patient_ids.length,
        threshold: 1,
        recommendation: "Verify the correct patient MRN manually before indexing."
      });
    }
    const report = {
      report_id: randomUUID3(),
      source_file: sourceFile,
      quality_status: status,
      quality_score,
      findings,
      metrics: normMetrics,
      metric_sources,
      classification: detailedClass.document_type,
      classification_confidence: detailedClass.confidence,
      classification_alternatives: detailedClass.alternatives,
      classification_ambiguous: detailedClass.ambiguous,
      page_classifications: detailedClass.page_classifications,
      extracted_patient_id: hasPatientConflict ? null : patientId,
      extracted_date: docDate,
      clinical_metadata: clinicalMetadata,
      content_hash: contentHash,
      duplicate_of: duplicateOf,
      ocr_text_preview: text.slice(0, 500),
      index_record: null,
      retry_count: retryCount,
      action: "NONE",
      created_at: (/* @__PURE__ */ new Date()).toISOString(),
      error_count: 0,
      warning_count: 0
    };
    const finalizeCounts = () => {
      report.error_count = countErrors(report.findings);
      report.warning_count = countWarnings(report.findings);
      report.lifecycle_state = lifecycle.current;
      report.lifecycle_history = lifecycle.history;
      report.dead_letter = lifecycle.isDeadLetter(retryCount, this.config.max_auto_retry);
      return report;
    };
    const effectivePageCount = Math.max(pageCount, detailedClass.page_classifications.length || 1);
    if (status === "FAIL" /* FAIL */) {
      if (retryCount < this.config.max_auto_retry && this.isRetryable(findings)) {
        lifecycle.transition("RETRY_PENDING" /* RETRY_PENDING */, "Retryable scan quality defect");
        report.action = "RETRY";
        report.quality_status = "FAIL" /* FAIL */;
        return finalizeCounts();
      }
      if (this.config.quarantine_on_fail) {
        lifecycle.transition("QUARANTINED" /* QUARANTINED */, "QA gate failure after bounded retries");
        report.action = "QUARANTINED";
        report.quality_status = "QUARANTINE" /* QUARANTINE */;
        finalizeCounts();
        this.quarantine(sourceFile, report);
        this.audit.append({
          event_type: "QUARANTINED",
          source_file: sourceFile,
          report_id: report.report_id,
          summary: `Quarantined ${sourceFile} after ${retryCount} retries (QA gate failure).`,
          details: { error_count: report.error_count, quality_score: report.quality_score }
        });
        return report;
      }
      lifecycle.transition("FAILED" /* FAILED */, "QA gate failure");
      report.action = "FAILED";
      return finalizeCounts();
    }
    if (hasPatientConflict) {
      lifecycle.transition(
        this.config.quarantine_on_fail ? "QUARANTINED" /* QUARANTINED */ : "FAILED" /* FAILED */,
        "Conflicting patient identifiers detected"
      );
      report.action = this.config.quarantine_on_fail ? "QUARANTINED" : "FAILED";
      report.quality_status = this.config.quarantine_on_fail ? "QUARANTINE" /* QUARANTINE */ : "FAIL" /* FAIL */;
      finalizeCounts();
      if (this.config.quarantine_on_fail) this.quarantine(sourceFile, report);
      this.audit.append({
        event_type: "CONFLICT_DETECTED",
        source_file: sourceFile,
        report_id: report.report_id,
        summary: `Patient identifier conflict on ${sourceFile}: ${clinicalMetadata.conflicting_patient_ids.join(", ")}`
      });
      return report;
    }
    lifecycle.transition("VALIDATION" /* VALIDATION */, "Validating index record gates");
    if (detailedClass.ambiguous && this.config.manual_review_on_ambiguity) {
      lifecycle.transition("HUMAN_REVIEW" /* HUMAN_REVIEW */, "Ambiguous document classification");
      report.findings.push({
        code: "CLASSIFICATION_AMBIGUOUS",
        message: `Top document type matches are within ambiguity margin (${detailedClass.alternatives.slice(0, 2).map((a) => `${a.document_type} ${(a.confidence * 100).toFixed(0)}%`).join(" vs ")}).`,
        severity: "WARNING" /* WARNING */,
        metric: "classification_confidence",
        value: detailedClass.confidence,
        threshold: this.config.classification_confidence_threshold,
        recommendation: "Confirm document type in Quarantine / Manual Review before indexing."
      });
      report.action = "MANUAL_REVIEW";
      report.quality_status = "MANUAL_REVIEW" /* MANUAL_REVIEW */;
      finalizeCounts();
      this.quarantine(sourceFile, report);
      this.audit.append({
        event_type: "MANUAL_REVIEW_REQUIRED",
        source_file: sourceFile,
        report_id: report.report_id,
        summary: `Ambiguous classification routed ${sourceFile} to manual review.`
      });
      return report;
    }
    const record = this.indexer.buildRecord({
      source_file: sourceFile,
      document_type: detailedClass.document_type,
      classification_confidence: detailedClass.confidence,
      quality_status: status === "WARNING" /* WARNING */ ? "PASS" /* PASS */ : status,
      patient_id: patientId,
      document_date: docDate,
      ocr_confidence: normMetrics.ocr_confidence ?? 0,
      page_count: effectivePageCount
    });
    record.content_hash = contentHash;
    record.quality_score = quality_score;
    record.clinical_metadata = clinicalMetadata;
    const validationErrors = this.indexer.validateForIndex(record);
    if (validationErrors.length > 0) {
      for (const msg of validationErrors) {
        report.findings.push({
          code: "INDEX_VALIDATION",
          message: msg,
          severity: "ERROR" /* ERROR */,
          metric: null,
          value: null,
          threshold: null,
          recommendation: "Provide missing required metadata in Remediation or re-scan document."
        });
      }
      if (this.config.quarantine_on_fail) {
        lifecycle.transition("QUARANTINED" /* QUARANTINED */, "Missing required index metadata");
        report.action = "QUARANTINED";
        report.quality_status = "QUARANTINE" /* QUARANTINE */;
        finalizeCounts();
        this.quarantine(sourceFile, report);
        this.audit.append({
          event_type: "QUARANTINED",
          source_file: sourceFile,
          report_id: report.report_id,
          summary: `Quarantined ${sourceFile} due to missing index fields.`,
          details: { validation_errors: validationErrors }
        });
      } else {
        lifecycle.transition("FAILED" /* FAILED */, "Missing required index metadata");
        report.action = "FAILED";
        finalizeCounts();
      }
      return report;
    }
    if (this.config.promote_on_pass) {
      lifecycle.transition("INDEXED" /* INDEXED */, "All QA and indexing gates passed");
      report.action = "INDEXED";
      report.quality_status = status === "WARNING" /* WARNING */ ? "WARNING" /* WARNING */ : "PASS" /* PASS */;
      report.index_record = record;
      finalizeCounts();
      this.promote(sourceFile, report, record);
      if (duplicateOf) {
        this.audit.append({
          event_type: "DUPLICATE_DETECTED",
          source_file: sourceFile,
          report_id: report.report_id,
          summary: `Duplicate content flagged for ${sourceFile} (matches ${duplicateOf}).`
        });
      }
      this.audit.append({
        event_type: "INDEXED",
        source_file: sourceFile,
        report_id: report.report_id,
        summary: `Indexed ${sourceFile} as ${record.document_type} (${record.barcode ?? "no barcode"}).`
      });
    } else {
      lifecycle.transition("APPROVED" /* APPROVED */, "Passed QA (auto-promote disabled)");
      report.action = "PASSED_NOT_PROMOTED";
      report.index_record = record;
      finalizeCounts();
    }
    return report;
  }
  processBatch(items) {
    const startedAt = (/* @__PURE__ */ new Date()).toISOString();
    const batchId = randomUUID3();
    const reports = [];
    for (const item of items) {
      let report = this.processDocument(item);
      while (report.action === "RETRY") {
        report = this.processDocument(item, report.retry_count + 1);
      }
      reports.push(report);
    }
    const finishedAt = (/* @__PURE__ */ new Date()).toISOString();
    const total = reports.length;
    const passed = reports.filter((r) => r.quality_status === "PASS" /* PASS */).length;
    const failed = reports.filter((r) => r.quality_status === "FAIL" /* FAIL */).length;
    const quarantined = reports.filter((r) => r.quality_status === "QUARANTINE" /* QUARANTINE */).length;
    const manualReview = reports.filter((r) => r.quality_status === "MANUAL_REVIEW" /* MANUAL_REVIEW */).length;
    const indexed = reports.filter((r) => r.action === "INDEXED").length;
    const duplicates = reports.filter((r) => Boolean(r.duplicate_of)).length;
    const batch = {
      batch_id: batchId,
      total,
      passed,
      failed,
      quarantined,
      manual_review: manualReview,
      indexed,
      duplicates,
      pass_rate: total ? Math.round(passed / total * 1e4) / 1e4 : 0,
      started_at: startedAt,
      finished_at: finishedAt,
      reports
    };
    this.writeBatchReport(batch);
    this.audit.append({
      event_type: "BATCH_COMPLETED",
      batch_id: batchId,
      summary: `Batch completed: ${indexed} indexed, ${quarantined} quarantined, ${manualReview} manual review, ${duplicates} duplicates.`
    });
    return batch;
  }
  remediateDocument(params) {
    const sourceFile = String(params.file || "unknown");
    const text = params.text || "";
    const pageCount = Number(params.page_count || 1);
    const retryCount = Number(params.previous_retry_count || 0) + 1;
    const contentHash = sha256Text(text);
    const reviewer = params.reviewer?.trim() || "him_reviewer";
    const { status, quality_score, findings, metrics: normMetrics, metric_sources } = this.qa.evaluate(text, params.metrics, params.ocr_confidence);
    const detailedClass = this.classifier.classifyDetailed(text);
    let docType = detailedClass.document_type;
    let classConf = detailedClass.confidence;
    const overrideType = params.override_document_type?.trim().toUpperCase();
    if (overrideType && Object.values(DocumentType).includes(overrideType) && overrideType !== "UNKNOWN" /* UNKNOWN */) {
      docType = overrideType;
      classConf = 1;
    }
    const clinicalMetadata = this.classifier.extractClinicalMetadata(text);
    const patientId = params.override_patient_id?.trim() ? params.override_patient_id.trim().toUpperCase() : clinicalMetadata.patient_id?.value ?? null;
    const docDate = params.override_document_date?.trim() ? DocumentClassifier.normalizeDate(params.override_document_date.trim()) : clinicalMetadata.document_date?.value ?? null;
    const report = {
      report_id: randomUUID3(),
      source_file: sourceFile,
      quality_status: status,
      quality_score,
      findings: [...findings],
      metrics: normMetrics,
      metric_sources,
      classification: docType,
      classification_confidence: classConf,
      classification_alternatives: detailedClass.alternatives,
      classification_ambiguous: false,
      page_classifications: detailedClass.page_classifications,
      extracted_patient_id: patientId,
      extracted_date: docDate,
      clinical_metadata: clinicalMetadata,
      content_hash: contentHash,
      ocr_text_preview: text.slice(0, 500),
      index_record: null,
      retry_count: retryCount,
      action: "NONE",
      reviewer,
      review_notes: params.review_notes ?? null,
      reviewed_at: (/* @__PURE__ */ new Date()).toISOString(),
      created_at: (/* @__PURE__ */ new Date()).toISOString(),
      error_count: 0,
      warning_count: 0
    };
    const finalizeCounts = () => {
      report.error_count = countErrors(report.findings);
      report.warning_count = countWarnings(report.findings);
      return report;
    };
    if (status === "FAIL" /* FAIL */) {
      report.action = this.config.quarantine_on_fail ? "QUARANTINED" : "FAILED";
      report.quality_status = this.config.quarantine_on_fail ? "QUARANTINE" /* QUARANTINE */ : "FAIL" /* FAIL */;
      finalizeCounts();
      if (this.config.quarantine_on_fail) this.quarantine(sourceFile, report);
      this.audit.append({
        event_type: "REMEDIATED",
        actor: reviewer,
        source_file: sourceFile,
        report_id: report.report_id,
        summary: `Remediation attempt for ${sourceFile} still failed QA gates.`
      });
      return report;
    }
    const record = this.indexer.buildRecord({
      source_file: sourceFile,
      document_type: docType,
      classification_confidence: classConf,
      quality_status: status === "WARNING" /* WARNING */ ? "PASS" /* PASS */ : status,
      patient_id: patientId,
      document_date: docDate,
      ocr_confidence: normMetrics.ocr_confidence ?? 0,
      page_count: pageCount,
      extra_metadata: {
        remediated: true,
        remediated_at: (/* @__PURE__ */ new Date()).toISOString(),
        reviewer,
        review_notes: params.review_notes ?? null,
        manual_overrides: {
          patient_id: Boolean(params.override_patient_id?.trim()),
          document_type: Boolean(overrideType && overrideType !== "UNKNOWN" /* UNKNOWN */),
          document_date: Boolean(params.override_document_date?.trim())
        }
      }
    });
    record.content_hash = contentHash;
    record.quality_score = quality_score;
    record.clinical_metadata = clinicalMetadata;
    const validationErrors = this.indexer.validateForIndex(record);
    if (validationErrors.length > 0) {
      for (const msg of validationErrors) {
        report.findings.push({
          code: "INDEX_VALIDATION",
          message: msg,
          severity: "ERROR" /* ERROR */,
          metric: null,
          value: null,
          threshold: null,
          recommendation: "Provide missing required field before promoting."
        });
      }
      report.action = this.config.quarantine_on_fail ? "QUARANTINED" : "FAILED";
      report.quality_status = this.config.quarantine_on_fail ? "QUARANTINE" /* QUARANTINE */ : "FAIL" /* FAIL */;
      finalizeCounts();
      if (this.config.quarantine_on_fail) this.quarantine(sourceFile, report);
      return report;
    }
    report.action = this.config.promote_on_pass ? "INDEXED" : "PASSED_NOT_PROMOTED";
    report.quality_status = status === "WARNING" /* WARNING */ ? "WARNING" /* WARNING */ : "PASS" /* PASS */;
    report.index_record = record;
    finalizeCounts();
    if (this.config.promote_on_pass) {
      this.promote(sourceFile, report, record);
    }
    this.audit.append({
      event_type: "REMEDIATED",
      actor: reviewer,
      source_file: sourceFile,
      report_id: report.report_id,
      summary: `Remediated and indexed ${sourceFile} as ${record.document_type} (${record.barcode ?? "no barcode"}).`,
      details: { reviewer, notes: params.review_notes ?? null }
    });
    return report;
  }
  recordReviewDecision(params) {
    const stem = stemOf(params.file);
    const qPath = ensureInside(
      this.baseDir,
      path7.join(this.baseDir, this.config.quarantine_dir, `${stem}_qa.json`)
    );
    if (!fs7.existsSync(qPath)) return null;
    const existing = JSON.parse(fs7.readFileSync(qPath, "utf-8"));
    const reviewer = params.reviewer?.trim() || "him_reviewer";
    existing.reviewer = reviewer;
    existing.review_notes = params.notes?.trim() || null;
    existing.reviewed_at = (/* @__PURE__ */ new Date()).toISOString();
    if (params.decision === "REJECT") {
      existing.action = "REJECTED";
      existing.quality_status = "FAIL" /* FAIL */;
    } else {
      existing.action = "QUARANTINED";
      existing.quality_status = "QUARANTINE" /* QUARANTINE */;
      existing.findings.push({
        code: "REVIEW_RESCAN_REQUESTED",
        message: existing.review_notes || "Reviewer requested physical re-scan from originating unit.",
        severity: "WARNING" /* WARNING */,
        metric: null,
        value: null,
        threshold: null,
        recommendation: "Re-scan source paper at 300 DPI and re-upload."
      });
      existing.warning_count = countWarnings(existing.findings);
    }
    fs7.writeFileSync(qPath, JSON.stringify(existing, null, 2), "utf-8");
    this.audit.append({
      event_type: params.decision === "REJECT" ? "REVIEW_REJECTED" : "RESCAN_REQUESTED",
      actor: reviewer,
      source_file: existing.source_file,
      report_id: existing.report_id,
      summary: params.decision === "REJECT" ? `Rejected ${existing.source_file}` : `Requested re-scan for ${existing.source_file}`,
      details: { notes: existing.review_notes }
    });
    return existing;
  }
  isRetryable(findings) {
    return findings.some((f) => RETRY_CODES.has(f.code));
  }
  quarantine(sourceFile, report) {
    const qdir = ensureInside(this.baseDir, path7.join(this.baseDir, this.config.quarantine_dir));
    fs7.mkdirSync(qdir, { recursive: true });
    const out = ensureInside(qdir, path7.join(qdir, `${stemOf(sourceFile)}_qa.json`));
    fs7.writeFileSync(out, JSON.stringify(report, null, 2), "utf-8");
  }
  promote(sourceFile, report, record) {
    const idir = ensureInside(this.baseDir, path7.join(this.baseDir, this.config.indexed_dir));
    fs7.mkdirSync(idir, { recursive: true });
    const stem = stemOf(sourceFile);
    fs7.writeFileSync(
      ensureInside(idir, path7.join(idir, `${stem}_index.json`)),
      JSON.stringify(record, null, 2),
      "utf-8"
    );
    fs7.writeFileSync(
      ensureInside(idir, path7.join(idir, `${stem}_qa.json`)),
      JSON.stringify(report, null, 2),
      "utf-8"
    );
    this.versions.recordVersion(record, {
      reason: report.reviewer ? "REMEDIATION_PROMOTION" : "PIPELINE_PROMOTION",
      actor: report.reviewer ?? "system"
    });
    const staleQuarantine = ensureInside(
      this.baseDir,
      path7.join(this.baseDir, this.config.quarantine_dir, `${stem}_qa.json`)
    );
    if (fs7.existsSync(staleQuarantine)) {
      fs7.unlinkSync(staleQuarantine);
    }
  }
  writeBatchReport(batch) {
    const rdir = ensureInside(this.baseDir, path7.join(this.baseDir, this.config.reports_dir));
    fs7.mkdirSync(rdir, { recursive: true });
    const summary = {
      batch_id: batch.batch_id,
      total: batch.total,
      passed: batch.passed,
      failed: batch.failed,
      quarantined: batch.quarantined,
      manual_review: batch.manual_review,
      indexed: batch.indexed,
      duplicates: batch.duplicates,
      pass_rate: batch.pass_rate,
      started_at: batch.started_at,
      finished_at: batch.finished_at
    };
    fs7.writeFileSync(
      ensureInside(rdir, path7.join(rdir, `batch_${batch.batch_id}.json`)),
      JSON.stringify(batch, null, 2),
      "utf-8"
    );
    fs7.writeFileSync(
      ensureInside(rdir, path7.join(rdir, `batch_${batch.batch_id}_summary.json`)),
      JSON.stringify(summary, null, 2),
      "utf-8"
    );
  }
};
function readWorkspaceSnapshot(baseDir, config) {
  const cfg = config ?? createDefaultConfig();
  const audit = new AuditLogger(baseDir, cfg.audit_dir);
  const readJsonFiles = (dirName, filterFn) => {
    const full = path7.join(baseDir, dirName);
    if (!fs7.existsSync(full)) return [];
    const results = [];
    for (const file of fs7.readdirSync(full).sort()) {
      if (file.endsWith(".json") && filterFn(file)) {
        try {
          const raw = fs7.readFileSync(path7.join(full, file), "utf-8");
          results.push(JSON.parse(raw));
        } catch {
        }
      }
    }
    return results;
  };
  const indexedRecords = readJsonFiles(
    cfg.indexed_dir,
    (f) => f.endsWith("_index.json")
  );
  const indexedReports = readJsonFiles(
    cfg.indexed_dir,
    (f) => f.endsWith("_qa.json")
  );
  const quarantinedReports = readJsonFiles(
    cfg.quarantine_dir,
    (f) => f.endsWith("_qa.json")
  );
  const batchSummaries = readJsonFiles(
    cfg.reports_dir,
    (f) => f.endsWith("_summary.json")
  ).sort((a, b) => b.started_at.localeCompare(a.started_at));
  const batchReports = readJsonFiles(
    cfg.reports_dir,
    (f) => f.startsWith("batch_") && !f.endsWith("_summary.json")
  ).sort((a, b) => b.started_at.localeCompare(a.started_at));
  const auditEvents = audit.readRecent(100);
  return {
    indexedRecords,
    indexedReports,
    quarantinedReports,
    batchSummaries,
    latestBatch: batchReports[0] ?? null,
    auditEvents,
    config: cfg
  };
}

// src/chartscan/search.ts
import { randomUUID as randomUUID4 } from "node:crypto";
import fs8 from "node:fs";
import path8 from "node:path";
function buildSnippet(text, needle) {
  if (!text || !needle) return null;
  const idx = text.toLowerCase().indexOf(needle.toLowerCase());
  if (idx === -1) return null;
  const start = Math.max(0, idx - 32);
  const end = Math.min(text.length, idx + needle.length + 48);
  const prefix = start > 0 ? "\u2026" : "";
  const suffix = end < text.length ? "\u2026" : "";
  return `${prefix}${text.slice(start, end).replace(/\s+/g, " ").trim()}${suffix}`;
}
function searchDocuments(indexedReports, quarantinedReports, indexedRecords, params) {
  const recordByFile = /* @__PURE__ */ new Map();
  for (const rec of indexedRecords) {
    recordByFile.set(rec.source_file, rec);
  }
  const allReports = [...indexedReports, ...quarantinedReports];
  const q = (params.q ?? "").trim().toLowerCase();
  const mrn = (params.mrn ?? "").trim().toLowerCase();
  const barcode = (params.barcode ?? "").trim().toLowerCase();
  const docType = (params.document_type ?? "").trim().toUpperCase();
  const facility = (params.facility ?? "").trim().toLowerCase();
  const department = (params.department ?? "").trim().toLowerCase();
  const provider = (params.provider ?? "").trim().toLowerCase();
  const action = (params.action ?? "").trim().toUpperCase();
  const dateFrom = (params.date_from ?? "").trim();
  const dateTo = (params.date_to ?? "").trim();
  const matches = [];
  for (const r of allReports) {
    const rec = r.index_record ?? recordByFile.get(r.source_file) ?? null;
    const effectiveMrn = r.extracted_patient_id ?? rec?.patient_id ?? null;
    const effectiveDate = r.extracted_date ?? rec?.document_date ?? null;
    const effectiveBarcode = rec?.barcode ?? null;
    const meta = r.clinical_metadata ?? rec?.clinical_metadata;
    const docProvider = meta?.provider_name?.value ?? null;
    const docDept = meta?.department?.value ?? null;
    const docFacility = meta?.facility?.value ?? null;
    if (docType && docType !== "ALL" && r.classification !== docType) continue;
    if (action && action !== "ALL" && r.action !== action) continue;
    if (mrn && !(effectiveMrn ?? "").toLowerCase().includes(mrn)) continue;
    if (barcode && !(effectiveBarcode ?? "").toLowerCase().includes(barcode)) continue;
    if (facility && !(docFacility ?? "").toLowerCase().includes(facility)) continue;
    if (department && !(docDept ?? "").toLowerCase().includes(department)) continue;
    if (provider && !(docProvider ?? "").toLowerCase().includes(provider)) continue;
    if (dateFrom && (!effectiveDate || effectiveDate < dateFrom)) continue;
    if (dateTo && (!effectiveDate || effectiveDate > dateTo)) continue;
    let snippet = null;
    if (q) {
      const hay = [
        r.source_file,
        effectiveMrn ?? "",
        effectiveBarcode ?? "",
        r.classification,
        docProvider ?? "",
        docDept ?? "",
        docFacility ?? "",
        meta?.encounter_id?.value ?? "",
        r.ocr_text_preview ?? ""
      ].join(" ").toLowerCase();
      if (!hay.includes(q)) continue;
      snippet = buildSnippet(r.ocr_text_preview || "", q);
    }
    matches.push({
      id: r.report_id,
      source_file: r.source_file,
      action: r.action,
      quality_status: r.quality_status,
      document_type: r.classification,
      patient_id: effectiveMrn,
      document_date: effectiveDate,
      barcode: effectiveBarcode,
      ocr_confidence: r.metrics?.ocr_confidence ?? rec?.ocr_confidence ?? null,
      quality_score: r.quality_score ?? rec?.quality_score ?? null,
      provider: docProvider,
      department: docDept,
      facility: docFacility,
      created_at: r.created_at,
      match_snippet: snippet,
      report: r,
      index_record: rec
    });
  }
  const sort = params.sort ?? "newest";
  matches.sort((a, b) => {
    switch (sort) {
      case "oldest":
        return a.created_at.localeCompare(b.created_at);
      case "ocr_desc":
        return (b.ocr_confidence ?? -1) - (a.ocr_confidence ?? -1);
      case "file_asc":
        return a.source_file.localeCompare(b.source_file);
      default:
        return b.created_at.localeCompare(a.created_at);
    }
  });
  const limit = Math.min(100, Math.max(1, Number(params.limit) || 20));
  const total = matches.length;
  const totalPages = Math.max(1, Math.ceil(total / limit));
  const page = Math.min(totalPages, Math.max(1, Number(params.page) || 1));
  const start = (page - 1) * limit;
  return {
    total,
    page,
    limit,
    total_pages: totalPages,
    hits: matches.slice(start, start + limit)
  };
}
var SavedSearchStore = class {
  filePath;
  constructor(baseDir) {
    const dir = path8.join(baseDir, "config");
    fs8.mkdirSync(dir, { recursive: true });
    this.filePath = path8.join(dir, "saved_searches.json");
  }
  list() {
    if (!fs8.existsSync(this.filePath)) return [];
    try {
      return JSON.parse(fs8.readFileSync(this.filePath, "utf-8"));
    } catch {
      return [];
    }
  }
  add(name, query) {
    const list = this.list();
    const item = {
      id: randomUUID4(),
      name: name.trim(),
      query,
      created_at: (/* @__PURE__ */ new Date()).toISOString()
    };
    list.unshift(item);
    fs8.writeFileSync(this.filePath, JSON.stringify(list.slice(0, 50), null, 2), "utf-8");
    return item;
  }
  remove(id) {
    const list = this.list();
    const filtered = list.filter((s) => s.id !== id);
    if (filtered.length === list.length) return false;
    fs8.writeFileSync(this.filePath, JSON.stringify(filtered, null, 2), "utf-8");
    return true;
  }
};

// src/chartscan/security.ts
import fs9 from "node:fs";
import path9 from "node:path";
function securityHeaders(_req, res, next) {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
  res.setHeader("Permissions-Policy", "camera=(), microphone=(), geolocation=()");
  res.setHeader("X-DNS-Prefetch-Control", "off");
  next();
}
var SlidingWindowRateLimiter = class {
  constructor(opts) {
    this.opts = opts;
  }
  hits = /* @__PURE__ */ new Map();
  allow(clientKey, now = Date.now()) {
    const bucketKey = `${this.opts.keyPrefix}:${clientKey}`;
    const cutoff = now - this.opts.windowMs;
    const timestamps = (this.hits.get(bucketKey) ?? []).filter((t) => t > cutoff);
    if (timestamps.length >= this.opts.maxRequests) {
      const oldest = timestamps[0] ?? now;
      this.hits.set(bucketKey, timestamps);
      return {
        allowed: false,
        remaining: 0,
        resetMs: Math.max(0, oldest + this.opts.windowMs - now)
      };
    }
    timestamps.push(now);
    this.hits.set(bucketKey, timestamps);
    if (this.hits.size > 2e3) {
      for (const [k, list] of this.hits.entries()) {
        if (list.every((t) => t <= cutoff)) this.hits.delete(k);
      }
    }
    return {
      allowed: true,
      remaining: Math.max(0, this.opts.maxRequests - timestamps.length),
      resetMs: this.opts.windowMs
    };
  }
  middleware() {
    return (req, res, next) => {
      const ip = (typeof req.headers["x-forwarded-for"] === "string" ? req.headers["x-forwarded-for"].split(",")[0].trim() : "") || req.socket.remoteAddress || "unknown";
      const result = this.allow(ip);
      res.setHeader("X-RateLimit-Remaining", String(result.remaining));
      if (!result.allowed) {
        res.setHeader("Retry-After", String(Math.ceil(result.resetMs / 1e3)));
        res.status(429).json({
          error: "Too many requests. Please slow down and try again shortly."
        });
        return;
      }
      next();
    };
  }
};
var RuntimeMetrics = class {
  startedAt = Date.now();
  totalRequests = 0;
  apiRequests = 0;
  errorResponses = 0;
  middleware() {
    return (req, res, next) => {
      this.totalRequests += 1;
      if (req.path.startsWith("/api/")) {
        this.apiRequests += 1;
      }
      res.on("finish", () => {
        if (res.statusCode >= 500) {
          this.errorResponses += 1;
        }
      });
      next();
    };
  }
  snapshot(workspaceDir) {
    let workspaceWritable = false;
    try {
      fs9.mkdirSync(workspaceDir, { recursive: true });
      const probe = path9.join(workspaceDir, ".health_probe");
      fs9.writeFileSync(probe, "ok", "utf-8");
      fs9.unlinkSync(probe);
      workspaceWritable = true;
    } catch {
      workspaceWritable = false;
    }
    const mem = process.memoryUsage();
    return {
      status: workspaceWritable ? "ready" : "degraded",
      uptime_seconds: Math.floor((Date.now() - this.startedAt) / 1e3),
      node_version: process.version,
      workspace_writable: workspaceWritable,
      memory_rss_mb: Math.round(mem.rss / (1024 * 1024) * 10) / 10,
      memory_heap_used_mb: Math.round(mem.heapUsed / (1024 * 1024) * 10) / 10,
      requests_total: this.totalRequests,
      requests_api: this.apiRequests,
      responses_5xx: this.errorResponses,
      checked_at: (/* @__PURE__ */ new Date()).toISOString()
    };
  }
};

// src/server/createApp.ts
var SAFE_BATCH_ID = /^[a-f0-9-]{8,64}$/i;
var WORKSPACE_SUBDIRS = ["audit", "config", "inbox", "indexed", "quarantine", "reports"];
function isVercelRuntime() {
  return Boolean(process.env.VERCEL);
}
function resolveWorkspaceDir() {
  const override = process.env.CHARTSCAN_WORKSPACE_DIR?.trim();
  if (override) {
    return path10.resolve(override);
  }
  if (isVercelRuntime()) {
    return path10.join(os.tmpdir(), "chartscan_workspace");
  }
  return path10.resolve(process.cwd(), "demo_workspace");
}
function ensureWorkspaceReady(workspaceDir) {
  const seedDir = path10.resolve(process.cwd(), "demo_workspace");
  if (isVercelRuntime() && workspaceDir !== seedDir && fs10.existsSync(seedDir)) {
    const marker = path10.join(workspaceDir, ".seeded");
    if (!fs10.existsSync(marker)) {
      try {
        fs10.mkdirSync(workspaceDir, { recursive: true });
        fs10.cpSync(seedDir, workspaceDir, { recursive: true, force: false });
        fs10.writeFileSync(marker, (/* @__PURE__ */ new Date()).toISOString(), "utf-8");
      } catch {
      }
    }
  }
  for (const sub of WORKSPACE_SUBDIRS) {
    try {
      fs10.mkdirSync(path10.join(workspaceDir, sub), { recursive: true });
    } catch {
    }
  }
}
function toFiniteNumber(value, fallback, min, max) {
  const num = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(num)) return fallback;
  return Math.min(max, Math.max(min, num));
}
function normalizeDocumentInput(raw) {
  if (!raw || typeof raw !== "object") return null;
  const obj = raw;
  const file = typeof obj.file === "string" && obj.file.trim() ? path10.basename(obj.file.trim()) : typeof obj.source_file === "string" && obj.source_file.trim() ? path10.basename(obj.source_file.trim()) : "uploaded_document.txt";
  const metrics = {};
  if (obj.metrics && typeof obj.metrics === "object") {
    for (const [k, v] of Object.entries(obj.metrics)) {
      const n = Number(v);
      if (Number.isFinite(n)) metrics[k] = n;
    }
  }
  const ocrConfidence = obj.ocr_confidence !== void 0 && obj.ocr_confidence !== null && obj.ocr_confidence !== "" ? Number(obj.ocr_confidence) : void 0;
  return {
    file,
    text: typeof obj.text === "string" ? obj.text : "",
    metrics: Object.keys(metrics).length > 0 ? metrics : void 0,
    ocr_confidence: ocrConfidence !== void 0 && Number.isFinite(ocrConfidence) ? ocrConfidence : void 0,
    page_count: obj.page_count !== void 0 && Number.isFinite(Number(obj.page_count)) ? Math.max(1, Math.floor(Number(obj.page_count))) : 1
  };
}
function createChartScanApp(options) {
  const app2 = express();
  const WORKSPACE_DIR = options?.workspaceDir ?? resolveWorkspaceDir();
  const SAMPLE_DOCS_PATH = path10.resolve(process.cwd(), "demo", "sample_documents.json");
  const isEphemeral = isVercelRuntime() && !process.env.CHARTSCAN_WORKSPACE_DIR?.trim();
  const secureCookie = process.env.NODE_ENV === "production" || isVercelRuntime();
  ensureWorkspaceReady(WORKSPACE_DIR);
  let currentConfig = createDefaultConfig();
  const jobQueue = new ProcessingJobQueue(WORKSPACE_DIR);
  const ocrRegistry = new OCRProviderRegistry();
  const userStore = new UserStore(WORKSPACE_DIR);
  const runtimeMetrics = new RuntimeMetrics();
  const apiLimiter = new SlidingWindowRateLimiter({
    windowMs: 6e4,
    maxRequests: 240,
    keyPrefix: "api"
  });
  const loginLimiter = new SlidingWindowRateLimiter({
    windowMs: 15 * 6e4,
    maxRequests: 20,
    keyPrefix: "login"
  });
  const aiLimiter = new SlidingWindowRateLimiter({
    windowMs: 6e4,
    maxRequests: 30,
    keyPrefix: "ai"
  });
  app2.set("trust proxy", 1);
  app2.disable("x-powered-by");
  app2.use(securityHeaders);
  app2.use(runtimeMetrics.middleware());
  app2.use("/api/", apiLimiter.middleware());
  app2.use(express.json({ limit: isVercelRuntime() ? "4mb" : "35mb" }));
  app2.use(attachSession);
  app2.get("/api/health", (_req, res) => {
    res.json({
      status: "ok",
      product: currentConfig.product,
      brand: currentConfig.brand,
      runtime: isVercelRuntime() ? "vercel-serverless" : "node-server",
      workspace_mode: isEphemeral ? "ephemeral-tmp" : "local-fs",
      workspace: path10.basename(WORKSPACE_DIR)
    });
  });
  app2.get("/api/readiness", (_req, res) => {
    const snap = runtimeMetrics.snapshot(WORKSPACE_DIR);
    res.status(snap.status === "ready" ? 200 : 503).json(snap);
  });
  app2.get("/api/workspace", requirePermission("documents:read"), (_req, res) => {
    try {
      const snapshot = readWorkspaceSnapshot(WORKSPACE_DIR, currentConfig);
      res.json(snapshot);
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : "Failed to read workspace" });
    }
  });
  app2.get("/api/audit", requirePermission("audit:read"), (req, res) => {
    const limit = Math.min(500, Math.max(1, Number(req.query.limit) || 100));
    const logger = new AuditLogger(WORKSPACE_DIR, currentConfig.audit_dir);
    res.json({ events: logger.readRecent(limit) });
  });
  app2.get("/api/config", (_req, res) => {
    res.json(currentConfig);
  });
  app2.post("/api/config", requirePermission("config:write"), (req, res) => {
    const body = req.body ?? {};
    currentConfig = createDefaultConfig({
      ...currentConfig,
      min_sharpness: toFiniteNumber(body.min_sharpness, currentConfig.min_sharpness, 0, 100),
      min_contrast: toFiniteNumber(body.min_contrast, currentConfig.min_contrast, 0, 100),
      min_brightness: toFiniteNumber(body.min_brightness, currentConfig.min_brightness, 0, 100),
      max_brightness: toFiniteNumber(body.max_brightness, currentConfig.max_brightness, 0, 100),
      min_ocr_confidence: toFiniteNumber(body.min_ocr_confidence, currentConfig.min_ocr_confidence, 0, 100),
      max_skew_degrees: toFiniteNumber(body.max_skew_degrees, currentConfig.max_skew_degrees, 0, 45),
      min_page_coverage: toFiniteNumber(body.min_page_coverage, currentConfig.min_page_coverage, 0, 1),
      classification_confidence_threshold: toFiniteNumber(
        body.classification_confidence_threshold,
        currentConfig.classification_confidence_threshold,
        0,
        1
      ),
      ambiguity_margin: toFiniteNumber(body.ambiguity_margin, currentConfig.ambiguity_margin, 0, 0.5),
      max_auto_retry: Math.round(
        toFiniteNumber(body.max_auto_retry, currentConfig.max_auto_retry, 0, 10)
      ),
      require_patient_id: typeof body.require_patient_id === "boolean" ? body.require_patient_id : currentConfig.require_patient_id,
      require_document_date: typeof body.require_document_date === "boolean" ? body.require_document_date : currentConfig.require_document_date,
      require_document_type: typeof body.require_document_type === "boolean" ? body.require_document_type : currentConfig.require_document_type,
      auto_barcode_if_missing: typeof body.auto_barcode_if_missing === "boolean" ? body.auto_barcode_if_missing : currentConfig.auto_barcode_if_missing,
      flag_duplicate_content: typeof body.flag_duplicate_content === "boolean" ? body.flag_duplicate_content : currentConfig.flag_duplicate_content,
      manual_review_on_ambiguity: typeof body.manual_review_on_ambiguity === "boolean" ? body.manual_review_on_ambiguity : currentConfig.manual_review_on_ambiguity,
      quarantine_on_fail: typeof body.quarantine_on_fail === "boolean" ? body.quarantine_on_fail : currentConfig.quarantine_on_fail,
      promote_on_pass: typeof body.promote_on_pass === "boolean" ? body.promote_on_pass : currentConfig.promote_on_pass
    });
    const logger = new AuditLogger(WORKSPACE_DIR, currentConfig.audit_dir);
    logger.append({
      event_type: "CONFIG_UPDATED",
      summary: "Updated operational QA and indexing thresholds."
    });
    res.json(currentConfig);
  });
  app2.post("/api/config/reset", requirePermission("config:write"), (_req, res) => {
    currentConfig = createDefaultConfig();
    const logger = new AuditLogger(WORKSPACE_DIR, currentConfig.audit_dir);
    logger.append({
      event_type: "CONFIG_UPDATED",
      summary: "Reset operational thresholds to defaults."
    });
    res.json(currentConfig);
  });
  app2.get("/api/demo-items", (_req, res) => {
    let sampleDocuments = [];
    if (fs10.existsSync(SAMPLE_DOCS_PATH)) {
      try {
        sampleDocuments = JSON.parse(fs10.readFileSync(SAMPLE_DOCS_PATH, "utf-8"));
      } catch {
        sampleDocuments = [];
      }
    }
    res.json({ demoItems: DEMO_ITEMS, sampleDocuments });
  });
  app2.post("/api/demo", requirePermission("documents:ingest"), (_req, res) => {
    const pipeline = new ChartScanPipeline(currentConfig, WORKSPACE_DIR);
    const batch = pipeline.processBatch(DEMO_ITEMS);
    const snapshot = readWorkspaceSnapshot(WORKSPACE_DIR, currentConfig);
    res.json({ batch, snapshot });
  });
  app2.post("/api/process", requirePermission("documents:ingest"), (req, res) => {
    const item = normalizeDocumentInput(req.body);
    if (!item) {
      res.status(400).json({ error: "Invalid document payload" });
      return;
    }
    const pipeline = new ChartScanPipeline(currentConfig, WORKSPACE_DIR);
    const batch = pipeline.processBatch([item]);
    const report = batch.reports[0];
    const snapshot = readWorkspaceSnapshot(WORKSPACE_DIR, currentConfig);
    res.json({ report, batch, snapshot });
  });
  app2.post("/api/batch", requirePermission("documents:ingest"), (req, res) => {
    const rawItems = Array.isArray(req.body) ? req.body : req.body?.items;
    if (!Array.isArray(rawItems) || rawItems.length === 0) {
      res.status(400).json({ error: "Expected a non-empty array of documents" });
      return;
    }
    const items = rawItems.map(normalizeDocumentInput).filter((item) => item !== null);
    if (items.length === 0) {
      res.status(400).json({ error: "No valid documents found in batch payload" });
      return;
    }
    const pipeline = new ChartScanPipeline(currentConfig, WORKSPACE_DIR);
    const batch = pipeline.processBatch(items);
    const snapshot = readWorkspaceSnapshot(WORKSPACE_DIR, currentConfig);
    res.json({ batch, snapshot });
  });
  app2.post("/api/remediate", requirePermission("documents:review"), (req, res) => {
    const body = req.body ?? {};
    const explicitFile = typeof body.file === "string" && body.file.trim() ? path10.basename(body.file.trim()) : typeof body.source_file === "string" && body.source_file.trim() ? path10.basename(body.source_file.trim()) : null;
    if (!explicitFile) {
      res.status(400).json({ error: "Remediation requires a source file name" });
      return;
    }
    const normalized = normalizeDocumentInput({ ...body, file: explicitFile });
    if (!normalized || !normalized.file) {
      res.status(400).json({ error: "Invalid remediation payload" });
      return;
    }
    const pipeline = new ChartScanPipeline(currentConfig, WORKSPACE_DIR);
    const report = pipeline.remediateDocument({
      file: normalized.file,
      text: normalized.text ?? "",
      metrics: normalized.metrics,
      ocr_confidence: normalized.ocr_confidence,
      page_count: normalized.page_count,
      previous_retry_count: typeof body.previous_retry_count === "number" ? body.previous_retry_count : 0,
      override_patient_id: typeof body.override_patient_id === "string" ? body.override_patient_id : null,
      override_document_type: typeof body.override_document_type === "string" ? body.override_document_type : null,
      override_document_date: typeof body.override_document_date === "string" ? body.override_document_date : null,
      reviewer: typeof body.reviewer === "string" ? body.reviewer : null,
      review_notes: typeof body.review_notes === "string" ? body.review_notes : null
    });
    const snapshot = readWorkspaceSnapshot(WORKSPACE_DIR, currentConfig);
    res.json({ report, snapshot });
  });
  app2.post("/api/review", requirePermission("documents:review"), (req, res) => {
    const body = req.body ?? {};
    const file = typeof body.file === "string" && body.file.trim() ? path10.basename(body.file.trim()) : null;
    const decision = body.decision === "REJECT" || body.decision === "RESCAN" ? body.decision : null;
    if (!file || !decision) {
      res.status(400).json({ error: "Expected file and decision (REJECT or RESCAN)" });
      return;
    }
    const pipeline = new ChartScanPipeline(currentConfig, WORKSPACE_DIR);
    const updated = pipeline.recordReviewDecision({
      file,
      decision,
      reviewer: typeof body.reviewer === "string" ? body.reviewer : null,
      notes: typeof body.notes === "string" ? body.notes : null
    });
    if (!updated) {
      res.status(404).json({ error: "Quarantined document not found" });
      return;
    }
    const snapshot = readWorkspaceSnapshot(WORKSPACE_DIR, currentConfig);
    res.json({ report: updated, snapshot });
  });
  app2.get("/api/export/indexed.csv", requirePermission("documents:export"), (req, res) => {
    const redactRequested = req.query.redact === "true" || req.query.redact === "1";
    const canExportPhi = !isAuthRequired() || (req.chartscanUser ? ROLE_PERMISSIONS[req.chartscanUser.role].includes("documents:export_phi") : false);
    const redact = redactRequested || !canExportPhi;
    const snapshot = readWorkspaceSnapshot(WORKSPACE_DIR, currentConfig);
    const csv = buildIndexedCsv(snapshot.indexedRecords, redact);
    const logger = new AuditLogger(WORKSPACE_DIR, currentConfig.audit_dir);
    logger.append({
      event_type: "EXPORT_GENERATED",
      actor: req.chartscanUser?.username ?? "system",
      summary: `Exported ${snapshot.indexedRecords.length} indexed records as CSV (PHI redacted: ${redact}).`
    });
    res.setHeader("Content-Type", "text/csv; charset=utf-8");
    res.setHeader(
      "Content-Disposition",
      `attachment; filename="chartscan_indexed${redact ? "_redacted" : ""}.csv"`
    );
    res.send(csv);
  });
  app2.get("/api/export/quarantine.csv", requirePermission("documents:export"), (req, res) => {
    const redact = req.query.redact === "true" || req.query.redact === "1";
    const snapshot = readWorkspaceSnapshot(WORKSPACE_DIR, currentConfig);
    const csv = buildQuarantineCsv(snapshot.quarantinedReports, redact);
    const logger = new AuditLogger(WORKSPACE_DIR, currentConfig.audit_dir);
    logger.append({
      event_type: "EXPORT_GENERATED",
      actor: req.chartscanUser?.username ?? "system",
      summary: `Exported ${snapshot.quarantinedReports.length} quarantined reports as CSV (PHI redacted: ${redact}).`
    });
    res.setHeader("Content-Type", "text/csv; charset=utf-8");
    res.setHeader(
      "Content-Disposition",
      `attachment; filename="chartscan_quarantine${redact ? "_redacted" : ""}.csv"`
    );
    res.send(csv);
  });
  app2.get("/api/export/audit.csv", requirePermission("audit:read"), (_req, res) => {
    const logger = new AuditLogger(WORKSPACE_DIR, currentConfig.audit_dir);
    const events = logger.readRecent(500);
    const csv = buildAuditCsv(events);
    res.setHeader("Content-Type", "text/csv; charset=utf-8");
    res.setHeader("Content-Disposition", 'attachment; filename="chartscan_audit_log.csv"');
    res.send(csv);
  });
  app2.get("/api/export/audit.json", requirePermission("audit:read"), (_req, res) => {
    const logger = new AuditLogger(WORKSPACE_DIR, currentConfig.audit_dir);
    const events = logger.readRecent(500);
    res.setHeader("Content-Type", "application/json; charset=utf-8");
    res.setHeader("Content-Disposition", 'attachment; filename="chartscan_audit_log.json"');
    res.json({ exported_at: (/* @__PURE__ */ new Date()).toISOString(), count: events.length, events });
  });
  app2.get("/api/export/batch/:batchId.csv", requirePermission("documents:export"), (req, res) => {
    const batchId = req.params.batchId;
    if (!SAFE_BATCH_ID.test(batchId)) {
      res.status(400).json({ error: "Invalid batch ID" });
      return;
    }
    const reportsRoot = path10.resolve(WORKSPACE_DIR, currentConfig.reports_dir);
    const reportPath = path10.resolve(reportsRoot, `batch_${batchId}.json`);
    if (!reportPath.startsWith(reportsRoot + path10.sep) || !fs10.existsSync(reportPath)) {
      res.status(404).json({ error: "Batch report not found" });
      return;
    }
    const redact = req.query.redact === "true" || req.query.redact === "1";
    const batchData = JSON.parse(fs10.readFileSync(reportPath, "utf-8"));
    const csv = buildBatchCsv(batchData, redact);
    res.setHeader("Content-Type", "text/csv; charset=utf-8");
    res.setHeader(
      "Content-Disposition",
      `attachment; filename="batch_${batchId}${redact ? "_redacted" : ""}.csv"`
    );
    res.send(csv);
  });
  app2.get("/api/search", (req, res) => {
    const snapshot = readWorkspaceSnapshot(WORKSPACE_DIR, currentConfig);
    const sortRaw = String(req.query.sort ?? "newest");
    const sort = sortRaw === "oldest" || sortRaw === "ocr_desc" || sortRaw === "file_asc" ? sortRaw : "newest";
    const result = searchDocuments(
      snapshot.indexedReports,
      snapshot.quarantinedReports,
      snapshot.indexedRecords,
      {
        q: typeof req.query.q === "string" ? req.query.q : void 0,
        document_type: typeof req.query.type === "string" ? req.query.type : void 0,
        mrn: typeof req.query.mrn === "string" ? req.query.mrn : void 0,
        barcode: typeof req.query.barcode === "string" ? req.query.barcode : void 0,
        facility: typeof req.query.facility === "string" ? req.query.facility : void 0,
        department: typeof req.query.department === "string" ? req.query.department : void 0,
        provider: typeof req.query.provider === "string" ? req.query.provider : void 0,
        action: typeof req.query.action === "string" ? req.query.action : void 0,
        date_from: typeof req.query.date_from === "string" ? req.query.date_from : void 0,
        date_to: typeof req.query.date_to === "string" ? req.query.date_to : void 0,
        sort,
        page: Number(req.query.page) || 1,
        limit: Number(req.query.limit) || 20
      }
    );
    res.json(result);
  });
  app2.get("/api/saved-searches", (_req, res) => {
    const store = new SavedSearchStore(WORKSPACE_DIR);
    res.json({ savedSearches: store.list() });
  });
  app2.post("/api/saved-searches", (req, res) => {
    const body = req.body ?? {};
    const name = typeof body.name === "string" ? body.name.trim() : "";
    if (!name) {
      res.status(400).json({ error: "Saved search requires a name" });
      return;
    }
    const query = body.query && typeof body.query === "object" ? body.query : {};
    const store = new SavedSearchStore(WORKSPACE_DIR);
    const created = store.add(name, query);
    res.status(201).json({ savedSearch: created, savedSearches: store.list() });
  });
  app2.delete("/api/saved-searches/:id", (req, res) => {
    const store = new SavedSearchStore(WORKSPACE_DIR);
    const ok = store.remove(req.params.id);
    if (!ok) {
      res.status(404).json({ error: "Saved search not found" });
      return;
    }
    res.json({ deleted: true, savedSearches: store.list() });
  });
  app2.get("/api/analytics", (_req, res) => {
    const snapshot = readWorkspaceSnapshot(WORKSPACE_DIR, currentConfig);
    const analytics = computeWorkspaceAnalytics({
      indexedRecords: snapshot.indexedRecords,
      indexedReports: snapshot.indexedReports,
      quarantinedReports: snapshot.quarantinedReports,
      batchSummaries: snapshot.batchSummaries
    });
    res.json(analytics);
  });
  app2.get("/api/ocr/providers", (_req, res) => {
    res.json({ providers: ocrRegistry.listStatus() });
  });
  app2.post("/api/ingest/file", requirePermission("documents:ingest"), async (req, res) => {
    const body = req.body ?? {};
    const fileName = typeof body.file_name === "string" ? body.file_name.trim() : "";
    const contentBase64 = typeof body.content_base64 === "string" ? body.content_base64 : "";
    const autoProcess = body.auto_process !== false;
    if (!fileName || !contentBase64) {
      res.status(400).json({ error: "Expected file_name and content_base64" });
      return;
    }
    let buffer;
    try {
      buffer = Buffer.from(contentBase64, "base64");
    } catch {
      res.status(400).json({ error: "Invalid base64 payload" });
      return;
    }
    const snapshotBefore = readWorkspaceSnapshot(WORKSPACE_DIR, currentConfig);
    const knownHashes = new Set(
      [...snapshotBefore.indexedReports, ...snapshotBefore.quarantinedReports].map((r) => r.content_hash).filter((h) => Boolean(h))
    );
    const validation = validateUploadBuffer({
      fileName,
      buffer,
      knownHashes
    });
    const logger = new AuditLogger(WORKSPACE_DIR, currentConfig.audit_dir);
    if (!validation.valid) {
      logger.append({
        event_type: "DOCUMENT_INGESTED",
        actor: req.chartscanUser?.username ?? "system",
        source_file: validation.file_name,
        summary: `Rejected invalid upload (${validation.issues.join(" ")})`
      });
      res.status(400).json({ validation, ocr: null, report: null });
      return;
    }
    const ocr = await ocrRegistry.extractWithFallback({
      fileName: validation.file_name,
      contentType: validation.content_type,
      buffer
    });
    if (!autoProcess || ocr.status !== "ok") {
      logger.append({
        event_type: "DOCUMENT_INGESTED",
        actor: req.chartscanUser?.username ?? "system",
        source_file: validation.file_name,
        summary: `Validated ${validation.detected_format.toUpperCase()} (${validation.size_bytes} bytes, SHA-256 ${validation.sha256.slice(0, 12)}). OCR status: ${ocr.status}.`
      });
      res.json({ validation, ocr, report: null, snapshot: snapshotBefore });
      return;
    }
    let items = [];
    if (validation.detected_format === "json") {
      try {
        const parsed = JSON.parse(ocr.text);
        const list = Array.isArray(parsed) ? parsed : [parsed];
        items = list.map(normalizeDocumentInput).filter((item) => item !== null);
      } catch {
        res.status(400).json({ error: "JSON document array could not be normalized" });
        return;
      }
    } else {
      items = [
        {
          file: validation.file_name,
          text: ocr.text,
          metrics: ocr.metrics ?? void 0,
          ocr_confidence: ocr.ocr_confidence ?? void 0,
          page_count: validation.page_count ?? 1
        }
      ];
    }
    const pipeline = new ChartScanPipeline(currentConfig, WORKSPACE_DIR);
    const batch = pipeline.processBatch(items);
    const snapshot = readWorkspaceSnapshot(WORKSPACE_DIR, currentConfig);
    res.json({
      validation,
      ocr,
      report: batch.reports[0] ?? null,
      batch,
      snapshot
    });
  });
  app2.get("/api/jobs", requirePermission("documents:read"), (_req, res) => {
    res.json({ jobs: jobQueue.list() });
  });
  app2.get("/api/jobs/:jobId", requirePermission("documents:read"), (req, res) => {
    const job = jobQueue.get(req.params.jobId);
    if (!job) {
      res.status(404).json({ error: "Job not found" });
      return;
    }
    res.json({ job });
  });
  app2.post("/api/jobs/batch", requirePermission("documents:ingest"), (req, res) => {
    const rawItems = Array.isArray(req.body) ? req.body : req.body?.items;
    const label = typeof req.body?.label === "string" ? req.body.label.trim() : "";
    if (!Array.isArray(rawItems) || rawItems.length === 0) {
      res.status(400).json({ error: "Expected a non-empty items array" });
      return;
    }
    const items = rawItems.map(normalizeDocumentInput).filter((item) => item !== null);
    if (items.length === 0) {
      res.status(400).json({ error: "No valid documents in batch job" });
      return;
    }
    const job = jobQueue.enqueueBatch({
      label: label || `Background batch (${items.length} docs)`,
      items,
      createdBy: req.chartscanUser?.username ?? "system",
      runner: (docs) => {
        const pipeline = new ChartScanPipeline(currentConfig, WORKSPACE_DIR);
        return pipeline.processBatch(docs);
      }
    });
    const logger = new AuditLogger(WORKSPACE_DIR, currentConfig.audit_dir);
    logger.append({
      event_type: "JOB_EVENT",
      actor: req.chartscanUser?.username ?? "system",
      summary: `Queued background batch job ${job.job_id.slice(0, 8)} (${items.length} docs).`
    });
    res.status(202).json({ job });
  });
  app2.post("/api/jobs/:jobId/cancel", requirePermission("jobs:manage"), (req, res) => {
    const job = jobQueue.cancel(req.params.jobId);
    if (!job) {
      res.status(404).json({ error: "Job not found" });
      return;
    }
    const logger = new AuditLogger(WORKSPACE_DIR, currentConfig.audit_dir);
    logger.append({
      event_type: "JOB_EVENT",
      actor: req.chartscanUser?.username ?? "system",
      summary: `Cancelled job ${job.job_id.slice(0, 8)}.`
    });
    res.json({ job });
  });
  app2.get("/api/auth/me", (req, res) => {
    const user = req.chartscanUser ? userStore.findById(req.chartscanUser.user_id) : null;
    res.json({
      auth_required: isAuthRequired(),
      setup_required: userStore.count() === 0,
      user: user ? {
        user_id: user.user_id,
        username: user.username,
        display_name: user.display_name,
        role: user.role,
        permissions: ROLE_PERMISSIONS[user.role]
      } : null
    });
  });
  app2.post("/api/auth/setup", (req, res) => {
    if (userStore.count() > 0) {
      res.status(409).json({ error: "Initial administrator account already exists." });
      return;
    }
    const body = req.body ?? {};
    const username = typeof body.username === "string" ? body.username : "";
    const password = typeof body.password === "string" ? body.password : "";
    const display_name = typeof body.display_name === "string" ? body.display_name : void 0;
    try {
      const created = userStore.createUser({ username, display_name, password, role: "ADMIN" });
      const token = signSessionToken({
        user_id: created.user_id,
        username: created.username,
        role: created.role,
        exp: Date.now() + 8 * 60 * 60 * 1e3
      });
      res.cookie(SESSION_COOKIE_NAME, token, {
        httpOnly: true,
        sameSite: "lax",
        secure: secureCookie,
        maxAge: 8 * 60 * 60 * 1e3
      });
      const logger = new AuditLogger(WORKSPACE_DIR, currentConfig.audit_dir);
      logger.append({
        event_type: "AUTH_EVENT",
        actor: created.username,
        summary: "Bootstrapped initial ADMIN account."
      });
      res.status(201).json({ user: created });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : "Failed to create admin" });
    }
  });
  app2.post("/api/auth/login", loginLimiter.middleware(), (req, res) => {
    const body = req.body ?? {};
    const username = typeof body.username === "string" ? body.username : "";
    const password = typeof body.password === "string" ? body.password : "";
    const user = userStore.findByUsername(username);
    if (!user || !verifyPassword(password, user.salt_hex, user.password_hash_hex)) {
      res.status(401).json({ error: "Invalid username or password." });
      return;
    }
    const token = signSessionToken({
      user_id: user.user_id,
      username: user.username,
      role: user.role,
      exp: Date.now() + 8 * 60 * 60 * 1e3
    });
    res.cookie(SESSION_COOKIE_NAME, token, {
      httpOnly: true,
      sameSite: "lax",
      secure: secureCookie,
      maxAge: 8 * 60 * 60 * 1e3
    });
    const logger = new AuditLogger(WORKSPACE_DIR, currentConfig.audit_dir);
    logger.append({
      event_type: "AUTH_EVENT",
      actor: user.username,
      summary: `User signed in (${user.role}).`
    });
    res.json({
      user: {
        user_id: user.user_id,
        username: user.username,
        display_name: user.display_name,
        role: user.role,
        permissions: ROLE_PERMISSIONS[user.role]
      }
    });
  });
  app2.post("/api/auth/logout", (req, res) => {
    res.clearCookie(SESSION_COOKIE_NAME);
    if (req.chartscanUser) {
      const logger = new AuditLogger(WORKSPACE_DIR, currentConfig.audit_dir);
      logger.append({
        event_type: "AUTH_EVENT",
        actor: req.chartscanUser.username,
        summary: "User signed out."
      });
    }
    res.json({ ok: true });
  });
  app2.get("/api/rbac/roles", (_req, res) => {
    res.json({ roles: ROLE_PERMISSIONS });
  });
  app2.get("/api/users", requirePermission("users:manage"), (_req, res) => {
    res.json({ users: userStore.listPublic() });
  });
  app2.post("/api/users", requirePermission("users:manage"), (req, res) => {
    const body = req.body ?? {};
    try {
      const created = userStore.createUser({
        username: typeof body.username === "string" ? body.username : "",
        display_name: typeof body.display_name === "string" ? body.display_name : void 0,
        password: typeof body.password === "string" ? body.password : "",
        role: typeof body.role === "string" ? body.role : "VIEWER"
      });
      const logger = new AuditLogger(WORKSPACE_DIR, currentConfig.audit_dir);
      logger.append({
        event_type: "AUTH_EVENT",
        actor: req.chartscanUser?.username ?? "system",
        summary: `Created user ${created.username} (${created.role}).`
      });
      res.status(201).json({ user: created });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : "Failed to create user" });
    }
  });
  app2.get("/api/integrations", (_req, res) => {
    res.json({ integrations: getIntegrationCapabilities() });
  });
  app2.get("/api/fhir/document-reference/:recordId", requirePermission("documents:read"), (req, res) => {
    const snapshot = readWorkspaceSnapshot(WORKSPACE_DIR, currentConfig);
    const rec = snapshot.indexedRecords.find((r) => r.record_id === req.params.recordId);
    if (!rec) {
      res.status(404).json({ error: "Indexed record not found" });
      return;
    }
    res.json(toFhirDocumentReference(rec));
  });
  app2.get("/api/hl7/mdm/:recordId", requirePermission("documents:read"), (req, res) => {
    const snapshot = readWorkspaceSnapshot(WORKSPACE_DIR, currentConfig);
    const rec = snapshot.indexedRecords.find((r) => r.record_id === req.params.recordId);
    if (!rec) {
      res.status(404).json({ error: "Indexed record not found" });
      return;
    }
    res.setHeader("Content-Type", "text/plain; charset=utf-8");
    res.send(toHl7MdmMessage(rec).replace(/\r/g, "\n"));
  });
  app2.get("/api/storage/status", (_req, res) => {
    res.json(getStorageBackendStatus());
  });
  app2.get("/api/index-versions", requirePermission("documents:read"), (req, res) => {
    const repo = new LocalJsonVersionRepository(WORKSPACE_DIR);
    const sourceFile = typeof req.query.source_file === "string" ? req.query.source_file : void 0;
    res.json({ backend: repo.backend, versions: repo.listVersions(sourceFile) });
  });
  app2.get("/api/ai/status", (_req, res) => {
    res.json(getAIUsageStats());
  });
  app2.post("/api/ai/analyze", aiLimiter.middleware(), requirePermission("documents:read"), async (req, res) => {
    const body = req.body ?? {};
    const sourceFile = typeof body.source_file === "string" ? path10.basename(body.source_file.trim()) : "document.txt";
    const text = typeof body.text === "string" ? body.text : "";
    if (!text.trim()) {
      res.status(400).json({ error: "Text is required for AI-assisted analysis." });
      return;
    }
    try {
      const analysis = await analyzeDocumentWithAI({ sourceFile, text });
      const logger = new AuditLogger(WORKSPACE_DIR, currentConfig.audit_dir);
      logger.append({
        event_type: "AI_ASSISTED_ANALYSIS",
        actor: req.chartscanUser?.username ?? "system",
        source_file: sourceFile,
        summary: `Advisory AI analysis (${analysis.model}, ${analysis.prompt_version}) suggested ${analysis.suggested_document_type}.`
      });
      res.json({ analysis });
    } catch (err) {
      const message = err instanceof Error ? err.message : "AI analysis failed.";
      const status = message.includes("GEMINI_API_KEY") ? 503 : 502;
      res.status(status).json({ error: message });
    }
  });
  app2.get("/api/webhooks", requirePermission("config:write"), (_req, res) => {
    const store = new WebhookStore(WORKSPACE_DIR);
    res.json({
      supported_events: SUPPORTED_WEBHOOK_EVENTS,
      webhooks: store.listPublic()
    });
  });
  app2.post("/api/webhooks", requirePermission("config:write"), (req, res) => {
    const body = req.body ?? {};
    const store = new WebhookStore(WORKSPACE_DIR);
    try {
      const created = store.add({
        name: typeof body.name === "string" ? body.name : "",
        url: typeof body.url === "string" ? body.url : "",
        events: Array.isArray(body.events) ? body.events.filter((x) => typeof x === "string") : [],
        signing_secret: typeof body.signing_secret === "string" ? body.signing_secret : void 0
      });
      const logger = new AuditLogger(WORKSPACE_DIR, currentConfig.audit_dir);
      logger.append({
        event_type: "WEBHOOK_DISPATCHED",
        actor: req.chartscanUser?.username ?? "system",
        summary: `Registered webhook "${created.name}" for events: ${created.events.join(", ")}.`
      });
      res.status(201).json({ webhook: created, webhooks: store.listPublic() });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : "Invalid webhook payload" });
    }
  });
  app2.delete("/api/webhooks/:id", requirePermission("config:write"), (req, res) => {
    const store = new WebhookStore(WORKSPACE_DIR);
    const ok = store.remove(req.params.id);
    if (!ok) {
      res.status(404).json({ error: "Webhook not found" });
      return;
    }
    res.json({ deleted: true, webhooks: store.listPublic() });
  });
  app2.post("/api/webhooks/test", requirePermission("config:write"), async (req, res) => {
    const event = typeof req.body?.event === "string" ? req.body.event : "document.indexed";
    const store = new WebhookStore(WORKSPACE_DIR);
    const deliveries = await store.dispatch(event, {
      test: true,
      message: "CHARTSCAN QA webhook connectivity check"
    });
    const logger = new AuditLogger(WORKSPACE_DIR, currentConfig.audit_dir);
    logger.append({
      event_type: "WEBHOOK_DISPATCHED",
      actor: req.chartscanUser?.username ?? "system",
      summary: `Dispatched test webhook event "${event}" to ${deliveries.length} subscriber(s).`
    });
    res.json({ event, deliveries });
  });
  app2.get("/api/backups", requirePermission("audit:read"), (_req, res) => {
    res.json({ backups: listWorkspaceBackups(WORKSPACE_DIR) });
  });
  app2.post("/api/backups", requirePermission("config:write"), (req, res) => {
    const snapshot = readWorkspaceSnapshot(WORKSPACE_DIR, currentConfig);
    const manifest = createWorkspaceBackup({
      workspaceDir: WORKSPACE_DIR,
      indexedRecords: snapshot.indexedRecords,
      indexedReports: snapshot.indexedReports,
      quarantinedReports: snapshot.quarantinedReports,
      batchSummaries: snapshot.batchSummaries,
      auditEvents: snapshot.auditEvents
    });
    const logger = new AuditLogger(WORKSPACE_DIR, currentConfig.audit_dir);
    logger.append({
      event_type: "EXPORT_GENERATED",
      actor: req.chartscanUser?.username ?? "system",
      summary: `Created checksummed workspace backup ${manifest.backup_file} (SHA-256 ${manifest.sha256.slice(0, 12)}).`
    });
    res.status(201).json({ backup: manifest, backups: listWorkspaceBackups(WORKSPACE_DIR) });
  });
  app2.get("/api/backups/:file/verify", requirePermission("audit:read"), (req, res) => {
    const result = verifyWorkspaceBackup(WORKSPACE_DIR, req.params.file);
    res.status(result.valid ? 200 : result.error === "Backup file not found." ? 404 : 400).json(result);
  });
  app2.get("/api/reports/:batchId", (req, res) => {
    const batchId = req.params.batchId;
    if (!SAFE_BATCH_ID.test(batchId)) {
      res.status(400).json({ error: "Invalid batch ID" });
      return;
    }
    const reportsRoot = path10.resolve(WORKSPACE_DIR, currentConfig.reports_dir);
    const reportPath = path10.resolve(reportsRoot, `batch_${batchId}.json`);
    if (!reportPath.startsWith(reportsRoot + path10.sep) || !fs10.existsSync(reportPath)) {
      res.status(404).json({ error: "Batch report not found" });
      return;
    }
    const data = JSON.parse(fs10.readFileSync(reportPath, "utf-8"));
    res.json(data);
  });
  app2.use("/api", (_req, res) => {
    res.status(404).json({ error: "API route not found" });
  });
  return app2;
}

// src/server/vercelHandler.ts
var app = createChartScanApp();
function restoreRewrittenApiUrl(req) {
  const rawUrl = req.url ?? "/";
  if (!rawUrl.includes("__chartscan_path=")) return;
  try {
    const parsed = new URL(rawUrl, "http://localhost");
    const matchedPath = parsed.searchParams.get("__chartscan_path");
    if (!matchedPath) return;
    parsed.searchParams.delete("__chartscan_path");
    const normalized = matchedPath.startsWith("/") ? matchedPath : `/${matchedPath}`;
    const rest = parsed.searchParams.toString();
    req.url = `/api${normalized}${rest ? `?${rest}` : ""}`;
  } catch {
  }
}
function handler(req, res) {
  restoreRewrittenApiUrl(req);
  return app(req, res);
}
export {
  handler as default
};
