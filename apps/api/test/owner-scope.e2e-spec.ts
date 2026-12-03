import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { JobsService } from '../src/jobs/jobs.service.js';
import { createTestApp, createUser, loginAgent, resetDb, type TestApp } from './helpers.js';

/** P01-QA-03: a user cannot read or change another owner's records by guessing IDs. */
describe('Owner scoping (e2e)', () => {
  let t: TestApp;
  let aliceJobId: string;

  beforeAll(async () => {
    t = await createTestApp();
  });
  afterAll(async () => {
    await t.close();
  });
  beforeEach(async () => {
    await resetDb(t.prisma);
    const alice = await createUser(t.prisma, 'alice@example.com', 'Alice');
    await createUser(t.prisma, 'bob@example.com', 'Bob');
    const job = await t.app.get(JobsService).create(alice.id, {
      type: 'classify',
      entityType: 'ContentItem',
      entityId: 'ci-1',
      correlationId: 'test',
    });
    aliceJobId = job.id;
  });

  it("returns 404 (not 403) for another owner's job", async () => {
    const { agent, csrf } = await loginAgent(t.app, 'bob@example.com');
    const res = await agent.get(`/api/v1/jobs/${aliceJobId}`).expect(404);
    expect(res.body.code).toBe('NOT_FOUND');
    await agent.post(`/api/v1/jobs/${aliceJobId}/cancel`).set('x-csrf-token', csrf).expect(404);
    const list = await agent.get('/api/v1/jobs').expect(200);
    expect(list.body).toMatchObject({ items: [], total: 0 });
    const untouched = await t.prisma.generationJob.findUniqueOrThrow({ where: { id: aliceJobId } });
    expect(untouched.status).toBe('QUEUED');
  });

  it('lets the owner read, list and cancel their job exactly once', async () => {
    const { agent, csrf } = await loginAgent(t.app, 'alice@example.com');
    await agent.get(`/api/v1/jobs/${aliceJobId}`).expect(200);
    const list = await agent.get('/api/v1/jobs?page=1&pageSize=10').expect(200);
    expect(list.body.total).toBe(1);
    const res = await agent
      .post(`/api/v1/jobs/${aliceJobId}/cancel`)
      .set('x-csrf-token', csrf)
      .expect(200);
    expect(res.body.status).toBe('CANCELLED');
    const again = await agent
      .post(`/api/v1/jobs/${aliceJobId}/cancel`)
      .set('x-csrf-token', csrf)
      .expect(409);
    expect(again.body.code).toBe('JOB_NOT_CANCELLABLE');
  });

  it('returns 404 for random ids and 400 for malformed ids', async () => {
    const { agent } = await loginAgent(t.app, 'alice@example.com');
    await agent.get(`/api/v1/jobs/${randomUUID()}`).expect(404);
    const bad = await agent.get('/api/v1/jobs/not-a-uuid').expect(400);
    expect(bad.body.code).toBe('VALIDATION_FAILED');
  });
});
