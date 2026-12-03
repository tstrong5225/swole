"use client";

import Link from "next/link";
import { useState } from "react";
import { useLiveQuery } from "dexie-react-hooks";
import type { Exercise, WorkoutExercise, WorkoutSet } from "@/lib/types";
import { setLabels } from "@/lib/workoutLogic";
import { addSet, moveExercise, previousSetFor, removeExerciseFromWorkout } from "@/lib/workouts";
import { ActionSheet, ConfirmDialog } from "./Dialog";
import { SetRow } from "./SetRow";

const headCls = "text-center text-xs uppercase text-muted";

export function ExerciseCard({
  we,
  exercise,
  sets,
  restSeconds,
  isFirst,
  isLast,
}: {
  we: WorkoutExercise;
  exercise: Exercise | null;
  sets: WorkoutSet[];
  restSeconds: number;
  isFirst: boolean;
  isLast: boolean;
}) {
  const [menu, setMenu] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const previous = useLiveQuery(() => previousSetFor(we.exerciseId, we.workoutId), [we.exerciseId, we.workoutId]);
  const labels = setLabels(sets);
  const type = exercise?.type ?? "weight_reps";
  const name = exercise?.name ?? "Unknown exercise";

  return (
    <section className="mt-4 rounded-2xl border border-border bg-surface p-3" aria-label={name}>
      <div className="flex items-center justify-between">
        <h2 className="min-w-0 flex-1 truncate text-lg font-semibold">
          <Link href={`/exercise?id=${encodeURIComponent(we.exerciseId)}`} className="text-accent">
            {name}
          </Link>
        </h2>
        <button
          type="button"
          aria-label={`${name} options`}
          onClick={() => setMenu(true)}
          className="h-11 w-11 text-2xl text-muted"
        >
          ⋯
        </button>
      </div>
      <div className="mt-1 grid grid-cols-[2.75rem_minmax(3.25rem,1fr)_auto] gap-1">
        <span className={headCls}>Set</span>
        <span className={headCls}>Previous</span>
      </div>
      <ul>
        {sets.map((s, i) => (
          <SetRow
            key={s.id}
            set={s}
            label={labels[i]}
            type={type}
            previous={previous ?? null}
            restSeconds={restSeconds}
          />
        ))}
      </ul>
      <button
        type="button"
        onClick={() => void addSet(we.id)}
        className="mt-2 h-11 w-full rounded-xl border border-border bg-surface-2 font-medium"
      >
        Add set
      </button>
      {menu && (
        <ActionSheet
          title={name}
          onClose={() => setMenu(false)}
          options={[
            ...(isFirst ? [] : [{ label: "Move up", onClick: () => void moveExercise(we.id, "up") }]),
            ...(isLast ? [] : [{ label: "Move down", onClick: () => void moveExercise(we.id, "down") }]),
            { label: "Remove exercise", tone: "danger" as const, onClick: () => setConfirm(true) },
          ]}
        />
      )}
      {confirm && (
        <ConfirmDialog
          title={`Remove ${name}?`}
          message="Its sets in this workout will be removed."
          onClose={() => setConfirm(false)}
          actions={[
            { label: "Keep", onClick: () => setConfirm(false) },
            {
              label: "Remove",
              tone: "danger",
              onClick: () => {
                setConfirm(false);
                void removeExerciseFromWorkout(we.id);
              },
            },
          ]}
        />
      )}
    </section>
  );
}
