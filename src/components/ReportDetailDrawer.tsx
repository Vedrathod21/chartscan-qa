import React, { useEffect, useState } from 'react';
import { X } from 'lucide-react';
import {
  DocumentType,
  FindingSeverity,
  type QAReport,
  ScanQuality,
} from '../chartscan/models';
import {
  ROOT_CAUSE_LABELS,
  classifyReportRootCauses,
  formatDocType,
} from '../utils/qaAnalytics';

export interface RemediationPayload {
  file: string;
  text: string;
  metrics: {
    sharpness?: number;
    contrast?: number;
    brightness?: number;
    skew_degrees?: number;
    page_coverage?: number;
  };
  ocr_confidence?: number;
  previous_retry_count: number;
  override_patient_id?: string | null;
  override_document_type?: string | null;
  override_document_date?: string | null;
  reviewer?: string | null;
  review_notes?: string | null;
}

export interface ReviewDecisionPayload {
  file: string;
  decision: 'REJECT' | 'RESCAN';
  reviewer?: string | null;
  notes?: string | null;
}

interface ReportDetailProps {
  report: QAReport;
  onClose: () => void;
  onRemediate?: (payload: RemediationPayload) => Promise<void>;
  onReviewDecision?: (payload: ReviewDecisionPayload) => Promise<void>;
  remediating?: boolean;
}

const KNOWN_DOC_TYPES = Object.values(DocumentType).filter((t) => t !== DocumentType.UNKNOWN);

export function StatusLabel({ status }: { status: string }) {
  const tone =
    status === ScanQuality.PASS || status === 'INDEXED' || status === 'APPROVED'
      ? 'text-emerald-300'
      : status === ScanQuality.WARNING || status === 'RETRY' || status === 'MANUAL_REVIEW'
        ? 'text-[#C8A96B]'
        : 'text-red-300';

  const label =
    status === 'INDEXED'
      ? 'Indexed'
      : status === 'QUARANTINED'
        ? 'Quarantined'
        : status === 'QUARANTINE'
          ? 'Quarantine'
          : status === 'MANUAL_REVIEW'
            ? 'Manual review'
            : status === 'REJECTED'
              ? 'Rejected'
              : status === 'PASS'
                ? 'Pass'
                : status === 'FAIL'
                  ? 'Fail'
                  : status === 'WARNING'
                    ? 'Warning'
                    : status;

  return <span className={`font-medium whitespace-nowrap ${tone}`}>{label}</span>;
}

function severityTone(severity: FindingSeverity): string {
  switch (severity) {
    case FindingSeverity.CRITICAL:
    case FindingSeverity.ERROR:
      return 'text-red-300';
    case FindingSeverity.WARNING:
      return 'text-[#C8A96B]';
    default:
      return 'text-[#AAB7C8]';
  }
}

export function ReportDetailDrawer({
  report,
  onClose,
  onRemediate,
  onReviewDecision,
  remediating = false,
}: ReportDetailProps) {
  const isInQueue =
    report.action === 'QUARANTINED' ||
    report.action === 'MANUAL_REVIEW' ||
    report.quality_status === ScanQuality.QUARANTINE ||
    report.quality_status === ScanQuality.MANUAL_REVIEW;
  const rootCauses = classifyReportRootCauses(report);

  const [showRemediation, setShowRemediation] = useState(isInQueue);
  const [overrideMrn, setOverrideMrn] = useState(report.extracted_patient_id ?? '');
  const [overrideType, setOverrideType] = useState(
    report.classification !== DocumentType.UNKNOWN ? report.classification : ''
  );
  const [overrideDate, setOverrideDate] = useState(report.extracted_date ?? '');
  const [reviewer, setReviewer] = useState(report.reviewer ?? 'him_reviewer');
  const [reviewNotes, setReviewNotes] = useState(report.review_notes ?? '');
  const [textDraft, setTextDraft] = useState(report.ocr_text_preview ?? '');
  const [sharpness, setSharpness] = useState(
    report.metrics.sharpness !== undefined ? String(report.metrics.sharpness) : ''
  );
  const [contrast, setContrast] = useState(
    report.metrics.contrast !== undefined ? String(report.metrics.contrast) : ''
  );
  const [brightness, setBrightness] = useState(
    report.metrics.brightness !== undefined ? String(report.metrics.brightness) : ''
  );
  const [skew, setSkew] = useState(
    report.metrics.skew_degrees !== undefined ? String(report.metrics.skew_degrees) : ''
  );
  const [coverage, setCoverage] = useState(
    report.metrics.page_coverage !== undefined ? String(report.metrics.page_coverage) : ''
  );
  const [ocrConf, setOcrConf] = useState(
    report.metrics.ocr_confidence !== undefined ? String(report.metrics.ocr_confidence) : ''
  );
  const [aiLoading, setAiLoading] = useState(false);
  const [aiError, setAiError] = useState<string | null>(null);
  const [aiResult, setAiResult] = useState<{
    model: string;
    prompt_version: string;
    suggested_document_type: string;
    confidence_label: string;
    summary: string;
    missing_information: string[];
    ocr_correction_suggestions: string[];
    extracted_entities: Record<string, string | null>;
    safety_note: string;
  } | null>(null);

  useEffect(() => {
    const q =
      report.action === 'QUARANTINED' ||
      report.action === 'MANUAL_REVIEW' ||
      report.quality_status === ScanQuality.QUARANTINE ||
      report.quality_status === ScanQuality.MANUAL_REVIEW;
    setShowRemediation(q);
    setOverrideMrn(report.extracted_patient_id ?? '');
    setOverrideType(report.classification !== DocumentType.UNKNOWN ? report.classification : '');
    setOverrideDate(report.extracted_date ?? '');
    setReviewer(report.reviewer ?? 'him_reviewer');
    setReviewNotes(report.review_notes ?? '');
    setTextDraft(report.ocr_text_preview ?? '');
    setSharpness(report.metrics.sharpness !== undefined ? String(report.metrics.sharpness) : '');
    setContrast(report.metrics.contrast !== undefined ? String(report.metrics.contrast) : '');
    setBrightness(report.metrics.brightness !== undefined ? String(report.metrics.brightness) : '');
    setSkew(report.metrics.skew_degrees !== undefined ? String(report.metrics.skew_degrees) : '');
    setCoverage(
      report.metrics.page_coverage !== undefined ? String(report.metrics.page_coverage) : ''
    );
    setOcrConf(
      report.metrics.ocr_confidence !== undefined ? String(report.metrics.ocr_confidence) : ''
    );
    setAiResult(null);
    setAiError(null);
  }, [report]);

  const runAiAssist = async () => {
    setAiLoading(true);
    setAiError(null);
    setAiResult(null);
    try {
      const res = await fetch('/api/ai/analyze', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          source_file: report.source_file,
          text: textDraft || report.ocr_text_preview || '',
        }),
      });
      const data = (await res.json()) as { analysis?: typeof aiResult; error?: string };
      if (!res.ok || !data.analysis) {
        setAiError(data.error || 'AI-assisted analysis unavailable.');
        return;
      }
      setAiResult(data.analysis);
    } catch (err) {
      setAiError(err instanceof Error ? err.message : 'Unable to reach AI endpoint.');
    } finally {
      setAiLoading(false);
    }
  };

  const applyRescanDefaults = () => {
    setSharpness('76');
    setContrast('52');
    setBrightness('54');
    setSkew('0.4');
    setCoverage('0.90');
    setOcrConf('91');
  };

  const handleRemediateSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!onRemediate) return;
    const metrics: RemediationPayload['metrics'] = {};
    if (sharpness.trim() !== '') metrics.sharpness = Number(sharpness);
    if (contrast.trim() !== '') metrics.contrast = Number(contrast);
    if (brightness.trim() !== '') metrics.brightness = Number(brightness);
    if (skew.trim() !== '') metrics.skew_degrees = Number(skew);
    if (coverage.trim() !== '') metrics.page_coverage = Number(coverage);
    await onRemediate({
      file: report.source_file,
      text: textDraft,
      metrics,
      ocr_confidence: ocrConf.trim() !== '' ? Number(ocrConf) : undefined,
      previous_retry_count: report.retry_count,
      override_patient_id: overrideMrn.trim() || null,
      override_document_type: overrideType || null,
      override_document_date: overrideDate.trim() || null,
      reviewer: reviewer.trim() || 'him_reviewer',
      review_notes: reviewNotes.trim() || null,
    });
  };

  const metadataEntries = report.clinical_metadata
    ? (
        [
          ['Patient name', report.clinical_metadata.patient_name],
          ['Date of birth', report.clinical_metadata.dob],
          ['Encounter ID', report.clinical_metadata.encounter_id],
          ['Admission date', report.clinical_metadata.admission_date],
          ['Discharge date', report.clinical_metadata.discharge_date],
          ['Service date', report.clinical_metadata.service_date],
          ['Provider', report.clinical_metadata.provider_name],
          ['Department', report.clinical_metadata.department],
          ['Facility', report.clinical_metadata.facility],
          ['Accession', report.clinical_metadata.accession_number],
        ] as const
      ).filter(([, field]) => Boolean(field))
    : [];

  const metricKeys = Array.from(
    new Set([...Object.keys(report.metrics || {}), ...Object.keys(report.metric_sources || {})])
  );

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-black/75" onClick={onClose}>
      <div
        className="h-full w-full max-w-2xl overflow-y-auto border-l border-[#252F3D] bg-[#080F1D] px-6 py-6"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-4 border-b border-[#252F3D] pb-5">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2 text-xs text-[#929CAB]">
              <StatusLabel status={report.action} />
              <span aria-hidden="true">·</span>
              <StatusLabel status={report.quality_status} />
              {typeof report.quality_score === 'number' && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="font-mono tabular-nums text-[#D9E0E8]">
                    Score {report.quality_score.toFixed(1)}/100
                  </span>
                </>
              )}
              <span aria-hidden="true">·</span>
              <span className="font-mono tabular-nums">
                {report.retry_count} {report.retry_count === 1 ? 'retry' : 'retries'}
              </span>
            </div>
            <h2 className="mt-2 truncate text-lg font-semibold text-[#F4F3EF]">
              {report.source_file}
            </h2>
            <p className="mt-1 font-mono text-xs text-[#929CAB]">
              Report {report.report_id}
              {report.content_hash ? ` · SHA-256 ${report.content_hash.slice(0, 12)}` : ''}
            </p>
          </div>
          <button
            onClick={onClose}
            className="rounded border border-[#252F3D] p-2 text-[#AAB7C8] transition-colors hover:border-[#C8A96B] hover:text-[#F4F3EF]"
            aria-label="Close details"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <dl className="grid grid-cols-2 gap-x-6 gap-y-4 border-b border-[#252F3D] py-5 sm:grid-cols-4">
          <div>
            <dt className="text-xs text-[#929CAB]">Document type</dt>
            <dd className="mt-1 text-sm font-medium text-[#F4F3EF]">
              {formatDocType(report.classification)}
            </dd>
            <dd className="font-mono text-xs tabular-nums text-[#929CAB]">
              {(report.classification_confidence * 100).toFixed(1)}% confidence
            </dd>
          </div>
          <div>
            <dt className="text-xs text-[#929CAB]">Patient ID / MRN</dt>
            <dd className="mt-1 font-mono text-sm text-[#F4F3EF]">
              {report.extracted_patient_id || 'Missing'}
            </dd>
          </div>
          <div>
            <dt className="text-xs text-[#929CAB]">Document date</dt>
            <dd className="mt-1 font-mono text-sm tabular-nums text-[#F4F3EF]">
              {report.extracted_date || 'Not detected'}
            </dd>
          </div>
          <div>
            <dt className="text-xs text-[#929CAB]">Barcode token</dt>
            <dd className="mt-1 font-mono text-sm text-[#C8A96B]">
              {report.index_record?.barcode || 'Pending'}
            </dd>
            {report.index_record && (
              <dd className="mt-0.5 flex flex-wrap gap-x-3 gap-y-0.5">
                <a
                  href={`/api/fhir/document-reference/${encodeURIComponent(report.index_record.record_id)}`}
                  target="_blank"
                  rel="noreferrer"
                  className="text-[11px] font-medium text-[#315D91] hover:text-[#C8A96B] hover:underline"
                >
                  FHIR R4 JSON
                </a>
                <a
                  href={`/api/hl7/mdm/${encodeURIComponent(report.index_record.record_id)}`}
                  target="_blank"
                  rel="noreferrer"
                  className="text-[11px] font-medium text-[#315D91] hover:text-[#C8A96B] hover:underline"
                >
                  HL7 v2 MDM^T02
                </a>
              </dd>
            )}
          </div>
        </dl>

        {report.lifecycle_history && report.lifecycle_history.length > 0 && (
          <div className="border-b border-[#252F3D] py-4">
            <div className="flex items-center justify-between text-xs">
              <span className="text-[#929CAB]">Lifecycle state machine</span>
              <span className="font-mono text-[#D9E0E8]">
                {report.lifecycle_state}
                {report.dead_letter ? ' · dead-letter' : ''}
              </span>
            </div>
            <div className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 font-mono text-[11px] text-[#AAB7C8]">
              {report.lifecycle_history.map((t, i) => (
                <React.Fragment key={`${t.to}-${i}`}>
                  {i > 0 && <span className="text-[#929CAB]">→</span>}
                  <span className={i === report.lifecycle_history!.length - 1 ? 'text-[#C8A96B]' : ''}>
                    {t.to}
                  </span>
                </React.Fragment>
              ))}
            </div>
          </div>
        )}

        {report.duplicate_of && (
          <div className="border-b border-[#252F3D] py-4 text-xs text-[#C8A96B]">
            Duplicate content warning: matches previously indexed file{' '}
            <span className="font-mono">{report.duplicate_of}</span>.
          </div>
        )}

        {report.clinical_metadata?.conflicting_patient_ids &&
          report.clinical_metadata.conflicting_patient_ids.length > 1 && (
            <div className="border-b border-[#252F3D] py-4 text-xs text-red-200">
              Conflicting patient identifiers detected:{' '}
              <span className="font-mono">
                {report.clinical_metadata.conflicting_patient_ids.join(', ')}
              </span>
              . Automatic assignment was blocked.
            </div>
          )}

        {isInQueue && rootCauses.length > 0 && (
          <div className="border-b border-[#252F3D] py-4">
            <div className="text-xs text-[#929CAB]">Blocking root cause</div>
            <div className="mt-1 text-sm text-red-200">
              {rootCauses.map((c) => ROOT_CAUSE_LABELS[c]).join(' · ')}
            </div>
          </div>
        )}

        {metadataEntries.length > 0 && (
          <div className="border-b border-[#252F3D] py-5">
            <h3 className="text-sm font-semibold text-[#F4F3EF]">Extracted clinical metadata</h3>
            <dl className="mt-3 grid grid-cols-2 gap-x-6 gap-y-3 sm:grid-cols-3">
              {metadataEntries.map(([label, field]) => (
                <div key={label}>
                  <dt className="text-xs text-[#929CAB]">{label}</dt>
                  <dd className="mt-0.5 text-sm text-[#F4F3EF]">{field!.value}</dd>
                  <dd className="font-mono text-[11px] tabular-nums text-[#929CAB]">
                    {(field!.confidence * 100).toFixed(0)}% conf
                  </dd>
                </div>
              ))}
            </dl>
          </div>
        )}

        {report.page_classifications && report.page_classifications.length > 1 && (
          <div className="border-b border-[#252F3D] py-5">
            <h3 className="text-sm font-semibold text-[#F4F3EF]">
              Page boundary detection ({report.page_classifications.length} pages)
            </h3>
            <div className="mt-3 divide-y divide-[#252F3D]">
              {report.page_classifications.map((p) => (
                <div
                  key={p.page_number}
                  className="flex items-center justify-between gap-3 py-2 text-xs"
                >
                  <span className="font-mono tabular-nums text-[#AAB7C8]">
                    Page {p.page_number}
                    {p.boundary_start && p.page_number > 1 ? ' · new boundary' : ''}
                  </span>
                  <span className="text-[#F4F3EF]">{formatDocType(p.document_type)}</span>
                  <span className="font-mono tabular-nums text-[#929CAB]">
                    {(p.confidence * 100).toFixed(0)}% · {p.char_count} chars
                  </span>
                </div>
              ))}
            </div>
          </div>
        )}

        {onRemediate && (
          <div className="border-b border-[#252F3D] py-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-sm font-semibold text-[#F4F3EF]">
                  Human review & remediation
                </h3>
                <p className="mt-0.5 text-xs text-[#929CAB]">
                  Correct metadata or simulate a re-scan, then approve/promote or request unit re-scan.
                </p>
              </div>
              {!isInQueue && (
                <button
                  type="button"
                  onClick={() => setShowRemediation((v) => !v)}
                  className="text-xs font-medium text-[#C8A96B] hover:underline"
                >
                  {showRemediation ? 'Hide form' : 'Re-index record'}
                </button>
              )}
            </div>

            {showRemediation && (
              <form onSubmit={handleRemediateSubmit} className="mt-4 space-y-4">
                <div className="grid gap-3 sm:grid-cols-3">
                  <label className="block">
                    <span className="text-xs text-[#929CAB]">Patient ID / MRN</span>
                    <input
                      type="text"
                      value={overrideMrn}
                      onChange={(e) => setOverrideMrn(e.target.value)}
                      placeholder="e.g. MRN-4829103"
                      className="mt-1 w-full rounded border border-[#252F3D] bg-[#030509] px-3 py-2 font-mono text-sm text-[#F4F3EF] focus:border-[#C8A96B] focus:outline-none"
                    />
                  </label>
                  <label className="block">
                    <span className="text-xs text-[#929CAB]">Document type</span>
                    <select
                      value={overrideType}
                      onChange={(e) => setOverrideType(e.target.value)}
                      className="mt-1 w-full rounded border border-[#252F3D] bg-[#030509] px-3 py-2 text-sm text-[#F4F3EF] focus:border-[#C8A96B] focus:outline-none"
                    >
                      <option value="">Auto-classify</option>
                      {KNOWN_DOC_TYPES.map((t) => (
                        <option key={t} value={t}>
                          {formatDocType(t)}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="block">
                    <span className="text-xs text-[#929CAB]">Document date</span>
                    <input
                      type="text"
                      value={overrideDate}
                      onChange={(e) => setOverrideDate(e.target.value)}
                      placeholder="YYYY-MM-DD"
                      className="mt-1 w-full rounded border border-[#252F3D] bg-[#030509] px-3 py-2 font-mono text-sm text-[#F4F3EF] focus:border-[#C8A96B] focus:outline-none"
                    />
                  </label>
                </div>

                <div className="grid gap-3 sm:grid-cols-2">
                  <label className="block">
                    <span className="text-xs text-[#929CAB]">Reviewer ID</span>
                    <input
                      type="text"
                      value={reviewer}
                      onChange={(e) => setReviewer(e.target.value)}
                      className="mt-1 w-full rounded border border-[#252F3D] bg-[#030509] px-3 py-2 text-xs text-[#F4F3EF] focus:border-[#C8A96B] focus:outline-none"
                    />
                  </label>
                  <label className="block">
                    <span className="text-xs text-[#929CAB]">Review notes</span>
                    <input
                      type="text"
                      value={reviewNotes}
                      onChange={(e) => setReviewNotes(e.target.value)}
                      placeholder="Reason for override or re-scan"
                      className="mt-1 w-full rounded border border-[#252F3D] bg-[#030509] px-3 py-2 text-xs text-[#F4F3EF] focus:border-[#C8A96B] focus:outline-none"
                    />
                  </label>
                </div>

                <div>
                  <div className="mb-1.5 flex items-center justify-between gap-2">
                    <span className="text-xs text-[#929CAB]">Re-scan metrics (leave blank if unavailable)</span>
                    <button
                      type="button"
                      onClick={applyRescanDefaults}
                      className="text-xs font-medium text-[#C8A96B] hover:underline"
                    >
                      Apply clean re-scan values
                    </button>
                  </div>
                  <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-6">
                    {(
                      [
                        ['Sharpness', sharpness, setSharpness],
                        ['Contrast', contrast, setContrast],
                        ['Brightness', brightness, setBrightness],
                        ['Skew °', skew, setSkew],
                        ['Coverage', coverage, setCoverage],
                        ['OCR conf', ocrConf, setOcrConf],
                      ] as const
                    ).map(([label, val, setter]) => (
                      <label key={label} className="block">
                        <span className="text-[11px] text-[#929CAB]">{label}</span>
                        <input
                          type="number"
                          step="any"
                          value={val}
                          onChange={(e) => setter(e.target.value)}
                          placeholder="—"
                          className="mt-1 w-full rounded border border-[#252F3D] bg-[#030509] px-2 py-1.5 font-mono text-xs tabular-nums text-[#F4F3EF] focus:border-[#C8A96B] focus:outline-none"
                        />
                      </label>
                    ))}
                  </div>
                </div>

                <label className="block">
                  <span className="text-xs text-[#929CAB]">OCR text (optional correction)</span>
                  <textarea
                    rows={3}
                    value={textDraft}
                    onChange={(e) => setTextDraft(e.target.value)}
                    className="mt-1 w-full rounded border border-[#252F3D] bg-[#030509] px-3 py-2 font-mono text-xs text-[#F4F3EF] focus:border-[#C8A96B] focus:outline-none"
                  />
                </label>

                <div className="flex flex-wrap justify-end gap-2">
                  {isInQueue && onReviewDecision && (
                    <>
                      <button
                        type="button"
                        disabled={remediating}
                        onClick={() =>
                          onReviewDecision({
                            file: report.source_file,
                            decision: 'RESCAN',
                            reviewer,
                            notes: reviewNotes,
                          })
                        }
                        className="rounded border border-[#252F3D] bg-[#101827] px-3 py-2 text-xs font-medium text-[#D9E0E8] hover:border-[#C8A96B] disabled:opacity-50"
                      >
                        Request re-scan
                      </button>
                      <button
                        type="button"
                        disabled={remediating}
                        onClick={() =>
                          onReviewDecision({
                            file: report.source_file,
                            decision: 'REJECT',
                            reviewer,
                            notes: reviewNotes,
                          })
                        }
                        className="rounded border border-red-500/40 bg-red-950/30 px-3 py-2 text-xs font-medium text-red-200 hover:bg-red-950/50 disabled:opacity-50"
                      >
                        Reject
                      </button>
                    </>
                  )}
                  <button
                    type="submit"
                    disabled={remediating}
                    className="rounded bg-[#C8A96B] px-4 py-2 text-xs font-semibold text-[#030509] transition-opacity hover:opacity-90 disabled:opacity-50"
                  >
                    {remediating ? 'Re-evaluating...' : 'Re-run QA and promote'}
                  </button>
                </div>
              </form>
            )}
          </div>
        )}

        <div className="border-b border-[#252F3D] py-5">
          <h3 className="text-sm font-semibold text-[#F4F3EF]">
            QA findings ({report.findings.length})
          </h3>
          {report.findings.length === 0 ? (
            <p className="mt-2 text-sm text-emerald-300">
              All scan quality and indexing validation gates passed.
            </p>
          ) : (
            <div className="mt-3 divide-y divide-[#252F3D]">
              {report.findings.map((finding, idx) => (
                <div key={`${finding.code}-${idx}`} className="py-3 first:pt-0 last:pb-0">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                    <span className="font-mono font-medium text-[#F4F3EF]">
                      {finding.code}
                      {finding.affected_page ? ` · p.${finding.affected_page}` : ''}
                    </span>
                    <span className={`font-medium ${severityTone(finding.severity)}`}>
                      {finding.severity}
                    </span>
                  </div>
                  <p className="mt-1 text-sm text-[#D9E0E8]">{finding.message}</p>
                  {finding.metric && (
                    <div className="mt-0.5 font-mono text-xs tabular-nums text-[#929CAB]">
                      {finding.metric}: {finding.value !== null ? finding.value.toFixed(2) : 'n/a'} · threshold{' '}
                      {finding.threshold !== null ? finding.threshold : 'n/a'}
                    </div>
                  )}
                  {finding.recommendation && (
                    <p className="mt-1 text-xs text-[#AAB7C8]">Action: {finding.recommendation}</p>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="border-b border-[#252F3D] py-5">
          <h3 className="text-sm font-semibold text-[#F4F3EF]">
            Metrics & provenance
          </h3>
          <dl className="mt-3 grid grid-cols-2 gap-x-6 gap-y-3 sm:grid-cols-3">
            {metricKeys.map((key) => {
              const value = report.metrics?.[key];
              const source = report.metric_sources?.[key];
              return (
                <div key={key}>
                  <dt className="text-xs text-[#929CAB]">{key.replace(/_/g, ' ')}</dt>
                  <dd className="mt-0.5 font-mono text-sm tabular-nums text-[#F4F3EF]">
                    {typeof value === 'number'
                      ? value.toFixed(key.includes('ratio') || key === 'page_coverage' ? 3 : 1)
                      : 'Unavailable'}
                  </dd>
                  {source && <dd className="text-[11px] text-[#929CAB]">{source}</dd>}
                </div>
              );
            })}
          </dl>
        </div>

        <div className="space-y-3 pt-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm font-semibold text-[#F4F3EF]">OCR text preview</h3>
            <button
              type="button"
              onClick={runAiAssist}
              disabled={aiLoading || !(textDraft || report.ocr_text_preview)}
              className="rounded border border-[#C8A96B]/50 bg-[#101827] px-3 py-1 text-xs font-medium text-[#C8A96B] hover:bg-[#C8A96B]/10 disabled:opacity-50"
            >
              {aiLoading ? 'Analyzing...' : 'Run advisory AI assist'}
            </button>
          </div>
          <pre className="whitespace-pre-wrap rounded border border-[#252F3D] bg-[#030509] p-3 font-mono text-xs leading-relaxed text-[#D9E0E8]">
            {report.ocr_text_preview || '(empty)'}
          </pre>

          {aiError && (
            <div className="rounded border border-amber-500/40 bg-amber-950/20 px-3 py-2 text-xs text-amber-200">
              {aiError}
            </div>
          )}

          {aiResult && (
            <div className="space-y-2 rounded border border-[#315D91]/50 bg-[#101827] p-3.5 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-semibold text-[#F4F3EF]">
                  Advisory AI analysis ({aiResult.suggested_document_type} · {aiResult.confidence_label})
                </span>
                <span className="font-mono text-[11px] text-[#929CAB]">
                  {aiResult.model} · {aiResult.prompt_version}
                </span>
              </div>
              <p className="leading-relaxed text-[#D9E0E8]">{aiResult.summary}</p>
              {aiResult.missing_information.length > 0 && (
                <div className="text-amber-200">
                  Missing fields: {aiResult.missing_information.join(', ')}
                </div>
              )}
              {aiResult.ocr_correction_suggestions.length > 0 && (
                <div className="text-[#AAB7C8]">
                  OCR suggestions: {aiResult.ocr_correction_suggestions.join(' · ')}
                </div>
              )}
              <p className="text-[11px] italic text-[#929CAB]">{aiResult.safety_note}</p>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
