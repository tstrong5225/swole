import {
  DAY,
  exerciseStats,
  allTimeBests,
  fromKg,
  isWarmup,
  isWorking,
  muscleSetsByWeek,
  pctDelta,
  sessionStats,
  stalledLifts,
  volumeBuckets,
  volumeDeltaPct,
  warmupImpact,
  type ExSession,
  type SessionStats,
} from "./analytics";
import { convertWeight, roundTo } from "./units";
import type { Exercise, WeightUnit, WorkoutSet } from "./types";

/**
 * Bounded, structured training analytics for the AI Coach, computed from real history.
 * Working-set numbers (e1RM, volume, PRs, set counts) never include warm-ups; warm-ups are
 * reported separately (warmupComparison + drilldown) so the coach can compare them.
 */

export const ANALYTICS_WEEKS = 12;
export const ANALYTICS_MONTHS = 6;
const MAX_EXERCISES = 15;
const MAX_STALLED = 8;
const MAX_WARMUP_EXERCISES = 8;
export const MAX_DRILLDOWN_EXERCISES = 2;
export const MAX_DRILLDOWN_SESSIONS = 6;
const MAX_SETS_SHOWN = 10;
const MAX_MUSCLE_GROUPS = 14;

const ymd = (ms: number) => {
  const d = new Date(ms);
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
};

export interface CoachAnalytics {
  note: string;
  volume: {
    /** Working-set volume (weight x reps, user unit). Oldest first; the last week is the current (partial) week. */
    weekly: { weekStart: string; volume: number; workingSets: number; workouts: number }[];
    monthly: { month: string; volume: number; workingSets: number }[];
    /** % change of the last 4 weeks vs the 4 before (null = no baseline). */
    last4WeeksVsPrior4Pct: number | null;
  };
  muscleSets: {
    currentWeekStart: string;
    /** Working sets per body part: this week and the average of the last 4 weeks (incl. this one). */
    groups: { group: string; currentWeek: number; avgPerWeekLast4: number; last4Weeks: number[] }[];
  };
  exercises: {
    exercise: string;
    sessionsLast90d: number;
    lastTrained: string;
    e1rm: { first: number; latest: number; best90d: number; changePct: number | null } | null;
    volume: { first: number; latest: number; changePct: number | null } | null;
    allTimeBestE1rm: number | null;
    /** Mean RIR over working sets that logged it (last 90d); omitted when never logged. */
    rir?: { avg90d: number; latest: number; sessionsWithRir: number };
  }[];
  stalledLifts: { exercise: string; daysSince: number; lastE1rm: number | null; bestE1rm: number | null }[];
  warmupComparison: {
    /** Sessions pooled across exercises. */
    overall: ComparisonRow | null;
    byExercise: ({ exercise: string } & ComparisonRow)[];
    note: string;
  };
  /** Set-by-set detail for exercises the user's latest message mentions. */
  drilldown?: {
    exercise: string;
    sessions: { date: string; warmups: string[]; working: string[]; topE1rm: number | null; volume: number }[];
  }[];
}

interface ComparisonRow {
  sessionsWithWarmup: number;
  sessionsWithoutWarmup: number;
  avgTopE1rmWith: number | null;
  avgTopE1rmWithout: number | null;
  e1rmDeltaPct: number | null;
  avgVolumeWith: number | null;
  avgVolumeWithout: number | null;
  volumeDeltaPct: number | null;
}

const STOP = new Set(["barbell", "dumbbell", "cable", "machine", "medium", "grip", "the", "with", "and", "of", "on", "to", "a"]);
const stem = (w: string) => (w.length > 3 && w.endsWith("s") ? w.slice(0, -1) : w);
const tokens = (t: string) => t.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean).map(stem);

/** Exercise ids (most specific first, max `limit`) whose distinctive name words all appear in `message`. */
export function mentionedExercises(
  message: string | undefined,
  candidates: { id: string; name: string; lastAt: number }[],
  limit = MAX_DRILLDOWN_EXERCISES,
): string[] {
  if (!message) return [];
  const words = new Set(tokens(message));
  const hits = candidates
    .map((c) => {
      const all = tokens(c.name);
      const core = all.filter((w) => !STOP.has(w) && w.length > 1);
      const use = core.length ? core : all;
      return { c, n: use.length, ok: use.length > 0 && use.every((w) => words.has(w)) };
    })
    .filter((x) => x.ok)
    .sort((a, b) => b.n - a.n || b.c.lastAt - a.c.lastAt);
  return hits.slice(0, limit).map((h) => h.c.id);
}

function fmtSetText(s: WorkoutSet, unit: WeightUnit): string {
  const kg = s.weight === null ? null : convertWeight(s.weight, s.weightUnit, unit);
  const w = kg !== null && kg > 0 ? `${roundTo(kg, 1)}` : "BW";
  const core = s.reps !== null ? `${w}x${s.reps}` : s.seconds !== null ? `${s.seconds}s` : s.distance !== null ? `${roundTo(s.distance, 2)}${s.distanceUnit ?? ""}` : w;
  return `${core}${s.rir !== null ? ` @RIR${s.rir}` : ""}`;
}

function comparison(stats: SessionStats[], unit: WeightUnit, min: number): ComparisonRow | null {
  const imp = warmupImpact(stats, min);
  if (!imp.sufficient) return null;
  const u = (v: number | null) => (v === null ? null : roundTo(fromKg(v, unit), 1));
  return {
    sessionsWithWarmup: imp.withWarmup.n,
    sessionsWithoutWarmup: imp.withoutWarmup.n,
    avgTopE1rmWith: u(imp.withWarmup.avgE1rmKg),
    avgTopE1rmWithout: u(imp.withoutWarmup.avgE1rmKg),
    e1rmDeltaPct: imp.e1rmDeltaPct,
    avgVolumeWith: u(imp.withWarmup.avgVolumeKg),
    avgVolumeWithout: u(imp.withoutWarmup.avgVolumeKg),
    volumeDeltaPct: imp.volumeDeltaPct,
  };
}

export function buildCoachAnalytics(
  sessions: ExSession[],
  exercises: Map<string, Exercise>,
  muscles: Map<string, string>,
  unit: WeightUnit,
  now: number,
  message?: string,
): CoachAnalytics {
  const u1 = (kg: number) => roundTo(fromKg(kg, unit), 1);
  const name = (id: string) => exercises.get(id)?.name ?? "Unknown exercise";
  const weekly = volumeBuckets(sessions, "week", ANALYTICS_WEEKS, now);
  const monthly = volumeBuckets(sessions, "month", ANALYTICS_MONTHS, now);
  const mus = muscleSetsByWeek(sessions, exercises, muscles, 4, now);

  const ids = [...new Set(sessions.map((s) => s.exerciseId))];
  const statsOf = new Map(ids.map((id) => [id, exerciseStats(sessions, id)]));
  const since = now - 90 * DAY;

  const exOut: CoachAnalytics["exercises"] = [];
  for (const id of ids) {
    const all = statsOf.get(id)!.filter((s) => s.workingSets > 0);
    const recent = all.filter((s) => s.date >= since);
    if (!recent.length) continue;
    const e = recent.filter((s) => s.topE1rmKg !== null);
    const v = recent.filter((s) => s.volumeKg > 0);
    const rirs = recent.filter((s) => s.avgRir !== null);
    const bests = allTimeBests(all);
    exOut.push({
      exercise: name(id),
      sessionsLast90d: recent.length,
      lastTrained: ymd(recent[recent.length - 1].date),
      e1rm: e.length
        ? {
            first: u1(e[0].topE1rmKg!),
            latest: u1(e[e.length - 1].topE1rmKg!),
            best90d: u1(Math.max(...e.map((s) => s.topE1rmKg!))),
            changePct: e.length > 1 ? pctDelta(e[e.length - 1].topE1rmKg, e[0].topE1rmKg) : null,
          }
        : null,
      volume: v.length
        ? {
            first: Math.round(fromKg(v[0].volumeKg, unit)),
            latest: Math.round(fromKg(v[v.length - 1].volumeKg, unit)),
            changePct: v.length > 1 ? pctDelta(v[v.length - 1].volumeKg, v[0].volumeKg) : null,
          }
        : null,
      allTimeBestE1rm: bests.e1rmKg === null ? null : u1(bests.e1rmKg),
      ...(rirs.length
        ? {
            rir: {
              avg90d: roundTo(rirs.reduce((a, s) => a + s.avgRir!, 0) / rirs.length, 1),
              latest: roundTo(rirs[rirs.length - 1].avgRir!, 1),
              sessionsWithRir: rirs.length,
            },
          }
        : {}),
    });
  }
  exOut.sort((a, b) => b.sessionsLast90d - a.sessionsLast90d || b.lastTrained.localeCompare(a.lastTrained));

  const pooled = ids.flatMap((id) => statsOf.get(id)!.filter((s) => s.date >= since));
  const perEx = ids
    .map((id) => {
      const row = comparison(statsOf.get(id)!.filter((s) => s.date >= since), unit, 2);
      return row ? { exercise: name(id), ...row } : null;
    })
    .filter((r): r is NonNullable<typeof r> => r !== null)
    .sort((a, b) => b.sessionsWithWarmup + b.sessionsWithoutWarmup - (a.sessionsWithWarmup + a.sessionsWithoutWarmup))
    .slice(0, MAX_WARMUP_EXERCISES);

  const candidates = ids.map((id) => ({ id, name: name(id), lastAt: statsOf.get(id)!.at(-1)?.date ?? 0 }));
  const drill = mentionedExercises(message, candidates).map((id) => ({
    exercise: name(id),
    sessions: sessions
      .filter((s) => s.exerciseId === id)
      .slice(-MAX_DRILLDOWN_SESSIONS)
      .reverse()
      .map((s) => {
        const st = sessionStats(s);
        return {
          date: ymd(s.date),
          warmups: s.sets.filter(isWarmup).slice(0, MAX_SETS_SHOWN).map((x) => fmtSetText(x, unit)),
          working: s.sets.filter(isWorking).slice(0, MAX_SETS_SHOWN).map((x) => fmtSetText(x, unit)),
          topE1rm: st.topE1rmKg === null ? null : u1(st.topE1rmKg),
          volume: Math.round(fromKg(st.volumeKg, unit)),
        };
      }),
  }));

  const wkStart = weekly[weekly.length - 1]?.start ?? now;
  return {
    note: `Volume = sum of weight x reps over WORKING sets only, in ${unit}. Warm-up sets are excluded from e1RM, PRs, volume and set counts; they are compared separately in warmupComparison and listed in drilldown. Muscle sets count each working set once per primary body part. stalledLifts = 3+ sessions with no e1RM or volume progress. avgRir is the mean RIR of sets where it was logged. Null/absent = not enough data.`,
    volume: {
      weekly: weekly.map((b) => ({ weekStart: ymd(b.start), volume: Math.round(fromKg(b.volumeKg, unit)), workingSets: b.workingSets, workouts: b.workouts })),
      monthly: monthly.map((b) => ({ month: ymd(b.start).slice(0, 7), volume: Math.round(fromKg(b.volumeKg, unit)), workingSets: b.workingSets })),
      last4WeeksVsPrior4Pct: volumeDeltaPct(weekly, 4),
    },
    muscleSets: {
      currentWeekStart: ymd(wkStart),
      groups: mus.rows.slice(0, MAX_MUSCLE_GROUPS).map((r) => ({
        group: r.group.slice(0, 40),
        currentWeek: r.perWeek[r.perWeek.length - 1],
        avgPerWeekLast4: roundTo(r.total / 4, 1),
        last4Weeks: r.perWeek,
      })),
    },
    exercises: exOut.slice(0, MAX_EXERCISES),
    stalledLifts: stalledLifts(sessions, now)
      .slice(0, MAX_STALLED)
      .map((s) => ({
        exercise: name(s.exerciseId),
        daysSince: s.daysSince,
        lastE1rm: s.lastE1rmKg === null ? null : u1(s.lastE1rmKg),
        bestE1rm: s.bestE1rmKg === null ? null : u1(s.bestE1rmKg),
      })),
    warmupComparison: {
      overall: comparison(pooled, unit, 3),
      byExercise: perEx,
      note: "Last 90 days, working-set numbers only. A row appears only with 2+ sessions with AND without warm-ups per exercise (3+ overall); otherwise there is not enough data to compare. Correlation, not proof.",
    },
    ...(drill.length ? { drilldown: drill } : {}),
  };
}
