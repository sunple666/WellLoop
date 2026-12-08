export interface EvidenceInvalidation {
  userId: string;
  planId: string;
  planVersion: number;
  reason: string;
}

/**
 * C implements this to bump evidenceRevision inside the same transaction as
 * the D write. It must not open a nested write transaction.
 */
export type EvidenceInvalidator = (event: EvidenceInvalidation) => void;
