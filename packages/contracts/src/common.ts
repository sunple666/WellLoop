export type ApiResponse<T> =
  | { ok: true; data: T }
  | { ok: false; error: { code: string; message: string; details?: unknown } };

export interface HealthStatus {
  service: 'wellloop-server';
  status: 'ok';
}

export type RecordStatus = 'completed' | 'postponed' | 'skipped';

export type SkipReasonCode =
  | 'time_conflict'
  | 'too_tired'
  | 'forgot'
  | 'unsuitable'
  | 'other';

export interface RecordView {
  status: RecordStatus;
  reasonCode: SkipReasonCode | null;
  postponedTo: string | null;
  recordedAt: string;
}
