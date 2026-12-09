import { describe, expect, it } from 'vitest';
import {
  createContentItemSchema,
  PROMPT_MAX,
  readableIssues,
  sendMessageSchema,
  videoBriefSchema,
} from './index.js';

const script = (n: number) => 'Scene. '.repeat(Math.ceil(n / 7)).slice(0, n);

describe('long pasted scripts', () => {
  it('accepts a whole script up to PROMPT_MAX in a message, an idea and a brief', () => {
    expect(PROMPT_MAX).toBe(20_000);
    expect(sendMessageSchema.safeParse({ content: script(15_000) }).success).toBe(true);
    expect(createContentItemSchema.safeParse({ title: 'T', prompt: script(15_000) }).success).toBe(
      true,
    );
    expect(videoBriefSchema.safeParse({ script: script(15_000) }).success).toBe(true);
  });

  it('refuses longer text with a plain reason', () => {
    const r = sendMessageSchema.safeParse({ content: script(PROMPT_MAX + 1) });
    expect(r.success).toBe(false);
    expect(r.error?.issues[0]?.message).toBe('Too long (at most 20,000 characters)');
  });
});

describe('readableIssues', () => {
  it('names the field in plain words', () => {
    expect(
      readableIssues([{ path: 'brief.script', message: 'Too long (at most 20,000 characters)' }]),
    ).toBe('Script: Too long (at most 20,000 characters)');
    expect(readableIssues([{ path: 'brief.steps.2', message: 'Too short' }])).toBe(
      'Steps: Too short',
    );
    expect(readableIssues([{ path: 'visualStyle', message: 'Required' }])).toBe(
      'Visual style: Required',
    );
    expect(readableIssues([{ path: '', message: 'Choose a mode' }])).toBe('Choose a mode');
  });

  it('keeps the message short when many fields are wrong', () => {
    const many = ['a', 'b', 'c', 'd', 'e'].map((p) => ({ path: p, message: 'Required' }));
    expect(readableIssues(many)).toBe('A: Required. B: Required. C: Required (and 2 more)');
    expect(readableIssues([])).toBe('Some details are not right');
  });
});
