import { db, newRow, type SwoleDB } from "./db";
import {
  defaultWorkoutName,
  gatherOrder,
  hasData,
  isValidRir,
  missingForComplete,
  matchPreviousSets,
  moveInOrder,
  pickPreviousSet,
} from "./workoutLogic";
import { firstRep, firstSeconds } from "./coachRoutine";
import type { Exercise, Workout, WorkoutExercise, WorkoutSet } from "./types";

/** Logger DB operations. Every mutation runs in ONE rw transaction; deletes are soft. */
const tables = (d: SwoleDB) => [
  d.workout,
  d.workoutExercise,
  d.workoutSet,
  d.exercise,
  d.settings,
];

const alive = <T extends { deletedAt: number | null }>(r: T) =>
  r.deletedAt === null;
const isActive = (w: Workout) => w.deletedAt === null && w.endedAt === null;
const isRir = isValidRir;
const stamp = (now: number) => ({ deletedAt: now, updatedAt: now });

export type Result = { ok: true } | { ok: false; reason: string };
const fail = (reason: string): { ok: false; reason: string } => ({
  ok: false,
  reason,
});

// ---- queries -----------------------------------------------------------------

/** The in-progress workout (endedAt null, not deleted); newest if data ever has several. */
export async function getActiveWorkout(
  d: SwoleDB = db,
): Promise<Workout | undefined> {
  return d.workout.orderBy("startedAt").reverse().filter(isActive).first();
}

/** Most recently used exercise ids (newest first). */
export async function getRecentExerciseIds(
  limit = 20,
  d: SwoleDB = db,
): Promise<string[]> {
  const live = new Set(
    (await d.workout.toArray()).filter(alive).map((w) => w.id),
  );
  const wes = (await d.workoutExercise.toArray())
    .filter((x) => alive(x) && live.has(x.workoutId))
    .sort((a, b) => b.createdAt - a.createdAt);
  return [...new Set(wes.map((x) => x.exerciseId))].slice(
    0,
    Math.max(0, limit),
  );
}

/**
 * Last completed non-warm-up set of `exerciseId` from a finished, non-deleted workout (other than
 * `excludeWorkoutId`), newest first by workout start; falls back to the last completed set of any
 * type; null if none. Soft-deleted rows are ignored.
 */
export async function previousSetFor(
  exerciseId: string,
  excludeWorkoutId?: string,
  d: SwoleDB = db,
): Promise<WorkoutSet | null> {
  const wes = await d.workoutExercise
    .where("exerciseId")
    .equals(exerciseId)
    .filter((x) => alive(x) && x.workoutId !== excludeWorkoutId)
    .toArray();
  if (!wes.length) return null;
  const workouts = new Map(
    (await d.workout.bulkGet([...new Set(wes.map((x) => x.workoutId))]))
      .filter((w): w is Workout => !!w && alive(w) && w.endedAt !== null)
      .map((w) => [w.id, w]),
  );
  const usable = wes.filter((x) => workouts.has(x.workoutId));
  if (!usable.length) return null;
  const weById = new Map(usable.map((x) => [x.id, x]));
  const sets = await d.workoutSet
    .where("workoutExerciseId")
    .anyOf(usable.map((x) => x.id))
    .filter((s) => alive(s) && s.completedAt !== null)
    .toArray();
  const wStart = (s: WorkoutSet) =>
    workouts.get(weById.get(s.workoutExerciseId)!.workoutId)!.startedAt;
  sets.sort(
    (a, b) =>
      wStart(a) - wStart(b) ||
      (a.completedAt ?? 0) - (b.completedAt ?? 0) ||
      weById.get(a.workoutExerciseId)!.order -
        weById.get(b.workoutExerciseId)!.order ||
      a.order - b.order,
  );
  return pickPreviousSet(sets);
}

/**
 * Completed sets of `exerciseId` from the most recent finished, non-deleted workout (other than
 * `excludeWorkoutId`) that has any, in session order (exercise order, then set order). Used to match
 * each current set row to the same-numbered set last time (see `matchPreviousSets`).
 */
export async function previousSessionSets(
  exerciseId: string,
  excludeWorkoutId?: string,
  d: SwoleDB = db,
): Promise<WorkoutSet[]> {
  const wes = await d.workoutExercise
    .where("exerciseId")
    .equals(exerciseId)
    .filter((x) => alive(x) && x.workoutId !== excludeWorkoutId)
    .toArray();
  if (!wes.length) return [];
  const workouts = (await d.workout.bulkGet([...new Set(wes.map((x) => x.workoutId))]))
    .filter((w): w is Workout => !!w && alive(w) && w.endedAt !== null)
    .sort((a, b) => b.startedAt - a.startedAt);
  for (const w of workouts) {
    const mine = wes.filter((x) => x.workoutId === w.id).sort((a, b) => a.order - b.order);
    const sets = await d.workoutSet
      .where("workoutExerciseId")
      .anyOf(mine.map((x) => x.id))
      .filter((s) => alive(s) && s.completedAt !== null)
      .toArray();
    if (!sets.length) continue;
    const rank = new Map(mine.map((x, i) => [x.id, i]));
    return sets.sort((a, b) => rank.get(a.workoutExerciseId)! - rank.get(b.workoutExerciseId)! || a.order - b.order);
  }
  return [];
}

// ---- workout lifecycle --------------------------------------------------------

/** Start a workout, or return the one already in progress (at most one active). */
export async function startWorkout(
  d: SwoleDB = db,
  now = Date.now(),
): Promise<Workout> {
  return d.transaction("rw", d.workout, async () => {
    const existing = await getActiveWorkout(d);
    if (existing) return existing;
    const w = newRow(
      {
        name: defaultWorkoutName(now),
        startedAt: now,
        endedAt: null,
        notes: "",
        source: "app" as const,
      },
      now,
    );
    await d.workout.add(w);
    return w;
  });
}

async function patchWorkout(
  id: string,
  changes: Partial<Pick<Workout, "name" | "notes">>,
  d: SwoleDB,
  now: number,
) {
  return d.transaction("rw", d.workout, async (): Promise<Result> => {
    const w = await d.workout.get(id);
    if (!w || !alive(w)) return fail("not_found");
    await d.workout.update(id, { ...changes, updatedAt: now });
    return { ok: true };
  });
}
export const renameWorkout = (
  id: string,
  name: string,
  d: SwoleDB = db,
  now = Date.now(),
) => patchWorkout(id, { name: name.trim() || defaultWorkoutName(now) }, d, now);
export const setNotes = (
  id: string,
  notes: string,
  d: SwoleDB = db,
  now = Date.now(),
) => patchWorkout(id, { notes }, d, now);

/** Finish: drop empty not-done sets (and exercises left empty), set endedAt. `empty` if nothing completed. */
export async function finishWorkout(
  id: string,
  d: SwoleDB = db,
  now = Date.now(),
): Promise<Result> {
  return d.transaction("rw", tables(d), async (): Promise<Result> => {
    const w = await d.workout.get(id);
    if (!w || !isActive(w)) return fail("not_active");
    const wes = await d.workoutExercise
      .where("workoutId")
      .equals(id)
      .filter(alive)
      .toArray();
    const sets = await d.workoutSet
      .where("workoutExerciseId")
      .anyOf(wes.map((x) => x.id))
      .filter(alive)
      .toArray();
    if (!sets.some((s) => s.completedAt !== null)) return fail("empty");
    const junk = sets.filter(
      (s) =>
        s.completedAt === null &&
        !hasData(s) &&
        !s.note.trim() &&
        s.rpe === null &&
        s.rir === null,
    );
    for (const s of junk) await d.workoutSet.update(s.id, stamp(now));
    const gone = new Set(junk.map((s) => s.id));
    for (const we of wes) {
      if (sets.some((s) => s.workoutExerciseId === we.id && !gone.has(s.id)))
        continue;
      await d.workoutExercise.update(we.id, stamp(now));
    }
    await dissolveSmallGroups(id, d, now);
    await d.workout.update(id, { endedAt: now, updatedAt: now });
    return { ok: true };
  });
}

/** Discard: soft-delete the workout and all its exercises and sets. */
export async function discardWorkout(
  id: string,
  d: SwoleDB = db,
  now = Date.now(),
): Promise<Result> {
  return d.transaction("rw", tables(d), async (): Promise<Result> => {
    const w = await d.workout.get(id);
    if (!w || !alive(w)) return fail("not_found");
    const wes = await d.workoutExercise.where("workoutId").equals(id).toArray();
    const sets = await d.workoutSet
      .where("workoutExerciseId")
      .anyOf(wes.map((x) => x.id))
      .toArray();
    for (const s of sets)
      if (alive(s)) await d.workoutSet.update(s.id, stamp(now));
    for (const we of wes)
      if (alive(we)) await d.workoutExercise.update(we.id, stamp(now));
    await d.workout.update(id, stamp(now));
    return { ok: true };
  });
}

// ---- exercises ----------------------------------------------------------------

export async function addExerciseToWorkout(
  workoutId: string,
  exerciseId: string,
  d: SwoleDB = db,
  now = Date.now(),
): Promise<
  { ok: true; workoutExercise: WorkoutExercise } | { ok: false; reason: string }
> {
  return d.transaction("rw", tables(d), async () => {
    const w = await d.workout.get(workoutId);
    if (!w || !isActive(w)) return fail("not_active");
    const ex = await d.exercise.get(exerciseId);
    if (!ex || !alive(ex)) return fail("exercise_not_found");
    const existing = await d.workoutExercise
      .where("workoutId")
      .equals(workoutId)
      .filter(alive)
      .toArray();
    const we = newRow(
      {
        workoutId,
        exerciseId,
        order: existing.reduce((m, x) => Math.max(m, x.order), -1) + 1,
        supersetGroup: null,
        notes: "",
        targetSets: null,
        targetReps: null,
        targetRir: null,
      },
      now,
    );
    await d.workoutExercise.add(we);
    await insertSet(we, d, now);
    return { ok: true as const, workoutExercise: we };
  });
}

/** Soft-delete an exercise from the workout together with its sets. */
export async function removeExerciseFromWorkout(
  id: string,
  d: SwoleDB = db,
  now = Date.now(),
): Promise<Result> {
  return d.transaction(
    "rw",
    d.workoutExercise,
    d.workoutSet,
    async (): Promise<Result> => {
      const we = await d.workoutExercise.get(id);
      if (!we || !alive(we)) return fail("not_found");
      const sets = await d.workoutSet
        .where("workoutExerciseId")
        .equals(id)
        .filter(alive)
        .toArray();
      for (const s of sets) await d.workoutSet.update(s.id, stamp(now));
      await d.workoutExercise.update(id, stamp(now));
      await dissolveSmallGroups(we.workoutId, d, now);
      return { ok: true };
    },
  );
}

async function liveExercises(workoutId: string, d: SwoleDB) {
  return (
    await d.workoutExercise
      .where("workoutId")
      .equals(workoutId)
      .filter(alive)
      .toArray()
  ).sort((a, b) => a.order - b.order || a.createdAt - b.createdAt);
}

/** A superset needs 2+ members: clear the group on any exercise left alone in its group. */
async function dissolveSmallGroups(workoutId: string, d: SwoleDB, now: number) {
  const all = await liveExercises(workoutId, d);
  const size = new Map<number, number>();
  for (const x of all)
    if (x.supersetGroup !== null)
      size.set(x.supersetGroup, (size.get(x.supersetGroup) ?? 0) + 1);
  for (const x of all)
    if (x.supersetGroup !== null && (size.get(x.supersetGroup) ?? 0) < 2)
      await d.workoutExercise.update(x.id, { supersetGroup: null, updatedAt: now });
}

/**
 * Group 2+ ungrouped exercises of the active workout into a new superset. Members are gathered
 * next to the first selected exercise (relative order kept) and orders are renumbered 0..n-1.
 */
export async function makeSuperset(
  workoutExerciseIds: string[],
  d: SwoleDB = db,
  now = Date.now(),
): Promise<Result> {
  const ids = [...new Set(workoutExerciseIds)];
  if (ids.length < 2) return fail("need_two");
  return d.transaction("rw", d.workout, d.workoutExercise, async (): Promise<Result> => {
    const picked = await d.workoutExercise.bulkGet(ids);
    if (picked.some((x) => !x || !alive(x))) return fail("not_found");
    const wid = picked[0]!.workoutId;
    if (picked.some((x) => x!.workoutId !== wid)) return fail("mixed_workouts");
    if (picked.some((x) => x!.supersetGroup !== null)) return fail("already_grouped");
    const w = await d.workout.get(wid);
    if (!w || !isActive(w)) return fail("not_active");
    const all = await liveExercises(wid, d);
    // Random id: two devices creating groups offline must not collide when backups merge.
    const used = new Set(all.map((x) => x.supersetGroup));
    let group = 0;
    do {
      group = 1 + Math.floor(Math.random() * 0x7ffffffe);
    } while (used.has(group));
    const ordered = gatherOrder(all, new Set(ids));
    const sel = new Set(ids);
    for (let k = 0; k < ordered.length; k++) {
      const x = ordered[k];
      const changes: Partial<WorkoutExercise> = {};
      if (x.order !== k) changes.order = k;
      if (sel.has(x.id)) changes.supersetGroup = group;
      if (Object.keys(changes).length)
        await d.workoutExercise.update(x.id, { ...changes, updatedAt: now });
    }
    return { ok: true };
  });
}

/** Dissolve the whole superset that `workoutExerciseId` belongs to. */
export async function ungroupSuperset(
  workoutExerciseId: string,
  d: SwoleDB = db,
  now = Date.now(),
): Promise<Result> {
  return d.transaction("rw", d.workoutExercise, async (): Promise<Result> => {
    const we = await d.workoutExercise.get(workoutExerciseId);
    if (!we || !alive(we)) return fail("not_found");
    if (we.supersetGroup === null) return { ok: true };
    for (const x of await liveExercises(we.workoutId, d))
      if (x.supersetGroup === we.supersetGroup)
        await d.workoutExercise.update(x.id, { supersetGroup: null, updatedAt: now });
    return { ok: true };
  });
}

/** Move one step; a grouped exercise only reorders inside its superset, others hop whole groups. */
export async function moveExercise(
  id: string,
  dir: "up" | "down",
  d: SwoleDB = db,
  now = Date.now(),
): Promise<Result> {
  return d.transaction("rw", d.workoutExercise, async (): Promise<Result> => {
    const me = await d.workoutExercise.get(id);
    if (!me || !alive(me)) return fail("not_found");
    const all = await liveExercises(me.workoutId, d);
    const next = moveInOrder(
      all.map((x) => ({ id: x.id, group: x.supersetGroup })),
      id,
      dir,
    );
    if (!next) return fail("edge");
    const byId = new Map(all.map((x) => [x.id, x]));
    for (let k = 0; k < next.length; k++)
      if (byId.get(next[k].id)!.order !== k)
        await d.workoutExercise.update(next[k].id, { order: k, updatedAt: now });
    return { ok: true };
  });
}

// ---- sets ---------------------------------------------------------------------

/** Insert a set (inside a tx covering `tables(d)`), prefilled from the correlating previous-session set. */
async function insertSet(
  we: WorkoutExercise,
  d: SwoleDB,
  now: number,
): Promise<WorkoutSet> {
  const unit = (await d.settings.get("local"))?.weightUnit ?? "lbs";
  const mine = (
    await d.workoutSet
      .where("workoutExerciseId")
      .equals(we.id)
      .filter(alive)
      .toArray()
  ).sort((a, b) => a.order - b.order);
  // New sets are working sets: correlate with previous working set #N (N = working sets already
  // here + 1), exactly as the PREV column does (matchPreviousSets), so warm-ups never shift it.
  const prevSets = await previousSessionSets(we.exerciseId, we.workoutId, d);
  const matched = matchPreviousSets(
    [...mine, { setType: "normal" as const }],
    prevSets,
  ).at(-1);
  // Beyond what last session had: carry forward the preceding working set of this session
  // (keeps the user's edits), else the preceding set of any kind.
  const preceding = [...mine].reverse().find((x) => x.setType !== "warmup") ?? mine.at(-1) ?? null;
  let src: WorkoutSet | null = matched ?? preceding;
  if (!src && !prevSets.length) {
    // No history: a duplicate entry of the same exercise may seed from its sibling's completed sets.
    const sibs = await d.workoutExercise
      .where("workoutId")
      .equals(we.workoutId)
      .filter(
        (x) => alive(x) && x.id !== we.id && x.exerciseId === we.exerciseId,
      )
      .toArray();
    const sibSets = sibs.length
      ? (
          await d.workoutSet
            .where("workoutExerciseId")
            .anyOf(sibs.map((x) => x.id))
            .filter((s) => alive(s) && s.completedAt !== null)
            .toArray()
        ).sort((a, b) => (a.completedAt ?? 0) - (b.completedAt ?? 0))
      : [];
    src = pickPreviousSet(sibSets);
  }
  const set = newRow(
    {
      workoutExerciseId: we.id,
      order: mine.reduce((m, x) => Math.max(m, x.order), -1) + 1,
      setType: "normal" as const,
      weight: src?.weight ?? null,
      weightUnit: src?.weightUnit ?? unit,
      reps: src?.reps ?? null,
      seconds: src?.seconds ?? null,
      distance: src?.distance ?? null,
      distanceUnit: src?.distanceUnit ?? null,
      rpe: null,
      rir: null,
      completedAt: null,
      note: "",
    },
    now,
  );
  await d.workoutSet.add(set);
  return set;
}

export async function addSet(
  workoutExerciseId: string,
  d: SwoleDB = db,
  now = Date.now(),
): Promise<{ ok: true; set: WorkoutSet } | { ok: false; reason: string }> {
  return d.transaction("rw", tables(d), async () => {
    const we = await d.workoutExercise.get(workoutExerciseId);
    if (!we || !alive(we)) return fail("not_found");
    const w = await d.workout.get(we.workoutId);
    if (!w || !isActive(w)) return fail("not_active");
    return { ok: true as const, set: await insertSet(we, d, now) };
  });
}

export type SetChanges = Partial<
  Pick<
    WorkoutSet,
    | "weight"
    | "weightUnit"
    | "reps"
    | "seconds"
    | "distance"
    | "rpe"
    | "rir"
    | "setType"
    | "note"
  >
>;

export async function updateSet(
  id: string,
  changes: SetChanges,
  d: SwoleDB = db,
  now = Date.now(),
): Promise<Result> {
  return d.transaction("rw", d.workoutSet, async (): Promise<Result> => {
    const s = await d.workoutSet.get(id);
    if (!s || !alive(s)) return fail("not_found");
    const allowed: SetChanges = {};
    if (changes.rir !== undefined && changes.rir !== null && !isRir(changes.rir)) return fail("invalid_rir");
    for (const k of [
      "weight",
      "weightUnit",
      "reps",
      "seconds",
      "distance",
      "rpe",
      "rir",
      "setType",
      "note",
    ] as const)
      if (k in changes && changes[k] !== undefined)
        Object.assign(allowed, { [k]: changes[k] });
    await d.workoutSet.update(id, { ...allowed, updatedAt: now });
    return { ok: true };
  });
}

/**
 * Toggle the warm-up flag. Turning W on remembers the prior type (normal/drop/failure);
 * turning it off restores it (older rows without a memory fall back to "normal").
 */
export async function toggleWarmup(id: string, d: SwoleDB = db, now = Date.now()): Promise<Result> {
  return d.transaction("rw", d.workoutSet, async (): Promise<Result> => {
    const s = await d.workoutSet.get(id);
    if (!s || !alive(s)) return fail("not_found");
    const changes =
      s.setType === "warmup"
        ? { setType: s.preWarmupType ?? ("normal" as const), preWarmupType: undefined }
        : { setType: "warmup" as const, preWarmupType: s.setType };
    await d.workoutSet.update(id, { ...changes, updatedAt: now });
    return { ok: true };
  });
}

export async function removeSet(
  id: string,
  d: SwoleDB = db,
  now = Date.now(),
): Promise<Result> {
  return d.transaction("rw", d.workoutSet, async (): Promise<Result> => {
    const s = await d.workoutSet.get(id);
    if (!s || !alive(s)) return fail("not_found");
    await d.workoutSet.update(id, stamp(now));
    return { ok: true };
  });
}

/** Mark done; requires the exercise type's fields. Returns {ok:false, reason} (never throws). */
export async function completeSet(
  id: string,
  d: SwoleDB = db,
  now = Date.now(),
): Promise<Result> {
  return d.transaction("rw", tables(d), async (): Promise<Result> => {
    const s = await d.workoutSet.get(id);
    if (!s || !alive(s)) return fail("not_found");
    const we = await d.workoutExercise.get(s.workoutExerciseId);
    const ex = we && (await d.exercise.get(we.exerciseId));
    if (!ex) return fail("not_found");
    const missing = missingForComplete(ex.type, s);
    if (missing.length) return fail(`missing: ${missing.join(", ")}`);
    await d.workoutSet.update(id, { completedAt: now, updatedAt: now });
    return { ok: true };
  });
}

export async function uncompleteSet(
  id: string,
  d: SwoleDB = db,
  now = Date.now(),
): Promise<Result> {
  return d.transaction("rw", d.workoutSet, async (): Promise<Result> => {
    const s = await d.workoutSet.get(id);
    if (!s || !alive(s)) return fail("not_found");
    await d.workoutSet.update(id, { completedAt: null, updatedAt: now });
    return { ok: true };
  });
}

// ---- templates ------------------------------------------------------------------

export type StartFromTemplateResult =
  | { ok: true; workout: Workout; skipped: string[] }
  | { ok: false; reason: "active" | "not_found" | "empty"; activeId?: string; unavailable?: string[] }
  /** Some exercises are deleted/archived. Nothing was started; retry with `allowPartial` to go ahead without them. */
  | { ok: false; reason: "unavailable"; unavailable: string[] };

/**
 * Start a workout from a saved template: one workoutExercise per template exercise with its
 * target sets/reps/RIR and supersets (remapped to fresh random group ids), and `targetSets`
 * empty sets prefilled from history (reps from the target when there is no history).
 * Never touches an in-progress workout: returns `{reason: "active"}` instead.
 * Exercises that were deleted or archived are unavailable: unless `allowPartial` is set, nothing is
 * started and the names are returned (`reason: "unavailable"`) so the caller can ask first.
 * A clear rep target prefills reps; a clear duration target ("30s") prefills seconds on timed
 * exercises. Anything else ("AMRAP") prefills nothing.
 */
export async function startWorkoutFromRoutine(
  routineId: string,
  d: SwoleDB = db,
  now = Date.now(),
  opts: { allowPartial?: boolean } = {},
): Promise<StartFromTemplateResult> {
  return d.transaction("rw", [...tables(d), d.routine, d.routineExercise], async (): Promise<StartFromTemplateResult> => {
    const active = await getActiveWorkout(d);
    if (active) return { ok: false, reason: "active", activeId: active.id };
    const routine = await d.routine.get(routineId);
    if (!routine || !alive(routine)) return { ok: false, reason: "not_found" };
    const res = (await d.routineExercise.where("routineId").equals(routineId).filter(alive).toArray()).sort(
      (a, b) => a.order - b.order || a.createdAt - b.createdAt,
    );
    const exs = await d.exercise.bulkGet(res.map((r) => r.exerciseId));
    const isUsable = (x: { ex: Exercise | undefined }) => !!x.ex && alive(x.ex) && !x.ex.archived;
    const all = res.map((r, i) => ({ r, ex: exs[i] }));
    const usable = all.filter(isUsable);
    const unavailable = all.filter((x) => !isUsable(x)).map((x) => x.ex?.name ?? "Deleted exercise");
    if (!usable.length) return { ok: false, reason: "empty", unavailable };
    if (unavailable.length && !opts.allowPartial) return { ok: false, reason: "unavailable", unavailable };
    const w = newRow(
      { name: routine.name, startedAt: now, endedAt: null, notes: "", source: "app" as const },
      now,
    );
    await d.workout.add(w);
    const groupMap = new Map<number, number>();
    const taken = new Set<number>();
    const mapGroup = (g: number | null): number | null => {
      if (g === null) return null;
      if (!groupMap.has(g)) {
        let n = 0;
        do n = 1 + Math.floor(Math.random() * 0x7ffffffe);
        while (taken.has(n));
        taken.add(n);
        groupMap.set(g, n);
      }
      return groupMap.get(g)!;
    };
    for (const [i, { r, ex }] of usable.entries()) {
      const we = newRow(
        {
          workoutId: w.id,
          exerciseId: ex!.id,
          order: i,
          supersetGroup: mapGroup(r.supersetGroup),
          notes: r.notes ?? "",
          targetSets: r.targetSets,
          targetReps: r.targetReps ?? null,
          targetRir: r.targetRir ?? null,
        },
        now,
      );
      await d.workoutExercise.add(we);
      // A targeted RIR is only useful if the RIR chips are visible.
      if (r.targetRir != null && !ex!.trackRir)
        await d.exercise.update(ex!.id, { trackRir: true, userModified: true, updatedAt: now });
      const n = Math.max(1, Math.min(r.targetSets ?? 1, 12));
      for (let k = 0; k < n; k++) {
        const s = await insertSet(we, d, now);
        if (ex!.type === "duration") {
          const secs = firstSeconds(r.targetReps ?? null);
          if (s.seconds === null && secs !== null) await d.workoutSet.update(s.id, { seconds: secs });
        } else if (ex!.type !== "distance") {
          const rep = firstRep(r.targetReps ?? null);
          if (s.reps === null && rep !== null) await d.workoutSet.update(s.id, { reps: rep });
        }
      }
    }
    // Defensive: groups of one member are dropped (e.g. a deleted exercise broke a pair).
    await dissolveSmallGroups(w.id, d, now);
    return { ok: true, workout: w, skipped: unavailable };
  });
}
