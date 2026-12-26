import React, { useState } from 'react';
import type { DocumentInput } from '../chartscan/models';

interface IngestPanelProps {
  onProcessSingle: (doc: DocumentInput) => Promise<void>;
  onProcessBatch: (docs: DocumentInput[]) => Promise<void>;
  loading: boolean;
}

const SAMPLE_SINGLE_TEXT = `PROGRESS NOTE
MRN: MRN-512049
Date: 06/18/2025
Patient reports improved pain control. Vitals stable. Continue current care plan and SOAP note follow-up.`;

const SAMPLE_BATCH_JSON = JSON.stringify(
  [
    {
      file: 'lab_result_good.txt',
      text: 'LABORATORY REPORT\nMRN: MRN-883420\nService Date: 2025-02-14\nCBC and BMP within reference ranges. Pathology negative.',
      metrics: {
        sharpness: 76,
        contrast: 52,
        brightness: 54,
        skew_degrees: 0.4,
        page_coverage: 0.89,
      },
      ocr_confidence: 92,
    },
    {
      file: 'skewed_low_sharpness.txt',
      text: 'CONSULTATION NOTE\nPatient ID: PT-33201\nDate: 02/15/2025\nConsult completed.',
      metrics: {
        sharpness: 22,
        contrast: 18,
        brightness: 50,
        skew_degrees: 9.2,
        page_coverage: 0.78,
      },
      ocr_confidence: 64,
    },
  ],
  null,
  2
);

export function IngestPanel({ onProcessSingle, onProcessBatch, loading }: IngestPanelProps) {
  const [mode, setMode] = useState<'single' | 'batch'>('single');
  const [fileName, setFileName] = useState('progress_note_intake.txt');
  const [text, setText] = useState(SAMPLE_SINGLE_TEXT);
  const [sharpness, setSharpness] = useState('72');
  const [contrast, setContrast] = useState('48');
  const [brightness, setBrightness] = useState('55');
  const [skew, setSkew] = useState('0.8');
  const [coverage, setCoverage] = useState('0.88');
  const [ocrConf, setOcrConf] = useState('');
  const [pageCount, setPageCount] = useState('1');
  const [batchJson, setBatchJson] = useState(SAMPLE_BATCH_JSON);
  const [error, setError] = useState<string | null>(null);

  const handleSingleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    const payload: DocumentInput = {
      file: fileName.trim() || 'document.txt',
      text,
      metrics: {
        sharpness: Number(sharpness),
        contrast: Number(contrast),
        brightness: Number(brightness),
        skew_degrees: Number(skew),
        page_coverage: Number(coverage),
      },
      ocr_confidence: ocrConf.trim() !== '' ? Number(ocrConf) : undefined,
      page_count: Math.max(1, Number(pageCount) || 1),
    };
    await onProcessSingle(payload);
  };

  const handleBatchSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    try {
      const parsed = JSON.parse(batchJson);
      const list = Array.isArray(parsed) ? parsed : [parsed];
      if (list.length === 0) {
        setError('Batch JSON must contain at least one document.');
        return;
      }
      await onProcessBatch(list);
    } catch {
      setError('Invalid JSON payload. Expected an object or array of document objects.');
    }
  };

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setError(null);
    const content = await file.text();
    if (file.name.endsWith('.json')) {
      setMode('batch');
      setBatchJson(content);
    } else {
      setMode('single');
      setFileName(file.name);
      setText(content);
    }
    e.target.value = '';
  };

  return (
    <div className="rounded-lg border border-[#252F3D] bg-[#101827] p-5">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#252F3D] pb-4">
        <div className="flex gap-2">
          <button
            type="button"
            onClick={() => setMode('single')}
            className={`rounded border px-3 py-1.5 text-sm font-medium transition-colors ${
              mode === 'single'
                ? 'border-[#C8A96B] bg-[#C8A96B]/15 text-[#F4F3EF]'
                : 'border-[#252F3D] text-[#AAB7C8] hover:text-[#F4F3EF]'
            }`}
          >
            Single Document
          </button>
          <button
            type="button"
            onClick={() => setMode('batch')}
            className={`rounded border px-3 py-1.5 text-sm font-medium transition-colors ${
              mode === 'batch'
                ? 'border-[#C8A96B] bg-[#C8A96B]/15 text-[#F4F3EF]'
                : 'border-[#252F3D] text-[#AAB7C8] hover:text-[#F4F3EF]'
            }`}
          >
            Batch JSON
          </button>
        </div>

        <label className="cursor-pointer rounded border border-[#252F3D] bg-[#080F1D] px-3 py-1.5 text-xs font-medium text-[#D9E0E8] transition-colors hover:border-[#315D91]">
          Load .txt or .json file
          <input type="file" accept=".txt,.json" onChange={handleFileUpload} className="hidden" />
        </label>
      </div>

      {error && (
        <div className="mt-4 rounded border border-red-500/40 bg-red-950/30 px-3 py-2 text-sm text-red-200">
          {error}
        </div>
      )}

      {mode === 'single' ? (
        <form onSubmit={handleSingleSubmit} className="mt-4 space-y-4">
          <div className="grid gap-4 sm:grid-cols-3">
            <label className="block sm:col-span-2">
              <span className="text-xs uppercase tracking-wider text-[#929CAB]">Source File</span>
              <input
                type="text"
                value={fileName}
                onChange={(e) => setFileName(e.target.value)}
                className="mt-1 w-full rounded border border-[#252F3D] bg-[#030509] px-3 py-2 font-mono text-sm text-[#F4F3EF] focus:border-[#C8A96B] focus:outline-none"
              />
            </label>
            <label className="block">
              <span className="text-xs uppercase tracking-wider text-[#929CAB]">Page Count</span>
              <input
                type="number"
                min={1}
                value={pageCount}
                onChange={(e) => setPageCount(e.target.value)}
                className="mt-1 w-full rounded border border-[#252F3D] bg-[#030509] px-3 py-2 font-mono text-sm text-[#F4F3EF] focus:border-[#C8A96B] focus:outline-none"
              />
            </label>
          </div>

          <label className="block">
            <span className="text-xs uppercase tracking-wider text-[#929CAB]">
              OCR / Extracted Text
            </span>
            <textarea
              rows={6}
              value={text}
              onChange={(e) => setText(e.target.value)}
              className="mt-1 w-full rounded border border-[#252F3D] bg-[#030509] px-3 py-2 font-mono text-sm text-[#F4F3EF] focus:border-[#C8A96B] focus:outline-none"
            />
          </label>

          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
            <label className="block">
              <span className="text-[11px] text-[#929CAB]">Sharpness</span>
              <input
                type="number"
                step="0.5"
                value={sharpness}
                onChange={(e) => setSharpness(e.target.value)}
                className="mt-1 w-full rounded border border-[#252F3D] bg-[#030509] px-2.5 py-1.5 font-mono text-sm text-[#F4F3EF]"
              />
            </label>
            <label className="block">
              <span className="text-[11px] text-[#929CAB]">Contrast</span>
              <input
                type="number"
                step="0.5"
                value={contrast}
                onChange={(e) => setContrast(e.target.value)}
                className="mt-1 w-full rounded border border-[#252F3D] bg-[#030509] px-2.5 py-1.5 font-mono text-sm text-[#F4F3EF]"
              />
            </label>
            <label className="block">
              <span className="text-[11px] text-[#929CAB]">Brightness</span>
              <input
                type="number"
                step="0.5"
                value={brightness}
                onChange={(e) => setBrightness(e.target.value)}
                className="mt-1 w-full rounded border border-[#252F3D] bg-[#030509] px-2.5 py-1.5 font-mono text-sm text-[#F4F3EF]"
              />
            </label>
            <label className="block">
              <span className="text-[11px] text-[#929CAB]">Skew (°)</span>
              <input
                type="number"
                step="0.1"
                value={skew}
                onChange={(e) => setSkew(e.target.value)}
                className="mt-1 w-full rounded border border-[#252F3D] bg-[#030509] px-2.5 py-1.5 font-mono text-sm text-[#F4F3EF]"
              />
            </label>
            <label className="block">
              <span className="text-[11px] text-[#929CAB]">Coverage (0-1)</span>
              <input
                type="number"
                step="0.01"
                min="0"
                max="1"
                value={coverage}
                onChange={(e) => setCoverage(e.target.value)}
                className="mt-1 w-full rounded border border-[#252F3D] bg-[#030509] px-2.5 py-1.5 font-mono text-sm text-[#F4F3EF]"
              />
            </label>
            <label className="block">
              <span className="text-[11px] text-[#929CAB]">OCR Conf (opt)</span>
              <input
                type="number"
                step="0.5"
                placeholder="auto"
                value={ocrConf}
                onChange={(e) => setOcrConf(e.target.value)}
                className="mt-1 w-full rounded border border-[#252F3D] bg-[#030509] px-2.5 py-1.5 font-mono text-sm text-[#F4F3EF] placeholder:text-[#929CAB]/50"
              />
            </label>
          </div>

          <div className="flex justify-end">
            <button
              type="submit"
              disabled={loading}
              className="rounded border border-[#C8A96B] bg-[#C8A96B] px-4 py-2 text-sm font-semibold text-[#030509] transition-opacity hover:opacity-90 disabled:opacity-50"
            >
              {loading ? 'Processing...' : 'Run Closed-Loop QA'}
            </button>
          </div>
        </form>
      ) : (
        <form onSubmit={handleBatchSubmit} className="mt-4 space-y-4">
          <label className="block">
            <span className="text-xs uppercase tracking-wider text-[#929CAB]">
              Documents JSON Array
            </span>
            <textarea
              rows={12}
              value={batchJson}
              onChange={(e) => setBatchJson(e.target.value)}
              className="mt-1 w-full rounded border border-[#252F3D] bg-[#030509] px-3 py-2 font-mono text-xs text-[#F4F3EF] focus:border-[#C8A96B] focus:outline-none"
            />
          </label>
          <div className="flex justify-end">
            <button
              type="submit"
              disabled={loading}
              className="rounded border border-[#C8A96B] bg-[#C8A96B] px-4 py-2 text-sm font-semibold text-[#030509] transition-opacity hover:opacity-90 disabled:opacity-50"
            >
              {loading ? 'Processing Batch...' : 'Run Batch Pipeline'}
            </button>
          </div>
        </form>
      )}
    </div>
  );
}
