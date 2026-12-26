/**
 * CHARTSCAN QA — Phase 7 Enterprise Integrations
 * - Signed outbound Webhook registry & dispatcher (HMAC-SHA256, public HTTPS/HTTP validation).
 * - Standards-aligned HL7 v2 MDM^T02 message formatter (offline preview — no live MLLP socket).
 * - S3-compatible object storage readiness check (no fabricated credentials or mock buckets).
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { IndexRecord } from './models';

export interface WebhookSubscription {
  id: string;
  name: string;
  url: string;
  events: string[];
  secret_hash?: string;
  has_secret: boolean;
  enabled: boolean;
  created_at: string;
}

interface StoredWebhook extends WebhookSubscription {
  signing_secret?: string;
}

export interface WebhookDeliveryResult {
  webhook_id: string;
  url: string;
  ok: boolean;
  status_code: number | null;
  error: string | null;
  delivered_at: string;
}

export const SUPPORTED_WEBHOOK_EVENTS = [
  'document.indexed',
  'document.quarantined',
  'document.remediated',
  'batch.completed',
] as const;

const PRIVATE_HOST_RE =
  /^(localhost|127\.\d+\.\d+\.\d+|0\.0\.0\.0|10\.\d+\.\d+\.\d+|192\.168\.\d+\.\d+|172\.(1[6-9]|2\d|3[0-1])\.\d+\.\d+|169\.254\.\d+\.\d+|\[::1\])$/i;

export function validateWebhookUrl(rawUrl: string): URL {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    throw new Error('Invalid webhook URL format.');
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throw new Error('Webhook URL must use http:// or https://.');
  }
  if (PRIVATE_HOST_RE.test(parsed.hostname)) {
    throw new Error('Webhook URL cannot target localhost or private network addresses.');
  }
  return parsed;
}

export function signWebhookPayload(payloadJson: string, secret: string): string {
  return `sha256=${crypto.createHmac('sha256', secret).update(payloadJson).digest('hex')}`;
}

export class WebhookStore {
  private readonly filePath: string;
  private readonly configDir: string;

  constructor(workspaceDir: string) {
    this.configDir = path.resolve(workspaceDir, 'config');
    this.filePath = path.join(this.configDir, 'webhooks.json');
  }

  private readAll(): StoredWebhook[] {
    if (!fs.existsSync(this.filePath)) return [];
    try {
      const parsed = JSON.parse(fs.readFileSync(this.filePath, 'utf-8')) as StoredWebhook[];
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }

  private writeAll(items: StoredWebhook[]) {
    fs.mkdirSync(this.configDir, { recursive: true });
    fs.writeFileSync(this.filePath, JSON.stringify(items, null, 2), 'utf-8');
  }

  listPublic(): WebhookSubscription[] {
    return this.readAll().map(({ signing_secret: _s, ...pub }) => pub);
  }

  add(opts: {
    name: string;
    url: string;
    events: string[];
    signing_secret?: string;
  }): WebhookSubscription {
    const validatedUrl = validateWebhookUrl(opts.url);
    const name = opts.name.trim();
    if (!name) throw new Error('Webhook name is required.');
    const events = opts.events.filter((e) =>
      (SUPPORTED_WEBHOOK_EVENTS as readonly string[]).includes(e)
    );
    if (events.length === 0) {
      throw new Error('Select at least one valid webhook event.');
    }
    const secret = opts.signing_secret?.trim();
    const record: StoredWebhook = {
      id: crypto.randomUUID(),
      name: name.slice(0, 80),
      url: validatedUrl.toString(),
      events,
      has_secret: Boolean(secret),
      signing_secret: secret || undefined,
      enabled: true,
      created_at: new Date().toISOString(),
    };
    const all = this.readAll();
    all.push(record);
    this.writeAll(all);
    const { signing_secret: _s, ...pub } = record;
    return pub;
  }

  remove(id: string): boolean {
    const all = this.readAll();
    const next = all.filter((w) => w.id !== id);
    if (next.length === all.length) return false;
    this.writeAll(next);
    return true;
  }

  async dispatch(event: string, data: Record<string, unknown>): Promise<WebhookDeliveryResult[]> {
    const targets = this.readAll().filter((w) => w.enabled && w.events.includes(event));
    const results: WebhookDeliveryResult[] = [];
    const payload = JSON.stringify({
      event,
      sent_at: new Date().toISOString(),
      source: 'CHARTSCAN QA',
      data,
    });

    for (const target of targets) {
      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
        'X-ChartScan-Event': event,
      };
      if (target.signing_secret) {
        headers['X-ChartScan-Signature'] = signWebhookPayload(payload, target.signing_secret);
      }

      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 5000);
      try {
        validateWebhookUrl(target.url);
        const resp = await fetch(target.url, {
          method: 'POST',
          headers,
          body: payload,
          redirect: 'error',
          signal: controller.signal,
        });
        results.push({
          webhook_id: target.id,
          url: target.url,
          ok: resp.ok,
          status_code: resp.status,
          error: resp.ok ? null : `HTTP ${resp.status}`,
          delivered_at: new Date().toISOString(),
        });
      } catch (err) {
        results.push({
          webhook_id: target.id,
          url: target.url,
          ok: false,
          status_code: null,
          error: err instanceof Error ? err.message : 'Delivery failed',
          delivered_at: new Date().toISOString(),
        });
      } finally {
        clearTimeout(timeout);
      }
    }

    return results;
  }
}

function hl7Escape(value: string | null | undefined): string {
  if (!value) return '';
  return value.replace(/[|\^~\\&]/g, ' ').replace(/[\r\n]+/g, ' ').trim();
}

function hl7Timestamp(iso?: string | null): string {
  const d = iso ? new Date(iso) : new Date();
  if (Number.isNaN(d.getTime())) return '20260101000000';
  const pad = (n: number) => String(n).padStart(2, '0');
  return (
    `${d.getUTCFullYear()}${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}` +
    `${pad(d.getUTCHours())}${pad(d.getUTCMinutes())}${pad(d.getUTCSeconds())}`
  );
}

/**
 * Formats an indexed record as an HL7 v2.5.1 MDM^T02 document notification message.
 * Note: Preview/export formatter only — does not transmit over MLLP without a configured interface engine.
 */
export function toHl7MdmMessage(record: IndexRecord): string {
  const ts = hl7Timestamp(record.indexed_at);
  const msgId = `CSQA-${record.record_id.slice(0, 8).toUpperCase()}`;
  const docDate = record.document_date ? record.document_date.replace(/-/g, '') : ts.slice(0, 8);
  const mrn = hl7Escape(record.patient_id);
  const barcode = hl7Escape(record.barcode);
  const docType = hl7Escape(record.document_type);
  const sourceFile = hl7Escape(record.source_file);
  const provider = hl7Escape(record.clinical_metadata?.provider_name?.value);

  const segments = [
    `MSH|^~\\&|CHARTSCAN_QA|CLOUD_DYNASTY|EHR_RECEIVER|HOSPITAL|${ts}||MDM^T02^MDM_T02|${msgId}|P|2.5.1`,
    `EVN|T02|${ts}`,
    `PID|1||${mrn}^^^MRN||UNKNOWN`,
    `TXA|1|${docType}|TX|${docDate}||${docDate}|${docDate}|||${provider}||${barcode}||||${sourceFile}|AV`,
  ];
  return segments.join('\r');
}

export interface StorageBackendStatus {
  active_backend: 'local_json' | 'postgresql';
  cloud_sql_enabled: boolean;
  s3_configured: boolean;
  s3_bucket: string | null;
  hl7_mllp_configured: boolean;
  note: string;
}

export function getStorageBackendStatus(): StorageBackendStatus {
  const s3Endpoint = process.env.S3_ENDPOINT?.trim();
  const s3Bucket = process.env.S3_BUCKET?.trim();
  const hl7Host = process.env.HL7_MLLP_HOST?.trim();
  const onVercel = Boolean(process.env.VERCEL);
  return {
    active_backend: 'local_json',
    cloud_sql_enabled: false,
    s3_configured: Boolean(s3Endpoint && s3Bucket),
    s3_bucket: s3Bucket || null,
    hl7_mllp_configured: Boolean(hl7Host),
    note: onVercel
      ? 'Running on Vercel serverless: using ephemeral /tmp JSON/JSONL workspace (resets on cold start). Configure external object storage or database for durable production retention.'
      : 'Using local versioned JSON/JSONL storage (Cloud SQL declined). Configure S3_ENDPOINT/S3_BUCKET or HL7_MLLP_HOST to enable external targets.',
  };
}
