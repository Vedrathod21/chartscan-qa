import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  BarChart3,
  Download,
  FileCheck2,
  FileWarning,
  History,
  LayoutDashboard,
  Play,
  RefreshCw,
  Search,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  Upload,
} from 'lucide-react';
import type { ChartScanConfig } from './chartscan/config';
import type { BatchResult, DocumentInput, QAReport } from './chartscan/models';
import { AnalyticsPanel } from './components/AnalyticsPanel';
import { DynastyBrandView } from './components/DynastyBrandView';
import { DynastyEmblem } from './components/DynastyEmblem';
import { EnterpriseOpsPanel } from './components/EnterpriseOpsPanel';
import { IngestPanel } from './components/IngestPanel';
import {
  ReportDetailDrawer,
  type RemediationPayload,
  type ReviewDecisionPayload,
  StatusLabel,
} from './components/ReportDetailDrawer';
import { SearchPanel } from './components/SearchPanel';
import { ThresholdsPanel } from './components/ThresholdsPanel';
import type { WorkspaceSnapshot } from './types';
import {
  ROOT_CAUSE_LABELS,
  type RootCauseCategory,
  classifyReportRootCauses,
  computeAverageMetric,
  computeDocumentTypeCounts,
  computeRootCauseBreakdown,
  formatDocType,
} from './utils/qaAnalytics';

type TabKey =
  | 'pipeline'
  | 'search'
  | 'quarantine'
  | 'indexed'
  | 'ingest'
  | 'analytics'
  | 'reports'
  | 'audit'
  | 'ops'
  | 'thresholds'
  | 'dynasty';

const TAB_TITLES: Record<TabKey, string> = {
  pipeline: 'Closed-loop overview',
  search: 'Full-text search',
  quarantine: 'Quarantine & remediation',
  indexed: 'Indexed chart retrieval',
  ingest: 'Document intake',
  analytics: 'Operational analytics',
  reports: 'Batch reports',
  audit: 'Audit trail',
  ops: 'Enterprise ops & access',
  thresholds: 'Operational thresholds',
  dynasty: 'Cloud Dynasty',
};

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
  const [remediating, setRemediating] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Filters
  const [batchSearch, setBatchSearch] = useState('');
  const [batchFilter, setBatchFilter] = useState<'ALL' | 'INDEXED' | 'QUARANTINED'>('ALL');
  const [quarantineCause, setQuarantineCause] = useState<'ALL' | RootCauseCategory>('ALL');
  const [retrievalSearch, setRetrievalSearch] = useState('');
  const [retrievalType, setRetrievalType] = useState('ALL');
  const [scrollProgress, setScrollProgress] = useState(0);

  useEffect(() => {
    const handleScroll = () => {
      const scrollable = document.documentElement.scrollHeight - window.innerHeight;
      if (scrollable <= 0) {
        setScrollProgress(0);
        return;
      }
      setScrollProgress(Math.min(100, Math.max(0, (window.scrollY / scrollable) * 100)));
    };
    handleScroll();
    window.addEventListener('scroll', handleScroll, { passive: true });
    window.addEventListener('resize', handleScroll, { passive: true });
    return () => {
      window.removeEventListener('scroll', handleScroll);
      window.removeEventListener('resize', handleScroll);
    };
  }, [activeTab]);

  const loadWorkspace = useCallback(async () => {
    setError(null);
    try {
      const res = await fetch('/api/workspace');
      const contentType = res.headers.get('content-type') || '';
      if (!res.ok) {
        let detail = '';
        if (contentType.includes('application/json')) {
          const body = (await res.json().catch(() => ({}))) as { error?: string };
          detail = body.error ? `: ${body.error}` : '';
        }
        if (res.status === 401) {
          throw new Error(`Authentication required to load workspace (HTTP 401)${detail}`);
        }
        throw new Error(`Failed to load workspace data (HTTP ${res.status}${detail})`);
      }
      if (!contentType.includes('application/json')) {
        throw new Error('Failed to load workspace data: API returned non-JSON response');
      }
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
        `Demo batch ${data.batch.batch_id.slice(0, 8)} completed: ${data.batch.indexed} indexed, ${data.batch.quarantined} quarantined.`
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
      setNotice(
        `${data.report.source_file}: ${data.report.action === 'INDEXED' ? 'Indexed' : 'Quarantined'} (${formatDocType(data.report.classification)})`
      );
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

  const handleRemediate = async (payload: RemediationPayload) => {
    setRemediating(true);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch('/api/remediate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      if (!res.ok) throw new Error('Remediation failed');
      const data = (await res.json()) as { report: QAReport; snapshot: WorkspaceSnapshot };
      setSnapshot(data.snapshot);
      setSelectedReport(data.report);
      setNotice(
        data.report.action === 'INDEXED'
          ? `${data.report.source_file} passed QA and was promoted to Indexed (${data.report.index_record?.barcode ?? 'no barcode'}).`
          : `${data.report.source_file} remains in Quarantine (${data.report.error_count} blocking errors).`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to remediate document');
    } finally {
      setRemediating(false);
    }
  };

  const handleReviewDecision = async (payload: ReviewDecisionPayload) => {
    setRemediating(true);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch('/api/review', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      if (!res.ok) throw new Error('Review action failed');
      const data = (await res.json()) as { report: QAReport; snapshot: WorkspaceSnapshot };
      setSnapshot(data.snapshot);
      setSelectedReport(data.report);
      setNotice(
        payload.decision === 'REJECT'
          ? `Rejected ${payload.file}.`
          : `Requested re-scan for ${payload.file}.`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to record review decision');
    } finally {
      setRemediating(false);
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
  const quarantinedReports = snapshot?.quarantinedReports ?? [];
  const indexedRecords = snapshot?.indexedRecords ?? [];
  const indexedReports = snapshot?.indexedReports ?? [];

  const allWorkspaceReports = useMemo(
    () => [...indexedReports, ...quarantinedReports],
    [indexedReports, quarantinedReports]
  );

  const rootCauseBreakdown = useMemo(
    () => computeRootCauseBreakdown(quarantinedReports),
    [quarantinedReports]
  );

  const docTypeCounts = useMemo(
    () => computeDocumentTypeCounts(indexedRecords),
    [indexedRecords]
  );

  const avgOcr = useMemo(
    () => computeAverageMetric(allWorkspaceReports, 'ocr_confidence'),
    [allWorkspaceReports]
  );

  const avgSharpness = useMemo(
    () => computeAverageMetric(allWorkspaceReports, 'sharpness'),
    [allWorkspaceReports]
  );

  const filteredBatchReports = useMemo(() => {
    const list = latestBatch?.reports ?? [];
    const q = batchSearch.trim().toLowerCase();
    return list.filter((r) => {
      if (batchFilter !== 'ALL' && r.action !== batchFilter) return false;
      if (!q) return true;
      return (
        r.source_file.toLowerCase().includes(q) ||
        r.classification.toLowerCase().includes(q) ||
        (r.extracted_patient_id ?? '').toLowerCase().includes(q) ||
        (r.index_record?.barcode ?? '').toLowerCase().includes(q)
      );
    });
  }, [latestBatch, batchSearch, batchFilter]);

  const filteredQuarantine = useMemo(() => {
    if (quarantineCause === 'ALL') return quarantinedReports;
    return quarantinedReports.filter((r) => classifyReportRootCauses(r).includes(quarantineCause));
  }, [quarantinedReports, quarantineCause]);

  const filteredIndexed = useMemo(() => {
    const q = retrievalSearch.trim().toLowerCase();
    return indexedRecords.filter((rec) => {
      if (retrievalType !== 'ALL' && rec.document_type !== retrievalType) return false;
      if (!q) return true;
      return (
        rec.source_file.toLowerCase().includes(q) ||
        (rec.patient_id ?? '').toLowerCase().includes(q) ||
        (rec.barcode ?? '').toLowerCase().includes(q) ||
        rec.document_type.toLowerCase().includes(q) ||
        (rec.document_date ?? '').toLowerCase().includes(q)
      );
    });
  }, [indexedRecords, retrievalSearch, retrievalType]);

  const totalWorkspaceDocs = indexedRecords.length + quarantinedReports.length;
  const retrievalReadyRate =
    totalWorkspaceDocs > 0 ? (indexedRecords.length / totalWorkspaceDocs) * 100 : 0;

  const navItems: { key: TabKey; label: string; count?: number; icon: React.ReactNode }[] = [
    { key: 'pipeline', label: 'Overview', icon: <LayoutDashboard className="h-4 w-4" /> },
    { key: 'search', label: 'Search', icon: <Search className="h-4 w-4" /> },
    {
      key: 'quarantine',
      label: 'Quarantine',
      count: quarantinedReports.length,
      icon: <FileWarning className="h-4 w-4" />,
    },
    {
      key: 'indexed',
      label: 'Indexed charts',
      count: indexedRecords.length,
      icon: <FileCheck2 className="h-4 w-4" />,
    },
    { key: 'ingest', label: 'Intake', icon: <Upload className="h-4 w-4" /> },
    { key: 'analytics', label: 'Analytics', icon: <BarChart3 className="h-4 w-4" /> },
    {
      key: 'reports',
      label: 'Batch reports',
      count: snapshot?.batchSummaries.length ?? 0,
      icon: <Download className="h-4 w-4" />,
    },
    {
      key: 'audit',
      label: 'Audit trail',
      count: snapshot?.auditEvents?.length ?? 0,
      icon: <History className="h-4 w-4" />,
    },
    {
      key: 'ops',
      label: 'Ops & access',
      icon: <ShieldCheck className="h-4 w-4" />,
    },
    {
      key: 'thresholds',
      label: 'Thresholds',
      icon: <SlidersHorizontal className="h-4 w-4" />,
    },
    {
      key: 'dynasty',
      label: 'Cloud Dynasty',
      icon: <Sparkles className="h-4 w-4" />,
    },
  ];

  return (
    <div className="min-h-screen bg-[#030509] text-[#F4F3EF] lg:flex">
      {/* Desktop Sidebar */}
      <aside className="hidden w-64 shrink-0 flex-col border-r border-[#AAB7C8]/15 bg-[#080F1D]/92 backdrop-blur-md lg:flex">
        <div className="border-b border-[#AAB7C8]/15 px-5 py-5">
          <button
            type="button"
            onClick={() => setActiveTab('dynasty')}
            className="flex w-full items-center gap-3 text-left transition-opacity hover:opacity-90"
          >
            <DynastyEmblem size={32} animated />
            <div className="min-w-0">
              <div className="font-heading text-lg font-medium leading-none tracking-[0.06em] text-[#F4F3EF] whitespace-nowrap">
                CHARTSCAN <span className="text-[#C8A96B]">QA</span>
              </div>
              <p className="mt-1 font-nav text-[10px] uppercase tracking-[0.22em] text-[#AAB7C8]">
                Cloud Dynasty
              </p>
            </div>
          </button>
        </div>

        <nav className="flex-1 space-y-0.5 px-3 py-4">
          {navItems.map((item) => {
            const active = activeTab === item.key;
            return (
              <button
                key={item.key}
                onClick={() => setActiveTab(item.key)}
                data-active={active ? 'true' : 'false'}
                className={`cd-nav-underline flex w-full items-center justify-between gap-2 rounded-[10px] px-3 py-2 text-left font-nav text-[13px] tracking-[0.02em] transition-colors ${
                  active
                    ? 'bg-[#101827]/90 font-medium text-[#F4F3EF]'
                    : 'text-[#929CAB] hover:bg-[#101827]/50 hover:text-[#D9E0E8]'
                }`}
              >
                <span className="flex items-center gap-2.5 whitespace-nowrap">
                  <span className={active ? 'text-[#C8A96B]' : 'text-[#929CAB]'}>{item.icon}</span>
                  {item.label}
                </span>
                {item.count !== undefined && (
                  <span
                    className={`font-mono text-xs tabular-nums ${
                      active ? 'text-[#C8A96B]' : 'text-[#929CAB]'
                    }`}
                  >
                    {item.count}
                  </span>
                )}
              </button>
            );
          })}
        </nav>

        <div className="border-t border-[#AAB7C8]/15 px-5 py-4 text-xs text-[#929CAB]">
          <p className="font-display text-sm italic text-[#D9E0E8]">
            Beyond Boundaries. Beyond Time.
          </p>
          <p className="mt-1 leading-relaxed text-[11px]">
            Closed-loop scan QA and indexing gates to prevent chart retrieval failures.
          </p>
        </div>
      </aside>

      {/* Main Content Shell */}
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-30 border-b border-[#AAB7C8]/15 bg-[#080F1D]/85 backdrop-blur-md">
          {/* Celestial Scroll Progress Indicator */}
          <div className="h-[2px] w-full bg-transparent" aria-hidden="true">
            <div
              className="h-full bg-gradient-to-r from-[#C8A96B] via-[#AAB7C8] to-[#315D91] transition-[width] duration-150 ease-out"
              style={{ width: `${scrollProgress}%` }}
            />
          </div>
          <div className="flex flex-wrap items-center justify-between gap-4 px-5 py-3.5 lg:px-8">
            <div className="min-w-0 flex items-center gap-2.5 text-sm">
              <span className="flex items-center gap-2 lg:hidden whitespace-nowrap">
                <DynastyEmblem size={22} />
                <span className="font-heading text-base font-medium tracking-[0.06em] text-[#F4F3EF]">
                  CHARTSCAN <span className="text-[#C8A96B]">QA</span>
                </span>
              </span>
              <span className="hidden font-mono text-[10px] uppercase tracking-[0.2em] text-[#AAB7C8] lg:inline">
                Cloud Dynasty
              </span>
              <span className="hidden text-[#929CAB]/60 lg:inline" aria-hidden="true">
                /
              </span>
              <h1 className="truncate font-heading text-2xl font-medium leading-none tracking-[0.01em] text-[#F4F3EF] whitespace-nowrap">
                {TAB_TITLES[activeTab]}
              </h1>
            </div>

            <div className="flex items-center gap-2.5 shrink-0">
              <button
                onClick={loadWorkspace}
                disabled={loading}
                className="inline-flex items-center gap-1.5 rounded-[10px] border border-[#AAB7C8]/20 bg-[#101827]/80 px-3 py-2 font-nav text-xs font-medium tracking-[0.04em] text-[#D9E0E8] whitespace-nowrap transition-colors hover:border-[#315D91] disabled:opacity-50"
              >
                <RefreshCw className="h-3.5 w-3.5" />
                Refresh
              </button>
              <button
                onClick={runDemo}
                disabled={loading}
                className="cd-btn-metallic inline-flex items-center gap-1.5 rounded-[10px] px-4 py-2 font-nav text-xs font-semibold tracking-[0.08em] uppercase whitespace-nowrap disabled:opacity-50"
              >
                <Play className="h-3.5 w-3.5 text-[#C8A96B]" />
                {loading ? 'Running...' : 'Run demo batch'}
              </button>
            </div>
          </div>

          {/* Mobile Nav */}
          <nav className="flex gap-1 overflow-x-auto border-t border-[#AAB7C8]/15 px-4 lg:hidden">
            {navItems.map((item) => {
              const active = activeTab === item.key;
              return (
                <button
                  key={item.key}
                  onClick={() => setActiveTab(item.key)}
                  data-active={active ? 'true' : 'false'}
                  className={`cd-nav-underline shrink-0 px-3 py-2.5 font-nav text-xs font-medium whitespace-nowrap transition-colors ${
                    active ? 'text-[#F4F3EF]' : 'text-[#929CAB]'
                  }`}
                >
                  {item.label}
                  {item.count !== undefined ? ` (${item.count})` : ''}
                </button>
              );
            })}
          </nav>
        </header>

        <main className="mx-auto w-full max-w-[1440px] flex-1 px-5 py-6 lg:px-8">
          {error && (
            <div className="mb-5 rounded-[12px] border border-red-500/40 bg-red-950/30 px-4 py-2.5 text-sm text-red-200">
              {error}
            </div>
          )}
          {notice && (
            <div className="mb-5 rounded-[12px] border border-[#C8A96B]/40 bg-[#C8A96B]/10 px-4 py-2.5 text-sm text-[#F4F3EF]">
              {notice}
            </div>
          )}

          {activeTab === 'pipeline' && (
            <div className="space-y-8">
              {/* Primary Operational KPI Row */}
              <section className="grid grid-cols-2 divide-y divide-[#252F3D] border-y border-[#252F3D] sm:grid-cols-3 sm:divide-y-0 lg:grid-cols-5 lg:divide-x">
                <StatCell
                  label="Indexed charts"
                  value={indexedRecords.length}
                  sub="Retrieval-ready"
                  tone="ok"
                />
                <StatCell
                  label="Quarantined"
                  value={quarantinedReports.length}
                  sub="Needs review or re-scan"
                  tone={quarantinedReports.length > 0 ? 'danger' : 'default'}
                />
                <StatCell
                  label="Retrieval readiness"
                  value={`${retrievalReadyRate.toFixed(1)}%`}
                  sub={`${indexedRecords.length} of ${totalWorkspaceDocs} docs`}
                  tone="gold"
                />
                <StatCell
                  label="Mean OCR confidence"
                  value={avgOcr !== null ? avgOcr.toFixed(1) : '—'}
                  sub={`Gate min ${snapshot?.config.min_ocr_confidence ?? 55}`}
                />
                <StatCell
                  label="Mean sharpness"
                  value={avgSharpness !== null ? avgSharpness.toFixed(1) : '—'}
                  sub={`Gate min ${snapshot?.config.min_sharpness ?? 40}`}
                />
              </section>

              {/* Two-Column Mechanism & Root-Cause Breakdown */}
              <section className="grid gap-8 lg:grid-cols-2">
                <div className="space-y-4">
                  <div className="border-b border-[#252F3D] pb-3">
                    <h2 className="text-sm font-semibold text-[#F4F3EF]">
                      Closed-loop residual paper workflow
                    </h2>
                    <p className="mt-0.5 text-xs text-[#929CAB]">
                      Unit paper must clear quality, classification, and identity gates before promotion.
                    </p>
                  </div>
                  <ol className="divide-y divide-[#252F3D]">
                    {[
                      {
                        step: '01',
                        title: 'Ingest & scan QA',
                        detail: 'Checks sharpness, contrast, brightness, skew, coverage, OCR confidence.',
                        metric: `${allWorkspaceReports.length} evaluated`,
                      },
                      {
                        step: '02',
                        title: 'Document classification',
                        detail: 'Maps text to 18 clinical document types with confidence gating.',
                        metric: `${allWorkspaceReports.filter((r) => r.classification !== 'UNKNOWN').length} classified`,
                      },
                      {
                        step: '03',
                        title: 'Identity & date indexing',
                        detail: 'Extracts MRN / patient ID and normalized ISO document date.',
                        metric: `${allWorkspaceReports.filter((r) => r.extracted_patient_id).length} with MRN`,
                      },
                      {
                        step: '04',
                        title: 'Barcode & promotion',
                        detail: `Assigns deterministic CD- token. Failed scans retry up to ${snapshot?.config.max_auto_retry ?? 2} times before quarantine.`,
                        metric: `${indexedRecords.length} promoted`,
                      },
                    ].map((item) => (
                      <li
                        key={item.step}
                        className="flex items-start justify-between gap-4 py-3 first:pt-0"
                      >
                        <div className="flex gap-3">
                          <span className="font-mono text-xs tabular-nums text-[#C8A96B]">
                            {item.step}
                          </span>
                          <div>
                            <div className="text-sm font-medium text-[#F4F3EF]">{item.title}</div>
                            <p className="mt-0.5 text-xs leading-relaxed text-[#929CAB]">
                              {item.detail}
                            </p>
                          </div>
                        </div>
                        <span className="shrink-0 font-mono text-xs tabular-nums text-[#D9E0E8]">
                          {item.metric}
                        </span>
                      </li>
                    ))}
                  </ol>
                </div>

                <div className="space-y-4">
                  <div className="flex items-baseline justify-between gap-2 border-b border-[#252F3D] pb-3">
                    <div>
                      <h2 className="text-sm font-semibold text-[#F4F3EF]">
                        Quarantine root causes
                      </h2>
                      <p className="mt-0.5 text-xs text-[#929CAB]">
                        Separates unit scanner/prep defects from labeling or MRN gaps.
                      </p>
                    </div>
                    {quarantinedReports.length > 0 && (
                      <button
                        onClick={() => setActiveTab('quarantine')}
                        className="text-xs font-medium text-[#C8A96B] whitespace-nowrap hover:underline"
                      >
                        Open queue
                      </button>
                    )}
                  </div>

                  {rootCauseBreakdown.length === 0 ? (
                    <div className="py-8 text-sm text-emerald-300">
                      No active quarantine flags. All evaluated documents passed indexing gates.
                    </div>
                  ) : (
                    <div className="space-y-4">
                      {rootCauseBreakdown.map((item) => (
                        <div key={item.category}>
                          <div className="flex items-baseline justify-between text-xs">
                            <span className="text-[#D9E0E8]">{item.label}</span>
                            <span className="font-mono tabular-nums text-[#AAB7C8]">
                              {item.count} flag{item.count === 1 ? '' : 's'} ·{' '}
                              {(item.share * 100).toFixed(0)}%
                            </span>
                          </div>
                          <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded bg-[#101827]">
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

              {/* Latest Batch Results Grid */}
              <section className="space-y-3">
                <div className="flex flex-wrap items-end justify-between gap-3 border-b border-[#252F3D] pb-3">
                  <div>
                    <h2 className="text-sm font-semibold text-[#F4F3EF]">Latest batch results</h2>
                    <p className="mt-0.5 font-mono text-xs text-[#929CAB]">
                      {latestBatch
                        ? `${latestBatch.batch_id} · ${latestBatch.total} docs · ${(latestBatch.pass_rate * 100).toFixed(1)}% pass rate`
                        : 'No batches executed yet'}
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <div className="relative">
                      <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-[#929CAB]" />
                      <input
                        type="text"
                        value={batchSearch}
                        onChange={(e) => setBatchSearch(e.target.value)}
                        placeholder="Filter file, MRN, barcode"
                        className="w-48 rounded border border-[#252F3D] bg-[#080F1D] py-1.5 pl-8 pr-3 text-xs text-[#F4F3EF] placeholder:text-[#929CAB]/60 focus:border-[#C8A96B] focus:outline-none"
                      />
                    </div>
                    <div className="inline-flex rounded border border-[#252F3D] bg-[#080F1D] p-0.5 text-xs">
                      {(['ALL', 'INDEXED', 'QUARANTINED'] as const).map((status) => (
                        <button
                          key={status}
                          onClick={() => setBatchFilter(status)}
                          className={`rounded px-2.5 py-1 transition-colors ${
                            batchFilter === status
                              ? 'bg-[#101827] text-[#F4F3EF]'
                              : 'text-[#929CAB] hover:text-[#D9E0E8]'
                          }`}
                        >
                          {status === 'ALL'
                            ? 'All'
                            : status === 'INDEXED'
                              ? 'Indexed'
                              : 'Quarantined'}
                        </button>
                      ))}
                    </div>
                    {latestBatch && (
                      <button
                        onClick={() =>
                          downloadJson(`batch_${latestBatch.batch_id}.json`, latestBatch)
                        }
                        className="rounded border border-[#252F3D] bg-[#080F1D] px-3 py-1.5 text-xs text-[#D9E0E8] hover:border-[#C8A96B]"
                      >
                        Export JSON
                      </button>
                    )}
                  </div>
                </div>

                <div className="overflow-x-auto border border-[#252F3D] bg-[#080F1D]">
                  <table className="w-full text-left text-sm">
                    <thead className="border-b border-[#252F3D] bg-[#101827] text-xs font-medium text-[#929CAB]">
                      <tr>
                        <th className="px-4 py-2.5">Source file</th>
                        <th className="px-4 py-2.5">Document type</th>
                        <th className="px-4 py-2.5">MRN</th>
                        <th className="px-4 py-2.5 text-right">OCR</th>
                        <th className="px-4 py-2.5 text-right">Sharpness</th>
                        <th className="px-4 py-2.5">Outcome</th>
                        <th className="px-4 py-2.5 text-right">Findings</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#252F3D]">
                      {filteredBatchReports.map((report) => (
                        <tr
                          key={report.report_id}
                          onClick={() => setSelectedReport(report)}
                          className="cursor-pointer transition-colors hover:bg-[#101827]"
                        >
                          <td className="px-4 py-2.5 font-mono text-xs text-[#F4F3EF]">
                            {report.source_file}
                          </td>
                          <td className="px-4 py-2.5 text-xs text-[#D9E0E8]">
                            {formatDocType(report.classification)}
                          </td>
                          <td className="px-4 py-2.5 font-mono text-xs text-[#AAB7C8]">
                            {report.extracted_patient_id || '—'}
                          </td>
                          <td className="px-4 py-2.5 text-right font-mono text-xs tabular-nums text-[#D9E0E8]">
                            {report.metrics.ocr_confidence?.toFixed(1) ?? '—'}
                          </td>
                          <td className="px-4 py-2.5 text-right font-mono text-xs tabular-nums text-[#D9E0E8]">
                            {report.metrics.sharpness?.toFixed(1) ?? '—'}
                          </td>
                          <td className="px-4 py-2.5 text-xs">
                            <StatusLabel status={report.action} />
                          </td>
                          <td className="px-4 py-2.5 text-right font-mono text-xs tabular-nums text-[#929CAB]">
                            {report.error_count} err · {report.warning_count} warn
                          </td>
                        </tr>
                      ))}
                      {filteredBatchReports.length === 0 && (
                        <tr>
                          <td colSpan={7} className="px-4 py-8 text-center text-sm text-[#929CAB]">
                            No matching documents in the latest batch.
                          </td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                </div>
              </section>
            </div>
          )}

          {activeTab === 'quarantine' && (
            <div className="space-y-5">
              <div className="flex flex-wrap items-end justify-between gap-3 border-b border-[#252F3D] pb-4">
                <div>
                  <h2 className="text-base font-semibold text-[#F4F3EF]">
                    Quarantine & remediation queue
                  </h2>
                  <p className="mt-0.5 text-sm text-[#929CAB]">
                    Select any blocked scan to correct missing MRN, classify document type, or apply re-scan metrics.
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-1 rounded border border-[#252F3D] bg-[#080F1D] p-1 text-xs">
                  {(['ALL', 'SCAN_QUALITY', 'MISSING_MRN', 'UNCLASSIFIED_TYPE'] as const).map(
                    (cause) => (
                      <button
                        key={cause}
                        onClick={() => setQuarantineCause(cause)}
                        className={`rounded px-2.5 py-1 whitespace-nowrap transition-colors ${
                          quarantineCause === cause
                            ? 'bg-[#101827] text-[#F4F3EF]'
                            : 'text-[#929CAB] hover:text-[#D9E0E8]'
                        }`}
                      >
                        {cause === 'ALL' ? 'All' : ROOT_CAUSE_LABELS[cause]}
                      </button>
                    )
                  )}
                </div>
              </div>

              <div className="overflow-x-auto border border-[#252F3D] bg-[#080F1D]">
                <table className="w-full text-left text-sm">
                  <thead className="border-b border-[#252F3D] bg-[#101827] text-xs font-medium text-[#929CAB]">
                    <tr>
                      <th className="px-4 py-2.5">Source file</th>
                      <th className="px-4 py-2.5">Root cause</th>
                      <th className="px-4 py-2.5 text-right">Retries</th>
                      <th className="px-4 py-2.5">Primary finding</th>
                      <th className="px-4 py-2.5 text-right">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#252F3D]">
                    {filteredQuarantine.map((report) => {
                      const causes = classifyReportRootCauses(report);
                      return (
                        <tr
                          key={report.report_id}
                          onClick={() => setSelectedReport(report)}
                          className="cursor-pointer transition-colors hover:bg-[#101827]"
                        >
                          <td className="px-4 py-3 font-mono text-xs text-[#F4F3EF]">
                            {report.source_file}
                          </td>
                          <td className="px-4 py-3 text-xs text-[#D9E0E8]">
                            {causes.map((c) => ROOT_CAUSE_LABELS[c]).join(' · ')}
                          </td>
                          <td className="px-4 py-3 text-right font-mono text-xs tabular-nums text-[#AAB7C8]">
                            {report.retry_count}
                          </td>
                          <td className="px-4 py-3 text-xs text-red-200">
                            {report.findings[0]?.message || 'Blocked by gate'}
                          </td>
                          <td className="px-4 py-3 text-right">
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                setSelectedReport(report);
                              }}
                              className="text-xs font-semibold text-[#C8A96B] hover:underline"
                            >
                              Remediate
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                    {filteredQuarantine.length === 0 && (
                      <tr>
                        <td colSpan={5} className="px-4 py-10 text-center text-sm text-[#929CAB]">
                          No quarantined documents match this filter.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {activeTab === 'indexed' && (
            <div className="space-y-6">
              <div className="flex flex-wrap items-end justify-between gap-3 border-b border-[#252F3D] pb-4">
                <div>
                  <h2 className="text-base font-semibold text-[#F4F3EF]">
                    Indexed chart retrieval
                  </h2>
                  <p className="mt-0.5 text-sm text-[#929CAB]">
                    Search promoted records by MRN, deterministic barcode token, document type, or date.
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <div className="relative">
                    <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-[#929CAB]" />
                    <input
                      type="text"
                      value={retrievalSearch}
                      onChange={(e) => setRetrievalSearch(e.target.value)}
                      placeholder="Search MRN, CD- barcode, file"
                      className="w-60 rounded border border-[#252F3D] bg-[#080F1D] py-1.5 pl-8 pr-3 text-xs text-[#F4F3EF] placeholder:text-[#929CAB]/60 focus:border-[#C8A96B] focus:outline-none"
                    />
                  </div>
                  <select
                    value={retrievalType}
                    onChange={(e) => setRetrievalType(e.target.value)}
                    className="rounded border border-[#252F3D] bg-[#080F1D] px-2.5 py-1.5 text-xs text-[#F4F3EF] focus:border-[#C8A96B] focus:outline-none"
                  >
                    <option value="ALL">All types</option>
                    {docTypeCounts.map((t) => (
                      <option key={t.type} value={t.type}>
                        {t.label} ({t.count})
                      </option>
                    ))}
                  </select>
                  <a
                    href="/api/export/indexed.csv"
                    className="rounded border border-[#252F3D] bg-[#080F1D] px-2.5 py-1.5 text-xs text-[#D9E0E8] hover:border-[#C8A96B]"
                  >
                    CSV
                  </a>
                  <a
                    href="/api/export/indexed.csv?redact=true"
                    className="rounded border border-[#252F3D] bg-[#080F1D] px-2.5 py-1.5 text-xs text-[#C8A96B] hover:border-[#C8A96B]"
                  >
                    Redacted CSV
                  </a>
                </div>
              </div>

              {docTypeCounts.length > 0 && (
                <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
                  {docTypeCounts.map((t) => (
                    <div key={t.type} className="border-t border-[#252F3D] pt-2.5">
                      <div className="flex items-baseline justify-between text-xs">
                        <span className="text-[#D9E0E8]">{t.label}</span>
                        <span className="font-mono tabular-nums text-[#C8A96B]">{t.count}</span>
                      </div>
                      <div className="mt-1.5 h-1 w-full bg-[#101827]">
                        <div
                          className="h-full bg-[#315D91]"
                          style={{ width: `${Math.max(8, t.share * 100)}%` }}
                        />
                      </div>
                    </div>
                  ))}
                </div>
              )}

              <div className="overflow-x-auto border border-[#252F3D] bg-[#080F1D]">
                <table className="w-full text-left text-sm">
                  <thead className="border-b border-[#252F3D] bg-[#101827] text-xs font-medium text-[#929CAB]">
                    <tr>
                      <th className="px-4 py-2.5">Barcode</th>
                      <th className="px-4 py-2.5">Patient ID / MRN</th>
                      <th className="px-4 py-2.5">Document type</th>
                      <th className="px-4 py-2.5">Document date</th>
                      <th className="px-4 py-2.5">Source file</th>
                      <th className="px-4 py-2.5 text-right">OCR</th>
                      <th className="px-4 py-2.5 text-right">Export</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#252F3D]">
                    {filteredIndexed.map((rec) => {
                      const matchedReport = indexedReports.find(
                        (r) => r.source_file === rec.source_file
                      );
                      return (
                        <tr
                          key={rec.record_id}
                          onClick={() => matchedReport && setSelectedReport(matchedReport)}
                          className="cursor-pointer transition-colors hover:bg-[#101827]"
                        >
                          <td className="px-4 py-2.5 font-mono text-xs text-[#C8A96B]">
                            {rec.barcode || '—'}
                          </td>
                          <td className="px-4 py-2.5 font-mono text-xs text-[#F4F3EF]">
                            {rec.patient_id || '—'}
                          </td>
                          <td className="px-4 py-2.5 text-xs text-[#D9E0E8]">
                            {formatDocType(rec.document_type)}
                          </td>
                          <td className="px-4 py-2.5 font-mono text-xs tabular-nums text-[#AAB7C8]">
                            {rec.document_date || '—'}
                          </td>
                          <td className="px-4 py-2.5 font-mono text-xs text-[#929CAB]">
                            {rec.source_file}
                          </td>
                          <td className="px-4 py-2.5 text-right font-mono text-xs tabular-nums text-[#D9E0E8]">
                            {rec.ocr_confidence.toFixed(1)}
                          </td>
                          <td className="px-4 py-2.5 text-right">
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                downloadJson(`${rec.source_file}_index.json`, rec);
                              }}
                              className="text-xs font-medium text-[#D9E0E8] hover:text-[#C8A96B]"
                            >
                              JSON
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                    {filteredIndexed.length === 0 && (
                      <tr>
                        <td colSpan={7} className="px-4 py-10 text-center text-sm text-[#929CAB]">
                          No indexed records match this query.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {activeTab === 'search' && (
            <SearchPanel onSelectReport={(report) => setSelectedReport(report)} />
          )}

          {activeTab === 'analytics' && (
            <AnalyticsPanel refreshKey={snapshot?.auditEvents?.length ?? 0} />
          )}

          {activeTab === 'ingest' && (
            <IngestPanel
              onProcessSingle={processSingle}
              onProcessBatch={processBatch}
              loading={loading}
            />
          )}

          {activeTab === 'reports' && (
            <div className="space-y-5">
              <div className="border-b border-[#252F3D] pb-4">
                <h2 className="text-base font-semibold text-[#F4F3EF]">Batch reports</h2>
                <p className="mt-0.5 text-sm text-[#929CAB]">
                  Historical batch runs saved under <span className="font-mono">demo_workspace/reports</span>.
                </p>
              </div>

              <div className="overflow-x-auto border border-[#252F3D] bg-[#080F1D]">
                <table className="w-full text-left text-sm">
                  <thead className="border-b border-[#252F3D] bg-[#101827] text-xs font-medium text-[#929CAB]">
                    <tr>
                      <th className="px-4 py-2.5">Batch ID</th>
                      <th className="px-4 py-2.5">Started</th>
                      <th className="px-4 py-2.5 text-right">Total</th>
                      <th className="px-4 py-2.5 text-right">Indexed</th>
                      <th className="px-4 py-2.5 text-right">Quarantined</th>
                      <th className="px-4 py-2.5 text-right">Pass rate</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#252F3D]">
                    {snapshot?.batchSummaries.map((b) => (
                      <tr
                        key={b.batch_id}
                        onClick={() => openBatchReport(b.batch_id)}
                        className="cursor-pointer transition-colors hover:bg-[#101827]"
                      >
                        <td className="px-4 py-2.5 font-mono text-xs text-[#C8A96B]">
                          {b.batch_id}
                        </td>
                        <td className="px-4 py-2.5 font-mono text-xs tabular-nums text-[#AAB7C8]">
                          {new Date(b.started_at).toLocaleString()}
                        </td>
                        <td className="px-4 py-2.5 text-right font-mono text-xs tabular-nums text-[#F4F3EF]">
                          {b.total}
                        </td>
                        <td className="px-4 py-2.5 text-right font-mono text-xs tabular-nums text-emerald-300">
                          {b.indexed}
                        </td>
                        <td className="px-4 py-2.5 text-right font-mono text-xs tabular-nums text-red-300">
                          {b.quarantined}
                        </td>
                        <td className="px-4 py-2.5 text-right font-mono text-xs tabular-nums text-[#F4F3EF]">
                          {(b.pass_rate * 100).toFixed(1)}%
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              {selectedBatch && (
                <div className="border-t border-[#252F3D] pt-5">
                  <div className="flex flex-wrap items-center justify-between gap-2 pb-3">
                    <div>
                      <h3 className="font-mono text-sm font-semibold text-[#F4F3EF]">
                        {selectedBatch.batch_id}
                      </h3>
                      <p className="text-xs text-[#929CAB]">
                        {selectedBatch.total} documents · {selectedBatch.indexed} indexed ·{' '}
                        {selectedBatch.quarantined} quarantined
                      </p>
                    </div>
                    <div className="flex gap-2">
                      <a
                        href={`/api/export/batch/${encodeURIComponent(selectedBatch.batch_id)}.csv?redact=true`}
                        className="rounded border border-[#252F3D] bg-[#080F1D] px-3 py-1.5 text-xs text-[#C8A96B] hover:border-[#C8A96B]"
                      >
                        Export CSV (redacted)
                      </a>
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
                  <pre className="max-h-96 overflow-auto rounded border border-[#252F3D] bg-[#080F1D] p-4 font-mono text-xs text-[#D9E0E8]">
                    {JSON.stringify(selectedBatch, null, 2)}
                  </pre>
                </div>
              )}
            </div>
          )}

          {activeTab === 'audit' && (
            <div className="space-y-5">
              <div className="flex flex-wrap items-end justify-between gap-3 border-b border-[#252F3D] pb-4">
                <div>
                  <h2 className="text-base font-semibold text-[#F4F3EF]">Audit trail</h2>
                  <p className="mt-0.5 text-sm text-[#929CAB]">
                    Append-only event history recorded in{' '}
                    <span className="font-mono">demo_workspace/audit/audit_log.jsonl</span>.
                  </p>
                </div>
                <div className="flex gap-2">
                  <a
                    href="/api/export/audit.csv"
                    className="rounded border border-[#252F3D] bg-[#080F1D] px-3 py-1.5 text-xs text-[#C8A96B] hover:border-[#C8A96B]"
                  >
                    Export CSV
                  </a>
                  <a
                    href="/api/export/audit.json"
                    className="rounded border border-[#252F3D] bg-[#080F1D] px-3 py-1.5 text-xs text-[#D9E0E8] hover:border-[#C8A96B]"
                  >
                    Export JSON
                  </a>
                </div>
              </div>

              <div className="overflow-x-auto border border-[#252F3D] bg-[#080F1D]">
                <table className="w-full text-left text-sm">
                  <thead className="border-b border-[#252F3D] bg-[#101827] text-xs font-medium text-[#929CAB]">
                    <tr>
                      <th className="px-4 py-2.5">Timestamp</th>
                      <th className="px-4 py-2.5">Event</th>
                      <th className="px-4 py-2.5">Actor</th>
                      <th className="px-4 py-2.5">Source file</th>
                      <th className="px-4 py-2.5">Summary</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#252F3D]">
                    {(snapshot?.auditEvents ?? []).map((ev) => (
                      <tr key={ev.event_id}>
                        <td className="px-4 py-2.5 font-mono text-xs tabular-nums text-[#AAB7C8] whitespace-nowrap">
                          {new Date(ev.timestamp).toLocaleString()}
                        </td>
                        <td className="px-4 py-2.5 font-mono text-xs text-[#C8A96B] whitespace-nowrap">
                          {ev.event_type}
                        </td>
                        <td className="px-4 py-2.5 text-xs text-[#D9E0E8]">{ev.actor}</td>
                        <td className="px-4 py-2.5 font-mono text-xs text-[#929CAB]">
                          {ev.source_file || '—'}
                        </td>
                        <td className="px-4 py-2.5 text-xs text-[#D9E0E8]">{ev.summary}</td>
                      </tr>
                    ))}
                    {(!snapshot?.auditEvents || snapshot.auditEvents.length === 0) && (
                      <tr>
                        <td colSpan={5} className="px-4 py-10 text-center text-sm text-[#929CAB]">
                          No audit events recorded yet. Run a demo batch or process a document.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {activeTab === 'ops' && (
            <EnterpriseOpsPanel
              onWorkspaceUpdated={(snap) => setSnapshot(snap)}
              onSelectReport={(report) => setSelectedReport(report)}
            />
          )}

          {activeTab === 'thresholds' && snapshot && (
            <ThresholdsPanel
              config={snapshot.config}
              onSave={saveConfig}
              onReset={resetConfig}
              loading={loading}
            />
          )}

          {activeTab === 'dynasty' && (
            <DynastyBrandView
              indexedCount={indexedRecords.length}
              quarantinedCount={quarantinedReports.length}
              batchCount={snapshot?.batchSummaries.length ?? 0}
              onDiscoverVision={() => setActiveTab('analytics')}
              onOpenOverview={() => setActiveTab('pipeline')}
            />
          )}

          {activeTab !== 'dynasty' && (
            <footer className="mt-14 border-t border-[#AAB7C8]/15 pt-8 pb-4 text-center">
              <div className="font-heading text-2xl font-medium tracking-[0.18em] text-[#D9E0E8]/75 sm:text-3xl">
                CLOUD DYNASTY
              </div>
              <p className="mt-1.5 font-mono text-[10px] uppercase tracking-[0.22em] text-[#929CAB]">
                Beyond Boundaries. Beyond Time. · Built on Vision. United by Purpose. Defined by Infinity.
              </p>
            </footer>
          )}
        </main>
      </div>

      {selectedReport && (
        <ReportDetailDrawer
          report={selectedReport}
          onClose={() => setSelectedReport(null)}
          onRemediate={handleRemediate}
          onReviewDecision={handleReviewDecision}
          remediating={remediating}
        />
      )}
    </div>
  );
}

function StatCell({
  label,
  value,
  sub,
  tone = 'default',
}: {
  label: string;
  value: number | string;
  sub: string;
  tone?: 'default' | 'ok' | 'gold' | 'danger';
}) {
  const color =
    tone === 'ok'
      ? 'text-emerald-300'
      : tone === 'gold'
        ? 'text-[#C8A96B]'
        : tone === 'danger'
          ? 'text-red-300'
          : 'text-[#F4F3EF]';

  return (
    <div className="px-4 py-4 first:pl-0 last:pr-0 lg:px-5">
      <div className="text-xs text-[#929CAB]">{label}</div>
      <div className={`mt-1 font-mono text-2xl font-semibold tabular-nums ${color}`}>{value}</div>
      <div className="mt-1 text-xs text-[#929CAB]">{sub}</div>
    </div>
  );
}
