/**
 * CHARTSCAN QA — Real-Data Operational Analytics Engine
 * Computes metrics strictly from actual persisted workspace records (never fabricates values).
 */

import type { BatchSummary, IndexRecord, QAReport } from './models';

export interface WorkspaceAnalytics {
  total_documents: number;
  total_pages: number;
  indexed_count: number;
  quarantined_count: number;
  manual_review_count: number;
  rejected_count: number;
  duplicate_count: number;
  conflict_count: number;
  total_batches: number;
  retrieval_ready_rate: number | null;
  mean_ocr_confidence: number | null;
  mean_sharpness: number | null;
  sharpness_sample_count: number;
  mean_quality_score: number | null;
  retry_rate: number | null;
  document_types: { type: string; count: number; share: number }[];
  failure_codes: { code: string; count: number; share: number }[];
  daily_volume: { date: string; indexed: number; quarantined: number }[];
  departments: { name: string; count: number }[];
  facilities: { name: string; count: number }[];
}

export function computeWorkspaceAnalytics(params: {
  indexedRecords: IndexRecord[];
  indexedReports: QAReport[];
  quarantinedReports: QAReport[];
  batchSummaries: BatchSummary[];
}): WorkspaceAnalytics {
  const { indexedRecords, indexedReports, quarantinedReports, batchSummaries } = params;
  const allReports = [...indexedReports, ...quarantinedReports];
  const totalDocs = allReports.length;

  const totalPages = indexedRecords.reduce((sum, r) => sum + (r.page_count || 1), 0) +
    quarantinedReports.reduce((sum, r) => sum + (r.page_classifications?.length || 1), 0);

  const manualReviewCount = quarantinedReports.filter(
    (r) => r.action === 'MANUAL_REVIEW'
  ).length;
  const rejectedCount = quarantinedReports.filter((r) => r.action === 'REJECTED').length;
  const duplicateCount = allReports.filter((r) => Boolean(r.duplicate_of)).length;
  const conflictCount = allReports.filter((r) =>
    r.findings.some((f) => f.code === 'INDEX_PATIENT_CONFLICT')
  ).length;

  const avg = (nums: number[]) =>
    nums.length > 0 ? Math.round((nums.reduce((a, b) => a + b, 0) / nums.length) * 100) / 100 : null;

  const ocrVals = allReports
    .map((r) => r.metrics?.ocr_confidence)
    .filter((v): v is number => typeof v === 'number' && Number.isFinite(v));

  const sharpnessVals = allReports
    .map((r) => r.metrics?.sharpness)
    .filter((v): v is number => typeof v === 'number' && Number.isFinite(v));

  const scoreVals = allReports
    .map((r) => r.quality_score)
    .filter((v): v is number => typeof v === 'number' && Number.isFinite(v));

  const retriedDocs = allReports.filter((r) => (r.retry_count ?? 0) > 0).length;

  // Document type distribution
  const typeMap = new Map<string, number>();
  for (const r of allReports) {
    typeMap.set(r.classification, (typeMap.get(r.classification) ?? 0) + 1);
  }
  const documentTypes = Array.from(typeMap.entries())
    .sort((a, b) => b[1] - a[1])
    .map(([type, count]) => ({
      type,
      count,
      share: totalDocs > 0 ? count / totalDocs : 0,
    }));

  // Failure code distribution (ERROR / CRITICAL / INDEX / CONFLICT)
  const codeMap = new Map<string, number>();
  let totalFailures = 0;
  for (const r of quarantinedReports) {
    for (const f of r.findings) {
      if (f.severity === 'ERROR' || f.severity === 'CRITICAL') {
        codeMap.set(f.code, (codeMap.get(f.code) ?? 0) + 1);
        totalFailures += 1;
      }
    }
  }
  const failureCodes = Array.from(codeMap.entries())
    .sort((a, b) => b[1] - a[1])
    .map(([code, count]) => ({
      code,
      count,
      share: totalFailures > 0 ? count / totalFailures : 0,
    }));

  // Daily volume based on report timestamps
  const dayMap = new Map<string, { indexed: number; quarantined: number }>();
  for (const r of indexedReports) {
    const day = (r.created_at || '').slice(0, 10) || 'unknown';
    const curr = dayMap.get(day) ?? { indexed: 0, quarantined: 0 };
    curr.indexed += 1;
    dayMap.set(day, curr);
  }
  for (const r of quarantinedReports) {
    const day = (r.created_at || '').slice(0, 10) || 'unknown';
    const curr = dayMap.get(day) ?? { indexed: 0, quarantined: 0 };
    curr.quarantined += 1;
    dayMap.set(day, curr);
  }
  const dailyVolume = Array.from(dayMap.entries())
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([date, counts]) => ({ date, ...counts }));

  // Department & facility breakdowns (from real extracted metadata)
  const deptMap = new Map<string, number>();
  const facMap = new Map<string, number>();
  for (const r of allReports) {
    const d = r.clinical_metadata?.department?.value;
    if (d) deptMap.set(d, (deptMap.get(d) ?? 0) + 1);
    const f = r.clinical_metadata?.facility?.value;
    if (f) facMap.set(f, (facMap.get(f) ?? 0) + 1);
  }

  return {
    total_documents: totalDocs,
    total_pages: totalPages,
    indexed_count: indexedRecords.length,
    quarantined_count: quarantinedReports.length,
    manual_review_count: manualReviewCount,
    rejected_count: rejectedCount,
    duplicate_count: duplicateCount,
    conflict_count: conflictCount,
    total_batches: batchSummaries.length,
    retrieval_ready_rate:
      totalDocs > 0 ? Math.round((indexedRecords.length / totalDocs) * 1000) / 10 : null,
    mean_ocr_confidence: avg(ocrVals),
    mean_sharpness: avg(sharpnessVals),
    sharpness_sample_count: sharpnessVals.length,
    mean_quality_score: avg(scoreVals),
    retry_rate: totalDocs > 0 ? Math.round((retriedDocs / totalDocs) * 1000) / 10 : null,
    document_types: documentTypes,
    failure_codes: failureCodes,
    daily_volume: dailyVolume,
    departments: Array.from(deptMap.entries())
      .sort((a, b) => b[1] - a[1])
      .map(([name, count]) => ({ name, count })),
    facilities: Array.from(facMap.entries())
      .sort((a, b) => b[1] - a[1])
      .map(([name, count]) => ({ name, count })),
  };
}
