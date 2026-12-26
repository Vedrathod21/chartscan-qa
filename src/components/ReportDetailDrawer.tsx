import React from 'react';
import { X } from 'lucide-react';
import { FindingSeverity, type QAReport, ScanQuality } from '../chartscan/models';

interface ReportDetailProps {
  report: QAReport;
  onClose: () => void;
}

function severityClass(severity: FindingSeverity): string {
  switch (severity) {
    case FindingSeverity.CRITICAL:
    case FindingSeverity.ERROR:
      return 'text-red-300 border-red-500/40 bg-red-950/40';
    case FindingSeverity.WARNING:
      return 'text-[#C8A96B] border-[#C8A96B]/40 bg-[#C8A96B]/10';
    default:
      return 'text-[#D9E0E8] border-[#252F3D] bg-[#080F1D]';
  }
}

export function StatusBadge({ status }: { status: string }) {
  const styles =
    status === ScanQuality.PASS || status === 'INDEXED'
      ? 'text-emerald-300 border-emerald-500/35 bg-emerald-950/40'
      : status === ScanQuality.WARNING
        ? 'text-[#C8A96B] border-[#C8A96B]/40 bg-[#C8A96B]/10'
        : 'text-red-300 border-red-500/35 bg-red-950/40';

  return (
    <span className={`inline-block rounded border px-2 py-0.5 text-[11px] font-medium tracking-wide ${styles}`}>
      {status}
    </span>
  );
}

export function ReportDetailDrawer({ report, onClose }: ReportDetailProps) {
  const metricsEntries = Object.entries(report.metrics || {});

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-black/70" onClick={onClose}>
      <div
        className="h-full w-full max-w-2xl overflow-y-auto border-l border-[#252F3D] bg-[#080F1D] p-6 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mb-6 flex items-start justify-between gap-4 border-b border-[#252F3D] pb-4">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <StatusBadge status={report.action} />
              <StatusBadge status={report.quality_status} />
            </div>
            <h2 className="mt-2 truncate text-lg font-semibold text-[#F4F3EF]">
              {report.source_file}
            </h2>
            <p className="mt-0.5 font-mono text-xs text-[#929CAB]">Report ID: {report.report_id}</p>
          </div>
          <button
            onClick={onClose}
            className="rounded border border-[#252F3D] p-1.5 text-[#AAB7C8] transition-colors hover:border-[#C8A96B] hover:text-[#F4F3EF]"
            aria-label="Close details"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <div className="rounded border border-[#252F3D] bg-[#101827] p-3">
            <div className="text-[11px] uppercase tracking-wider text-[#929CAB]">Type</div>
            <div className="mt-1 truncate text-sm font-medium text-[#F4F3EF]">
              {report.classification}
            </div>
            <div className="mt-0.5 text-xs text-[#929CAB]">
              {(report.classification_confidence * 100).toFixed(1)}% conf
            </div>
          </div>
          <div className="rounded border border-[#252F3D] bg-[#101827] p-3">
            <div className="text-[11px] uppercase tracking-wider text-[#929CAB]">Patient / MRN</div>
            <div className="mt-1 truncate font-mono text-sm text-[#F4F3EF]">
              {report.extracted_patient_id || 'Missing'}
            </div>
          </div>
          <div className="rounded border border-[#252F3D] bg-[#101827] p-3">
            <div className="text-[11px] uppercase tracking-wider text-[#929CAB]">Document Date</div>
            <div className="mt-1 font-mono text-sm text-[#F4F3EF]">
              {report.extracted_date || 'Not found'}
            </div>
          </div>
          <div className="rounded border border-[#252F3D] bg-[#101827] p-3">
            <div className="text-[11px] uppercase tracking-wider text-[#929CAB]">Retries</div>
            <div className="mt-1 font-mono text-sm text-[#F4F3EF]">{report.retry_count}</div>
          </div>
        </div>

        {report.index_record && (
          <div className="mt-6 rounded border border-[#C8A96B]/30 bg-[#101827] p-4">
            <div className="text-xs font-semibold uppercase tracking-wider text-[#C8A96B]">
              Index Record
            </div>
            <div className="mt-2 grid grid-cols-2 gap-3 text-sm">
              <div>
                <span className="text-[#929CAB]">Barcode: </span>
                <span className="font-mono text-[#F4F3EF]">
                  {report.index_record.barcode || 'None'}
                </span>
              </div>
              <div>
                <span className="text-[#929CAB]">Pages: </span>
                <span className="font-mono text-[#F4F3EF]">{report.index_record.page_count}</span>
              </div>
              <div className="col-span-2 truncate">
                <span className="text-[#929CAB]">Record ID: </span>
                <span className="font-mono text-xs text-[#D9E0E8]">
                  {report.index_record.record_id}
                </span>
              </div>
            </div>
          </div>
        )}

        <div className="mt-6">
          <h3 className="text-xs font-semibold uppercase tracking-wider text-[#AAB7C8]">
            QA Findings ({report.findings.length})
          </h3>
          {report.findings.length === 0 ? (
            <p className="mt-2 rounded border border-[#252F3D] bg-[#101827] p-3 text-sm text-emerald-300">
              All scan quality and indexing validation gates passed.
            </p>
          ) : (
            <div className="mt-2 space-y-2">
              {report.findings.map((finding, idx) => (
                <div
                  key={`${finding.code}-${idx}`}
                  className="rounded border border-[#252F3D] bg-[#101827] p-3"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-mono text-xs font-semibold text-[#F4F3EF]">
                      {finding.code}
                    </span>
                    <span
                      className={`rounded border px-1.5 py-0.5 text-[10px] font-medium ${severityClass(finding.severity)}`}
                    >
                      {finding.severity}
                    </span>
                  </div>
                  <p className="mt-1 text-sm text-[#D9E0E8]">{finding.message}</p>
                  {finding.metric && (
                    <div className="mt-1 font-mono text-xs text-[#929CAB]">
                      {finding.metric}: {finding.value !== null ? finding.value.toFixed(2) : 'n/a'} (threshold:{' '}
                      {finding.threshold !== null ? finding.threshold : 'n/a'})
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="mt-6">
          <h3 className="text-xs font-semibold uppercase tracking-wider text-[#AAB7C8]">
            Normalized Metrics
          </h3>
          <div className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-3">
            {metricsEntries.map(([key, value]) => (
              <div key={key} className="rounded border border-[#252F3D] bg-[#101827] px-3 py-2">
                <div className="text-[11px] text-[#929CAB]">{key}</div>
                <div className="font-mono text-sm text-[#F4F3EF]">
                  {typeof value === 'number' ? value.toFixed(key.includes('ratio') || key === 'page_coverage' ? 3 : 1) : String(value)}
                </div>
              </div>
            ))}
          </div>
        </div>

        <div className="mt-6">
          <h3 className="text-xs font-semibold uppercase tracking-wider text-[#AAB7C8]">
            OCR Text Preview
          </h3>
          <pre className="mt-2 whitespace-pre-wrap rounded border border-[#252F3D] bg-[#030509] p-3 font-mono text-xs text-[#D9E0E8]">
            {report.ocr_text_preview || '(empty)'}
          </pre>
        </div>
      </div>
    </div>
  );
}
