import type { DErrorCode } from '@wellloop/contracts/types';

const STATUS: Record<DErrorCode, number> = {
  NO_APPROVED_ACTIONS: 503,
  DRAFT_STALE: 409,
  DRAFT_EXPIRED: 409,
  IDEMPOTENCY_CONFLICT: 409,
  REQUEST_NOT_FOUND: 404,
  DATA_GENERATION_MISMATCH: 409,
  PLAN_ALREADY_EXISTS: 409,
  SETTINGS_REQUIRED: 409,
  GENERATION_UNAVAILABLE: 503,
  VALIDATION_ERROR: 400,
  NOT_FOUND: 404,
  UNAUTHENTICATED: 401,
  PLAN_CHANGE_REQUIRED: 409,
  RISK_UNKNOWN: 409,
  UNDO_WINDOW_OPEN: 409,
  UNDO_EXPIRED: 409,
  CONTENT_NOT_APPROVED: 409,
  INSTANCE_RETIRED: 409,
};

export class DomainError extends Error {
  readonly code: DErrorCode;
  readonly status: number;
  readonly details?: unknown;

  constructor(code: DErrorCode, message: string, details?: unknown) {
    super(message);
    this.name = 'DomainError';
    this.code = code;
    this.status = STATUS[code];
    this.details = details;
  }
}

export function isDomainError(error: unknown): error is DomainError {
  return error instanceof DomainError;
}
