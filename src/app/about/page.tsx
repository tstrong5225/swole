import { PageHeader } from "@/components/PageHeader";

export default function AboutPage() {
  return (
    <>
      <PageHeader title="About" />
      <section className="rounded-2xl border border-border bg-surface p-4 text-sm leading-relaxed">
        <h2 className="font-semibold">Swole</h2>
        <p className="mt-1 text-muted">An offline-first workout tracker. Your data stays on this device.</p>
        <h2 className="mt-4 font-semibold">Exercise data</h2>
        <p className="mt-1 text-muted">
          The exercise library comes from{" "}
          <a className="text-accent underline" href="https://github.com/yuhonas/free-exercise-db" target="_blank" rel="noreferrer">
            free-exercise-db
          </a>{" "}
          by yuhonas, released under the Unlicense (public domain). Images are not included.
        </p>
      </section>
    </>
  );
}
