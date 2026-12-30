import { db, LOCAL_USER_ID, type SwoleDB } from "./db";
import { e1rm } from "./e1rm";
import { convertWeight, roundTo } from "./units";
import type { Exercise, ExerciseType, Muscle, Workout, WorkoutExercise, WorkoutSet, WeightUnit } from "./types";

/**
 * Pure training analytics shared by the Progress screens and the AI Coach.
 *
 * Rules (the single source of truth):
 * - Only completed sets of finished, non-deleted workouts count.
 * - "Working" sets are every set that is not a warm-up. Warm-ups are STORED and kept in each
 *   session (`hasWarmup`, `warmupSets`) so they can be compared, but they never feed e1RM, PRs,
 *   volume totals or set counts.
 * - Internal math is in kg; use `fromKg` to present in the user's unit.
 */

export const DAY = 86_400_000;
const alive = <T extends { deletedAt: number | null }>(r: T) => r.deletedAt === null;

export const isWarmup = (s: Pick<WorkoutSet, "setType">): boolean => s.setType === "warmup";
export const isWorking = (s: Pick<WorkoutSet, "setType">): boolean => s.setType !== "warmup";

export const fromKg = (kg: number, unit: WeightUnit): number => convertWeight(kg, "kg", unit);
const toKg = (s: WorkoutSet): number | null => (s.weight === null ? null : convertWeight(s.weight, s.weightUnit, "kg"));

const LOADED: ExerciseType[] = ["weight_reps", "bodyweight_reps"];
export const isLoaded = (t: ExerciseType): boolean => LOADED.includes(t);

/** Epley e1RM in kg for one set (loaded exercise types only). */
export function setE1rmKg(s: WorkoutSet, type: ExerciseType): number | null {
  return isLoaded(type) ? e1rm(toKg(s), s.reps) : null;
}
/** weight x reps in kg for one set (loaded exercise types only); 0 when either is missing. */
export function setVolumeKg(s: WorkoutSet, type: ExerciseType): number {
  const w = toKg(s);
  if (!isLoaded(type) || w === null || s.reps === null || !Number.isFinite(w) || !Number.isFinite(s.reps) || w <= 0 || s.reps <= 0) return 0;
  return w * s.reps;
}

// ---- ranges --------------------------------------------------------------------------
export const RANGES = ["30D", "90D", "6M", "All"] as const;
export type RangeKey = (typeof RANGES)[number];
const RANGE_DAYS: Record<Exclude<RangeKey, "All">, number> = { "30D": 30, "90D": 90, "6M": 183 };

/** Epoch ms at which `range` starts (-Infinity for All). */
export function rangeStart(range: RangeKey, now: number): number {
  return range === "All" ? -Infinity : now - RANGE_DAYS[range] * DAY;
}
export const inRange = <T extends { date: number }>(items: T[], range: RangeKey, now: number): T[] => {
  const from = rangeStart(range, now);
  return items.filter((x) => x.date >= from);
};

/** Local-time Monday 00:00 of the week containing `ms`. */
export function weekStart(ms: number): number {
  const d = new Date(ms);
  d.setHours(0, 0, 0, 0);
  d.setDate(d.getDate() - ((d.getDay() + 6) % 7));
  return d.getTime();
}
/** Local-time first day of the month containing `ms`. */
export function monthStart(ms: number): number {
  const d = new Date(ms);
  return new Date(d.getFullYear(), d.getMonth(), 1).getTime();
}

// ---- sessions --------------------------------------------------------------------------
/** One exercise in one finished workout (repeated rows of the same exercise are merged). */
export interface ExSession {
  workoutId: string;
  workoutName: string;
  /** Workout start, epoch ms. */
  date: number;
  exerciseId: string;
  type: ExerciseType;
  /** Completed, non-deleted sets in performed order (warm-ups included). */
  sets: WorkoutSet[];
}

export interface TrainingRows {
  workouts: Workout[];
  workoutExercises: WorkoutExercise[];
  sets: WorkoutSet[];
  exercises: Exercise[];
}

/** Chronological (oldest first) sessions from raw rows. */
export function buildSessions(rows: TrainingRows): ExSession[] {
  const exById = new Map(rows.exercises.map((e) => [e.id, e]));
  const workouts = new Map(rows.workouts.filter((w) => alive(w) && w.endedAt !== null).map((w) => [w.id, w]));
  const wes = rows.workoutExercises
    .filter((x) => alive(x) && workouts.has(x.workoutId))
    .sort((a, b) => a.order - b.order);
  const weById = new Map(wes.map((x) => [x.id, x]));
  const setsByWe = new Map<string, WorkoutSet[]>();
  for (const s of rows.sets) {
    if (!alive(s) || s.completedAt === null || !weById.has(s.workoutExerciseId)) continue;
    const l = setsByWe.get(s.workoutExerciseId);
    if (l) l.push(s);
    else setsByWe.set(s.workoutExerciseId, [s]);
  }
  const merged = new Map<string, ExSession>();
  for (const we of wes) {
    const ex = exById.get(we.exerciseId);
    const sets = (setsByWe.get(we.id) ?? []).sort((a, b) => a.order - b.order);
    if (!ex || !sets.length) continue;
    const key = `${we.workoutId}|${we.exerciseId}`;
    const cur = merged.get(key);
    if (cur) cur.sets.push(...sets);
    else {
      const w = workouts.get(we.workoutId)!;
      merged.set(key, { workoutId: w.id, workoutName: w.name, date: w.startedAt, exerciseId: ex.id, type: ex.type, sets: [...sets] });
    }
  }
  return [...merged.values()].sort((a, b) => a.date - b.date);
}

export interface TrainingData {
  sessions: ExSession[];
  exercises: Map<string, Exercise>;
  muscles: Map<string, string>;
  unit: WeightUnit;
}

export async function loadTrainingData(d: SwoleDB = db): Promise<TrainingData> {
  const [workouts, workoutExercises, sets, exercises, muscles, settings] = await Promise.all([
    d.workout.toArray(),
    d.workoutExercise.toArray(),
    d.workoutSet.toArray(),
    d.exercise.toArray(),
    d.muscle.toArray() as Promise<Muscle[]>,
    d.settings.get(LOCAL_USER_ID),
  ]);
  return {
    sessions: buildSessions({ workouts, workoutExercises, sets, exercises }),
    exercises: new Map(exercises.map((e) => [e.id, e])),
    muscles: new Map(muscles.map((m) => [m.id, m.name])),
    unit: settings?.weightUnit ?? "lbs",
  };
}

// ---- per-session stats ----------------------------------------------------------------------
export interface SessionStats {
  workoutId: string;
  workoutName: string;
  date: number;
  exerciseId: string;
  type: ExerciseType;
  workingSets: number;
  warmupSets: number;
  hasWarmup: boolean;
  /** Best working-set Epley e1RM (kg); null if none computable. Warm-ups never count. */
  topE1rmKg: number | null;
  /** Sum of working-set weight x reps (kg). */
  volumeKg: number;
  /** Heaviest working-set weight (kg). */
  topWeightKg: number | null;
  /** Working set with the best e1RM (else heaviest weight). */
  bestSet: WorkoutSet | null;
  /** Mean RIR across working sets that logged one; null if none. */
  avgRir: number | null;
  rirSets: number;
  /** Most reps in any working set (null if none logged). */
  topReps: number | null;
}

/** True if any session has at least one working (non-warm-up) set. */
export const hasWorkingSets = (sessions: ExSession[]): boolean => sessions.some((s) => s.sets.some(isWorking));

export function sessionStats(s: ExSession): SessionStats {
  const working = s.sets.filter(isWorking);
  const warm = s.sets.filter(isWarmup);
  let topE1rmKg: number | null = null;
  let bestSet: WorkoutSet | null = null;
  let topWeightKg: number | null = null;
  let volumeKg = 0;
  let heaviest: WorkoutSet | null = null;
  for (const w of working) {
    const e = setE1rmKg(w, s.type);
    if (e !== null && (topE1rmKg === null || e > topE1rmKg)) [topE1rmKg, bestSet] = [e, w];
    const kg = toKg(w);
    if (isLoaded(s.type) && kg !== null && kg > 0 && (topWeightKg === null || kg > topWeightKg)) [topWeightKg, heaviest] = [kg, w];
    volumeKg += setVolumeKg(w, s.type);
  }
  const rirs = working.map((w) => w.rir).filter((r): r is number => r !== null);
  return {
    workoutId: s.workoutId,
    workoutName: s.workoutName,
    date: s.date,
    exerciseId: s.exerciseId,
    type: s.type,
    workingSets: working.length,
    warmupSets: warm.length,
    hasWarmup: warm.length > 0,
    topE1rmKg,
    volumeKg,
    topWeightKg,
    bestSet: bestSet ?? heaviest,
    avgRir: rirs.length ? rirs.reduce((a, b) => a + b, 0) / rirs.length : null,
    rirSets: rirs.length,
    topReps: working.reduce<number | null>((m, w) => (w.reps !== null && Number.isFinite(w.reps) && w.reps > 0 && (m === null || w.reps > m) ? w.reps : m), null),
  };
}

/** Stats for one exercise, oldest first. */
export const exerciseStats = (sessions: ExSession[], exerciseId: string): SessionStats[] =>
  sessions.filter((s) => s.exerciseId === exerciseId).map(sessionStats);

/** Workout ids whose top e1RM beat every earlier session (the first session is a baseline, not a PR). */
export function prSessionIds(stats: SessionStats[]): Set<string> {
  const out = new Set<string>();
  let best: number | null = null;
  for (const s of [...stats].sort((a, b) => a.date - b.date)) {
    if (s.topE1rmKg === null) continue;
    if (best !== null && s.topE1rmKg > best + 1e-9) out.add(s.workoutId);
    if (best === null || s.topE1rmKg > best) best = s.topE1rmKg;
  }
  return out;
}

/** All-time working-set bests for an exercise (warm-ups excluded). */
export function allTimeBests(stats: SessionStats[]): { e1rmKg: number | null; e1rmDate: number | null; topWeightKg: number | null; volumeKg: number } {
  let e: SessionStats | null = null;
  let w: number | null = null;
  let v = 0;
  for (const s of stats) {
    if (s.topE1rmKg !== null && (e === null || s.topE1rmKg > e.topE1rmKg!)) e = s;
    if (s.topWeightKg !== null && (w === null || s.topWeightKg > w)) w = s.topWeightKg;
    v = Math.max(v, s.volumeKg);
  }
  return { e1rmKg: e?.topE1rmKg ?? null, e1rmDate: e?.date ?? null, topWeightKg: w, volumeKg: v };
}

// ---- warm-up impact -------------------------------------------------------------------------------
/** Each group needs at least this many sessions before a comparison is shown. */
export const MIN_IMPACT_SAMPLES = 2;

export interface ImpactGroup {
  /** Sessions with at least one working set. */
  n: number;
  avgE1rmKg: number | null;
  avgVolumeKg: number | null;
  avgTopWeightKg: number | null;
}
export interface WarmupImpact {
  withWarmup: ImpactGroup;
  withoutWarmup: ImpactGroup;
  /** True when both groups have >= MIN_IMPACT_SAMPLES sessions. */
  sufficient: boolean;
  /** % difference (with vs without warm-ups), 1 decimal; null when not computable. */
  e1rmDeltaPct: number | null;
  volumeDeltaPct: number | null;
  topWeightDeltaPct: number | null;
}

const mean = (xs: number[]): number | null => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);
const nn = (xs: (number | null)[]): number[] => xs.filter((x): x is number => x !== null);
export function pctDelta(now: number | null, base: number | null): number | null {
  if (now === null || base === null || !(base > 0)) return null;
  return roundTo(((now - base) / base) * 100, 1);
}

function group(stats: SessionStats[]): ImpactGroup {
  return {
    n: stats.length,
    avgE1rmKg: mean(nn(stats.map((s) => s.topE1rmKg))),
    avgVolumeKg: mean(stats.filter((s) => s.volumeKg > 0).map((s) => s.volumeKg)),
    avgTopWeightKg: mean(nn(stats.map((s) => s.topWeightKg))),
  };
}

/**
 * Compare sessions preceded by warm-up sets with sessions without them, using WORKING-set
 * numbers only (top e1RM, volume, top weight). Sessions without working sets, or without a finite
 * working e1RM and positive volume, are ignored.
 */
export function warmupImpact(stats: SessionStats[], minSamples: number = MIN_IMPACT_SAMPLES): WarmupImpact {
  // Only sessions with finite working e1RM and volume are comparable samples
  // (bodyweight / zero-weight sessions would otherwise count with null averages).
  const usable = stats.filter(
    (s) => s.workingSets > 0 && s.topE1rmKg !== null && Number.isFinite(s.topE1rmKg) && s.volumeKg > 0 && Number.isFinite(s.volumeKg),
  );
  const withWarmup = group(usable.filter((s) => s.hasWarmup));
  const withoutWarmup = group(usable.filter((s) => !s.hasWarmup));
  const sufficient = withWarmup.n >= minSamples && withoutWarmup.n >= minSamples;
  return {
    withWarmup,
    withoutWarmup,
    sufficient,
    e1rmDeltaPct: sufficient ? pctDelta(withWarmup.avgE1rmKg, withoutWarmup.avgE1rmKg) : null,
    volumeDeltaPct: sufficient ? pctDelta(withWarmup.avgVolumeKg, withoutWarmup.avgVolumeKg) : null,
    topWeightDeltaPct: sufficient ? pctDelta(withWarmup.avgTopWeightKg, withoutWarmup.avgTopWeightKg) : null,
  };
}

// ---- totals over time -------------------------------------------------------------------------------
export interface Bucket {
  /** Bucket start (Monday / first of month), epoch ms. */
  start: number;
  volumeKg: number;
  workingSets: number;
  workouts: number;
}
export type Granularity = "week" | "month";

/** Working-set volume per week/month for the last `count` buckets (oldest first, zero-filled). */
export function volumeBuckets(sessions: ExSession[], granularity: Granularity, count: number, now: number): Bucket[] {
  const key = granularity === "week" ? weekStart : monthStart;
  const starts: number[] = [];
  let cur = key(now);
  for (let i = 0; i < count; i++) {
    starts.unshift(cur);
    cur = key(cur - 12 * 3600_000); // step back into the previous bucket (DST-safe)
  }
  const map = new Map<number, Bucket & { ids: Set<string> }>(
    starts.map((s) => [s, { start: s, volumeKg: 0, workingSets: 0, workouts: 0, ids: new Set<string>() }]),
  );
  for (const s of sessions) {
    const b = map.get(key(s.date));
    if (!b) continue;
    for (const set of s.sets) {
      if (!isWorking(set)) continue;
      b.workingSets++;
      b.volumeKg += setVolumeKg(set, s.type);
    }
    b.ids.add(s.workoutId);
  }
  return starts.map((st) => {
    const { ids, ...b } = map.get(st)!;
    return { ...b, workouts: ids.size };
  });
}

/** % change of the last `n` buckets' volume vs the `n` before them; null if there is no baseline. */
export function volumeDeltaPct(buckets: Bucket[], n: number): number | null {
  if (buckets.length < n * 2) return null;
  const sum = (b: Bucket[]) => b.reduce((a, x) => a + x.volumeKg, 0);
  return pctDelta(sum(buckets.slice(-n)), sum(buckets.slice(-2 * n, -n)));
}

// ---- muscle groups -----------------------------------------------------------------------------------
const GROUPS: Record<string, string> = {
  chest: "Chest",
  lats: "Back",
  "middle back": "Back",
  "lower back": "Back",
  traps: "Back",
  shoulders: "Shoulders",
  biceps: "Biceps",
  triceps: "Triceps",
  forearms: "Forearms",
  quadriceps: "Quads",
  hamstrings: "Hamstrings",
  glutes: "Glutes",
  calves: "Calves",
  abdominals: "Core",
  abductors: "Hips",
  adductors: "Hips",
  neck: "Neck",
};
/** Body-part label for a muscle name ("Quadriceps" -> "Quads"); unknown/custom muscles keep their name. */
export const muscleGroupOf = (name: string): string => GROUPS[name.trim().toLowerCase()] ?? (name.trim() || "Other");

export interface MuscleWeek {
  /** Week starts, oldest first. */
  weeks: number[];
  rows: { group: string; perWeek: number[]; total: number }[];
}

/**
 * Working sets per body part per week (each set counts once for every distinct body part among
 * the exercise's primary muscles). Sorted by total sets, highest first.
 */
export function muscleSetsByWeek(
  sessions: ExSession[],
  exercises: Map<string, Exercise>,
  muscles: Map<string, string>,
  weeksBack: number,
  now: number,
): MuscleWeek {
  const weeks = volumeBuckets([], "week", weeksBack, now).map((b) => b.start);
  const idx = new Map(weeks.map((w, i) => [w, i]));
  const acc = new Map<string, number[]>();
  for (const s of sessions) {
    const i = idx.get(weekStart(s.date));
    if (i === undefined) continue;
    const working = s.sets.filter(isWorking).length;
    if (!working) continue;
    const ex = exercises.get(s.exerciseId);
    const groups = new Set((ex?.primaryMuscleIds ?? []).map((m) => muscleGroupOf(muscles.get(m) ?? "")));
    if (!groups.size) groups.add("Other");
    for (const g of groups) {
      const row = acc.get(g) ?? new Array<number>(weeks.length).fill(0);
      row[i] += working;
      acc.set(g, row);
    }
  }
  const rows = [...acc.entries()]
    .map(([group, perWeek]) => ({ group, perWeek, total: perWeek.reduce((a, b) => a + b, 0) }))
    .sort((a, b) => b.total - a.total || a.group.localeCompare(b.group));
  return { weeks, rows };
}

// ---- stalls, PRs -----------------------------------------------------------------------------------------
export interface StalledLift {
  exerciseId: string;
  /** Sessions examined (the 3 most recent). */
  sessions: number;
  lastE1rmKg: number | null;
  bestE1rmKg: number | null;
  lastVolumeKg: number;
  daysSince: number;
}

/**
 * A lift is stalled when it has 3+ sessions and none of its 3 most recent sessions beat the best
 * e1RM or the best working volume of everything before it. Needs a session in the last `withinDays`.
 */
export function stalledLifts(sessions: ExSession[], now: number, withinDays = 90): StalledLift[] {
  const ids = [...new Set(sessions.map((s) => s.exerciseId))];
  const out: StalledLift[] = [];
  for (const id of ids) {
    const stats = exerciseStats(sessions, id).filter((s) => s.workingSets > 0 && (s.topE1rmKg !== null || s.volumeKg > 0));
    if (stats.length < 3) continue;
    const last = stats[stats.length - 1];
    if (now - last.date > withinDays * DAY) continue;
    let bestE = -Infinity;
    let bestV = -Infinity;
    let progressed = false;
    stats.forEach((s, i) => {
      if (i > 0 && i >= stats.length - 3 && ((s.topE1rmKg ?? -Infinity) > bestE + 1e-9 || s.volumeKg > bestV + 1e-9)) progressed = true;
      bestE = Math.max(bestE, s.topE1rmKg ?? -Infinity);
      bestV = Math.max(bestV, s.volumeKg);
    });
    if (progressed) continue;
    out.push({
      exerciseId: id,
      sessions: 3,
      lastE1rmKg: last.topE1rmKg,
      bestE1rmKg: bestE === -Infinity ? null : bestE,
      lastVolumeKg: last.volumeKg,
      daysSince: Math.max(0, Math.floor((now - last.date) / DAY)),
    });
  }
  return out.sort((a, b) => a.daysSince - b.daysSince);
}

export interface RecentPr {
  exerciseId: string;
  workoutId: string;
  date: number;
  e1rmKg: number;
  /** Previous best e1RM (kg) this beat. */
  previousKg: number;
}

/** Working-set e1RM PRs set within the last `days`, newest first. */
export function recentPrs(sessions: ExSession[], now: number, days = 90): RecentPr[] {
  const out: RecentPr[] = [];
  for (const id of new Set(sessions.map((s) => s.exerciseId))) {
    const stats = exerciseStats(sessions, id);
    let best: number | null = null;
    for (const s of stats) {
      if (s.topE1rmKg === null) continue;
      if (best !== null && s.topE1rmKg > best + 1e-9 && now - s.date <= days * DAY)
        out.push({ exerciseId: id, workoutId: s.workoutId, date: s.date, e1rmKg: s.topE1rmKg, previousKg: best });
      if (best === null || s.topE1rmKg > best) best = s.topE1rmKg;
    }
  }
  return out.sort((a, b) => b.date - a.date);
}
