"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { db } from "@/lib/db";
import { filterExercises, rankRecent } from "@/lib/exercises";
import { getRecentExerciseIds } from "@/lib/workouts";
import { Modal } from "./Dialog";

const MAX = 60;

/** Full-screen sheet: search, recents first, create-custom link. */
export function ExercisePicker({ onPick, onClose }: { onPick: (exerciseId: string) => void; onClose: () => void }) {
  const [input, setInput] = useState("");
  const [query, setQuery] = useState("");
  useEffect(() => {
    const t = setTimeout(() => setQuery(input), 150);
    return () => clearTimeout(t);
  }, [input]);
  const all = useLiveQuery(() => db.exercise.filter((e) => e.deletedAt === null && !e.archived).sortBy("name"), []);
  const recent = useLiveQuery(() => getRecentExerciseIds(30), []);
  const list = useMemo(
    () => rankRecent(filterExercises(all ?? [], { query, equipmentId: "", muscleId: "" }), recent ?? []),
    [all, query, recent],
  );
  const recentSet = useMemo(() => new Set(recent ?? []), [recent]);

  return (
    <Modal
      label="Add exercise"
      onClose={onClose}
      dismissOnBackdrop={false}
      overlayClassName="fixed inset-0 z-[70]"
      className="flex h-full flex-col bg-bg pt-[env(safe-area-inset-top)]"
    >
      <div className="flex items-center gap-2 border-b border-border p-3">
        <input
          type="search"
          data-autofocus
          aria-label="Search exercises"
          placeholder="Search exercises"
          value={input}
          onChange={(e) => setInput(e.target.value)}
          className="h-12 min-w-0 flex-1 rounded-xl border border-border bg-surface px-3 text-base"
        />
        <button type="button" onClick={onClose} className="h-12 px-3 font-medium text-accent">
          Cancel
        </button>
      </div>
      <div className="flex-1 overflow-y-auto p-3 pb-[calc(env(safe-area-inset-bottom)+1rem)]">
        <Link
          href="/exercises/new?return=workout"
          className="mb-3 flex h-12 items-center justify-center rounded-xl border border-border bg-surface font-medium text-accent"
        >
          ＋ Create custom exercise
        </Link>
        {all === undefined ? (
          <p className="text-muted" role="status">Loading...</p>
        ) : list.length === 0 ? (
          <p className="text-center text-muted">No matching exercises.</p>
        ) : (
          <ul className="divide-y divide-border rounded-2xl border border-border bg-surface">
            {list.slice(0, MAX).map((e) => (
              <li key={e.id}>
                <button type="button" onClick={() => onPick(e.id)} className="flex min-h-14 w-full items-center justify-between px-4 py-3 text-left active:bg-surface-2">
                  <span className="font-medium">{e.name}</span>
                  {recentSet.has(e.id) && <span className="ml-2 text-xs text-accent">Recent</span>}
                </button>
              </li>
            ))}
          </ul>
        )}
        {list.length > MAX && <p className="mt-2 text-center text-sm text-muted">Refine your search to see more.</p>}
      </div>
    </Modal>
  );
}
