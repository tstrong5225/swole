"use client";

import { useEffect, useState } from "react";
import { ACCENTS, DEFAULT_ACCENT, applyAccent, readAccent, writeAccent } from "@/lib/theme";

export function AccentPicker() {
  const [accent, setAccent] = useState<string>(DEFAULT_ACCENT);
  // localStorage is unavailable during the server render; pick up the stored value once mounted.
  useEffect(() => {
    const id = window.setTimeout(() => setAccent(readAccent()), 0);
    return () => window.clearTimeout(id);
  }, []);

  function choose(id: string) {
    setAccent(id);
    writeAccent(id);
    applyAccent(id);
  }

  return (
    <section className="mt-4 rounded-2xl border border-border bg-surface p-4">
      <h2 className="font-semibold">Accent color</h2>
      <div role="radiogroup" aria-label="Accent color" className="mt-3 grid grid-cols-5 gap-1.5">
        {ACCENTS.map((a) => {
          const on = accent === a.id;
          return (
            <button
              key={a.id}
              type="button"
              role="radio"
              aria-checked={on}
              aria-label={a.label}
              data-accent-option={a.id}
              onClick={() => choose(a.id)}
              className={`flex min-h-16 flex-col items-center justify-center gap-1 rounded-xl border-2 px-0.5 py-2 font-medium ${
                on ? "border-fg bg-surface-2" : "border-border bg-surface-2"
              }`}
            >
              <span
                aria-hidden="true"
                className="flex h-7 w-7 items-center justify-center rounded-full text-sm font-bold"
                style={{ background: a.color, color: a.fg }}
              >
                {on ? "✓" : ""}
              </span>
              <span data-accent-label className="w-full text-center text-[11px] leading-tight break-words">{a.label}</span>
            </button>
          );
        })}
      </div>
    </section>
  );
}
