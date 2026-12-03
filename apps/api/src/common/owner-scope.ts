import { notFound } from './errors.js';

/**
 * Owner-scoping helpers (PRD §15). Every resource lookup filters by ownerId.
 * A record owned by someone else is reported as "not found" (404), never 403,
 * so IDs cannot be probed for existence.
 */
export const ownedBy = (ownerId: string) => ({ ownerId });

export const ownedById = (id: string, ownerId: string) => ({ id, ownerId });

export function assertFound<T>(record: T | null | undefined, entity: string): T {
  if (record == null) throw notFound(entity);
  return record;
}
