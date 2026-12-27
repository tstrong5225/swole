import { db, newRow, type SwoleDB } from "./db";
import { normalizeName } from "./exercises";
import { parseTarget, type CoachRoutine, type CoachRoutineExercise } from "./coachRoutine";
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

const own = (table: Record<string, string>, key: string): string | undefined =>
  Object.prototype.hasOwnProperty.call(table, key) ? table[key] : undefined;

/**
 * Lowercase, Unicode-aware: letters and numbers of ANY script are kept (so "深蹲" and "卧推" stay
 * different), everything else becomes a space, plus simple English plural folding. Empty = unusable.
 */
function looseKey(name: string): string {
  return normalizeName(name.normalize("NFKC"))
    .replace(/[^\p{L}\p{N}]+/gu, " ")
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
 * Build a matcher over live (non-deleted, non-archived) exercises. Order of attempts, first UNIQUE
 * hit wins: exact normalized name -> user alias -> built-in alias -> loose (punctuation/plural) ->
 * same word set -> unique "<name> - <variant>" prefix. When a step has several candidates the match
 * is ambiguous and the result is null (the importer then creates a custom exercise) - it never
 * picks one arbitrarily. Archived exercises are never matched automatically.
 */
export function buildExerciseIndex(
  exercises: Exercise[],
  aliases: { exerciseId: string; alias: string }[] = [],
): ExerciseIndex {
  const sorted = exercises.filter((e) => alive(e) && !e.archived);
  const byId = new Map(sorted.map((e) => [e.id, e]));
  const group = (keyOf: (n: string) => string) => {
    const m = new Map<string, Exercise[]>();
    for (const e of sorted) {
      const k = keyOf(e.name);
      if (k) m.set(k, [...(m.get(k) ?? []), e]);
    }
    return m;
  };
  const exact = group(normalizeName);
  const loose = group(looseKey);
  const tokens = group(tokenKey);
  const userAlias = new Map<string, Exercise[]>();
  for (const a of aliases) {
    const e = byId.get(a.exerciseId);
    const k = normalizeName(a.alias);
    if (e && k) userAlias.set(k, [...(userAlias.get(k) ?? []).filter((x) => x.id !== e.id), e]);
  }
  const unique = (list: Exercise[] | undefined) => (list && list.length === 1 ? list[0] : null);

  return {
    match(name: string): Exercise | null {
      const k = normalizeName(name);
      if (!k) return null;
      // A name that is ambiguous at a step stops the search: later, looser steps must not
      // "rescue" it into an arbitrary pick.
      for (const list of [exact.get(k), userAlias.get(k)]) {
        if (list?.length) return unique(list);
      }
      const builtin = own(NAME_ALIASES, k);
      if (builtin) {
        // Ambiguous built-in target (several live rows share the name) stops the search too.
        const targets = exact.get(normalizeName(builtin));
        if (targets?.length) return unique(targets);
      }
      const lk = looseKey(name);
      if (!lk) return null; // nothing but punctuation/symbols
      const l = loose.get(lk);
      if (l?.length) return unique(l);
      const t = tokens.get(tokenKey(name));
      if (t?.length) return unique(t);
      return unique(sorted.filter((e) => normalizeName(e.name).startsWith(`${k} - `)));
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
        const t = own(EQUIPMENT_ALIASES, k) ?? k;
        return equipment.find((e) => normalizeName(e.name) === t) ?? null;
      };
      const findMuscle = (name: string): Muscle | null => {
        const k = normalizeName(name);
        if (!k) return null;
        const t = own(MUSCLE_ALIASES, k) ?? k;
        return muscles.find((m) => normalizeName(m.name) === t) ?? null;
      };

      const targetKind = (e: CoachRoutineExercise) => parseTarget(e.reps)?.kind ?? null;
      // What workout start can actually apply: "30s" -> seconds (duration type only), "12" -> reps
      // (types with a reps field: not duration, not distance). Free text ("AMRAP") applies nothing, so anything is compatible.
      const compatible = (ex: Exercise, kind: "seconds" | "reps" | null) =>
        kind === "seconds" ? ex.type === "duration" : kind === "reps" ? ex.type !== "duration" && ex.type !== "distance" : true;
      const ambiguousVariants = new Map<string, Exercise>();

      async function addCustom(
        fields: Pick<Exercise, "name" | "type" | "equipmentId" | "primaryMuscleIds" | "secondaryMuscleIds"> &
          Partial<Pick<Exercise, "category">>,
      ): Promise<Exercise> {
        const row = newRow<Omit<Exercise, "id" | "userId" | "createdAt" | "updatedAt" | "deletedAt">>(
          {
            category: "strength",
            level: null,
            force: null,
            mechanic: null,
            instructions: [],
            source: "custom",
            seedId: null,
            archived: false,
            userModified: true,
            formVideoUrl: null,
            formImageUrl: null,
            trackRir: false,
            ...fields,
          },
          now,
        );
        await d.exercise.add(row as Exercise);
        return row as Exercise;
      }

      /**
       * `base` cannot log the target (e.g. a reps exercise given "30s", or a timed one given "12").
       * Its type must not change (history semantics), so link a separate variant - but only a UNIQUE
       * compatible one. Several same-named candidates are ambiguous: never pick one, create a fresh
       * uniquely-named variant instead (reused for the rest of this import).
       */
      async function variantFor(base: Exercise, kind: "seconds" | "reps"): Promise<Exercise> {
        const suffix = kind === "seconds" ? " (timed)" : " (reps)";
        const vName = `${base.name.slice(0, 120 - suffix.length)}${suffix}`;
        const vKey = normalizeName(vName);
        const pool = [...exercises.filter((x) => alive(x) && !x.archived), ...created.values()];
        const candidates = pool.filter((x) => normalizeName(x.name) === vKey && compatible(x, kind));
        if (candidates.length === 1) {
          if (!created.has(vKey)) matched.add(candidates[0].name);
          return candidates[0];
        }
        const settled = ambiguousVariants.get(vKey);
        if (settled) return settled;
        // An earlier import may already have generated a numbered fallback ("Plank (timed) 2").
        // Reuse it only when it is the single compatible, import-style custom row for this base.
        const numPrefix = normalizeName(`${base.name.slice(0, 120 - suffix.length - 4)}${suffix}`);
        const earlier = pool.filter(
          (x) =>
            x.source === "custom" &&
            compatible(x, kind) &&
            x.type === (kind === "seconds" ? "duration" : "bodyweight_reps") &&
            x.equipmentId === base.equipmentId &&
            normalizeName(x.name).startsWith(`${numPrefix} `) &&
            /^\d+$/.test(normalizeName(x.name).slice(numPrefix.length + 1)),
        );
        if (earlier.length === 1) {
          if (!created.has(normalizeName(earlier[0].name))) matched.add(earlier[0].name);
          ambiguousVariants.set(vKey, earlier[0]);
          return earlier[0];
        }
        let name = vName;
        if (candidates.length > 1 || pool.some((x) => normalizeName(x.name) === vKey)) {
          // Same-named rows exist but none is a unique compatible one: pick a free name.
          const taken = new Set(pool.map((x) => normalizeName(x.name)));
          for (let n = 2; taken.has(normalizeName(name)); n++)
            name = `${base.name.slice(0, 120 - suffix.length - 4)}${suffix} ${n}`;
        }
        const row = await addCustom({
          name,
          type: kind === "seconds" ? "duration" : "bodyweight_reps",
          category: base.category,
          equipmentId: base.equipmentId,
          primaryMuscleIds: [...base.primaryMuscleIds],
          secondaryMuscleIds: [...base.secondaryMuscleIds],
        });
        created.set(normalizeName(name), row);
        if (name !== vName) ambiguousVariants.set(vKey, row);
        return row;
      }

      async function resolve(e: CoachRoutineExercise): Promise<Exercise> {
        const key = normalizeName(e.name);
        const kind = targetKind(e);
        const made = created.get(key);
        const hit = made ?? index.match(e.name);
        if (hit && kind && !compatible(hit, kind)) return variantFor(hit, kind);
        if (made) return made;
        if (hit) {
          matched.add(hit.name);
          return hit;
        }
        const eq = findEquipment(e.equipment);
        const mu = findMuscle(e.muscleGroup);
        const row = newRow<Omit<Exercise, "id" | "userId" | "createdAt" | "updatedAt" | "deletedAt">>(
          {
            name: e.name.trim().replace(/\s+/g, " "),
            // A clear duration target ("30s") makes a timed exercise; the logger then records seconds.
            type: parseTarget(e.reps)?.kind === "seconds" ? "duration" : eq?.name === "Body Only" ? "bodyweight_reps" : "weight_reps",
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
