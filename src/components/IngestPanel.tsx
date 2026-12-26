import React, { useState } from 'react';
import type { DocumentInput } from '../chartscan/models';

interface IngestPanelProps {
  onProcessSingle: (doc: DocumentInput) => Promise<void>;
  onProcessBatch: (docs: DocumentInput[]) => Promise<void>;
  loading: boolean;
}

const PRESETS: {
  label: string;
  file: string;
  text: string;
  sharpness: string;
  contrast: string;
  brightness: string;
  skew: string;
  coverage: string;
  ocr: string;
}[] = [
  {
    label: 'Progress Note',
    file: 'progress_note_unit4.txt',
    text: 'PROGRESS NOTE\nMRN: MRN-512049\nDate: 06/18/2025\nPatient reports improved pain control. Vitals stable. Continue current care plan and SOAP note follow-up.',
    sharpness: '74',
    contrast: '49',
    brightness: '55',
    skew: '0.6',
    coverage: '0.88',
    ocr: '90',
  },
  {
    label: 'Discharge Summary',
    file: 'discharge_summary_unit2.txt',
    text: 'DISCHARGE SUMMARY\nMedical Record Number: MRN-829144\nService Date: 2025-05-11\nHospital course: Admitted for dehydration. Resolved with IV fluids. Discharged home in stable condition.',
    sharpness: '68',
    contrast: '44',
    brightness: '52',
    skew: '1.1',
    coverage: '0.91',
    ocr: '86',
  },
  {
    label: 'Low-quality scan',
    file: 'blurry_unit_scan.txt',
    text: 'pr0gress n0te  ##@@  unreadable  ???  ',
    sharpness: '19',
    contrast: '14',
    brightness: '16',
    skew: '8.4',
    coverage: '0.42',
    ocr: '31',
  },
  {
    label: 'Missing MRN',
    file: 'consult_missing_mrn.txt',
    text: 'CONSULTATION REPORT\nDate: 05/20/2025\nCardiology consult completed. Patient identifier obscured by staple fold on source paper.',
    sharpness: '64',
    contrast: '42',
    brightness: '51',
    skew: '0.9',
    coverage: '0.82',
    ocr: '78',
  },
  {
    label: 'Conflicting MRN',
    file: 'conflict_mrn_scan.txt',
    text: 'EMERGENCY DEPARTMENT NOTE\nMRN: MRN-112233\nPatient Name: Jane Doe\nDOB: 04/12/1980\nEncounter ID: ENC-9901\nProvider: Dr. R. Patel\nDepartment: Emergency\nNote: Previous sheet listed Patient ID: PT-445566.',
    sharpness: '72',
    contrast: '46',
    brightness: '54',
    skew: '0.7',
    coverage: '0.87',
    ocr: '89',
  },
  {
    label: 'Multi-page packet',
    file: 'mixed_packet.txt',
    text: '--- Page 1 ---\nHISTORY AND PHYSICAL\nMRN: MRN-660120\nDate: 2025-03-01\nAdmission H&P completed.\n--- Page 2 ---\nRADIOLOGY REPORT\nMRN: MRN-660120\nChest X-ray shows clear lung fields.\n--- Page 3 ---\nCONSENT FORM\nMRN: MRN-660120\nInformed consent signed by patient.',
    sharpness: '75',
    contrast: '50',
    brightness: '53',
    skew: '0.5',
    coverage: '0.90',
    ocr: '91',
  },
];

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
  const [fileName, setFileName] = useState(PRESETS[0].file);
  const [text, setText] = useState(PRESETS[0].text);
  const [sharpness, setSharpness] = useState(PRESETS[0].sharpness);
  const [contrast, setContrast] = useState(PRESETS[0].contrast);
  const [brightness, setBrightness] = useState(PRESETS[0].brightness);
  const [skew, setSkew] = useState(PRESETS[0].skew);
  const [coverage, setCoverage] = useState(PRESETS[0].coverage);
  const [ocrConf, setOcrConf] = useState(PRESETS[0].ocr);
  const [pageCount, setPageCount] = useState('1');
  const [batchJson, setBatchJson] = useState(SAMPLE_BATCH_JSON);
  const [error, setError] = useState<string | null>(null);

  const applyPreset = (p: (typeof PRESETS)[number]) => {
    setMode('single');
    setFileName(p.file);
    setText(p.text);
    setSharpness(p.sharpness);
    setContrast(p.contrast);
    setBrightness(p.brightness);
    setSkew(p.skew);
    setCoverage(p.coverage);
    setOcrConf(p.ocr);
    setError(null);
  };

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
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#252F3D] pb-4">
        <div className="inline-flex rounded border border-[#252F3D] bg-[#080F1D] p-1">
          <button
            type="button"
            onClick={() => setMode('single')}
            className={`rounded px-3 py-1.5 text-xs font-medium whitespace-nowrap transition-colors ${
              mode === 'single'
                ? 'bg-[#101827] text-[#F4F3EF]'
                : 'text-[#929CAB] hover:text-[#D9E0E8]'
            }`}
          >
            Single document
          </button>
          <button
            type="button"
            onClick={() => setMode('batch')}
            className={`rounded px-3 py-1.5 text-xs font-medium whitespace-nowrap transition-colors ${
              mode === 'batch'
                ? 'bg-[#101827] text-[#F4F3EF]'
                : 'text-[#929CAB] hover:text-[#D9E0E8]'
            }`}
          >
            Batch JSON
          </button>
        </div>

        <label className="cursor-pointer rounded border border-[#252F3D] bg-[#101827] px-3 py-1.5 text-xs font-medium text-[#D9E0E8] transition-colors hover:border-[#C8A96B]">
          Load .txt or .json file
          <input type="file" accept=".txt,.json" onChange={handleFileUpload} className="hidden" />
        </label>
      </div>

      {mode === 'single' && (
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <span className="text-[#929CAB]">Load sample:</span>
          {PRESETS.map((p) => (
            <button
              key={p.label}
              type="button"
              onClick={() => applyPreset(p)}
              className="rounded border border-[#252F3D] bg-[#080F1D] px-2.5 py-1 text-[#D9E0E8] transition-colors hover:border-[#C8A96B] hover:text-[#F4F3EF]"
            >
              {p.label}
            </button>
          ))}
        </div>
      )}

      {error && (
        <div className="rounded border border-red-500/40 bg-red-950/30 px-3 py-2 text-sm text-red-200">
          {error}
        </div>
      )}

      {mode === 'single' ? (
        <form onSubmit={handleSingleSubmit} className="space-y-4">
          <div className="grid gap-4 sm:grid-cols-3">
            <label className="block sm:col-span-2">
              <span className="text-xs text-[#929CAB]">Source file</span>
              <input
                type="text"
                value={fileName}
                onChange={(e) => setFileName(e.target.value)}
                className="mt-1 w-full rounded border border-[#252F3D] bg-[#080F1D] px-3 py-2 font-mono text-sm text-[#F4F3EF] focus:border-[#C8A96B] focus:outline-none"
              />
            </label>
            <label className="block">
              <span className="text-xs text-[#929CAB]">Page count</span>
              <input
                type="number"
                min={1}
                value={pageCount}
                onChange={(e) => setPageCount(e.target.value)}
                className="mt-1 w-full rounded border border-[#252F3D] bg-[#080F1D] px-3 py-2 font-mono text-sm tabular-nums text-[#F4F3EF] focus:border-[#C8A96B] focus:outline-none"
              />
            </label>
          </div>

          <label className="block">
            <span className="text-xs text-[#929CAB]">OCR / extracted text</span>
            <textarea
              rows={6}
              value={text}
              onChange={(e) => setText(e.target.value)}
              className="mt-1 w-full rounded border border-[#252F3D] bg-[#080F1D] px-3 py-2 font-mono text-sm leading-relaxed text-[#F4F3EF] focus:border-[#C8A96B] focus:outline-none"
            />
          </label>

          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
            {(
              [
                ['Sharpness', sharpness, setSharpness, '0.5', ''],
                ['Contrast', contrast, setContrast, '0.5', ''],
                ['Brightness', brightness, setBrightness, '0.5', ''],
                ['Skew (°)', skew, setSkew, '0.1', ''],
                ['Coverage (0–1)', coverage, setCoverage, '0.01', ''],
                ['OCR confidence', ocrConf, setOcrConf, '0.5', 'auto'],
              ] as const
            ).map(([label, val, setter, step, placeholder]) => (
              <label key={label} className="block">
                <span className="text-xs text-[#929CAB]">{label}</span>
                <input
                  type="number"
                  step={step}
                  placeholder={placeholder || undefined}
                  value={val}
                  onChange={(e) => setter(e.target.value)}
                  className="mt-1 w-full rounded border border-[#252F3D] bg-[#080F1D] px-2.5 py-2 font-mono text-sm tabular-nums text-[#F4F3EF] placeholder:text-[#929CAB]/50 focus:border-[#C8A96B] focus:outline-none"
                />
              </label>
            ))}
          </div>

          <div className="flex justify-end pt-1">
            <button
              type="submit"
              disabled={loading}
              className="rounded bg-[#C8A96B] px-5 py-2 text-sm font-semibold text-[#030509] transition-opacity hover:opacity-90 disabled:opacity-50"
            >
              {loading ? 'Processing...' : 'Run Scan QA'}
            </button>
          </div>
        </form>
      ) : (
        <form onSubmit={handleBatchSubmit} className="space-y-4">
          <label className="block">
            <span className="text-xs text-[#929CAB]">Documents JSON array</span>
            <textarea
              rows={12}
              value={batchJson}
              onChange={(e) => setBatchJson(e.target.value)}
              className="mt-1 w-full rounded border border-[#252F3D] bg-[#080F1D] px-3 py-2 font-mono text-xs leading-relaxed text-[#F4F3EF] focus:border-[#C8A96B] focus:outline-none"
            />
          </label>
          <div className="flex justify-end">
            <button
              type="submit"
              disabled={loading}
              className="rounded bg-[#C8A96B] px-5 py-2 text-sm font-semibold text-[#030509] transition-opacity hover:opacity-90 disabled:opacity-50"
            >
              {loading ? 'Processing batch...' : 'Run batch'}
            </button>
          </div>
        </form>
      )}
    </div>
  );
}
