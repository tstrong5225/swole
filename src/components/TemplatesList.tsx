"use client";

import Link from "next/link";
import { useState } from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { deleteTemplate, formatTarget, listTemplates } from "@/lib/templates";
import { startWorkoutFromRoutine } from "@/lib/workouts";
import { ConfirmDialog } from "./Dialog";

/** Saved templates (routine tables) with Start / Delete. Renders nothing when there are none. */
export function TemplatesList() {
  const templates = useLiveQuery(() => listTemplates(), []);
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<{ id: string; name: string } | null>(null);
  const [partial, setPartial] = useState<{ id: string; name: string; unavailable: string[] } | null>(null);
  if (!templates || templates.length === 0) return null;

  async function start(id: string, allowPartial = false) {
    if (busy) return;
    setBusy(id);
    setMsg(null);
    try {
      const r = await startWorkoutFromRoutine(id, undefined, undefined, { allowPartial });
      if (!r.ok) {
        if (r.reason === "unavailable") setPartial({ id, name: templates?.find((t) => t.routine.id === id)?.routine.name ?? "this template", unavailable: r.unavailable });
        else setMsg(r.reason === "active" ? "A workout is already in progress." : "That template has no usable exercises (they were deleted or archived).");
      }
    } finally {
      setBusy(null);
    }
  }

  return (
    <section aria-label="Templates" className="mt-8">
      <h2 className="text-lg font-semibold">Templates</h2>
      {msg && (
        <p role="alert" className="mt-2 text-sm text-red-400">
          {msg}{" "}
          <Link href="/" className="underline">Go to workout</Link>
        </p>
      )}
      <ul className="mt-2 space-y-2">
        {templates.map(({ routine, items }) => (
          <li key={routine.id} data-testid="template-card" className="rounded-2xl border border-border bg-surface p-4">
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <p className="truncate font-semibold">{routine.name}</p>
                <p className="text-sm text-muted">{items.length} {items.length === 1 ? "exercise" : "exercises"}</p>
              </div>
              <button
                type="button"
                aria-label={`Delete template ${routine.name}`}
                onClick={() => setConfirm({ id: routine.id, name: routine.name })}
                className="h-11 w-11 shrink-0 text-muted"
              >
                ✕
              </button>
            </div>
            <ul className="mt-2 space-y-0.5 text-sm text-muted">
              {items.slice(0, 6).map(({ re, exercise }) => (
                <li key={re.id} className="truncate">
                  {exercise.name}
                  {formatTarget(re) && <span> — {formatTarget(re)}</span>}
                </li>
              ))}
              {items.length > 6 && <li>+{items.length - 6} more</li>}
            </ul>
            <button
              type="button"
              disabled={busy !== null}
              onClick={() => void start(routine.id)}
              className="mt-3 h-12 w-full rounded-xl bg-accent font-semibold text-accent-fg disabled:opacity-50"
            >
              {`Start ${routine.name}`}
            </button>
          </li>
        ))}
      </ul>
      {partial && (
        <ConfirmDialog
          title="Some exercises are unavailable"
          message={`${partial.unavailable.join(", ")} ${partial.unavailable.length === 1 ? "is" : "are"} archived or deleted and will be left out of ${partial.name}. Start without ${partial.unavailable.length === 1 ? "it" : "them"}?`}
          onClose={() => setPartial(null)}
          actions={[
            { label: "Cancel", onClick: () => setPartial(null) },
            {
              label: "Start without them",
              onClick: () => {
                const id = partial.id;
                setPartial(null);
                void start(id, true);
              },
            },
          ]}
        />
      )}
      {confirm && (
        <ConfirmDialog
          title={`Delete ${confirm.name}?`}
          message="The template is removed. Workouts you already logged are not affected."
          onClose={() => setConfirm(null)}
          actions={[
            { label: "Keep", onClick: () => setConfirm(null) },
            {
              label: "Delete",
              tone: "danger",
              onClick: () => {
                const id = confirm.id;
                setConfirm(null);
                void deleteTemplate(id);
              },
            },
          ]}
        />
      )}
    </section>
  );
}
