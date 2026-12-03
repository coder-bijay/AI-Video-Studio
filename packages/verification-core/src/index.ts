import type { ClaimStatus } from '@uvs/shared-types';

/** Claim statuses that allow factual script generation without further action (PRD §5.2). */
export const GATE_ALLOWED_STATUSES: readonly ClaimStatus[] = ['VERIFIED', 'NOT_APPLICABLE'];
