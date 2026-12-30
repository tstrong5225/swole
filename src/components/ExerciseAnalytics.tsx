"use client";

import { useState } from "react";
import {
  allTimeBests,
  exerciseStats,
  fromKg,
  inRange,
  prSessionIds,
  RANGES,
  warmupImpact,
  type ExSession,
  type RangeKey,
} from "@/lib/analytics";
import { roundTo } from "@/lib/units";
import type { WeightUnit } from "@/lib/types";
import { BarChart, LineChart, type ChartPoint } from "./Charts";

const dayLabel = (t: number) => new Date(t).toLocaleDateString(undefined, { month: "short", day: "numeric" });
const sign = (n: number) => `${n > 0 ? "+" : ""}${n}%`;

export function RangePicker({ value, onChange }: { value: RangeKey; onChange: (r: RangeKey) => void }) {
  return (
    <div role="radiogroup" aria-label="Timeframe" className="mt-2 grid grid-cols-4 gap-1">
      {RANGES.map((r) => (
        <button
          key={r}
          type="button"
          role="radio"
          aria-checked={value === r}
          onClick={() => onChange(r)}
          className={`h-10 rounded-lg text-sm font-semibold ${value === r ? "bg-accent text-accent-fg" : "border border-border bg-surface-2"}`}
        >
          {r}
        </button>
      ))}
    </div>
  );
}

/** Charts + warm-up impact for one exercise, from all finished sessions. */
export function ExerciseAnalytics({ sessions, exerciseId, unit, now: nowProp }: { sessions: ExSession[]; exerciseId: string; unit: WeightUnit; now?: number }) {
  const [range, setRange] = useState<RangeKey>("90D");
  const [mountedAt] = useState(() => Date.now());
  const now = nowProp ?? mountedAt;
  const all = exerciseStats(sessions, exerciseId).filter((s) => s.workingSets > 0);
  if (all.length === 0) {
    return (
      <section className="mt-4 rounded-2xl border border-border bg-surface p-4" aria-label="Analytics">
        <h2 className="font-semibold">Progress</h2>
        <p className="mt-1 text-sm text-muted">Finish a workout with this exercise to see charts.</p>
      </section>
    );
  }
  const prs = prSessionIds(all); // PRs are judged against ALL history, then filtered to the range
  const stats = inRange(all, range, now);
  const bests = allTimeBests(all);
  const r1 = (kg: number) => roundTo(fromKg(kg, unit), 1);
  const e1: ChartPoint[] = stats.filter((s) => s.topE1rmKg !== null).map((s) => ({ x: s.date, y: r1(s.topE1rmKg!), label: dayLabel(s.date), badge: prs.has(s.workoutId) }));
  const vol: ChartPoint[] = stats.filter((s) => s.volumeKg > 0).map((s) => ({ x: s.date, y: Math.round(fromKg(s.volumeKg, unit)), label: dayLabel(s.date) }));
  const best: ChartPoint[] = stats.filter((s) => s.topWeightKg !== null).map((s) => ({ x: s.date, y: r1(s.topWeightKg!), label: dayLabel(s.date), badge: prs.has(s.workoutId) }));
  const rir: ChartPoint[] = stats.filter((s) => s.avgRir !== null).map((s) => ({ x: s.date, y: roundTo(s.avgRir!, 1), label: dayLabel(s.date) }));
  const impact = warmupImpact(stats);
  const fmtKg = (v: number | null) => (v === null ? "—" : `${r1(v)} ${unit}`);

  return (
    <section className="mt-4 rounded-2xl border border-border bg-surface p-4" aria-label="Analytics" data-testid="exercise-analytics">
      <h2 className="font-semibold">Progress</h2>
      <RangePicker value={range} onChange={setRange} />
      <p className="mt-2 text-sm text-muted">
        All-time best e1RM <span className="font-semibold text-accent">{fmtKg(bests.e1rmKg)}</span>
        {bests.topWeightKg !== null && <> · heaviest {fmtKg(bests.topWeightKg)}</>}
        {" · working sets only"}
      </p>
      {stats.length === 0 ? (
        <p className="mt-3 text-sm text-muted">No sessions in this timeframe.</p>
      ) : (
        <>
          <LineChart title="Estimated 1RM" unit={unit} points={e1} empty="e1RM needs weighted sets of 1–10 reps." />
          <BarChart title="Working volume per session" unit={unit} points={vol} />
          <LineChart title="Best working set (weight)" unit={unit} points={best} empty="No weighted sets." />
          {rir.length > 0 && <LineChart title="Average RIR" unit="RIR" points={rir} />}
        </>
      )}
      <div className="mt-4 rounded-xl border border-border bg-surface-2 p-3" data-testid="warmup-impact">
        <h3 className="text-sm font-semibold">Warm-up impact</h3>
        <p className="mt-1 text-xs text-muted">
          Sessions with warm-up sets: {impact.withWarmup.n} · without: {impact.withoutWarmup.n} (working sets compared)
        </p>
        {impact.sufficient ? (
          <ul className="mt-2 space-y-1 text-sm">
            <li>
              Avg top e1RM: {fmtKg(impact.withWarmup.avgE1rmKg)} vs {fmtKg(impact.withoutWarmup.avgE1rmKg)}
              {impact.e1rmDeltaPct !== null && <b className="ml-1 text-accent">{sign(impact.e1rmDeltaPct)}</b>}
            </li>
            <li>
              Avg volume: {fmtKg(impact.withWarmup.avgVolumeKg)} vs {fmtKg(impact.withoutWarmup.avgVolumeKg)}
              {impact.volumeDeltaPct !== null && <b className="ml-1 text-accent">{sign(impact.volumeDeltaPct)}</b>}
            </li>
            <li className="text-xs text-muted">Small samples; correlation, not proof.</li>
          </ul>
        ) : (
          <p className="mt-2 text-sm text-muted">
            Not enough data yet. Log at least 2 sessions with and 2 without warm-up sets (use the W button on a set) to compare.
          </p>
        )}
      </div>
    </section>
  );
}
