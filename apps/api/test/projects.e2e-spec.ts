import { randomUUID } from 'node:crypto';
import type { Agent } from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createTestApp, createUser, loginAgent, resetDb, type TestApp } from './helpers.js';

describe('Projects & content items (e2e)', () => {
  let t: TestApp;
  let agent: Agent;
  let csrf: string;

  const post = (path: string, body: object) =>
    agent.post(`/api/v1${path}`).set('x-csrf-token', csrf).send(body);
  const patch = (path: string, body: object) =>
    agent.patch(`/api/v1${path}`).set('x-csrf-token', csrf).send(body);

  beforeAll(async () => {
    t = await createTestApp();
  });
  afterAll(async () => {
    await t.close();
  });
  beforeEach(async () => {
    await resetDb(t.prisma);
    await createUser(t.prisma, 'owner@example.com');
    ({ agent, csrf } = await loginAgent(t.app, 'owner@example.com'));
  });

  it('creates unrelated generic projects in one workspace without schema changes', async () => {
    const samples = [
      { name: 'Cat Facts', category: 'ANIMALS_NATURE' },
      { name: 'Science for Kids', category: 'CHILDRENS_EDUCATION', languages: ['en', 'ne'] },
      { name: 'Motorcycle Reviews', category: 'AUTOMOTIVE_PRODUCTS' },
      {
        name: 'Bedtime Stories',
        category: 'FICTION_STORYTELLING',
        defaultLanguage: 'ne',
        languages: ['ne'],
      },
    ];
    for (const s of samples) await post('/projects', s).expect(201);
    const res = await agent.get('/api/v1/projects').expect(200);
    expect(res.body.total).toBe(4);
    expect(res.body.items.map((p: { name: string }) => p.name).sort()).toEqual(
      samples.map((s) => s.name).sort(),
    );
    const kids = res.body.items.find((p: { name: string }) => p.name === 'Science for Kids');
    expect(kids).toMatchObject({
      languages: ['en', 'ne'],
      defaultLanguage: 'en',
      status: 'ACTIVE',
      contentItemCount: 0,
    });
  });

  it('validates input', async () => {
    const bad = await post('/projects', { name: '', category: 'NOPE' }).expect(400);
    expect(bad.body.code).toBe('VALIDATION_FAILED');
    expect(bad.body.details.map((d: { path: string }) => d.path)).toEqual(
      expect.arrayContaining(['name', 'category']),
    );
    await post('/projects', {
      name: 'x',
      category: 'OTHER',
      languages: ['en'],
      defaultLanguage: 'ne',
    }).expect(400);
    await post('/projects', {
      name: 'x',
      category: 'OTHER',
      settings: { bypassVerification: true },
    }).expect(400);
  });

  it('paginates, filters by category and searches by name', async () => {
    for (let i = 1; i <= 25; i++) {
      await post('/projects', {
        name: `Project ${String(i).padStart(2, '0')}`,
        category: i % 2 ? 'OTHER' : 'HISTORY_CULTURE',
      });
    }
    const p1 = await agent.get('/api/v1/projects?page=1&pageSize=10').expect(200);
    const p3 = await agent.get('/api/v1/projects?page=3&pageSize=10').expect(200);
    expect(p1.body).toMatchObject({ total: 25, page: 1, pageSize: 10 });
    expect(p1.body.items).toHaveLength(10);
    expect(p3.body.items).toHaveLength(5);
    const history = await agent
      .get('/api/v1/projects?category=HISTORY_CULTURE&pageSize=100')
      .expect(200);
    expect(history.body.total).toBe(12);
    const search = await agent.get('/api/v1/projects?q=project%2007').expect(200);
    expect(search.body.items.map((p: { name: string }) => p.name)).toEqual(['Project 07']);
    await agent.get('/api/v1/projects?pageSize=1000').expect(400);
  });

  it('updates settings and keeps the default language consistent', async () => {
    const { body: p } = await post('/projects', {
      name: 'Kids',
      category: 'CHILDRENS_EDUCATION',
      languages: ['en', 'ne'],
    });
    const res = await patch(`/projects/${p.id}`, {
      visualStyle: 'Bright flat illustrations',
      settings: { targetDurationSec: 45 },
    }).expect(200);
    expect(res.body).toMatchObject({
      visualStyle: 'Bright flat illustrations',
      settings: { targetDurationSec: 45 },
    });
    const conflict = await patch(`/projects/${p.id}`, { languages: ['ne'] }).expect(409);
    expect(conflict.body.code).toBe('DEFAULT_LANGUAGE_NOT_IN_LANGUAGES');
    await patch(`/projects/${p.id}`, { languages: ['ne'], defaultLanguage: 'ne' }).expect(200);
  });

  it('archives (soft delete) and restores; archived projects accept no new content', async () => {
    const { body: p } = await post('/projects', { name: 'Cat Facts', category: 'ANIMALS_NATURE' });
    await post(`/projects/${p.id}/content-items`, { title: 'Why cats purr' }).expect(201);
    const archived = await agent
      .delete(`/api/v1/projects/${p.id}`)
      .set('x-csrf-token', csrf)
      .expect(200);
    expect(archived.body).toMatchObject({ status: 'ARCHIVED', contentItemCount: 1 });
    expect(archived.body.archivedAt).toBeTruthy();
    expect((await agent.get('/api/v1/projects').expect(200)).body.total).toBe(0);
    expect((await agent.get('/api/v1/projects?status=ARCHIVED').expect(200)).body.total).toBe(1);
    const blocked = await post(`/projects/${p.id}/content-items`, { title: 'Another' }).expect(409);
    expect(blocked.body.code).toBe('PROJECT_ARCHIVED');
    await post(`/projects/${p.id}/restore`, {}).expect(200);
    await post(`/projects/${p.id}/content-items`, { title: 'Another' }).expect(201);
  });

  it('holds multiple content ideas per project, inheriting project defaults', async () => {
    const { body: p } = await post('/projects', {
      name: 'Science for Kids',
      category: 'CHILDRENS_EDUCATION',
      languages: ['en', 'ne'],
    });
    const a = await post(`/projects/${p.id}/content-items`, {
      title: 'Why is the sky blue?',
      prompt: 'Explain for 8 year olds',
    }).expect(201);
    expect(a.body).toMatchObject({
      category: 'CHILDRENS_EDUCATION',
      languages: ['en', 'ne'],
      status: 'DRAFT',
      contentType: null,
    });
    await post(`/projects/${p.id}/content-items`, {
      title: 'A story about a brave robot',
      category: 'FICTION_STORYTELLING',
      languages: ['ne'],
    }).expect(201);
    const list = await agent.get(`/api/v1/projects/${p.id}/content-items`).expect(200);
    expect(list.body.total).toBe(2);
    const edited = await patch(`/content-items/${a.body.id}`, {
      title: 'Why is the sky blue? (v2)',
    }).expect(200);
    expect(edited.body.title).toBe('Why is the sky blue? (v2)');
    const proj = await agent.get(`/api/v1/projects/${p.id}`).expect(200);
    expect(proj.body.contentItemCount).toBe(2);
  });

  it("denies access to another owner's projects and content items (404)", async () => {
    const { body: p } = await post('/projects', { name: 'Mine', category: 'OTHER' });
    const { body: c } = await post(`/projects/${p.id}/content-items`, { title: 'Mine too' });
    await createUser(t.prisma, 'intruder@example.com');
    const other = await loginAgent(t.app, 'intruder@example.com');
    const o = (m: 'get' | 'post' | 'patch' | 'delete', path: string, body: object = {}) => {
      const url = `/api/v1${path}`;
      const req =
        m === 'get'
          ? other.agent.get(url)
          : m === 'post'
            ? other.agent.post(url)
            : m === 'patch'
              ? other.agent.patch(url)
              : other.agent.delete(url);
      return m === 'get' ? req : req.set('x-csrf-token', other.csrf).send(body);
    };
    await o('get', `/projects/${p.id}`).expect(404);
    await o('patch', `/projects/${p.id}`, { name: 'pwned' }).expect(404);
    await o('delete', `/projects/${p.id}`).expect(404);
    await o('get', `/projects/${p.id}/content-items`).expect(404);
    await o('post', `/projects/${p.id}/content-items`, { title: 'inject' }).expect(404);
    await o('get', `/content-items/${c.id}`).expect(404);
    await o('patch', `/content-items/${c.id}`, { title: 'pwned' }).expect(404);
    expect((await o('get', '/projects').expect(200)).body.total).toBe(0);
    const still = await agent.get(`/api/v1/projects/${p.id}`).expect(200);
    expect(still.body.name).toBe('Mine');
    await agent.get(`/api/v1/projects/${randomUUID()}`).expect(404);
  });

  it('supports the optional motorcycle extension without affecting generic content', async () => {
    const { body: p } = await post('/projects', {
      name: 'Motorcycle Reviews',
      category: 'AUTOMOTIVE_PRODUCTS',
    });
    const { body: item } = await post(`/projects/${p.id}/content-items`, {
      title: 'Classic 350 review',
    }).expect(201);
    expect(item).not.toHaveProperty('motorcycleId');
    const { body: m } = await post('/motorcycles', {
      make: 'Royal Enfield',
      model: 'Classic 350',
      year: 2024,
      projectId: p.id,
    }).expect(201);
    await post('/motorcycles', { make: 'Royal Enfield', model: 'Classic 350', year: 2024 }).expect(
      409,
    );
    const spec = await agent
      .put(`/api/v1/motorcycles/${m.id}/specifications`)
      .set('x-csrf-token', csrf)
      .send({
        key: 'engine.displacement',
        value: '349',
        unit: 'cc',
        sourceUrl: 'https://www.royalenfield.com/',
      })
      .expect(200);
    expect(spec.body.specifications).toHaveLength(1);
    await post(`/content-items/${item.id}/motorcycles`, { motorcycleId: m.id }).expect(201);
    const linked = await agent.get(`/api/v1/content-items/${item.id}/motorcycles`).expect(200);
    expect(linked.body[0]).toMatchObject({ make: 'Royal Enfield', model: 'Classic 350' });
    await agent
      .put(`/api/v1/motorcycles/${m.id}/specifications`)
      .set('x-csrf-token', csrf)
      .send({ key: 'Bad Key', value: '1' })
      .expect(400);
  });
});
