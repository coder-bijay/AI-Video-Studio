import Link from 'next/link';
import type { ReactNode } from 'react';

/** Who runs this studio and how to reach them, from the web app's settings (edit on Vercel). */
export const OPERATOR = {
  name: process.env.NEXT_PUBLIC_OPERATOR_NAME ?? 'Video Studio',
  email: process.env.NEXT_PUBLIC_CONTACT_EMAIL ?? '',
  updated: '10 December 2026',
};

export function Contact() {
  return OPERATOR.email ? (
    <a className="underline" href={`mailto:${OPERATOR.email}`}>
      {OPERATOR.email}
    </a>
  ) : (
    <>the contact address on this site</>
  );
}

/** A plain, public page for policies: readable without signing in, linked from the sign-in page. */
export function LegalPage({ title, children }: { title: string; children: ReactNode }) {
  return (
    <main className="mx-auto max-w-2xl px-5 py-12 text-zinc-800 dark:text-zinc-200">
      <Link href="/login" className="text-sm text-zinc-500 hover:underline">
        ← {OPERATOR.name}
      </Link>
      <h1 className="mt-4 font-display text-3xl font-bold tracking-tight">{title}</h1>
      <p className="mt-1 text-sm text-zinc-500">Last updated {OPERATOR.updated}</p>
      <div className="mt-8 space-y-4 leading-relaxed [&_h2]:mt-8 [&_h2]:font-display [&_h2]:text-xl [&_h2]:font-semibold [&_li]:ml-5 [&_li]:list-disc">
        {children}
      </div>
      <p className="mt-12 flex gap-4 text-sm text-zinc-500">
        <Link href="/privacy" className="hover:underline">
          Privacy policy
        </Link>
        <Link href="/terms" className="hover:underline">
          Terms of service
        </Link>
      </p>
    </main>
  );
}
