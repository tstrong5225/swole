"use client";

import Link from "next/link";
import { useLiveQuery } from "dexie-react-hooks";
import { listTemplates } from "@/lib/templates";
import { formatElapsed } from "@/lib/workoutLogic";
import { listFinishedWorkouts } from "@/lib/summaries";
import { startWorkout } from "@/lib/workouts";
import { useSeeded } from "@/lib/useSeeded";
import { TemplatesList } from "./TemplatesList";
import { BackupNudge } from "./BackupNudge";
import { SeedError } from "./SeedError";
import { useActiveWorkout, WorkoutScreen } from "./WorkoutScreen";

export function WorkoutHome() {
  const seeded = useSeeded();
  const active = useActiveWorkout();
  const last = useLiveQuery(async () => (await listFinishedWorkouts())[0] ?? null, []);
  const templates = useLiveQuery(() => listTemplates(), []);

  if (seeded.status === "error") return <SeedError retry={seeded.retry} />;
  if (active === undefined || seeded.status !== "ready")
    return <p role="status" className="text-muted">Loading...</p>;
  if (active) return <WorkoutScreen data={active} />;

  return (
    <div>
      <h1 className="text-2xl font-bold tracking-tight">Workout</h1>
      <button
        type="button"
        onClick={() => void startWorkout()}
        className="mt-6 h-20 w-full rounded-2xl bg-accent text-xl font-bold text-accent-fg active:opacity-80"
      >
        Start workout
      </button>
      {templates && templates.length === 0 && (
        <section aria-label="Get started" data-testid="empty-routines" className="mt-3 rounded-2xl border border-border bg-surface p-3">
          <Link href="/coach" className="flex min-h-11 items-center justify-between font-semibold text-accent">
            Build your first routine with AI Coach <span aria-hidden="true">›</span>
          </Link>
          <Link href="/settings" className="flex min-h-11 items-center justify-between text-sm text-muted">
            Import Strong CSV <span aria-hidden="true">›</span>
          </Link>
        </section>
      )}
      <BackupNudge />
      <TemplatesList />
      {last && (
        <Link
          href={`/history/view?id=${encodeURIComponent(last.workout.id)}`}
          className="mt-6 block rounded-2xl border border-border bg-surface p-4"
        >
          <p className="text-xs uppercase text-muted">Last workout</p>
          <p className="mt-1 text-lg font-semibold">{last.workout.name}</p>
          <p className="text-sm text-muted">
            {new Date(last.workout.startedAt).toLocaleDateString()} · {formatElapsed(last.durationMs)} ·{" "}
            {last.exerciseCount} exercises · {last.setCount} sets
          </p>
        </Link>
      )}
    </div>
  );
}
