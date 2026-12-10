'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { CONTENT_CATEGORIES } from '@uvs/shared-types';
import { Icon } from '@/components/ui/icons';
import { useSaveProject } from '@/features/projects/api';
import { CATEGORY_ART, gradient } from '@/features/projects/category-art';
import { ProjectForm } from '@/features/projects/project-form';
import { CATEGORY_LABELS } from '@/lib/labels';

/** A slowly moving strip of category "frames": the page's one bit of ambient motion. */
function Filmstrip() {
  const frames = [...CONTENT_CATEGORIES, ...CONTENT_CATEGORIES];
  return (
    <div
      aria-hidden
      className="pointer-events-none absolute inset-y-0 right-0 hidden w-[52%] overflow-hidden [mask-image:linear-gradient(90deg,transparent,black_30%)] md:block"
    >
      <div className="flex h-full w-max animate-reel items-center gap-3 py-6 pl-3">
        {frames.map((c, i) => {
          const art = CATEGORY_ART[c];
          return (
            <div
              key={`${c}-${String(i)}`}
              className={`relative flex h-36 w-24 shrink-0 flex-col justify-end overflow-hidden rounded-xl p-2.5 shadow-lg ring-1 ring-white/10 ${i % 2 ? 'translate-y-4 rotate-2' : '-translate-y-3 -rotate-2'}`}
              style={{ background: gradient(art) }}
            >
              <Icon name={art.icon} className="absolute -top-2 -right-3 size-20 text-white/25" />
              <span className="text-[11px] leading-tight font-semibold text-white">
                {CATEGORY_LABELS[c]}
              </span>
            </div>
          );
        })}
      </div>
    </div>
  );
}

export default function NewProjectPage() {
  const router = useRouter();
  const save = useSaveProject();
  return (
    <div className="mx-auto max-w-6xl">
      <Link
        href="/projects"
        className="mb-4 inline-flex items-center gap-1.5 text-sm font-medium text-zinc-500 hover:text-zinc-900 dark:hover:text-white"
      >
        <Icon name="arrowLeft" className="size-4" />
        Projects
      </Link>
      <section className="relative mb-8 overflow-hidden rounded-3xl bg-ink-950 bg-[radial-gradient(90%_120%_at_0%_100%,rgb(255_92_138/0.35),transparent_55%),radial-gradient(70%_100%_at_40%_0%,rgb(99_102_241/0.45),transparent_60%)] px-6 py-9 text-white sm:px-10 sm:py-12">
        <Filmstrip />
        <div className="relative max-w-md">
          <span className="inline-flex items-center gap-1.5 rounded-full bg-white/10 px-3 py-1 text-xs font-medium text-indigo-100 ring-1 ring-white/15">
            <Icon name="sparkles" className="size-3.5 text-sun" />
            New project
          </span>
          <h1 className="mt-4 font-display text-4xl leading-[1.05] font-extrabold tracking-tight sm:text-5xl">
            Start your next channel
          </h1>
          <p className="mt-3 text-base text-indigo-100/75">
            Set up a channel, topic or series once. Every video you make in it follows these
            choices.
          </p>
        </div>
      </section>
      <ProjectForm
        preview
        submitLabel="Create project"
        onSubmit={async (input) => {
          const p = await save.mutateAsync(input);
          router.push(`/projects/${p.id}`);
        }}
      />
    </div>
  );
}
