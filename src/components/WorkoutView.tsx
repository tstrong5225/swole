"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useRef, useState } from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { getWorkoutDetail } from "@/lib/summaries";
import { formatPrevious, formatRir, SET_TYPE_LETTER, setLabels } from "@/lib/workoutLogic";
import { discardWorkout } from "@/lib/workouts";
import { useSettings } from "@/lib/useSettings";
import { ConfirmDialog } from "./Dialog";

/** Read-only finished workout. */
export function WorkoutView() {
  const id = useSearchParams().get("id") ?? "";
  const router = useRouter();
  const { weightUnit } = useSettings();
  const [confirm, setConfirm] = useState(false);
  const deleting = useRef(false);
  const [busy, setBusy] = useState(false);
  const data = useLiveQuery(() => getWorkoutDetail(id), [id]);

  if (data === undefined) return <p role="status" className="text-muted">Loading...</p>;
  if (!data)
    return (
      <div>
        <p>Workout not found.</p>
        <Link href="/history" className="text-accent">Back to history</Link>
      </div>
    );
  const { workout: w, items } = data;
  return (
    <article>
      <Link href="/history" className="inline-block py-2 text-sm text-muted">← History</Link>
      <h1 className="text-2xl font-bold tracking-tight">{w.name}</h1>
      <p className="text-sm text-muted">{new Date(w.startedAt).toLocaleString()}</p>
      {w.notes && <p className="mt-2 whitespace-pre-wrap rounded-xl border border-border bg-surface p-3 text-sm">{w.notes}</p>}
      {items.map(({ we, exercise, sets }) => {
        const labels = setLabels(sets);
        return (
          <section key={we.id} className="mt-4 rounded-2xl border border-border bg-surface p-3">
            <h2 className="font-semibold">
              <Link href={`/exercise?id=${encodeURIComponent(we.exerciseId)}`} className="text-accent">
                {exercise?.name ?? "Unknown exercise"}
              </Link>
            </h2>
            <ul className="mt-2 space-y-1 text-sm">
              {sets.map((s, i) => (
                <li key={s.id} className={`flex gap-3 ${s.setType === "warmup" ? "text-muted" : ""}`}>
                  <span className="w-6 font-bold">{SET_TYPE_LETTER[s.setType] || labels[i]}</span>
                  <span className="tabular-nums">{formatPrevious(s, exercise?.type ?? "weight_reps", weightUnit)}</span>
                  {s.rir !== null && <span className="text-muted">{formatRir(s.rir)}</span>}
                </li>
              ))}
            </ul>
          </section>
        );
      })}
      <button
        type="button"
        onClick={() => setConfirm(true)}
        className="mt-6 h-12 w-full rounded-xl border border-border font-medium text-red-400"
      >
        Delete workout
      </button>
      {confirm && (
        <ConfirmDialog
          title="Delete workout?"
          message="It will be removed from your history."
          onClose={() => setConfirm(false)}
          actions={[
            { label: "Cancel", onClick: () => setConfirm(false) },
            {
              label: "Delete",
              tone: "danger",
              disabled: busy,
              onClick: async () => {
                if (deleting.current) return;
                deleting.current = true;
                setBusy(true);
                try {
                  await discardWorkout(w.id);
                  router.push("/history");
                } finally {
                  deleting.current = false;
                  setBusy(false);
                }
              },
            },
          ]}
        />
      )}
    </article>
  );
}
