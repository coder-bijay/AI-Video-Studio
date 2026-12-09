/**
 * Phase 14 — the seed creates the owner account. In production it must never fall back to the
 * example email or a default/weak password (the self-hosted migrate container can run the seed).
 */
export const MIN_ADMIN_PASSWORD = 12;

/** Returns why seeding is unsafe, or null when it may proceed. */
export function seedCredentialsProblem(env: { NODE_ENV?: string; ADMIN_EMAIL?: string; ADMIN_PASSWORD?: string }): string | null {
  if (env.NODE_ENV !== 'production') return null;
  const password = env.ADMIN_PASSWORD ?? '';
  if (!env.ADMIN_EMAIL) return 'Set ADMIN_EMAIL before seeding in production';
  if (password.length < MIN_ADMIN_PASSWORD) return `Set an ADMIN_PASSWORD of at least ${MIN_ADMIN_PASSWORD} characters before seeding in production`;
  if (password.toLowerCase().includes('change-me')) return 'ADMIN_PASSWORD still contains the example value "change-me"';
  return null;
}

/** ADMIN_RESET_PASSWORD=true (exactly): the seed resets the owner's password instead of keeping it. */
export function passwordResetRequested(env: { ADMIN_RESET_PASSWORD?: string }): boolean {
  return env.ADMIN_RESET_PASSWORD?.trim().toLowerCase() === 'true';
}
