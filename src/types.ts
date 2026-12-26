import type { ChartScanConfig } from './chartscan/config';
import type { AuditEvent, BatchResult, BatchSummary, IndexRecord, QAReport } from './chartscan/models';

export interface WorkspaceSnapshot {
  indexedRecords: IndexRecord[];
  indexedReports: QAReport[];
  quarantinedReports: QAReport[];
  batchSummaries: BatchSummary[];
  latestBatch: BatchResult | null;
  auditEvents: AuditEvent[];
  config: ChartScanConfig;
}
