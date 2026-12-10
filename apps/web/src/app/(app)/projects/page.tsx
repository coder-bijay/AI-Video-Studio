'use client';

import Link from 'next/link';
import { CONTENT_CATEGORIES, type ContentCategory } from '@uvs/shared-types';
import { useState } from 'react';
import { Icon } from '@/components/ui/icons';
import { CATEGORY_ART, gradient } from '@/features/projects/category-art';
import { Button, buttonClass } from '@/components/ui/button';
import { EmptyState, ErrorState, LoadingState, PageHeader } from '@/components/ui/states';
import { type ProjectListQuery, useProjects } from '@/features/projects/api';
import { CATEGORY_LABELS, formatDate } from '@/lib/labels';

const PAGE_SIZE = 12;

export default function ProjectsPage() {
  const [status, setStatus] = useState<ProjectListQuery['status']>('ACTIVE');
  const [category, setCategory] = useState<ContentCategory | ''>('');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const query: ProjectListQuery = {
    page,
    pageSize: PAGE_SIZE,
    status,
    category: category || undefined,
    q: search.trim() || undefined,
  };
  const { data, isPending, isError, refetch, isFetching } = useProjects(query);
  const pages = data ? Math.max(1, Math.ceil(data.total / PAGE_SIZE)) : 1;
  const filtered = !!category || !!search.trim();

  return (
    <>
      <PageHeader
        title="Projects"
        icon="folder"
        description="Channels, topics and series. Any subject works: facts, stories, reviews, lessons."
        actions={
          <Link href="/projects/new" className={buttonClass()}>
            <Icon name="plus" className="size-4" />
            New project
          </Link>
        }
      />
      <div className="mb-4 flex flex-wrap items-center gap-3">
        <div
          role="tablist"
          aria-label="Project status"
          className="flex rounded-xl bg-zinc-200/60 p-1 dark:bg-zinc-800"
        >
          {(['ACTIVE', 'ARCHIVED'] as const).map((s) => (
            <button
              key={s}
              role="tab"
              type="button"
              aria-selected={status === s}
              onClick={() => {
                setStatus(s);
                setPage(1);
              }}
              className={`rounded-lg px-3.5 py-1.5 text-sm font-medium transition ${status === s ? 'bg-white text-zinc-900 shadow-sm dark:bg-zinc-900 dark:text-white' : 'text-zinc-500 hover:text-zinc-800 dark:hover:text-zinc-200'}`}
            >
              {s === 'ACTIVE' ? 'Active' : 'Archived'}
            </button>
          ))}
        </div>
        <label className="sr-only" htmlFor="category-filter">
          Category
        </label>
        <select
          id="category-filter"
          value={category}
          onChange={(e) => {
            setCategory(e.target.value as ContentCategory | '');
            setPage(1);
          }}
          className="rounded-lg border border-zinc-300 bg-white px-3 py-2 text-sm dark:border-zinc-700 dark:bg-zinc-900"
        >
          <option value="">All categories</option>
          {CONTENT_CATEGORIES.map((c) => (
            <option key={c} value={c}>
              {CATEGORY_LABELS[c]}
            </option>
          ))}
        </select>
        <label className="sr-only" htmlFor="project-search">
          Search projects
        </label>
        <input
          id="project-search"
          type="search"
          placeholder="Search by name"
          value={search}
          onChange={(e) => {
            setSearch(e.target.value);
            setPage(1);
          }}
          className="min-w-56 flex-1 rounded-lg border border-zinc-300 bg-white px-3 py-2 text-sm sm:flex-none dark:border-zinc-700 dark:bg-zinc-900"
        />
        {isFetching && !isPending ? <span className="text-xs text-zinc-500">Updating…</span> : null}
      </div>

      {isPending ? (
        <LoadingState label="Loading projects" />
      ) : isError ? (
        <ErrorState message="Could not load projects." onRetry={() => void refetch()} />
      ) : data.items.length === 0 ? (
        <EmptyState
          icon="folder"
          title={
            filtered
              ? 'No matching projects'
              : status === 'ARCHIVED'
                ? 'No archived projects'
                : 'No projects yet'
          }
          description={
            filtered
              ? 'Try a different search or category.'
              : status === 'ACTIVE'
                ? 'Create a project for a channel or topic, such as Cat Facts or Science for Kids.'
                : undefined
          }
          action={
            !filtered && status === 'ACTIVE' ? (
              <Link href="/projects/new" className={buttonClass()}>
                Create your first project
              </Link>
            ) : undefined
          }
        />
      ) : (
        <>
          <ul className="grid gap-5 sm:grid-cols-2 xl:grid-cols-3">
            {data.items.map((p) => {
              const art = CATEGORY_ART[p.category];
              return (
                <li key={p.id}>
                  <Link
                    href={`/projects/${p.id}`}
                    className="group flex h-full flex-col overflow-hidden rounded-2xl border border-zinc-200/80 bg-white shadow-[0_1px_2px_rgb(16_13_34/0.04)] transition hover:-translate-y-0.5 hover:shadow-[0_18px_40px_-24px_rgb(16_13_34/0.5)] focus-visible:outline-2 focus-visible:outline-indigo-600 dark:border-zinc-800 dark:bg-zinc-900"
                  >
                    <div
                      className="relative flex h-28 items-end overflow-hidden p-4 text-white"
                      style={{ background: gradient(art) }}
                    >
                      <Icon
                        name={art.icon}
                        className="absolute -top-4 -right-4 size-32 text-white/20 transition duration-500 group-hover:scale-110 group-hover:rotate-6"
                        strokeWidth={1.25}
                      />
                      <span className="rounded-full bg-black/20 px-2.5 py-1 text-[11px] font-semibold backdrop-blur">
                        {CATEGORY_LABELS[p.category]}
                      </span>
                    </div>
                    <div className="flex flex-1 flex-col gap-1.5 p-4">
                      <h2 className="font-display text-lg leading-snug font-bold">{p.name}</h2>
                      {p.description ? (
                        <p className="line-clamp-2 text-sm text-zinc-500">{p.description}</p>
                      ) : null}
                      <div className="mt-auto flex flex-wrap items-center gap-x-3 gap-y-1 pt-3 text-xs text-zinc-500">
                        <span className="inline-flex items-center gap-1 font-medium text-zinc-700 dark:text-zinc-300">
                          <Icon name="play" className="size-3.5" />
                          {p.contentItemCount} video{p.contentItemCount === 1 ? '' : 's'}
                        </span>
                        <span className="inline-flex items-center gap-1">
                          <Icon name="globe" className="size-3.5" />
                          {p.languages.map((l) => l.toUpperCase()).join(', ')}
                        </span>
                        <span className="ml-auto">Updated {formatDate(p.updatedAt)}</span>
                      </div>
                    </div>
                  </Link>
                </li>
              );
            })}
            {status === 'ACTIVE' && !filtered ? (
              <li>
                <Link
                  href="/projects/new"
                  className="flex h-full min-h-56 flex-col items-center justify-center gap-3 rounded-2xl border-2 border-dashed border-zinc-300 text-sm font-semibold text-zinc-500 transition hover:border-indigo-400 hover:bg-indigo-50/50 hover:text-indigo-700 dark:border-zinc-700 dark:hover:bg-indigo-950/30"
                >
                  <span className="grid size-12 place-items-center rounded-2xl bg-gradient-to-br from-indigo-500 to-spark text-white shadow-lg">
                    <Icon name="plus" className="size-6" />
                  </span>
                  Start a new project
                </Link>
              </li>
            ) : null}
          </ul>
          {pages > 1 ? (
            <nav aria-label="Pagination" className="mt-6 flex items-center justify-between text-sm">
              <Button
                variant="secondary"
                disabled={page <= 1}
                onClick={() => {
                  setPage((p) => p - 1);
                }}
              >
                Previous
              </Button>
              <span>
                Page {page} of {pages} · {data.total} projects
              </span>
              <Button
                variant="secondary"
                disabled={page >= pages}
                onClick={() => {
                  setPage((p) => p + 1);
                }}
              >
                Next
              </Button>
            </nav>
          ) : null}
        </>
      )}
    </>
  );
}
