import type { ContentCategory, ContentType, Language } from '@uvs/shared-types';
import type { ContentIntent } from './intent.js';
import { parseUnderstandingPayload } from './prompt.js';
import { detectRiskSignals } from './signals.js';

const CATEGORY_KEYWORDS: [ContentCategory, RegExp][] = [
  [
    'AUTOMOTIVE_PRODUCTS',
    /\b(motorcycles?|motorbikes?|bikes?|scooters?|cars?|trucks?|engines?|honda|yamaha|bajaj|royal enfield|ktm|suzuki|toyota|tesla|horsepower|mileage|cc\b)/i,
  ],
  [
    'ANIMALS_NATURE',
    /\b(cats?|dogs?|animals?|birds?|fish|whales?|elephants?|tigers?|insects?|(honey)?bees?|butterfl(y|ies)|ants?|forests?|rivers?|plants?|wildlife|purr\w*|species)\b/i,
  ],
  [
    'SCIENCE_TECHNOLOGY',
    /\b(science|physics|chemistry|biology|space|planets?|stars?|moon|black holes?|gravity|atoms?|robots?|ai|computers?|technology|volcano\w*|photosynthesis)\b/i,
  ],
  [
    'HISTORY_CULTURE',
    /\b(history|historical|ancient|empire|kings?|queens?|war|festival|culture|tradition\w*|dynasty|century|revolution|temples?|heritage)\b/i,
  ],
  [
    'CHILDRENS_EDUCATION',
    /\b(kids?|children|preschool|alphabet|counting|abc|nursery|lesson|grade \d+|learn(ing)? (to|about))\b/i,
  ],
  [
    'ENTERTAINMENT_LIFESTYLE',
    /\b(recipes?|cooking|travel|fashion|fitness|movies?|music|celebrit\w*|lifestyle|games?)\b/i,
  ],
];

const FICTION =
  /\b(story|stories|tale|fairy ?tale|bedtime|once upon|fable|imaginary|fictional|character|adventure of|dragon|princess|wizard|rhymes?|nursery|lullaby|sing-?along)\b/i;
const INSTRUCTIONAL =
  /\b(how to|how do (i|you)|step[- ]by[- ]step|steps|tutorial|guide to|diy|make your own|maintenance|fix|install|tips for)\b/i;
const OPINION =
  /\b(best|worst|top \d+|ranking|review|my opinion|should you|worth it|vs\.?|versus|compare|recommend\w*)\b/i;
/** Nepali story words. `\b` does not work with Devanagari, so these match without it. */
const FICTION_NE = /(कथा|कहानी|परीकथा|बालगीत|लोरी|काल्पनिक)/u;
const FACT_IN_STORY_NE = /(तथ्य|विज्ञान|वैज्ञानिक|इतिहास|ऐतिहासिक|वास्तविक|सत्य कथा)/u;
/** A story that teaches real-world facts. "wants to learn to swim" is a plot, not a lesson. */
const FACT_IN_STORY =
  /\b(learn(s|ing)? (about|how)|teach\w* (\w+ )?(about|how)|educational|facts?|real[- ]life|real world|science|scientific|true story|history|historical)\b/i;

const FILLER =
  /^(please\s+)?(can you\s+|could you\s+)?(make|create|generate|produce|write|do|i want|i'd like|i need)?\s*(me\s+)?(an?\s+)?(short\s+|quick\s+|fun\s+|simple\s+)*(\d+[- ]?(s|sec|second|seconds|min|minute|minutes)\s+)?(youtube\s+|tiktok\s+|instagram\s+)?(video|short|reel|clip|explainer|story|tale)?\s*(about|on|explaining|showing|of|for)?\s*/i;
const VAGUE =
  /^(something|anything|stuff|a video|video|content|it|this|that|whatever|something (cool|fun|interesting|viral))?[.!?]*$/i;

function durationFrom(text: string): number | null {
  const m = /(\d+(?:\.\d+)?)\s*[- ]?(s|sec|secs|seconds?|m|min|mins|minutes?)\b/i.exec(text);
  if (!m?.[1] || !m[2]) return null;
  const n = Number(m[1]) * (m[2].toLowerCase().startsWith('m') ? 60 : 1);
  return n >= 10 && n <= 600 ? Math.round(n) : null;
}

function agesFrom(text: string): {
  ageMin: number | null;
  ageMax: number | null;
  description: string;
} {
  const range =
    /\bages?\s*(\d{1,2})\s*(?:-|–|to)\s*(\d{1,2})\b/i.exec(text) ??
    /\b(\d{1,2})\s*(?:-|–|to)\s*(\d{1,2})[- ]year[- ]olds?\b/i.exec(text);
  if (range?.[1] && range[2]) {
    const [a, b] = [Number(range[1]), Number(range[2])].sort((x, y) => x - y) as [number, number];
    return { ageMin: a, ageMax: b, description: `Ages ${String(a)}–${String(b)}` };
  }
  if (/\b(toddlers?|preschool\w*)\b/i.test(text))
    return { ageMin: 2, ageMax: 5, description: 'Young children' };
  if (/\b(kids?|children|child)\b/i.test(text))
    return { ageMin: 6, ageMax: 12, description: 'Children' };
  if (/\bteens?|teenagers?\b/i.test(text))
    return { ageMin: 13, ageMax: 17, description: 'Teenagers' };
  return { ageMin: null, ageMax: null, description: 'General audience' };
}

const NOT_ENTITIES =
  /^(I|A|An|The|About|Make|Create|Please|Video|Why|How|What|When|Where|Who|Ignore|Nepali|English)$/;

function entitiesFrom(text: string): ContentIntent['entities'] {
  const out = new Map<string, ContentIntent['entities'][number]>();
  for (const line of text.split('\n')) {
    // Capitalised names that do not start a sentence or line, plus model names like "Classic 350".
    for (const m of line.matchAll(
      /(?<=[a-z0-9,]\s)([A-Z][a-z][a-zA-Z]*(?:\s+(?:[A-Z][a-zA-Z]+|\d{2,4}))*)\b/g,
    )) {
      const name = m[1];
      if (!name || NOT_ENTITIES.test(name)) continue;
      out.set(name.toLowerCase(), { name, type: /\d/.test(name) ? 'PRODUCT' : 'OTHER' });
    }
  }
  return [...out.values()].slice(0, 10);
}

/** "cinematic educational video about parrots" → "parrots": style words before a format word go. */
const STYLED_FORMAT =
  /^(?:[\p{L}'-]+\s+){0,4}?(?:video|short|reel|clip|explainer|documentary|film|story|tale)\s+(?:about|on|of|explaining|showing)\s+(.+)$/iu;

function topicFrom(text: string): string {
  const firstSentence = text.split(/[.!?\n]/)[0] ?? '';
  const bare = firstSentence.replace(FILLER, '').trim();
  return (STYLED_FORMAT.exec(bare)?.[1] ?? bare)
    .replace(/\b(for|to)\s+(kids|children|adults|teens|beginners)\b.*$/i, '')
    .replace(/\bin\s+(nepali|english)\b/i, '')
    .replace(/\b\d+\s*[- ]?(s|sec|seconds?|min|minutes?)\b/i, '')
    .trim()
    .replace(/\s+/g, ' ')
    .replace(/[\s,;:–-]+$/, '')
    .slice(0, 200);
}

/**
 * Deterministic, keyless approximation of the understanding model. Used by the mock adapter
 * in tests and when no AI provider is configured locally. Not used in production.
 */
export function heuristicIntent(input: string): ContentIntent {
  const payload = parseUnderstandingPayload(input);
  const last = [...payload.conversation].reverse().find((t) => t.role === 'user')?.content ?? '';
  const earlier = payload.conversation
    .filter((t) => t.role === 'user')
    .map((t) => t.content)
    .join('\n');
  const text = `${earlier}\n${payload.attachments.map((a) => a.text).join('\n')}`.trim();

  const fiction = FICTION.test(text) || FICTION_NE.test(text);
  let contentType: ContentType = 'FACTUAL';
  if (fiction)
    contentType = FACT_IN_STORY.test(text) || FACT_IN_STORY_NE.test(text) ? 'MIXED' : 'FICTIONAL';
  else if (INSTRUCTIONAL.test(text)) contentType = 'INSTRUCTIONAL';
  else if (OPINION.test(text)) contentType = 'OPINION';

  let category: ContentCategory =
    CATEGORY_KEYWORDS.find(([, re]) => re.test(text))?.[0] ??
    (payload.project.category as ContentCategory);
  if (fiction && category === 'OTHER') category = 'FICTION_STORYTELLING';
  if (contentType === 'FICTIONAL') category = 'FICTION_STORYTELLING';

  // Clarifications refine the original request, so the topic comes from the first concrete message.
  const topic =
    payload.conversation
      .filter((t) => t.role === 'user')
      .map((t) => topicFrom(t.content))
      .find((t) => t.length > 0 && !VAGUE.test(t)) ?? '';
  const vague = topic === '' || VAGUE.test(topic) || topic.split(/\s+/).length < 1;
  const language: Language =
    /[ऀ-ॿ]/.test(last) || /\bin nepali\b/i.test(text)
      ? 'ne'
      : (payload.preferences.language ?? payload.project.defaultLanguage);
  const risk = detectRiskSignals(text);
  const audience = agesFrom(text);
  const durationSec = payload.preferences.durationSec ?? durationFrom(text);

  return {
    summary: vague
      ? 'The request does not name a clear topic yet.'
      : `A ${contentType.toLowerCase()} video about ${topic}${audience.ageMax !== null ? ` for ${audience.description.toLowerCase()}` : ''}.`,
    topic: vague ? '' : topic,
    title: vague ? '' : topic.charAt(0).toUpperCase() + topic.slice(1, 120),
    contentType,
    category,
    entities: entitiesFrom(text),
    audience,
    language,
    durationSec,
    deliverables: ['SHORT_VIDEO'],
    riskLevel: risk.floor,
    riskSignals: risk.signals,
    factualClaimsExpected: contentType !== 'FICTIONAL',
    needsClarification: vague,
    clarifyingQuestions: vague ? ['What topic or subject should the video be about?'] : [],
  };
}
