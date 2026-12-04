/**
 * Server-side sessions with rotating, single-use refresh tokens (Phase 1 / spec §21).
 *
 * - A refresh token is `<sessionId>.<secret>`; only an HMAC of it is stored.
 * - Each refresh atomically swaps the stored hash (compare-and-swap), so a token works once.
 * - Presenting the *previous* token within RACE_GRACE_MS of a rotation is a benign race
 *   (two tabs refreshing together): it gets a new access token but no new refresh token.
 * - Any other reuse means the token was copied: the whole session is revoked.
 * - Logout revokes the session, and the auth guard rejects access tokens of revoked sessions.
 */
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import type { PrismaClient, Session } from '@avs/database';

export const ACCESS_TTL_SEC = 15 * 60;
export const IDLE_TTL_MS = 7 * 86_400_000;
export const ABSOLUTE_TTL_MS = 30 * 86_400_000;
export const RACE_GRACE_MS = 30_000;
const PURGE_AFTER_MS = 30 * 86_400_000;

export type RejectReason = 'malformed' | 'unknown' | 'revoked' | 'expired' | 'reuse';
export type RefreshOutcome =
  { kind: 'rotated'; session: Session; refreshToken: string } | { kind: 'race'; session: Session } | { kind: 'rejected'; reason: RejectReason };

const TOKEN_RE = /^([a-z0-9]{20,40})\.([A-Za-z0-9_-]{43})$/;

export class SessionStore {
  constructor(
    private readonly db: PrismaClient,
    private readonly pepper: string,
    private readonly now: () => Date = () => new Date(),
  ) {}

  private hash(token: string) {
    return createHmac('sha256', this.pepper).update(token).digest('hex');
  }

  private static same(a: string | null | undefined, b: string) {
    if (!a || a.length !== b.length) return false;
    return timingSafeEqual(Buffer.from(a), Buffer.from(b));
  }

  static parse(token: string | undefined): { sessionId: string } | null {
    const m = token ? TOKEN_RE.exec(token) : null;
    return m ? { sessionId: m[1]! } : null;
  }

  async create(userId: string, userAgent?: string): Promise<{ session: Session; refreshToken: string }> {
    const now = this.now();
    // Opportunistic cleanup of this user's long-dead sessions.
    await this.db.session.deleteMany({
      where: { userId, OR: [{ absoluteExpiresAt: { lt: now } }, { revokedAt: { lt: new Date(now.getTime() - PURGE_AFTER_MS) } }] },
    });
    const secret = randomBytes(32).toString('base64url');
    const absoluteExpiresAt = new Date(now.getTime() + ABSOLUTE_TTL_MS);
    const draft = await this.db.session.create({
      data: {
        userId,
        tokenHash: 'pending',
        rotatedAt: now,
        lastUsedAt: now,
        expiresAt: new Date(now.getTime() + IDLE_TTL_MS),
        absoluteExpiresAt,
        userAgent: userAgent?.slice(0, 200) ?? null,
      },
    });
    const refreshToken = `${draft.id}.${secret}`;
    const session = await this.db.session.update({ where: { id: draft.id }, data: { tokenHash: this.hash(refreshToken) } });
    return { session, refreshToken };
  }

  async refresh(token: string | undefined): Promise<RefreshOutcome> {
    const parsed = SessionStore.parse(token);
    if (!parsed || !token) return { kind: 'rejected', reason: 'malformed' };
    const h = this.hash(token);

    // At most two passes: a lost compare-and-swap re-reads the winner's state once.
    for (let attempt = 0; attempt < 2; attempt++) {
      const s = await this.db.session.findUnique({ where: { id: parsed.sessionId } });
      if (!s) return { kind: 'rejected', reason: 'unknown' };
      if (s.revokedAt) return { kind: 'rejected', reason: 'revoked' };
      const now = this.now();
      if (now >= s.expiresAt || now >= s.absoluteExpiresAt) {
        await this.revoke(s.id, 'expired');
        return { kind: 'rejected', reason: 'expired' };
      }

      if (SessionStore.same(s.tokenHash, h)) {
        const refreshToken = `${s.id}.${randomBytes(32).toString('base64url')}`;
        const expiresAt = new Date(Math.min(now.getTime() + IDLE_TTL_MS, s.absoluteExpiresAt.getTime()));
        const swapped = await this.db.session.updateMany({
          where: { id: s.id, tokenHash: h, revokedAt: null },
          data: { tokenHash: this.hash(refreshToken), previousTokenHash: h, rotatedAt: now, lastUsedAt: now, expiresAt },
        });
        if (swapped.count === 1) return { kind: 'rotated', session: { ...s, expiresAt, rotatedAt: now }, refreshToken };
        continue; // another request rotated first; re-read and treat as a race
      }

      if (SessionStore.same(s.previousTokenHash, h) && now.getTime() - s.rotatedAt.getTime() <= RACE_GRACE_MS) {
        return { kind: 'race', session: s };
      }

      // An older or foreign token for a live session: assume it was stolen.
      await this.revoke(s.id, 'reuse');
      return { kind: 'rejected', reason: 'reuse' };
    }
    return { kind: 'rejected', reason: 'revoked' };
  }

  /** Revokes only if the presented refresh token is the session's current or previous one. */
  async revokeByToken(token: string | undefined, reason: string) {
    const parsed = SessionStore.parse(token);
    if (!parsed || !token) return false;
    const s = await this.db.session.findUnique({ where: { id: parsed.sessionId } });
    const h = this.hash(token);
    if (!s || !(SessionStore.same(s.tokenHash, h) || SessionStore.same(s.previousTokenHash, h))) return false;
    await this.revoke(s.id, reason);
    return true;
  }

  async revoke(sessionId: string, reason: string) {
    await this.db.session.updateMany({ where: { id: sessionId, revokedAt: null }, data: { revokedAt: this.now(), revokedReason: reason } });
  }

  /** Used by the auth guard on every request: a revoked or expired session ends its access tokens too. */
  async isActive(sessionId: string, userId: string) {
    const s = await this.db.session.findUnique({ where: { id: sessionId }, select: { userId: true, revokedAt: true, absoluteExpiresAt: true } });
    return Boolean(s && s.userId === userId && !s.revokedAt && this.now() < s.absoluteExpiresAt);
  }
}
