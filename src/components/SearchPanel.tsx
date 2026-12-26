import React, { useCallback, useEffect, useState } from 'react';
import { Bookmark, Search, Trash2 } from 'lucide-react';
import { DocumentType, type QAReport } from '../chartscan/models';
import type { SavedSearch, SearchQuery, SearchResponse } from '../chartscan/search';
import { formatDocType } from '../utils/qaAnalytics';
import { StatusLabel } from './ReportDetailDrawer';

interface SearchPanelProps {
  onSelectReport: (report: QAReport) => void;
}

const DOC_TYPES = Object.values(DocumentType);

export function SearchPanel({ onSelectReport }: SearchPanelProps) {
  const [q, setQ] = useState('');
  const [mrn, setMrn] = useState('');
  const [barcode, setBarcode] = useState('');
  const [docType, setDocType] = useState('ALL');
  const [action, setAction] = useState('ALL');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [sort, setSort] = useState<'newest' | 'oldest' | 'ocr_desc' | 'file_asc'>('newest');
  const [page, setPage] = useState(1);

  const [results, setResults] = useState<SearchResponse | null>(null);
  const [savedSearches, setSavedSearches] = useState<SavedSearch[]>([]);
  const [saveName, setSaveName] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const runSearch = useCallback(
    async (targetPage = page) => {
      setLoading(true);
      setError(null);
      try {
        const sp = new URLSearchParams();
        if (q.trim()) sp.set('q', q.trim());
        if (mrn.trim()) sp.set('mrn', mrn.trim());
        if (barcode.trim()) sp.set('barcode', barcode.trim());
        if (docType !== 'ALL') sp.set('type', docType);
        if (action !== 'ALL') sp.set('action', action);
        if (dateFrom) sp.set('date_from', dateFrom);
        if (dateTo) sp.set('date_to', dateTo);
        sp.set('sort', sort);
        sp.set('page', String(targetPage));
        sp.set('limit', '15');

        const res = await fetch(`/api/search?${sp.toString()}`);
        if (!res.ok) throw new Error('Search request failed');
        setResults((await res.json()) as SearchResponse);
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Unable to search workspace');
      } finally {
        setLoading(false);
      }
    },
    [q, mrn, barcode, docType, action, dateFrom, dateTo, sort, page]
  );

  const loadSaved = useCallback(async () => {
    try {
      const res = await fetch('/api/saved-searches');
      if (res.ok) {
        const data = (await res.json()) as { savedSearches: SavedSearch[] };
        setSavedSearches(data.savedSearches);
      }
    } catch {
      // Non-blocking
    }
  }, []);

  useEffect(() => {
    loadSaved();
    runSearch(1);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setPage(1);
    runSearch(1);
  };

  const handleSave = async () => {
    const trimmed = saveName.trim();
    if (!trimmed) return;
    const query: SearchQuery = {
      q: q.trim() || undefined,
      mrn: mrn.trim() || undefined,
      barcode: barcode.trim() || undefined,
      document_type: docType !== 'ALL' ? docType : undefined,
      action: action !== 'ALL' ? action : undefined,
      date_from: dateFrom || undefined,
      date_to: dateTo || undefined,
      sort,
    };
    const res = await fetch('/api/saved-searches', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: trimmed, query }),
    });
    if (res.ok) {
      const data = (await res.json()) as { savedSearches: SavedSearch[] };
      setSavedSearches(data.savedSearches);
      setSaveName('');
    }
  };

  const applySaved = (saved: SavedSearch) => {
    const sq = saved.query;
    setQ(sq.q ?? '');
    setMrn(sq.mrn ?? '');
    setBarcode(sq.barcode ?? '');
    setDocType(sq.document_type ?? 'ALL');
    setAction(sq.action ?? 'ALL');
    setDateFrom(sq.date_from ?? '');
    setDateTo(sq.date_to ?? '');
    setSort(sq.sort ?? 'newest');
    setPage(1);
    setTimeout(() => runSearch(1), 0);
  };

  const deleteSaved = async (id: string) => {
    const res = await fetch(`/api/saved-searches/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    });
    if (res.ok) {
      const data = (await res.json()) as { savedSearches: SavedSearch[] };
      setSavedSearches(data.savedSearches);
    }
  };

  return (
    <div className="space-y-6">
      <div className="border-b border-[#252F3D] pb-4">
        <h2 className="text-base font-semibold text-[#F4F3EF]">Full-text search & retrieval</h2>
        <p className="mt-0.5 text-sm text-[#929CAB]">
          Query OCR text, MRN, barcode, provider, department, document type, and date ranges.
        </p>
      </div>

      <form onSubmit={handleSubmit} className="space-y-4">
        <div className="grid gap-3 md:grid-cols-4">
          <label className="relative block md:col-span-2">
            <span className="text-xs text-[#929CAB]">Full-text query</span>
            <div className="relative mt-1">
              <Search className="pointer-events-none absolute left-2.5 top-2.5 h-3.5 w-3.5 text-[#929CAB]" />
              <input
                type="text"
                value={q}
                onChange={(e) => setQ(e.target.value)}
                placeholder="Search OCR text, provider, encounter, file"
                className="w-full rounded border border-[#252F3D] bg-[#080F1D] py-2 pl-8 pr-3 text-sm text-[#F4F3EF] placeholder:text-[#929CAB]/60 focus:border-[#C8A96B] focus:outline-none"
              />
            </div>
          </label>
          <label className="block">
            <span className="text-xs text-[#929CAB]">MRN / Patient ID</span>
            <input
              type="text"
              value={mrn}
              onChange={(e) => setMrn(e.target.value)}
              placeholder="e.g. MRN-4829"
              className="mt-1 w-full rounded border border-[#252F3D] bg-[#080F1D] px-3 py-2 font-mono text-sm text-[#F4F3EF] focus:border-[#C8A96B] focus:outline-none"
            />
          </label>
          <label className="block">
            <span className="text-xs text-[#929CAB]">Barcode</span>
            <input
              type="text"
              value={barcode}
              onChange={(e) => setBarcode(e.target.value)}
              placeholder="CD-..."
              className="mt-1 w-full rounded border border-[#252F3D] bg-[#080F1D] px-3 py-2 font-mono text-sm text-[#F4F3EF] focus:border-[#C8A96B] focus:outline-none"
            />
          </label>
        </div>

        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
          <label className="block">
            <span className="text-xs text-[#929CAB]">Document type</span>
            <select
              value={docType}
              onChange={(e) => setDocType(e.target.value)}
              className="mt-1 w-full rounded border border-[#252F3D] bg-[#080F1D] px-2.5 py-2 text-xs text-[#F4F3EF] focus:border-[#C8A96B] focus:outline-none"
            >
              <option value="ALL">All types</option>
              {DOC_TYPES.map((t) => (
                <option key={t} value={t}>
                  {formatDocType(t)}
                </option>
              ))}
            </select>
          </label>
          <label className="block">
            <span className="text-xs text-[#929CAB]">Outcome</span>
            <select
              value={action}
              onChange={(e) => setAction(e.target.value)}
              className="mt-1 w-full rounded border border-[#252F3D] bg-[#080F1D] px-2.5 py-2 text-xs text-[#F4F3EF] focus:border-[#C8A96B] focus:outline-none"
            >
              <option value="ALL">All outcomes</option>
              <option value="INDEXED">Indexed</option>
              <option value="QUARANTINED">Quarantined</option>
              <option value="MANUAL_REVIEW">Manual review</option>
              <option value="REJECTED">Rejected</option>
            </select>
          </label>
          <label className="block">
            <span className="text-xs text-[#929CAB]">Date from</span>
            <input
              type="date"
              value={dateFrom}
              onChange={(e) => setDateFrom(e.target.value)}
              className="mt-1 w-full rounded border border-[#252F3D] bg-[#080F1D] px-2.5 py-2 font-mono text-xs text-[#F4F3EF] focus:border-[#C8A96B] focus:outline-none"
            />
          </label>
          <label className="block">
            <span className="text-xs text-[#929CAB]">Date to</span>
            <input
              type="date"
              value={dateTo}
              onChange={(e) => setDateTo(e.target.value)}
              className="mt-1 w-full rounded border border-[#252F3D] bg-[#080F1D] px-2.5 py-2 font-mono text-xs text-[#F4F3EF] focus:border-[#C8A96B] focus:outline-none"
            />
          </label>
          <label className="block">
            <span className="text-xs text-[#929CAB]">Sort</span>
            <select
              value={sort}
              onChange={(e) => setSort(e.target.value as typeof sort)}
              className="mt-1 w-full rounded border border-[#252F3D] bg-[#080F1D] px-2.5 py-2 text-xs text-[#F4F3EF] focus:border-[#C8A96B] focus:outline-none"
            >
              <option value="newest">Newest first</option>
              <option value="oldest">Oldest first</option>
              <option value="ocr_desc">Highest OCR</option>
              <option value="file_asc">Filename A–Z</option>
            </select>
          </label>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <input
              type="text"
              value={saveName}
              onChange={(e) => setSaveName(e.target.value)}
              placeholder="Save filter as..."
              className="w-44 rounded border border-[#252F3D] bg-[#080F1D] px-2.5 py-1.5 text-xs text-[#F4F3EF] focus:border-[#C8A96B] focus:outline-none"
            />
            <button
              type="button"
              onClick={handleSave}
              className="inline-flex items-center gap-1 rounded border border-[#252F3D] bg-[#101827] px-2.5 py-1.5 text-xs text-[#D9E0E8] hover:border-[#C8A96B]"
            >
              <Bookmark className="h-3 w-3" />
              Save
            </button>
          </div>
          <button
            type="submit"
            disabled={loading}
            className="rounded bg-[#C8A96B] px-5 py-2 text-xs font-semibold text-[#030509] hover:opacity-90 disabled:opacity-50"
          >
            {loading ? 'Searching...' : 'Search'}
          </button>
        </div>
      </form>

      {savedSearches.length > 0 && (
        <div className="flex flex-wrap items-center gap-2 border-t border-[#252F3D] pt-4 text-xs">
          <span className="text-[#929CAB]">Saved:</span>
          {savedSearches.map((s) => (
            <span
              key={s.id}
              className="inline-flex items-center gap-1.5 rounded border border-[#252F3D] bg-[#080F1D] px-2.5 py-1 text-[#D9E0E8]"
            >
              <button
                type="button"
                onClick={() => applySaved(s)}
                className="hover:text-[#C8A96B]"
              >
                {s.name}
              </button>
              <button
                type="button"
                onClick={() => deleteSaved(s.id)}
                className="text-[#929CAB] hover:text-red-300"
                aria-label={`Delete ${s.name}`}
              >
                <Trash2 className="h-3 w-3" />
              </button>
            </span>
          ))}
        </div>
      )}

      {error && (
        <div className="rounded border border-red-500/40 bg-red-950/30 px-3 py-2 text-sm text-red-200">
          {error}
        </div>
      )}

      <div className="overflow-x-auto border border-[#252F3D] bg-[#080F1D]">
        <table className="w-full text-left text-sm">
          <thead className="border-b border-[#252F3D] bg-[#101827] text-xs font-medium text-[#929CAB]">
            <tr>
              <th className="px-4 py-2.5">Source file</th>
              <th className="px-4 py-2.5">Document type</th>
              <th className="px-4 py-2.5">MRN</th>
              <th className="px-4 py-2.5">Barcode</th>
              <th className="px-4 py-2.5">Date</th>
              <th className="px-4 py-2.5">Outcome</th>
              <th className="px-4 py-2.5 text-right">OCR</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[#252F3D]">
            {results?.hits.map((hit) => (
              <tr
                key={hit.id}
                onClick={() => onSelectReport(hit.report)}
                className="cursor-pointer transition-colors hover:bg-[#101827]"
              >
                <td className="px-4 py-2.5">
                  <div className="font-mono text-xs text-[#F4F3EF]">{hit.source_file}</div>
                  {hit.match_snippet && (
                    <div className="mt-0.5 text-xs text-[#929CAB] line-clamp-1">
                      {hit.match_snippet}
                    </div>
                  )}
                </td>
                <td className="px-4 py-2.5 text-xs text-[#D9E0E8]">
                  {formatDocType(hit.document_type)}
                </td>
                <td className="px-4 py-2.5 font-mono text-xs text-[#AAB7C8]">
                  {hit.patient_id || '—'}
                </td>
                <td className="px-4 py-2.5 font-mono text-xs text-[#C8A96B]">
                  {hit.barcode || '—'}
                </td>
                <td className="px-4 py-2.5 font-mono text-xs tabular-nums text-[#AAB7C8]">
                  {hit.document_date || '—'}
                </td>
                <td className="px-4 py-2.5 text-xs">
                  <StatusLabel status={hit.action} />
                </td>
                <td className="px-4 py-2.5 text-right font-mono text-xs tabular-nums text-[#D9E0E8]">
                  {hit.ocr_confidence !== null ? hit.ocr_confidence.toFixed(1) : '—'}
                </td>
              </tr>
            ))}
            {results && results.hits.length === 0 && (
              <tr>
                <td colSpan={7} className="px-4 py-10 text-center text-sm text-[#929CAB]">
                  No documents match this search query.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      {results && results.total_pages > 1 && (
        <div className="flex items-center justify-between text-xs text-[#929CAB]">
          <span className="font-mono tabular-nums">
            Showing page {results.page} of {results.total_pages} ({results.total} matches)
          </span>
          <div className="flex gap-2">
            <button
              type="button"
              disabled={results.page <= 1}
              onClick={() => {
                const next = results.page - 1;
                setPage(next);
                runSearch(next);
              }}
              className="rounded border border-[#252F3D] px-3 py-1 text-[#D9E0E8] disabled:opacity-40"
            >
              Previous
            </button>
            <button
              type="button"
              disabled={results.page >= results.total_pages}
              onClick={() => {
                const next = results.page + 1;
                setPage(next);
                runSearch(next);
              }}
              className="rounded border border-[#252F3D] px-3 py-1 text-[#D9E0E8] disabled:opacity-40"
            >
              Next
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
