/**
 * Originality guard for generated pictures and characters (owner rule: nothing in a video may copy
 * a character, mascot, brand or studio look that belongs to someone else).
 *
 * Image models draw famous characters when a prompt names them, so names are removed from image
 * prompts before they reach a provider, and refused in a brief's own mascot.
 */

/** Studios, channels and brands whose look is theirs: "in the style of X" is dropped from prompts. */
const PROTECTED_STYLES = [
  'disney',
  'pixar',
  'dreamworks',
  'studio ghibli',
  'ghibli',
  'illumination entertainment',
  'nickelodeon',
  'nick jr',
  'cartoon network',
  'warner bros',
  'looney tunes',
  'hanna barbera',
  'sanrio',
  'pinkfong',
  'cocomelon',
  'moonbug',
  'little baby bum',
  'super simple songs',
  'chuchu tv',
  'blippi',
  'marvel comics',
  'marvel studios',
  'dc comics',
  'nintendo',
  'lego',
  'sesame street',
  'muppets',
  'hasbro',
  'mattel',
  'barbie',
];

/** Characters and franchises owned by others: replaced with "original character" in prompts. */
const PROTECTED_CHARACTERS = [
  'mickey mouse',
  'minnie mouse',
  'mickey',
  'minnie',
  'donald duck',
  'daisy duck',
  'pluto the dog',
  'winnie the pooh',
  'pooh bear',
  'tigger',
  'eeyore',
  'queen elsa',
  'elsa',
  'olaf',
  'simba',
  'moana',
  'buzz lightyear',
  'toy story',
  'lightning mcqueen',
  'finding nemo',
  'lilo and stitch',
  'encanto',
  'shrek',
  'minions',
  'despicable me',
  'kung fu panda',
  'peppa pig',
  'peppa',
  'george pig',
  'bluey',
  'paw patrol',
  'baby shark',
  'masha and the bear',
  'dora the explorer',
  'spongebob',
  'patrick star',
  'pikachu',
  'pokemon',
  'pokémon',
  'super mario',
  'luigi',
  'sonic the hedgehog',
  'hello kitty',
  'thomas the tank engine',
  'bob the builder',
  'fireman sam',
  'teletubbies',
  'tinky winky',
  'elmo',
  'cookie monster',
  'barney the dinosaur',
  'caillou',
  'curious george',
  'paddington bear',
  'peter rabbit',
  'gruffalo',
  'hey duggee',
  'pj masks',
  'octonauts',
  'daniel tiger',
  'gabby\u2019s dollhouse',
  "gabby's dollhouse",
  'pocoyo',
  'cry babies',
  'lol surprise',
  'spider man',
  'spiderman',
  'batman',
  'superman',
  'iron man',
  'incredible hulk',
  'harry potter',
  'garfield',
  'snoopy',
  'scooby doo',
  'tom and jerry',
  'bugs bunny',
  'tweety',
  'totoro',
  'yoshi',
  'doraemon',
  'nobita',
  'shin chan',
  'shinchan',
  'chhota bheem',
  'chota bheem',
  'motu patlu',
  'little singham',
  'oggy and the cockroaches',
  'mr bean',
];

/** "spider man" also matches "Spider-Man", "spider_man" and "SpiderMan". */
const pattern = (name: string) =>
  name
    .split(/\s+/)
    .map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/'|\u2019/g, "['\u2019]?"))
    .join('[\\s\\-_]*');

const boundary = (body: string) => `(?<![\\p{L}\\p{N}])(?:${body})(?![\\p{L}\\p{N}])`;

// Longest names first, so "mickey mouse" is matched before "mickey".
const byLength = (a: string, b: string) => b.length - a.length;
const STYLE_RE = new RegExp(
  boundary(
    `(?:(?:in\\s+)?(?:the\\s+)?(?:art\\s+|animation\\s+|visual\\s+)?(?:style|look)\\s+of\\s+)?` +
      `(?:${[...PROTECTED_STYLES].sort(byLength).map(pattern).join('|')})` +
      `(?:['\u2019]s)?(?:[\\s\\-]*(?:style|styled|look|inspired|like|movie|film|animation|cartoon))?`,
  ),
  'giu',
);
const CHARACTER_RE = new RegExp(
  boundary(
    `(?:${[...PROTECTED_CHARACTERS].sort(byLength).map(pattern).join('|')})` + `(?:['\u2019]s)?`,
  ),
  'giu',
);
const ANY_RE = new RegExp(`${STYLE_RE.source}|${CHARACTER_RE.source}`, 'giu');

/** Names of others' characters, studios or brands found in a text, as written there. */
export function findProtectedNames(text: string): string[] {
  return [...new Set([...text.matchAll(ANY_RE)].map((m) => m[0].trim()))];
}

/** The text with others' characters replaced by "original character" and studio looks removed. */
export function stripProtectedNames(text: string): string {
  return text
    .replace(CHARACTER_RE, 'original character')
    .replace(STYLE_RE, '')
    .replace(/\s+([,;.:!?])/g, '$1')
    .replace(/([,;:])(\s*[,;:])+/g, '$1')
    .replace(/^[\s,;:]+|[\s,;:]+$/g, '')
    .replace(/\s{2,}/g, ' ');
}

/** Added to every generated image prompt: the model draws new designs, never someone else's. */
export const ORIGINALITY_SUFFIX =
  'original character design made only for this video, not based on any existing character, ' +
  'mascot, brand or franchise; no logos, no text, no watermark';

/** Look used for kids' videos when no style is configured: a generic 3D cartoon, no studio named. */
export const KIDS_IMAGE_STYLE =
  "3D animated children's cartoon, cute characters with big expressive eyes and soft rounded " +
  'shapes, bright cheerful colours, soft warm lighting, family-friendly';

/** An image prompt that is safe to send: protected names removed, house style and the rule added. */
export function originalImagePrompt(prompt: string, style?: string | null): string {
  const scene = stripProtectedNames(prompt);
  const look = style ? stripProtectedNames(style) : '';
  return [look, scene, ORIGINALITY_SUFFIX].filter(Boolean).join('. ');
}
