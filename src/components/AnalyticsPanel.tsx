import React, { useEffect, useState } from 'react';
import type { WorkspaceAnalytics } from '../chartscan/analytics';
import { formatDocType } from '../utils/qaAnalytics';

interface IntegrationCapability {
  id: string;
  name: string;
  status: string;
  detail: string;
}

export function AnalyticsPanel({ refreshKey }: { refreshKey: number }) {
  const [analytics, setAnalytics] = useState<WorkspaceAnalytics | null>(null);
  const [integrations, setIntegrations] = useState<IntegrationCapability[]>([]);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    async function load() {
      try {
        const [aRes, iRes] = await Promise.all([
          fetch('/api/analytics'),
          fetch('/api/integrations'),
        ]);
        if (!aRes.ok) throw new Error('Failed to load analytics');
        const aData = (await aRes.json()) as WorkspaceAnalytics;
        const iData = iRes.ok
          ? ((await iRes.json()) as { integrations: IntegrationCapability[] })
          : { integrations: [] };
        if (!cancelled) {
          setAnalytics(aData);
          setIntegrations(iData.integrations);
        }
      } catch (err) {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : 'Unable to load analytics');
        }
      }
    }
    load();
    return () => {
      cancelled = true;
    };
  }, [refreshKey]);

  if (error) {
    return (
      <div className="rounded border border-red-500/40 bg-red-950/30 px-4 py-3 text-sm text-red-200">
        {error}
      </div>
    );
  }

  if (!analytics) {
    return <div className="py-10 text-sm text-[#929CAB]">Loading workspace analytics…</div>;
  }

  return (
    <div className="space-y-8">
      <div className="border-b border-[#252F3D] pb-4">
        <h2 className="text-base font-semibold text-[#F4F3EF]">Operational analytics</h2>
        <p className="mt-0.5 text-sm text-[#929CAB]">
          Computed strictly from real records currently stored in <span className="font-mono">demo_workspace</span>.
        </p>
      </div>

      <section className="grid grid-cols-2 divide-y divide-[#252F3D] border-y border-[#252F3D] sm:grid-cols-3 lg:grid-cols-6 sm:divide-y-0 lg:divide-x">
        {[
          ['Total docs', analytics.total_documents, `${analytics.total_pages} pages`],
          ['Indexed', analytics.indexed_count, `${analytics.retrieval_ready_rate ?? 0}% ready`],
          ['Quarantined', analytics.quarantined_count, `${analytics.manual_review_count} manual review`],
          ['Duplicates', analytics.duplicate_count, `${analytics.conflict_count} MRN conflicts`],
          ['Mean OCR', analytics.mean_ocr_confidence ?? '—', `${analytics.retry_rate ?? 0}% retried`],
          [
            'Mean sharpness',
            analytics.mean_sharpness ?? '—',
            `${analytics.sharpness_sample_count} measured`,
          ],
        ].map(([label, val, sub]) => (
          <div key={String(label)} className="px-4 py-4 first:pl-0 last:pr-0">
            <div className="text-xs text-[#929CAB]">{label}</div>
            <div className="mt-1 font-mono text-xl font-semibold tabular-nums text-[#F4F3EF]">
              {val}
            </div>
            <div className="mt-0.5 text-[11px] text-[#929CAB]">{sub}</div>
          </div>
        ))}
      </section>

      <section className="grid gap-8 lg:grid-cols-2">
        <div className="space-y-3">
          <h3 className="border-b border-[#252F3D] pb-2 text-sm font-semibold text-[#F4F3EF]">
            Document type distribution
          </h3>
          {analytics.document_types.length === 0 ? (
            <p className="text-sm text-[#929CAB]">No documents evaluated yet.</p>
          ) : (
            <div className="space-y-3">
              {analytics.document_types.map((item) => (
                <div key={item.type}>
                  <div className="flex justify-between text-xs">
                    <span className="text-[#D9E0E8]">{formatDocType(item.type)}</span>
                    <span className="font-mono tabular-nums text-[#AAB7C8]">
                      {item.count} · {(item.share * 100).toFixed(0)}%
                    </span>
                  </div>
                  <div className="mt-1 h-1.5 bg-[#101827]">
                    <div
                      className="h-full bg-[#315D91]"
                      style={{ width: `${Math.max(6, item.share * 100)}%` }}
                    />
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="space-y-3">
          <h3 className="border-b border-[#252F3D] pb-2 text-sm font-semibold text-[#F4F3EF]">
            Blocking failure codes
          </h3>
          {analytics.failure_codes.length === 0 ? (
            <p className="text-sm text-emerald-300">No active blocking errors.</p>
          ) : (
            <div className="space-y-3">
              {analytics.failure_codes.map((item) => (
                <div key={item.code}>
                  <div className="flex justify-between text-xs">
                    <span className="font-mono text-[#D9E0E8]">{item.code}</span>
                    <span className="font-mono tabular-nums text-[#C8A96B]">
                      {item.count} · {(item.share * 100).toFixed(0)}%
                    </span>
                  </div>
                  <div className="mt-1 h-1.5 bg-[#101827]">
                    <div
                      className="h-full bg-[#C8A96B]"
                      style={{ width: `${Math.max(6, item.share * 100)}%` }}
                    />
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </section>

      <section className="space-y-3">
        <h3 className="border-b border-[#252F3D] pb-2 text-sm font-semibold text-[#F4F3EF]">
          Daily volume
        </h3>
        <div className="overflow-x-auto border border-[#252F3D] bg-[#080F1D]">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-[#252F3D] bg-[#101827] text-[#929CAB]">
              <tr>
                <th className="px-4 py-2.5">Date</th>
                <th className="px-4 py-2.5 text-right">Indexed</th>
                <th className="px-4 py-2.5 text-right">Quarantined</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#252F3D]">
              {analytics.daily_volume.map((d) => (
                <tr key={d.date}>
                  <td className="px-4 py-2 font-mono tabular-nums text-[#F4F3EF]">{d.date}</td>
                  <td className="px-4 py-2 text-right font-mono tabular-nums text-emerald-300">
                    {d.indexed}
                  </td>
                  <td className="px-4 py-2 text-right font-mono tabular-nums text-red-300">
                    {d.quarantined}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section className="space-y-3">
        <h3 className="border-b border-[#252F3D] pb-2 text-sm font-semibold text-[#F4F3EF]">
          Integration readiness
        </h3>
        <div className="divide-y divide-[#252F3D] border border-[#252F3D] bg-[#080F1D]">
          {integrations.map((item) => (
            <div
              key={item.id}
              className="flex flex-wrap items-start justify-between gap-3 px-4 py-3 text-xs"
            >
              <div>
                <div className="font-medium text-[#F4F3EF]">{item.name}</div>
                <p className="mt-0.5 text-[#929CAB]">{item.detail}</p>
              </div>
              <span
                className={
                  item.status === 'available' ? 'text-emerald-300 font-medium' : 'text-[#C8A96B]'
                }
              >
                {item.status === 'available' ? 'Available' : 'Requires config'}
              </span>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}
