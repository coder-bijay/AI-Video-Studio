import { speechSeconds } from '@avs/shared-types';

/**
 * Turns a script the owner pasted into scenes WITHOUT rewriting it: their words are the narration.
 * Understands the usual labels ("Video title:", "Hook:", "Scene 2 (0:05–0:10)", "Narration:",
 * "Visual:", "On-screen text:", "CTA:", "Hashtags:", "Description:") with or without markdown,
 * and falls back to one scene per paragraph when there are none. No AI call, so it never fails.
 */

export interface PastedScene {
  order: number;
  durationSec: number;
  narration: string;
  onScreenText?: string;
  visualPrompt?: string;
  mode: 'TEMPLATE_MOTION';
  claimIds: string[];
}

export interface PastedScript {
  title: string;
  greeting: string;
  hook: string;
  intro: string;
  keyPoints: string[];
  scenes: PastedScene[];
  cta: string;
  ending: string;
  metadata: { description: string; caption: string; hashtags: string[]; thumbnailText: string };
}

type Field = 'title' | 'hook' | 'cta' | 'ending' | 'hashtags' | 'description' | 'thumbnail' | 'narration' | 'visual' | 'onScreen' | 'ignore';

const LABELS: [RegExp, Field][] = [
  [/^(video\s+)?title$/, 'title'],
  [/^(the\s+)?hook$/, 'hook'],
  [/^(cta|call\s+to\s+action)$/, 'cta'],
  [/^(outro|ending|closing|sign[\s-]?off)$/, 'ending'],
  [/^(hash\s*tags?|tags)$/, 'hashtags'],
  [/^(video\s+)?(description|caption)$/, 'description'],
  [/^thumbnail(\s+text)?$/, 'thumbnail'],
  [/^(narration|narrator|voice[\s-]?over|vo|script|audio|voice|says|spoken)$/, 'narration'],
  [/^(visuals?|b[\s-]?roll|image|picture|shot|footage|scene\s+description|camera)$/, 'visual'],
  [/^(on[\s-]?screen(\s+text)?|text\s+on\s+screen|text|title\s+card|overlay|super)$/, 'onScreen'],
  [/^(music|sfx|sound(\s+effects?)?|notes?|duration|length|format|style|tone|audience|target)$/, 'ignore'],
];

const SCENE_HEADING = /^(?:\[\s*)?(?:scene|part|shot|section|segment|slide)\s*#?\s*\d+\b\s*(?:\([^)]*\)|\[[^\]]*\])?[^\]:([]*(?:\([^)]*\))?\s*(?:\]|:)?\s*(.*)$/i;
const TIMESTAMP_HEADING = /^(?:\[\s*)?\(?\d{1,2}:\d{2}\s*(?:[-–—to]+\s*\d{1,2}:\d{2})?\)?\s*(?:\]|:)?\s*(.*)$/i;

/** Markdown a pasted script often carries: links, images, bold, headings, quotes, table pipes, bullets. */
export function plainScriptLine(line: string): string {
  return line
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/^\s{0,3}(#{1,6}|>+)\s*/, '')
    .replace(/^\s*(?:[-*•]|\d+[.)])\s+(?=\S)/, '')
    .replace(/(\*\*|__)(.*?)\1/g, '$2')
    .replace(/(^|\s)[*_](\S[^*_]*?)[*_](?=\s|$|[.,!?:;])/g, '$1$2')
    .replace(/^\|+|\|+$/g, '')
    .replace(/\s*\|\s*/g, ' — ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** "Hook:" / "**Narration** —" / "VO (calm):" → the field and the rest of the line. */
function labelOf(line: string): { field: Field; rest: string } | null {
  const m = /^([A-Za-z][A-Za-z\s-]{0,24}?)\s*(?:\([^)]*\))?\s*[:：—–]\s*(.*)$/.exec(line);
  if (!m) return null;
  const name = m[1]!.trim().toLowerCase();
  const hit = LABELS.find(([re]) => re.test(name));
  return hit ? { field: hit[1], rest: m[2]!.trim() } : null;
}

const HASHTAG = /#[\p{L}\p{N}_]+/gu;
const onlyHashtags = (line: string) => /^(?:#[\p{L}\p{N}_]+[\s,]*)+$/u.test(line);
const stageDirection = (line: string) => /^[[(].*[\])]$/.test(line);
const unwrap = (line: string) => line.replace(/^[[(]\s*|\s*[\])]$/g, '');
const join = (a: string, b: string) => (a ? `${a} ${b}` : b).trim();

/** Splits long narration at sentence ends into pieces of about `maxWords` words. */
export function splitNarration(text: string, maxWords = 35): string[] {
  const sentences = text.match(/[^.!?。！？]+[.!?。！？]+["'”’)]*|[^.!?。！？]+$/g)?.map((s) => s.trim()).filter(Boolean) ?? [];
  const out: string[] = [];
  let cur = '';
  for (const s of sentences) {
    const words = (cur + ' ' + s).trim().split(/\s+/).length;
    if (cur && words > maxWords) {
      out.push(cur);
      cur = s;
    } else cur = join(cur, s);
  }
  if (cur) out.push(cur);
  return out.length ? out : [text.trim()];
}

/** How long a scene runs for its words: the words plus a short breath, at least 3 s. */
export function pastedSceneSeconds(narration: string): number {
  return Math.max(3, Math.round((speechSeconds(narration) + 1) * 2) / 2);
}

interface Draft {
  narration: string;
  visual: string;
  onScreen: string;
}

export function parsePastedScript(raw: string): PastedScript {
  const lines = raw.replace(/\r\n?/g, '\n').split('\n');
  const top: Record<'title' | 'hook' | 'cta' | 'ending' | 'description' | 'thumbnail', string> = {
    title: '',
    hook: '',
    cta: '',
    ending: '',
    description: '',
    thumbnail: '',
  };
  const hashtags: string[] = [];
  const empty = (): Draft => ({ narration: '', visual: '', onScreen: '' });
  const hasContent = (d: Draft) => !!(d.narration || d.visual || d.onScreen);
  // Before the first scene heading (or in a script without headings) each paragraph is a scene.
  const loose: Draft[] = [];
  const scenes: Draft[] = [];
  let para = empty();
  let current: Draft | null = null;
  let field: Field | null = null;
  const endParagraph = () => {
    if (hasContent(para)) loose.push(para);
    para = empty();
  };
  const target = (): Draft => current ?? para;

  const add = (f: Field, text: string) => {
    if (!text || f === 'ignore') return;
    if (f === 'hashtags') {
      for (const t of text.match(HASHTAG) ?? text.split(/[\s,]+/).filter(Boolean).map((w) => `#${w.replace(/^#/, '')}`)) hashtags.push(t);
      return;
    }
    if (f === 'narration' || f === 'visual' || f === 'onScreen') {
      const d = target();
      d[f] = join(d[f], text);
      return;
    }
    top[f] = join(top[f], text);
  };

  for (const rawLine of lines) {
    if (/^\s*(?:[-*_]\s*){3,}$/.test(rawLine) || /^\s*\|?\s*:?-{3,}/.test(rawLine)) continue; // rules and table separators
    const line = plainScriptLine(rawLine);
    if (!line) {
      // A blank line ends a top-level field and a loose paragraph, not a headed scene.
      if (field && !['narration', 'visual', 'onScreen'].includes(field)) field = null;
      if (!current) {
        endParagraph();
        field = null;
      }
      continue;
    }
    if (onlyHashtags(line)) {
      add('hashtags', line);
      continue;
    }
    const scene = SCENE_HEADING.exec(line) ?? (labelOf(line) ? null : TIMESTAMP_HEADING.exec(line));
    if (scene) {
      endParagraph();
      current = empty();
      scenes.push(current);
      field = 'narration';
      const rest = scene[1]!.trim();
      const lab = rest ? labelOf(rest) : null;
      if (lab) {
        field = lab.field;
        add(lab.field, lab.rest);
      } else if (rest) add('visual', unwrap(rest).replace(/^[-–—:\s]+/, '')); // "Scene 1 – The forest" names the scene; not spoken
      continue;
    }
    const lab = labelOf(line);
    if (lab) {
      // Top-level labels (title, hook, CTA…) close the scene above them.
      if (!['narration', 'visual', 'onScreen', 'ignore'].includes(lab.field)) {
        current = null;
        endParagraph();
      }
      field = lab.field;
      add(lab.field, lab.rest);
      continue;
    }
    if (stageDirection(line)) {
      const inner = labelOf(unwrap(line)); // "[Visual: a lion yawns]" / "(SFX: roar)"
      if (inner) add(inner.field === 'narration' ? 'visual' : inner.field, inner.rest);
      else add('visual', unwrap(line));
      continue;
    }
    // Unlabelled lines continue a top-level field (a two-line description); after a visual or
    // on-screen note they are the spoken words again.
    add(field && !['narration', 'visual', 'onScreen'].includes(field) ? field : 'narration', line);
  }
  endParagraph();

  // Chat-assistant preamble ("Here's your 60-second script:") is not part of the video.
  const preamble = (d: Draft) => /^(sure|okay|ok|absolutely|certainly|here(?:'|’)?s|here is|below is)\b/i.test(d.narration) || /:\s*$/.test(d.narration);
  const before = scenes.length ? loose.filter((d) => !preamble(d)) : loose.filter((d, i) => !(i === 0 && preamble(d)));
  let drafts: Draft[] = [...before, ...scenes].filter(hasContent);
  // Long unheaded paragraphs become several scenes so the pictures change while they are spoken.
  drafts = drafts.flatMap((d) =>
    splitNarration(d.narration || ' ').map((n, i) => ({ narration: n.trim(), visual: i === 0 ? d.visual : '', onScreen: i === 0 ? d.onScreen : '' })),
  );
  // The hook opens the video and the CTA / ending close it, unless the scenes already say them.
  const said = (t: string) => drafts.some((d) => d.narration.toLowerCase().includes(t.toLowerCase()));
  if (top.hook && !said(top.hook)) drafts.unshift({ narration: top.hook, visual: '', onScreen: '' });
  for (const t of [top.cta, top.ending]) if (t && !said(t)) drafts.push({ narration: t, visual: '', onScreen: '' });

  const firstSentence = (t: string) => (t.match(/^[^.!?]+[.!?]?/)?.[0] ?? t).trim();
  const allText = drafts.map((d) => d.narration).join(' ');
  const title = (top.title || firstSentence(drafts[0]?.narration ?? '') || 'My video').slice(0, 120);
  const description = top.description || allText.split(/\s+/).slice(0, 60).join(' ');
  return {
    title,
    greeting: '',
    hook: top.hook || firstSentence(drafts[0]?.narration ?? ''),
    intro: '',
    keyPoints: [],
    scenes: drafts.map((d, i) => ({
      order: i + 1,
      durationSec: d.narration ? pastedSceneSeconds(d.narration) : 3,
      narration: d.narration,
      ...(d.onScreen ? { onScreenText: d.onScreen } : {}),
      // The words themselves are the best picture search when no visual is written.
      visualPrompt: d.visual || d.narration.split(/\s+/).slice(0, 25).join(' '),
      mode: 'TEMPLATE_MOTION' as const,
      claimIds: [],
    })),
    cta: top.cta,
    ending: top.ending,
    metadata: {
      description,
      caption: firstSentence(description),
      hashtags: [...new Set(hashtags.map((h) => h.replace(/[.,;:!?]+$/, '')))].slice(0, 30),
      thumbnailText: (top.thumbnail || title).split(/\s+/).slice(0, 6).join(' '),
    },
  };
}

/** A change made to the owner's words, listed at the final review. */
export interface ScriptChange {
  scene: number;
  removed: string;
  reason: string;
}

const STOP = new Set('the a an and or of to in on at for is are was were be been it its this that with as by from has have had not no but so than then they their there these those which who what when where how about into over also can will just very more most'.split(' '));
const contentWords = (t: string) =>
  new Set(
    t
      .toLowerCase()
      .replace(/[^\p{L}\p{N}\s]/gu, ' ')
      .split(/\s+/)
      .filter((w) => w.length > 2 && !STOP.has(w))
      .map((w) => w.replace(/(ies|es|s)$/, '')),
  );

/** True when a sentence states the claim: most of the claim's content words (and every number) appear in it. */
export function sentenceStatesClaim(sentence: string, claim: string): boolean {
  const c = contentWords(claim);
  if (!c.size) return false;
  const s = contentWords(sentence);
  const nums = claim.match(/\d[\d,.]*/g) ?? [];
  if (nums.some((n) => !sentence.includes(n))) return false;
  let hit = 0;
  for (const w of c) if (s.has(w)) hit++;
  return hit / c.size >= 0.6;
}

/**
 * Removes the sentences that state facts which could not be backed (owner's script, fact check on).
 * Scenes left with no words are dropped; every removal is returned so the final review can list it.
 */
export function removeUnbackedSentences<S extends { narration: string; order: number; durationSec: number }>(
  scenes: readonly S[],
  unbacked: readonly { text: string }[],
): { scenes: S[]; changes: ScriptChange[] } {
  const changes: ScriptChange[] = [];
  if (!unbacked.length) return { scenes: scenes.map((s) => ({ ...s })), changes };
  const kept: S[] = [];
  for (const s of scenes) {
    const sentences = s.narration.match(/[^.!?。！？]+[.!?。！？]+["'”’)]*|[^.!?。！？]+$/g)?.map((x) => x.trim()) ?? [s.narration];
    const keep = sentences.filter((sentence) => {
      const claim = unbacked.find((c) => sentenceStatesClaim(sentence, c.text));
      if (claim) changes.push({ scene: s.order, removed: sentence, reason: `No source backed: "${claim.text}"` });
      return !claim;
    });
    if (keep.length === sentences.length) kept.push({ ...s });
    else if (keep.length) kept.push({ ...s, narration: keep.join(' '), durationSec: pastedSceneSeconds(keep.join(' ')) });
  }
  return { scenes: kept.map((s, i) => ({ ...s, order: i + 1 })), changes };
}
