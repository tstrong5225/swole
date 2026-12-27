import { db, LOCAL_USER_ID, type SwoleDB } from "./db";
import { COACH_MAX_CONTEXT_CHARS } from "./coachProtocol";
import { e1rm } from "./e1rm";
import { convertWeight, roundTo } from "./units";
import type { Exercise, WeightUnit, WorkoutSet } from "./types";

/**
 * Builds the compact data summary the AI Coach receives. Everything is reported in the user's
 * settings unit (`unit`); sets logged in the other unit are converted. Soft-deleted rows, the
 * in-progress workout and unfinished/warm-up sets are ignored.
 */

const DAY = 86_400_000;
export const RECENT_WORKOUTS = 25;
export const VOLUME_WEEKS = 8;
export const BALANCE_WEEKS = 4;
const MAX_PRS = 40;
const MAX_TRENDS = 25;
const MAX_NAMES = 450;

export interface CoachCounts {
  workouts: number;
  /** Distinct exercises appearing in finished workouts. */
  exercisesLogged: number;
  /** Exercises available in the library (seeded + custom, not archived). */
  libraryExercises: number;
  templates: number;
}

export type Trend = "progressing" | "plateau" | "regressing" | "steady" | "insufficient";

export interface CoachContext {
  generatedAt: string;
  today: string;
  unit: WeightUnit;
  unitNote: string;
  counts: CoachCounts;
  workoutInProgress: boolean;
  daysSinceLastWorkout: number | null;
  /** Newest first. Set strings are `weight x reps` (+ ` @RIR n`); `W` = warm-ups omitted. */
  recentWorkouts: {
    date: string;
    name: string;
    minutes: number;
    exercises: { name: string; superset: string | null; sets: string[] }[];
  }[];
  personalRecords: {
    exercise: string;
    bestWeight: number | null;
    bestWeightReps: number | null;
    bestE1rm: number | null;
    bestReps: number | null;
    date: string;
  }[];
  weeklyVolume: { weekStart: string; workouts: number; sets: number; volume: number }[];
  muscleBalance: { muscle: string; sets: number; sharePct: number }[];
  trends: { exercise: string; trend: Trend; sessions: number; latest: number; best: number; metric: string; daysSince: number }[];
  templates: { name: string; exercises: string[] }[];
  availableExercises: { names: string[]; total: number; truncated: boolean; note: string };
}

const alive = <T extends { deletedAt: number | null }>(r: T) => r.deletedAt === null;
const ymd = (ms: number) => {
  const d = new Date(ms);
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
};
const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

/** Local-time Monday 00:00 of the week containing `ms`. */
export function weekStart(ms: number): number {
  const d = new Date(ms);
  d.setHours(0, 0, 0, 0);
  const back = (d.getDay() + 6) % 7;
  d.setDate(d.getDate() - back);
  return d.getTime();
}

/**
 * Classify chronological per-session best values (e.g. best e1RM per workout).
 * recent = last min(3, n-1) sessions vs everything before them.
 */
export function classifyTrend(values: number[]): Trend {
  const n = values.length;
  if (n < 3) return "insufficient";
  const recent = values.slice(n - Math.min(3, n - 1));
  const prior = values.slice(0, n - recent.length);
  const priorBest = Math.max(...prior);
  if (!(priorBest > 0)) return "insufficient";
  const ratio = Math.max(...recent) / priorBest;
  if (ratio > 1.01) return "progressing";
  if (ratio < 0.93) return "regressing";
  return n >= 4 ? "plateau" : "steady";
}

interface SetView {
  weight: number | null; // in user unit
  reps: number | null;
  rir: number | null;
  type: Exercise["type"];
}

function fmtSet(s: SetView): string {
  const w = s.weight !== null && s.weight > 0 ? `${roundTo(s.weight, 1)}` : "BW";
  const r = s.reps ?? "?";
  return `${w}x${r}${s.rir !== null ? ` @RIR${s.rir}` : ""}`;
}

export async function buildCoachContext(
  d: SwoleDB = db,
  now: number = Date.now(),
): Promise<CoachContext> {
  const [settings, workouts, wes, sets, exercises, equipment, muscles, routines, res] = await Promise.all([
    d.settings.get(LOCAL_USER_ID),
    d.workout.toArray(),
    d.workoutExercise.toArray(),
    d.workoutSet.toArray(),
    d.exercise.toArray(),
    d.equipment.toArray(),
    d.muscle.toArray(),
    d.routine.toArray(),
    d.routineExercise.toArray(),
  ]);
  const unit: WeightUnit = settings?.weightUnit ?? "lbs";
  const exById = new Map(exercises.map((e) => [e.id, e]));
  const muscleName = new Map(muscles.map((m) => [m.id, m.name]));
  void equipment;

  const liveWorkouts = workouts.filter(alive);
  const finished = liveWorkouts
    .filter((w) => w.endedAt !== null)
    .sort((a, b) => b.startedAt - a.startedAt);
  const finishedIds = new Set(finished.map((w) => w.id));
  const liveWes = wes.filter((x) => alive(x) && finishedIds.has(x.workoutId));
  const weIds = new Set(liveWes.map((x) => x.id));
  const setsByWe = new Map<string, WorkoutSet[]>();
  for (const s of sets) {
    if (!alive(s) || s.completedAt === null || !weIds.has(s.workoutExerciseId)) continue;
    const list = setsByWe.get(s.workoutExerciseId);
    if (list) list.push(s);
    else setsByWe.set(s.workoutExerciseId, [s]);
  }
  const wesByWorkout = new Map<string, typeof liveWes>();
  for (const x of liveWes) {
    const l = wesByWorkout.get(x.workoutId);
    if (l) l.push(x);
    else wesByWorkout.set(x.workoutId, [x]);
  }

  const toView = (s: WorkoutSet, type: Exercise["type"]): SetView => ({
    weight: s.weight === null ? null : convertWeight(s.weight, s.weightUnit, unit),
    reps: s.reps,
    rir: s.rir,
    type,
  });

  // ---- per workout / per exercise aggregation (working sets only; warm-ups excluded) ----
  interface Session {
    at: number;
    best: number; // metric per session
    bestE1rm: number | null;
    bestWeight: number;
    bestWeightReps: number | null;
    bestReps: number;
  }
  const sessions = new Map<string, Session[]>(); // exerciseId -> chronological
  const pr = new Map<string, { w: number; wReps: number | null; e: number | null; reps: number; at: number; last: number }>();
  const recentWorkouts: CoachContext["recentWorkouts"] = [];
  const weekly = new Map<number, { workouts: number; sets: number; volume: number }>();
  const muscleSets = new Map<string, number>();
  const balanceFrom = now - BALANCE_WEEKS * 7 * DAY;
  const volumeFrom = weekStart(now) - (VOLUME_WEEKS - 1) * 7 * DAY;

  // Oldest first so sessions are chronological.
  for (const w of [...finished].reverse()) {
    const wk = weekStart(w.startedAt);
    const inVolume = w.startedAt >= volumeFrom;
    if (inVolume) {
      const cur = weekly.get(wk) ?? { workouts: 0, sets: 0, volume: 0 };
      cur.workouts++;
      weekly.set(wk, cur);
    }
    for (const we of (wesByWorkout.get(w.id) ?? []).sort((a, b) => a.order - b.order)) {
      const ex = exById.get(we.exerciseId);
      if (!ex) continue;
      const working = (setsByWe.get(we.id) ?? []).filter((s) => s.setType !== "warmup");
      if (!working.length) continue;
      let sBest = 0;
      let sE1 = 0;
      let sWeight = 0;
      let sWeightReps: number | null = null;
      let sReps = 0;
      for (const raw of working) {
        const v = toView(raw, ex.type);
        const e = e1rm(v.weight, v.reps);
        if (e !== null && e > sE1) sE1 = e;
        if (v.weight !== null && v.weight > sWeight) {
          sWeight = v.weight;
          sWeightReps = v.reps;
        }
        if (v.reps !== null && v.reps > sReps) sReps = v.reps;
        if (inVolume) {
          const cur = weekly.get(wk)!;
          cur.sets++;
          if (v.weight && v.reps) cur.volume += v.weight * v.reps;
        }
      }
      if (w.startedAt >= balanceFrom) {
        const key = ex.primaryMuscleIds.length
          ? ex.primaryMuscleIds.map((m) => muscleName.get(m) ?? "Other")
          : ["Other"];
        // Spread each set evenly across the listed primary muscles.
        for (const m of key) muscleSets.set(m, (muscleSets.get(m) ?? 0) + working.length / key.length);
      }
      sBest = sE1 > 0 ? sE1 : sWeight > 0 ? sWeight : sReps;
      const list = sessions.get(ex.id) ?? [];
      list.push({ at: w.startedAt, best: sBest, bestE1rm: sE1 > 0 ? sE1 : null, bestWeight: sWeight, bestWeightReps: sWeightReps, bestReps: sReps });
      sessions.set(ex.id, list);
      const p = pr.get(ex.id) ?? { w: 0, wReps: null, e: null, reps: 0, at: w.startedAt, last: w.startedAt };
      if (sWeight > p.w) {
        p.w = sWeight;
        p.wReps = sWeightReps;
        p.at = w.startedAt;
      }
      if (sE1 > 0 && (p.e === null || sE1 > p.e)) p.e = sE1;
      if (sReps > p.reps) p.reps = sReps;
      p.last = w.startedAt;
      pr.set(ex.id, p);
    }
  }

  // recent workouts (newest first)
  for (const w of finished.slice(0, RECENT_WORKOUTS)) {
    const groupLetter = new Map<number, string>();
    const items = (wesByWorkout.get(w.id) ?? []).sort((a, b) => a.order - b.order);
    for (const we of items) {
      if (we.supersetGroup !== null && !groupLetter.has(we.supersetGroup))
        groupLetter.set(we.supersetGroup, String.fromCharCode(65 + groupLetter.size));
    }
    const exOut: CoachContext["recentWorkouts"][number]["exercises"] = [];
    for (const we of items) {
      const ex = exById.get(we.exerciseId);
      const all = (setsByWe.get(we.id) ?? []).sort((a, b) => a.order - b.order);
      const working = all.filter((s) => s.setType !== "warmup");
      if (!ex || !working.length) continue;
      exOut.push({
        name: ex.name,
        superset: we.supersetGroup !== null ? (groupLetter.get(we.supersetGroup) ?? null) : null,
        sets: working.map((s) => fmtSet(toView(s, ex.type))),
      });
    }
    recentWorkouts.push({
      date: ymd(w.startedAt),
      name: w.name,
      minutes: Math.max(0, Math.round(((w.endedAt ?? w.startedAt) - w.startedAt) / 60000)),
      exercises: exOut,
    });
  }

  // PRs: most recently trained first
  const personalRecords = [...pr.entries()]
    .sort((a, b) => b[1].last - a[1].last)
    .slice(0, MAX_PRS)
    .map(([id, p]) => ({
      exercise: exById.get(id)!.name,
      bestWeight: p.w > 0 ? roundTo(p.w, 1) : null,
      bestWeightReps: p.w > 0 ? p.wReps : null,
      bestE1rm: p.e !== null ? roundTo(p.e, 1) : null,
      bestReps: p.reps > 0 ? p.reps : null,
      date: ymd(p.at),
    }));

  const weeklyVolume: CoachContext["weeklyVolume"] = [];
  for (let i = 0; i < VOLUME_WEEKS; i++) {
    const ws = volumeFrom + i * 7 * DAY;
    // DST-safe: re-derive Monday from a noon timestamp inside the week.
    const key = weekStart(ws + 12 * 3600_000);
    const v = weekly.get(key) ?? { workouts: 0, sets: 0, volume: 0 };
    weeklyVolume.push({ weekStart: ymd(key), workouts: v.workouts, sets: v.sets, volume: Math.round(v.volume) });
  }

  const totalMuscleSets = [...muscleSets.values()].reduce((a, b) => a + b, 0);
  const muscleBalance = [...muscleSets.entries()]
    .sort((a, b) => b[1] - a[1])
    .map(([muscle, n]) => ({
      muscle,
      sets: roundTo(n, 1),
      sharePct: totalMuscleSets ? Math.round((n / totalMuscleSets) * 100) : 0,
    }));

  const trends: CoachContext["trends"] = [];
  for (const [id, list] of sessions) {
    const recentEnough = now - list[list.length - 1].at <= 8 * 7 * DAY;
    if (!recentEnough || list.length < 3) continue;
    const ex = exById.get(id)!;
    const values = list.map((x) => x.best);
    const metric = list.some((x) => x.bestE1rm !== null) ? `best e1RM (${unit})` : list.some((x) => x.bestWeight > 0) ? `top weight (${unit})` : "top reps";
    trends.push({
      exercise: ex.name,
      trend: classifyTrend(values),
      sessions: list.length,
      latest: roundTo(values[values.length - 1], 1),
      best: roundTo(Math.max(...values), 1),
      metric,
      daysSince: Math.max(0, Math.floor((now - list[list.length - 1].at) / DAY)),
    });
  }
  const trendRank: Record<Trend, number> = { plateau: 0, regressing: 1, progressing: 2, steady: 3, insufficient: 4 };
  trends.sort((a, b) => trendRank[a.trend] - trendRank[b.trend] || b.sessions - a.sessions);

  // templates
  const liveRoutines = routines.filter(alive).sort((a, b) => b.updatedAt - a.updatedAt);
  const reByRoutine = new Map<string, typeof res>();
  for (const r of res.filter(alive)) {
    const l = reByRoutine.get(r.routineId);
    if (l) l.push(r);
    else reByRoutine.set(r.routineId, [r]);
  }
  const templates = liveRoutines.map((r) => ({
    name: r.name,
    exercises: (reByRoutine.get(r.id) ?? [])
      .sort((a, b) => a.order - b.order)
      .flatMap((x) => {
        const e = exById.get(x.exerciseId);
        if (!e || !alive(e)) return [];
        const target = [x.targetSets ? `${x.targetSets}x${x.targetReps ?? "?"}` : null, x.targetRir !== null && x.targetRir !== undefined ? `RIR${x.targetRir}` : null]
          .filter(Boolean)
          .join(" ");
        return [target ? `${e.name} (${target})` : e.name];
      }),
  }));

  // available exercise names: used (recent first) -> custom -> seeded "common" ones
  const library = exercises.filter((e) => alive(e) && !e.archived);
  const used = [...pr.entries()].sort((a, b) => b[1].last - a[1].last).map(([id]) => exById.get(id)!).filter((e) => e && alive(e) && !e.archived);
  const usedIds = new Set(used.map((e) => e.id));
  const custom = library.filter((e) => e.source === "custom" && !usedIds.has(e.id));
  const customIds = new Set(custom.map((e) => e.id));
  const COMMON_EQ = new Set(["Barbell", "Dumbbell", "Cable", "Machine", "Body Only", "E-Z Curl Bar", "Kettlebell"]);
  const eqName = new Map(equipment.map((e) => [e.id, e.name]));
  const seeded = library
    .filter((e) => !usedIds.has(e.id) && !customIds.has(e.id))
    .sort((a, b) => {
      const sa = (COMMON_EQ.has(eqName.get(a.equipmentId ?? "") ?? "") ? 0 : 1) + (a.category === "strength" ? 0 : 2);
      const sb = (COMMON_EQ.has(eqName.get(b.equipmentId ?? "") ?? "") ? 0 : 1) + (b.category === "strength" ? 0 : 2);
      return sa - sb || a.name.length - b.name.length || a.name.localeCompare(b.name);
    });
  const names = [...used, ...custom, ...seeded].map((e) => e.name);

  const lastAt = finished[0]?.startedAt ?? null;
  const exercisesLogged = sessions.size;
  const ctx: CoachContext = {
    generatedAt: new Date(now).toISOString(),
    today: `${WEEKDAYS[new Date(now).getDay()]} ${ymd(now)}`,
    unit,
    unitNote: `All weights are in ${unit}; sets logged in the other unit were converted. Warm-up sets are excluded. e1RM = Epley estimate (reps 1-10 only). BW = bodyweight set with no added weight.`,
    counts: { workouts: finished.length, exercisesLogged, libraryExercises: library.length, templates: liveRoutines.length },
    workoutInProgress: liveWorkouts.some((w) => w.endedAt === null),
    daysSinceLastWorkout: lastAt === null ? null : Math.max(0, Math.floor((now - lastAt) / DAY)),
    recentWorkouts,
    personalRecords,
    weeklyVolume,
    muscleBalance,
    trends: trends.slice(0, MAX_TRENDS),
    templates,
    availableExercises: {
      names: names.slice(0, MAX_NAMES),
      total: names.length,
      truncated: names.length > MAX_NAMES,
      note: "Ordered: exercises the user has logged (most recent first), their custom exercises, then built-in library. Use these exact names when possible.",
    },
  };
  return fitContext(ctx);
}

/** Shrink (names first, then oldest workouts) until the JSON fits the route's limit. */
export function fitContext(ctx: CoachContext, max: number = COACH_MAX_CONTEXT_CHARS): CoachContext {
  const size = () => JSON.stringify(ctx).length;
  const names = ctx.availableExercises;
  while (size() > max && names.names.length > 60) {
    names.names = names.names.slice(0, Math.floor(names.names.length * 0.8));
    names.truncated = true;
  }
  while (size() > max && ctx.recentWorkouts.length > 5) ctx.recentWorkouts.pop();
  while (size() > max && ctx.personalRecords.length > 10) ctx.personalRecords.pop();
  return ctx;
}
