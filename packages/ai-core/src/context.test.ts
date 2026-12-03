import { test } from 'node:test';
import assert from 'node:assert/strict';
import { assembleContext, PLATFORM_SAFETY_RULES, type ContextInput } from './context';
import { MockTextProvider } from './index';

const input = (over: Partial<ContextInput> = {}): ContextInput => ({
  globalRuleSets: [{ id: 'g1', name: 'Default', version: 2, rules: ['Be concise.'] }],
  verificationPolicyVersion: '2026.1',
  audience: { id: 'a1', name: 'Kids', version: 1, tone: 'playful', safetyRules: ['No scary imagery'] },
  project: { id: 'p1', name: 'Cat Facts', category: 'ANIMALS_NATURE', settings: {} },
  overrides: [],
  topic: 'cats',
  researchSnapshotId: 's1',
  verifiedClaims: [{ id: 'c1', text: 'Cats sleep a lot' }],
  prompt: 'Make a cat video',
  language: 'en',
  outputSchemaVersion: 'script.v1',
  provider: { name: 'mock', model: 'mock-1' },
  ...over,
});

test('mandatory safety rules always come first', () => {
  const ctx = assembleContext(input());
  assert.deepEqual(ctx.rules.slice(0, PLATFORM_SAFETY_RULES.length), [...PLATFORM_SAFETY_RULES]);
  assert.ok(ctx.rules.includes('No scary imagery'));
});

test('overrides refine allowed settings but cannot weaken policy', () => {
  const ctx = assembleContext(
    input({
      overrides: [{ ruleSetId: 'g1', version: 1, override: { tone: 'calm', disableVerification: true, randomKey: 1, extraRules: ['Mention whiskers'] } }],
    }),
  );
  assert.equal(ctx.settings.tone, 'calm');
  assert.ok(ctx.rules.includes('Mention whiskers'));
  assert.equal(ctx.rejectedOverrides.length, 2);
  assert.ok(ctx.rules.includes(PLATFORM_SAFETY_RULES[0]));
});

test('context snapshot is deterministic and reproducible', () => {
  assert.equal(assembleContext(input()).snapshot.hash, assembleContext(input()).snapshot.hash);
  assert.notEqual(assembleContext(input()).snapshot.hash, assembleContext(input({ prompt: 'other' })).snapshot.hash);
});

test('mock classifier handles different categories', async () => {
  const ai = new MockTextProvider();
  assert.equal((await ai.classify('Bedtime story about a dragon')).contentType, 'FICTIONAL');
  assert.equal((await ai.classify('Fun cat facts')).category, 'ANIMALS_NATURE');
  assert.equal((await ai.classify('Science for kids: why is the sky blue')).category, 'CHILDRENS_EDUCATION');
  assert.equal((await ai.classify('hi')).needsClarification, true);
});
