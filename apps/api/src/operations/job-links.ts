import type { GenerationJob, PrismaClient } from '@uvs/database';

/** What a background job is, in words a user understands. */
export const JOB_LABELS: Record<string, string> = {
  'content.understand': 'Chat analysis',
  'content.research': 'Research',
  'content.script': 'Script writing',
  'verification.run': 'Claim verification',
  'video.media': 'Voice and images',
  'video.render': 'Video render',
  'video.short': 'Short',
  'publishing.publish': 'Publishing',
};
export const jobLabel = (type: string) => JOB_LABELS[type] ?? type;

/** Where in the app a job's result is seen, per content item. */
const PAGE: Record<string, string> = {
  message: '',
  research_report: '',
  verification: '',
  content_item_script: '/script',
  script_version_media: '/media',
  video: '/video',
  video_short: '/video',
};

/**
 * Finds the content item behind each job (jobs point at different entities), in a few queries.
 * Returns jobId → { itemId, title, link }.
 */
export async function linksForJobs(
  prisma: PrismaClient,
  ownerId: string,
  jobs: Pick<GenerationJob, 'id' | 'entityType' | 'entityId'>[],
) {
  const ids = (t: string) => jobs.filter((j) => j.entityType === t).map((j) => j.entityId);
  const [messages, reports, versions, videos, shorts] = await Promise.all([
    prisma.message.findMany({
      where: { ownerId, id: { in: ids('message') } },
      select: { id: true, conversation: { select: { contentItemId: true } } },
    }),
    prisma.researchReport.findMany({
      where: { ownerId, id: { in: [...ids('research_report'), ...ids('verification')] } },
      select: { id: true, contentItemId: true },
    }),
    prisma.scriptVersion.findMany({
      where: { ownerId, id: { in: ids('script_version_media') } },
      select: { id: true, script: { select: { contentItemId: true } } },
    }),
    prisma.video.findMany({
      where: { ownerId, id: { in: ids('video') } },
      select: { id: true, contentItemId: true },
    }),
    prisma.videoShort.findMany({
      where: { ownerId, id: { in: ids('video_short') } },
      select: { id: true, video: { select: { contentItemId: true } } },
    }),
  ]);
  const itemOf = new Map<string, string | null>();
  for (const m of messages) itemOf.set(m.id, m.conversation.contentItemId);
  for (const r of reports) itemOf.set(r.id, r.contentItemId);
  for (const v of versions) itemOf.set(v.id, v.script.contentItemId);
  for (const v of videos) itemOf.set(v.id, v.contentItemId);
  for (const s of shorts) itemOf.set(s.id, s.video.contentItemId);
  for (const id of ids('content_item_script')) itemOf.set(id, id);
  const itemIds = [...new Set([...itemOf.values()].filter((x): x is string => !!x))];
  const items = await prisma.contentItem.findMany({
    where: { ownerId, id: { in: itemIds } },
    select: { id: true, title: true },
  });
  const titles = new Map(items.map((i) => [i.id, i.title]));
  const out = new Map<string, { itemId: string | null; title: string | null; link: string }>();
  for (const j of jobs) {
    const itemId = itemOf.get(j.entityId) ?? null;
    const known = itemId && titles.has(itemId);
    out.set(j.id, {
      itemId: known ? itemId : null,
      title: known ? (titles.get(itemId) ?? null) : null,
      link: known ? `/content/${itemId}${PAGE[j.entityType] ?? ''}` : '/dashboard',
    });
  }
  return out;
}
