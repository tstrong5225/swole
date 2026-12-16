"use client";

import Link from "next/link";
import { useState } from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { e1rm } from "@/lib/e1rm";
import { getExerciseHistory, sessionNearDate } from "@/lib/history";
import { roundTo } from "@/lib/units";
import type { ExerciseType } from "@/lib/types";
import { formatPrevious, formatRir, SET_TYPE_LETTER } from "@/lib/workoutLogic";
import { useSettings } from "@/lib/useSettings";

export function ExerciseHistory({ exerciseId, type }: { exerciseId: string; type: ExerciseType }) {
  const { weightUnit } = useSettings();
  const sessions = useLiveQuery(() => getExerciseHistory(exerciseId), [exerciseId]);
  const [highlight, setHighlight] = useState<string | null>(null);

  function jump(iso: string) {
    if (!sessions || !iso) return;
    const s = sessionNearDate(sessions, iso);
    if (!s) return;
    setHighlight(s.workoutId);
    document.getElementById(`session-${s.workoutId}`)?.scrollIntoView({ block: "center", behavior: "smooth" });
  }

  return (
    <section className="mt-4 rounded-2xl border border-border bg-surface p-4" aria-label="History">
      <h2 className="font-semibold">History</h2>
      {sessions === undefined ? (
        <p className="mt-1 text-sm text-muted">Loading...</p>
      ) : sessions.length === 0 ? (
        <p className="mt-1 text-sm text-muted">No history yet</p>
      ) : (
        <>
          <label className="mt-2 flex items-center gap-2 text-sm text-muted">
            Jump to date
            <input
              type="date"
              aria-label="Jump to date"
              onChange={(e) => jump(e.target.value)}
              className="h-11 flex-1 rounded-xl border border-border bg-surface-2 px-3 text-base text-fg"
            />
          </label>
          <ol className="mt-3 space-y-3">
            {sessions.map((s) => (
              <li
                key={s.workoutId}
                id={`session-${s.workoutId}`}
                data-testid="history-session"
                data-highlight={highlight === s.workoutId}
                className={`rounded-xl border p-3 ${highlight === s.workoutId ? "border-accent" : "border-border"}`}
              >
                <p className="text-sm font-medium">
                  {new Date(s.date).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" })}
                  {" · "}
                  <Link href={s.inProgress ? "/" : `/history/view?id=${encodeURIComponent(s.workoutId)}`} className="text-accent">
                    {s.workoutName}
                  </Link>
                  {s.inProgress && <span className="ml-2 text-xs text-muted">in progress</span>}
                </p>
                <ul className="mt-2 space-y-1 text-sm">
                  {s.sets.map((set) => {
                    const best = s.bestSet?.id === set.id;
                    const est = best ? e1rm(set.weight, set.reps) : null;
                    return (
                      <li
                        key={set.id}
                        data-best={best}
                        className={`flex items-center gap-3 rounded-lg px-2 py-1 ${
                          best ? "bg-surface-2 font-semibold text-accent" : set.setType === "warmup" ? "text-muted" : ""
                        }`}
                      >
                        <span className="w-5 font-bold">{SET_TYPE_LETTER[set.setType] || "•"}</span>
                        <span className="tabular-nums">{formatPrevious(set, type, weightUnit)}</span>
                        {set.rir !== null && <span className="text-xs text-muted">{formatRir(set.rir)}</span>}
                        {best && est !== null && (
                          <span className="ml-auto text-xs">est. 1RM {roundTo(est, 1)} {set.weightUnit}</span>
                        )}
                      </li>
                    );
                  })}
                </ul>
              </li>
            ))}
          </ol>
        </>
      )}
    </section>
  );
}
