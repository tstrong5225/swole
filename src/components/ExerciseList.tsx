"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { db } from "@/lib/db";
import { filterExercises } from "@/lib/exercises";
import { useSeeded } from "@/lib/useSeeded";
import { SeedError } from "./SeedError";

const PAGE = 50;
const field =
  "h-12 w-full rounded-xl border border-border bg-surface px-3 text-base text-fg placeholder:text-muted";

export function ExerciseList() {
  const seeded = useSeeded();
  const [input, setInput] = useState("");
  const [query, setQuery] = useState("");
  const [equipmentId, setEquipmentId] = useState("");
  const [muscleId, setMuscleId] = useState("");
  const [includeSecondary, setIncludeSecondary] = useState(false);
  const [showArchived, setShowArchived] = useState(false);
  const [shown, setShown] = useState(PAGE);

  useEffect(() => {
    const t = setTimeout(() => setQuery(input), 200);
    return () => clearTimeout(t);
  }, [input]);

  const ready = seeded.status === "ready";
  const exercises = useLiveQuery(
    () => (ready ? db.exercise.filter((e) => e.deletedAt === null && (showArchived || !e.archived)).sortBy("name") : []),
    [ready, showArchived],
  );
  const equipment = useLiveQuery(
    () => (ready ? db.equipment.filter((e) => e.deletedAt === null).sortBy("name") : []),
    [ready],
  );
  const muscles = useLiveQuery(
    () => (ready ? db.muscle.filter((e) => e.deletedAt === null).sortBy("name") : []),
    [ready],
  );

  const results = useMemo(
    () => filterExercises(exercises ?? [], { query, equipmentId, muscleId, includeSecondary }),
    [exercises, query, equipmentId, muscleId, includeSecondary],
  );
  const eqName = useMemo(() => new Map((equipment ?? []).map((e) => [e.id, e.name])), [equipment]);
  const muName = useMemo(() => new Map((muscles ?? []).map((e) => [e.id, e.name])), [muscles]);

  if (seeded.status === "error") return <SeedError retry={seeded.retry} />;
  if (!ready || exercises === undefined)
    return <p role="status" className="text-muted">Loading exercise library...</p>;

  return (
    <div>
      <input
        type="search"
        aria-label="Search exercises"
        placeholder="Search exercises"
        value={input}
        onChange={(e) => {
          setInput(e.target.value);
          setShown(PAGE);
        }}
        className={field}
      />
      <div className="mt-2 grid grid-cols-2 gap-2">
        <select
          aria-label="Equipment"
          value={equipmentId}
          onChange={(e) => {
            setEquipmentId(e.target.value);
            setShown(PAGE);
          }}
          className={field}
        >
          <option value="">All equipment</option>
          {(equipment ?? []).map((e) => (
            <option key={e.id} value={e.id}>{e.name}</option>
          ))}
        </select>
        <select
          aria-label="Primary muscle"
          value={muscleId}
          onChange={(e) => {
            setMuscleId(e.target.value);
            setShown(PAGE);
          }}
          className={field}
        >
          <option value="">All primary muscles</option>
          {(muscles ?? []).map((m) => (
            <option key={m.id} value={m.id}>{m.name}</option>
          ))}
        </select>
      </div>
      <div className="mt-2 flex flex-wrap gap-x-6 text-sm">
        <label className="flex min-h-11 items-center gap-2">
          <input
            type="checkbox"
            checked={includeSecondary}
            onChange={(e) => setIncludeSecondary(e.target.checked)}
            className="h-5 w-5 accent-[var(--accent)]"
          />
          Include secondary muscles
        </label>
        <label className="flex min-h-11 items-center gap-2">
          <input
            type="checkbox"
            checked={showArchived}
            onChange={(e) => {
              setShowArchived(e.target.checked);
              setShown(PAGE);
            }}
            className="h-5 w-5 accent-[var(--accent)]"
          />
          Show archived
        </label>
      </div>
      <p role="status" data-testid="result-count" className="mt-3 text-sm text-muted">
        {results.length} {results.length === 1 ? "exercise" : "exercises"}
      </p>
      <ul className="mt-2 divide-y divide-border rounded-2xl border border-border bg-surface">
        {results.slice(0, shown).map((e) => (
          <li key={e.id}>
            <Link href={`/exercise?id=${encodeURIComponent(e.id)}`} className="block min-h-14 px-4 py-3 active:bg-surface-2">
              <span className="block font-medium">{e.name}{e.archived && <span className="ml-2 text-xs text-accent">Archived</span>}</span>
              <span className="block text-sm text-muted">
                {[eqName.get(e.equipmentId ?? ""), e.primaryMuscleIds.map((m) => muName.get(m)).filter(Boolean).join(", ")]
                  .filter(Boolean)
                  .join(" · ")}
              </span>
            </Link>
          </li>
        ))}
      </ul>
      {results.length === 0 && <p className="mt-4 text-center text-muted">No matching exercises.</p>}
      {results.length > shown && (
        <button
          type="button"
          onClick={() => setShown((n) => n + PAGE)}
          className="mt-3 h-12 w-full rounded-xl border border-border bg-surface font-medium"
        >
          Show more ({results.length - shown} remaining)
        </button>
      )}
    </div>
  );
}
