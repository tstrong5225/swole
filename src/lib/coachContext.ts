import { db, LOCAL_USER_ID, type SwoleDB } from "./db";
import { COACH_MAX_CONTEXT_CHARS } from "./coachProtocol";
import { buildSessions, weekStart } from "./analytics";
import { buildCoachAnalytics, type CoachAnalytics } from "./coachAnalytics";
import { e1rm } from "./e1rm";
import { toEntries } from "./bodyweight";
import { inWindow, resolveWindow, type DataWindow } from "./dataWindow";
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
const MAX_TEMPLATES = 30;
const MAX_TEMPLATE_EXERCISES = 15;
const MIN_TREND_SESSIONS = 3;
const MAX_MUSCLE_ROWS = 40;
const MAX_MUSCLE_LABEL = 60;
const trunc = (t: string, n: number) => (t.length > n ? `${t.slice(0, n - 1)}…` : t);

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
  /**
   * Records per exercise, each with its OWN date (a rep PR and a weight PR can happen in different
   * workouts). Fields that don't apply to the exercise type are omitted. `lastTrained` is the date of
   * the most recent session.
   */
  personalRecords: {
    exercise: string;
    type: Exercise["type"];
    lastTrained: string;
    bestWeight?: { value: number; reps: number | null; date: string };
    bestE1rm?: { value: number; date: string };
    bestReps?: { value: number; date: string };
    bestSeconds?: { value: number; date: string };
    bestDistance?: { value: number; unit: string; date: string };
    /** Assisted exercises: LESS assistance is better. */
    lowestAssistance?: { value: number; reps: number | null; date: string };
  }[];
  weeklyVolume: { weekStart: string; workouts: number; sets: number; volume: number }[];
  muscleBalance: { muscle: string; sets: number; sharePct: number }[];
  trends: { exercise: string; trend: Trend; sessions: number; latest: number; best: number; metric: string; daysSince: number }[];
  templates: { name: string; exercises: string[] }[];
  /** Present only when older/longer templates were left out to keep the request small. */
  templatesNote?: string;
  /** Present only when whole sections were dropped to fit the request limit. */
  truncationNote?: string;
  availableExercises: { names: string[]; total: number; truncated: boolean; note: string };
  /** The active Data Window (present when the user picked one): everything below is limited to this range. */
  dataWindow?: { preset: string; label: string; startDate: string; endDate: string; days: number; priorStart: string | null };
  /** Structured working-set analytics (volume, muscle sets, trends, stalls, warm-up comparison, drilldown). */
  analytics: CoachAnalytics;
}

const alive = <T extends { deletedAt: number | null }>(r: T) => r.deletedAt === null;
const ymd = (ms: number) => {
  const d = new Date(ms);
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
};
const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

export { weekStart };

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
  seconds: number | null;
  distance: number | null;
  distanceUnit: string | null;
  rir: number | null;
  type: Exercise["type"];
}

/** One set as text, by exercise type. `?` marks a value that wasn't logged. */
export function fmtSet(s: SetView): string {
  const wt = s.weight !== null && s.weight > 0 ? `${roundTo(s.weight, 1)}` : null;
  const rir = s.rir !== null ? ` @RIR${s.rir}` : "";
  switch (s.type) {
    case "duration":
      return `${s.seconds ?? "?"}s${wt ? ` +${wt}` : ""}${rir}`;
    case "distance":
      return `${s.distance !== null ? `${roundTo(s.distance, 2)}${s.distanceUnit ?? ""}` : "?"}${s.seconds !== null ? ` in ${s.seconds}s` : ""}${rir}`;
    case "assisted_bodyweight":
      return `assist ${wt ?? 0}x${s.reps ?? "?"}${rir}`;
    case "bodyweight_reps":
      return `${wt ? `BW+${wt}` : "BW"}x${s.reps ?? "?"}${rir}`;
    default:
      return `${wt ?? "BW"}x${s.reps ?? "?"}${rir}`;
  }
}

export async function buildCoachContext(
  d: SwoleDB = db,
  now: number = Date.now(),
  opts: { message?: string; window?: DataWindow } = {},
): Promise<CoachContext> {
  const [settings, workouts, wes, sets, exercises, equipment, muscles, routines, res, bodyRows] = await Promise.all([
    d.settings.get(LOCAL_USER_ID),
    d.workout.toArray(),
    d.workoutExercise.toArray(),
    d.workoutSet.toArray(),
    d.exercise.toArray(),
    d.equipment.toArray(),
    d.muscle.toArray(),
    d.routine.toArray(),
    d.routineExercise.toArray(),
    d.bodyMetric.toArray(),
  ]);
  const unit: WeightUnit = settings?.weightUnit ?? "lbs";
  const exById = new Map(exercises.map((e) => [e.id, e]));
  const muscleName = new Map(muscles.map((m) => [m.id, m.name]));
  void equipment;

  const liveWorkouts = workouts.filter(alive);
  const finishedAll = liveWorkouts
    .filter((w) => w.endedAt !== null)
    .sort((a, b) => b.startedAt - a.startedAt);
  const win = opts.window ? resolveWindow(opts.window, now, finishedAll.at(-1)?.startedAt ?? null) : null;
  // With a Data Window, ONLY workouts inside it feed every section below.
  const finished = win ? finishedAll.filter((w) => inWindow(w.startedAt, win)) : finishedAll;
  const refEnd = win ? Math.min(now, win.effEndMs) : now;
  const volWeeks = win ? Math.min(12, Math.max(2, Math.round((weekStart(refEnd) - weekStart(win.effStartMs)) / (7 * DAY)) + 1)) : VOLUME_WEEKS;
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
    seconds: s.seconds,
    distance: s.distance,
    distanceUnit: s.distanceUnit,
    rir: s.rir,
    type,
  });
  const METERS: Record<string, number> = { m: 1, km: 1000, mi: 1609.344 };

  // ---- per workout / per exercise aggregation (working sets only; warm-ups excluded) ----
  // One Session per exercise per workout (repeated rows of the same exercise are merged), holding
  // one value per measurement; trends only ever compare the SAME measurement across sessions.
  interface Session {
    at: number;
    e1rm: number | null;
    topWeight: number | null;
    topReps: number | null;
    topSeconds: number | null;
  }
  interface Rec {
    value: number;
    at: number;
    reps?: number | null;
    unit?: string;
  }
  interface Pr {
    type: Exercise["type"];
    last: number;
    weight?: Rec;
    e1rm?: Rec;
    reps?: Rec;
    seconds?: Rec;
    distance?: Rec & { meters: number };
    assist?: Rec;
  }
  const sessions = new Map<string, Session[]>(); // exerciseId -> chronological
  const pr = new Map<string, Pr>();
  const recentWorkouts: CoachContext["recentWorkouts"] = [];
  const weekly = new Map<number, { workouts: number; sets: number; volume: number }>();
  const muscleSets = new Map<string, number>();
  const balanceFrom = win ? -Infinity : now - BALANCE_WEEKS * 7 * DAY;
  const volumeFrom = weekStart(refEnd) - (volWeeks - 1) * 7 * DAY;
  const bump = (cur: Rec | undefined, value: number, at: number, extra: Partial<Rec> = {}): Rec =>
    cur === undefined || value > cur.value ? { value, at, ...extra } : cur;

  // Oldest first so sessions are chronological.
  for (const w of [...finished].reverse()) {
    const wk = weekStart(w.startedAt);
    const inVolume = w.startedAt >= volumeFrom;
    if (inVolume) {
      const cur = weekly.get(wk) ?? { workouts: 0, sets: 0, volume: 0 };
      cur.workouts++;
      weekly.set(wk, cur);
    }
    const byExercise = new Map<string, { ex: Exercise; sets: WorkoutSet[] }>();
    for (const we of (wesByWorkout.get(w.id) ?? []).sort((a, b) => a.order - b.order)) {
      const ex = exById.get(we.exerciseId);
      if (!ex) continue;
      const working = (setsByWe.get(we.id) ?? []).filter((s) => s.setType !== "warmup");
      if (!working.length) continue;
      const g = byExercise.get(ex.id);
      if (g) g.sets.push(...working);
      else byExercise.set(ex.id, { ex, sets: [...working] });
    }
    for (const { ex, sets: working } of byExercise.values()) {
      // weight_reps / bodyweight_reps: `weight` is the load (added weight for bodyweight work).
      // assisted_bodyweight: `weight` is assistance, never load. duration/distance: no load PRs.
      const loaded = ex.type === "weight_reps" || ex.type === "bodyweight_reps";
      const repBased = loaded || ex.type === "assisted_bodyweight";
      const p: Pr = pr.get(ex.id) ?? { type: ex.type, last: w.startedAt };
      const ses: Session = { at: w.startedAt, e1rm: null, topWeight: null, topReps: null, topSeconds: null };
      for (const raw of working) {
        const v = toView(raw, ex.type);
        if (loaded) {
          const e = e1rm(v.weight, v.reps);
          if (e !== null) {
            ses.e1rm = Math.max(ses.e1rm ?? 0, e);
            p.e1rm = bump(p.e1rm, e, w.startedAt);
          }
          if (v.weight !== null && v.weight > 0) {
            if (ses.topWeight === null || v.weight > ses.topWeight) ses.topWeight = v.weight;
            p.weight = bump(p.weight, v.weight, w.startedAt, { reps: v.reps });
          }
        }
        if (repBased && v.reps !== null && v.reps > 0) {
          ses.topReps = Math.max(ses.topReps ?? 0, v.reps);
          p.reps = bump(p.reps, v.reps, w.startedAt);
        }
        if (ex.type === "assisted_bodyweight" && v.weight !== null && v.weight >= 0) {
          // Lower assistance is better: invert the comparison.
          if (!p.assist || v.weight < p.assist.value) p.assist = { value: v.weight, at: w.startedAt, reps: v.reps };
        }
        if (ex.type === "duration" && v.seconds !== null && v.seconds > 0) {
          ses.topSeconds = Math.max(ses.topSeconds ?? 0, v.seconds);
          p.seconds = bump(p.seconds, v.seconds, w.startedAt);
        }
        if (ex.type === "distance" && v.distance !== null && v.distance > 0) {
          const meters = v.distance * (METERS[v.distanceUnit ?? "m"] ?? 1);
          if (!p.distance || meters > p.distance.meters) p.distance = { value: v.distance, unit: v.distanceUnit ?? "", at: w.startedAt, meters };
        }
        if (inVolume) {
          const cur = weekly.get(wk)!;
          cur.sets++;
          if (loaded && v.weight && v.reps) cur.volume += v.weight * v.reps;
        }
      }
      if (w.startedAt >= balanceFrom) {
        const key = ex.primaryMuscleIds.length
          ? ex.primaryMuscleIds.map((m) => muscleName.get(m) ?? "Other")
          : ["Other"];
        // Spread each set evenly across the listed primary muscles.
        for (const m of key) muscleSets.set(m, (muscleSets.get(m) ?? 0) + working.length / key.length);
      }
      p.last = w.startedAt;
      pr.set(ex.id, p);
      const list = sessions.get(ex.id) ?? [];
      list.push(ses);
      sessions.set(ex.id, list);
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

  // PRs: most recently trained first; every record carries its own date
  const personalRecords: CoachContext["personalRecords"] = [...pr.entries()]
    .sort((a, b) => b[1].last - a[1].last)
    .slice(0, MAX_PRS)
    .map(([id, p]) => {
      const out: CoachContext["personalRecords"][number] = { exercise: exById.get(id)!.name, type: p.type, lastTrained: ymd(p.last) };
      if (p.weight) out.bestWeight = { value: roundTo(p.weight.value, 1), reps: p.weight.reps ?? null, date: ymd(p.weight.at) };
      if (p.e1rm) out.bestE1rm = { value: roundTo(p.e1rm.value, 1), date: ymd(p.e1rm.at) };
      if (p.reps) out.bestReps = { value: p.reps.value, date: ymd(p.reps.at) };
      if (p.seconds) out.bestSeconds = { value: p.seconds.value, date: ymd(p.seconds.at) };
      if (p.distance) out.bestDistance = { value: roundTo(p.distance.value, 2), unit: p.distance.unit ?? "", date: ymd(p.distance.at) };
      if (p.assist) out.lowestAssistance = { value: roundTo(p.assist.value, 1), reps: p.assist.reps ?? null, date: ymd(p.assist.at) };
      return out;
    });

  const weeklyVolume: CoachContext["weeklyVolume"] = [];
  for (let i = 0; i < volWeeks; i++) {
    const ws = volumeFrom + i * 7 * DAY;
    // DST-safe: re-derive Monday from a noon timestamp inside the week.
    const key = weekStart(ws + 12 * 3600_000);
    const v = weekly.get(key) ?? { workouts: 0, sets: 0, volume: 0 };
    weeklyVolume.push({ weekStart: ymd(key), workouts: v.workouts, sets: v.sets, volume: Math.round(v.volume) });
  }

  const totalMuscleSets = [...muscleSets.values()].reduce((a, b) => a + b, 0);
  const muscleBalance = [...muscleSets.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, MAX_MUSCLE_ROWS)
    .map(([muscle, n]) => ({
      muscle: trunc(muscle, MAX_MUSCLE_LABEL),
      sets: roundTo(n, 1),
      sharePct: totalMuscleSets ? Math.round((n / totalMuscleSets) * 100) : 0,
    }));

  // Trends compare ONE measurement across sessions. Candidates per exercise type, in order of
  // preference; the first with >= MIN_TREND_SESSIONS comparable sessions INCLUDING the latest wins.
  // Assisted and distance work are not trended (less assistance / mixed units don't fit one scale).
  type Cand = { label: string; pick: (x: Session) => number | null };
  const CANDS: Record<Exercise["type"], Cand[]> = {
    weight_reps: [
      { label: `best e1RM (${unit})`, pick: (x) => x.e1rm },
      { label: `top weight (${unit})`, pick: (x) => x.topWeight },
    ],
    bodyweight_reps: [
      { label: `best e1RM with added weight (${unit})`, pick: (x) => x.e1rm },
      { label: "top reps", pick: (x) => x.topReps },
    ],
    duration: [{ label: "top hold (seconds)", pick: (x) => x.topSeconds }],
    assisted_bodyweight: [],
    distance: [],
  };
  const trends: CoachContext["trends"] = [];
  for (const [id, list] of sessions) {
    const recentEnough = refEnd - list[list.length - 1].at <= 8 * 7 * DAY;
    if (!recentEnough) continue;
    const ex = exById.get(id)!;
    for (const c of CANDS[ex.type]) {
      if (c.pick(list[list.length - 1]) === null) continue;
      const eligible = list.filter((x) => c.pick(x) !== null);
      if (eligible.length < MIN_TREND_SESSIONS) continue;
      const values = eligible.map((x) => c.pick(x) as number);
      trends.push({
        exercise: ex.name,
        trend: classifyTrend(values),
        sessions: eligible.length,
        latest: roundTo(values[values.length - 1], 1),
        best: roundTo(Math.max(...values), 1),
        metric: c.label,
        daysSince: Math.max(0, Math.floor((now - list[list.length - 1].at) / DAY)),
      });
      break;
    }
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
  const allTemplates = liveRoutines.map((r) => {
    const items = (reByRoutine.get(r.id) ?? [])
      .sort((a, b) => a.order - b.order)
      .flatMap((x) => {
        const e = exById.get(x.exerciseId);
        if (!e || !alive(e)) return [];
        const target = [x.targetSets ? `${x.targetSets}x${trunc(String(x.targetReps ?? "?"), 20)}` : null, x.targetRir !== null && x.targetRir !== undefined ? `RIR${x.targetRir}` : null]
          .filter(Boolean)
          .join(" ");
        return [trunc(target ? `${e.name} (${target})` : e.name, 100)];
      });
    return { name: trunc(r.name, 80), exercises: items.slice(0, MAX_TEMPLATE_EXERCISES), more: Math.max(0, items.length - MAX_TEMPLATE_EXERCISES) };
  });
  // Newest templates first; older ones (and long exercise lists) are cut with a disclosure.
  const templates = allTemplates.slice(0, MAX_TEMPLATES).map((t) => ({ name: t.name, exercises: t.more ? [...t.exercises, `…and ${t.more} more`] : t.exercises }));
  const templatesNote =
    allTemplates.length > MAX_TEMPLATES || allTemplates.some((t) => t.more)
      ? `Only the ${Math.min(allTemplates.length, MAX_TEMPLATES)} most recently edited of ${allTemplates.length} templates are listed, with at most ${MAX_TEMPLATE_EXERCISES} exercises each.`
      : undefined;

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

  const analytics = buildCoachAnalytics(
    buildSessions({ workouts, workoutExercises: wes, sets, exercises }),
    exById,
    muscleName,
    unit,
    now,
    opts.message,
    { window: win ?? undefined, bodyweight: toEntries(bodyRows) },
  );
  const lastAt = finishedAll[0]?.startedAt ?? null;
  const exercisesLogged = sessions.size;
  const ctx: CoachContext = {
    generatedAt: new Date(now).toISOString(),
    today: `${WEEKDAYS[new Date(now).getDay()]} ${ymd(now)}`,
    unit,
    ...(win
      ? { dataWindow: { preset: win.preset, label: win.label, startDate: win.startDate, endDate: win.endDate, days: win.spanDays, priorStart: win.priorStartMs === null ? null : ymd(win.priorStartMs) } }
      : {}),
    unitNote: `${win ? `DATA WINDOW: ${win.label}. Every workout, record, trend, volume and analytics number below comes ONLY from workouts in this range (counts.workouts is the number inside it). daysSinceLastWorkout is the one exception: it is measured from the user's latest workout overall. ` : ""}All weights are in ${unit}; sets logged in the other unit were converted. Warm-up sets are excluded from these working-set stats (see analytics for the warm-up comparison). e1RM = Epley estimate (reps 1-10 only). BW = bodyweight set with no added weight; "BW+25" = 25 added. "assist 30" = 30 of assistance (less is better). Durations are seconds. Trends compare one measurement only (e.g. e1RM, or top weight when e1RM isn't available) and need 3+ comparable sessions.`,
    counts: { workouts: finished.length, exercisesLogged, libraryExercises: library.length, templates: liveRoutines.length },
    workoutInProgress: liveWorkouts.some((w) => w.endedAt === null),
    daysSinceLastWorkout: lastAt === null ? null : Math.max(0, Math.floor((now - lastAt) / DAY)),
    recentWorkouts,
    personalRecords,
    weeklyVolume,
    muscleBalance,
    trends: trends.slice(0, MAX_TRENDS),
    templates,
    ...(templatesNote ? { templatesNote } : {}),
    analytics,
    availableExercises: {
      names: names.slice(0, MAX_NAMES),
      total: names.length,
      truncated: names.length > MAX_NAMES,
      note: "Ordered: exercises the user has logged (most recent first), their custom exercises, then built-in library. Use these exact names when possible.",
    },
  };
  return fitContext(ctx);
}

const bytes = (v: unknown) => new TextEncoder().encode(JSON.stringify(v)).length;

/**
 * Return a copy shrunk until its serialized UTF-8 size is <= `max` bytes (the server checks
 * characters, which is never more than bytes). Every collection is bounded: names first, then
 * oldest workouts, PRs, trends, templates, and finally the names and workouts entirely.
 */
export function fitContext(input: CoachContext, max: number = COACH_MAX_CONTEXT_CHARS): CoachContext {
  const ctx: CoachContext = {
    ...input,
    recentWorkouts: [...input.recentWorkouts],
    personalRecords: [...input.personalRecords],
    trends: [...input.trends],
    templates: [...input.templates],
    // Labels/rows are user-controlled (custom muscles) and were previously never trimmed.
    muscleBalance: input.muscleBalance.slice(0, MAX_MUSCLE_ROWS).map((m) => ({ ...m, muscle: trunc(m.muscle, MAX_MUSCLE_LABEL) })),
    availableExercises: { ...input.availableExercises, names: [...input.availableExercises.names] },
    analytics: input.analytics
      ? {
          ...input.analytics,
          exercises: [...input.analytics.exercises],
          stalledLifts: [...input.analytics.stalledLifts],
          relativeStrength: [...(input.analytics.relativeStrength ?? [])],
          repRangePrs: (input.analytics.repRangePrs ?? []).map((r) => ({ ...r, brackets: [...r.brackets] })),
          lastSessions: [...(input.analytics.lastSessions ?? [])],
          signals: input.analytics.signals
            ? { plateaus: [...input.analytics.signals.plateaus], deload: { ...input.analytics.signals.deload, reasons: [...input.analytics.signals.deload.reasons] } }
            : input.analytics.signals,
          bodyweight: input.analytics.bodyweight ? { ...input.analytics.bodyweight, series: [...input.analytics.bodyweight.series] } : input.analytics.bodyweight,
          warmupComparison: { ...input.analytics.warmupComparison, byExercise: [...input.analytics.warmupComparison.byExercise] },
          drilldown: input.analytics.drilldown?.map((d) => ({ ...d, sessions: [...d.sessions] })),
        }
      : input.analytics,
  };
  const size = () => bytes(ctx);
  const names = ctx.availableExercises;
  const cut = (n: number) => {
    names.names = names.names.slice(0, n);
    names.truncated = true;
  };
  while (size() > max && names.names.length > 60) cut(Math.floor(names.names.length * 0.8));
  // Analytics shed in order of least value: drill-down depth, per-exercise rows, then lists.
  const an = ctx.analytics;
  if (an) {
    while (size() > max && an.drilldown?.some((d) => d.sessions.length > 2)) an.drilldown.forEach((d) => d.sessions.length > 2 && d.sessions.pop());
    while (size() > max && an.repRangePrs.length > 0) an.repRangePrs.pop();
    while (size() > max && an.lastSessions.length > 3) an.lastSessions.pop();
    while (size() > max && an.relativeStrength.length > 2) an.relativeStrength.pop();
    while (size() > max && an.bodyweight && an.bodyweight.series.length > 3) an.bodyweight.series.shift();
    while (size() > max && an.signals.plateaus.length > 3) an.signals.plateaus.pop();
    while (size() > max && an.exercises.length > 6) an.exercises.pop();
    while (size() > max && an.warmupComparison.byExercise.length > 0) an.warmupComparison.byExercise.pop();
    while (size() > max && an.stalledLifts.length > 3) an.stalledLifts.pop();
  }
  while (size() > max && ctx.recentWorkouts.length > 5) ctx.recentWorkouts.pop();
  while (size() > max && ctx.personalRecords.length > 10) ctx.personalRecords.pop();
  while (size() > max && ctx.trends.length > 5) ctx.trends.pop();
  while (size() > max && ctx.templates.length > 3) {
    ctx.templates.pop();
    ctx.templatesNote = "Older templates were left out to keep the request small.";
  }
  // Last resorts: still bounded, never an error.
  while (size() > max && names.names.length > 0) cut(Math.floor(names.names.length / 2));
  while (size() > max && ctx.recentWorkouts.length > 0) ctx.recentWorkouts.pop();
  while (size() > max && ctx.templates.length > 0) {
    ctx.templates.pop();
    ctx.templatesNote = "Templates were left out to keep the request small.";
  }
  while (size() > max && ctx.personalRecords.length > 0) ctx.personalRecords.pop();
  while (size() > max && ctx.trends.length > 0) ctx.trends.pop();
  // Anything still over budget is some other oversized field: shed the remaining sections so the
  // result is always a small valid context rather than a request the server rejects.
  if (an && size() > max && an.drilldown) delete an.drilldown;
  if (an && size() > max) {
    an.exercises = [];
    an.stalledLifts = [];
    an.lastSessions = [];
    an.repRangePrs = [];
    an.relativeStrength = [];
    an.bodyweight = null;
    an.signals = { plateaus: [], deload: { recommended: an.signals.deload.recommended, reasons: an.signals.deload.reasons.slice(0, 1) } };
    an.volume = { ...an.volume, weekly: an.volume.weekly.slice(-4), monthly: [] };
    an.muscleSets = { ...an.muscleSets, groups: [] };
    ctx.truncationNote = "Some sections were left out to keep the request small.";
  }
  if (size() > max && ctx.muscleBalance.length) {
    ctx.muscleBalance = [];
    ctx.truncationNote = "Some sections were left out to keep the request small.";
  }
  if (size() > max && ctx.weeklyVolume.length) {
    ctx.weeklyVolume = [];
    ctx.truncationNote = "Some sections were left out to keep the request small.";
  }
  // Hard guarantee: pathological user-controlled strings (e.g. huge custom exercise names inside
  // reasons/notes) must never push the result past the cap. Trim, then drop, the remaining free text.
  if (size() > max && an) {
    an.signals = { ...an.signals, deload: { ...an.signals.deload, reasons: an.signals.deload.reasons.map((r) => trunc(r, 120)).slice(0, 1) } };
  }
  if (size() > max && an) an.signals = { ...an.signals, deload: { ...an.signals.deload, reasons: [] } };
  if (size() > max) {
    ctx.recentWorkouts = [];
    ctx.personalRecords = [];
    ctx.trends = [];
    ctx.templates = [];
    ctx.muscleBalance = [];
    ctx.weeklyVolume = [];
    names.names = [];
    names.truncated = true;
    if (ctx.analytics) {
      const a = ctx.analytics;
      a.exercises = [];
      a.stalledLifts = [];
      a.lastSessions = [];
      a.repRangePrs = [];
      a.relativeStrength = [];
      a.bodyweight = null;
      a.drilldown = undefined;
      a.warmupComparison = { ...a.warmupComparison, byExercise: [] };
    }
    ctx.truncationNote = "Most sections were left out to keep the request small.";
  }
  // Absolute last resort: the fixed-shape remainder only holds short app-generated strings; if some
  // other field is still oversized, shorten every remaining string value so the cap always holds.
  if (size() > max) {
    const shrink = (v: unknown, len: number): unknown => {
      if (typeof v === "string") return trunc(v, len);
      if (Array.isArray(v)) return v.map((x) => shrink(x, len));
      if (v && typeof v === "object") return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, shrink(x, len)]));
      return v;
    };
    for (const len of [200, 80, 24, 8]) {
      const small = shrink(ctx, len) as CoachContext;
      Object.assign(ctx, small);
      if (size() <= max) break;
    }
  }
  // Unconditional fallback: keep the CoachContext shape (every key, number, boolean and null) but
  // empty every remaining array and string. The shape has no user-keyed maps, so this is bounded.
  if (size() > max) {
    const skeleton = (v: unknown): unknown => {
      if (typeof v === "string") return "";
      if (Array.isArray(v)) return [];
      if (v && typeof v === "object") return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, skeleton(x)]));
      return v;
    };
    Object.assign(ctx, skeleton(ctx) as CoachContext);
    ctx.truncationNote = "Context was reduced to totals only to keep the request small.";
  }
  return ctx;
}
