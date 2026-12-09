import { test } from 'node:test';
import assert from 'node:assert/strict';
import { decideClaimStatus, evaluateScriptGate, isPublishable, thresholdFor, type GateClaim } from './index';

const claim = (over: Partial<GateClaim> = {}): GateClaim => ({
  id: 'c1',
  text: 'Cats sleep 12-16 hours a day',
  type: 'FACTUAL',
  status: 'VERIFIED',
  mandatory: true,
  removed: false,
  riskLevel: 'LOW',
  hasHumanDecision: false,
  ...over,
});

const gate = (claims: GateClaim[], over = {}) =>
  evaluateScriptGate({
    contentType: 'FACTUAL',
    reportFinalized: true,
    snapshotId: 'snap1',
    claims,
    safetyChecksPassed: true,
    ...over,
  });

test('factual gate passes when all mandatory claims are verified', () => {
  assert.equal(gate([claim()]).allowed, true);
});

test('factual gate blocks unverified mandatory claims', () => {
  const r = gate([claim({ status: 'UNVERIFIED' })]);
  assert.equal(r.allowed, false);
  assert.equal(r.blockers[0]?.claimId, 'c1');
});

test('blocking reasons are plain words, never raw status codes', () => {
  const r = gate([claim({ status: 'UNVERIFIED' })], { safetyChecksPassed: false, reportFinalized: false, snapshotId: null });
  assert.deepEqual(
    r.blockers.map((b) => b.kind),
    ['safety', 'lock', 'claim'],
  );
  assert.match(r.blockers[2]!.reason, /has no source yet/);
  for (const b of r.blockers) assert.doesNotMatch(b.reason, /UNVERIFIED|NOT_APPLICABLE|Mandatory/);
  assert.match(gate([claim({ status: 'CONTRADICTED' })]).blockers[0]!.reason, /contradicted by a source/);
});

test('removed claims no longer block', () => {
  assert.equal(gate([claim({ status: 'CONTRADICTED', removed: true }), claim({ status: 'VERIFIED' })]).allowed, true);
});

test('a factual video with every fact removed stays blocked (nothing checked to say)', () => {
  const r = gate([claim({ status: 'UNVERIFIED', removed: true }), claim({ status: 'CONTRADICTED', removed: true })]);
  assert.equal(r.allowed, false);
  assert.match(r.blockers[0]!.reason, /No checked fact is left/);
  assert.equal(gate([]).allowed, false, 'no facts at all');
  assert.equal(gate([], { contentType: 'FICTIONAL' }).allowed, true, 'fiction needs no facts');
});

test('needs-human-review blocks until a decision is recorded', () => {
  assert.equal(gate([claim({ status: 'NEEDS_HUMAN_REVIEW' })]).allowed, false);
});

test('factual gate requires a finalized report snapshot', () => {
  assert.equal(gate([claim()], { reportFinalized: false, snapshotId: null }).allowed, false);
});

test('fictional content bypasses sourcing but not safety checks', () => {
  assert.equal(gate([], { contentType: 'FICTIONAL', reportFinalized: false, snapshotId: null }).allowed, true);
  assert.equal(gate([], { contentType: 'FICTIONAL', safetyChecksPassed: false }).allowed, false);
});

test('evidence decisions', () => {
  const t = thresholdFor('MEDIUM', 'ANIMALS_NATURE', false);
  const sup = (publisher: string) => ({
    relation: 'SUPPORTS' as const,
    sourceType: 'INSTITUTION' as const,
    publisher,
    publishedAt: new Date(),
    accessible: true,
  });
  assert.equal(decideClaimStatus('FACTUAL', [], t), 'UNVERIFIED');
  assert.equal(decideClaimStatus('FACTUAL', [sup('A')], t), 'PARTIALLY_VERIFIED');
  assert.equal(decideClaimStatus('FACTUAL', [sup('A'), sup('B')], t), 'VERIFIED');
  assert.equal(decideClaimStatus('FACTUAL', [sup('A'), { ...sup('B'), relation: 'CONTRADICTS' }], t), 'NEEDS_HUMAN_REVIEW');
  assert.equal(decideClaimStatus('CREATIVE', [], t), 'NOT_APPLICABLE');
  const old = { ...sup('A'), publishedAt: new Date('2015-01-01') };
  assert.equal(decideClaimStatus('FACTUAL', [old, { ...old, publisher: 'B' }], thresholdFor('LOW', 'PRODUCTS', true)), 'OUTDATED');
});

test('approval does not transfer between revisions', () => {
  const approval = { revision: 1, checksum: 'abc', decision: 'APPROVED' as const };
  assert.equal(isPublishable({ revision: 1, checksum: 'abc' }, approval).ok, true);
  assert.equal(isPublishable({ revision: 2, checksum: 'def' }, approval).ok, false);
  // An extra frame is publishable only when the approval recorded that exact file.
  const withFormats = { ...approval, formatChecksums: { 'square-1080': 'sq1' } };
  assert.equal(isPublishable({ revision: 1, checksum: 'abc' }, withFormats, { preset: 'square-1080', checksum: 'sq1' }).ok, true);
  assert.equal(isPublishable({ revision: 1, checksum: 'abc' }, withFormats, { preset: 'square-1080', checksum: 'sq2' }).ok, false);
  assert.equal(isPublishable({ revision: 1, checksum: 'abc' }, approval, { preset: 'landscape-1080', checksum: 'x' }).ok, false);
});

test('fact check off: no report or checked facts needed, only the safety review', () => {
  const off = { factCheck: false, reportFinalized: false, snapshotId: null };
  assert.equal(gate([], off).allowed, true);
  assert.equal(gate([claim({ status: 'UNVERIFIED' })], off).allowed, true);
  const unsafe = gate([], { ...off, safetyChecksPassed: false });
  assert.deepEqual(
    unsafe.blockers.map((b) => b.kind),
    ['safety'],
  );
  assert.equal(gate([], { reportFinalized: false, snapshotId: null }).allowed, false, 'fact check on (or unset): still gated');
});
