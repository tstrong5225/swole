import { db, newRow, type SwoleDB } from "./db";
import { normalizeName } from "./exercises";
import type { CoachRoutine, CoachRoutineExercise } from "./coachRoutine";
import type { Equipment, Exercise, Muscle, Routine, RoutineExercise } from "./types";

/** Common names an AI (or a person) uses -> the seeded library's actual name. Verified in tests. */
export const NAME_ALIASES: Record<string, string> = {
  "bench press": "Barbell Bench Press - Medium Grip",
  "barbell bench press": "Barbell Bench Press - Medium Grip",
  "flat bench press": "Barbell Bench Press - Medium Grip",
  "back squat": "Barbell Squat",
  squat: "Barbell Squat",
  "barbell back squat": "Barbell Squat",
  deadlift: "Barbell Deadlift",
  "conventional deadlift": "Barbell Deadlift",
  "overhead press": "Standing Military Press",
  "barbell overhead press": "Standing Military Press",
  "military press": "Standing Military Press",
  "barbell row": "Bent Over Barbell Row",
  "pendlay row": "Bent Over Barbell Row",
  "bent-over row": "Bent Over Barbell Row",
  "pull up": "Pullups",
  "pull-up": "Pullups",
  "pull-ups": "Pullups",
  "pullup": "Pullups",
  "pull ups": "Pullups",
  "push up": "Pushups",
  "push-up": "Pushups",
  "push-ups": "Pushups",
  "push ups": "Pushups",
  pushup: "Pushups",
  "lat pulldown": "Wide-Grip Lat Pulldown",
  "romanian deadlift (rdl)": "Romanian Deadlift",
  rdl: "Romanian Deadlift",
  "walking lunge": "Barbell Walking Lunge",
  "dumbbell lunge": "Dumbbell Lunges",
  "dumbbell walking lunge": "Dumbbell Lunges",
  "bicep curl": "Barbell Curl",
  "barbell bicep curl": "Barbell Curl",
};

const MUSCLE_ALIASES: Record<string, string> = {
  quads: "quadriceps",
  quad: "quadriceps",
  legs: "quadriceps",
  abs: "abdominals",
  core: "abdominals",
  back: "lats",
  "upper back": "middle back",
  delts: "shoulders",
  "rear delts": "shoulders",
  "front delts": "shoulders",
  pecs: "chest",
  hamstring: "hamstrings",
  glute: "glutes",
  calf: "calves",
  bicep: "biceps",
  tricep: "triceps",
  trap: "traps",
  lat: "lats",
};
const EQUIPMENT_ALIASES: Record<string, string> = {
  bodyweight: "body only",
  "body weight": "body only",
  none: "body only",
  dumbbells: "dumbbell",
  barbells: "barbell",
  cables: "cable",
  machines: "machine",
  kettlebells: "kettlebell",
  band: "bands",
  "resistance band": "bands",
  "ez bar": "e-z curl bar",
  "ez curl bar": "e-z curl bar",
};

const alive = <T extends { deletedAt: number | null }>(r: T) => r.deletedAt === null;

/** Lowercase, punctuation -> space, simple plural folding; used as a looser second pass. */
function looseKey(name: string): string {
  return normalizeName(name)
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .split(" ")
    .map((w) => (w.length > 3 && w.endsWith("s") && !w.endsWith("ss") ? w.slice(0, -1) : w))
    .join(" ");
}
const tokenKey = (name: string) => looseKey(name).split(" ").sort().join(" ");

export interface ExerciseIndex {
  match(name: string): Exercise | null;
}

/**
 * Build a matcher over live (non-deleted) exercises. Order of attempts, first unique hit wins:
 * exact normalized name -> user alias table -> built-in alias -> loose (punctuation/plural) ->
 * same word set -> unique "<name> - <variant>" prefix. Never guesses between several candidates.
 */
export function buildExerciseIndex(
  exercises: Exercise[],
  aliases: { exerciseId: string; alias: string }[] = [],
): ExerciseIndex {
  const live = exercises.filter(alive);
  // Prefer non-archived and user-owned rows when two rows share a key.
  const rank = (e: Exercise) => (e.archived ? 2 : 0) + (e.source === "seed" ? 1 : 0);
  const sorted = [...live].sort((a, b) => rank(a) - rank(b));
  const byId = new Map(sorted.map((e) => [e.id, e]));
  const exact = new Map<string, Exercise>();
  const loose = new Map<string, Exercise[]>();
  const tokens = new Map<string, Exercise[]>();
  for (const e of sorted) {
    const k = normalizeName(e.name);
    if (!exact.has(k)) exact.set(k, e);
    const lk = looseKey(e.name);
    loose.set(lk, [...(loose.get(lk) ?? []), e]);
    const tk = tokenKey(e.name);
    tokens.set(tk, [...(tokens.get(tk) ?? []), e]);
  }
  const userAlias = new Map<string, Exercise>();
  for (const a of aliases) {
    const e = byId.get(a.exerciseId);
    if (e) userAlias.set(normalizeName(a.alias), e);
  }
  const unique = (list: Exercise[] | undefined) => (list && list.length === 1 ? list[0] : null);
  // Archived exercises are only a fallback: prefer a live, non-archived candidate.
  const preferActive = (list: Exercise[] | undefined) => {
    if (!list?.length) return null;
    const active = list.filter((e) => !e.archived);
    return unique(active.length ? active : list) ?? active[0] ?? null;
  };

  return {
    match(name: string): Exercise | null {
      const k = normalizeName(name);
      if (!k) return null;
      const hit = exact.get(k);
      if (hit) return hit;
      const ua = userAlias.get(k);
      if (ua) return ua;
      const builtin = NAME_ALIASES[k];
      if (builtin) {
        const b = exact.get(normalizeName(builtin));
        if (b) return b;
      }
      const lk = looseKey(name);
      const l = preferActive(loose.get(lk));
      if (l) return l;
      const t = preferActive(tokens.get(tokenKey(name)));
      if (t) return t;
      const prefix = sorted.filter((e) => !e.archived && normalizeName(e.name).startsWith(`${k} - `));
      return unique(prefix);
    },
  };
}

export interface ImportResult {
  /** One saved routine id per day (existing ones when this key was already imported). */
  routineIds: string[];
  alreadySaved: boolean;
  matched: string[];
  created: string[];
}

function routineTitle(r: CoachRoutine, dayName: string, multi: boolean): string {
  return multi ? `${r.name} – ${dayName}`.slice(0, 120) : r.name;
}

/**
 * Save each day of a coach routine as a template. Idempotent per `sourceKey`: one rw transaction
 * checks for existing templates carrying `${sourceKey}:d<i>` before writing, so a double tap (or a
 * retry after a crash) never duplicates. Missing exercises become custom exercises.
 */
export async function saveRoutineToTemplates(
  routine: CoachRoutine,
  sourceKey: string,
  d: SwoleDB = db,
  now = Date.now(),
): Promise<ImportResult> {
  return d.transaction(
    "rw",
    [d.routine, d.routineExercise, d.exercise, d.exerciseAlias, d.equipment, d.muscle],
    async () => {
      const keyFor = (i: number) => `${sourceKey}:d${i}`;
      const existing = await d.routine.filter((r) => alive(r) && r.sourceKey?.startsWith(`${sourceKey}:d`) === true).toArray();
      const have = new Map(existing.map((r) => [r.sourceKey, r]));
      if (routine.days.every((_, i) => have.has(keyFor(i)))) {
        return {
          routineIds: routine.days.map((_, i) => have.get(keyFor(i))!.id),
          alreadySaved: true,
          matched: [],
          created: [],
        };
      }

      const exercises = await d.exercise.toArray();
      const index = buildExerciseIndex(exercises, (await d.exerciseAlias.toArray()).filter(alive));
      const equipment = (await d.equipment.toArray()).filter(alive);
      const muscles = (await d.muscle.toArray()).filter(alive);
      const matched = new Set<string>();
      const created = new Map<string, Exercise>();

      const findEquipment = (name: string): Equipment | null => {
        const k = normalizeName(name);
        if (!k) return null;
        const t = EQUIPMENT_ALIASES[k] ?? k;
        return equipment.find((e) => normalizeName(e.name) === t) ?? null;
      };
      const findMuscle = (name: string): Muscle | null => {
        const k = normalizeName(name);
        if (!k) return null;
        const t = MUSCLE_ALIASES[k] ?? k;
        return muscles.find((m) => normalizeName(m.name) === t) ?? null;
      };

      async function resolve(e: CoachRoutineExercise): Promise<Exercise> {
        const key = normalizeName(e.name);
        const made = created.get(key);
        if (made) return made;
        const hit = index.match(e.name);
        if (hit) {
          matched.add(hit.name);
          return hit;
        }
        const eq = findEquipment(e.equipment);
        const mu = findMuscle(e.muscleGroup);
        const row = newRow<Omit<Exercise, "id" | "userId" | "createdAt" | "updatedAt" | "deletedAt">>(
          {
            name: e.name.trim().replace(/\s+/g, " "),
            type: eq?.name === "Body Only" ? "bodyweight_reps" : "weight_reps",
            category: "strength",
            level: null,
            force: null,
            mechanic: null,
            equipmentId: eq?.id ?? null,
            primaryMuscleIds: mu ? [mu.id] : [],
            secondaryMuscleIds: [],
            instructions: [],
            source: "custom",
            seedId: null,
            archived: false,
            userModified: true,
            formVideoUrl: null,
            formImageUrl: null,
            trackRir: false,
          },
          now,
        );
        await d.exercise.add(row as Exercise);
        created.set(key, row as Exercise);
        return row as Exercise;
      }

      const multi = routine.days.length > 1;
      const routineIds: string[] = [];
      for (const [di, day] of routine.days.entries()) {
        const prior = have.get(keyFor(di));
        if (prior) {
          routineIds.push(prior.id);
          continue;
        }
        const r = newRow<Omit<Routine, "id" | "userId" | "createdAt" | "updatedAt" | "deletedAt">>(
          { name: routineTitle(routine, day.name, multi), notes: routine.notes, sourceKey: keyFor(di) },
          now,
        );
        await d.routine.add(r as Routine);
        routineIds.push((r as Routine).id);
        for (const [ei, e] of day.exercises.entries()) {
          const ex = await resolve(e);
          const re = newRow<Omit<RoutineExercise, "id" | "userId" | "createdAt" | "updatedAt" | "deletedAt">>(
            {
              routineId: (r as Routine).id,
              exerciseId: ex.id,
              order: ei,
              supersetGroup: e.supersetGroup,
              targetSets: e.sets,
              targetReps: e.reps,
              targetRir: e.targetRir,
              notes: e.notes,
            },
            now,
          );
          await d.routineExercise.add(re as RoutineExercise);
        }
      }
      return { routineIds, alreadySaved: false, matched: [...matched], created: [...created.values()].map((x) => x.name) };
    },
  );
}
