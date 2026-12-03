import type { PrismaClient } from '@avs/database';

/** Append-only audit trail for human decisions and sensitive changes. */
export function audit(db: PrismaClient, ownerId: string, entityType: string, entityId: string, action: string, detail: Record<string, unknown> = {}) {
  return db.auditEvent.create({ data: { ownerId, entityType, entityId, action, detail: detail as object } });
}
