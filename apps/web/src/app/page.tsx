const steps = ['Prompt', 'Research', 'Verify', 'Script', 'Media', 'Render', 'Approve', 'Publish'];

export default function HomePage() {
  return (
    <main className="mx-auto flex max-w-3xl flex-col gap-8 px-6 py-16">
      <header className="flex flex-col gap-2">
        <h1 className="text-3xl font-semibold tracking-tight">Universal AI Video Studio</h1>
        <p className="text-zinc-600 dark:text-zinc-400">
          Turn any topic into a researched, verified and approved short-form video.
        </p>
      </header>
      <ol className="flex flex-wrap gap-2" aria-label="Production pipeline">
        {steps.map((s, i) => (
          <li
            key={s}
            className="rounded-full border border-zinc-300 px-3 py-1 text-sm dark:border-zinc-700"
          >
            {i + 1}. {s}
          </li>
        ))}
      </ol>
    </main>
  );
}
