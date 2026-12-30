"use client";

import Link from "next/link";
import { useRef, useState } from "react";
import { useLiveQuery } from "dexie-react-hooks";
import {
  exerciseStats,
  fromKg,
  hasWorkingSets,
  loadTrainingData,
  recentPrs,
  stalledLifts,
  volumeBuckets,
  weekStart,
  type Granularity,
} from "@/lib/analytics";
import { filterWindow, inWindow, resolveWindow, windowToQuery } from "@/lib/dataWindow";
import { computeBalance, computeConsistency, computeTonnage, computeWarmupRoi } from "@/lib/insights";
import { computeHeatMap } from "@/lib/muscleMap";
import { roundTo } from "@/lib/units";
import { useDataWindow } from "@/lib/useDataWindow";
import { useSeeded } from "@/lib/useSeeded";
import { BodyweightCard } from "./BodyweightCard";
import { BarChart } from "./Charts";
import { DataWindowPicker } from "./DataWindowPicker";
import { ExerciseAnalytics } from "./ExerciseAnalytics";
import { MuscleHeatMapCard } from "./MuscleHeatMap";
import { BalanceCard, ConsistencyCard, TonnageSummary, WarmupRoiCard } from "./ProgressCards";
import { SeedError } from "./SeedError";

const card = "mt-4 rounded-2xl border border-border bg-surface p-4";
const label = (t: number, g: Granularity) =>
  new Date(t).toLocaleDateString(undefined, g === "week" ? { month: "short", day: "numeric" } : { month: "short", year: "2-digit" });
const MAX_BUCKETS = { week: 53, month: 24 };

export function ProgressView() {
  const seeded = useSeeded();
  const data = useLiveQuery(() => (seeded.status === "ready" ? loadTrainingData() : null), [seeded.status]);
  const [dw, setDw] = useDataWindow();
  const [gran, setGran] = useState<Granularity>("week");
  const [picked, setPicked] = useState<string | null>(null);
  const [now] = useState(() => Date.now());
  const exRef = useRef<HTMLElement>(null);

  if (seeded.status === "error") return <SeedError retry={seeded.retry} />;
  if (!data) return <p role="status" className="text-muted">Loading...</p>;
  const { sessions, exercises, muscles, unit } = data;
  // Warm-up-only history has nothing to chart; show the same empty state (bodyweight can still be logged).
  if (!hasWorkingSets(sessions))
    return (
      <div>
        <p className="rounded-2xl border border-border bg-surface p-4 text-muted">Finish a workout to see your progress here.</p>
        <BodyweightCard unit={unit} win={resolveWindow({ preset: "all" }, now)} now={now} />
      </div>
    );

  const win = resolveWindow(dw, now, sessions[0]?.date ?? null);
  const inWin = filterWindow(sessions, win);
  const windowHasData = hasWorkingSets(inWin);

  // Volume chart: buckets covering the window (latest N when it is long).
  const nBuckets =
    gran === "week"
      ? Math.min(MAX_BUCKETS.week, Math.max(2, Math.round((weekStart(win.effEndMs) - weekStart(win.effStartMs)) / (7 * 86_400_000)) + 1))
      : Math.min(
          MAX_BUCKETS.month,
          Math.max(2, (new Date(win.effEndMs).getFullYear() - new Date(win.effStartMs).getFullYear()) * 12 + new Date(win.effEndMs).getMonth() - new Date(win.effStartMs).getMonth() + 1),
        );
  const buckets = volumeBuckets(inWin, gran, nBuckets, win.effEndMs);
  const tonnage = computeTonnage(sessions, win, unit, now);
  const heat = computeHeatMap(sessions, exercises, muscles, win, now);
  const balance = computeBalance(sessions, exercises, muscles, win);
  const consistency = computeConsistency(sessions, win);
  const roi = computeWarmupRoi(sessions, exercises, win);

  // PRs are judged against ALL earlier history, then limited to the window.
  const prs = recentPrs(sessions, now, 36_500).filter((p) => inWindow(p.date, win));
  const stalled = stalledLifts(sessions.filter((s) => s.date <= win.endMs), win.effEndMs, Math.max(7, win.spanDays));
  const name = (id: string) => exercises.get(id)?.name ?? "Unknown exercise";
  const usedIds = [...new Set(sessions.map((s) => s.exerciseId))].sort((a, b) => name(a).localeCompare(name(b)));
  const sel = picked && usedIds.includes(picked) ? picked : null;
  const pick = (id: string) => {
    setPicked(id);
    // Let the section mount before scrolling to it.
    requestAnimationFrame(() => exRef.current?.scrollIntoView?.({ behavior: "smooth", block: "start" }));
  };

  return (
    <div className="pb-4">
      <div className="sticky top-0 z-30 -mx-4 border-b border-border bg-bg/95 px-4 py-2 backdrop-blur" data-testid="progress-window-bar">
        <DataWindowPicker value={dw} onChange={setDw} earliestMs={sessions[0]?.date ?? null} testId="progress-window" />
      </div>

      {!windowHasData && (
        <p className="mt-4 rounded-2xl border border-border bg-surface p-4 text-sm text-muted" role="status" data-testid="window-empty">
          No finished workouts in this window ({win.startDate} to {win.endDate}). Try a wider window.
        </p>
      )}

      <section className={card} aria-label="Total lifted">
        <div className="flex items-center justify-between gap-2">
          <h2 className="font-semibold">Volume &amp; milestones</h2>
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
        <div className="mt-2">
          <TonnageSummary t={tonnage} windowLabel={win.label} />
        </div>
        <BarChart
          title={gran === "week" ? "Weekly volume" : "Monthly volume"}
          unit={unit}
          points={buckets.map((b) => ({ x: b.start, y: Math.round(fromKg(b.volumeKg, unit)), label: label(b.start, gran) }))}
        />
        <p className="mt-1 text-xs text-muted">Working sets only · warm-ups never count.</p>
      </section>

      <MuscleHeatMapCard map={heat} unit={unit} now={now} windowLabel={win.label} onPickExercise={pick} />
      <BalanceCard balance={balance} unit={unit} />
      <ConsistencyCard c={consistency} unit={unit} />
      <BodyweightCard unit={unit} win={win} now={now} />
      <WarmupRoiCard roi={roi} unit={unit} onPick={pick} />

      <section className={card} aria-label="Personal records">
        <h2 className="font-semibold">PRs in this window</h2>
        {prs.length === 0 ? (
          <p className="mt-1 text-sm text-muted">No new e1RM records in this window.</p>
        ) : (
          <ul className="mt-2 space-y-1">
            {prs.slice(0, 8).map((p) => (
              <li key={`${p.workoutId}-${p.exerciseId}`}>
                <button type="button" onClick={() => pick(p.exerciseId)} className="flex min-h-11 w-full items-center justify-between rounded-lg px-2 text-left active:bg-surface-2">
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
                  <button type="button" onClick={() => pick(s.exerciseId)} className="min-h-11 w-full truncate rounded-lg px-2 text-left text-orange-400 active:bg-surface-2">
                    {name(s.exerciseId)}
                  </button>
                </li>
              ))}
            </ul>
          </>
        )}
      </section>

      <section className={card} aria-label="Exercise analytics" ref={exRef} style={{ scrollMarginTop: "9rem" }}>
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
              {name(id)} ({exerciseStats(inWin, id).length})
            </option>
          ))}
        </select>
        {sel ? (
          <>
            <ExerciseAnalytics sessions={sessions} exerciseId={sel} unit={unit} now={now} window={dw} showPicker={false} />
            <Link href={`/exercise?id=${encodeURIComponent(sel)}&${windowToQuery(dw)}`} className="mt-2 inline-block py-2 text-sm text-accent">
              Open exercise details →
            </Link>
          </>
        ) : (
          <p className="mt-2 text-sm text-muted">Pick an exercise, tap a muscle or a PR above. It follows the Data Window.</p>
        )}
      </section>
    </div>
  );
}
