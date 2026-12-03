"use client";

import { useEffect, useState } from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { db } from "@/lib/db";
import { flushSaves, installAutosaveFlush, scheduleSave } from "@/lib/autosave";
import { clearRestEndsAt } from "@/lib/restTimer";
import type { Exercise, Workout, WorkoutExercise, WorkoutSet } from "@/lib/types";
import { keepWakeLock } from "@/lib/wakeLock";
import { formatElapsed } from "@/lib/workoutLogic";
import {
  addExerciseToWorkout,
  discardWorkout,
  finishWorkout,
  renameWorkout,
  setNotes,
} from "@/lib/workouts";
import { useSettings } from "@/lib/useSettings";
import { ConfirmDialog } from "./Dialog";
import { ExerciseCard } from "./ExerciseCard";
import { ExercisePicker } from "./ExercisePicker";

export interface ActiveData {
  workout: Workout;
  cards: { we: WorkoutExercise; exercise: Exercise | null; sets: WorkoutSet[] }[];
}

const alive = <T extends { deletedAt: number | null }>(r: T) => r.deletedAt === null;

export async function loadActive(workout: Workout): Promise<ActiveData> {
  const wes = (await db.workoutExercise.where("workoutId").equals(workout.id).filter(alive).toArray()).sort(
    (a, b) => a.order - b.order,
  );
  const sets = await db.workoutSet
    .where("workoutExerciseId")
    .anyOf(wes.map((x) => x.id))
    .filter(alive)
    .toArray();
  const exs = await db.exercise.bulkGet(wes.map((x) => x.exerciseId));
  return {
    workout,
    cards: wes.map((we, i) => ({
      we,
      exercise: exs[i] ?? null,
      sets: sets.filter((s) => s.workoutExerciseId === we.id).sort((a, b) => a.order - b.order),
    })),
  };
}

function Elapsed({ startedAt }: { startedAt: number }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const tick = () => setNow(Date.now());
    const id = setInterval(tick, 1000);
    document.addEventListener("visibilitychange", tick);
    return () => {
      clearInterval(id);
      document.removeEventListener("visibilitychange", tick);
    };
  }, []);
  return (
    <span data-testid="elapsed" className="text-sm tabular-nums text-muted">
      {formatElapsed(now - startedAt)}
    </span>
  );
}

type Dlg = null | "discard" | "empty";

export function WorkoutScreen({ data }: { data: ActiveData }) {
  const { workout: w, cards } = data;
  const settings = useSettings();
  const [picker, setPicker] = useState(false);
  const [dlg, setDlg] = useState<Dlg>(null);
  const [name, setName] = useState(w.name);
  const [notes, setNotesText] = useState(w.notes);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    installAutosaveFlush();
    return keepWakeLock();
  }, []);

  async function finish() {
    await flushSaves();
    const r = await finishWorkout(w.id);
    if (r.ok) await clearRestEndsAt();
    else if (r.reason === "empty") setDlg("empty");
    else setErr(`Could not finish (${r.reason}).`);
  }
  async function discard() {
    setDlg(null);
    await flushSaves();
    await discardWorkout(w.id);
    await clearRestEndsAt();
  }

  return (
    <div className="pb-24">
      <div className="flex items-center gap-2">
        <input
          aria-label="Workout name"
          value={name}
          onChange={(e) => {
            setName(e.target.value);
            scheduleSave(`wname:${w.id}`, () => renameWorkout(w.id, e.target.value));
          }}
          onBlur={() => void flushSaves()}
          onFocus={(e) => e.currentTarget.select()}
          className="h-12 min-w-0 flex-1 rounded-xl border border-transparent bg-transparent text-2xl font-bold focus:border-border"
        />
        <button
          type="button"
          onClick={() => void finish()}
          className="h-12 rounded-xl bg-accent px-5 font-semibold text-accent-fg"
        >
          Finish
        </button>
      </div>
      <div className="flex items-center gap-3">
        <Elapsed startedAt={w.startedAt} />
      </div>
      <textarea
        aria-label="Workout notes"
        placeholder="Notes"
        rows={2}
        value={notes}
        onChange={(e) => {
          setNotesText(e.target.value);
          scheduleSave(`wnotes:${w.id}`, () => setNotes(w.id, e.target.value));
        }}
        onBlur={() => void flushSaves()}
        className="mt-2 w-full rounded-xl border border-border bg-surface p-3 text-base"
      />
      {err && <p role="alert" className="mt-2 text-sm text-red-400">{err}</p>}
      {cards.map((c, i) => (
        <ExerciseCard
          key={c.we.id}
          we={c.we}
          exercise={c.exercise}
          sets={c.sets}
          restSeconds={settings.restTimerSeconds}
          isFirst={i === 0}
          isLast={i === cards.length - 1}
        />
      ))}
      <button
        type="button"
        onClick={() => setPicker(true)}
        className="mt-4 h-12 w-full rounded-xl bg-surface-2 font-semibold text-accent"
      >
        Add exercise
      </button>
      <button
        type="button"
        onClick={() => setDlg("discard")}
        className="mt-2 h-12 w-full rounded-xl border border-border font-medium text-red-400"
      >
        Discard workout
      </button>
      {picker && (
        <ExercisePicker
          onClose={() => setPicker(false)}
          onPick={async (id) => {
            setPicker(false);
            const r = await addExerciseToWorkout(w.id, id);
            if (!r.ok) setErr(`Could not add exercise (${r.reason}).`);
          }}
        />
      )}
      {dlg === "discard" && (
        <ConfirmDialog
          title="Discard workout?"
          message="All sets logged in this workout will be deleted."
          onClose={() => setDlg(null)}
          actions={[
            { label: "Keep logging", onClick: () => setDlg(null) },
            { label: "Discard", tone: "danger", onClick: () => void discard() },
          ]}
        />
      )}
      {dlg === "empty" && (
        <ConfirmDialog
          title="No completed sets"
          message="There is nothing to save yet. Discard instead?"
          onClose={() => setDlg(null)}
          actions={[
            { label: "Keep logging", onClick: () => setDlg(null) },
            { label: "Discard instead", tone: "danger", onClick: () => void discard() },
          ]}
        />
      )}
    </div>
  );
}

export function useActiveWorkout(): ActiveData | null | undefined {
  return useLiveQuery(async () => {
    const w = await db.workout.orderBy("startedAt").reverse().filter((x) => x.deletedAt === null && x.endedAt === null).first();
    return w ? loadActive(w) : null;
  }, []);
}
