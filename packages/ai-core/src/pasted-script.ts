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
  /** The owner described this scene's picture (else visualPrompt is just its words). */
  visualGiven: boolean;
  /** What the owner asked this scene to do ("Explain how clouds form"), when they did not write its words. */
  brief: string;
}

/** Settings and instructions written in the brief ("Duration: 60 s", "Style: cartoon", "Make it fun"). */
export interface BriefSettings {
  durationSec?: number;
  topic?: string;
  tone?: string;
  style?: string;
  audience?: string;
  music?: string;
  /** Instructions for the whole video. */
  notes: string[];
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
  settings: BriefSettings;
  /** Labels, scene headings, steps or instructions were found (it is a plan, not plain prose). */
  structured: boolean;
  /** Which top-level parts the owner wrote (the rest may be filled in). */
  given: { title: boolean; hook: boolean; cta: boolean; description: boolean; hashtags: boolean; thumbnail: boolean };
}

type Setting = 'duration' | 'topic' | 'tone' | 'style' | 'audience' | 'music' | 'notes';
type Field =
  'title' | 'hook' | 'cta' | 'ending' | 'hashtags' | 'description' | 'thumbnail' | 'narration' | 'visual' | 'onScreen' | 'brief' | 'list' | 'ignore' | Setting;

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
  [/^(scene\s+goal|purpose|explain|point|key\s+point|message)$/, 'brief'],
  [/^(duration|length|runtime|video\s+length|time)$/, 'duration'],
  [/^(topic|subject|idea|theme|about)$/, 'topic'],
  [/^(tone|mood|voice\s+tone|feel)$/, 'tone'],
  [/^(((visual|art|image|animation|video)\s+)?style|look(\s+and\s+feel)?|assets?(\s+style)?|aesthetic)$/, 'style'],
  [/^((target\s+)?audience|viewers|for|age(\s+group)?)$/, 'audience'],
  [/^(background\s+)?music$/, 'music'],
  [/^(notes?|instructions?|requirements?|goals?|rules|important)$/, 'notes'],
  [/^(scenes|storyboard|steps|outline|plan|structure|shot\s+list|scene\s+breakdown)$/, 'list'],
  [/^(sfx|sound(\s+effects?)?|format|aspect(\s+ratio)?|platforms?|resolution)$/, 'ignore'],
];

const SCENE_HEADING =
  /^(?:\[\s*)?(?:scene|part|shot|section|segment|slide|step)\s*#?\s*\d+\b\s*(?:\([^)]*\)|\[[^\]]*\])?[^\]:([]*(?:\([^)]*\))?\s*(?:\]|:)?\s*(.*)$/i;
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

/** An instruction to the video maker, not words to say ("Make it fun", "Explain how rain forms"). */
const INSTRUCTION =
  /^(?:please\s+)?(?:make|create|generate|produce|write|build|design|i\s+want|i\s+need|i'?d\s+like|can\s+you|could\s+you|the\s+video\s+(?:should|must|will|needs)|video\s+should|it\s+should|narration\s+should|keep\s+it|use|add|include|avoid|don'?t|do\s+not|end\s+with|start\s+with|begin\s+with|open\s+with|explain|describe|talk\s+about|mention|cover|introduce|list|tell\s+(?:about|how|why|what)|focus\s+on)\b/i;
/** Calls to viewers sound like instructions but are spoken ("Make sure to subscribe"). */
const SPOKEN_CALL = /\b(subscribe|follow|like|share|comment|watching|reading|tell\s+your\s+friends)\b/i;
/** A description of the picture ("Show a lion yawning", "Close-up of a bee"). */
const VISUAL_CUE =
  /^(?:show(?:ing)?|display|cut\s+to|zoom|pan|close[\s-]?up|wide\s+shot|aerial|we\s+see|camera|animate|animation\s+of|illustration\s+of|picture\s+of|image\s+of|photo\s+of|footage\s+of|clip\s+of|b[\s-]?roll|map\s+of|diagram\s+of|drone\s+shot)\b/i;

/** "60 seconds" / "1 minute" / "90s" / "1:30" / "2 min" → seconds (10–600), else undefined. */
export function briefDurationSec(text: string): number | undefined {
  const t = text.toLowerCase();
  let sec: number | undefined;
  const clock = /\b(\d{1,2}):([0-5]\d)\b/.exec(t);
  const min = /(\d+(?:\.\d+)?)\s*(?:minutes?|mins?|m)\b/.exec(t);
  const s = /(\d+)\s*(?:seconds?|secs?|s)\b/.exec(t);
  if (clock) sec = Number(clock[1]) * 60 + Number(clock[2]);
  else if (min) sec = Math.round(Number(min[1]) * 60) + (s ? Number(s[1]) : 0);
  else if (s) sec = Number(s[1]);
  return sec && sec >= 10 && sec <= 600 ? sec : undefined;
}

const HASHTAG = /#[\p{L}\p{N}_]+/gu;
const onlyHashtags = (line: string) => /^(?:#[\p{L}\p{N}_]+[\s,]*)+$/u.test(line);
const stageDirection = (line: string) => /^[[(].*[\])]$/.test(line);
const unwrap = (line: string) => line.replace(/^[[(]\s*|\s*[\])]$/g, '');
const join = (a: string, b: string) => (a ? `${a} ${b}` : b).trim();

/** Splits long narration at sentence ends into pieces of about `maxWords` words. */
export function splitNarration(text: string, maxWords = 35): string[] {
  const sentences =
    text
      .match(/[^.!?。！？]+[.!?。！？]+["'”’)]*|[^.!?。！？]+$/g)
      ?.map((s) => s.trim())
      .filter(Boolean) ?? [];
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
  brief: string;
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
  const settings: BriefSettings = { notes: [] };
  const given = { title: false, hook: false, cta: false, description: false, hashtags: false, thumbnail: false };
  let structured = false;
  // After "Steps:" / "Storyboard:", each numbered or bulleted line is a scene of its own.
  let listIsScenes = false;
  // Lines under an explicit "Narration:" label are spoken as written, whatever they look like.
  let narrationLabelled = false;
  const empty = (): Draft => ({ narration: '', visual: '', onScreen: '', brief: '' });
  const hasContent = (d: Draft) => !!(d.narration || d.visual || d.onScreen || d.brief);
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
    if (!text || f === 'ignore' || f === 'list') return;
    if (f === 'duration') {
      settings.durationSec = briefDurationSec(text) ?? settings.durationSec;
      return;
    }
    if (f === 'notes') {
      settings.notes.push(text);
      return;
    }
    if (f === 'topic' || f === 'tone' || f === 'style' || f === 'audience' || f === 'music') {
      settings[f] = join(settings[f] ?? '', text);
      return;
    }
    if (f === 'hashtags') {
      for (const t of text.match(HASHTAG) ??
        text
          .split(/[\s,]+/)
          .filter(Boolean)
          .map((w) => `#${w.replace(/^#/, '')}`))
        hashtags.push(t);
      return;
    }
    if (f === 'narration' || f === 'visual' || f === 'onScreen' || f === 'brief') {
      const d = target();
      d[f] = join(d[f], text);
      return;
    }
    top[f] = join(top[f], text);
  };

  const newScene = () => {
    endParagraph();
    current = empty();
    scenes.push(current);
    structured = true;
    narrationLabelled = false;
  };

  for (const rawLine of lines) {
    if (/^\s*(?:[-*_]\s*){3,}$/.test(rawLine) || /^\s*\|?\s*:?-{3,}/.test(rawLine)) continue; // rules and table separators
    const line = plainScriptLine(rawLine);
    const listItem = /^\s*(?:[-*•]|\d{1,2}[.)])\s+\S/.test(rawLine);
    if (!line) {
      // A blank line ends a top-level field and a loose paragraph, not a headed scene.
      if (field && !['narration', 'visual', 'onScreen', 'brief'].includes(field)) field = null;
      if (!current) {
        endParagraph();
        field = null;
      }
      narrationLabelled = false;
      continue;
    }
    if (onlyHashtags(line)) {
      given.hashtags = true;
      add('hashtags', line);
      continue;
    }
    const scene = SCENE_HEADING.exec(line) ?? (labelOf(line) ? null : TIMESTAMP_HEADING.exec(line));
    if (scene) {
      newScene();
      field = 'narration';
      const rest = scene[1]!.trim();
      const lab = rest ? labelOf(rest) : null;
      if (lab) {
        field = lab.field;
        add(lab.field, lab.rest);
        if (lab.field === 'narration') narrationLabelled = true;
      } else if (rest) {
        // "Scene 1 – The forest" names the scene; "Step 2: Explain how clouds form" says what it does. Neither is spoken.
        const r = unwrap(rest).replace(/^[-–—:\s]+/, '');
        add(INSTRUCTION.test(r) && !VISUAL_CUE.test(r) ? 'brief' : 'visual', r);
      }
      continue;
    }
    // A markdown heading that is not a scene ("# Video brief: Why do cats purr?", "## Hook") is the
    // title or a label, never spoken.
    if (/^\s{0,3}#{1,6}\s/.test(rawLine) && !labelOf(line)) {
      const named = LABELS.find(([re]) => re.test(line.toLowerCase().replace(/[:：]\s*$/, '')));
      if (named) {
        current = null;
        endParagraph();
        structured = true;
        field = named[1];
        if (named[1] === 'list') listIsScenes = true;
        narrationLabelled = named[1] === 'narration';
      } else if (!given.title) {
        given.title = true;
        top.title = line.replace(/^(?:(?:video|youtube|tiktok|reel|short)\s+)?(?:brief|script|plan|storyboard|outline|idea)\s*[:：–—-]\s*/i, '');
      }
      continue;
    }
    // A step in a "Steps:" list: its own scene; an instruction or a picture, never spoken as is.
    if (listIsScenes && listItem) {
      const inList = labelOf(line);
      if (!inList || ['narration', 'visual', 'onScreen', 'brief'].includes(inList.field)) {
        newScene();
        field = 'narration';
        // "4. Narration: …" is a step whose words are written; "1. Show the sun…" a picture.
        if (inList) {
          add(inList.field, inList.rest);
          narrationLabelled = inList.field === 'narration';
        } else add(VISUAL_CUE.test(line) ? 'visual' : 'brief', line);
        continue;
      }
    }
    const lab = labelOf(line);
    if (lab) {
      structured = true;
      if (lab.field in given) given[lab.field as keyof typeof given] = true;
      if (lab.field === 'list') {
        current = null;
        endParagraph();
        listIsScenes = true;
        field = null;
        continue;
      }
      narrationLabelled = lab.field === 'narration';
      // Top-level labels (title, hook, CTA…) close the scene above them.
      if (!['narration', 'visual', 'onScreen', 'brief', 'ignore'].includes(lab.field)) {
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
    // on-screen note they are the spoken words again — unless they read as an instruction or a picture.
    if (field && !['narration', 'visual', 'onScreen', 'brief'].includes(field)) {
      add(field, line);
      continue;
    }
    if (!narrationLabelled && VISUAL_CUE.test(line)) {
      structured = true;
      add('visual', line);
      continue;
    }
    if (!narrationLabelled && INSTRUCTION.test(line) && !SPOKEN_CALL.test(line)) {
      structured = true;
      // In a scene it says what that scene should do; elsewhere it is about the whole video.
      if (current) add('brief', line);
      else {
        endParagraph();
        settings.notes.push(line);
      }
      continue;
    }
    add('narration', line);
  }
  endParagraph();
  // "Make a 60 second video about…": a length said in an instruction counts when no Duration label gave one.
  settings.durationSec ??= settings.notes.map((n) => briefDurationSec(n)).find((d) => d !== undefined);

  // Chat-assistant preamble ("Here's your 60-second script:") is not part of the video.
  const preamble = (d: Draft) => /^(sure|okay|ok|absolutely|certainly|here(?:'|’)?s|here is|below is)\b/i.test(d.narration) || /:\s*$/.test(d.narration);
  const before = scenes.length ? loose.filter((d) => !preamble(d)) : loose.filter((d, i) => !(i === 0 && preamble(d)));
  let drafts: Draft[] = [...before, ...scenes].filter(hasContent);
  // Long unheaded paragraphs become several scenes so the pictures change while they are spoken.
  drafts = drafts.flatMap((d) =>
    splitNarration(d.narration || ' ').map((n, i) => ({
      narration: n.trim(),
      visual: i === 0 ? d.visual : '',
      onScreen: i === 0 ? d.onScreen : '',
      brief: i === 0 ? d.brief : '',
    })),
  );
  // The hook opens the video and the CTA / ending close it, unless the scenes already say them.
  const said = (t: string) => drafts.some((d) => d.narration.toLowerCase().includes(t.toLowerCase()));
  if (top.hook && !said(top.hook)) drafts.unshift({ narration: top.hook, visual: '', onScreen: '', brief: '' });
  for (const t of [top.cta, top.ending]) if (t && !said(t)) drafts.push({ narration: t, visual: '', onScreen: '', brief: '' });

  const firstSentence = (t: string) => (t.match(/^[^.!?]+[.!?]?/)?.[0] ?? t).trim();
  const allText = drafts.map((d) => d.narration).join(' ');
  const title = (top.title || settings.topic || firstSentence(drafts[0]?.narration || drafts[0]?.brief || '') || 'My video').slice(0, 120);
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
      visualPrompt: d.visual || (d.narration || d.brief).split(/\s+/).slice(0, 25).join(' '),
      mode: 'TEMPLATE_MOTION' as const,
      claimIds: [],
      visualGiven: !!d.visual,
      brief: d.brief,
    })),
    cta: top.cta,
    ending: top.ending,
    metadata: {
      description,
      caption: firstSentence(description),
      hashtags: [...new Set(hashtags.map((h) => h.replace(/[.,;:!?]+$/, '')))].slice(0, 30),
      thumbnailText: (top.thumbnail || title).split(/\s+/).slice(0, 6).join(' '),
    },
    settings,
    structured,
    given,
  };
}

/** A change made to the owner's words, listed at the final review. */
export interface ScriptChange {
  scene: number;
  removed: string;
  reason: string;
}

const STOP = new Set(
  'the a an and or of to in on at for is are was were be been it its this that with as by from has have had not no but so than then they their there these those which who what when where how about into over also can will just very more most'.split(
    ' ',
  ),
);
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
