"use client";

import { fromKg } from "@/lib/analytics";
import {
  formatMilestone,
  type Balance,
  type BalancePair,
  type Consistency,
  type Tonnage,
  type WarmupRoi,
} from "@/lib/insights";
import type { WeightUnit } from "@/lib/types";
import { roundTo } from "@/lib/units";

const card = "mt-4 rounded-2xl border border-border bg-surface p-4";
const sign = (n: number) => `${n > 0 ? "+" : ""}${n}%`;

// ---- Volume & milestones ------------------------------------------------------------------------------
export function TonnageSummary({ t, windowLabel }: { t: Tonnage; windowLabel: string }) {
  const pct = Math.round(t.progress * 100);
  return (
    <div data-testid="tonnage">
      <dl className="grid grid-cols-2 gap-2">
        <div className="rounded-xl bg-surface-2 p-3">
          <dt className="text-xs text-muted">In window ({t.unit})</dt>
          <dd className="text-xl font-bold tabular-nums" data-testid="window-volume">{t.windowVolume.toLocaleString()}</dd>
          <dd className="text-xs text-muted" data-testid="volume-delta">
            {t.deltaPct === null ? (t.priorVolume === null ? "No prior period for All." : "No volume in the prior period.") : (
              <>
                vs prior period <b className={t.deltaPct >= 0 ? "text-accent" : "text-orange-400"}>{sign(t.deltaPct)}</b>
              </>
            )}
          </dd>
        </div>
        <div className="rounded-xl bg-surface-2 p-3">
          <dt className="text-xs text-muted">Lifetime ({t.unit})</dt>
          <dd className="text-xl font-bold tabular-nums" data-testid="lifetime-volume">{t.lifetimeVolume.toLocaleString()}</dd>
          <dd className="text-xs text-muted">all finished workouts</dd>
        </div>
      </dl>
      <div className="mt-3">
        <div className="flex items-baseline justify-between gap-2 text-sm">
          <span className="font-medium">{t.next === null ? "All milestones cleared" : `Next milestone: ${formatMilestone(t.next)} ${t.unit}`}</span>
          <span className="shrink-0 tabular-nums text-muted">{pct}%</span>
        </div>
        <div
          role="progressbar"
          aria-label="Progress to next lifetime volume milestone"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={pct}
          className="mt-1 h-3 overflow-hidden rounded-full bg-surface-2"
        >
          <div className="h-3 rounded-full bg-accent" style={{ width: `${pct}%` }} />
        </div>
        {t.reached.length > 0 && (
          <p className="mt-1 text-xs text-muted">Cleared: {t.reached.map(formatMilestone).join(" · ")} {t.unit}</p>
        )}
      </div>
      <p className="sr-only">Window: {windowLabel}</p>
    </div>
  );
}

// ---- Balance ratios ------------------------------------------------------------------------------------------
const tone = (s: BalancePair["status"]) =>
  s === "balanced" ? "text-accent" : s === "none" ? "text-muted" : s.endsWith("slight") ? "text-amber-300" : "text-orange-400";

function PairRow({ p, unit, testId }: { p: BalancePair; unit: WeightUnit; testId: string }) {
  const total = p.aSets + p.bSets;
  const aPct = total > 0 ? Math.round((p.aSets / total) * 100) : 50;
  return (
    <div className="mt-3" data-testid={testId}>
      <div className="flex items-baseline justify-between gap-2 text-sm">
        <span className="font-medium">
          {p.aLabel} vs {p.bLabel}
        </span>
        <span className="shrink-0 tabular-nums text-muted">
          {p.aSets} : {p.bSets} sets
        </span>
      </div>
      <div className="mt-1 flex h-3 overflow-hidden rounded-full bg-surface-2" role="img" aria-label={`${p.aLabel} ${aPct}%, ${p.bLabel} ${100 - aPct}% of sets`}>
        {total > 0 && (
          <>
            <span className="h-3 bg-accent" style={{ width: `${aPct}%` }} />
            <span className="h-3 bg-sky-400" style={{ width: `${100 - aPct}%` }} />
          </>
        )}
      </div>
      <div className="mt-0.5 flex justify-between text-xs text-muted">
        <span>{p.aLabel} {Math.round(fromKg(p.aVolumeKg, unit)).toLocaleString()} {unit}</span>
        <span>{p.bLabel} {Math.round(fromKg(p.bVolumeKg, unit)).toLocaleString()} {unit}</span>
      </div>
      <p className={`mt-1 text-sm font-medium ${tone(p.status)}`} data-testid={`${testId}-callout`}>{p.callout}</p>
    </div>
  );
}

export function BalanceCard({ balance, unit }: { balance: Balance; unit: WeightUnit }) {
  return (
    <section className={card} aria-label="Balance ratios" data-testid="balance-card">
      <h2 className="font-semibold">Balance ratios</h2>
      <p className="text-sm text-muted">Working sets and volume in the selected window.</p>
      <PairRow p={balance.pushPull} unit={unit} testId="balance-pushpull" />
      <PairRow p={balance.upperLower} unit={unit} testId="balance-upperlower" />
    </section>
  );
}

// ---- Consistency heatmap -------------------------------------------------------------------------------------------
const LEVEL_FILL = ["#1d1d1d", "rgba(198,255,61,0.28)", "rgba(198,255,61,0.5)", "rgba(198,255,61,0.75)", "rgba(198,255,61,1)"];
const STEP = 11;
const LABEL_W = 14;
const TOP = 12;
const DAY_LABELS = ["M", "", "W", "", "F", "", ""];

export function ConsistencyCard({ c, unit }: { c: Consistency; unit: WeightUnit }) {
  const n = c.weeks.length;
  const w = LABEL_W + n * STEP;
  const h = TOP + 7 * STEP;
  return (
    <section className={card} aria-label="Consistency" data-testid="consistency-card">
      <h2 className="font-semibold">Consistency</h2>
      <dl className="mt-2 grid grid-cols-3 gap-2 text-center">
        <div className="rounded-xl bg-surface-2 p-2">
          <dt className="text-xs text-muted">Training days</dt>
          <dd className="text-lg font-bold tabular-nums" data-testid="training-days">{c.trainingDays}</dd>
        </div>
        <div className="rounded-xl bg-surface-2 p-2">
          <dt className="text-xs text-muted">Current streak</dt>
          <dd className="text-lg font-bold tabular-nums" data-testid="current-streak">{c.currentStreakWeeks} wk</dd>
        </div>
        <div className="rounded-xl bg-surface-2 p-2">
          <dt className="text-xs text-muted">Longest streak</dt>
          <dd className="text-lg font-bold tabular-nums" data-testid="longest-streak">{c.longestStreakWeeks} wk</dd>
        </div>
      </dl>
      <p className="mt-1 text-xs text-muted">
        {c.workouts} {c.workouts === 1 ? "workout" : "workouts"} · {c.avgDaysPerWeek} days/week · weekly streak = consecutive weeks with a workout (in window)
      </p>
      {c.trainingDays === 0 ? (
        <p className="mt-2 text-sm text-muted">No workouts in this window.</p>
      ) : (
        <div className="mt-2" style={{ maxWidth: `${Math.max(w * 3, 120)}px` }}>
          <svg viewBox={`0 0 ${w} ${h}`} role="img" aria-label={`Workout calendar: ${c.trainingDays} training days over ${n} weeks`} className="block h-auto w-full" data-testid="consistency-grid">
            {DAY_LABELS.map((l, i) => (
              <text key={i} x={0} y={TOP + i * STEP + 8} fontSize="7" fill="var(--muted)">{l}</text>
            ))}
            {c.weeks.map((col, wi) => {
              const first = col[0];
              const changed = wi === 0 || new Date(first.ms).getMonth() !== new Date(c.weeks[wi - 1][0].ms).getMonth();
              // Skip a label that would collide with the previous one (needs ~3 columns of room).
              const showMonth = changed && (wi === 0 ? c.weeks.length < 2 || new Date(c.weeks[2 < c.weeks.length ? 2 : 1][0].ms).getMonth() === new Date(first.ms).getMonth() : true);
              return (
                <g key={wi}>
                  {showMonth && (
                    <text x={LABEL_W + wi * STEP} y={8} fontSize="7" fill="var(--muted)">
                      {new Date(first.ms).toLocaleDateString(undefined, { month: "short" })}
                    </text>
                  )}
                  {col.map((cell, di) => (
                    <rect
                      key={di}
                      x={LABEL_W + wi * STEP}
                      y={TOP + di * STEP}
                      width={STEP - 2}
                      height={STEP - 2}
                      rx={2}
                      fill={LEVEL_FILL[cell.level]}
                      opacity={cell.out ? 0.3 : 1}
                      data-level={cell.level}
                    >
                      <title>
                        {cell.date}: {cell.sets > 0 ? `${cell.sets} sets, ${Math.round(fromKg(cell.volumeKg, unit)).toLocaleString()} ${unit}` : "rest"}
                      </title>
                    </rect>
                  ))}
                </g>
              );
            })}
          </svg>
        </div>
      )}
      <div className="mt-1 flex items-center gap-1 text-xs text-muted" aria-hidden>
        Less
        {LEVEL_FILL.map((f, i) => (
          <span key={i} className="inline-block h-3 w-3 rounded-sm" style={{ background: f }} />
        ))}
        More{c.truncated && " · showing the latest 53 weeks"}
      </div>
    </section>
  );
}

// ---- Warm-up ROI ---------------------------------------------------------------------------------------------------------
const VERDICT_TEXT = { helps: "Warm-ups help", neutral: "No difference", hurts: "Better without" } as const;
const VERDICT_CLASS = { helps: "text-accent", neutral: "text-muted", hurts: "text-orange-400" } as const;

export function WarmupRoiCard({ roi, unit, onPick }: { roi: WarmupRoi; unit: WeightUnit; onPick: (id: string) => void }) {
  return (
    <section className={card} aria-label="Warm-up ROI" data-testid="warmup-roi">
      <h2 className="font-semibold">Warm-up ROI</h2>
      <p className="text-sm text-muted">Working-set e1RM with vs without warm-up sets (needs 2+ sessions of each). Correlation, not proof.</p>
      {roi.rows.length === 0 ? (
        <p className="mt-2 text-sm text-muted" data-testid="warmup-roi-empty">
          Still building data. Log at least 2 sessions with and 2 without warm-up sets (tap W on a set) for the same exercise to compare.
          {roi.building.length > 0 && " Closest so far:"}
        </p>
      ) : (
        <ol className="mt-2 space-y-1" aria-label="Exercises ranked by warm-up effect">
          {roi.rows.slice(0, 10).map((r, i) => (
            <li key={r.exerciseId}>
              <button type="button" onClick={() => onPick(r.exerciseId)} className="flex min-h-11 w-full items-center gap-2 rounded-lg px-2 text-left active:bg-surface-2" data-testid="warmup-roi-row">
                <span className="w-5 shrink-0 text-xs tabular-nums text-muted">{i + 1}</span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate">{r.name}</span>
                  <span className="block text-xs text-muted">
                    {r.nWith} with · {r.nWithout} without
                    {r.avgE1rmWithKg !== null && r.avgE1rmWithoutKg !== null && ` · e1RM ${roundTo(fromKg(r.avgE1rmWithKg, unit), 1)} vs ${roundTo(fromKg(r.avgE1rmWithoutKg, unit), 1)} ${unit}`}
                  </span>
                </span>
                <span className={`shrink-0 text-right text-sm font-semibold tabular-nums ${VERDICT_CLASS[r.verdict]}`}>
                  {r.e1rmDeltaPct !== null ? sign(r.e1rmDeltaPct) : r.volumeDeltaPct !== null ? sign(r.volumeDeltaPct) : "—"}
                  <span className="block text-xs font-normal">{VERDICT_TEXT[r.verdict]}</span>
                </span>
              </button>
            </li>
          ))}
        </ol>
      )}
      {roi.building.length > 0 && (
        <ul className="mt-2 space-y-0.5 text-xs text-muted" aria-label="Building data">
          {roi.building.slice(0, 4).map((b) => (
            <li key={b.exerciseId} className="truncate">
              {b.name}: {b.nWith} with / {b.nWithout} without — needs 2 of each
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
