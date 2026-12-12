/**
 * Create (or reset the password of) the workspace user. There is no public sign-up.
 *   pnpm --filter @uvs/api user:create -- --email you@example.com --name "Your Name"
 * Password is read from UVS_PASSWORD or prompted on the terminal (never passed as an argument).
 * `--if-missing` only creates the user and never resets an existing password (used at start-up).
 */
import { createInterface } from 'node:readline/promises';
import { parseArgs } from 'node:util';
import { cliArgs } from './args.js';
import { createPrismaClient } from '@uvs/database';
import { z } from '@uvs/validation';
import { MIN_PASSWORD_LENGTH, PasswordService } from '../auth/password.service.js';

async function main() {
  const { values } = parseArgs({
    args: cliArgs(),
    options: {
      email: { type: 'string' },
      name: { type: 'string' },
      'if-missing': { type: 'boolean', default: false },
    },
    allowPositionals: true,
  });
  const email = z.email().parse(values.email).toLowerCase();
  const displayName = (values.name ?? email.split('@')[0] ?? 'Owner').trim();
  let password = process.env.UVS_PASSWORD;
  if (!password) {
    const rl = createInterface({ input: process.stdin, output: process.stdout });
    password = await rl.question(`Password (min ${MIN_PASSWORD_LENGTH} chars): `);
    rl.close();
  }
  if (password.length < MIN_PASSWORD_LENGTH)
    throw new Error(`Password must be at least ${MIN_PASSWORD_LENGTH} characters`);
  const databaseUrl = process.env.DATABASE_URL;
  if (!databaseUrl) throw new Error('DATABASE_URL is not set');

  const prisma = createPrismaClient(databaseUrl);
  if (values['if-missing']) {
    const existing = await prisma.user.findUnique({ where: { email }, select: { id: true } });
    if (existing) {
      await prisma.$disconnect();
      process.stdout.write(`User exists, left unchanged: ${email}\n`);
      return;
    }
  }
  const passwordHash = await new PasswordService().hash(password);
  const user = await prisma.user.upsert({
    where: { email },
    create: { email, displayName, passwordHash },
    update: { passwordHash },
  });
  // A password reset ends every existing session.
  await prisma.session.updateMany({
    where: { userId: user.id, revokedAt: null },
    data: { revokedAt: new Date(), revokeReason: 'password_reset' },
  });
  await prisma.$disconnect();
  process.stdout.write(`User ready: ${user.email} (${user.id})\n`);
}

main().catch((err: unknown) => {
  process.stderr.write(`${err instanceof Error ? err.message : String(err)}\n`);
  process.exit(1);
});
