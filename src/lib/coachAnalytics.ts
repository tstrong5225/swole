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
  weekStart,
  type ExSession,
  type SessionStats,
} from "./analytics";
import { bodyweightInWindow, bodyweightKgAt, relativeStrength, summarizeBodyweight, type BodyweightEntry } from "./bodyweight";
import { inWindow, toYmd, type ResolvedWindow, resolveWindow } from "./dataWindow";
import { computeBalance, computeWarmupRoi, progressionBadges, repRangeCurve, sessionsWithoutProgress, type BalancePair } from "./insights";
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
const MAX_WEEK_BUCKETS = 26;
const MAX_MONTH_BUCKETS = 12;
const MAX_PLATEAUS = 6;
const MAX_REL_STRENGTH = 8;
const MAX_REP_RANGE_EXERCISES = 6;
const MAX_LAST_SESSIONS = 8;
const MAX_BW_POINTS = 12;
/** A fall of at least this many RIR across recent sessions signals building fatigue. */
const RIR_DROP = 1;

const ymd = toYmd;

export interface CoachAnalytics {
  note: string;
  /** The active Data Window; everything below is computed from sessions inside it. Absent = default last 90 days / 12 weeks. */
  window?: { preset: string; label: string; startDate: string; endDate: string; days: number };
  volume: {
    /** Working-set volume (weight x reps, user unit). Oldest first; the last week is the current (partial) week. */
    weekly: { weekStart: string; volume: number; workingSets: number; workouts: number }[];
    monthly: { month: string; volume: number; workingSets: number }[];
    /** % change of the last 4 weeks vs the 4 before (null = no baseline). */
    last4WeeksVsPrior4Pct: number | null;
  };
  muscleSets: {
    currentWeekStart: string;
    /** Number of week columns in `perWeek`. */
    weeks: number;
    /** Working sets per body part: the latest week, the average per week over the window, and each week (oldest first). */
    groups: { group: string; currentWeek: number; avgPerWeek: number; perWeek: number[] }[];
  };
  exercises: {
    exercise: string;
    sessionsInWindow: number;
    lastTrained: string;
    e1rm: { first: number; latest: number; bestInWindow: number; changePct: number | null } | null;
    volume: { first: number; latest: number; changePct: number | null } | null;
    /** Best e1RM among the sessions in the window (same as e1rm.bestInWindow). */
    bestE1rm: number | null;
    /** Mean RIR over working sets that logged it (in the window); omitted when never logged. */
    rir?: { avgInWindow: number; latest: number; sessionsWithRir: number };
  }[];
  stalledLifts: { exercise: string; daysSince: number; lastE1rm: number | null; bestE1rm: number | null }[];
  warmupComparison: {
    /** Sessions pooled across exercises. */
    overall: ComparisonRow | null;
    /** Ranked by e1RM delta (best first); verdict: helps / neutral (|delta| <= 2%) / hurts. */
    byExercise: ({ exercise: string; verdict: string } & ComparisonRow)[];
    /** Exercises with some, but not yet 2+, sessions on each side (still building data). */
    exercisesBuildingData: number;
    note: string;
  };
  /** Push vs Pull and Upper vs Lower working-set / volume ratios in the window, with plain-English callouts. */
  balance: { pushPull: BalanceOut; upperLower: BalanceOut };
  /** Bodyweight log inside the window; null when there are no entries. */
  bodyweight: { entries: number; latest: number; latestDate: string; changeInWindow: number | null; series: { date: string; value: number }[] } | null;
  /** Best in-window e1RM divided by bodyweight (needs a bodyweight entry). */
  relativeStrength: { exercise: string; e1rm: number; bodyweight: number; ratio: number }[];
  /** Best working-set weight per rep bracket in the window (most-trained exercises). */
  repRangePrs: { exercise: string; brackets: { reps: string; best: number; repsAtBest: number; date: string }[] }[];
  /** Plateau / deload signals from the sessions in the window. */
  signals: {
    plateaus: { exercise: string; sessionsWithoutProgress: number; lastE1rm: number | null; bestE1rm: number | null }[];
    deload: { recommended: boolean; reasons: string[] };
  };
  /** Latest session per recently trained exercise: use for "Today's Targets" (beat these numbers). */
  lastSessions: { exercise: string; date: string; working: string[]; vsPrevious: string; changePct: number | null }[];
  /** Set-by-set detail for exercises the user's latest message mentions. */
  drilldown?: {
    exercise: string;
    sessions: { date: string; warmups: string[]; working: string[]; topE1rm: number | null; volume: number }[];
  }[];
}

export interface BalanceOut {
  pushOrUpperSets: number;
  pullOrLowerSets: number;
  ratio: number | null;
  volumeRatio: number | null;
  callout: string;
}
const balanceOut = (b: BalancePair): BalanceOut => ({
  pushOrUpperSets: b.aSets,
  pullOrLowerSets: b.bSets,
  ratio: b.setRatio === null ? null : roundTo(b.setRatio, 2),
  volumeRatio: b.volumeRatio === null ? null : roundTo(b.volumeRatio, 2),
  callout: b.callout,
});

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
  opts: { window?: ResolvedWindow; bodyweight?: BodyweightEntry[] } = {},
): CoachAnalytics {
  const win = opts.window ?? null;
  // Windowed: ONLY sessions inside the window are used. Default: everything, summarised as 90 days / 12 weeks.
  const all = win ? sessions.filter((s) => inWindow(s.date, win)) : sessions;
  sessions = all;
  const rw = win ?? resolveWindow({ preset: "90d" }, now);
  const end = win ? Math.min(now, win.effEndMs) : now;
  const spanWeeks = (weekStart(end) - weekStart(rw.effStartMs)) / (7 * DAY);
  const weekCount = win ? Math.min(MAX_WEEK_BUCKETS, Math.max(2, Math.round(spanWeeks) + 1)) : ANALYTICS_WEEKS;
  const monthCount = win
    ? Math.min(MAX_MONTH_BUCKETS, Math.max(1, (new Date(end).getFullYear() - new Date(rw.effStartMs).getFullYear()) * 12 + new Date(end).getMonth() - new Date(rw.effStartMs).getMonth() + 1))
    : ANALYTICS_MONTHS;
  const muscleWeeks = win ? Math.min(12, weekCount) : 4;
  const u1 = (kg: number) => roundTo(fromKg(kg, unit), 1);
  const name = (id: string) => exercises.get(id)?.name ?? "Unknown exercise";
  const weekly = volumeBuckets(sessions, "week", weekCount, end);
  const monthly = volumeBuckets(sessions, "month", monthCount, end);
  const mus = muscleSetsByWeek(sessions, exercises, muscles, muscleWeeks, end);

  const ids = [...new Set(sessions.map((s) => s.exerciseId))];
  const statsOf = new Map(ids.map((id) => [id, exerciseStats(sessions, id)]));
  const since = win ? win.startMs : now - 90 * DAY;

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
      sessionsInWindow: recent.length,
      lastTrained: ymd(recent[recent.length - 1].date),
      e1rm: e.length
        ? {
            first: u1(e[0].topE1rmKg!),
            latest: u1(e[e.length - 1].topE1rmKg!),
            bestInWindow: u1(Math.max(...e.map((s) => s.topE1rmKg!))),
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
      bestE1rm: bests.e1rmKg === null ? null : u1(bests.e1rmKg),
      ...(rirs.length
        ? {
            rir: {
              avgInWindow: roundTo(rirs.reduce((a, s) => a + s.avgRir!, 0) / rirs.length, 1),
              latest: roundTo(rirs[rirs.length - 1].avgRir!, 1),
              sessionsWithRir: rirs.length,
            },
          }
        : {}),
    });
  }
  exOut.sort((a, b) => b.sessionsInWindow - a.sessionsInWindow || b.lastTrained.localeCompare(a.lastTrained));

  const pooled = ids.flatMap((id) => statsOf.get(id)!.filter((s) => s.date >= since));
  const roi = computeWarmupRoi(sessions, exercises, rw);
  const perEx = roi.rows
    .map((r) => {
      const row = comparison(statsOf.get(r.exerciseId)!.filter((s) => s.date >= since), unit, 2);
      return row ? { exercise: r.name, verdict: r.verdict, ...row } : null;
    })
    .filter((r): r is NonNullable<typeof r> => r !== null)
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

  // ---- proactive signals ------------------------------------------------------------------------
  const badgesOf = new Map(ids.map((id) => [id, progressionBadges(statsOf.get(id)!)]));
  const plateaus: CoachAnalytics["signals"]["plateaus"] = [];
  const rirReasons: string[] = [];
  for (const id of ids) {
    const st = statsOf.get(id)!.filter((s) => s.workingSets > 0);
    const run = sessionsWithoutProgress(badgesOf.get(id)!);
    if (run >= 3) {
      const e = st.filter((s) => s.topE1rmKg !== null);
      plateaus.push({
        exercise: name(id),
        sessionsWithoutProgress: run,
        lastE1rm: e.length ? u1(e[e.length - 1].topE1rmKg!) : null,
        bestE1rm: e.length ? u1(Math.max(...e.map((s) => s.topE1rmKg!))) : null,
      });
    }
    const rs = st.filter((s) => s.avgRir !== null);
    if (rs.length >= 5) {
      const recent = rs.slice(-3);
      const earlier = rs.slice(0, -3);
      const mean = (xs: SessionStats[]) => xs.reduce((a, x) => a + x.avgRir!, 0) / xs.length;
      const drop = mean(earlier) - mean(recent);
      const lastBadges = badgesOf.get(id)!.slice(-3);
      if (drop >= RIR_DROP && !lastBadges.some((b) => b.verdict === "up"))
        rirReasons.push(`${name(id)}: avg RIR fell ${roundTo(mean(earlier), 1)} -> ${roundTo(mean(recent), 1)} over the last 3 sessions without e1RM progress`);
    }
  }
  plateaus.sort((a, b) => b.sessionsWithoutProgress - a.sessionsWithoutProgress || a.exercise.localeCompare(b.exercise));
  const deloadReasons = [
    ...(plateaus.length >= 3 ? [`${plateaus.length} lifts have gone 3+ sessions without progress`] : []),
    ...rirReasons.slice(0, 4),
  ];

  const balance = computeBalance(sessions, exercises, muscles, rw);
  const bwAll = opts.bodyweight ?? [];
  const bwWin = win ? bodyweightInWindow(bwAll, win) : bodyweightInWindow(bwAll, rw);
  const bwSummary = summarizeBodyweight(bwWin);
  const relStrength: CoachAnalytics["relativeStrength"] = [];
  if (bwWin.length) {
    for (const id of ids) {
      const best = statsOf.get(id)!.filter((s) => s.topE1rmKg !== null && s.date >= since).sort((a, b) => b.topE1rmKg! - a.topE1rmKg!)[0];
      if (!best) continue;
      const bw = bodyweightKgAt(bwWin, best.date);
      const ratio = relativeStrength(best.topE1rmKg, bw);
      if (ratio !== null && bw !== null) relStrength.push({ exercise: name(id), e1rm: u1(best.topE1rmKg!), bodyweight: u1(bw), ratio });
    }
    relStrength.sort((a, b) => b.ratio - a.ratio);
  }

  const repRangePrs: CoachAnalytics["repRangePrs"] = [];
  for (const row of exOut.slice(0, MAX_REP_RANGE_EXERCISES)) {
    const id = ids.find((x) => name(x) === row.exercise);
    if (!id) continue;
    const curve = repRangeCurve(sessions, id, rw);
    const brackets = curve.brackets.filter((b) => b.bestKg !== null).map((b) => ({ reps: b.label, best: u1(b.bestKg!), repsAtBest: b.reps!, date: ymd(b.date!) }));
    if (brackets.length) repRangePrs.push({ exercise: row.exercise, brackets });
  }

  const VERB: Record<string, string> = { first: "baseline", up: "beat previous", same: "matched previous", down: "slightly below previous", bigDown: "well below previous" };
  const lastSessions: CoachAnalytics["lastSessions"] = [];
  for (const row of exOut.slice(0, MAX_LAST_SESSIONS)) {
    const id = ids.find((x) => name(x) === row.exercise);
    const last = id ? sessions.filter((s) => s.exerciseId === id).at(-1) : undefined;
    if (!id || !last) continue;
    const badge = badgesOf.get(id)!.at(-1);
    lastSessions.push({
      exercise: row.exercise,
      date: ymd(last.date),
      working: last.sets.filter(isWorking).slice(0, 6).map((x) => fmtSetText(x, unit)),
      vsPrevious: badge ? VERB[badge.verdict] : "baseline",
      changePct: badge?.pct ?? null,
    });
  }
  return {
    ...(win ? { window: { preset: win.preset, label: win.label, startDate: win.startDate, endDate: win.endDate, days: win.spanDays } } : {}),
    note: `${win ? `ALL numbers below cover only the active Data Window ${win.startDate} to ${win.endDate} (${win.preset}); nothing outside it is included. Keys named ...InWindow refer to it. ` : "No Data Window selected: exercises/warm-ups cover the last 90 days, volume 12 weeks. "}Volume = sum of weight x reps over WORKING sets only, in ${unit}. Warm-up sets are excluded from e1RM, PRs, volume and set counts; they are compared separately in warmupComparison and listed in drilldown. Muscle sets count each working set once per primary body part. stalledLifts = 3+ sessions with no e1RM or volume progress. signals.plateaus = 3+ consecutive sessions that did not beat the previous one; signals.deload.reasons cite plateaus and RIR falling without progress. balance ratios are working sets (callouts are plain-English). relativeStrength = best e1RM / bodyweight. lastSessions = latest working sets to beat for today's targets. avgRir is the mean RIR of sets where it was logged. Null/absent = not enough data.`,
    volume: {
      weekly: weekly.map((b) => ({ weekStart: ymd(b.start), volume: Math.round(fromKg(b.volumeKg, unit)), workingSets: b.workingSets, workouts: b.workouts })),
      monthly: monthly.map((b) => ({ month: ymd(b.start).slice(0, 7), volume: Math.round(fromKg(b.volumeKg, unit)), workingSets: b.workingSets })),
      last4WeeksVsPrior4Pct: volumeDeltaPct(weekly, 4),
    },
    muscleSets: {
      currentWeekStart: ymd(wkStart),
      weeks: muscleWeeks,
      groups: mus.rows.slice(0, MAX_MUSCLE_GROUPS).map((r) => ({
        group: r.group.slice(0, 40),
        currentWeek: r.perWeek[r.perWeek.length - 1],
        avgPerWeek: roundTo(r.total / (win ? Math.max(1, rw.spanDays / 7) : 4), 1),
        perWeek: r.perWeek,
      })),
    },
    exercises: exOut.slice(0, MAX_EXERCISES),
    stalledLifts: stalledLifts(sessions, end, win ? win.spanDays + 1 : 90)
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
      exercisesBuildingData: roi.building.length,
      note: "In the data window (default: last 90 days), working-set numbers only. A row appears only with 2+ sessions with AND without warm-ups per exercise (3+ overall); otherwise there is not enough data to compare. Correlation, not proof.",
    },
    balance: { pushPull: balanceOut(balance.pushPull), upperLower: balanceOut(balance.upperLower) },
    bodyweight: bwSummary.latestKg === null
      ? null
      : {
          entries: bwSummary.count,
          latest: u1(bwSummary.latestKg),
          latestDate: ymd(bwSummary.latestAt!),
          changeInWindow: bwSummary.changeKg === null ? null : roundTo(fromKg(bwSummary.changeKg, unit), 1),
          series: bwWin.slice(-MAX_BW_POINTS).map((e) => ({ date: ymd(e.at), value: u1(e.kg) })),
        },
    relativeStrength: relStrength.slice(0, MAX_REL_STRENGTH),
    repRangePrs,
    signals: { plateaus: plateaus.slice(0, MAX_PLATEAUS), deload: { recommended: deloadReasons.length > 0, reasons: deloadReasons } },
    lastSessions,
    ...(drill.length ? { drilldown: drill } : {}),
  };
}
