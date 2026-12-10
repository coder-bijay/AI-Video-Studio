import { describe, expect, it } from 'vitest';
import { paginationQuerySchema, queuePayloadV1, z } from './index.js';

describe('paginationQuerySchema', () => {
  it('applies defaults and coerces strings', () => {
    expect(paginationQuerySchema.parse({})).toEqual({ page: 1, pageSize: 20 });
    expect(paginationQuerySchema.parse({ page: '3', pageSize: '50' })).toEqual({
      page: 3,
      pageSize: 50,
    });
  });
  it('caps page size', () => {
    expect(() => paginationQuerySchema.parse({ pageSize: 1000 })).toThrow();
  });
});

describe('queuePayloadV1', () => {
  const schema = queuePayloadV1(z.object({ prompt: z.string() }));
  const base = {
    schemaVersion: 1,
    correlationId: 'req-1',
    ownerId: '4b2f8a4e-3c1d-4f5e-9a7b-1c2d3e4f5a6b',
    entityId: 'ci_1',
    data: { prompt: 'cats' },
  };
  it('accepts a valid envelope', () => {
    expect(schema.parse(base).data.prompt).toBe('cats');
  });
  it('rejects unknown schema versions', () => {
    expect(() => schema.parse({ ...base, schemaVersion: 2 })).toThrow();
  });
});

describe('brief character originality', () => {
  it('refuses a mascot that belongs to someone else and keeps an original one', async () => {
    const { videoBriefSchema } = await import('./brief.js');
    const taken = videoBriefSchema.safeParse({
      character: { name: 'Peppa Pig', description: 'a pink pig' },
    });
    expect(taken.success).toBe(false);
    expect(taken.error?.issues[0]?.message).toBe(
      'Use your own character: Peppa Pig belongs to someone else',
    );
    const own = videoBriefSchema.safeParse({
      character: { name: 'Gogo the Goat', description: 'a small white goat with a red scarf' },
    });
    expect(own.success).toBe(true);
  });
});
