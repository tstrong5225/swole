"use client";

import Link from "next/link";
import { useLiveQuery } from "dexie-react-hooks";
import { listFinishedWorkouts } from "@/lib/summaries";
import { formatElapsed } from "@/lib/workoutLogic";

export function HistoryList() {
  const list = useLiveQuery(() => listFinishedWorkouts(), []);
  if (list === undefined) return <p role="status" className="text-muted">Loading...</p>;
  if (list.length === 0) return <p className="text-muted">No workouts yet. Finish one and it will show up here.</p>;
  return (
    <ul className="space-y-2">
      {list.map(({ workout: w, exerciseCount, setCount, durationMs }) => (
        <li key={w.id}>
          <Link
            href={`/history/view?id=${encodeURIComponent(w.id)}`}
            className="block min-h-16 rounded-2xl border border-border bg-surface p-4 active:bg-surface-2"
          >
            <span className="block font-semibold">{w.name}</span>
            <span className="block text-sm text-muted">
              {new Date(w.startedAt).toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric", year: "numeric" })}{" "}
              · {formatElapsed(durationMs)} · {exerciseCount} {exerciseCount === 1 ? "exercise" : "exercises"} · {setCount}{" "}
              {setCount === 1 ? "set" : "sets"}
            </span>
          </Link>
        </li>
      ))}
    </ul>
  );
}
