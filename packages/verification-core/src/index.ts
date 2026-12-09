import type { ClaimStatus } from '@uvs/shared-types';

export * from './rules/platform.js';
export * from './rules/resolve.js';
export * from './rules/schema.js';
export * from './rules/strategies.js';

/** Claim statuses that allow factual script generation without further action (PRD §5.2). */
export const GATE_ALLOWED_STATUSES: readonly ClaimStatus[] = ['VERIFIED', 'NOT_APPLICABLE'];
export * from './claims/text.js';
export * from './claims/evaluate.js';
export * from './claims/extract.js';
export * from './claims/gate.js';
export * from './claims/inputs.js';
export * from './claims/traceability.js';
export * from './claims/originality.js';
