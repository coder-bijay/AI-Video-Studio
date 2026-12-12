/**
 * Seed sample projects for an existing user (idempotent by project name):
 *   pnpm db:seed -- --email you@example.com
 * Demonstrates three unrelated topics in one workspace (Phase 2 acceptance).
 */
import { parseArgs } from 'node:util';
import { cliArgs } from './args.js';
import { type ContentCategory, createPrismaClient } from '@uvs/database';
import { z } from '@uvs/validation';

interface Sample {
  name: string;
  description: string;
  category: ContentCategory;
  languages: string[];
  visualStyle: string;
  items: { title: string; prompt: string }[];
}

const SAMPLES: Sample[] = [
  {
    name: 'Cat Facts',
    description: 'Short, verified facts about cats for a general audience.',
    category: 'ANIMALS_NATURE',
    languages: ['en'],
    visualStyle: 'Warm photographic look, close-ups, soft light.',
    items: [
      { title: 'Why do cats purr?', prompt: 'Explain the science of purring in 60 seconds.' },
      {
        title: 'How well can cats see in the dark?',
        prompt: 'Compare cat and human night vision.',
      },
    ],
  },
  {
    name: 'Science for Kids',
    description: 'Age-appropriate science explainers for 6–10 year olds.',
    category: 'CHILDRENS_EDUCATION',
    languages: ['en', 'ne'],
    visualStyle: 'Bright flat illustrations, large friendly text.',
    items: [
      {
        title: 'Why is the sky blue?',
        prompt: 'Explain light scattering simply, with a fun hook.',
      },
    ],
  },
  {
    name: 'Motorcycle Reviews',
    description: 'Spec-accurate reviews and comparisons using official sources.',
    category: 'AUTOMOTIVE_PRODUCTS',
    languages: ['en', 'ne'],
    visualStyle: 'Cinematic road footage, bold spec overlays.',
    items: [
      {
        title: 'Classic 350: first look',
        prompt: 'Review key specs, price range and who it suits.',
      },
    ],
  },
];

async function main() {
  const { values } = parseArgs({
    args: cliArgs(),
    options: { email: { type: 'string' } },
    allowPositionals: true,
  });
  const email = z
    .email()
    .parse(values.email ?? process.env.SEED_OWNER_EMAIL)
    .toLowerCase();
  const databaseUrl = process.env.DATABASE_URL;
  if (!databaseUrl) throw new Error('DATABASE_URL is not set');
  const prisma = createPrismaClient(databaseUrl);
  const owner = await prisma.user.findUnique({ where: { email } });
  if (!owner) throw new Error(`No user ${email}. Run user:create first.`);

  for (const s of SAMPLES) {
    const existing = await prisma.project.findFirst({ where: { ownerId: owner.id, name: s.name } });
    if (existing) {
      process.stdout.write(`skip  ${s.name} (exists)\n`);
      continue;
    }
    const { items, ...project } = s;
    const created = await prisma.project.create({
      data: { ...project, ownerId: owner.id, defaultLanguage: s.languages[0] ?? 'en' },
    });
    await prisma.contentItem.createMany({
      data: items.map((i) => ({
        ...i,
        ownerId: owner.id,
        projectId: created.id,
        category: s.category,
        languages: s.languages,
      })),
    });
    process.stdout.write(`added ${s.name} (+${items.length} content ideas)\n`);
  }
  await prisma.$disconnect();
}

main().catch((err: unknown) => {
  process.stderr.write(`${err instanceof Error ? err.message : String(err)}\n`);
  process.exit(1);
});
