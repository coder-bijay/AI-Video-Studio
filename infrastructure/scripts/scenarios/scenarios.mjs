// Dev-only live scenario matrix for the user's requirements 1–8. Uses the running local stack.
import { execSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { BASE, raw, get, post, patch, sql, sleep, login, until } from './api.mjs';

const ONLY = process.env.ONLY?.split(',');
const RUNS = (process.env.RUNS ?? 'auto,manual').split(',');
const results = [];
const note = (scenario, run, check, ok, detail = '') => {
  results.push({ scenario, run, check, ok, detail: String(detail).slice(0, 300) });
  console.log(
    `${ok ? 'PASS' : 'FAIL'}  [${scenario}/${run}] ${check}${detail ? ` — ${String(detail).slice(0, 200)}` : ''}`,
  );
};

await login();
const owner = sql(
  `select id from "User" where email='${process.env.UVS_EMAIL ?? 'owner@example.com'}'`,
);
const project = await post('/projects', {
  name: `Scenario matrix ${new Date().toISOString().slice(0, 16)}`,
  category: 'OTHER',
});
const imgs = sql(
  `select id from "Asset" where "ownerId"='${owner}' and kind='IMAGE' and status='READY' and "deletedAt" is null order by "createdAt" desc limit 4`,
)
  .split('\n')
  .filter(Boolean);
const { voices } = await get('/voices');
console.log('images', imgs.length, 'voices', voices.map((v) => v.id).join(','));

/** One fact per scenario, seeded as two sources (live web research is blocked in this container). */
async function verifyFacts(itemId, facts) {
  const { report } = await post(`/content-items/${itemId}/research`);
  await sleep(1500); // let the worker pick it up (it fails offline); we then complete it like the e2e tests
  let n = 0;
  for (const site of ['example-encyclopedia.org', 'example-institute.org']) {
    const fp = (site[8] + String(n++)).padEnd(64, '0');
    sql(`insert into "Source"(id,"ownerId","reportId",url,"normalizedUrl",fingerprint,site,title,"retrievedAt",status,"httpStatus",excerpts,query,provider,duplicates,"updatedAt")
      values (gen_random_uuid(),'${owner}','${report.id}','https://${site}/a','${site}/a','${fp}','${site}','Reference ${site}',now(),'OK',200,ARRAY[${facts.map((f) => `'${f.replace(/'/g, "''")}'`).join(',')}],'q','static','{}',now())`);
  }
  sql(`update "ResearchReport" set status='COMPLETED',"completedAt"=now() where id='${report.id}'`);
  sql(`update "GenerationJob" set status='SUCCEEDED' where "entityId"='${report.id}'`);
  await post(`/research-reports/${report.id}/snapshots`);
  const claims = [];
  for (const f of facts)
    claims.push(await post(`/research-reports/${report.id}/claims`, { text: f }));
  const snap = await post(`/research-reports/${report.id}/finalize`);
  return { reportId: report.id, claims: claims.map((c) => c.status), passed: snap.passed };
}

async function classify(id) {
  await post(`/content-items/${id}/classify`);
  return until(
    async () => {
      const c = await get(`/content-items/${id}`);
      return c.contentType || c.status === 'NEEDS_CLARIFICATION' ? c : null;
    },
    'classification',
    90000,
  );
}

async function latestVersion(id) {
  const { scripts } = await get(`/content-items/${id}/scripts`);
  return scripts[0]?.latest ? get(`/script-versions/${scripts[0].latest.id}`) : null;
}

async function runAuto(id) {
  await patch(`/content-items/${id}`, {
    brief: { ...(await get(`/content-items/${id}`)).brief, autopilot: true },
  });
  let s;
  const t0 = Date.now();
  for (;;) {
    s = await post(`/content-items/${id}/autopilot/advance`);
    if (['REVIEW', 'FAILED', 'WAITING'].includes(s.stage) || Date.now() - t0 > 360000) break;
    await sleep(3000);
  }
  return s;
}

async function runManual(id) {
  await post(`/content-items/${id}/scripts/generate`);
  const sv = await until(
    async () => {
      const r = await get(`/content-items/${id}/scripts`);
      if (r.job?.status === 'FAILED') throw new Error(`script job failed: ${r.job.error}`);
      return r.scripts[0]?.latest && !['QUEUED', 'RUNNING'].includes(r.job?.status)
        ? r.scripts[0].latest
        : null;
    },
    'script',
    120000,
  );
  const v = await get(`/script-versions/${sv.id}`);
  const blocking = (v.issues ?? []).filter((i) => i.severity === 'error');
  if (blocking.length)
    return { stage: 'WAITING', message: `script errors: ${blocking.map((i) => i.code).join(',')}` };
  const voice = voices.find((x) => x.languages.includes(v.language)) ?? voices[0];
  const m = await raw('POST', `/script-versions/${sv.id}/media/generate`, { voiceId: voice.id });
  if (m.status >= 400)
    return { stage: 'WAITING', message: `media refused ${m.status} ${m.json?.code}` };
  await until(
    async () => {
      const md = await get(`/script-versions/${sv.id}/media`);
      if (md.job?.status === 'FAILED') throw new Error(`media failed: ${md.job.error}`);
      return md.job?.status === 'SUCCEEDED' ? md : null;
    },
    'media',
    240000,
    2500,
  );
  const r = await raw('POST', `/script-versions/${sv.id}/videos`, {});
  if (r.status >= 400)
    return { stage: 'WAITING', message: `render refused ${r.status} ${r.json?.code}` };
  const vid = await until(
    async () => {
      const x = await get(`/videos/${r.json.id ?? r.json.video?.id}`);
      if (x.status === 'FAILED') throw new Error(`render failed: ${x.error}`);
      return x.status === 'READY' ? x : null;
    },
    'render',
    300000,
    3000,
  );
  return { stage: 'REVIEW', message: vid.id };
}

function probe(url) {
  const f = join(tmpdir(), `uvs-scenario-${process.pid}.mp4`);
  execSync(`curl -s -o ${f} '${url}'`);
  const streams = JSON.parse(
    execSync(`ffprobe -v error -show_streams -of json ${f}`).toString(),
  ).streams;
  const vol = execSync(
    `ffmpeg -hide_banner -i ${f} -af volumedetect -f null - 2>&1 | grep mean_volume || true`,
  ).toString();
  const mean = Number(vol.match(/mean_volume: (-?[\d.]+)/)?.[1] ?? -99);
  return {
    video: streams.find((s) => s.codec_type === 'video'),
    audio: streams.find((s) => s.codec_type === 'audio'),
    mean,
  };
}

const srtOk = (t) => /^1\r?\n\d\d:\d\d:\d\d,\d{3} --> \d\d:\d\d:\d\d,\d{3}\r?\n.+/m.test(t);

async function checkOutputs(sc, run, id) {
  const v = await latestVersion(id);
  const c = v.content;
  const scenes = c.scenes ?? [];
  const said = scenes.map((s) => s.narration).join(' ');
  note(sc.key, run, 'script has hook', !!c.hook?.trim(), c.hook);
  note(sc.key, run, 'script has CTA', !!c.cta?.trim(), c.cta);
  note(
    sc.key,
    run,
    '≥3 scenes',
    scenes.length >= 3,
    `${scenes.length} scenes: ${scenes.map((s) => s.kind).join(',')}`,
  );
  note(
    sc.key,
    run,
    'traceable, no blocking issues',
    v.traceable && !(v.issues ?? []).some((i) => i.severity === 'error'),
    JSON.stringify(v.issues ?? []),
  );
  note(sc.key, run, 'music chosen', c.music?.mood && c.music.mood !== 'NONE', c.music?.mood);
  note(
    sc.key,
    run,
    'sound effects planned',
    scenes.some((s) => s.sfx && s.sfx !== 'NONE'),
    scenes.map((s) => s.sfx).join(','),
  );
  const vids = await get(`/content-items/${id}/videos`);
  const list = Array.isArray(vids) ? vids : (vids.videos ?? vids.items);
  const video = await get(`/videos/${list[0].id}`);
  note(
    sc.key,
    run,
    'video READY + validation passed',
    video.status === 'READY' && (video.validation?.passed ?? true),
    JSON.stringify(video.validation)?.slice(0, 150),
  );
  const p = probe(video.downloadUrl ?? video.videoUrl);
  note(
    sc.key,
    run,
    'mp4 has video+audio, audible',
    !!p.video && !!p.audio && p.mean > -60,
    `${p.video?.width}x${p.video?.height} audio=${p.audio?.codec_name} mean=${p.mean}dB`,
  );
  const srt = await raw('GET', `/videos/${video.id}/subtitles.srt`);
  note(
    sc.key,
    run,
    'video SRT valid',
    srt.status === 200 && srtOk(srt.text),
    srt.text.slice(0, 60),
  );
  const psrt = await raw('GET', `/script-versions/${v.id}/subtitles.srt`);
  note(sc.key, run, 'planned SRT valid', psrt.status === 200 && srtOk(psrt.text));
  sc.check?.({
    v,
    c,
    scenes,
    said,
    video,
    note: (check, ok, d) => note(sc.key, run, check, ok, d),
  });
  return { v, video };
}

const lc = (s) => s.toLowerCase();
const SCENARIOS = [
  {
    key: 'R1-IDEA',
    mode: 'IDEA',
    title: 'The lighthouse cat',
    prompt: 'A cozy bedtime story about a cat who wants to learn to swim',
    brief: {},
    check: ({ said, note }) =>
      note('story follows the prompt (swim)', /swim/i.test(said), said.slice(0, 200)),
  },
  {
    key: 'R1-IDEA-factual',
    mode: 'IDEA',
    title: 'Why cats purr',
    prompt: 'Why do cats purr? Explain it for curious adults',
    facts: [
      'Domestic cats purr at frequencies between 25 and 150 hertz.',
      'Purring is produced by the laryngeal muscles of the cat.',
    ],
    brief: {},
    check: ({ v, note }) =>
      note('cites verified claims', (v.claimIds ?? []).length > 0, v.claimIds?.length),
  },
  {
    key: 'R2-BRIEF+assets',
    mode: 'BRIEF',
    title: 'Morning stretch routine',
    prompt: 'A gentle 4-step morning stretch for desk workers',
    facts: ['Neck rolls and shoulder shrugs are gentle stretches for desk workers.'],
    brief: {
      durationSec: 30,
      steps: ['Neck rolls', 'Shoulder shrugs', 'Seated twist', 'Forward fold'],
      cta: 'Save this for tomorrow morning',
      assetIds: imgs.slice(0, 2),
    },
    check: ({ c, said, scenes, note }) => {
      note(
        'all 4 steps in order',
        ['neck rolls', 'shoulder shrugs', 'seated twist', 'forward fold'].every(
          (s, i, a) =>
            lc(said).indexOf(s) >= 0 &&
            (i === 0 || lc(said).indexOf(s) > lc(said).indexOf(a[i - 1])),
        ),
        said.slice(0, 300),
      );
      note('given CTA used', c.cta === 'Save this for tomorrow morning', c.cta);
      note(
        'given assets used in order',
        scenes
          .filter((s) => s.assetId)
          .map((s) => s.assetId)
          .slice(0, 2)
          .join() === imgs.slice(0, 2).join(),
        scenes.map((s) => s.assetId ?? '-').join(','),
      );
    },
  },
  {
    key: 'R2-BRIEF-noassets',
    mode: 'BRIEF',
    title: 'Desk lunch ideas',
    prompt: 'Three quick desk lunch ideas',
    brief: { steps: ['Hummus wrap', 'Rice bowl', 'Fruit and yogurt'], cta: 'Try one tomorrow' },
    facts: ['A hummus wrap can be prepared in under ten minutes.'],
    check: ({ c, note }) =>
      note(
        'suggests missing assets/details',
        (c.suggestions ?? []).length > 0,
        JSON.stringify(c.suggestions),
      ),
  },
  {
    key: 'R3-FOOTAGE',
    mode: 'FOOTAGE',
    title: 'Our weekend in pictures',
    prompt: 'Turn my photos into a short memory video of our weekend trip',
    brief: { assetIds: imgs, music: 'CALM' },
    check: ({ scenes, said, c, note }) => {
      note(
        'one scene per asset (plus intro/outro ok)',
        imgs.every((a) => scenes.some((s) => s.assetId === a)),
        scenes.map((s) => s.assetId ?? '-').join(','),
      );
      note(
        'shades/looks applied',
        scenes.some((s) => s.shade && s.shade !== 'NONE'),
        scenes.map((s) => s.shade).join(','),
      );
      note('no file names narrated', !/\.(jpe?g|png|mp4|webp)\b/i.test(said), said.slice(0, 200));
      note('music = CALM as asked', c.music?.mood === 'CALM', c.music?.mood);
      note(
        'transitions planned',
        scenes.some((s) => s.transition && s.transition !== 'NONE'),
        scenes.map((s) => s.transition).join(','),
      );
    },
  },
  {
    key: 'R4-KIDS',
    mode: 'KIDS_RHYME',
    title: 'Brush your teeth song',
    prompt: 'A sing-along rhyme for toddlers about brushing teeth, in the style of this channel',
    brief: {
      character: {
        name: 'Pip the Penguin',
        description: 'a small round penguin with a blue toothbrush',
      },
      reference: {
        url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
        notes: 'bright colours, slow and clear',
      },
    },
    facts: ['Children should brush their teeth twice a day.'],
    check: ({ c, said, note }) => {
      note(
        'original mascot present',
        JSON.stringify(c.characters ?? []).includes('Pip'),
        JSON.stringify(c.characters)?.slice(0, 150),
      );
      note('reference link not narrated/copied', !/youtube|dQw4/i.test(JSON.stringify(c)));
      note(
        'music playful/kid-friendly',
        ['PLAYFUL', 'UPBEAT', 'CALM', 'NURSERY'].includes(c.music?.mood),
        c.music?.mood,
      );
    },
  },
  {
    key: 'R5-EXACT',
    mode: 'EXACT_BRIEF',
    title: 'Shop opening notice',
    prompt: 'Our bakery opening announcement',
    brief: {
      script:
        'We are opening our new bakery on Saturday.\n\nFresh bread from seven in the morning.\n\nCome say hello and taste something warm.',
      cta: 'Visit us this Saturday',
    },
    facts: ['We are opening our new bakery on Saturday.'],
    check: ({ scenes, note }) => {
      const paras = [
        'We are opening our new bakery on Saturday.',
        'Fresh bread from seven in the morning.',
        'Come say hello and taste something warm.',
      ];
      const narr = scenes.map((s) => s.narration.trim()).filter(Boolean);
      note(
        'narration is the exact script, word for word',
        paras.every((p) => narr.includes(p)) &&
          narr.filter((n) => !paras.includes(n)).every((n) => /visit us this saturday/i.test(n)),
        JSON.stringify(narr),
      );
    },
  },
  {
    key: 'R6-PRODUCT',
    mode: 'PRODUCT',
    title: 'Trail X walkaround',
    prompt: 'Launch video for our adventure bike',
    brief: {
      durationSec: 30,
      product: {
        name: 'Trail X',
        brand: 'Ridgeway',
        highlights: ['Adjustable seat height', 'Tubeless spoked wheels', 'Two riding modes'],
        price: 'from $8,999 (Dec 2026)',
        ctaUrl: 'https://example.com/trail-x',
      },
      cta: 'Book a test ride this weekend',
    },
    facts: [
      'The Ridgeway Trail X has an adjustable seat height.',
      'The Ridgeway Trail X has tubeless spoked wheels.',
      'The Ridgeway Trail X has two riding modes.',
    ],
    check: ({ c, said, scenes, note }) => {
      note('product name in hook', /trail x/i.test(c.hook), c.hook);
      note(
        'every highlight covered',
        ['seat height', 'tubeless', 'riding modes'].every((h) => lc(said).includes(h)),
        said.slice(0, 300),
      );
      note(
        'price shown with its date',
        /8,999/.test(JSON.stringify(c)) && /Dec 2026/.test(JSON.stringify(c)),
      );
      note(
        'CTA URL on screen',
        scenes.some((s) => (s.onScreenText ?? '').includes('example.com/trail-x')),
        scenes
          .map((s) => s.onScreenText)
          .join(' | ')
          .slice(0, 300),
      );
      note(
        'energetic music',
        ['UPBEAT', 'EPIC', 'CORPORATE'].includes(c.music?.mood),
        c.music?.mood,
      );
    },
  },
];

for (const run of RUNS) {
  for (const sc of SCENARIOS) {
    if (ONLY && !ONLY.includes(sc.key)) continue;
    try {
      const it = await post(`/projects/${project.id}/content-items`, {
        title: sc.title,
        prompt: sc.prompt,
        mode: sc.mode,
        brief: sc.brief,
        // Fact-checking is optional per video (Phase 23); scenarios with facts test the strict path.
        factCheck: !!sc.facts,
      });
      const c = await classify(it.id);
      note(
        sc.key,
        run,
        'classified by understanding job',
        !!c.contentType,
        `${c.contentType} / ${c.status}`,
      );
      const gate = await get(`/content-items/${it.id}/verification-gate`);
      if (!gate.allowed) {
        note(
          sc.key,
          run,
          'gate blocks unverified content before research',
          true,
          gate.issues.map((i) => i.code).join(','),
        );
        if (run === 'auto') {
          const w = await post(`/content-items/${it.id}/autopilot/advance`).catch((e) => ({
            stage: 'ERR',
            message: e.message,
          }));
          const early = await runAuto(it.id);
          note(
            sc.key,
            run,
            'autopilot waits for verification (never skips it)',
            early.stage === 'WAITING',
            `${w.stage}: ${early.message}`,
          );
        }
        const r = await verifyFacts(
          it.id,
          sc.facts ?? [`${sc.title} is the subject of this video.`],
        );
        note(sc.key, run, 'claims verified + snapshot passed', r.passed, r.claims.join(','));
      }
      const t0 = Date.now();
      const s = run === 'auto' ? await runAuto(it.id) : await runManual(it.id);
      note(
        sc.key,
        run,
        `pipeline reaches review (${Math.round((Date.now() - t0) / 1000)}s)`,
        s.stage === 'REVIEW',
        `${s.stage}: ${s.message}`,
      );
      if (s.stage === 'REVIEW') await checkOutputs(sc, run, it.id);
      sc[`${run}Id`] = it.id;
    } catch (e) {
      note(sc.key, run, 'no crash', false, e.message);
    }
  }
}
writeFileSync(
  join(tmpdir(), `uvs-scenarios-${RUNS.join('-')}.json`),
  JSON.stringify(
    { project: project.id, ids: SCENARIOS.map((s) => [s.key, s.autoId, s.manualId]), results },
    null,
    1,
  ),
);
const fails = results.filter((r) => !r.ok);
console.log(`\n${results.length - fails.length}/${results.length} checks passed`);
