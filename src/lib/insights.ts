import {
  DAY,
  fromKg,
  isLoaded,
  isWorking,
  pctDelta,
  sessionStats,
  stalledLifts,
  type StalledLift,
  setVolumeKg,
  warmupImpact,
  weekStart,
  type ExSession,
  type SessionStats,
} from "./analytics";
import { filterWindow, inPrior, inWindow, startOfDay, toYmd, type ResolvedWindow } from "./dataWindow";
import { exerciseRegions, type RegionId } from "./muscleMap";
import { convertWeight, roundTo } from "./units";
import type { Exercise, WeightUnit } from "./types";

/** Pure Progress/Coach insights over a Data Window. Working sets only; warm-ups never count. */

/** Stalled lifts judged strictly on sessions inside the Data Window (pre-window history never triggers a stall). */
export function windowStalledLifts(sessions: ExSession[], win: ResolvedWindow): StalledLift[] {
  return stalledLifts(filterWindow(sessions, win), win.effEndMs, Math.max(7, win.spanDays));
}

// ---- balance ratios ----------------------------------------------------------------------------
const PUSH: RegionId[] = ["chest", "shoulders", "triceps"];
const PULL: RegionId[] = ["lats", "traps", "biceps"];
const LOWER: RegionId[] = ["quads", "hamstrings", "glutes", "calves", "hips", "lowerBack"];
const UPPER: RegionId[] = [...PUSH, ...PULL, "forearms"];

export type BalanceStatus = "none" | "balanced" | "a-slight" | "a-heavy" | "b-slight" | "b-heavy" | "only-a" | "only-b";
export interface BalancePair {
  aLabel: string;
  bLabel: string;
  aSets: number;
  bSets: number;
  aVolumeKg: number;
  bVolumeKg: number;
  /** aSets / bSets (null when either side is 0). */
  setRatio: number | null;
  /** aVolume / bVolume (null when either side is 0). */
  volumeRatio: number | null;
  status: BalanceStatus;
  callout: string;
}
export interface Balance {
  pushPull: BalancePair;
  upperLower: BalancePair;
}

const SLIGHT = 1.25;
const HEAVY = 1.5;
const fmtRatio = (r: number) => `${(Math.round(r * 10) / 10).toFixed(1)}:1`;

export function balancePair(
  aLabel: string,
  bLabel: string,
  a: { sets: number; volumeKg: number },
  b: { sets: number; volumeKg: number },
  fix: { a: string; b: string },
): BalancePair {
  const aSets = roundTo(a.sets, 1);
  const bSets = roundTo(b.sets, 1);
  const setRatio = aSets > 0 && bSets > 0 ? aSets / bSets : null;
  const volumeRatio = a.volumeKg > 0 && b.volumeKg > 0 ? a.volumeKg / b.volumeKg : null;
  let status: BalanceStatus;
  let callout: string;
  if (aSets === 0 && bSets === 0) {
    status = "none";
    callout = `No ${aLabel.toLowerCase()} or ${bLabel.toLowerCase()} sets in this window.`;
  } else if (bSets === 0) {
    status = "only-a";
    callout = `All ${aLabel.toLowerCase()}, no ${bLabel.toLowerCase()} sets — ${fix.a}`;
  } else if (aSets === 0) {
    status = "only-b";
    callout = `All ${bLabel.toLowerCase()}, no ${aLabel.toLowerCase()} sets — ${fix.b}`;
  } else {
    const r = setRatio!;
    if (r >= HEAVY) {
      status = "a-heavy";
      callout = `${aLabel}-heavy ${fmtRatio(r)} — ${fix.a}`;
    } else if (r >= SLIGHT) {
      status = "a-slight";
      callout = `Slightly ${aLabel.toLowerCase()}-biased ${fmtRatio(r)} — ${fix.a}`;
    } else if (r <= 1 / HEAVY) {
      status = "b-heavy";
      callout = `${bLabel}-heavy ${fmtRatio(1 / r)} — ${fix.b}`;
    } else if (r <= 1 / SLIGHT) {
      status = "b-slight";
      callout = `Slightly ${bLabel.toLowerCase()}-biased ${fmtRatio(1 / r)} — ${fix.b}`;
    } else {
      status = "balanced";
      callout = `Balanced ${r >= 1 ? fmtRatio(r) : `1:${(Math.round((1 / r) * 10) / 10).toFixed(1)}`} — keep it up.`;
    }
  }
  return { aLabel, bLabel, aSets, bSets, aVolumeKg: a.volumeKg, bVolumeKg: b.volumeKg, setRatio, volumeRatio, status, callout };
}

export function computeBalance(sessions: ExSession[], exercises: Map<string, Exercise>, muscles: Map<string, string>, win: ResolvedWindow): Balance {
  const per = new Map<RegionId, { sets: number; vol: number }>();
  for (const s of sessions) {
    if (!inWindow(s.date, win)) continue;
    const working = s.sets.filter(isWorking);
    if (!working.length) continue;
    const regs = exerciseRegions(exercises.get(s.exerciseId), muscles);
    if (!regs.length) continue;
    const vol = working.reduce((a, w) => a + setVolumeKg(w, s.type), 0);
    // A compound set is shared across the body parts it trains, so ratios don't double count.
    for (const r of regs) {
      const c = per.get(r) ?? { sets: 0, vol: 0 };
      c.sets += working.length / regs.length;
      c.vol += vol / regs.length;
      per.set(r, c);
    }
  }
  const sum = (ids: RegionId[]) => ids.reduce((a, id) => ({ sets: a.sets + (per.get(id)?.sets ?? 0), volumeKg: a.volumeKg + (per.get(id)?.vol ?? 0) }), { sets: 0, volumeKg: 0 });
  return {
    pushPull: balancePair("Push", "Pull", sum(PUSH), sum(PULL), {
      a: "consider adding rows/pull-ups.",
      b: "consider adding presses/dips.",
    }),
    upperLower: balancePair("Upper", "Lower", sum(UPPER), sum(LOWER), {
      a: "add squats, deadlifts or lunges.",
      b: "add some upper-body pressing and pulling.",
    }),
  };
}

// ---- consistency heatmap + weekly streaks -------------------------------------------------------------
export interface ConsistencyCell {
  /** Local YYYY-MM-DD. */
  date: string;
  ms: number;
  workouts: number;
  sets: number;
  volumeKg: number;
  /** 0 = rest, 1-4 = increasing volume. */
  level: 0 | 1 | 2 | 3 | 4;
  /** Outside the Data Window (rendered dimmed, no activity). */
  out: boolean;
}
export interface Consistency {
  /** Columns are weeks (Mon first); rows are Mon..Sun. */
  weeks: ConsistencyCell[][];
  /** Days with at least one working set in the window. */
  trainingDays: number;
  workouts: number;
  avgDaysPerWeek: number;
  currentStreakWeeks: number;
  longestStreakWeeks: number;
  /** The grid shows only the most recent MAX_WEEKS of a longer window. */
  truncated: boolean;
}
export const MAX_GRID_WEEKS = 53;
const MONDAY0 = new Date(2024, 0, 1).getTime(); // a Monday
const weekIndex = (ms: number) => Math.round((weekStart(ms) - MONDAY0) / (7 * DAY));

export function computeConsistency(sessions: ExSession[], win: ResolvedWindow): Consistency {
  const days = new Map<number, { ids: Set<string>; sets: number; vol: number }>();
  for (const s of sessions) {
    if (!inWindow(s.date, win)) continue;
    const working = s.sets.filter(isWorking);
    if (!working.length) continue;
    const k = startOfDay(s.date);
    const c = days.get(k) ?? { ids: new Set<string>(), sets: 0, vol: 0 };
    c.ids.add(s.workoutId);
    c.sets += working.length;
    c.vol += working.reduce((a, w) => a + setVolumeKg(w, s.type), 0);
    days.set(k, c);
  }
  const maxVol = Math.max(0, ...[...days.values()].map((d) => d.vol));
  const levelOf = (d: { vol: number }): 1 | 2 | 3 | 4 => (d.vol > 0 && maxVol > 0 ? (Math.min(4, Math.max(1, Math.ceil((d.vol / maxVol) * 4))) as 1 | 2 | 3 | 4) : 1);

  const lastDay = startOfDay(win.effEndMs);
  const firstWeek = weekIndex(win.effStartMs);
  const lastWeek = weekIndex(lastDay);
  const totalWeeks = lastWeek - firstWeek + 1;
  const shown = Math.min(totalWeeks, MAX_GRID_WEEKS);
  const first = new Date(weekStart(lastDay));
  const grid: ConsistencyCell[][] = [];
  for (let w = 0; w < shown; w++) {
    const col: ConsistencyCell[] = [];
    for (let d = 0; d < 7; d++) {
      // Calendar arithmetic (not +24h) so DST changes never shift a cell onto the wrong day.
      const real = new Date(first.getFullYear(), first.getMonth(), first.getDate() + (w - (shown - 1)) * 7 + d).getTime();
      const a = days.get(real);
      const out = real < startOfDay(win.effStartMs) || real > lastDay;
      col.push({
        date: toYmd(real),
        ms: real,
        workouts: a?.ids.size ?? 0,
        sets: a?.sets ?? 0,
        volumeKg: a?.vol ?? 0,
        level: a && !out ? levelOf(a) : 0,
        out,
      });
    }
    grid.push(col);
  }

  // Weekly streaks inside the window: consecutive Monday-weeks with >= 1 training day.
  const active = new Set([...days.keys()].map((d) => weekIndex(d)));
  let longest = 0;
  let run = 0;
  for (let w = firstWeek; w <= lastWeek; w++) {
    run = active.has(w) ? run + 1 : 0;
    longest = Math.max(longest, run);
  }
  // Current = run ending at the last week of the window; an empty final week doesn't break it yet.
  let cur = 0;
  let w = active.has(lastWeek) ? lastWeek : lastWeek - 1;
  while (w >= firstWeek && active.has(w)) {
    cur++;
    w--;
  }
  const workouts = [...days.values()].reduce((a, d) => a + d.ids.size, 0);
  return {
    weeks: grid,
    trainingDays: days.size,
    workouts,
    avgDaysPerWeek: roundTo(days.size / Math.max(1, win.spanDays / 7), 1),
    currentStreakWeeks: cur,
    longestStreakWeeks: longest,
    truncated: totalWeeks > MAX_GRID_WEEKS,
  };
}

// ---- cumulative tonnage + milestones ------------------------------------------------------------------------
export const MILESTONES = [10_000, 25_000, 50_000, 100_000, 250_000, 500_000, 1_000_000, 2_500_000, 5_000_000, 10_000_000];
export const formatMilestone = (n: number): string => (n >= 1_000_000 ? `${n / 1_000_000}M` : `${n / 1000}K`);

export interface Tonnage {
  unit: WeightUnit;
  /** All in the user's unit. */
  windowVolume: number;
  priorVolume: number | null;
  deltaPct: number | null;
  lifetimeVolume: number;
  reached: number[];
  next: number | null;
  prev: number;
  /** 0..1 progress from the previous milestone to the next (1 when all are cleared). */
  progress: number;
}

export function computeTonnage(sessions: ExSession[], win: ResolvedWindow, unit: WeightUnit, now: number): Tonnage {
  const vol = (s: ExSession) => s.sets.reduce((a, w) => a + (isWorking(w) ? setVolumeKg(w, s.type) : 0), 0);
  let winKg = 0;
  let priorKg = 0;
  let lifeKg = 0;
  for (const s of sessions) {
    if (s.date > now) continue;
    const v = vol(s);
    lifeKg += v;
    if (inWindow(s.date, win)) winKg += v;
    else if (inPrior(s.date, win)) priorKg += v;
  }
  const u = (kg: number) => Math.round(fromKg(kg, unit));
  const lifetime = u(lifeKg);
  const reached = MILESTONES.filter((m) => lifetime >= m);
  const next = MILESTONES.find((m) => lifetime < m) ?? null;
  const prev = reached.at(-1) ?? 0;
  return {
    unit,
    windowVolume: u(winKg),
    priorVolume: win.priorStartMs === null ? null : u(priorKg),
    deltaPct: win.priorStartMs === null ? null : pctDelta(winKg, priorKg),
    lifetimeVolume: lifetime,
    reached,
    next,
    prev,
    progress: next === null ? 1 : Math.max(0, Math.min(1, (lifetime - prev) / (next - prev))),
  };
}

// ---- progressive overload badges --------------------------------------------------------------------------------
export type Verdict = "first" | "up" | "same" | "down" | "bigDown";
export interface ProgressBadge {
  workoutId: string;
  date: number;
  verdict: Verdict;
  /** % change vs the previous session on the compared metric (null for "first"). */
  pct: number | null;
  metric: "e1RM" | "top weight" | "top reps" | null;
}
export const UP_RATIO = 1.005;
export const SAME_RATIO = 0.995;
export const BIG_DOWN_RATIO = 0.95;

/** Compare a session with the one before it: e1RM first, else top weight, else top reps. */
export function compareSessions(prev: SessionStats, cur: SessionStats): { ratio: number; metric: NonNullable<ProgressBadge["metric"]> } | null {
  const pairs: [number | null, number | null, NonNullable<ProgressBadge["metric"]>][] = [
    [prev.topE1rmKg, cur.topE1rmKg, "e1RM"],
    [prev.topWeightKg, cur.topWeightKg, "top weight"],
    [prev.topReps, cur.topReps, "top reps"],
  ];
  for (const [a, b, metric] of pairs) if (a !== null && b !== null && a > 0 && b > 0 && Number.isFinite(a) && Number.isFinite(b)) return { ratio: b / a, metric };
  return null;
}

/** Session-by-session badges (oldest first) over the exercise's FULL history; filter to a window for display. */
export function progressionBadges(stats: SessionStats[]): ProgressBadge[] {
  const usable = stats.filter((s) => s.workingSets > 0).sort((a, b) => a.date - b.date);
  const out: ProgressBadge[] = [];
  let prev: SessionStats | null = null;
  for (const s of usable) {
    const c = prev ? compareSessions(prev, s) : null;
    if (!c) {
      // No comparable metric yet (first session, or the metric just changed): a baseline, not a regression.
      if (s.topE1rmKg !== null || s.topWeightKg !== null || s.topReps !== null) {
        out.push({ workoutId: s.workoutId, date: s.date, verdict: "first", pct: null, metric: null });
        prev = s;
      }
      continue;
    }
    const verdict: Verdict = c.ratio > UP_RATIO ? "up" : c.ratio >= SAME_RATIO ? "same" : c.ratio >= BIG_DOWN_RATIO ? "down" : "bigDown";
    out.push({ workoutId: s.workoutId, date: s.date, verdict, pct: roundTo((c.ratio - 1) * 100, 1), metric: c.metric });
    prev = s;
  }
  return out;
}

/** Trailing sessions (most recent first) that did not beat their predecessor. */
export function sessionsWithoutProgress(badges: ProgressBadge[]): number {
  let n = 0;
  for (let i = badges.length - 1; i >= 0; i--) {
    if (badges[i].verdict === "up" || badges[i].verdict === "first") break;
    n++;
  }
  return n;
}

/** % change from the session before the window (or the first in it) to the last in the window. */
export function windowImprovementPct(stats: SessionStats[], win: ResolvedWindow): number | null {
  const all = stats.filter((s) => s.workingSets > 0).sort((a, b) => a.date - b.date);
  const inside = all.filter((s) => inWindow(s.date, win));
  if (inside.length === 0) return null;
  const before = all.filter((s) => s.date < win.startMs).at(-1);
  const base = before ?? inside[0];
  const last = inside[inside.length - 1];
  if (base === last) return null;
  const c = compareSessions(base, last);
  return c ? roundTo((c.ratio - 1) * 100, 1) : null;
}

// ---- rep-range strength curve -----------------------------------------------------------------------------------
export const REP_BRACKETS = [
  { id: "1-3", label: "1–3", min: 1, max: 3 },
  { id: "4-6", label: "4–6", min: 4, max: 6 },
  { id: "7-10", label: "7–10", min: 7, max: 10 },
  { id: "11+", label: "11–15+", min: 11, max: Infinity },
] as const;
export interface BracketBest {
  id: string;
  label: string;
  /** Best working-set weight (kg) in the window; null = no set in this bracket. */
  bestKg: number | null;
  reps: number | null;
  date: number | null;
  priorBestKg: number | null;
  deltaKg: number | null;
  deltaPct: number | null;
}
export interface RepCurve {
  brackets: BracketBest[];
  hasPrior: boolean;
  /** Any weighted working set in the window. */
  hasData: boolean;
}

function bestByBracket(sessions: ExSession[], inRange: (ms: number) => boolean): ({ kg: number; reps: number; date: number } | null)[] {
  const best: ({ kg: number; reps: number; date: number } | null)[] = REP_BRACKETS.map(() => null);
  for (const s of sessions) {
    if (!isLoaded(s.type) || !inRange(s.date)) continue;
    for (const set of s.sets) {
      if (!isWorking(set) || set.weight === null || set.reps === null) continue;
      const kg = convertWeight(set.weight, set.weightUnit, "kg");
      if (!Number.isFinite(kg) || kg <= 0 || !Number.isInteger(set.reps) || set.reps < 1) continue;
      const i = REP_BRACKETS.findIndex((b) => set.reps! >= b.min && set.reps! <= b.max);
      const cur = best[i];
      if (!cur || kg > cur.kg + 1e-9 || (Math.abs(kg - cur.kg) <= 1e-9 && set.reps > cur.reps)) best[i] = { kg, reps: set.reps, date: s.date };
    }
  }
  return best;
}

/** Best working-set weight per rep bracket in the window, vs the equal-length prior period. */
export function repRangeCurve(sessions: ExSession[], exerciseId: string, win: ResolvedWindow): RepCurve {
  const mine = sessions.filter((s) => s.exerciseId === exerciseId);
  const cur = bestByBracket(mine, (ms) => inWindow(ms, win));
  const hasPrior = win.priorStartMs !== null;
  const prior = hasPrior ? bestByBracket(mine, (ms) => inPrior(ms, win)) : null;
  const brackets = REP_BRACKETS.map((b, i): BracketBest => {
    const c = cur[i];
    const p = prior?.[i] ?? null;
    return {
      id: b.id,
      label: b.label,
      bestKg: c?.kg ?? null,
      reps: c?.reps ?? null,
      date: c?.date ?? null,
      priorBestKg: p?.kg ?? null,
      deltaKg: c && p ? c.kg - p.kg : null,
      deltaPct: c && p ? pctDelta(c.kg, p.kg) : null,
    };
  });
  return { brackets, hasPrior, hasData: cur.some(Boolean) };
}

// ---- warm-up ROI ------------------------------------------------------------------------------------------------------
export type RoiVerdict = "helps" | "neutral" | "hurts";
/** |delta| at or below this (%) counts as "no difference". */
export const ROI_NEUTRAL_PCT = 2;
export interface RoiRow {
  exerciseId: string;
  name: string;
  nWith: number;
  nWithout: number;
  avgE1rmWithKg: number | null;
  avgE1rmWithoutKg: number | null;
  e1rmDeltaPct: number | null;
  volumeDeltaPct: number | null;
  verdict: RoiVerdict;
}
export interface RoiBuilding {
  exerciseId: string;
  name: string;
  nWith: number;
  nWithout: number;
}
export interface WarmupRoi {
  rows: RoiRow[];
  building: RoiBuilding[];
}

/** Rank exercises by how much warm-up sessions out-lifted no-warm-up sessions (>= 2 usable of each). */
export function computeWarmupRoi(sessions: ExSession[], exercises: Map<string, Exercise>, win: ResolvedWindow): WarmupRoi {
  const byEx = new Map<string, SessionStats[]>();
  for (const s of sessions) {
    if (!inWindow(s.date, win)) continue;
    const l = byEx.get(s.exerciseId) ?? [];
    l.push(sessionStats(s));
    byEx.set(s.exerciseId, l);
  }
  const rows: RoiRow[] = [];
  const building: RoiBuilding[] = [];
  for (const [id, stats] of byEx) {
    const imp = warmupImpact(stats);
    const name = exercises.get(id)?.name ?? "Unknown exercise";
    if (imp.sufficient) {
      const d = imp.e1rmDeltaPct ?? imp.volumeDeltaPct;
      rows.push({
        exerciseId: id,
        name,
        nWith: imp.withWarmup.n,
        nWithout: imp.withoutWarmup.n,
        avgE1rmWithKg: imp.withWarmup.avgE1rmKg,
        avgE1rmWithoutKg: imp.withoutWarmup.avgE1rmKg,
        e1rmDeltaPct: imp.e1rmDeltaPct,
        volumeDeltaPct: imp.volumeDeltaPct,
        verdict: d === null || Math.abs(d) <= ROI_NEUTRAL_PCT ? "neutral" : d > 0 ? "helps" : "hurts",
      });
    } else if (imp.withWarmup.n >= 1 && imp.withoutWarmup.n >= 1) {
      building.push({ exerciseId: id, name, nWith: imp.withWarmup.n, nWithout: imp.withoutWarmup.n });
    }
  }
  const key = (r: RoiRow) => r.e1rmDeltaPct ?? r.volumeDeltaPct ?? -Infinity;
  rows.sort((a, b) => key(b) - key(a) || b.nWith + b.nWithout - (a.nWith + a.nWithout) || a.name.localeCompare(b.name));
  building.sort((a, b) => Math.min(b.nWith, b.nWithout) - Math.min(a.nWith, a.nWithout) || a.name.localeCompare(b.name));
  return { rows, building };
}
