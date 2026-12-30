"use client";

import Link from "next/link";
import { useState } from "react";
import { useLiveQuery } from "dexie-react-hooks";
import {
  exerciseStats,
  fromKg,
  hasWorkingSets,
  loadTrainingData,
  muscleSetsByWeek,
  recentPrs,
  stalledLifts,
  volumeBuckets,
  volumeDeltaPct,
  type Granularity,
} from "@/lib/analytics";
import { roundTo } from "@/lib/units";
import { useSeeded } from "@/lib/useSeeded";
import { BarChart, HBars } from "./Charts";
import { ExerciseAnalytics } from "./ExerciseAnalytics";
import { SeedError } from "./SeedError";

const card = "mt-4 rounded-2xl border border-border bg-surface p-4";
const label = (t: number, g: Granularity) =>
  new Date(t).toLocaleDateString(undefined, g === "week" ? { month: "short", day: "numeric" } : { month: "short", year: "2-digit" });

export function ProgressView() {
  const seeded = useSeeded();
  const data = useLiveQuery(() => (seeded.status === "ready" ? loadTrainingData() : null), [seeded.status]);
  const [gran, setGran] = useState<Granularity>("week");
  const [picked, setPicked] = useState<string | null>(null);
  const [now] = useState(() => Date.now());

  if (seeded.status === "error") return <SeedError retry={seeded.retry} />;
  if (!data) return <p role="status" className="text-muted">Loading...</p>;
  const { sessions, exercises, muscles, unit } = data;
  // Warm-up-only history has nothing to chart; show the same empty state.
  if (!hasWorkingSets(sessions))
    return <p className="rounded-2xl border border-border bg-surface p-4 text-muted">Finish a workout to see your progress here.</p>;

  const count = gran === "week" ? 12 : 12;
  const buckets = volumeBuckets(sessions, gran, count, now);
  const n = gran === "week" ? 4 : 3;
  const delta = volumeDeltaPct(buckets, n);
  const mus = muscleSetsByWeek(sessions, exercises, muscles, 4, now);
  const current = mus.rows.map((r) => ({ label: r.group, value: r.perWeek[r.perWeek.length - 1] }));
  const avg4 = mus.rows.map((r) => ({ label: r.group, value: roundTo(r.total / 4, 1) }));
  const median = [...avg4].map((r) => r.value).sort((a, b) => a - b)[Math.floor(avg4.length / 2)] ?? 0;
  const prs = recentPrs(sessions, now, 90);
  const stalled = stalledLifts(sessions, now);
  const name = (id: string) => exercises.get(id)?.name ?? "Unknown exercise";
  const usedIds = [...new Set(sessions.map((s) => s.exerciseId))].sort((a, b) => name(a).localeCompare(name(b)));
  const sel = picked && usedIds.includes(picked) ? picked : null;

  return (
    <div className="pb-4">
      <section className={card} aria-label="Total lifted">
        <div className="flex items-center justify-between">
          <h2 className="font-semibold">Total {unit} lifted</h2>
          <div role="radiogroup" aria-label="Group by" className="flex gap-1">
            {(["week", "month"] as Granularity[]).map((g) => (
              <button
                key={g}
                type="button"
                role="radio"
                aria-checked={gran === g}
                onClick={() => setGran(g)}
                className={`h-9 rounded-lg px-3 text-sm font-semibold ${gran === g ? "bg-accent text-accent-fg" : "border border-border bg-surface-2"}`}
              >
                {g === "week" ? "Weekly" : "Monthly"}
              </button>
            ))}
          </div>
        </div>
        <p className="mt-1 text-sm text-muted" data-testid="volume-delta">
          {delta === null ? "Not enough history for a trend yet." : (
            <>
              Last {n} {gran === "week" ? "weeks" : "months"} vs the {n} before:{" "}
              <b className={delta >= 0 ? "text-accent" : "text-orange-400"}>{delta > 0 ? "+" : ""}{delta}%</b>
            </>
          )}
          {" · working sets only"}
        </p>
        <BarChart
          title={gran === "week" ? "Weekly volume" : "Monthly volume"}
          unit={unit}
          points={buckets.map((b) => ({ x: b.start, y: Math.round(fromKg(b.volumeKg, unit)), label: label(b.start, gran) }))}
        />
      </section>

      <section className={card} aria-label="Sets per muscle group">
        <h2 className="font-semibold">Working sets by muscle group</h2>
        <p className="text-sm text-muted">This week (orange = well below your 4-week average)</p>
        {current.length === 0 ? (
          <p className="mt-2 text-sm text-muted">No sets in the last 4 weeks.</p>
        ) : (
          <HBars rows={current} unit="sets" flagBelow={Math.max(0, median / 2)} />
        )}
        {avg4.length > 0 && (
          <details className="mt-2 text-sm text-muted">
            <summary className="cursor-pointer py-1">4-week weekly average</summary>
            <HBars rows={avg4} unit="/wk" />
          </details>
        )}
      </section>

      <section className={card} aria-label="Personal records">
        <h2 className="font-semibold">Recent PRs</h2>
        {prs.length === 0 ? (
          <p className="mt-1 text-sm text-muted">No new e1RM records in the last 90 days.</p>
        ) : (
          <ul className="mt-2 space-y-1">
            {prs.slice(0, 8).map((p) => (
              <li key={`${p.workoutId}-${p.exerciseId}`}>
                <button type="button" onClick={() => setPicked(p.exerciseId)} className="flex min-h-11 w-full items-center justify-between rounded-lg px-2 text-left active:bg-surface-2">
                  <span className="truncate text-accent">{name(p.exerciseId)}</span>
                  <span className="ml-2 shrink-0 text-sm tabular-nums">
                    {roundTo(fromKg(p.e1rmKg, unit), 1)} {unit}
                    <span className="ml-1 text-muted">+{roundTo(fromKg(p.e1rmKg - p.previousKg, unit), 1)}</span>
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}
        {stalled.length > 0 && (
          <>
            <h3 className="mt-3 text-sm font-semibold text-muted">Stalled (3+ sessions without progress)</h3>
            <ul className="mt-1 space-y-1">
              {stalled.slice(0, 6).map((s) => (
                <li key={s.exerciseId}>
                  <button type="button" onClick={() => setPicked(s.exerciseId)} className="min-h-11 w-full truncate rounded-lg px-2 text-left text-orange-400 active:bg-surface-2">
                    {name(s.exerciseId)}
                  </button>
                </li>
              ))}
            </ul>
          </>
        )}
      </section>

      <section className={card} aria-label="Exercise analytics">
        <h2 className="font-semibold">Exercise analytics</h2>
        <label className="sr-only" htmlFor="progress-ex">Exercise</label>
        <select
          id="progress-ex"
          value={sel ?? ""}
          onChange={(e) => setPicked(e.target.value || null)}
          className="mt-2 h-12 w-full rounded-xl border border-border bg-surface-2 px-3 text-base"
        >
          <option value="">Choose an exercise…</option>
          {usedIds.map((id) => (
            <option key={id} value={id}>
              {name(id)} ({exerciseStats(sessions, id).length})
            </option>
          ))}
        </select>
        {sel ? (
          <>
            <ExerciseAnalytics sessions={sessions} exerciseId={sel} unit={unit} now={now} />
            <Link href={`/exercise?id=${encodeURIComponent(sel)}`} className="mt-2 inline-block py-2 text-sm text-accent">
              Open exercise details →
            </Link>
          </>
        ) : (
          <p className="mt-2 text-sm text-muted">Pick an exercise, or tap a PR above.</p>
        )}
      </section>
    </div>
  );
}
