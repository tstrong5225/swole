"use client";

import { useState } from "react";
import { useLiveQuery } from "dexie-react-hooks";
import {
  allTimeBests,
  exerciseStats,
  fromKg,
  isLoaded,
  prSessionIds,
  warmupImpact,
  type ExSession,
} from "@/lib/analytics";
import { bodyweightKgAt, formatRelative, listBodyweight, relativeStrength } from "@/lib/bodyweight";
import { inWindow, resolveWindow, type DataWindow } from "@/lib/dataWindow";
import {
  progressionBadges,
  repRangeCurve,
  windowImprovementPct,
  type ProgressBadge,
  type Verdict,
} from "@/lib/insights";
import { useDataWindow } from "@/lib/useDataWindow";
import { roundTo } from "@/lib/units";
import type { WeightUnit } from "@/lib/types";
import { BarChart, LineChart, type ChartPoint } from "./Charts";
import { DataWindowPicker } from "./DataWindowPicker";

const dayLabel = (t: number) => new Date(t).toLocaleDateString(undefined, { month: "short", day: "numeric" });
const sign = (n: number) => `${n > 0 ? "+" : ""}${n}%`;

const BADGE: Record<Verdict, { glyph: string; text: string; cls: string; color: string }> = {
  first: { glyph: "●", text: "Baseline", cls: "border-border text-muted", color: "#8a8a8a" },
  up: { glyph: "▲", text: "Beat last", cls: "border-green-500/60 text-green-400", color: "#22c55e" },
  same: { glyph: "=", text: "Matched", cls: "border-border text-fg", color: "#8a8a8a" },
  down: { glyph: "▼", text: "Slightly down", cls: "border-amber-500/60 text-amber-300", color: "#f59e0b" },
  bigDown: { glyph: "▼▼", text: "Down", cls: "border-red-500/60 text-red-400", color: "#ef4444" },
};

function ProgressStrip({ badges, improvement }: { badges: ProgressBadge[]; improvement: number | null }) {
  const recent = badges.slice(-12);
  return (
    <div className="mt-4 rounded-xl border border-border bg-surface-2 p-3" data-testid="overload-strip">
      <div className="flex items-baseline justify-between gap-2">
        <h3 className="text-sm font-semibold">Progressive overload</h3>
        <span className="shrink-0 text-sm tabular-nums" data-testid="window-improvement">
          {improvement === null ? <span className="text-muted">needs 2+ sessions</span> : (
            <b className={improvement > 0 ? "text-green-400" : improvement < 0 ? "text-amber-300" : "text-muted"}>{sign(improvement)} in window</b>
          )}
        </span>
      </div>
      {recent.length === 0 ? (
        <p className="mt-1 text-sm text-muted">No sessions with weight or reps in this window.</p>
      ) : (
        <ul className="mt-2 flex flex-wrap gap-1.5" aria-label="Recent sessions vs the session before">
          {recent.map((b) => {
            const s = BADGE[b.verdict];
            return (
              <li
                key={b.workoutId}
                data-verdict={b.verdict}
                data-testid="overload-badge"
                title={`${new Date(b.date).toLocaleDateString()}: ${s.text}${b.metric ? ` (${b.metric}${b.pct !== null ? ` ${sign(b.pct)}` : ""})` : ""}`}
                className={`flex min-h-9 min-w-[3.6rem] flex-col items-center justify-center rounded-lg border px-1.5 py-0.5 text-center ${s.cls}`}
              >
                <span className="text-xs font-bold leading-none" aria-hidden>{s.glyph}</span>
                <span className="text-[11px] leading-tight">{dayLabel(b.date)}</span>
                <span className="text-[11px] leading-tight tabular-nums">{b.pct === null ? s.text : sign(b.pct)}</span>
                <span className="sr-only">{s.text}</span>
              </li>
            );
          })}
        </ul>
      )}
      <p className="mt-2 text-xs text-muted">
        <span className="text-green-400">▲</span> beat previous e1RM (or top weight/reps) · = matched · <span className="text-amber-300">▼</span> slightly down · <span className="text-red-400">▼▼</span> down 5%+
      </p>
    </div>
  );
}

/** Charts, rep-range curve, overload badges, relative strength and warm-up impact for one exercise. */
export function ExerciseAnalytics({
  sessions,
  exerciseId,
  unit,
  now: nowProp,
  window: windowProp,
  initialWindow,
  showPicker = true,
}: {
  sessions: ExSession[];
  exerciseId: string;
  unit: WeightUnit;
  now?: number;
  /** Controlled Data Window (Progress passes its global one and hides the local picker). */
  window?: DataWindow;
  /** Starting window when not controlled (e.g. from URL params); otherwise the shared stored window. */
  initialWindow?: DataWindow | null;
  showPicker?: boolean;
}) {
  const [stored, setStored] = useDataWindow();
  const [local, setLocal] = useState<DataWindow | null>(initialWindow ?? null);
  const [mountedAt] = useState(() => Date.now());
  const bodyweight = useLiveQuery(() => listBodyweight(), []);
  const now = nowProp ?? mountedAt;
  const dw = windowProp ?? local ?? stored;
  const setWindow = (w: DataWindow) => {
    setLocal(w);
    setStored(w);
  };
  const all = exerciseStats(sessions, exerciseId).filter((s) => s.workingSets > 0);
  if (all.length === 0) {
    return (
      <section className="mt-4 rounded-2xl border border-border bg-surface p-4" aria-label="Analytics">
        <h2 className="font-semibold">Progress</h2>
        <p className="mt-1 text-sm text-muted">Finish a workout with this exercise to see charts.</p>
      </section>
    );
  }
  const type = sessions.find((s) => s.exerciseId === exerciseId)!.type;
  const win = resolveWindow(dw, now, all[0].date);
  const prs = prSessionIds(all); // PRs are judged against ALL history, then filtered to the window
  const stats = all.filter((s) => inWindow(s.date, win));
  const bests = allTimeBests(all);
  const r1 = (kg: number) => roundTo(fromKg(kg, unit), 1);
  const e1: ChartPoint[] = stats.filter((s) => s.topE1rmKg !== null).map((s) => ({ x: s.date, y: r1(s.topE1rmKg!), label: dayLabel(s.date), badge: prs.has(s.workoutId) }));
  const vol: ChartPoint[] = stats.filter((s) => s.volumeKg > 0).map((s) => ({ x: s.date, y: Math.round(fromKg(s.volumeKg, unit)), label: dayLabel(s.date) }));
  const best: ChartPoint[] = stats.filter((s) => s.topWeightKg !== null).map((s) => ({ x: s.date, y: r1(s.topWeightKg!), label: dayLabel(s.date), badge: prs.has(s.workoutId) }));
  const rir: ChartPoint[] = stats.filter((s) => s.avgRir !== null).map((s) => ({ x: s.date, y: roundTo(s.avgRir!, 1), label: dayLabel(s.date) }));
  const impact = warmupImpact(stats);
  const fmtKg = (v: number | null) => (v === null ? "—" : `${r1(v)} ${unit}`);

  const badges = progressionBadges(all).filter((b) => inWindow(b.date, win));
  const improvement = windowImprovementPct(all, win);
  const curve = repRangeCurve(sessions, exerciseId, win);
  const maxKg = Math.max(0, ...curve.brackets.map((b) => b.bestKg ?? 0), ...curve.brackets.map((b) => b.priorBestKg ?? 0));

  const bestE1 = stats.filter((s) => s.topE1rmKg !== null).sort((a, b) => b.topE1rmKg! - a.topE1rmKg!)[0];
  const bwEntries = bodyweight ?? [];
  const bestBw = bestE1 ? bodyweightKgAt(bwEntries, bestE1.date) : null;
  const rel = bestE1 ? relativeStrength(bestE1.topE1rmKg, bestBw) : null;
  const latestE1 = stats.filter((s) => s.topE1rmKg !== null).at(-1);
  const latestRel = latestE1 ? relativeStrength(latestE1.topE1rmKg, bodyweightKgAt(bwEntries, latestE1.date)) : null;

  return (
    <section className="mt-4 rounded-2xl border border-border bg-surface p-4" aria-label="Analytics" data-testid="exercise-analytics">
      <h2 className="font-semibold">Progress</h2>
      {showPicker ? <DataWindowPicker value={dw} onChange={setWindow} earliestMs={all[0].date} testId="exercise-window" /> : (
        <p className="mt-1 text-xs text-muted" data-testid="exercise-window-label">{win.label}</p>
      )}
      <p className="mt-2 text-sm text-muted">
        All-time best e1RM <span className="font-semibold text-accent">{fmtKg(bests.e1rmKg)}</span>
        {bests.topWeightKg !== null && <> · heaviest {fmtKg(bests.topWeightKg)}</>}
        {" · working sets only"}
      </p>

      {isLoaded(type) && (
        <div className="mt-3 rounded-xl border border-border bg-surface-2 p-3" data-testid="relative-strength">
          <h3 className="text-sm font-semibold">Relative strength</h3>
          {bwEntries.length === 0 ? (
            <p className="mt-1 text-sm text-muted">Log your bodyweight on the Progress tab to see e1RM ÷ bodyweight.</p>
          ) : bestE1 && bestBw === null ? (
            <p className="mt-1 text-sm text-muted">No bodyweight logged on or before your best set in this window. Log one dated on or before that session.</p>
          ) : rel === null ? (
            <p className="mt-1 text-sm text-muted">Needs a weighted set of 1–10 reps in this window.</p>
          ) : (
            <p className="mt-1 text-sm">
              <b className="text-lg text-accent tabular-nums" data-testid="relative-strength-value">{formatRelative(rel)}</b>
              <span className="text-muted">
                {" "}best in window: e1RM {fmtKg(bestE1!.topE1rmKg)} ÷ BW {fmtKg(bestBw)}
                {latestRel !== null && latestE1 !== bestE1 && <> · latest {formatRelative(latestRel)}</>}
              </span>
            </p>
          )}
        </div>
      )}

      {stats.length === 0 ? (
        <p className="mt-3 text-sm text-muted">No sessions in this window.</p>
      ) : (
        <>
          <LineChart title="Estimated 1RM" unit={unit} points={e1} empty="e1RM needs weighted sets of 1–10 reps." />
          <BarChart title="Working volume per session" unit={unit} points={vol} />
          <LineChart title="Best working set (weight)" unit={unit} points={best} empty="No weighted sets." />
          {rir.length > 0 && <LineChart title="Average RIR" unit="RIR" points={rir} />}
        </>
      )}

      <ProgressStrip badges={badges} improvement={improvement} />

      {isLoaded(type) && (
        <div className="mt-4 rounded-xl border border-border bg-surface-2 p-3" data-testid="rep-range-curve">
          <h3 className="text-sm font-semibold">Rep-range strength curve</h3>
          <p className="text-xs text-muted">Best working-set weight per rep range{curve.hasPrior ? ", vs the prior period" : ""}.</p>
          {!curve.hasData ? (
            <p className="mt-2 text-sm text-muted">No weighted working sets in this window.</p>
          ) : (
            <ul className="mt-2 space-y-2">
              {curve.brackets.map((b) => (
                <li key={b.id} data-testid={`rep-bracket-${b.id}`} className="text-sm">
                  <div className="flex items-baseline gap-2">
                    <span className="w-16 shrink-0 text-xs text-muted">{b.label} reps</span>
                    <span className="h-3 min-w-0 flex-1 rounded-full bg-surface" aria-hidden>
                      {b.bestKg !== null && maxKg > 0 && <span className="block h-3 rounded-full bg-accent" style={{ width: `${Math.max(3, (b.bestKg / maxKg) * 100)}%` }} />}
                    </span>
                    <span className="w-20 shrink-0 text-right font-semibold tabular-nums">{b.bestKg === null ? "—" : `${r1(b.bestKg)} ${unit}`}</span>
                  </div>
                  <div className="ml-[4.5rem] text-xs text-muted">
                    {b.bestKg === null ? "no sets" : `${b.reps} reps · ${b.date !== null ? dayLabel(b.date) : ""}`}
                    {curve.hasPrior && (
                      <>
                        {" · "}
                        {b.priorBestKg === null ? "no prior" : b.deltaKg === null ? `prior ${r1(b.priorBestKg)}` : (
                          <span className={b.deltaKg > 0 ? "text-green-400" : b.deltaKg < 0 ? "text-amber-300" : ""}>
                            {b.deltaKg > 0 ? "+" : ""}{r1(b.deltaKg)} {unit}{b.deltaPct !== null && ` (${sign(b.deltaPct)})`} vs prior
                          </span>
                        )}
                      </>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>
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
