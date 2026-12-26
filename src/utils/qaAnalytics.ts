import type { IndexRecord, QAReport } from '../chartscan/models';

export type RootCauseCategory =
  | 'SCAN_QUALITY'
  | 'MISSING_MRN'
  | 'PATIENT_CONFLICT'
  | 'UNCLASSIFIED_TYPE'
  | 'AMBIGUOUS_TYPE'
  | 'MISSING_DATE'
  | 'OTHER';

export const ROOT_CAUSE_LABELS: Record<RootCauseCategory, string> = {
  SCAN_QUALITY: 'Scan / prep quality',
  MISSING_MRN: 'Missing patient ID / MRN',
  PATIENT_CONFLICT: 'Conflicting patient IDs',
  UNCLASSIFIED_TYPE: 'Unclassified document type',
  AMBIGUOUS_TYPE: 'Ambiguous classification',
  MISSING_DATE: 'Missing document date',
  OTHER: 'Other validation gate',
};

export function classifyReportRootCauses(report: QAReport): RootCauseCategory[] {
  const causes = new Set<RootCauseCategory>();
  for (const f of report.findings) {
    if (f.code === 'INDEX_PATIENT_CONFLICT') {
      causes.add('PATIENT_CONFLICT');
    } else if (f.code === 'CLASSIFICATION_AMBIGUOUS') {
      causes.add('AMBIGUOUS_TYPE');
    } else if (f.code.startsWith('QA_')) {
      causes.add('SCAN_QUALITY');
    } else if (f.code === 'INDEX_VALIDATION') {
      const msg = f.message.toLowerCase();
      if (msg.includes('patient_id') || msg.includes('mrn')) {
        causes.add('MISSING_MRN');
      } else if (msg.includes('unknown') || msg.includes('classification')) {
        causes.add('UNCLASSIFIED_TYPE');
      } else if (msg.includes('date')) {
        causes.add('MISSING_DATE');
      } else {
        causes.add('OTHER');
      }
    }
  }
  if (causes.size === 0 && (report.action === 'QUARANTINED' || report.action === 'MANUAL_REVIEW')) {
    causes.add('OTHER');
  }
  return Array.from(causes);
}

export function formatDocType(raw: string): string {
  return raw
    .split('_')
    .map((part) => (part === 'AND' ? '&' : part.charAt(0) + part.slice(1).toLowerCase()))
    .join(' ');
}

export function computeRootCauseBreakdown(reports: QAReport[]) {
  const counts: Record<RootCauseCategory, number> = {
    SCAN_QUALITY: 0,
    MISSING_MRN: 0,
    PATIENT_CONFLICT: 0,
    UNCLASSIFIED_TYPE: 0,
    AMBIGUOUS_TYPE: 0,
    MISSING_DATE: 0,
    OTHER: 0,
  };
  for (const r of reports) {
    for (const c of classifyReportRootCauses(r)) {
      counts[c] += 1;
    }
  }
  const totalFlags = Object.values(counts).reduce((a, b) => a + b, 0);
  return (Object.entries(counts) as [RootCauseCategory, number][])
    .filter(([, count]) => count > 0)
    .sort((a, b) => b[1] - a[1])
    .map(([category, count]) => ({
      category,
      label: ROOT_CAUSE_LABELS[category],
      count,
      share: totalFlags > 0 ? count / totalFlags : 0,
    }));
}

export function computeDocumentTypeCounts(records: IndexRecord[]) {
  const map = new Map<string, number>();
  for (const r of records) {
    map.set(r.document_type, (map.get(r.document_type) ?? 0) + 1);
  }
  const total = records.length;
  return Array.from(map.entries())
    .sort((a, b) => b[1] - a[1])
    .map(([type, count]) => ({
      type,
      label: formatDocType(type),
      count,
      share: total > 0 ? count / total : 0,
    }));
}

export function computeAverageMetric(reports: QAReport[], key: string): number | null {
  const vals = reports
    .map((r) => r.metrics?.[key])
    .filter((v): v is number => typeof v === 'number' && Number.isFinite(v));
  if (vals.length === 0) return null;
  return vals.reduce((a, b) => a + b, 0) / vals.length;
}
