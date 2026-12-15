#!/usr/bin/env node
/**
 * UI pass (QA audit): every page at desktop, laptop, tablet and phone sizes on the local web app.
 * Records console errors, uncaught exceptions, failed API calls (5xx, unexpected 4xx), horizontal
 * overflow, broken images and dialogs (an XSS payload would open one), with a screenshot per page.
 *
 *   QA_WEB=http://localhost:3000 QA_EMAIL_A=… QA_PASSWORD_A=… node infrastructure/scripts/qa-audit/ui-pass.cjs
 */
const { chromium, firefox, webkit } = require('playwright');
const fs = require('node:fs');
const path = require('node:path');

const WEB = process.env.QA_WEB ?? 'http://localhost:3000';
const OUT = path.join(process.env.QA_OUT ?? '/tmp/qa', 'ui');
fs.mkdirSync(OUT, { recursive: true });
const VIEWPORTS = {
  desktop: { width: 1920, height: 1080 },
  laptop: { width: 1366, height: 768 },
  tablet: { width: 820, height: 1180 },
  phone: { width: 390, height: 844 },
};

async function login(page) {
  await page.goto(`${WEB}/login`);
  await page.getByLabel(/email/i).fill(process.env.QA_EMAIL_A);
  await page.getByLabel(/password/i).fill(process.env.QA_PASSWORD_A);
  await page.getByRole('button', { name: /sign in|log in/i }).click();
  await page.waitForURL(/dashboard|projects/, { timeout: 20000 });
}

async function discoverRoutes(page) {
  const api = async (p) => page.evaluate(async (u) => (await fetch(u)).json(), `/api/v1${p}`);
  const projects = (await api('/projects?pageSize=100')).items ?? [];
  const routes = [
    '/dashboard',
    '/projects',
    '/projects/new',
    '/media',
    '/publishing',
    '/rules',
    '/audiences',
    '/integrations',
    '/operations',
    '/settings',
    '/privacy',
    '/terms',
  ];
  const xss = projects.find((p) => p.name.includes('onerror'));
  const withItems = [];
  for (const p of projects.slice(0, 40)) {
    const items = (await api(`/projects/${p.id}/content-items?pageSize=50`)).items ?? [];
    if (items.length) withItems.push({ p, items });
  }
  const proj = withItems[0]?.p ?? projects[0];
  if (proj)
    routes.push(
      `/projects/${proj.id}`,
      `/projects/${proj.id}/chat`,
      `/projects/${proj.id}/rules`,
      `/projects/${proj.id}/settings`,
    );
  if (xss) routes.push(`/projects/${xss.id}`);
  // An item that reached a video, for the studio pages.
  let item = null;
  for (const w of withItems) {
    for (const it of w.items) {
      const v = await api(`/content-items/${it.id}/videos`);
      if ((v.videos ?? v.items ?? v).length) {
        item = it;
        break;
      }
    }
    if (item) break;
  }
  if (item)
    for (const s of ['', '/script', '/media', '/video', '/review'])
      routes.push(`/content/${item.id}${s}`);
  const rules = (await api('/content-rules')).items ?? [];
  if (rules[0]) routes.push(`/rules/${rules[0].id}`);
  const aud = (await api('/audience-profiles')).items ?? [];
  if (aud[0]) routes.push(`/audiences/${aud[0].id}`);
  return routes;
}

async function visit(page, route, vp, results) {
  const errors = [];
  const bad = [];
  const onConsole = (m) => m.type() === 'error' && errors.push(m.text().slice(0, 200));
  const onPageError = (e) => errors.push(`pageerror: ${e.message.slice(0, 200)}`);
  const onResp = (r) => {
    const u = r.url();
    if (u.includes('/api/') && r.status() >= 400 && r.status() !== 401)
      bad.push(`${r.status()} ${r.request().method()} ${u.replace(WEB, '')}`);
  };
  let dialog = null;
  const onDialog = async (d) => {
    dialog = d.message();
    await d.dismiss();
  };
  page.on('console', onConsole);
  page.on('pageerror', onPageError);
  page.on('response', onResp);
  page.on('dialog', onDialog);
  const t0 = Date.now();
  let status = 0;
  try {
    const r = await page.goto(WEB + route, { waitUntil: 'networkidle', timeout: 30000 });
    status = r?.status() ?? 0;
  } catch (e) {
    errors.push(`navigation: ${e.message.slice(0, 120)}`);
  }
  await page.waitForTimeout(400);
  const loadMs = Date.now() - t0;
  const layout = await page.evaluate(() => {
    const doc = document.documentElement;
    const overflowX = doc.scrollWidth - doc.clientWidth;
    const wide = [...document.querySelectorAll('body *')]
      .filter((el) => {
        const r = el.getBoundingClientRect();
        return (
          r.right > doc.clientWidth + 1 && r.width > 0 && getComputedStyle(el).position !== 'fixed'
        );
      })
      .slice(0, 3)
      .map((el) => `${el.tagName.toLowerCase()}.${String(el.className).slice(0, 40)}`);
    const brokenImgs = [...document.images]
      .filter((i) => i.complete && i.naturalWidth === 0 && i.src)
      .map((i) => i.src.slice(0, 80));
    const h1 = document.querySelector('h1')?.textContent?.trim() ?? '';
    const emptyButtons = [...document.querySelectorAll('button')].filter(
      (b) => !b.textContent.trim() && !b.getAttribute('aria-label') && !b.title,
    ).length;
    return { overflowX, wide, brokenImgs, h1, emptyButtons };
  });
  const shot = path.join(
    OUT,
    `${vp}${route.replace(/[/]/g, '_') || '_root'}.png`.replace(/_[0-9a-f-]{36}/g, '_id'),
  );
  await page.screenshot({ path: shot, fullPage: false });
  page.off('console', onConsole);
  page.off('pageerror', onPageError);
  page.off('response', onResp);
  page.off('dialog', onDialog);
  const ok =
    status &&
    status < 400 &&
    !errors.length &&
    !bad.length &&
    layout.overflowX <= 1 &&
    !layout.brokenImgs.length &&
    !dialog;
  results.push({ route, vp, status, loadMs, ok, errors, bad, dialog, ...layout, shot });
  console.log(
    `${ok ? '✓' : '✗'} ${vp.padEnd(7)} ${route.padEnd(60)} ${status} ${loadMs}ms${errors.length ? ` errors=${errors.length}` : ''}${bad.length ? ` api=${bad.join('|')}` : ''}${layout.overflowX > 1 ? ` overflowX=${layout.overflowX}px ${layout.wide.join(',')}` : ''}${dialog ? ` DIALOG=${dialog}` : ''}`,
  );
}

(async () => {
  const results = [];
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: VIEWPORTS.desktop });
  const page = await ctx.newPage();
  await login(page);
  const routes = await discoverRoutes(page);
  for (const [vp, size] of Object.entries(VIEWPORTS)) {
    await page.setViewportSize(size);
    for (const r of routes) await visit(page, r, vp, results);
  }
  // Protected routes when signed out.
  const anon = await browser.newContext();
  const ap = await anon.newPage();
  for (const r of ['/dashboard', '/projects', '/settings']) {
    await ap.goto(WEB + r);
    results.push({
      route: r,
      vp: 'signed-out',
      ok: /\/login/.test(ap.url()),
      redirectedTo: ap.url().replace(WEB, ''),
    });
    console.log(
      `${/\/login/.test(ap.url()) ? '✓' : '✗'} signed-out ${r} → ${ap.url().replace(WEB, '')}`,
    );
  }
  await browser.close();
  // Other engines (login + dashboard + projects) where installed.
  for (const [name, engine] of [
    ['firefox', firefox],
    ['webkit', webkit],
  ]) {
    try {
      const b = await engine.launch();
      const p = await (await b.newContext({ viewport: VIEWPORTS.laptop })).newPage();
      await login(p);
      for (const r of ['/dashboard', '/projects']) await visit(p, r, name, results);
      await b.close();
    } catch (e) {
      results.push({
        route: '*',
        vp: name,
        ok: null,
        blocked: e.message.split('\n')[0].slice(0, 200),
      });
      console.log(`■ ${name}: BLOCKED ${e.message.split('\n')[0].slice(0, 120)}`);
    }
  }
  fs.writeFileSync(path.join(OUT, 'ui-results.json'), JSON.stringify(results, null, 2));
  const fails = results.filter((r) => r.ok === false).length;
  console.log(`\nUI pass: ${results.length} checks, ${fails} failed → ${OUT}/ui-results.json`);
})();
