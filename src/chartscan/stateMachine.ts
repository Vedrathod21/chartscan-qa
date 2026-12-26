/**
 * CHARTSCAN QA — Explicit Processing State Machine
 * Tracks deterministic lifecycle transitions, retry eligibility, and dead-letter routing.
 */

export enum ProcessingState {
  UPLOADED = 'UPLOADED',
  VALIDATING = 'VALIDATING',
  OCR_PROCESSING = 'OCR_PROCESSING',
  CLASSIFYING = 'CLASSIFYING',
  METADATA_EXTRACTION = 'METADATA_EXTRACTION',
  QUALITY_CHECK = 'QUALITY_CHECK',
  VALIDATION = 'VALIDATION',
  HUMAN_REVIEW = 'HUMAN_REVIEW',
  APPROVED = 'APPROVED',
  INDEXED = 'INDEXED',
  RETRY_PENDING = 'RETRY_PENDING',
  FAILED = 'FAILED',
  QUARANTINED = 'QUARANTINED',
  REJECTED = 'REJECTED',
  CANCELLED = 'CANCELLED',
}

export interface StateTransition {
  from: ProcessingState | null;
  to: ProcessingState;
  at: string;
  reason: string;
}

const ALLOWED_TRANSITIONS: Record<ProcessingState, ProcessingState[]> = {
  [ProcessingState.UPLOADED]: [ProcessingState.VALIDATING, ProcessingState.CANCELLED],
  [ProcessingState.VALIDATING]: [
    ProcessingState.OCR_PROCESSING,
    ProcessingState.FAILED,
    ProcessingState.QUARANTINED,
    ProcessingState.CANCELLED,
  ],
  [ProcessingState.OCR_PROCESSING]: [
    ProcessingState.CLASSIFYING,
    ProcessingState.RETRY_PENDING,
    ProcessingState.FAILED,
    ProcessingState.QUARANTINED,
    ProcessingState.CANCELLED,
  ],
  [ProcessingState.CLASSIFYING]: [
    ProcessingState.METADATA_EXTRACTION,
    ProcessingState.HUMAN_REVIEW,
    ProcessingState.FAILED,
    ProcessingState.CANCELLED,
  ],
  [ProcessingState.METADATA_EXTRACTION]: [
    ProcessingState.QUALITY_CHECK,
    ProcessingState.HUMAN_REVIEW,
    ProcessingState.QUARANTINED,
    ProcessingState.FAILED,
    ProcessingState.CANCELLED,
  ],
  [ProcessingState.QUALITY_CHECK]: [
    ProcessingState.VALIDATION,
    ProcessingState.RETRY_PENDING,
    ProcessingState.QUARANTINED,
    ProcessingState.FAILED,
    ProcessingState.CANCELLED,
  ],
  [ProcessingState.VALIDATION]: [
    ProcessingState.INDEXED,
    ProcessingState.APPROVED,
    ProcessingState.HUMAN_REVIEW,
    ProcessingState.QUARANTINED,
    ProcessingState.FAILED,
  ],
  [ProcessingState.HUMAN_REVIEW]: [
    ProcessingState.APPROVED,
    ProcessingState.INDEXED,
    ProcessingState.REJECTED,
    ProcessingState.QUARANTINED,
    ProcessingState.VALIDATING,
  ],
  [ProcessingState.APPROVED]: [ProcessingState.INDEXED],
  [ProcessingState.RETRY_PENDING]: [
    ProcessingState.OCR_PROCESSING,
    ProcessingState.QUALITY_CHECK,
    ProcessingState.QUARANTINED,
    ProcessingState.FAILED,
    ProcessingState.CANCELLED,
  ],
  [ProcessingState.INDEXED]: [ProcessingState.VALIDATING],
  [ProcessingState.FAILED]: [ProcessingState.VALIDATING, ProcessingState.QUARANTINED],
  [ProcessingState.QUARANTINED]: [
    ProcessingState.VALIDATING,
    ProcessingState.HUMAN_REVIEW,
    ProcessingState.REJECTED,
    ProcessingState.INDEXED,
  ],
  [ProcessingState.REJECTED]: [ProcessingState.VALIDATING],
  [ProcessingState.CANCELLED]: [],
};

export function canTransition(from: ProcessingState, to: ProcessingState): boolean {
  return ALLOWED_TRANSITIONS[from]?.includes(to) ?? false;
}

export class ProcessingLifecycle {
  current: ProcessingState;
  readonly history: StateTransition[] = [];

  constructor(initial: ProcessingState = ProcessingState.UPLOADED, reason = 'Document received') {
    this.current = initial;
    this.history.push({
      from: null,
      to: initial,
      at: new Date().toISOString(),
      reason,
    });
  }

  transition(to: ProcessingState, reason: string): this {
    if (!canTransition(this.current, to)) {
      throw new Error(`Invalid state transition: ${this.current} → ${to}`);
    }
    const prev = this.current;
    this.current = to;
    this.history.push({
      from: prev,
      to,
      at: new Date().toISOString(),
      reason,
    });
    return this;
  }

  isDeadLetter(retryCount: number, maxAutoRetry: number): boolean {
    return (
      (this.current === ProcessingState.QUARANTINED || this.current === ProcessingState.FAILED) &&
      retryCount >= maxAutoRetry
    );
  }
}
