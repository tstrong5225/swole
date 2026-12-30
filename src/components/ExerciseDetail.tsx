"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useState } from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { db } from "@/lib/db";
import { LibraryError, setExerciseArchived } from "@/lib/exerciseOps";
import { TYPE_LABELS } from "@/lib/exercises";
import { loadTrainingData } from "@/lib/analytics";
import { windowFromParams } from "@/lib/dataWindow";
import { useSeeded } from "@/lib/useSeeded";
import { ExerciseAnalytics } from "./ExerciseAnalytics";
import { ExerciseFormSettings } from "./ExerciseFormSettings";
import { ExerciseHistory } from "./ExerciseHistory";
import { SeedError } from "./SeedError";

export function ExerciseDetail() {
  const params = useSearchParams();
  const id = params.get("id") ?? "";
  // Linked from Progress with ?w=30d (or ?w=custom&from=..&to=..): open on that Data Window.
  const urlWindow = windowFromParams((k) => params.get(k));
  const router = useRouter();
  const seeded = useSeeded();
  const ready = seeded.status === "ready";
  const [error, setError] = useState<string | null>(null);
  const training = useLiveQuery(() => (ready && id ? loadTrainingData() : null), [ready, id]);
  const data = useLiveQuery(async () => {
    if (!ready || !id) return null;
    const exercise = await db.exercise.get(id);
    if (!exercise) return { exercise: null, equipment: null, muscles: new Map<string, string>() };
    const equipment = exercise.equipmentId ? ((await db.equipment.get(exercise.equipmentId)) ?? null) : null;
    const ms = await db.muscle.bulkGet([...exercise.primaryMuscleIds, ...exercise.secondaryMuscleIds]);
    return { exercise, equipment, muscles: new Map(ms.filter(Boolean).map((m) => [m!.id, m!.name])) };
  }, [ready, id]);

  if (seeded.status === "error") return <SeedError retry={seeded.retry} />;
  if (!ready || data === undefined) return <p role="status" className="text-muted">Loading exercise library...</p>;
  const ex = data?.exercise;
  if (!ex || ex.deletedAt !== null)
    return (
      <div>
        <p>Exercise not found.</p>
        <Link href="/exercises" className="text-accent">Back to exercises</Link>
      </div>
    );
  const names = (ids: string[]) => ids.map((m) => data.muscles.get(m)).filter(Boolean).join(", ") || "—";
  const custom = ex.source === "custom";

  async function setArchived(archived: boolean) {
    if (archived && !confirm(`Archive "${ex!.name}"? It will be hidden from the library; history is kept.`)) return;
    try {
      await setExerciseArchived(ex!.id, archived);
      if (archived) router.push("/exercises");
    } catch (e) {
      setError(e instanceof LibraryError ? e.message : "Could not update the exercise.");
    }
  }

  return (
    <article>
      <Link href="/exercises" className="inline-block py-2 text-sm text-muted">← Exercises</Link>
      <h1 className="text-2xl font-bold tracking-tight">{ex.name}</h1>
      {ex.archived && <p className="mt-1 text-sm text-accent">Archived</p>}
      <dl className="mt-4 grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 rounded-2xl border border-border bg-surface p-4 text-sm">
        <dt className="text-muted">Equipment</dt><dd>{data.equipment?.name ?? "—"}</dd>
        <dt className="text-muted">Primary muscles</dt><dd>{names(ex.primaryMuscleIds)}</dd>
        <dt className="text-muted">Secondary muscles</dt><dd>{names(ex.secondaryMuscleIds)}</dd>
        <dt className="text-muted">Type</dt><dd>{TYPE_LABELS[ex.type]}</dd>
        {ex.level && (<><dt className="text-muted">Level</dt><dd className="capitalize">{ex.level}</dd></>)}
        {ex.force && (<><dt className="text-muted">Force</dt><dd className="capitalize">{ex.force}</dd></>)}
        {ex.mechanic && (<><dt className="text-muted">Mechanic</dt><dd className="capitalize">{ex.mechanic}</dd></>)}
        <dt className="text-muted">Category</dt><dd className="capitalize">{ex.category}</dd>
      </dl>
      {custom && (
        <div className="mt-3 flex gap-2">
          <Link
            href={`/exercises/new?id=${encodeURIComponent(ex.id)}`}
            className="flex h-12 flex-1 items-center justify-center rounded-xl border border-border bg-surface font-medium"
          >
            Edit
          </Link>
          {ex.archived ? (
            <button type="button" onClick={() => void setArchived(false)} className="h-12 flex-1 rounded-xl border border-border bg-surface font-medium">
              Unarchive
            </button>
          ) : (
            <button type="button" onClick={() => void setArchived(true)} className="h-12 flex-1 rounded-xl border border-border bg-surface font-medium text-red-400">
              Archive
            </button>
          )}
        </div>
      )}
      {error && <p role="alert" className="mt-2 text-sm text-red-400">{error}</p>}
      {ex.instructions.length > 0 && (
        <details className="mt-4 rounded-2xl border border-border bg-surface p-4" open>
          <summary className="cursor-pointer font-semibold">Instructions</summary>
          <ol className="mt-2 list-decimal space-y-2 pl-5 text-sm">
            {ex.instructions.map((s, i) => (<li key={i}>{s}</li>))}
          </ol>
        </details>
      )}
      <ExerciseFormSettings key={ex.id} exercise={ex} />
      {training && <ExerciseAnalytics sessions={training.sessions} exerciseId={ex.id} unit={training.unit} initialWindow={urlWindow} />}
      <ExerciseHistory exerciseId={ex.id} type={ex.type} />
    </article>
  );
}
