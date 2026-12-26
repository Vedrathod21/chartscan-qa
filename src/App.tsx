import React, { useCallback, useEffect, useState } from 'react';
import {
  ArrowRight,
  Download,
  FileCheck2,
  FileWarning,
  Play,
  RefreshCw,
  SlidersHorizontal,
  Upload,
} from 'lucide-react';
import type { ChartScanConfig } from './chartscan/config';
import type { BatchResult, DocumentInput, QAReport } from './chartscan/models';
import { IngestPanel } from './components/IngestPanel';
import { ReportDetailDrawer, StatusBadge } from './components/ReportDetailDrawer';
import { ThresholdsPanel } from './components/ThresholdsPanel';
import type { WorkspaceSnapshot } from './types';

type TabKey = 'pipeline' | 'ingest' | 'indexed' | 'quarantine' | 'reports' | 'thresholds';

function downloadJson(filename: string, data: unknown) {
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

export default function App() {
  const [snapshot, setSnapshot] = useState<WorkspaceSnapshot | null>(null);
  const [activeTab, setActiveTab] = useState<TabKey>('pipeline');
  const [selectedReport, setSelectedReport] = useState<QAReport | null>(null);
  const [selectedBatch, setSelectedBatch] = useState<BatchResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const loadWorkspace = useCallback(async () => {
    setError(null);
    try {
      const res = await fetch('/api/workspace');
      if (!res.ok) throw new Error('Failed to load workspace data');
      const data = (await res.json()) as WorkspaceSnapshot;
      setSnapshot(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to reach CHARTSCAN QA server');
    }
  }, []);

  useEffect(() => {
    loadWorkspace();
  }, [loadWorkspace]);

  const runDemo = async () => {
    setLoading(true);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch('/api/demo', { method: 'POST' });
      if (!res.ok) throw new Error('Demo batch failed');
      const data = (await res.json()) as { batch: BatchResult; snapshot: WorkspaceSnapshot };
      setSnapshot(data.snapshot);
      setActiveTab('pipeline');
      setNotice(
        `Demo batch ${data.batch.batch_id.slice(0, 8)} finished: ${data.batch.indexed} indexed, ${data.batch.quarantined} quarantined.`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to run demo batch');
    } finally {
      setLoading(false);
    }
  };

  const processSingle = async (doc: DocumentInput) => {
    setLoading(true);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch('/api/process', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(doc),
      });
      if (!res.ok) throw new Error('Failed to process document');
      const data = (await res.json()) as { report: QAReport; snapshot: WorkspaceSnapshot };
      setSnapshot(data.snapshot);
      setSelectedReport(data.report);
      setNotice(`${data.report.source_file}: ${data.report.action} (${data.report.classification})`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to process document');
    } finally {
      setLoading(false);
    }
  };

  const processBatch = async (docs: DocumentInput[]) => {
    setLoading(true);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch('/api/batch', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ items: docs }),
      });
      if (!res.ok) throw new Error('Failed to process batch');
      const data = (await res.json()) as { batch: BatchResult; snapshot: WorkspaceSnapshot };
      setSnapshot(data.snapshot);
      setActiveTab('pipeline');
      setNotice(
        `Batch ${data.batch.batch_id.slice(0, 8)} processed ${data.batch.total} documents: ${data.batch.indexed} indexed, ${data.batch.quarantined} quarantined.`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to process batch');
    } finally {
      setLoading(false);
    }
  };

  const saveConfig = async (updates: Partial<ChartScanConfig>) => {
    setLoading(true);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch('/api/config', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(updates),
      });
      if (!res.ok) throw new Error('Failed to update thresholds');
      await loadWorkspace();
      setNotice('Thresholds updated.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update thresholds');
    } finally {
      setLoading(false);
    }
  };

  const resetConfig = async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch('/api/config/reset', { method: 'POST' });
      if (!res.ok) throw new Error('Failed to reset thresholds');
      await loadWorkspace();
      setNotice('Thresholds reset to defaults.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to reset thresholds');
    } finally {
      setLoading(false);
    }
  };

  const openBatchReport = async (batchId: string) => {
    try {
      const res = await fetch(`/api/reports/${encodeURIComponent(batchId)}`);
      if (!res.ok) throw new Error('Batch report not found');
      const data = (await res.json()) as BatchResult;
      setSelectedBatch(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load batch report');
    }
  };

  const latestBatch = snapshot?.latestBatch ?? null;

  const tabs: { key: TabKey; label: string; count?: number; icon?: React.ReactNode }[] = [
    { key: 'pipeline', label: 'Pipeline' },
    { key: 'ingest', label: 'Ingest', icon: <Upload className="h-3.5 w-3.5" /> },
    {
      key: 'indexed',
      label: 'Indexed',
      count: snapshot?.indexedRecords.length ?? 0,
      icon: <FileCheck2 className="h-3.5 w-3.5" />,
    },
    {
      key: 'quarantine',
      label: 'Quarantine',
      count: snapshot?.quarantinedReports.length ?? 0,
      icon: <FileWarning className="h-3.5 w-3.5" />,
    },
    {
      key: 'reports',
      label: 'Reports',
      count: snapshot?.batchSummaries.length ?? 0,
    },
    {
      key: 'thresholds',
      label: 'Thresholds',
      icon: <SlidersHorizontal className="h-3.5 w-3.5" />,
    },
  ];

  return (
    <div className="min-h-screen bg-[#030509] text-[#F4F3EF]">
      <header className="border-b border-[#252F3D] bg-[#080F1D]">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-4 px-5 py-5">
          <div>
            <div className="flex items-center gap-3">
              <h1 className="text-xl font-semibold tracking-wider text-[#F4F3EF]">
                CHARTSCAN <span className="text-[#C8A96B]">QA</span>
              </h1>
              <span className="border-l border-[#252F3D] pl-3 text-xs uppercase tracking-[0.2em] text-[#AAB7C8]">
                Cloud Dynasty
              </span>
            </div>
            <p className="mt-1 text-xs tracking-wide text-[#929CAB]">
              Closed-loop Scan QA + Auto-Indexing · Beyond Boundaries. Beyond Time.
            </p>
          </div>

          <div className="flex items-center gap-2.5">
            <button
              onClick={loadWorkspace}
              disabled={loading}
              className="inline-flex items-center gap-1.5 rounded border border-[#252F3D] bg-[#101827] px-3 py-2 text-xs font-medium text-[#D9E0E8] transition-colors hover:border-[#315D91] disabled:opacity-50"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              Refresh
            </button>
            <button
              onClick={runDemo}
              disabled={loading}
              className="inline-flex items-center gap-1.5 rounded border border-[#C8A96B] bg-[#C8A96B] px-4 py-2 text-xs font-semibold text-[#030509] transition-opacity hover:opacity-90 disabled:opacity-50"
            >
              <Play className="h-3.5 w-3.5" />
              {loading ? 'Running...' : 'Run Demo Batch'}
            </button>
          </div>
        </div>

        <nav className="mx-auto flex max-w-7xl gap-1 overflow-x-auto px-5">
          {tabs.map((tab) => {
            const active = activeTab === tab.key;
            return (
              <button
                key={tab.key}
                onClick={() => setActiveTab(tab.key)}
                className={`inline-flex shrink-0 items-center gap-2 border-b-2 px-3.5 py-2.5 text-sm font-medium transition-colors ${
                  active
                    ? 'border-[#C8A96B] text-[#F4F3EF]'
                    : 'border-transparent text-[#929CAB] hover:text-[#D9E0E8]'
                }`}
              >
                {tab.icon}
                {tab.label}
                {tab.count !== undefined && (
                  <span className="font-mono text-xs text-[#AAB7C8]">{tab.count}</span>
                )}
              </button>
            );
          })}
        </nav>
      </header>

      <main className="mx-auto max-w-7xl px-5 py-6">
        {error && (
          <div className="mb-4 rounded border border-red-500/40 bg-red-950/30 px-4 py-2.5 text-sm text-red-200">
            {error}
          </div>
        )}
        {notice && (
          <div className="mb-4 rounded border border-[#C8A96B]/40 bg-[#C8A96B]/10 px-4 py-2.5 text-sm text-[#F4F3EF]">
            {notice}
          </div>
        )}

        {/* Top Batch Metrics */}
        <section className="mb-6 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
          <MetricCard label="Batch Total" value={latestBatch?.total ?? 0} />
          <MetricCard label="Passed" value={latestBatch?.passed ?? 0} tone="gold" />
          <MetricCard label="Indexed" value={latestBatch?.indexed ?? 0} tone="blue" />
          <MetricCard label="Quarantined" value={latestBatch?.quarantined ?? 0} tone="danger" />
          <MetricCard
            label="Pass Rate"
            value={latestBatch ? `${(latestBatch.pass_rate * 100).toFixed(1)}%` : '0.0%'}
          />
        </section>

        {activeTab === 'pipeline' && (
          <div className="space-y-6">
            <div className="rounded-lg border border-[#252F3D] bg-[#080F1D] p-4">
              <div className="flex flex-wrap items-center gap-2 text-xs font-medium uppercase tracking-wider text-[#D9E0E8]">
                <span className="rounded border border-[#252F3D] bg-[#101827] px-3 py-1.5">
                  Ingest
                </span>
                <ArrowRight className="h-3.5 w-3.5 text-[#C8A96B]" />
                <span className="rounded border border-[#252F3D] bg-[#101827] px-3 py-1.5">
                  Scan QA
                </span>
                <ArrowRight className="h-3.5 w-3.5 text-[#C8A96B]" />
                <span className="rounded border border-[#252F3D] bg-[#101827] px-3 py-1.5">
                  Classify
                </span>
                <ArrowRight className="h-3.5 w-3.5 text-[#C8A96B]" />
                <span className="rounded border border-[#252F3D] bg-[#101827] px-3 py-1.5">
                  Validate Fields
                </span>
                <ArrowRight className="h-3.5 w-3.5 text-[#C8A96B]" />
                <span className="rounded border border-emerald-500/35 bg-emerald-950/30 px-3 py-1.5 text-emerald-300">
                  Index
                </span>
                <span className="text-[#929CAB]">/</span>
                <span className="rounded border border-[#C8A96B]/40 bg-[#C8A96B]/10 px-3 py-1.5 text-[#C8A96B]">
                  Retry (max {snapshot?.config.max_auto_retry ?? 2})
                </span>
                <span className="text-[#929CAB]">/</span>
                <span className="rounded border border-red-500/35 bg-red-950/30 px-3 py-1.5 text-red-300">
                  Quarantine
                </span>
              </div>
            </div>

            <div className="overflow-hidden rounded-lg border border-[#252F3D] bg-[#101827]">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#252F3D] px-5 py-3.5">
                <div>
                  <h2 className="text-sm font-semibold text-[#F4F3EF]">Latest Batch Results</h2>
                  {latestBatch && (
                    <p className="font-mono text-xs text-[#929CAB]">
                      Batch ID: {latestBatch.batch_id}
                    </p>
                  )}
                </div>
                {latestBatch && (
                  <button
                    onClick={() => downloadJson(`batch_${latestBatch.batch_id}.json`, latestBatch)}
                    className="inline-flex items-center gap-1.5 rounded border border-[#252F3D] bg-[#080F1D] px-3 py-1.5 text-xs text-[#D9E0E8] hover:border-[#C8A96B]"
                  >
                    <Download className="h-3.5 w-3.5" />
                    Export JSON
                  </button>
                )}
              </div>

              <div className="overflow-x-auto">
                <table className="w-full text-left text-sm">
                  <thead className="border-b border-[#252F3D] bg-[#080F1D] text-xs uppercase tracking-wider text-[#929CAB]">
                    <tr>
                      <th className="px-5 py-3 font-medium">Action</th>
                      <th className="px-5 py-3 font-medium">Source File</th>
                      <th className="px-5 py-3 font-medium">Classification</th>
                      <th className="px-5 py-3 font-medium">MRN</th>
                      <th className="px-5 py-3 font-medium">OCR</th>
                      <th className="px-5 py-3 font-medium">Status</th>
                      <th className="px-5 py-3 font-medium">Findings</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#252F3D]">
                    {latestBatch?.reports.map((report) => (
                      <tr
                        key={report.report_id}
                        onClick={() => setSelectedReport(report)}
                        className="cursor-pointer transition-colors hover:bg-[#080F1D]"
                      >
                        <td className="px-5 py-3">
                          <StatusBadge status={report.action} />
                        </td>
                        <td className="px-5 py-3 font-mono text-xs text-[#F4F3EF]">
                          {report.source_file}
                        </td>
                        <td className="px-5 py-3 text-xs text-[#D9E0E8]">
                          {report.classification}
                        </td>
                        <td className="px-5 py-3 font-mono text-xs text-[#AAB7C8]">
                          {report.extracted_patient_id || '—'}
                        </td>
                        <td className="px-5 py-3 font-mono text-xs text-[#D9E0E8]">
                          {report.metrics.ocr_confidence?.toFixed(1) ?? '—'}
                        </td>
                        <td className="px-5 py-3">
                          <StatusBadge status={report.quality_status} />
                        </td>
                        <td className="px-5 py-3 font-mono text-xs text-[#929CAB]">
                          {report.error_count} err / {report.warning_count} warn
                        </td>
                      </tr>
                    )) ?? (
                      <tr>
                        <td colSpan={7} className="px-5 py-8 text-center text-sm text-[#929CAB]">
                          No batch reports found. Click Run Demo Batch to execute the pipeline.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        )}

        {activeTab === 'ingest' && (
          <IngestPanel
            onProcessSingle={processSingle}
            onProcessBatch={processBatch}
            loading={loading}
          />
        )}

        {activeTab === 'indexed' && (
          <div className="overflow-hidden rounded-lg border border-[#252F3D] bg-[#101827]">
            <div className="border-b border-[#252F3D] px-5 py-3.5">
              <h2 className="text-sm font-semibold text-[#F4F3EF]">Indexed Chart Records</h2>
              <p className="text-xs text-[#929CAB]">
                Records promoted after passing quality, classification, and patient ID gates.
              </p>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="border-b border-[#252F3D] bg-[#080F1D] text-xs uppercase tracking-wider text-[#929CAB]">
                  <tr>
                    <th className="px-5 py-3 font-medium">Barcode</th>
                    <th className="px-5 py-3 font-medium">Source File</th>
                    <th className="px-5 py-3 font-medium">Patient ID</th>
                    <th className="px-5 py-3 font-medium">Type</th>
                    <th className="px-5 py-3 font-medium">Date</th>
                    <th className="px-5 py-3 font-medium">OCR</th>
                    <th className="px-5 py-3 font-medium">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#252F3D]">
                  {snapshot?.indexedRecords.map((rec) => {
                    const matchedReport = snapshot.indexedReports.find(
                      (r) => r.source_file === rec.source_file
                    );
                    return (
                      <tr
                        key={rec.record_id}
                        onClick={() => matchedReport && setSelectedReport(matchedReport)}
                        className="cursor-pointer transition-colors hover:bg-[#080F1D]"
                      >
                        <td className="px-5 py-3 font-mono text-xs text-[#C8A96B]">
                          {rec.barcode || '—'}
                        </td>
                        <td className="px-5 py-3 font-mono text-xs text-[#F4F3EF]">
                          {rec.source_file}
                        </td>
                        <td className="px-5 py-3 font-mono text-xs text-[#D9E0E8]">
                          {rec.patient_id || '—'}
                        </td>
                        <td className="px-5 py-3 text-xs text-[#D9E0E8]">{rec.document_type}</td>
                        <td className="px-5 py-3 font-mono text-xs text-[#AAB7C8]">
                          {rec.document_date || '—'}
                        </td>
                        <td className="px-5 py-3 font-mono text-xs text-[#D9E0E8]">
                          {rec.ocr_confidence.toFixed(1)}
                        </td>
                        <td className="px-5 py-3">
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              downloadJson(`${rec.source_file}_index.json`, rec);
                            }}
                            className="rounded border border-[#252F3D] px-2 py-1 text-xs text-[#D9E0E8] hover:border-[#C8A96B]"
                          >
                            JSON
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                  {snapshot && snapshot.indexedRecords.length === 0 && (
                    <tr>
                      <td colSpan={7} className="px-5 py-8 text-center text-sm text-[#929CAB]">
                        No indexed records yet.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {activeTab === 'quarantine' && (
          <div className="overflow-hidden rounded-lg border border-[#252F3D] bg-[#101827]">
            <div className="border-b border-[#252F3D] px-5 py-3.5">
              <h2 className="text-sm font-semibold text-[#F4F3EF]">Quarantined Documents</h2>
              <p className="text-xs text-[#929CAB]">
                Documents blocked by scan QA failures or missing index fields after bounded retries.
              </p>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="border-b border-[#252F3D] bg-[#080F1D] text-xs uppercase tracking-wider text-[#929CAB]">
                  <tr>
                    <th className="px-5 py-3 font-medium">Source File</th>
                    <th className="px-5 py-3 font-medium">Classification</th>
                    <th className="px-5 py-3 font-medium">Retries</th>
                    <th className="px-5 py-3 font-medium">Primary Finding</th>
                    <th className="px-5 py-3 font-medium">Errors</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#252F3D]">
                  {snapshot?.quarantinedReports.map((report) => (
                    <tr
                      key={report.report_id}
                      onClick={() => setSelectedReport(report)}
                      className="cursor-pointer transition-colors hover:bg-[#080F1D]"
                    >
                      <td className="px-5 py-3 font-mono text-xs text-[#F4F3EF]">
                        {report.source_file}
                      </td>
                      <td className="px-5 py-3 text-xs text-[#D9E0E8]">{report.classification}</td>
                      <td className="px-5 py-3 font-mono text-xs text-[#AAB7C8]">
                        {report.retry_count}
                      </td>
                      <td className="px-5 py-3 text-xs text-red-300">
                        {report.findings[0]?.message || 'Blocked'}
                      </td>
                      <td className="px-5 py-3 font-mono text-xs text-[#929CAB]">
                        {report.error_count} err / {report.warning_count} warn
                      </td>
                    </tr>
                  ))}
                  {snapshot && snapshot.quarantinedReports.length === 0 && (
                    <tr>
                      <td colSpan={5} className="px-5 py-8 text-center text-sm text-[#929CAB]">
                        Quarantine queue is empty.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {activeTab === 'reports' && (
          <div className="space-y-4">
            <div className="overflow-hidden rounded-lg border border-[#252F3D] bg-[#101827]">
              <div className="border-b border-[#252F3D] px-5 py-3.5">
                <h2 className="text-sm font-semibold text-[#F4F3EF]">Batch Reports</h2>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-sm">
                  <thead className="border-b border-[#252F3D] bg-[#080F1D] text-xs uppercase tracking-wider text-[#929CAB]">
                    <tr>
                      <th className="px-5 py-3 font-medium">Batch ID</th>
                      <th className="px-5 py-3 font-medium">Started</th>
                      <th className="px-5 py-3 font-medium">Total</th>
                      <th className="px-5 py-3 font-medium">Indexed</th>
                      <th className="px-5 py-3 font-medium">Quarantined</th>
                      <th className="px-5 py-3 font-medium">Pass Rate</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#252F3D]">
                    {snapshot?.batchSummaries.map((b) => (
                      <tr
                        key={b.batch_id}
                        onClick={() => openBatchReport(b.batch_id)}
                        className="cursor-pointer transition-colors hover:bg-[#080F1D]"
                      >
                        <td className="px-5 py-3 font-mono text-xs text-[#C8A96B]">
                          {b.batch_id}
                        </td>
                        <td className="px-5 py-3 font-mono text-xs text-[#AAB7C8]">
                          {new Date(b.started_at).toLocaleString()}
                        </td>
                        <td className="px-5 py-3 font-mono text-xs text-[#F4F3EF]">{b.total}</td>
                        <td className="px-5 py-3 font-mono text-xs text-emerald-300">
                          {b.indexed}
                        </td>
                        <td className="px-5 py-3 font-mono text-xs text-red-300">
                          {b.quarantined}
                        </td>
                        <td className="px-5 py-3 font-mono text-xs text-[#F4F3EF]">
                          {(b.pass_rate * 100).toFixed(1)}%
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            {selectedBatch && (
              <div className="rounded-lg border border-[#252F3D] bg-[#101827] p-5">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#252F3D] pb-3">
                  <div>
                    <h3 className="text-sm font-semibold text-[#F4F3EF]">
                      Batch {selectedBatch.batch_id}
                    </h3>
                    <p className="text-xs text-[#929CAB]">
                      {selectedBatch.total} documents · {selectedBatch.indexed} indexed ·{' '}
                      {selectedBatch.quarantined} quarantined
                    </p>
                  </div>
                  <div className="flex gap-2">
                    <button
                      onClick={() =>
                        downloadJson(`batch_${selectedBatch.batch_id}.json`, selectedBatch)
                      }
                      className="rounded border border-[#252F3D] bg-[#080F1D] px-3 py-1.5 text-xs text-[#D9E0E8] hover:border-[#C8A96B]"
                    >
                      Download JSON
                    </button>
                    <button
                      onClick={() => setSelectedBatch(null)}
                      className="rounded border border-[#252F3D] px-3 py-1.5 text-xs text-[#929CAB] hover:text-[#F4F3EF]"
                    >
                      Close
                    </button>
                  </div>
                </div>
                <pre className="mt-3 max-h-96 overflow-auto rounded border border-[#252F3D] bg-[#030509] p-3 font-mono text-xs text-[#D9E0E8]">
                  {JSON.stringify(selectedBatch, null, 2)}
                </pre>
              </div>
            )}
          </div>
        )}

        {activeTab === 'thresholds' && snapshot && (
          <ThresholdsPanel
            config={snapshot.config}
            onSave={saveConfig}
            onReset={resetConfig}
            loading={loading}
          />
        )}
      </main>

      {selectedReport && (
        <ReportDetailDrawer report={selectedReport} onClose={() => setSelectedReport(null)} />
      )}
    </div>
  );
}

function MetricCard({
  label,
  value,
  tone = 'default',
}: {
  label: string;
  value: number | string;
  tone?: 'default' | 'gold' | 'blue' | 'danger';
}) {
  const valueColor =
    tone === 'gold'
      ? 'text-[#C8A96B]'
      : tone === 'blue'
        ? 'text-emerald-300'
        : tone === 'danger'
          ? 'text-red-300'
          : 'text-[#F4F3EF]';

  return (
    <div className="rounded-lg border border-[#252F3D] bg-[#101827] px-4 py-3.5">
      <div className="text-[11px] uppercase tracking-wider text-[#929CAB]">{label}</div>
      <div className={`mt-1 font-mono text-2xl font-semibold ${valueColor}`}>{value}</div>
    </div>
  );
}
