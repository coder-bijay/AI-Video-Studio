/**
 * Phase 14 — data retention sweep. Runs on the maintenance queue every few hours.
 *
 * Removes:  unconfirmed uploads (24 h) · media of unapproved, superseded, never-published render
 *           revisions (90 d; the row stays, marked mediaPurgedAt) · expired OAuth states ·
 *           long-dead sessions · provider usage events past their window · leftover render temp dirs.
 * Keeps:    approved or published revisions, the latest revision of every script version,
 *           confirmed assets, audit events.
 *
 * Database first, then object storage: a failed object delete leaves an orphan object
 * (logged with its key) rather than a row that points at nothing. Dry run (the default
 * until RETENTION_ENABLED=true) only counts.
 */
import { readdir, rm, stat } from 'node:fs/promises';
import { join } from 'node:path';
import type { PrismaClient } from '@avs/database';

export interface RetentionPolicy {
  enabled: boolean;
  unconfirmedUploadHours: number;
  unapprovedRenderDays: number;
  tempDirHours: number;
  tempDir: string;
  usageEventDays: number;
}

export interface RetentionReport {
  dryRun: boolean;
  unconfirmedUploads: number;
  purgedRenders: number;
  oauthStates: number;
  sessions: number;
  usageEvents: number;
  tempDirs: number;
  errors: string[];
}

/** Narrow data access so the policy can be tested without a database. */
export interface RetentionStore {
  staleUploads(before: Date, limit: number): Promise<{ id: string; storageKey: string }[]>;
  /** Deletes the row only if it is still unconfirmed and unused. */
  deleteUpload(id: string): Promise<boolean>;
  purgeableRenders(before: Date, limit: number): Promise<{ id: string; storageKey: string }[]>;
  /** Clears storageKey and sets mediaPurgedAt only if the revision is still unapproved and unpublished. */
  markRenderPurged(id: string, at: Date): Promise<boolean>;
  oauthStates(before: Date, dryRun: boolean): Promise<number>;
  sessions(before: Date, dryRun: boolean): Promise<number>;
  usageEvents(before: Date, dryRun: boolean): Promise<number>;
}

export interface RetentionDeps {
  store: RetentionStore;
  deleteObject(key: string): Promise<void>;
  now(): Date;
  fs?: Pick<typeof import('node:fs/promises'), 'readdir' | 'stat' | 'rm'>;
}

export const BATCH = 200;
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const SESSION_GRACE_MS = 30 * DAY;
const OAUTH_GRACE_MS = DAY;

export async function runRetention(policy: RetentionPolicy, deps: RetentionDeps): Promise<RetentionReport> {
  const now = deps.now().getTime();
  const dryRun = !policy.enabled;
  const report: RetentionReport = { dryRun, unconfirmedUploads: 0, purgedRenders: 0, oauthStates: 0, sessions: 0, usageEvents: 0, tempDirs: 0, errors: [] };
  const fail = (what: string, e: unknown) => report.errors.push(`${what}: ${e instanceof Error ? e.message : String(e)}`.slice(0, 300));

  const step = async (what: string, fn: () => Promise<void>) => {
    try {
      await fn();
    } catch (e) {
      fail(what, e);
    }
  };

  await step('uploads', async () => {
    for (const a of await deps.store.staleUploads(new Date(now - policy.unconfirmedUploadHours * HOUR), BATCH)) {
      if (dryRun) {
        report.unconfirmedUploads++;
        continue;
      }
      if (!(await deps.store.deleteUpload(a.id))) continue;
      report.unconfirmedUploads++;
      await deps.deleteObject(a.storageKey).catch((e) => fail(`orphaned object ${a.storageKey}`, e));
    }
  });

  await step('renders', async () => {
    for (const v of await deps.store.purgeableRenders(new Date(now - policy.unapprovedRenderDays * DAY), BATCH)) {
      if (dryRun) {
        report.purgedRenders++;
        continue;
      }
      if (!(await deps.store.markRenderPurged(v.id, new Date(now)))) continue;
      report.purgedRenders++;
      await deps.deleteObject(v.storageKey).catch((e) => fail(`orphaned object ${v.storageKey}`, e));
    }
  });

  await step('oauth states', async () => {
    report.oauthStates = await deps.store.oauthStates(new Date(now - OAUTH_GRACE_MS), dryRun);
  });
  await step('sessions', async () => {
    report.sessions = await deps.store.sessions(new Date(now - SESSION_GRACE_MS), dryRun);
  });
  await step('usage events', async () => {
    report.usageEvents = await deps.store.usageEvents(new Date(now - policy.usageEventDays * DAY), dryRun);
  });

  await step('temp dirs', async () => {
    const fs = deps.fs ?? { readdir, stat, rm };
    const entries = await fs.readdir(policy.tempDir).catch((e: NodeJS.ErrnoException) => (e.code === 'ENOENT' ? [] : Promise.reject(e)));
    for (const name of entries) {
      if (!/^render-[A-Za-z0-9]+$/.test(name)) continue; // only what the renderer creates
      const path = join(policy.tempDir, name);
      const info = await fs.stat(path);
      if (!info.isDirectory() || now - info.mtimeMs < policy.tempDirHours * HOUR) continue;
      if (!dryRun) await fs.rm(path, { recursive: true, force: true });
      report.tempDirs++;
    }
  });

  return report;
}

export function prismaRetentionStore(db: PrismaClient): RetentionStore {
  const notApprovedOrPublished = { approvals: { none: { decision: 'APPROVED' as const } }, publishJobs: { none: {} } };
  return {
    async staleUploads(before, limit) {
      return db.asset.findMany({
        where: { confirmed: false, createdAt: { lt: before }, scenes: { none: {} } },
        select: { id: true, storageKey: true },
        take: limit,
      });
    },
    async deleteUpload(id) {
      const r = await db.asset.deleteMany({ where: { id, confirmed: false, scenes: { none: {} } } });
      return r.count === 1;
    },
    async purgeableRenders(before, limit) {
      const candidates = await db.video.findMany({
        where: { storageKey: { not: null }, mediaPurgedAt: null, createdAt: { lt: before }, ...notApprovedOrPublished },
        select: { id: true, storageKey: true, scriptVersionId: true, revision: true },
        take: limit,
      });
      if (!candidates.length) return [];
      // Never the latest revision of a script version: someone may still come back to review it.
      const latest = await db.video.groupBy({
        by: ['scriptVersionId'],
        where: { scriptVersionId: { in: [...new Set(candidates.map((c) => c.scriptVersionId))] } },
        _max: { revision: true },
      });
      const max = new Map(latest.map((l) => [l.scriptVersionId, l._max.revision ?? 0]));
      return candidates.filter((c) => c.revision < (max.get(c.scriptVersionId) ?? 0)).map((c) => ({ id: c.id, storageKey: c.storageKey! }));
    },
    async markRenderPurged(id, at) {
      const r = await db.video.updateMany({
        where: { id, storageKey: { not: null }, mediaPurgedAt: null, ...notApprovedOrPublished },
        data: { storageKey: null, mediaPurgedAt: at },
      });
      return r.count === 1;
    },
    async oauthStates(before, dryRun) {
      const where = { expiresAt: { lt: before } };
      return dryRun ? db.oAuthState.count({ where }) : (await db.oAuthState.deleteMany({ where })).count;
    },
    async sessions(before, dryRun) {
      const where = { OR: [{ revokedAt: { lt: before } }, { expiresAt: { lt: before } }, { absoluteExpiresAt: { lt: before } }] };
      return dryRun ? db.session.count({ where }) : (await db.session.deleteMany({ where })).count;
    },
    async usageEvents(before, dryRun) {
      const where = { createdAt: { lt: before } };
      return dryRun ? db.usageEvent.count({ where }) : (await db.usageEvent.deleteMany({ where })).count;
    },
  };
}
