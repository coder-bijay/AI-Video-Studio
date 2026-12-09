'use client';

import Link from 'next/link';
import { CONTENT_CATEGORIES, type ContentCategory } from '@uvs/shared-types';
import { useState } from 'react';
import { Badge } from '@/components/ui/badge';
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
        description="Channels, topics and series. Any subject works: facts, stories, reviews, lessons."
        actions={
          <Link href="/projects/new" className={buttonClass()}>
            New project
          </Link>
        }
      />
      <div className="mb-4 flex flex-wrap items-center gap-3">
        <div
          role="tablist"
          aria-label="Project status"
          className="flex rounded-md border border-zinc-300 p-0.5 dark:border-zinc-700"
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
              className={`rounded px-3 py-1 text-sm ${status === s ? 'bg-zinc-200 font-medium dark:bg-zinc-800' : 'text-zinc-500'}`}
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
          className="rounded-md border border-zinc-300 bg-white px-3 py-1.5 text-sm dark:border-zinc-700 dark:bg-zinc-900"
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
          className="min-w-48 flex-1 rounded-md border border-zinc-300 bg-white px-3 py-1.5 text-sm sm:flex-none dark:border-zinc-700 dark:bg-zinc-900"
        />
        {isFetching && !isPending ? <span className="text-xs text-zinc-500">Updating…</span> : null}
      </div>

      {isPending ? (
        <LoadingState label="Loading projects" />
      ) : isError ? (
        <ErrorState message="Could not load projects." onRetry={() => void refetch()} />
      ) : data.items.length === 0 ? (
        <EmptyState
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
              <Link
                href="/projects/new"
                className="text-sm font-medium text-indigo-600 hover:underline"
              >
                Create your first project
              </Link>
            ) : undefined
          }
        />
      ) : (
        <>
          <ul className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
            {data.items.map((p) => (
              <li key={p.id}>
                <Link
                  href={`/projects/${p.id}`}
                  className="flex h-full flex-col gap-2 rounded-lg border border-zinc-200 bg-white p-4 hover:border-indigo-400 dark:border-zinc-800 dark:bg-zinc-900"
                >
                  <div className="flex items-start justify-between gap-2">
                    <h2 className="font-semibold">{p.name}</h2>
                    <Badge tone="indigo">{CATEGORY_LABELS[p.category]}</Badge>
                  </div>
                  {p.description ? (
                    <p className="line-clamp-2 text-sm text-zinc-500">{p.description}</p>
                  ) : null}
                  <div className="mt-auto flex flex-wrap gap-x-3 gap-y-1 pt-2 text-xs text-zinc-500">
                    <span>
                      {p.contentItemCount} content idea{p.contentItemCount === 1 ? '' : 's'}
                    </span>
                    <span>{p.languages.map((l) => l.toUpperCase()).join(' · ')}</span>
                    <span>Updated {formatDate(p.updatedAt)}</span>
                  </div>
                </Link>
              </li>
            ))}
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
