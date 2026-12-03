'use client';
import { zodResolver } from '@hookform/resolvers/zod';
import { CATEGORY_LABELS, ContentCategory } from '@avs/shared-types';
import { ProjectSchema } from '@avs/validation';
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import type { z } from 'zod';
import { Badge, Button, Card, Empty, ErrorBox, Field, Loading } from '@/components/ui';
import { api } from '@/lib/api';
import { errorText, useUI } from '@/lib/store';

interface Project {
  id: string;
  name: string;
  description: string | null;
  category: ContentCategory;
  status: string;
  languages: string[];
  _count: { contentItems: number };
  audienceProfile: { name: string } | null;
}
type Form = z.input<typeof ProjectSchema>;

const SAMPLES: Form[] = [
  { name: 'Cat Facts', category: 'ANIMALS_NATURE', description: 'Short, delightful facts about cats.' },
  { name: 'Science for Kids', category: 'CHILDRENS_EDUCATION', description: 'Simple science explainers for ages 6–9.', languages: ['en', 'ne'] },
  { name: 'Motorcycle Reviews', category: 'PRODUCTS', description: 'Spec-checked motorcycle reviews from official sources.' },
];

export default function ProjectsPage() {
  const qc = useQueryClient();
  const toast = useUI((s) => s.toast);
  const [showArchived, setShowArchived] = useState(false);
  const [creating, setCreating] = useState(false);

  const projects = useInfiniteQuery({
    queryKey: ['projects', showArchived],
    initialPageParam: '',
    queryFn: ({ pageParam }) =>
      api.get<{ items: Project[]; nextCursor: string | null }>(
        `/projects?take=20${pageParam ? `&cursor=${pageParam}` : ''}${showArchived ? '&status=ARCHIVED' : ''}`,
      ),
    getNextPageParam: (last) => last.nextCursor ?? undefined,
  });
  const audiences = useQuery({ queryKey: ['audiences'], queryFn: () => api.get<{ id: string; name: string }[]>('/audience-profiles') });

  const { register, handleSubmit, reset, setValue, formState } = useForm<Form>({
    resolver: zodResolver(ProjectSchema),
    defaultValues: { category: 'OTHER', languages: ['en'] },
  });
  const create = useMutation({
    mutationFn: (v: Form) => api.post<Project>('/projects', v),
    onSuccess: (p) => {
      toast('success', `Created “${p.name}”`);
      reset();
      setCreating(false);
      void qc.invalidateQueries({ queryKey: ['projects'] });
    },
    onError: (e) => toast('error', errorText(e)),
  });

  const items = projects.data?.pages.flatMap((p) => p.items) ?? [];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold">Projects</h1>
          <p className="text-sm text-muted">A project is a channel, series or topic area — any subject works.</p>
        </div>
        <div className="flex gap-2">
          <Button variant="secondary" onClick={() => setShowArchived(!showArchived)}>
            {showArchived ? 'Show active' : 'Show archived'}
          </Button>
          <Button onClick={() => setCreating(!creating)}>{creating ? 'Close' : 'New project'}</Button>
        </div>
      </div>

      {creating && (
        <Card title="New project">
          <div className="mb-4 flex flex-wrap gap-2 text-xs">
            <span className="text-muted">Start from a sample:</span>
            {SAMPLES.map((s) => (
              <button
                key={s.name}
                type="button"
                className="rounded-full bg-slate-100 px-2.5 py-1 hover:bg-slate-200"
                onClick={() => (Object.entries(s) as [keyof Form, never][]).forEach(([k, v]) => setValue(k, v))}
              >
                {s.name}
              </button>
            ))}
          </div>
          <form onSubmit={handleSubmit((v) => create.mutate(v))} className="grid gap-4 md:grid-cols-2">
            <Field label="Name" error={formState.errors.name?.message}>
              <input className="input" {...register('name')} />
            </Field>
            <Field label="Category">
              <select className="input" {...register('category')}>
                {Object.values(ContentCategory).map((c) => (
                  <option key={c} value={c}>
                    {CATEGORY_LABELS[c]}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Description">
              <input className="input" {...register('description')} />
            </Field>
            <Field label="Audience profile">
              <select className="input" {...register('audienceProfileId')}>
                <option value="">— None —</option>
                {audiences.data?.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Tone">
              <input className="input" placeholder="e.g. warm, curious" {...register('tone')} />
            </Field>
            <Field label="Visual style">
              <input className="input" placeholder="e.g. bright flat illustration" {...register('visualStyle')} />
            </Field>
            <fieldset className="md:col-span-2">
              <legend className="label">Languages</legend>
              <label className="mr-4 text-sm">
                <input type="checkbox" value="en" {...register('languages')} /> English
              </label>
              <label className="text-sm">
                <input type="checkbox" value="ne" {...register('languages')} /> Nepali
              </label>
            </fieldset>
            <div className="md:col-span-2">
              <Button type="submit" loading={create.isPending}>
                Create project
              </Button>
            </div>
          </form>
        </Card>
      )}

      {projects.isLoading ? (
        <Loading />
      ) : projects.error ? (
        <ErrorBox error={projects.error} />
      ) : items.length === 0 ? (
        <Empty title={showArchived ? 'No archived projects' : 'No projects yet'}>
          Try one of the samples: Cat Facts, Science for Kids or Motorcycle Reviews.
        </Empty>
      ) : (
        <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
          {items.map((p) => (
            <Link key={p.id} href={`/projects/${p.id}`} className="rounded-xl border border-line bg-white p-5 transition hover:border-brand hover:shadow-sm">
              <div className="flex items-start justify-between gap-2">
                <h3 className="font-semibold">{p.name}</h3>
                {p.status === 'ARCHIVED' && <Badge>ARCHIVED</Badge>}
              </div>
              <p className="mt-1 line-clamp-2 text-sm text-muted">{p.description ?? CATEGORY_LABELS[p.category]}</p>
              <div className="mt-4 flex flex-wrap gap-2 text-xs">
                <Badge tone="blue">{CATEGORY_LABELS[p.category]}</Badge>
                <Badge tone="gray">{`${p._count.contentItems} items`}</Badge>
                <Badge tone="gray">{p.languages.join(' + ').toUpperCase()}</Badge>
              </div>
            </Link>
          ))}
        </div>
      )}
      {projects.hasNextPage && (
        <Button variant="secondary" loading={projects.isFetchingNextPage} onClick={() => void projects.fetchNextPage()}>
          Load more
        </Button>
      )}
    </div>
  );
}
