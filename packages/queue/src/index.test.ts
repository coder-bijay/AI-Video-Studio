import { describe, expect, it } from 'vitest';
import {
  deadLetterQueueName,
  isTemporary,
  jobIdFor,
  markTemporary,
  redisConnection,
} from './index.js';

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
    expect(jobIdFor('classify', { entityId: 'e1' })).toBe('classify__e1');
    expect(jobIdFor('content.understand', { entityId: 'e1', generationJobId: 'g1' })).toBe(
      'content.understand__g1',
    );
    // BullMQ refuses custom ids that contain ":".
    expect(jobIdFor('a:b', { entityId: 'x:y' })).not.toContain(':');
  });
});

describe('temporary failures', () => {
  it('marks once and recognises the mark', () => {
    const m = markTemporary('The AI service is busy');
    expect(m).toBe('The AI service is busy (temporary)');
    expect(markTemporary(m)).toBe(m);
    expect(isTemporary(m)).toBe(true);
    expect(isTemporary('The AI service is busy')).toBe(false);
    expect(isTemporary(null)).toBe(false);
  });
});
