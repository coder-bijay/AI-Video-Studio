import type { Paginated } from '@uvs/shared-types';

export const pageArgs = (q: { page: number; pageSize: number }) => ({
  skip: (q.page - 1) * q.pageSize,
  take: q.pageSize,
});

export const paginated = <T>(
  items: T[],
  total: number,
  q: { page: number; pageSize: number },
): Paginated<T> => ({
  items,
  total,
  page: q.page,
  pageSize: q.pageSize,
});
