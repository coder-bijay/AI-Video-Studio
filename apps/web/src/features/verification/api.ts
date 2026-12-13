'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { ClaimStatus } from '@uvs/shared-types';
import { api } from '@/lib/api';
import { isActive, type Job } from '@/lib/jobs';

export type { ClaimStatus };
export type ClaimType = 'FACTUAL' | 'CREATIVE';
export type ReviewDecision = 'APPROVE' | 'REJECT' | 'REMOVE' | 'RESTORE';

export interface Evidence {
  id: string;
  sourceId: string;
  stance: 'SUPPORTS' | 'CONTRADICTS' | 'CONTEXT';
  excerpt: string;
  score: number;
  stale: boolean;
  flagged: boolean;
  source: {
    url: string;
    title: string | null;
    site: string;
    publisher: string | null;
    publishedAt: string | null;
  };
}

export interface Claim {
  id: string;
  text: string;
  type: ClaimType;
  origin: 'EXTRACTED' | 'MANUAL';
  status: ClaimStatus;
  autoStatus: ClaimStatus;
  humanDecided: boolean;
  reasons: string[];
  riskLevel: string;
  timeSensitive: boolean;
  removed: boolean;
  revision: number;
  evidence: Evidence[];
}

export interface GateIssue {
  code: string;
  message: string;
  claimId?: string;
}

export interface Gate {
  allowed: boolean;
  path: 'FACTUAL' | 'FICTIONAL' | 'UNCHECKED';
  contentType: string | null;
  reportId: string | null;
  verificationSnapshotId: string | null;
  issues: GateIssue[];
}

export interface VerificationSnapshot {
  id: string;
  version: number;
  passed: boolean;
  createdAt: string;
}

export interface Review {
  id: string;
  reviewerType: 'SYSTEM' | 'HUMAN';
  decision: string;
  fromStatus: ClaimStatus | null;
  toStatus: ClaimStatus;
  rationale: string;
  policyVersion: string;
  claimRevision: number;
  createdAt: string;
}

export const verificationKeys = {
  claims: (reportId: string) => ['research-reports', reportId, 'claims'] as const,
  gate: (itemId: string) => ['content-items', itemId, 'gate'] as const,
  reviews: (claimId: string) => ['claims', claimId, 'reviews'] as const,
};

export function useGate(itemId: string) {
  return useQuery({
    queryKey: verificationKeys.gate(itemId),
    queryFn: () => api.get<Gate>(`/content-items/${itemId}/verification-gate`),
  });
}

export function useClaims(reportId: string) {
  return useQuery({
    queryKey: verificationKeys.claims(reportId),
    queryFn: () =>
      api.get<{
        contentType: string | null;
        claims: Claim[];
        job: Job | null;
        latestSnapshot: VerificationSnapshot | null;
      }>(`/research-reports/${reportId}/claims`),
    // No report yet (fictional items, or before research): nothing to load.
    enabled: !!reportId,
    refetchInterval: (q) => (isActive(q.state.data?.job) ? 5000 : false),
  });
}

/** Every change can move the gate, so the gate is refreshed with the claims. */
function useRefresh(reportId: string, itemId: string) {
  const qc = useQueryClient();
  return () => {
    void qc.invalidateQueries({ queryKey: verificationKeys.claims(reportId) });
    void qc.invalidateQueries({ queryKey: verificationKeys.gate(itemId) });
  };
}

export function useStartVerification(reportId: string, itemId: string) {
  const refresh = useRefresh(reportId, itemId);
  return useMutation({
    mutationFn: () => api.post<{ job: Job }>(`/research-reports/${reportId}/verify`),
    onSettled: refresh,
  });
}

export function useAddClaim(reportId: string, itemId: string) {
  const refresh = useRefresh(reportId, itemId);
  return useMutation({
    mutationFn: (v: { text: string; type: ClaimType }) =>
      api.post<Claim>(`/research-reports/${reportId}/claims`, v),
    onSuccess: refresh,
  });
}

export function useEditClaim(reportId: string, itemId: string) {
  const qc = useQueryClient();
  const refresh = useRefresh(reportId, itemId);
  return useMutation({
    mutationFn: (v: { id: string; text?: string; type?: ClaimType }) =>
      api.patch<Claim>(`/claims/${v.id}`, {
        ...(v.text !== undefined ? { text: v.text } : {}),
        ...(v.type !== undefined ? { type: v.type } : {}),
      }),
    onSuccess: (_c, v) => {
      refresh();
      void qc.invalidateQueries({ queryKey: verificationKeys.reviews(v.id) });
    },
  });
}

export function useReviewClaim(reportId: string, itemId: string) {
  const qc = useQueryClient();
  const refresh = useRefresh(reportId, itemId);
  return useMutation({
    mutationFn: (v: { id: string; decision: ReviewDecision; rationale: string }) =>
      api.post<Claim>(`/claims/${v.id}/review`, { decision: v.decision, rationale: v.rationale }),
    onSuccess: (_c, v) => {
      refresh();
      void qc.invalidateQueries({ queryKey: verificationKeys.reviews(v.id) });
    },
  });
}

export function useClaimReviews(claimId: string, enabled: boolean) {
  return useQuery({
    queryKey: verificationKeys.reviews(claimId),
    queryFn: () => api.get<Review[]>(`/claims/${claimId}/reviews`),
    enabled,
  });
}

export function useFinalize(reportId: string, itemId: string) {
  const refresh = useRefresh(reportId, itemId);
  return useMutation({
    mutationFn: () => api.post<VerificationSnapshot>(`/research-reports/${reportId}/finalize`),
    onSuccess: refresh,
  });
}
