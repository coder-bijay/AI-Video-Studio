/**
 * Phase 14 — the factual path on a running stack, through the real API, queues and workers:
 *
 *   factual prompt → research report (no search provider, so no invented sources) → gate blocked
 *   → contradicting evidence → CONTRADICTED, gate still blocked → human review with rationale
 *   → supporting evidence → automated verification → VERIFIED → finalize (immutable snapshot)
 *   → script with claim references → render → validated revision.
 *
 * Plus the evidence policy on live data: children's content needs two independent publishers,
 * and a time-sensitive claim needs a recent source (an old one leaves it OUTDATED).
 *
 * Runs with the mock text provider (it never judges evidence itself) and SEARCH_PROVIDER unset,
 * like the main E2E. Evidence is added the way a person does it in the Research tab.
 */
import assert from 'node:assert/strict';
import test, { after, before } from 'node:test';
import { call, job, login, ok } from './client';

interface Claim {
  id: string;
  text: string;
  type: string;
  status: string;
  removed: boolean;
  reviews: { reviewerType: string; decision: string; rationale: string }[];
}
interface Report {
  id: string;
  status: string;
  snapshotId: string | null;
  claims: Claim[];
}

let projectId = '';
before(async () => {
  await login();
  const p = ok(await call('POST', '/projects', { name: `E2E factual ${new Date().toISOString()}`, languages: ['en'] }), 201, 'create project');
  projectId = String(p.id);
});
after(async () => {
  if (projectId) await call('DELETE', `/projects/${projectId}`);
});

/** Creates and classifies an item, marks it safety-checked, runs research; returns ids + report. */
async function researched(prompt: string, expect: { contentType: string; category?: string }) {
  const r = ok(await call('POST', `/projects/${projectId}/content-items`, { prompt, targetDurationSec: 20 }), 202, `create "${prompt}"`);
  const itemId = String((r.item as { id: string }).id);
  await job(r.jobId, `classify "${prompt}"`);
  const item = ok(await call('GET', `/content-items/${itemId}`), 200, 'get item');
  assert.equal(item.contentType, expect.contentType);
  if (expect.category) assert.equal(item.category, expect.category);
  ok(await call('PATCH', `/content-items/${itemId}`, { safetyChecked: true }), 200, 'mark safety checked');
  const started = ok(await call('POST', `/content-items/${itemId}/research`), 202, 'start research');
  await job(started.jobId, 'research', 120_000);
  return { itemId, reportId: String(started.reportId), report: await getReport(String(started.reportId)) };
}

const getReport = async (id: string) => ok(await call('GET', `/research-reports/${id}`), 200, 'get report') as unknown as Report;
const gate = async (itemId: string) => ok(await call('GET', `/content-items/${itemId}/gate`), 200, 'gate') as { allowed: boolean; [k: string]: unknown };

let sourceN = 0;
async function evidence(reportId: string, claimId: string, e: { relation: string; publisher: string; type?: string; publishedAt?: string }) {
  sourceN++;
  return ok(
    await call('POST', `/research-reports/${reportId}/evidence`, {
      claimId,
      url: `https://${e.publisher.toLowerCase().replace(/[^a-z]/g, '')}.example.org/e2e/${Date.now()}-${sourceN}`,
      title: `E2E source ${sourceN}`,
      publisher: e.publisher,
      type: e.type ?? 'INSTITUTION',
      relation: e.relation,
      summary: 'Added by the end-to-end test in place of a person.',
      ...(e.publishedAt ? { publishedAt: e.publishedAt } : {}),
    }),
    201,
    'add evidence',
  );
}

async function verify(reportId: string) {
  const v = ok(await call('POST', `/research-reports/${reportId}/verify`), 202, 'verify');
  await job(v.jobId, 'verify');
  return getReport(reportId);
}

const statusOf = (r: Report, id: string) => r.claims.find((c) => c.id === id)!.status;

test('factual: research → gate → contradiction → human review → verified → finalize → script → render', async (t) => {
  const { itemId, reportId, report } = await researched('Explain how volcanoes erupt', { contentType: 'FACTUAL' });
  const factual = report.claims.filter((c) => c.type === 'FACTUAL' && !c.removed);
  assert.ok(factual.length >= 2, 'the item has factual claims to check');
  const [first, ...rest] = factual as [Claim, ...Claim[]];

  await t.test('no search provider: no sources are invented and every factual claim is unverified', async () => {
    const sources = ok(await call('GET', `/research-reports/${reportId}/sources`), 200, 'sources');
    assert.deepEqual(sources.items, []);
    for (const c of factual) assert.equal(c.status, 'UNVERIFIED');
    assert.equal((await gate(itemId)).allowed, false);
    ok(await call('POST', `/content-items/${itemId}/scripts/generate`, { language: 'en' }), 409, 'script before verification');
  });

  await t.test('a contradicted claim blocks the gate', async () => {
    await evidence(reportId, first.id, { relation: 'CONTRADICTS', publisher: 'Geological Survey' });
    for (const c of rest) await evidence(reportId, c.id, { relation: 'SUPPORTS', publisher: 'Volcano Institute' });
    const r = await verify(reportId);
    assert.equal(statusOf(r, first.id), 'CONTRADICTED');
    for (const c of rest) assert.equal(statusOf(r, c.id), 'VERIFIED', 'one credible source verifies a low-risk claim');
    assert.equal((await gate(itemId)).allowed, false);
  });

  await t.test('conflicting evidence goes to a person; their decision is recorded and kept', async () => {
    await evidence(reportId, first.id, { relation: 'SUPPORTS', publisher: 'University Volcanology Dept' });
    let r = await verify(reportId);
    assert.equal(statusOf(r, first.id), 'NEEDS_HUMAN_REVIEW');
    ok(await call('POST', `/claims/${first.id}/review`, { decision: 'APPROVE' }), 400, 'a review without a rationale');
    ok(
      await call('POST', `/claims/${first.id}/review`, { decision: 'APPROVE', rationale: 'The contradicting page discusses a different eruption type.' }),
      201,
      'approve',
    );
    r = await verify(reportId);
    const claim = r.claims.find((c) => c.id === first.id)!;
    assert.equal(claim.status, 'VERIFIED', 'automated re-verification does not override the human decision');
    assert.equal(claim.reviews[0]!.reviewerType, 'HUMAN');
    const trail = JSON.stringify(ok(await call('GET', `/research-reports/${reportId}/audit`), 200, 'audit'));
    assert.match(trail, /review_approve/);
    assert.match(trail, /evidence_added/);
  });

  await t.test('finalize freezes the verified claims; later edits are refused', async () => {
    ok(await call('POST', `/content-items/${itemId}/scripts/generate`, { language: 'en' }), 409, 'script before finalize');
    const f = ok(await call('POST', `/research-reports/${reportId}/finalize`), 201, 'finalize');
    assert.equal((f.gate as { allowed: boolean }).allowed, true);
    assert.ok((f.report as { snapshotId: string }).snapshotId);
    ok(await call('PATCH', `/claims/${first.id}`, { text: 'Volcanoes erupt because of something else entirely' }), 409, 'edit after finalize');
    ok(
      await call('POST', `/research-reports/${reportId}/evidence`, {
        claimId: first.id,
        url: 'https://late.example.org/e2e',
        title: 'Too late',
        publisher: 'Late Publisher',
        type: 'INSTITUTION',
        relation: 'CONTRADICTS',
        summary: 'Evidence after finalize.',
      }),
      409,
      'evidence after finalize',
    );
  });

  const s = ok(await call('POST', `/content-items/${itemId}/scripts/generate`, { language: 'en' }), 202, 'generate script');
  await job(s.jobId, 'script');
  const withScript = ok(await call('GET', `/content-items/${itemId}`), 200, 'item with script');
  const version = (
    withScript.scripts as { versions: { id: string; researchReportId: string | null; content: { scenes: { claimIds: string[]; narration: string }[] } }[] }[]
  )[0]!.versions[0]!;

  await t.test('the script references the finalized report and only verified claims', () => {
    assert.equal(version.researchReportId, reportId);
    const referenced = version.content.scenes.flatMap((sc) => sc.claimIds);
    assert.ok(referenced.length >= factual.length);
    for (const id of referenced)
      assert.ok(
        factual.some((c) => c.id === id),
        `scene cites a claim of this report: ${id}`,
      );
  });

  const render = ok(await call('POST', `/script-versions/${version.id}/generate-video`, { template: 'clean', captions: true }), 202, 'render');
  await job(render.jobId, 'render factual', 240_000);
  const video = ok(await call('GET', `/videos/${String(render.videoId)}`), 200, 'get video');
  assert.equal(video.renderStatus, 'READY');
  assert.match(String(video.checksum), /^[0-9a-f]{64}$/);
});

test("children's education: one publisher is not enough", async () => {
  const { reportId, report } = await researched('Teach children about the water cycle', { contentType: 'FACTUAL', category: 'CHILDRENS_EDUCATION' });
  const claim = report.claims.find((c) => c.type === 'FACTUAL')!;
  await evidence(reportId, claim.id, { relation: 'SUPPORTS', publisher: 'Science Museum' });
  await evidence(reportId, claim.id, { relation: 'SUPPORTS', publisher: 'Science Museum' });
  assert.equal(statusOf(await verify(reportId), claim.id), 'PARTIALLY_VERIFIED', 'two sources, one publisher');
  await evidence(reportId, claim.id, { relation: 'SUPPORTS', publisher: 'Weather Service' });
  assert.equal(statusOf(await verify(reportId), claim.id), 'VERIFIED', 'a second independent publisher');
});

test('time-sensitive claims need a recent source', async () => {
  const { reportId, report } = await researched('Review the latest adventure motorcycles', { contentType: 'FACTUAL' });
  const claim = report.claims.find((c) => c.type === 'FACTUAL')!;
  await evidence(reportId, claim.id, { relation: 'SUPPORTS', publisher: 'Motorcycle Maker', type: 'OFFICIAL_DOCUMENTATION', publishedAt: '2019-03-01' });
  assert.equal(statusOf(await verify(reportId), claim.id), 'OUTDATED');
  await evidence(reportId, claim.id, {
    relation: 'SUPPORTS',
    publisher: 'Motorcycle Maker',
    type: 'OFFICIAL_DOCUMENTATION',
    publishedAt: new Date(Date.now() - 30 * 86_400_000).toISOString().slice(0, 10),
  });
  assert.equal(statusOf(await verify(reportId), claim.id), 'VERIFIED');
});
