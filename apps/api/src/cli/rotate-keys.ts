/**
 * Finishes an encryption-key rotation: re-encrypts every stored social token with ENCRYPTION_KEY.
 *   1. Set ENCRYPTION_KEY=<new> and ENCRYPTION_KEY_PREVIOUS=<old> on the API and publishing worker; deploy.
 *   2. pnpm --filter @uvs/api keys:rotate      (safe to re-run; only stale values are touched)
 *   3. When it reports `remaining: 0`, remove ENCRYPTION_KEY_PREVIOUS and deploy again.
 * OAuth verifiers live 10 minutes and are not rotated; a sign-in started during the switch just restarts.
 */
import { createPrismaClient } from '@uvs/database';
import { resealTokens, TokenCipher } from '@uvs/publishing-core';

async function main() {
  const { DATABASE_URL, ENCRYPTION_KEY, ENCRYPTION_KEY_PREVIOUS } = process.env;
  if (!DATABASE_URL) throw new Error('DATABASE_URL is not set');
  if (!ENCRYPTION_KEY) throw new Error('ENCRYPTION_KEY is not set');
  const previous = (ENCRYPTION_KEY_PREVIOUS ?? '')
    .split(',')
    .map((k) => k.trim())
    .filter(Boolean);
  const cipher = new TokenCipher(ENCRYPTION_KEY, previous);
  const prisma = createPrismaClient(DATABASE_URL);
  let rotated = 0;
  const failed: string[] = [];
  try {
    const accounts = await prisma.socialAccount.findMany({
      where: { OR: [{ accessTokenEnc: { not: null } }, { refreshTokenEnc: { not: null } }] },
      select: {
        id: true,
        ownerId: true,
        platform: true,
        remoteId: true,
        accessTokenEnc: true,
        refreshTokenEnc: true,
      },
    });
    for (const a of accounts) {
      try {
        const update = resealTokens(cipher, a);
        if (!update) continue;
        // Conditional: a token refreshed meanwhile (already on the new key) is not overwritten.
        const res = await prisma.socialAccount.updateMany({
          where: { id: a.id, accessTokenEnc: a.accessTokenEnc, refreshTokenEnc: a.refreshTokenEnc },
          data: update,
        });
        rotated += res.count;
      } catch {
        // Never print token material; the id is enough to find the account.
        failed.push(a.id);
      }
    }
    const remaining =
      accounts.filter(
        (a) =>
          (a.accessTokenEnc && cipher.isStale(a.accessTokenEnc)) ||
          (a.refreshTokenEnc && cipher.isStale(a.refreshTokenEnc)),
      ).length - rotated;
    process.stdout.write(
      `${JSON.stringify({ accounts: accounts.length, rotated, remaining, failed })}\n`,
    );
    if (failed.length) process.exitCode = 1;
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((err: unknown) => {
  process.stderr.write(`${err instanceof Error ? err.message : String(err)}\n`);
  process.exit(1);
});
