import { describe, expect, it } from 'vitest';
import { deadLetterQueueName, jobIdFor, redisConnection } from './index.js';

describe('queue helpers', () => {
  it('parses redis urls', () => {
    expect(redisConnection('redis://:p%40ss@cache:6380/2')).toMatchObject({
      host: 'cache',
      port: 6380,
      password: 'p@ss',
      db: 2,
      maxRetriesPerRequest: null,
    });
  });
  it('names dead-letter queues', () => {
    expect(deadLetterQueueName('video')).toBe('video-dlq');
  });
  it('derives stable job ids', () => {
    expect(jobIdFor('classify', { entityId: 'e1' })).toBe('classify:e1');
    expect(jobIdFor('classify', { entityId: 'e1', generationJobId: 'g1' })).toBe('classify:g1');
  });
});
