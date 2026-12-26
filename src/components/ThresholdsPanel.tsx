import React, { useEffect, useState } from 'react';
import type { ChartScanConfig } from '../chartscan/config';

interface ThresholdsPanelProps {
  config: ChartScanConfig;
  onSave: (updates: Partial<ChartScanConfig>) => Promise<void>;
  onReset: () => Promise<void>;
  loading: boolean;
}

export function ThresholdsPanel({ config, onSave, onReset, loading }: ThresholdsPanelProps) {
  const [draft, setDraft] = useState<ChartScanConfig>(config);

  useEffect(() => {
    setDraft(config);
  }, [config]);

  const setNum = (key: keyof ChartScanConfig, raw: string) => {
    const val = Number(raw);
    if (!Number.isNaN(val)) {
      setDraft((prev) => ({ ...prev, [key]: val }));
    }
  };

  const setBool = (key: keyof ChartScanConfig, checked: boolean) => {
    setDraft((prev) => ({ ...prev, [key]: checked }));
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    await onSave(draft);
  };

  return (
    <form onSubmit={handleSubmit} className="space-y-6">
      <div className="border-b border-[#252F3D] pb-4">
        <h2 className="text-base font-semibold text-[#F4F3EF]">Operational thresholds and gates</h2>
        <p className="mt-1 text-sm text-[#929CAB]">
          Configure scan quality minimums, classification confidence, retry bounds, and indexing gates.
        </p>
      </div>

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {(
          [
            ['min_sharpness', 'Min sharpness (0–100)', 1],
            ['min_contrast', 'Min contrast (0–100)', 1],
            ['min_brightness', 'Min brightness (0–100)', 1],
            ['max_brightness', 'Max brightness (0–100)', 1],
            ['min_ocr_confidence', 'Min OCR confidence (0–100)', 1],
            ['max_skew_degrees', 'Max skew (degrees)', 0.5],
            ['min_page_coverage', 'Min page coverage (0–1)', 0.05],
            ['classification_confidence_threshold', 'Min classification confidence (0–1)', 0.05],
            ['ambiguity_margin', 'Classification ambiguity margin (0–0.5)', 0.02],
            ['max_auto_retry', 'Max auto retries', 1],
          ] as const
        ).map(([key, label, step]) => (
          <label key={key} className="block">
            <span className="text-xs text-[#929CAB]">{label}</span>
            <input
              type="number"
              step={step}
              value={draft[key]}
              onChange={(e) => setNum(key, e.target.value)}
              className="mt-1 w-full rounded border border-[#252F3D] bg-[#080F1D] px-3 py-2 font-mono text-sm tabular-nums text-[#F4F3EF] focus:border-[#C8A96B] focus:outline-none"
            />
          </label>
        ))}
      </div>

      <div className="grid gap-3 border-t border-[#252F3D] pt-5 sm:grid-cols-2 lg:grid-cols-3">
        {(
          [
            ['require_patient_id', 'Require patient ID / MRN'],
            ['require_document_type', 'Require known document type'],
            ['require_document_date', 'Require document date'],
            ['auto_barcode_if_missing', 'Auto-generate barcode (CD-...)'],
            ['flag_duplicate_content', 'Flag duplicate content hashes'],
            ['manual_review_on_ambiguity', 'Route ambiguous types to manual review'],
            ['quarantine_on_fail', 'Quarantine on gate failure'],
            ['promote_on_pass', 'Promote to indexed on pass'],
          ] as const
        ).map(([key, label]) => (
          <label
            key={key}
            className="flex cursor-pointer items-center gap-2.5 rounded border border-[#252F3D] bg-[#080F1D] px-3 py-2.5 text-sm text-[#D9E0E8]"
          >
            <input
              type="checkbox"
              checked={Boolean(draft[key])}
              onChange={(e) => setBool(key, e.target.checked)}
              className="h-4 w-4 accent-[#C8A96B]"
            />
            {label}
          </label>
        ))}
      </div>

      <div className="flex flex-wrap justify-end gap-3 border-t border-[#252F3D] pt-5">
        <button
          type="button"
          onClick={onReset}
          disabled={loading}
          className="rounded border border-[#252F3D] bg-[#080F1D] px-4 py-2 text-sm text-[#D9E0E8] hover:border-[#315D91] disabled:opacity-50"
        >
          Reset defaults
        </button>
        <button
          type="submit"
          disabled={loading}
          className="rounded bg-[#C8A96B] px-4 py-2 text-sm font-semibold text-[#030509] hover:opacity-90 disabled:opacity-50"
        >
          {loading ? 'Saving...' : 'Save thresholds'}
        </button>
      </div>
    </form>
  );
}
