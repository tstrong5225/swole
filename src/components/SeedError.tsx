export function SeedError({ retry }: { retry: () => void }) {
  return (
    <div role="alert" className="rounded-2xl border border-border bg-surface p-4">
      <p className="text-red-400">Could not load the exercise library.</p>
      <button type="button" onClick={retry} className="mt-3 h-12 rounded-xl bg-accent px-6 font-semibold text-accent-fg">
        Retry
      </button>
    </div>
  );
}
