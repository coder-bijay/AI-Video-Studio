import { describe, expect, it, vi } from 'vitest';
import { DEAD_LETTER_MESSAGE, markDeadLetterFailed } from './dead-letter.js';

const fakeDb = () => {
  const gen = vi.fn().mockResolvedValue({ count: 1 });
  const pub = vi.fn().mockResolvedValue({ count: 1 });
  const db = {
    generationJob: { updateMany: gen },
    publishJob: { updateMany: pub },
  } as unknown as Parameters<typeof markDeadLetterFailed>[0];
  return { db, gen, pub };
};
const id = '3f2b7c1e-1a2b-4c3d-8e9f-0a1b2c3d4e5f';
const owner = '9a8b7c6d-1a2b-4c3d-8e9f-0a1b2c3d4e5f';

describe('markDeadLetterFailed', () => {
  it('fails only waiting or running records of the same owner', async () => {
    const { db, gen, pub } = fakeDb();
    expect(await markDeadLetterFailed(db, { ownerId: owner, generationJobId: id })).toEqual({
      generationJobs: 1,
      publishJobs: 0,
    });
    expect(gen).toHaveBeenCalledWith({
      where: { id, ownerId: owner, status: { in: ['QUEUED', 'RUNNING'] } },
      data: expect.objectContaining({ status: 'FAILED', error: DEAD_LETTER_MESSAGE }) as object,
    });
    expect(pub).not.toHaveBeenCalled();
  });

  it('handles publish jobs and ignores malformed payloads', async () => {
    const { db, gen, pub } = fakeDb();
    await markDeadLetterFailed(db, { ownerId: owner, data: { publishJobId: id } });
    expect(pub).toHaveBeenCalledTimes(1);
    for (const bad of [
      null,
      'x',
      { ownerId: 'nope', generationJobId: id },
      { generationJobId: id },
    ])
      expect(await markDeadLetterFailed(db, bad)).toEqual({ generationJobs: 0, publishJobs: 0 });
    await markDeadLetterFailed(db, { ownerId: owner, generationJobId: "x' OR 1=1" });
    expect(gen).not.toHaveBeenCalled();
  });
});
