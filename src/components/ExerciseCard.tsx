"use client";

import Link from "next/link";
import { useState } from "react";
import { useLiveQuery } from "dexie-react-hooks";
import type { Exercise, WorkoutExercise, WorkoutSet } from "@/lib/types";
import { formatTarget } from "@/lib/templates";
import { fieldHeader, fieldsFor, setGridTemplate, setLabels, type SupersetInfo } from "@/lib/workoutLogic";
import { haptic, HAPTIC_EXERCISE_DONE, HAPTIC_SET_DONE } from "@/lib/haptics";
import { setExerciseTrackRir } from "@/lib/exerciseOps";
import {
  addSet,
  moveExercise,
  previousSetFor,
  removeExerciseFromWorkout,
  ungroupSuperset,
} from "@/lib/workouts";
import { ActionSheet, ConfirmDialog } from "./Dialog";
import { FormButton, FormThumb } from "./FormHelp";
import { SetRow } from "./SetRow";

const headCls = "min-w-0 truncate text-center text-xs uppercase text-muted";

const GROUP_COLORS = ["#c6ff3d", "#38bdf8", "#fb923c", "#f472b6"];
export const groupColor = (letter: string) => GROUP_COLORS[(letter.charCodeAt(0) - 65) % GROUP_COLORS.length];

export function ExerciseCard({
  we,
  exercise,
  sets,
  restSeconds,
  isFirst,
  isLast,
  ss,
  selecting,
  selected,
  onToggleSelect,
  onStartSelect,
  onSetCompleted,
}: {
  we: WorkoutExercise;
  exercise: Exercise | null;
  sets: WorkoutSet[];
  restSeconds: number;
  isFirst: boolean;
  isLast: boolean;
  /** Superset position when this exercise is in a superset. */
  ss?: SupersetInfo;
  selecting: boolean;
  selected: boolean;
  onToggleSelect: () => void;
  onStartSelect: () => void;
  onSetCompleted: (setId: string) => { startRest: boolean };
}) {
  const [menu, setMenu] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const previous = useLiveQuery(() => previousSetFor(we.exerciseId, we.workoutId), [we.exerciseId, we.workoutId]);
  const labels = setLabels(sets);
  const type = exercise?.type ?? "weight_reps";
  const name = exercise?.name ?? "Unknown exercise";
  const fields = fieldsFor(type);

  const [pulse, setPulse] = useState(0);
  const allDone = sets.length > 0 && sets.every((s) => s.completedAt !== null);

  /** Haptic + exercise-complete pulse, then the superset/rest logic from the workout screen. */
  function completed(setId: string): { startRest: boolean } {
    const finishing = sets.every((s) => s.id === setId || s.completedAt !== null);
    if (finishing) setPulse((n) => n + 1);
    haptic(finishing ? HAPTIC_EXERCISE_DONE : HAPTIC_SET_DONE);
    return onSetCompleted(setId);
  }

  const color = ss ? groupColor(ss.letter) : undefined;

  return (
    <>
      {ss?.isFirst && (
        <div className="mt-4 flex items-center justify-between rounded-t-2xl px-3 text-sm font-semibold" style={{ color }}>
          <span data-testid="superset-header">Superset {ss.letter} · {ss.size} exercises</span>
          <button
            type="button"
            aria-label={`Ungroup superset ${ss.letter}`}
            onClick={() => void ungroupSuperset(we.id)}
            className="h-11 px-2 text-muted underline"
          >
            Ungroup
          </button>
        </div>
      )}
    <section
      className={`relative border bg-surface p-3 ${allDone ? "border-[var(--done)]/50" : "border-border"} ${
        !ss ? "mt-4 rounded-2xl" : `${ss.isFirst ? "rounded-t-md" : "mt-1"} ${ss.isLast ? "rounded-b-2xl" : ""} border-l-[6px]`
      }`}
      style={ss ? { borderLeftColor: color } : undefined}
      aria-label={name}
      data-complete={allDone}
      data-superset={ss?.label}
    >
      {pulse > 0 && (
        <span
          key={pulse}
          aria-hidden="true"
          data-testid="exercise-complete-pulse"
          className="card-pulse pointer-events-none absolute inset-0 rounded-[inherit] border-2 border-[var(--done)]"
        />
      )}
      <div className="flex items-center justify-between">
        {selecting && (
          <button
            type="button"
            role="checkbox"
            aria-checked={selected}
            aria-label={`Select ${name}`}
            disabled={!!ss}
            onClick={onToggleSelect}
            className={`mr-2 flex h-11 w-11 shrink-0 items-center justify-center rounded-lg border text-xl disabled:opacity-30 ${
              selected ? "border-accent bg-accent text-accent-fg" : "border-border bg-surface-2"
            }`}
          >
            {selected ? "✓" : ""}
          </button>
        )}
        {exercise && <FormThumb exercise={exercise} />}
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
      {(ss || allDone || exercise) && (
        <div className="flex flex-wrap items-center gap-2">
        {ss && (
          <span
            data-testid="superset-label"
            className="rounded-md px-2 py-1 text-sm font-bold text-accent-fg"
            style={{ background: color }}
          >
            {ss.label}
          </span>
        )}
        {allDone && (
          <span data-testid="exercise-done" className="rounded-full bg-[var(--done-bg)] px-2 py-1 text-xs font-semibold text-[var(--done)]">
            ✓ Done
          </span>
        )}
        {exercise && <FormButton exercise={exercise} />}
        </div>
      )}
      {formatTarget(we) && (
        <p data-testid="exercise-target" className="mt-1 text-sm font-medium text-accent">
          Target: {formatTarget(we)}
        </p>
      )}
      <div
        data-testid="set-header"
        className="mt-1 grid items-center gap-1"
        style={{ gridTemplateColumns: setGridTemplate(fields.length) }}
      >
        <span className={headCls}>Set</span>
        <span className={headCls}>Previous</span>
        {fields.map((f) => (
          <span key={f} data-col={f} className={headCls}>
            {fieldHeader(f, type, sets.map((s) => s.weightUnit))}
          </span>
        ))}
        <span className={headCls} aria-hidden="true">✓</span>
        <span className={headCls} aria-hidden="true" />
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
            onCompleted={completed}
            trackRir={exercise?.trackRir ?? false}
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
            ...(isFirst || (ss && ss.isFirst) ? [] : [{ label: "Move up", onClick: () => void moveExercise(we.id, "up") }]),
            ...(isLast || (ss && ss.isLast) ? [] : [{ label: "Move down", onClick: () => void moveExercise(we.id, "down") }]),
            ...(ss
              ? [{ label: `Ungroup superset ${ss.letter}`, onClick: () => void ungroupSuperset(we.id) }]
              : [{ label: "Make superset...", onClick: onStartSelect }]),
            ...(exercise
              ? [
                  {
                    label: `Track RIR: ${exercise.trackRir ? "on (tap to turn off)" : "off (tap to turn on)"}`,
                    onClick: () => void setExerciseTrackRir(exercise.id, !exercise.trackRir),
                  },
                ]
              : []),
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
    </>
  );
}
