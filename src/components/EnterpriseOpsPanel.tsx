import React, { useCallback, useEffect, useState } from 'react';
import {
  CheckCircle2,
  Download,
  FileUp,
  Lock,
  Printer,
  RefreshCw,
  ShieldCheck,
  XCircle,
} from 'lucide-react';
import type { QAReport } from '../chartscan/models';
import type { WorkspaceSnapshot } from '../types';

interface ProviderStatus {
  id: string;
  name: string;
  configured: boolean;
}

interface JobRecord {
  job_id: string;
  label: string;
  status: 'QUEUED' | 'PROCESSING' | 'COMPLETED' | 'FAILED' | 'CANCELLED';
  total_items: number;
  processed_items: number;
  indexed_count: number;
  quarantined_count: number;
  batch_id: string | null;
  error: string | null;
  created_at: string;
}

interface AuthState {
  auth_required: boolean;
  setup_required: boolean;
  user: {
    user_id: string;
    username: string;
    display_name: string;
    role: string;
    permissions: string[];
  } | null;
}

interface ValidationResponse {
  validation: {
    valid: boolean;
    file_name: string;
    detected_format: string;
    size_bytes: number;
    sha256: string;
    page_count: number | null;
    page_count_source: string;
    corrupt: boolean;
    duplicate: boolean;
    issues: string[];
  };
  ocr: {
    provider: string;
    status: string;
    metric_source: string;
    detail: string;
    warnings: string[];
  } | null;
  report: QAReport | null;
  snapshot?: WorkspaceSnapshot;
}

interface EnterpriseOpsPanelProps {
  onWorkspaceUpdated: (snapshot: WorkspaceSnapshot) => void;
  onSelectReport: (report: QAReport) => void;
}

export function EnterpriseOpsPanel({
  onWorkspaceUpdated,
  onSelectReport,
}: EnterpriseOpsPanelProps) {
  const [providers, setProviders] = useState<ProviderStatus[]>([]);
  const [jobs, setJobs] = useState<JobRecord[]>([]);
  const [roles, setRoles] = useState<Record<string, string[]>>({});
  const [auth, setAuth] = useState<AuthState | null>(null);
  const [aiStatus, setAiStatus] = useState<{
    configured: boolean;
    model: string;
    prompt_version: string;
    total_calls: number;
    successful_calls: number;
    failed_calls: number;
  } | null>(null);
  const [storageStatus, setStorageStatus] = useState<{
    active_backend: string;
    cloud_sql_enabled: boolean;
    s3_configured: boolean;
    hl7_mllp_configured: boolean;
    note: string;
  } | null>(null);
  const [versionCount, setVersionCount] = useState(0);
  const [webhooks, setWebhooks] = useState<
    { id: string; name: string; url: string; events: string[]; has_secret: boolean }[]
  >([]);
  const [hookName, setHookName] = useState('');
  const [hookUrl, setHookUrl] = useState('');
  const [hookSecret, setHookSecret] = useState('');
  const [hookMsg, setHookMsg] = useState<string | null>(null);
  const [hookErr, setHookErr] = useState<string | null>(null);
  const [uploadResult, setUploadResult] = useState<ValidationResponse | null>(null);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);

  // Auth form state
  const [username, setUsername] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [password, setPassword] = useState('');
  const [authMessage, setAuthMessage] = useState<string | null>(null);
  const [authError, setAuthError] = useState<string | null>(null);

  const loadAll = useCallback(async () => {
    try {
      const [provRes, jobsRes, rolesRes, authRes, aiRes, storRes, verRes, hookRes] =
        await Promise.all([
          fetch('/api/ocr/providers'),
          fetch('/api/jobs'),
          fetch('/api/rbac/roles'),
          fetch('/api/auth/me'),
          fetch('/api/ai/status'),
          fetch('/api/storage/status'),
          fetch('/api/index-versions'),
          fetch('/api/webhooks'),
        ]);
      if (provRes.ok) {
        const d = (await provRes.json()) as { providers: ProviderStatus[] };
        setProviders(d.providers);
      }
      if (jobsRes.ok) {
        const d = (await jobsRes.json()) as { jobs: JobRecord[] };
        setJobs(d.jobs);
      }
      if (rolesRes.ok) {
        const d = (await rolesRes.json()) as { roles: Record<string, string[]> };
        setRoles(d.roles);
      }
      if (authRes.ok) {
        const d = (await authRes.json()) as AuthState;
        setAuth(d);
      }
      if (aiRes.ok) {
        setAiStatus(await aiRes.json());
      }
      if (storRes.ok) {
        setStorageStatus(await storRes.json());
      }
      if (verRes.ok) {
        const d = (await verRes.json()) as { versions: unknown[] };
        setVersionCount(d.versions?.length ?? 0);
      }
      if (hookRes.ok) {
        const d = (await hookRes.json()) as {
          webhooks: { id: string; name: string; url: string; events: string[]; has_secret: boolean }[];
        };
        setWebhooks(d.webhooks ?? []);
      }
    } catch {
      // Keep previous state on transient fetch errors
    }
  }, []);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  const handleFileInspect = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploading(true);
    setUploadError(null);
    setUploadResult(null);
    try {
      const buf = await file.arrayBuffer();
      const bytes = new Uint8Array(buf);
      let binary = '';
      const chunkSize = 0x8000;
      for (let i = 0; i < bytes.length; i += chunkSize) {
        binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
      }
      const content_base64 = btoa(binary);
      const res = await fetch('/api/ingest/file', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ file_name: file.name, content_base64, auto_process: true }),
      });
      const data = (await res.json()) as ValidationResponse & { error?: string };
      if (!res.ok) {
        setUploadResult(data.validation ? data : null);
        setUploadError(data.error || 'File failed ingestion validation.');
      } else {
        setUploadResult(data);
        if (data.snapshot) {
          onWorkspaceUpdated(data.snapshot);
        }
      }
    } catch (err) {
      setUploadError(err instanceof Error ? err.message : 'Failed to upload file.');
    } finally {
      setUploading(false);
      e.target.value = '';
    }
  };

  const enqueueDemoJob = async () => {
    const res = await fetch('/api/demo-items');
    if (!res.ok) return;
    const { demoItems } = (await res.json()) as { demoItems: unknown[] };
    const enqueueRes = await fetch('/api/jobs/batch', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ label: 'Demo async batch (5 docs)', items: demoItems }),
    });
    if (enqueueRes.ok) {
      setTimeout(() => {
        loadAll();
        fetch('/api/workspace')
          .then((r) => r.json())
          .then((snap: WorkspaceSnapshot) => onWorkspaceUpdated(snap))
          .catch(() => {});
      }, 300);
    }
  };

  const cancelJob = async (jobId: string) => {
    await fetch(`/api/jobs/${encodeURIComponent(jobId)}/cancel`, { method: 'POST' });
    loadAll();
  };

  const handleAuthSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthError(null);
    setAuthMessage(null);
    const endpoint = auth?.setup_required ? '/api/auth/setup' : '/api/auth/login';
    try {
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          username,
          password,
          display_name: displayName || undefined,
        }),
      });
      const data = (await res.json()) as { error?: string; user?: { username: string; role: string } };
      if (!res.ok) {
        setAuthError(data.error || 'Authentication failed.');
        return;
      }
      setPassword('');
      setAuthMessage(
        auth?.setup_required
          ? `Admin account created (${data.user?.username}).`
          : `Signed in as ${data.user?.username} (${data.user?.role}).`
      );
      loadAll();
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Request failed.');
    }
  };

  const handleLogout = async () => {
    await fetch('/api/auth/logout', { method: 'POST' });
    setAuthMessage('Signed out.');
    loadAll();
  };

  const handleAddWebhook = async (e: React.FormEvent) => {
    e.preventDefault();
    setHookErr(null);
    setHookMsg(null);
    const res = await fetch('/api/webhooks', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: hookName,
        url: hookUrl,
        events: ['document.indexed', 'document.quarantined', 'batch.completed'],
        signing_secret: hookSecret || undefined,
      }),
    });
    const data = (await res.json()) as { error?: string; webhooks?: typeof webhooks };
    if (!res.ok) {
      setHookErr(data.error || 'Failed to register webhook.');
      return;
    }
    setWebhooks(data.webhooks ?? []);
    setHookName('');
    setHookUrl('');
    setHookSecret('');
    setHookMsg('Webhook registered.');
  };

  const handleDeleteWebhook = async (id: string) => {
    const res = await fetch(`/api/webhooks/${encodeURIComponent(id)}`, { method: 'DELETE' });
    if (res.ok) {
      const data = (await res.json()) as { webhooks: typeof webhooks };
      setWebhooks(data.webhooks);
    }
  };

  const handleTestWebhooks = async () => {
    setHookErr(null);
    setHookMsg(null);
    const res = await fetch('/api/webhooks/test', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ event: 'document.indexed' }),
    });
    const data = (await res.json()) as { deliveries?: { ok: boolean }[] };
    const count = data.deliveries?.length ?? 0;
    const okCount = data.deliveries?.filter((d) => d.ok).length ?? 0;
    setHookMsg(`Test event dispatched: ${okCount}/${count} succeeded.`);
  };

  return (
    <div className="space-y-8">
      <div className="flex flex-wrap items-end justify-between gap-3 border-b border-[#252F3D] pb-4">
        <div>
          <h2 className="text-base font-semibold text-[#F4F3EF]">
            Enterprise ingestion, jobs, exports & access control
          </h2>
          <p className="mt-0.5 text-sm text-[#929CAB]">
            Binary file signature validation, OCR provider chain, async job queue, PHI-safe exports, and RBAC matrix.
          </p>
        </div>
        <button
          type="button"
          onClick={loadAll}
          className="inline-flex items-center gap-1.5 rounded border border-[#252F3D] bg-[#080F1D] px-3 py-1.5 text-xs text-[#D9E0E8] hover:border-[#C8A96B]"
        >
          <RefreshCw className="h-3.5 w-3.5" />
          Refresh ops
        </button>
      </div>

      {/* Binary / Multi-format File Validation */}
      <section className="space-y-3 border border-[#252F3D] bg-[#080F1D] p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="flex items-center gap-2 text-sm font-semibold text-[#F4F3EF]">
              <FileUp className="h-4 w-4 text-[#C8A96B]" />
              Validated file intake (magic bytes + SHA-256)
            </h3>
            <p className="mt-0.5 text-xs text-[#929CAB]">
              Accepts .txt, .json, .pdf, .png, .jpg, .jpeg, .tif, .tiff. Binary scans are verified without fabricating OCR/image metrics.
            </p>
          </div>
          <label className="cursor-pointer rounded bg-[#C8A96B] px-3.5 py-1.5 text-xs font-semibold text-[#030509] hover:opacity-90">
            {uploading ? 'Validating...' : 'Validate & ingest file'}
            <input
              type="file"
              accept=".txt,.json,.pdf,.png,.jpg,.jpeg,.tif,.tiff"
              onChange={handleFileInspect}
              className="hidden"
            />
          </label>
        </div>

        {uploadError && (
          <div className="rounded border border-red-500/40 bg-red-950/30 px-3 py-2 text-xs text-red-200">
            {uploadError}
          </div>
        )}

        {uploadResult && (
          <div className="space-y-2 border-t border-[#252F3D] pt-3 text-xs">
            <div className="flex flex-wrap items-center gap-4 font-mono">
              <span className={uploadResult.validation.valid ? 'text-emerald-300' : 'text-red-300'}>
                {uploadResult.validation.valid ? 'VALID' : 'REJECTED'}
              </span>
              <span className="text-[#F4F3EF]">{uploadResult.validation.file_name}</span>
              <span className="text-[#AAB7C8]">
                {uploadResult.validation.detected_format.toUpperCase()}
              </span>
              <span className="tabular-nums text-[#AAB7C8]">
                {uploadResult.validation.size_bytes} bytes
              </span>
              <span className="text-[#929CAB]">
                SHA-256 {uploadResult.validation.sha256.slice(0, 12)}…
              </span>
              <span className="text-[#929CAB]">
                Pages: {uploadResult.validation.page_count ?? 'unavailable'} (
                {uploadResult.validation.page_count_source})
              </span>
            </div>
            {uploadResult.validation.issues.length > 0 && (
              <ul className="list-disc pl-5 text-amber-200">
                {uploadResult.validation.issues.map((issue, idx) => (
                  <li key={idx}>{issue}</li>
                ))}
              </ul>
            )}
            {uploadResult.ocr && (
              <p className="text-[#D9E0E8]">
                OCR provider <span className="font-mono text-[#C8A96B]">{uploadResult.ocr.provider}</span>{' '}
                — status <span className="font-mono">{uploadResult.ocr.status}</span> (
                {uploadResult.ocr.detail})
              </p>
            )}
            {uploadResult.report && (
              <button
                type="button"
                onClick={() => onSelectReport(uploadResult.report!)}
                className="text-xs font-medium text-[#C8A96B] hover:underline"
              >
                Open QA report ({uploadResult.report.action})
              </button>
            )}
          </div>
        )}
      </section>

      {/* OCR Provider Chain + Export Center */}
      <section className="grid gap-6 lg:grid-cols-2">
        <div className="space-y-3 border border-[#252F3D] bg-[#080F1D] p-5">
          <h3 className="text-sm font-semibold text-[#F4F3EF]">OCR & CV provider chain</h3>
          <ul className="divide-y divide-[#252F3D]">
            {providers.map((p) => (
              <li key={p.id} className="flex items-center justify-between gap-3 py-2.5 text-xs">
                <div>
                  <div className="text-[#F4F3EF]">{p.name}</div>
                  <div className="font-mono text-[#929CAB]">{p.id}</div>
                </div>
                <span
                  className={`inline-flex items-center gap-1 font-mono ${
                    p.configured ? 'text-emerald-300' : 'text-[#929CAB]'
                  }`}
                >
                  {p.configured ? (
                    <>
                      <CheckCircle2 className="h-3.5 w-3.5" /> Active
                    </>
                  ) : (
                    <>
                      <XCircle className="h-3.5 w-3.5" /> Unconfigured
                    </>
                  )}
                </span>
              </li>
            ))}
          </ul>
          <p className="text-xs text-[#929CAB]">
            Configure <span className="font-mono text-[#D9E0E8]">OCR_WORKER_URL</span> in server environment to connect a Tesseract/PaddleOCR/OpenCV sidecar.
          </p>
        </div>

        <div className="space-y-3 border border-[#252F3D] bg-[#080F1D] p-5">
          <h3 className="flex items-center gap-2 text-sm font-semibold text-[#F4F3EF]">
            <Download className="h-4 w-4 text-[#C8A96B]" />
            Reporting & export center
          </h3>
          <div className="grid grid-cols-2 gap-2.5 text-xs">
            <a
              href="/api/export/indexed.csv"
              className="rounded border border-[#252F3D] bg-[#101827] px-3 py-2 text-[#D9E0E8] hover:border-[#C8A96B]"
            >
              Indexed CSV
            </a>
            <a
              href="/api/export/indexed.csv?redact=true"
              className="rounded border border-[#252F3D] bg-[#101827] px-3 py-2 text-[#C8A96B] hover:border-[#C8A96B]"
            >
              Indexed CSV (redacted)
            </a>
            <a
              href="/api/export/quarantine.csv?redact=true"
              className="rounded border border-[#252F3D] bg-[#101827] px-3 py-2 text-[#D9E0E8] hover:border-[#C8A96B]"
            >
              Quarantine CSV (redacted)
            </a>
            <a
              href="/api/export/audit.csv"
              className="rounded border border-[#252F3D] bg-[#101827] px-3 py-2 text-[#D9E0E8] hover:border-[#C8A96B]"
            >
              Audit log CSV
            </a>
            <a
              href="/api/export/audit.json"
              className="rounded border border-[#252F3D] bg-[#101827] px-3 py-2 text-[#D9E0E8] hover:border-[#C8A96B]"
            >
              Audit log JSON
            </a>
            <button
              type="button"
              onClick={() => window.print()}
              className="inline-flex items-center gap-1.5 rounded border border-[#252F3D] bg-[#101827] px-3 py-2 text-left text-[#D9E0E8] hover:border-[#C8A96B]"
            >
              <Printer className="h-3.5 w-3.5" />
              Print / Save PDF
            </button>
          </div>
          <p className="text-xs text-[#929CAB]">
            Native binary DOCX/XLSX generators are not bundled in this runtime; CSV, JSON, and browser print-to-PDF are active.
          </p>
        </div>
      </section>

      {/* Async Job Queue */}
      <section className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#252F3D] pb-3">
          <div>
            <h3 className="text-sm font-semibold text-[#F4F3EF]">Background batch job queue</h3>
            <p className="mt-0.5 text-xs text-[#929CAB]">
              Single-node file-backed async queue. Replace with Redis/BullMQ or Cloud Tasks for horizontal scaling.
            </p>
          </div>
          <button
            type="button"
            onClick={enqueueDemoJob}
            className="rounded border border-[#252F3D] bg-[#101827] px-3 py-1.5 text-xs text-[#D9E0E8] hover:border-[#C8A96B]"
          >
            Queue async demo job
          </button>
        </div>

        <div className="overflow-x-auto border border-[#252F3D] bg-[#080F1D]">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-[#252F3D] bg-[#101827] text-[#929CAB]">
              <tr>
                <th className="px-4 py-2">Job ID</th>
                <th className="px-4 py-2">Label</th>
                <th className="px-4 py-2">Status</th>
                <th className="px-4 py-2 text-right">Progress</th>
                <th className="px-4 py-2">Created</th>
                <th className="px-4 py-2 text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#252F3D]">
              {jobs.map((job) => (
                <tr key={job.job_id}>
                  <td className="px-4 py-2 font-mono text-[#C8A96B]">{job.job_id.slice(0, 8)}</td>
                  <td className="px-4 py-2 text-[#F4F3EF]">{job.label}</td>
                  <td className="px-4 py-2 font-mono text-[#D9E0E8]">{job.status}</td>
                  <td className="px-4 py-2 text-right font-mono tabular-nums text-[#AAB7C8]">
                    {job.processed_items}/{job.total_items} ({job.indexed_count} idx ·{' '}
                    {job.quarantined_count} qrn)
                  </td>
                  <td className="px-4 py-2 font-mono tabular-nums text-[#929CAB]">
                    {new Date(job.created_at).toLocaleString()}
                  </td>
                  <td className="px-4 py-2 text-right">
                    {(job.status === 'QUEUED' || job.status === 'PROCESSING') && (
                      <button
                        type="button"
                        onClick={() => cancelJob(job.job_id)}
                        className="text-red-300 hover:underline"
                      >
                        Cancel
                      </button>
                    )}
                  </td>
                </tr>
              ))}
              {jobs.length === 0 && (
                <tr>
                  <td colSpan={6} className="px-4 py-6 text-center text-[#929CAB]">
                    No background jobs queued yet.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </section>

      {/* RBAC Matrix & Optional Local Auth */}
      <section className="grid gap-6 lg:grid-cols-5">
        <div className="space-y-3 border border-[#252F3D] bg-[#080F1D] p-5 lg:col-span-2">
          <div className="flex items-center justify-between">
            <h3 className="flex items-center gap-2 text-sm font-semibold text-[#F4F3EF]">
              <Lock className="h-4 w-4 text-[#C8A96B]" />
              Access & session
            </h3>
            <span className="font-mono text-xs text-[#929CAB]">
              {auth?.auth_required ? 'enforced' : 'demo open mode'}
            </span>
          </div>

          {authError && (
            <div className="rounded border border-red-500/40 bg-red-950/30 px-3 py-2 text-xs text-red-200">
              {authError}
            </div>
          )}
          {authMessage && (
            <div className="rounded border border-[#C8A96B]/40 bg-[#C8A96B]/10 px-3 py-2 text-xs text-[#F4F3EF]">
              {authMessage}
            </div>
          )}

          {auth?.user ? (
            <div className="space-y-3 text-xs">
              <div className="rounded border border-[#252F3D] bg-[#101827] p-3">
                <div className="font-medium text-[#F4F3EF]">{auth.user.display_name}</div>
                <div className="font-mono text-[#C8A96B]">
                  {auth.user.username} · {auth.user.role}
                </div>
              </div>
              <button
                type="button"
                onClick={handleLogout}
                className="rounded border border-[#252F3D] px-3 py-1.5 text-[#D9E0E8] hover:border-[#C8A96B]"
              >
                Sign out
              </button>
            </div>
          ) : (
            <form onSubmit={handleAuthSubmit} className="space-y-2.5 text-xs">
              <p className="text-[#929CAB]">
                {auth?.setup_required
                  ? 'No users exist yet. Bootstrap an initial ADMIN account (scrypt-hashed, min 10-char password).'
                  : 'Sign in with an existing RBAC account.'}
              </p>
              <input
                type="text"
                required
                placeholder="Username"
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                className="w-full rounded border border-[#252F3D] bg-[#101827] px-3 py-1.5 text-[#F4F3EF] placeholder:text-[#929CAB]/60 focus:border-[#C8A96B] focus:outline-none"
              />
              {auth?.setup_required && (
                <input
                  type="text"
                  placeholder="Display name (optional)"
                  value={displayName}
                  onChange={(e) => setDisplayName(e.target.value)}
                  className="w-full rounded border border-[#252F3D] bg-[#101827] px-3 py-1.5 text-[#F4F3EF] placeholder:text-[#929CAB]/60 focus:border-[#C8A96B] focus:outline-none"
                />
              )}
              <input
                type="password"
                required
                minLength={auth?.setup_required ? 10 : 1}
                placeholder="Password (min 10 chars)"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="w-full rounded border border-[#252F3D] bg-[#101827] px-3 py-1.5 text-[#F4F3EF] placeholder:text-[#929CAB]/60 focus:border-[#C8A96B] focus:outline-none"
              />
              <button
                type="submit"
                className="rounded bg-[#C8A96B] px-3.5 py-1.5 font-semibold text-[#030509] hover:opacity-90"
              >
                {auth?.setup_required ? 'Create admin account' : 'Sign in'}
              </button>
            </form>
          )}
        </div>

        <div className="space-y-3 border border-[#252F3D] bg-[#080F1D] p-5 lg:col-span-3">
          <h3 className="flex items-center gap-2 text-sm font-semibold text-[#F4F3EF]">
            <ShieldCheck className="h-4 w-4 text-[#C8A96B]" />
            Least-privilege RBAC matrix
          </h3>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-[#252F3D] text-[#929CAB]">
                <tr>
                  <th className="py-2 pr-3">Role</th>
                  <th className="py-2">Granted permissions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#252F3D]">
                {Object.entries(roles).map(([role, perms]) => (
                  <tr key={role}>
                    <td className="py-2 pr-3 font-mono text-[#C8A96B] align-top whitespace-nowrap">
                      {role}
                    </td>
                    <td className="py-2 font-mono text-[11px] leading-relaxed text-[#AAB7C8]">
                      {perms.join(', ')}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="text-xs text-[#929CAB]">
            Set <span className="font-mono text-[#D9E0E8]">CHARTSCAN_REQUIRE_AUTH=true</span> and{' '}
            <span className="font-mono text-[#D9E0E8]">CHARTSCAN_SESSION_SECRET</span> to enforce RBAC server-side.
          </p>
        </div>
      </section>

      {/* Phase 5–7: Storage, AI Intelligence & Signed Webhooks */}
      <section className="grid gap-6 lg:grid-cols-2">
        <div className="space-y-4 border border-[#252F3D] bg-[#080F1D] p-5">
          <h3 className="text-sm font-semibold text-[#F4F3EF]">
            Storage, versioning & AI readiness
          </h3>
          <dl className="grid grid-cols-2 gap-3 text-xs">
            <div>
              <dt className="text-[#929CAB]">Persistence backend</dt>
              <dd className="mt-0.5 font-mono text-[#F4F3EF]">
                {storageStatus?.active_backend ?? 'local_json'}
              </dd>
            </div>
            <div>
              <dt className="text-[#929CAB]">Index versions saved</dt>
              <dd className="mt-0.5 font-mono tabular-nums text-[#C8A96B]">{versionCount}</dd>
            </div>
            <div>
              <dt className="text-[#929CAB]">S3 object storage</dt>
              <dd className="mt-0.5 font-mono text-[#D9E0E8]">
                {storageStatus?.s3_configured ? 'configured' : 'unconfigured'}
              </dd>
            </div>
            <div>
              <dt className="text-[#929CAB]">HL7 v2 MLLP target</dt>
              <dd className="mt-0.5 font-mono text-[#D9E0E8]">
                {storageStatus?.hl7_mllp_configured ? 'configured' : 'preview only'}
              </dd>
            </div>
            <div>
              <dt className="text-[#929CAB]">Advisory AI model</dt>
              <dd className="mt-0.5 font-mono text-[#D9E0E8]">
                {aiStatus?.model ?? 'gemini-helium'} ({aiStatus?.configured ? 'ready' : 'unconfigured'})
              </dd>
            </div>
            <div>
              <dt className="text-[#929CAB]">AI calls (ok / err)</dt>
              <dd className="mt-0.5 font-mono tabular-nums text-[#AAB7C8]">
                {aiStatus ? `${aiStatus.successful_calls} / ${aiStatus.failed_calls}` : '0 / 0'}
              </dd>
            </div>
          </dl>
          {storageStatus && <p className="text-xs text-[#929CAB]">{storageStatus.note}</p>}
        </div>

        <div className="space-y-3 border border-[#252F3D] bg-[#080F1D] p-5">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-semibold text-[#F4F3EF]">Outbound signed webhooks</h3>
            <button
              type="button"
              onClick={handleTestWebhooks}
              disabled={webhooks.length === 0}
              className="rounded border border-[#252F3D] px-2.5 py-1 text-xs text-[#D9E0E8] hover:border-[#C8A96B] disabled:opacity-40"
            >
              Send test
            </button>
          </div>
          {hookErr && (
            <div className="rounded border border-red-500/40 bg-red-950/30 px-3 py-1.5 text-xs text-red-200">
              {hookErr}
            </div>
          )}
          {hookMsg && (
            <div className="rounded border border-[#C8A96B]/40 bg-[#C8A96B]/10 px-3 py-1.5 text-xs text-[#F4F3EF]">
              {hookMsg}
            </div>
          )}
          <form onSubmit={handleAddWebhook} className="grid gap-2 text-xs sm:grid-cols-3">
            <input
              type="text"
              required
              placeholder="Name"
              value={hookName}
              onChange={(e) => setHookName(e.target.value)}
              className="rounded border border-[#252F3D] bg-[#101827] px-2.5 py-1.5 text-[#F4F3EF] placeholder:text-[#929CAB]/60 focus:border-[#C8A96B] focus:outline-none"
            />
            <input
              type="url"
              required
              placeholder="https://example.org/hook"
              value={hookUrl}
              onChange={(e) => setHookUrl(e.target.value)}
              className="rounded border border-[#252F3D] bg-[#101827] px-2.5 py-1.5 text-[#F4F3EF] placeholder:text-[#929CAB]/60 focus:border-[#C8A96B] focus:outline-none"
            />
            <input
              type="password"
              placeholder="HMAC secret (opt)"
              value={hookSecret}
              onChange={(e) => setHookSecret(e.target.value)}
              className="rounded border border-[#252F3D] bg-[#101827] px-2.5 py-1.5 text-[#F4F3EF] placeholder:text-[#929CAB]/60 focus:border-[#C8A96B] focus:outline-none"
            />
            <button
              type="submit"
              className="rounded bg-[#C8A96B] px-3 py-1.5 font-semibold text-[#030509] hover:opacity-90 sm:col-span-3"
            >
              Register webhook
            </button>
          </form>
          <ul className="divide-y divide-[#252F3D] text-xs">
            {webhooks.map((w) => (
              <li key={w.id} className="flex items-center justify-between gap-2 py-2">
                <div className="min-w-0">
                  <div className="font-medium text-[#F4F3EF]">
                    {w.name}{' '}
                    {w.has_secret && <span className="font-mono text-[10px] text-[#C8A96B]">HMAC</span>}
                  </div>
                  <div className="truncate font-mono text-[11px] text-[#929CAB]">{w.url}</div>
                </div>
                <button
                  type="button"
                  onClick={() => handleDeleteWebhook(w.id)}
                  className="shrink-0 text-red-300 hover:underline"
                >
                  Remove
                </button>
              </li>
            ))}
            {webhooks.length === 0 && (
              <li className="py-2 text-[#929CAB]">No outbound webhooks registered yet.</li>
            )}
          </ul>
        </div>
      </section>
    </div>
  );
}
