import { createHash } from 'node:crypto';
import { KIDS_IMAGE_STYLE, ORIGINALITY_SUFFIX } from '@uvs/shared-types';
import { encodePng } from './png.js';
import { paletteFor, pickSubject, type Shape, shapeDistance } from './subjects.js';
import type { ImageAdapter, ImageInput, ImageResult } from './types.js';

type RGB = [number, number, number];

/** A look for one scene: sky top and bottom, sun, land layers (far to near) and extras. */
interface Theme {
  name: string;
  words: string[];
  skyTop: RGB;
  skyBottom: RGB;
  sun: RGB;
  land: [RGB, RGB, RGB];
  stars?: boolean;
  clouds?: boolean;
  feature: 'hills' | 'sea' | 'forest' | 'city' | 'dunes' | 'planet' | 'snow';
}

const THEMES: Theme[] = [
  {
    name: 'space',
    words: [
      'space',
      'planet',
      'galaxy',
      'star',
      'stars',
      'rocket',
      'astronaut',
      'moon',
      'orbit',
      'universe',
      'cosmos',
      'solar',
      'mars',
      'jupiter',
      'saturn',
    ],
    skyTop: [8, 10, 32],
    skyBottom: [44, 22, 86],
    sun: [250, 214, 120],
    land: [
      [90, 60, 140],
      [70, 46, 120],
      [48, 30, 92],
    ],
    stars: true,
    feature: 'planet',
  },
  {
    name: 'night',
    words: ['night', 'bedtime', 'sleep', 'dream', 'dark', 'owl', 'lullaby', 'midnight', 'evening'],
    skyTop: [14, 22, 58],
    skyBottom: [58, 70, 130],
    sun: [246, 240, 210],
    land: [
      [46, 58, 104],
      [32, 44, 86],
      [20, 30, 64],
    ],
    stars: true,
    feature: 'hills',
  },
  {
    name: 'sea',
    words: [
      'sea',
      'ocean',
      'beach',
      'fish',
      'whale',
      'wave',
      'waves',
      'boat',
      'ship',
      'island',
      'shark',
      'dolphin',
      'coral',
      'water',
      'river',
      'lake',
    ],
    skyTop: [96, 182, 236],
    skyBottom: [200, 234, 250],
    sun: [255, 236, 150],
    land: [
      [64, 160, 210],
      [34, 120, 186],
      [18, 86, 150],
    ],
    clouds: true,
    feature: 'sea',
  },
  {
    name: 'forest',
    words: [
      'forest',
      'tree',
      'trees',
      'jungle',
      'rainforest',
      'wood',
      'woods',
      'garden',
      'plant',
      'plants',
      'leaf',
      'nature',
      'animal',
      'animals',
      'deer',
      'bear',
      'tiger',
      'monkey',
      'bird',
      'birds',
    ],
    skyTop: [128, 200, 232],
    skyBottom: [226, 244, 222],
    sun: [255, 230, 140],
    land: [
      [120, 186, 120],
      [70, 146, 86],
      [38, 104, 62],
    ],
    clouds: true,
    feature: 'forest',
  },
  {
    name: 'city',
    words: [
      'city',
      'town',
      'street',
      'building',
      'buildings',
      'office',
      'business',
      'shop',
      'store',
      'market',
      'bakery',
      'restaurant',
      'cafe',
      'traffic',
      'bike',
      'motorcycle',
      'car',
      'road',
      'tech',
      'technology',
      'computer',
      'phone',
      'app',
    ],
    skyTop: [250, 150, 110],
    skyBottom: [255, 214, 160],
    sun: [255, 244, 200],
    land: [
      [150, 110, 150],
      [96, 72, 120],
      [50, 40, 80],
    ],
    feature: 'city',
  },
  {
    name: 'desert',
    words: ['desert', 'sand', 'camel', 'dune', 'dunes', 'hot', 'summer', 'sun', 'egypt', 'pyramid'],
    skyTop: [250, 186, 98],
    skyBottom: [255, 232, 170],
    sun: [255, 250, 220],
    land: [
      [236, 182, 112],
      [214, 150, 84],
      [182, 116, 64],
    ],
    feature: 'dunes',
  },
  {
    name: 'snow',
    words: [
      'snow',
      'winter',
      'ice',
      'cold',
      'mountain',
      'mountains',
      'himalaya',
      'everest',
      'penguin',
      'polar',
      'christmas',
      'trek',
      'trekking',
    ],
    skyTop: [150, 190, 230],
    skyBottom: [228, 240, 252],
    sun: [255, 250, 230],
    land: [
      [206, 222, 240],
      [170, 196, 226],
      [126, 160, 204],
    ],
    clouds: true,
    feature: 'snow',
  },
  {
    name: 'meadow',
    words: [
      'cat',
      'dog',
      'kitten',
      'puppy',
      'farm',
      'cow',
      'rabbit',
      'flower',
      'flowers',
      'meadow',
      'grass',
      'field',
      'spring',
      'happy',
      'play',
      'kids',
      'child',
      'children',
      'school',
      'family',
      'home',
      'house',
    ],
    skyTop: [120, 196, 244],
    skyBottom: [214, 240, 255],
    sun: [255, 226, 110],
    land: [
      [150, 210, 120],
      [110, 186, 96],
      [74, 152, 76],
    ],
    clouds: true,
    feature: 'hills',
  },
];

const MEADOW = THEMES[THEMES.length - 1] as Theme;

const hashOf = (s: string) => createHash('sha256').update(s).digest();

function mulberry(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** The scene's theme: the first theme named by a word of the prompt, else one picked by its hash. */
export function themeFor(prompt: string): string {
  return pickTheme(prompt).name;
}

/** The subject drawn in front of the scene (a bird, a bee, a car…), or null for scenery only. */
export function subjectFor(prompt: string): string | null {
  return pickSubject(sceneText(prompt))?.name ?? null;
}

/** The scene's own words: the house look and the originality rule say nothing about the scene. */
const sceneText = (prompt: string) =>
  prompt.replace(KIDS_IMAGE_STYLE, ' ').replace(ORIGINALITY_SUFFIX, ' ');

function pickTheme(full: string): Theme {
  const prompt = sceneText(full);
  const words = prompt.toLowerCase().split(/[^\p{L}\p{N}]+/u);
  let best: Theme | null = null;
  let bestAt = Infinity;
  for (const t of THEMES) {
    const at = words.findIndex((w) => t.words.includes(w));
    if (at >= 0 && at < bestAt) {
      best = t;
      bestAt = at;
    }
  }
  if (best) return best;
  // No setting named: the subject's own (a parrot in the forest, a fish in the sea).
  const subject = pickSubject(prompt);
  const home = subject ? THEMES.find((t) => t.name === subject.theme) : undefined;
  return home ?? THEMES[hashOf(prompt).readUInt32BE(4) % THEMES.length] ?? MEADOW;
}

const mix = (a: RGB, b: RGB, t: number): RGB => [
  a[0] + (b[0] - a[0]) * t,
  a[1] + (b[1] - a[1]) * t,
  a[2] + (b[2] - a[2]) * t,
];
const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);
/** Coverage of an edge one pixel wide: soft edges without supersampling. */
const edge = (d: number, px: number) => clamp01(0.5 - d / px);

interface Layer {
  /** Height of the land at x (0..1 of image height from the top). */
  y: (x: number) => number;
  color: RGB;
}

/**
 * Original flat-art illustrations drawn in-house, free and offline: a sky, a sun or moon, and
 * layered land shaped for the scene (hills, sea, forest, city, dunes, snow peaks or a planet).
 * The theme comes from the prompt's words and the shapes from its hash and the seed, so each
 * scene gets its own picture and the same prompt always draws the same one. Nothing is fetched
 * or copied: every pixel is computed here, so the picture is owned outright.
 */
export class IllustrationImageAdapter implements ImageAdapter {
  readonly provider = 'illustration';
  readonly model = 'flat-art-1';

  generate(input: ImageInput): Promise<ImageResult> {
    // Drawn at up to 960 px on the long side; the renderer scales it to the output size.
    const scale = Math.min(1, 960 / Math.max(input.width, input.height));
    const width = Math.max(16, Math.round(input.width * scale));
    const height = Math.max(16, Math.round(input.height * scale));
    const image = drawIllustration(input.prompt, width, height, input.seed, input.look);
    return Promise.resolve({
      image,
      mimeType: 'image/png',
      extension: 'png',
      width,
      height,
    });
  }
}

/**
 * Where the scene's subject stands and how big it is, as fractions of the picture: it stays in
 * the upper middle, between the scene's on-screen text at the top (10–15 %), the title card in
 * the centre (50 %) and the captions in the bottom safe area (60–80 %), so no text covers it.
 */
export const SUBJECT_BAND = { top: 0.16, ground: 0.44 } as const;

/** The land is raised when a subject is drawn, so it stands on ground, not in the sky. */
const LAND_BASES = [0.62, 0.72, 0.84] as const;
const LAND_BASES_WITH_SUBJECT = [0.4, 0.5, 0.64] as const;

export interface SubjectLayout {
  name: string;
  /** Palette index passed to the subject's `draw`. */
  palette: number;
  /** Top and bottom of the subject's box, 0..1 of the picture height. */
  top: number;
  bottom: number;
}

/** The subject's name, palette and vertical extent for a scene, or null for scenery only. */
export function subjectLayout(
  prompt: string,
  width: number,
  height: number,
  seed?: number,
  look?: string,
): SubjectLayout | null {
  return layoutOf(prompt, width, height, seed, look, mulberry(rngSeed(prompt, seed)));
}

const rngSeed = (prompt: string, seed?: number) =>
  hashOf(prompt).readUInt32BE(0) ^ ((seed ?? 0) >>> 0);

function layoutOf(
  prompt: string,
  width: number,
  height: number,
  seed: number | undefined,
  look: string | undefined,
  rnd: () => number,
): (SubjectLayout & { size: number; cx: number; ground: number }) | null {
  const text = sceneText(prompt);
  const subject = pickSubject(text);
  if (!subject) return null;
  const short = Math.min(width, height);
  // Half-size in short-side units, capped so the subject fits inside the band (landscape).
  const wanted = 0.2 + rnd() * 0.06;
  const cx = 0.36 + rnd() * 0.28;
  const ground = SUBJECT_BAND.ground - rnd() * 0.02;
  const size = Math.min(wanted, ((ground - SUBJECT_BAND.top) * height) / (1.95 * short));
  // The same colour in every scene: the project's seed (or the subject itself), not the prompt.
  const fallback = seed ?? hashOf(subject.name).readUInt32BE(0);
  const palette = paletteFor(subject, look ? [text, look] : [text], fallback);
  const half = (size * short) / height;
  return {
    name: subject.name,
    palette,
    size,
    cx,
    ground,
    top: ground - 1.95 * half,
    bottom: ground,
  };
}

export function drawIllustration(
  prompt: string,
  width: number,
  height: number,
  seed?: number,
  look?: string,
): Uint8Array {
  const theme = pickTheme(prompt);
  const rnd = mulberry(rngSeed(prompt, seed));
  // Laid out first (its own random draws), so the land can make room for it.
  const layout = layoutOf(
    prompt,
    width,
    height,
    seed,
    look,
    mulberry(rngSeed(prompt, seed) ^ 0x5bd1e995),
  );
  const subject = layout ? pickSubject(sceneText(prompt)) : null;
  const px = 1 / Math.min(width, height);
  const aspect = width / height;

  // Sun or moon.
  const sunX = 0.15 + rnd() * 0.7;
  const sunY = 0.14 + rnd() * 0.16;
  const sunR = 0.06 + rnd() * 0.04;

  // Stars.
  const stars = theme.stars
    ? Array.from({ length: 90 }, () => ({ x: rnd(), y: rnd() * 0.65, r: 0.0015 + rnd() * 0.003 }))
    : [];

  // Clouds: each a row of puffs.
  const clouds = theme.clouds
    ? Array.from({ length: 2 + Math.floor(rnd() * 3) }, () => {
        const cx = rnd();
        const cy = 0.08 + rnd() * 0.25;
        const s = 0.03 + rnd() * 0.03;
        return [-1.4, -0.5, 0.4, 1.3].map((o, i) => ({
          x: cx + o * s * 1.3,
          y: cy - (i === 1 || i === 2 ? s * 0.5 : 0),
          r: s * (i === 1 || i === 2 ? 1.25 : 0.9),
          base: cy + s * 0.6,
        }));
      })
    : [];

  // Land layers, far to near.
  const waves = (base: number, amp: number, freq: number) => {
    const p1 = rnd() * 6.28;
    const p2 = rnd() * 6.28;
    const f2 = freq * (1.7 + rnd());
    return (x: number) =>
      base + amp * (Math.sin(x * freq * 6.28 + p1) * 0.65 + Math.sin(x * f2 * 6.28 + p2) * 0.35);
  };
  const layers: Layer[] = [];
  const bases = layout ? LAND_BASES_WITH_SUBJECT : LAND_BASES;
  for (let i = 0; i < 3; i++) {
    const base = bases[i] ?? 0.8;
    const color = theme.land[i] ?? theme.land[0];
    let y: (x: number) => number;
    switch (theme.feature) {
      case 'sea':
        y = i === 0 ? waves(base - 0.04, 0.005, 3) : waves(base, 0.012, 5 + i * 3);
        break;
      case 'snow':
      case 'planet': {
        if (theme.feature === 'snow' || i > 0) {
          const peaks = Array.from({ length: 3 + Math.floor(rnd() * 3) }, () => ({
            x: rnd(),
            h: 0.12 + rnd() * (0.18 - i * 0.04),
            w: 0.12 + rnd() * 0.1,
          }));
          const floor = base + 0.04;
          y = (x) =>
            Math.min(floor, ...peaks.map((p) => floor - p.h + (Math.abs(x - p.x) / p.w) * p.h));
        } else y = () => 2;
        break;
      }
      case 'dunes':
        y = waves(base, 0.03 + i * 0.01, 1 + i * 0.6);
        break;
      default:
        y = waves(base, 0.035 - i * 0.008, 1.2 + i * 0.8);
    }
    layers.push({ y, color });
  }

  // City skyline sits between the far and middle layer.
  const buildings =
    theme.feature === 'city'
      ? (() => {
          const list: { x0: number; x1: number; top: number; c: RGB }[] = [];
          let x = -0.02;
          while (x < 1.02) {
            const w = 0.04 + rnd() * 0.07;
            list.push({
              x0: x,
              x1: x + w,
              top: 0.32 + rnd() * 0.3,
              c: mix(theme.land[1], theme.land[2], rnd()),
            });
            x += w + rnd() * 0.01;
          }
          return list;
        })()
      : [];

  // Trees stand on the middle and near layers.
  const trees =
    theme.feature === 'forest' || theme.feature === 'snow' || theme.name === 'meadow'
      ? Array.from({ length: theme.feature === 'forest' ? 18 : 7 }, () => {
          const layer = 1 + Math.floor(rnd() * 2);
          const x = rnd();
          const h = (0.08 + rnd() * 0.08) * (layer === 2 ? 1.3 : 1);
          return { x, layer, h, ground: 0 };
        })
      : [];
  for (const t of trees) t.ground = (layers[t.layer]?.y(t.x) ?? 1) + 0.01;
  const treeColor = (layer: number): RGB =>
    theme.feature === 'snow'
      ? [54, 96, 86]
      : mix(theme.land[layer] ?? theme.land[2], [20, 50, 30], 0.35);

  // Planet with a ring, for space.
  const planet =
    theme.feature === 'planet'
      ? { x: 0.25 + rnd() * 0.5, y: 0.42 + rnd() * 0.08, r: 0.16 + rnd() * 0.06, c: theme.land[0] }
      : null;

  // The scene's subject, standing on the near ground: what the scene is about, not only where.
  const short = Math.min(width, height);
  const sub =
    subject && layout
      ? (() => {
          const { size } = layout; // half-size, in short-side units
          const cxPx = layout.cx * width;
          const groundPx = layout.ground * height;
          const cyPx = groundPx - size * short;
          const shapes: Shape[] = subject.draw(layout.palette);
          return { size, cxPx, cyPx, groundPx, shapes };
        })()
      : null;

  return encodePng(width, height, (ix, iy) => {
    const x = ix / width;
    const y = iy / height;
    // Distances in the short-side unit so circles stay round.
    const dx = (fx: number) => (x - fx) * (aspect >= 1 ? aspect : 1);
    const dy = (fy: number) => (y - fy) * (aspect >= 1 ? 1 : 1 / aspect);

    let c = mix(
      theme.skyTop,
      theme.skyBottom,
      Math.pow(y / 0.85, 1.1) > 1 ? 1 : Math.pow(y / 0.85, 1.1),
    );

    for (const s of stars) {
      // Cheap bounds check first: most pixels are nowhere near a star.
      if (Math.abs(y - s.y) > 0.01 || Math.abs(x - s.x) > 0.01) continue;
      const d = Math.hypot(dx(s.x), dy(s.y)) - s.r;
      if (d < px) c = mix(c, [255, 255, 240], edge(d, px) * 0.9);
    }

    // Sun glow and disc.
    const sd = Math.hypot(dx(sunX), dy(sunY));
    c = mix(c, theme.sun, clamp01(1 - (sd - sunR) / (sunR * 2.2)) * 0.35);
    c = mix(c, theme.sun, edge(sd - sunR, px));

    if (planet) {
      const pd = Math.hypot(dx(planet.x), dy(planet.y));
      const inPlanet = edge(pd - planet.r, px);
      if (inPlanet > 0) {
        const shade = clamp01(0.5 + (dx(planet.x) + dy(planet.y)) / (planet.r * 2.2));
        const band = Math.sin((dy(planet.y) / planet.r) * 9) * 0.08;
        c = mix(c, mix(mix(planet.c, [230, 200, 255], 0.3 + band), planet.c, shade), inPlanet);
      }
      const ringX = dx(planet.x) / (planet.r * 1.9);
      const ringY = dy(planet.y) / (planet.r * 0.38);
      const rr = Math.hypot(ringX, ringY);
      const front = dy(planet.y) > 0 || pd > planet.r;
      if (front && rr > 0.78 && rr < 1) c = mix(c, [236, 210, 160], 0.85);
    }

    for (const puffs of clouds) {
      let cover = 0;
      for (const p of puffs) {
        if (y > p.base || y < p.y - p.r * 2 || Math.abs(x - p.x) > p.r * 2) continue;
        cover = Math.max(cover, edge(Math.hypot(dx(p.x), dy(p.y)) - p.r, px));
      }
      if (cover > 0) c = mix(c, [255, 255, 255], cover * 0.92);
    }

    for (let i = 0; i < layers.length; i++) {
      const L = layers[i];
      if (!L) continue;
      if (i === 1) {
        for (const b of buildings) {
          if (x < b.x0 || x > b.x1 || y < b.top) continue;
          c = b.c;
          // Lit windows on a grid.
          const wx = ((x - b.x0) / 0.014) % 1;
          const wy = ((y - b.top) / 0.03) % 1;
          if (x - b.x0 > 0.008 && b.x1 - x > 0.008 && wx > 0.35 && wy > 0.4 && wy < 0.8) {
            const lit =
              (Math.floor((x - b.x0) / 0.014) * 7 + Math.floor((y - b.top) / 0.03) * 13) % 5;
            if (lit < 3) c = [255, 222, 140];
          }
        }
      }
      const top = L.y(x);
      const cover = edge(top - y, px);
      if (cover > 0) {
        let col = L.color;
        // Snow caps on peaks.
        if (theme.feature === 'snow' && y < top + 0.03) col = mix(col, [255, 255, 255], 0.75);
        // A gentle light-to-shadow fall-off within each layer.
        col = mix(col, mix(col, [0, 0, 0], 0.18), clamp01((y - top) / 0.35));
        c = mix(c, col, cover);
      }
      for (const t of trees) {
        if (t.layer !== i) continue;
        const ground = t.ground;
        const tipY = ground - t.h;
        if (y < tipY || y > ground) continue;
        const half = (y - tipY) * 0.22 * (aspect >= 1 ? 1 : 1 / aspect);
        const d = Math.abs(dx(t.x)) - half;
        const cov = edge(d, px);
        if (cov > 0) c = mix(c, treeColor(i), cov);
      }
    }

    if (sub) {
      const sx = (ix - sub.cxPx) / (sub.size * short);
      const sy = (iy - sub.cyPx) / (sub.size * short);
      // Ground shadow, then the shapes back to front.
      const sh = Math.hypot(sx / 0.9, (iy - sub.groundPx) / (sub.size * short * 0.12)) - 1;
      if (sh < 0) c = mix(c, [0, 0, 0], clamp01(-sh * 3) * 0.25);
      if (sx > -1.15 && sx < 1.15 && sy > -1.15 && sy < 1.15) {
        const spx = 1 / (sub.size * short);
        for (const shape of sub.shapes) {
          const d = shapeDistance(shape, sx, sy);
          if (d < spx) c = mix(c, shape.c, edge(d, spx));
        }
      }
    }

    // Soft vignette.
    const v = Math.hypot(x - 0.5, y - 0.5);
    c = mix(c, [0, 0, 0], clamp01((v - 0.45) * 0.5));
    return [Math.round(c[0]), Math.round(c[1]), Math.round(c[2])];
  });
}
