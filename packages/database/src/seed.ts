import bcrypt from 'bcryptjs';
import { getPrisma } from './index';
import { passwordResetRequested, seedCredentialsProblem } from './seed-guard';

/** Seeds the single personal workspace user, default rules and audience profiles. */
async function main() {
  const prisma = getPrisma();
  const email = process.env.ADMIN_EMAIL ?? 'admin@example.com';
  const password = process.env.ADMIN_PASSWORD ?? 'change-me';
  // Production must never create the owner with a default or weak password.
  const problem = seedCredentialsProblem(process.env);
  if (problem) throw new Error(problem);

  // Recovery without a shell (e.g. on Render): ADMIN_RESET_PASSWORD=true sets the owner's password
  // to ADMIN_PASSWORD and signs them out everywhere. Remove the flag after signing in.
  const reset = passwordResetRequested(process.env);
  const passwordHash = await bcrypt.hash(password, 12);
  const user = await prisma.user.upsert({
    where: { email },
    update: reset ? { passwordHash } : {},
    create: { email, name: 'Owner', passwordHash },
  });
  if (reset) {
    await prisma.session.deleteMany({ where: { userId: user.id } });
    console.warn(`ADMIN_RESET_PASSWORD=true: the password for ${email} was reset; remove the flag after signing in`);
  }

  await prisma.contentRuleSet.upsert({
    where: { ownerId_name_version: { ownerId: user.id, name: 'Default content rules', version: 1 } },
    update: {},
    create: {
      ownerId: user.id,
      name: 'Default content rules',
      rules: [
        'Never fabricate sources, citations, quotes, specifications or research findings.',
        'Clearly label opinion as opinion.',
        'Treat AI-generated visuals of real products as illustrative.',
        'Keep language age-appropriate for the selected audience.',
      ],
    },
  });

  const kids = await prisma.audienceProfile.findFirst({ where: { ownerId: user.id, name: 'Kids 6–9' } });
  if (!kids) {
    await prisma.audienceProfile.createMany({
      data: [
        {
          ownerId: user.id,
          name: 'Kids 6–9',
          ageMin: 6,
          ageMax: 9,
          readingLevel: 'Grade 2',
          tone: 'Warm, playful',
          safetyRules: ['No scary imagery', 'No personal data requests'],
        },
        { ownerId: user.id, name: 'General adult', ageMin: 18, readingLevel: 'Grade 8', tone: 'Friendly, informative' },
      ],
    });
  }
  console.log(`Seeded workspace for ${email}`);
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => getPrisma().$disconnect());
