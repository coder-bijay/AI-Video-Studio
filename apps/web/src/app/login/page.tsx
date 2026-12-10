import type { Metadata } from 'next';
import Link from 'next/link';
import { Suspense } from 'react';
import { LoginForm } from './login-form';

export const metadata: Metadata = { title: 'Sign in' };

/** Original decorative frames for the sign-in panel: gradient cards with simple drawn shapes. */
const FRAMES = [
  {
    bg: 'linear-gradient(135deg,#ffc53d,#ff6b6b)',
    shape: 'M30 70 L50 40 L70 70 Z',
    rot: '-rotate-6',
  },
  {
    bg: 'linear-gradient(135deg,#38bdf8,#4f46e5)',
    shape: 'M50 30 A20 20 0 1 1 49.9 30 Z',
    rot: 'rotate-3',
  },
  {
    bg: 'linear-gradient(135deg,#34d399,#0f766e)',
    shape: 'M28 66 Q50 20 72 66 Z',
    rot: '-rotate-2',
  },
  {
    bg: 'linear-gradient(135deg,#f472b6,#9333ea)',
    shape: 'M40 32 L72 50 L40 68 Z',
    rot: 'rotate-6',
  },
];

export default function LoginPage() {
  return (
    <main className="grid min-h-screen lg:grid-cols-[1.1fr_1fr]">
      <section className="relative hidden overflow-hidden bg-ink-950 bg-[radial-gradient(90%_80%_at_0%_100%,rgb(255_92_138/0.35),transparent_60%),radial-gradient(80%_80%_at_100%_0%,rgb(99_102_241/0.5),transparent_60%)] p-12 text-white lg:flex lg:flex-col lg:justify-between">
        <div className="flex items-center gap-2.5">
          <span className="grid size-9 place-items-center rounded-xl bg-gradient-to-br from-spark via-fuchsia-500 to-indigo-500">
            <svg viewBox="0 0 24 24" className="size-4 text-white" aria-hidden>
              <path d="M8 5.5v13l10.5-6.5z" fill="currentColor" />
            </svg>
          </span>
          <span className="font-display text-lg font-bold">Video Studio</span>
        </div>
        <div aria-hidden className="flex items-center justify-center gap-4 py-10">
          {FRAMES.map((f, i) => (
            <div
              key={i}
              className={`relative h-48 w-28 rounded-2xl shadow-2xl ring-1 ring-white/10 ${f.rot} ${i % 2 ? 'translate-y-6' : '-translate-y-4'}`}
              style={{ background: f.bg }}
            >
              <svg viewBox="0 0 100 100" className="absolute inset-0 m-auto size-20 text-white/40">
                <path d={f.shape} fill="currentColor" />
              </svg>
            </div>
          ))}
        </div>
        <div>
          <h2 className="font-display text-4xl leading-tight font-extrabold tracking-tight">
            From one idea to a finished video.
          </h2>
          <p className="mt-3 max-w-md text-indigo-100/75">
            Script, visuals, voice, music and publishing in one place, with original assets made for
            you.
          </p>
        </div>
      </section>
      <section className="flex items-center justify-center px-4 py-12">
        <div className="w-full max-w-sm">
          <h1 className="font-display text-3xl font-bold tracking-tight">Welcome back</h1>
          <p className="mt-1 mb-8 text-sm text-zinc-500">Sign in to your workspace.</p>
          <Suspense>
            <LoginForm />
          </Suspense>
          <p className="mt-10 flex gap-4 text-xs text-zinc-500">
            <Link href="/privacy" className="hover:underline">
              Privacy policy
            </Link>
            <Link href="/terms" className="hover:underline">
              Terms of service
            </Link>
          </p>
        </div>
      </section>
    </main>
  );
}
