/**
 * Simple flat-art subjects drawn over the in-house illustrations, so a picture shows what the
 * scene is about (a parrot, a bee, a car…) even without an image key. Every shape is defined
 * here and computed pixel by pixel: nothing is fetched or copied.
 */
type RGB = [number, number, number];

/** One filled shape in the subject's own box: x and y from -1 to 1, y pointing down. */
export type Shape =
  | { k: 'ellipse'; x: number; y: number; rx: number; ry: number; rot?: number; c: RGB }
  | { k: 'tri'; p: [number, number, number, number, number, number]; c: RGB }
  | { k: 'rect'; x0: number; y0: number; x1: number; y1: number; r?: number; c: RGB };

export interface Subject {
  name: string;
  words: string[];
  /** The setting it belongs in, used when the prompt names none. */
  theme: string;
  /** Shapes, back to front, for one palette (see `paletteFor`). */
  draw: (pick: number) => Shape[];
  /** Colour words naming each palette, in palette order ("ginger" → the first cat). */
  tones?: string[][];
}

const PARROT: [RGB, RGB, RGB][] = [
  [
    [220, 40, 45],
    [250, 200, 40],
    [40, 110, 200],
  ],
  [
    [40, 170, 80],
    [250, 210, 50],
    [220, 60, 50],
  ],
  [
    [40, 120, 210],
    [250, 200, 40],
    [30, 160, 90],
  ],
];
const at = <T>(list: T[], i: number): T => list[i % list.length] as T;
const DARK: RGB = [30, 30, 36];
const WHITE: RGB = [250, 250, 250];

export const SUBJECTS: Subject[] = [
  {
    name: 'bird',
    theme: 'forest',
    words: [
      'bird',
      'parrot',
      'macaw',
      'parakeet',
      'eagle',
      'owl',
      'sparrow',
      'robin',
      'pigeon',
      'hen',
      'chicken',
      'duck',
      'penguin',
      'flamingo',
      'peacock',
      'crow',
      'hummingbird',
      'cockatoo',
    ],
    draw: (n) => {
      const [body, beak, wing] = at(PARROT, n);
      return [
        { k: 'tri', p: [-0.1, 0.35, -0.75, 0.95, -0.35, 1.0], c: wing },
        { k: 'ellipse', x: 0, y: 0.15, rx: 0.42, ry: 0.6, rot: -0.35, c: body },
        { k: 'ellipse', x: -0.05, y: 0.2, rx: 0.22, ry: 0.45, rot: -0.35, c: wing },
        { k: 'ellipse', x: 0.22, y: -0.5, rx: 0.3, ry: 0.3, c: body },
        { k: 'tri', p: [0.42, -0.6, 0.72, -0.42, 0.44, -0.3], c: beak },
        { k: 'ellipse', x: 0.28, y: -0.56, rx: 0.07, ry: 0.07, c: WHITE },
        { k: 'ellipse', x: 0.29, y: -0.56, rx: 0.035, ry: 0.035, c: DARK },
        { k: 'rect', x0: -0.05, y0: 0.7, x1: 0.02, y1: 0.9, c: [90, 70, 50] },
        { k: 'rect', x0: 0.1, y0: 0.7, x1: 0.17, y1: 0.9, c: [90, 70, 50] },
      ];
    },
  },
  {
    name: 'bee',
    theme: 'meadow',
    words: ['bee', 'bees', 'honey', 'beehive', 'hive', 'wasp', 'bumblebee', 'pollen'],
    draw: () => [
      { k: 'ellipse', x: -0.25, y: -0.45, rx: 0.3, ry: 0.42, rot: -0.5, c: [220, 235, 250] },
      { k: 'ellipse', x: 0.2, y: -0.45, rx: 0.3, ry: 0.42, rot: 0.5, c: [220, 235, 250] },
      { k: 'ellipse', x: 0, y: 0.1, rx: 0.65, ry: 0.42, c: [250, 200, 40] },
      { k: 'rect', x0: -0.28, y0: -0.3, x1: -0.12, y1: 0.5, c: DARK },
      { k: 'rect', x0: 0.05, y0: -0.3, x1: 0.21, y1: 0.5, c: DARK },
      { k: 'tri', p: [-0.62, 0.0, -0.9, 0.1, -0.62, 0.2], c: DARK },
      { k: 'ellipse', x: 0.62, y: 0.05, rx: 0.25, ry: 0.25, c: DARK },
      { k: 'ellipse', x: 0.7, y: 0.0, rx: 0.06, ry: 0.06, c: WHITE },
    ],
  },
  {
    name: 'fish',
    theme: 'sea',
    words: ['fish', 'goldfish', 'shark', 'dolphin', 'whale', 'salmon', 'tuna', 'clownfish'],
    draw: (n) => {
      const c = at<RGB>(
        [
          [250, 130, 40],
          [60, 150, 230],
          [240, 90, 120],
        ],
        n,
      );
      return [
        { k: 'tri', p: [-0.55, 0, -1.0, -0.45, -1.0, 0.45], c },
        { k: 'ellipse', x: 0.05, y: 0, rx: 0.7, ry: 0.42, c },
        { k: 'tri', p: [-0.1, -0.35, 0.25, -0.35, -0.05, -0.7], c },
        { k: 'ellipse', x: 0.45, y: -0.08, rx: 0.09, ry: 0.09, c: WHITE },
        { k: 'ellipse', x: 0.47, y: -0.08, rx: 0.045, ry: 0.045, c: DARK },
      ];
    },
  },
  {
    name: 'butterfly',
    theme: 'meadow',
    words: ['butterfly', 'butterflies', 'moth', 'caterpillar'],
    draw: (n) => {
      const c = at<RGB>(
        [
          [240, 120, 40],
          [140, 80, 220],
          [40, 170, 210],
        ],
        n,
      );
      return [
        { k: 'ellipse', x: -0.42, y: -0.3, rx: 0.42, ry: 0.5, rot: 0.4, c },
        { k: 'ellipse', x: 0.42, y: -0.3, rx: 0.42, ry: 0.5, rot: -0.4, c },
        { k: 'ellipse', x: -0.32, y: 0.4, rx: 0.28, ry: 0.35, rot: -0.4, c },
        { k: 'ellipse', x: 0.32, y: 0.4, rx: 0.28, ry: 0.35, rot: 0.4, c },
        { k: 'ellipse', x: -0.42, y: -0.3, rx: 0.14, ry: 0.16, c: WHITE },
        { k: 'ellipse', x: 0.42, y: -0.3, rx: 0.14, ry: 0.16, c: WHITE },
        { k: 'ellipse', x: 0, y: 0.05, rx: 0.08, ry: 0.6, c: DARK },
      ];
    },
  },
  {
    name: 'flower',
    theme: 'meadow',
    words: [
      'flower',
      'flowers',
      'rose',
      'tulip',
      'sunflower',
      'daisy',
      'plant',
      'plants',
      'garden',
      'bloom',
      'petal',
    ],
    draw: (n) => {
      const c = at<RGB>(
        [
          [240, 80, 120],
          [250, 200, 40],
          [170, 90, 230],
        ],
        n,
      );
      const petals: Shape[] = Array.from({ length: 6 }, (_, i) => {
        const a = (i / 6) * Math.PI * 2;
        return {
          k: 'ellipse',
          x: Math.cos(a) * 0.32,
          y: -0.4 + Math.sin(a) * 0.32,
          rx: 0.2,
          ry: 0.32,
          rot: a + Math.PI / 2,
          c,
        };
      });
      return [
        { k: 'rect', x0: -0.05, y0: -0.3, x1: 0.05, y1: 1.0, c: [50, 140, 60] },
        { k: 'ellipse', x: 0.25, y: 0.45, rx: 0.25, ry: 0.1, rot: -0.5, c: [60, 160, 70] },
        ...petals,
        { k: 'ellipse', x: 0, y: -0.4, rx: 0.18, ry: 0.18, c: [250, 190, 40] },
      ];
    },
  },
  {
    name: 'cat',
    theme: 'meadow',
    words: ['cat', 'cats', 'kitten', 'kitty', 'lion', 'tiger', 'leopard'],
    tones: [
      ['ginger', 'orange', 'marmalade', 'tabby', 'tiger'],
      ['grey', 'gray', 'silver', 'blue', 'smoky'],
      ['golden', 'yellow', 'cream', 'sandy', 'lion', 'leopard'],
    ],
    draw: (n) => {
      const c = at<RGB>(
        [
          [240, 150, 60],
          [120, 120, 130],
          [230, 190, 100],
        ],
        n,
      );
      return [
        { k: 'ellipse', x: 0, y: 0.45, rx: 0.5, ry: 0.45, c },
        { k: 'tri', p: [-0.5, -0.45, -0.4, -0.95, -0.12, -0.6], c },
        { k: 'tri', p: [0.5, -0.45, 0.4, -0.95, 0.12, -0.6], c },
        { k: 'ellipse', x: 0, y: -0.3, rx: 0.45, ry: 0.38, c },
        { k: 'ellipse', x: -0.17, y: -0.35, rx: 0.08, ry: 0.1, c: DARK },
        { k: 'ellipse', x: 0.17, y: -0.35, rx: 0.08, ry: 0.1, c: DARK },
        { k: 'tri', p: [-0.06, -0.18, 0.06, -0.18, 0, -0.1], c: [230, 110, 120] },
      ];
    },
  },
  {
    name: 'dog',
    theme: 'meadow',
    words: ['dog', 'dogs', 'puppy', 'puppies', 'wolf', 'fox'],
    tones: [
      ['brown', 'tan', 'fox', 'red'],
      ['cream', 'white', 'golden', 'beige', 'blonde'],
      ['dark', 'chocolate', 'black', 'wolf'],
    ],
    draw: (n) => {
      const c = at<RGB>(
        [
          [190, 130, 70],
          [230, 200, 150],
          [120, 90, 60],
        ],
        n,
      );
      return [
        { k: 'ellipse', x: 0, y: 0.45, rx: 0.5, ry: 0.45, c },
        { k: 'ellipse', x: 0, y: -0.3, rx: 0.42, ry: 0.4, c },
        { k: 'ellipse', x: -0.42, y: -0.3, rx: 0.14, ry: 0.32, rot: 0.3, c: [90, 60, 40] },
        { k: 'ellipse', x: 0.42, y: -0.3, rx: 0.14, ry: 0.32, rot: -0.3, c: [90, 60, 40] },
        { k: 'ellipse', x: 0, y: -0.12, rx: 0.2, ry: 0.15, c: [245, 230, 210] },
        { k: 'ellipse', x: 0, y: -0.18, rx: 0.08, ry: 0.06, c: DARK },
        { k: 'ellipse', x: -0.15, y: -0.4, rx: 0.06, ry: 0.07, c: DARK },
        { k: 'ellipse', x: 0.15, y: -0.4, rx: 0.06, ry: 0.07, c: DARK },
      ];
    },
  },
  {
    name: 'turtle',
    theme: 'sea',
    words: ['turtle', 'turtles', 'tortoise'],
    draw: () => [
      { k: 'ellipse', x: 0.62, y: 0.1, rx: 0.2, ry: 0.16, c: [110, 170, 90] },
      { k: 'ellipse', x: -0.4, y: 0.35, rx: 0.12, ry: 0.15, c: [110, 170, 90] },
      { k: 'ellipse', x: 0.35, y: 0.35, rx: 0.12, ry: 0.15, c: [110, 170, 90] },
      { k: 'ellipse', x: 0, y: 0.05, rx: 0.6, ry: 0.42, c: [70, 120, 60] },
      { k: 'ellipse', x: 0, y: 0.0, rx: 0.3, ry: 0.22, c: [100, 150, 70] },
      { k: 'ellipse', x: 0.68, y: 0.06, rx: 0.04, ry: 0.04, c: DARK },
    ],
  },
  {
    name: 'car',
    theme: 'city',
    words: [
      'car',
      'cars',
      'vehicle',
      'truck',
      'bus',
      'taxi',
      'motorcycle',
      'bike',
      'motorbike',
      'scooter',
      'racing',
    ],
    draw: (n) => {
      const c = at<RGB>(
        [
          [220, 50, 50],
          [40, 110, 210],
          [250, 190, 40],
        ],
        n,
      );
      return [
        { k: 'rect', x0: -0.45, y0: -0.45, x1: 0.35, y1: 0.0, r: 0.15, c },
        { k: 'rect', x0: -0.3, y0: -0.35, x1: -0.05, y1: -0.05, r: 0.04, c: [200, 230, 250] },
        { k: 'rect', x0: 0.02, y0: -0.35, x1: 0.25, y1: -0.05, r: 0.04, c: [200, 230, 250] },
        { k: 'rect', x0: -0.9, y0: -0.1, x1: 0.9, y1: 0.35, r: 0.12, c },
        { k: 'ellipse', x: -0.5, y: 0.38, rx: 0.2, ry: 0.2, c: DARK },
        { k: 'ellipse', x: 0.5, y: 0.38, rx: 0.2, ry: 0.2, c: DARK },
        { k: 'ellipse', x: -0.5, y: 0.38, rx: 0.08, ry: 0.08, c: [190, 190, 200] },
        { k: 'ellipse', x: 0.5, y: 0.38, rx: 0.08, ry: 0.08, c: [190, 190, 200] },
        { k: 'ellipse', x: 0.82, y: 0.05, rx: 0.06, ry: 0.05, c: [255, 240, 160] },
      ];
    },
  },
  {
    name: 'rocket',
    theme: 'space',
    words: ['rocket', 'rockets', 'spaceship', 'astronaut', 'launch', 'shuttle'],
    draw: () => [
      { k: 'tri', p: [-0.12, 0.55, 0.12, 0.55, 0, 1.0], c: [250, 150, 40] },
      { k: 'tri', p: [-0.25, 0.2, -0.5, 0.65, -0.2, 0.55], c: [220, 50, 50] },
      { k: 'tri', p: [0.25, 0.2, 0.5, 0.65, 0.2, 0.55], c: [220, 50, 50] },
      { k: 'ellipse', x: 0, y: 0, rx: 0.26, ry: 0.7, c: [235, 235, 245] },
      { k: 'tri', p: [-0.2, -0.45, 0.2, -0.45, 0, -0.95], c: [220, 50, 50] },
      { k: 'ellipse', x: 0, y: -0.15, rx: 0.12, ry: 0.12, c: [60, 140, 220] },
    ],
  },
  {
    name: 'house',
    theme: 'meadow',
    words: ['house', 'home', 'houses', 'building', 'village', 'school', 'hut'],
    draw: (n) => {
      const c = at<RGB>(
        [
          [240, 220, 180],
          [250, 240, 230],
          [220, 200, 170],
        ],
        n,
      );
      return [
        { k: 'rect', x0: -0.6, y0: -0.2, x1: 0.6, y1: 0.7, c },
        { k: 'tri', p: [-0.75, -0.15, 0.75, -0.15, 0, -0.75], c: [190, 70, 60] },
        { k: 'rect', x0: -0.15, y0: 0.25, x1: 0.15, y1: 0.7, c: [120, 80, 50] },
        { k: 'rect', x0: -0.48, y0: 0.0, x1: -0.25, y1: 0.22, c: [140, 200, 240] },
        { k: 'rect', x0: 0.25, y0: 0.0, x1: 0.48, y1: 0.22, c: [140, 200, 240] },
      ];
    },
  },
  {
    name: 'book',
    theme: 'meadow',
    words: [
      'book',
      'books',
      'read',
      'reading',
      'library',
      'story',
      'learn',
      'learning',
      'study',
      'lesson',
    ],
    draw: (n) => {
      const c = at<RGB>(
        [
          [60, 110, 200],
          [200, 60, 80],
          [40, 150, 110],
        ],
        n,
      );
      return [
        { k: 'rect', x0: -0.85, y0: -0.45, x1: 0.85, y1: 0.55, r: 0.06, c },
        { k: 'rect', x0: -0.78, y0: -0.5, x1: -0.02, y1: 0.45, r: 0.04, c: WHITE },
        { k: 'rect', x0: 0.02, y0: -0.5, x1: 0.78, y1: 0.45, r: 0.04, c: WHITE },
        ...[-0.3, -0.15, 0, 0.15].flatMap((y): Shape[] => [
          { k: 'rect', x0: -0.65, y0: y, x1: -0.15, y1: y + 0.04, c: [180, 180, 190] },
          { k: 'rect', x0: 0.15, y0: y, x1: 0.65, y1: y + 0.04, c: [180, 180, 190] },
        ]),
      ];
    },
  },
  {
    name: 'apple',
    theme: 'meadow',
    words: [
      'apple',
      'apples',
      'fruit',
      'fruits',
      'food',
      'healthy',
      'eat',
      'eating',
      'vegetable',
      'vegetables',
    ],
    draw: () => [
      { k: 'ellipse', x: -0.22, y: 0.15, rx: 0.45, ry: 0.55, c: [215, 45, 50] },
      { k: 'ellipse', x: 0.22, y: 0.15, rx: 0.45, ry: 0.55, c: [215, 45, 50] },
      { k: 'ellipse', x: -0.28, y: -0.05, rx: 0.1, ry: 0.18, c: [245, 120, 120] },
      { k: 'rect', x0: -0.03, y0: -0.65, x1: 0.05, y1: -0.3, c: [100, 70, 40] },
      { k: 'ellipse', x: 0.22, y: -0.55, rx: 0.2, ry: 0.09, rot: -0.5, c: [60, 160, 70] },
    ],
  },
  {
    name: 'tree',
    theme: 'forest',
    words: ['tree', 'trees', 'forest', 'jungle', 'rainforest', 'nature'],
    draw: () => [
      { k: 'rect', x0: -0.1, y0: 0.1, x1: 0.1, y1: 1.0, c: [110, 75, 45] },
      { k: 'ellipse', x: -0.32, y: -0.15, rx: 0.4, ry: 0.35, c: [50, 140, 70] },
      { k: 'ellipse', x: 0.32, y: -0.15, rx: 0.4, ry: 0.35, c: [50, 140, 70] },
      { k: 'ellipse', x: 0, y: -0.5, rx: 0.45, ry: 0.4, c: [70, 165, 80] },
    ],
  },
];

/** The scene's subject: the first subject word in the prompt (plurals count), else null. */
export function pickSubject(prompt: string): Subject | null {
  const words = prompt
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean);
  for (const w of words) {
    const s = SUBJECTS.find(
      (x) => x.words.includes(w) || (w.endsWith('s') && x.words.includes(w.slice(0, -1))),
    );
    if (s) return s;
  }
  return null;
}

/**
 * Which palette to draw the subject in, so one video's character keeps one colour:
 * a colour word in the scene's own text first ("a grey cat"), then one in the characters'
 * descriptions ("Ginger Cat: a fluffy ginger cat"), else `fallback` (the project's seed, the
 * same for every scene; never the scene's own hash, which changed the colour scene by scene).
 */
export function paletteFor(subject: Subject, texts: string[], fallback: number): number {
  for (const text of texts) {
    const words = new Set(
      text
        .toLowerCase()
        .split(/[^\p{L}\p{N}]+/u)
        .filter(Boolean),
    );
    const i = subject.tones?.findIndex((t) => t.some((w) => words.has(w))) ?? -1;
    if (i >= 0) return i;
  }
  return fallback >>> 0;
}

/** Signed distance (in the subject's units) from a point to a shape; negative inside. */
export function shapeDistance(s: Shape, x: number, y: number): number {
  switch (s.k) {
    case 'ellipse': {
      const cr = Math.cos(-(s.rot ?? 0));
      const sr = Math.sin(-(s.rot ?? 0));
      const px = (x - s.x) * cr - (y - s.y) * sr;
      const py = (x - s.x) * sr + (y - s.y) * cr;
      return (Math.hypot(px / s.rx, py / s.ry) - 1) * Math.min(s.rx, s.ry);
    }
    case 'rect': {
      const r = s.r ?? 0;
      const cx = (s.x0 + s.x1) / 2;
      const cy = (s.y0 + s.y1) / 2;
      const qx = Math.abs(x - cx) - ((s.x1 - s.x0) / 2 - r);
      const qy = Math.abs(y - cy) - ((s.y1 - s.y0) / 2 - r);
      return Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - r;
    }
    case 'tri': {
      const [ax, ay, bx, by, cx, cy] = s.p;
      const seg = (x0: number, y0: number, x1: number, y1: number) => {
        const ex = x1 - x0;
        const ey = y1 - y0;
        const t = Math.max(0, Math.min(1, ((x - x0) * ex + (y - y0) * ey) / (ex * ex + ey * ey)));
        return Math.hypot(x - x0 - ex * t, y - y0 - ey * t);
      };
      const d = Math.min(seg(ax, ay, bx, by), seg(bx, by, cx, cy), seg(cx, cy, ax, ay));
      const side = (x0: number, y0: number, x1: number, y1: number) =>
        (x1 - x0) * (y - y0) - (y1 - y0) * (x - x0);
      const s1 = side(ax, ay, bx, by);
      const s2 = side(bx, by, cx, cy);
      const s3 = side(cx, cy, ax, ay);
      const inside = (s1 >= 0 && s2 >= 0 && s3 >= 0) || (s1 <= 0 && s2 <= 0 && s3 <= 0);
      return inside ? -d : d;
    }
  }
}
