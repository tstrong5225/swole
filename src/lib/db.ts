import Dexie, { type Table } from "dexie";
import type {
  BodyMetric,
  CoachMessage,
  CoachThread,
  Equipment,
  Exercise,
  ExerciseAlias,
  ImportRun,
  Muscle,
  Routine,
  RoutineExercise,
  Meta,
  Settings,
  SyncFields,
  Workout,
  WorkoutExercise,
  WorkoutSet,
} from "./types";

export const LOCAL_USER_ID = "local";

export class SwoleDB extends Dexie {
  exercise!: Table<Exercise, string>;
  equipment!: Table<Equipment, string>;
  muscle!: Table<Muscle, string>;
  exerciseAlias!: Table<ExerciseAlias, string>;
  workout!: Table<Workout, string>;
  workoutExercise!: Table<WorkoutExercise, string>;
  workoutSet!: Table<WorkoutSet, string>;
  routine!: Table<Routine, string>;
  routineExercise!: Table<RoutineExercise, string>;
  coachThread!: Table<CoachThread, string>;
  coachMessage!: Table<CoachMessage, string>;
  bodyMetric!: Table<BodyMetric, string>;
  importRun!: Table<ImportRun, string>;
  settings!: Table<Settings, string>;
  /** Device-local key/value (not synced): seed version etc. */
  meta!: Table<Meta, string>;

  constructor(name = "swole") {
    super(name);
    this.version(1).stores({
      exercise: "id, [userId+updatedAt], name, equipmentId, source, seedId, archived, *primaryMuscleIds",
      equipment: "id, [userId+updatedAt], name",
      muscle: "id, [userId+updatedAt], name",
      exerciseAlias: "id, [userId+updatedAt], exerciseId, alias",
      workout: "id, [userId+updatedAt], startedAt, endedAt",
      workoutExercise: "id, [userId+updatedAt], workoutId, exerciseId, [workoutId+order]",
      workoutSet: "id, [userId+updatedAt], workoutExerciseId, [workoutExerciseId+order], completedAt",
      routine: "id, [userId+updatedAt], name",
      routineExercise: "id, [userId+updatedAt], routineId, exerciseId",
      bodyMetric: "id, [userId+updatedAt], metric, measuredAt",
      importRun: "id, [userId+updatedAt]",
      settings: "id, [userId+updatedAt]",
    });
    this.version(2).stores({
      settings: "id, &userId, [userId+updatedAt]",
      meta: "key",
    });
    // v3: explicit userModified marker (replaces the updatedAt > createdAt heuristic).
    this.version(3)
      .stores({})
      .upgrade(async (tx) => {
        for (const name of ["exercise", "equipment", "muscle"] as const) {
          await tx.table(name).toCollection().modify((r: Record<string, unknown>) => {
            r.userModified =
              r.source === "custom" || (r.updatedAt as number) > (r.createdAt as number) || r.deletedAt != null;
          });
        }
      });
    // v4: per-exercise form help links (null = use the default YouTube search).
    this.version(4)
      .stores({})
      .upgrade(async (tx) => {
        await tx.table("exercise").toCollection().modify((r: Record<string, unknown>) => {
          r.formVideoUrl ??= null;
          r.formImageUrl ??= null;
        });
      });
    // v5: reps in reserve (per-exercise toggle + per-set value).
    this.version(5)
      .stores({})
      .upgrade(async (tx) => {
        await tx.table("exercise").toCollection().modify((r: Record<string, unknown>) => {
          r.trackRir ??= false;
        });
        await tx.table("workoutSet").toCollection().modify((r: Record<string, unknown>) => {
          r.rir ??= null;
        });
      });
    // v6: AI Coach chats (new tables) + template targets (reps/RIR) + workout-exercise targets.
    // Purely additive: every v5 table and row is kept.
    this.version(6)
      .stores({
        coachThread: "id, [userId+updatedAt], updatedAt",
        coachMessage: "id, [userId+updatedAt], threadId, [threadId+order]",
      })
      .upgrade(async (tx) => {
        await tx.table("routine").toCollection().modify((r: Record<string, unknown>) => {
          r.sourceKey ??= null;
        });
        await tx.table("routineExercise").toCollection().modify((r: Record<string, unknown>) => {
          r.targetReps ??= null;
          r.targetRir ??= null;
        });
        await tx.table("workoutExercise").toCollection().modify((r: Record<string, unknown>) => {
          r.targetSets ??= null;
          r.targetReps ??= null;
          r.targetRir ??= null;
        });
      });
  }
}

export const db = new SwoleDB();

/** Build a new row with sync fields filled in. `id` may be overridden (e.g. seed ids). */
export function newRow<T extends object>(
  fields: T & Partial<SyncFields>,
  now: number = Date.now(),
): T & SyncFields {
  return {
    id: crypto.randomUUID(),
    userId: LOCAL_USER_ID,
    createdAt: now,
    updatedAt: now,
    deletedAt: null,
    ...fields,
  };
}

/** Apply a partial update and bump updatedAt. */
export async function touch<T extends SyncFields>(
  table: Table<T, string>,
  id: string,
  changes: Partial<Omit<T, "id" | "userId" | "createdAt">>,
  now: number = Date.now(),
): Promise<number> {
  return table.update(id, { ...changes, updatedAt: now } as never);
}

/** Soft delete: sets deletedAt and bumps updatedAt. Never hard-deletes. */
export function softDelete<T extends SyncFields>(
  table: Table<T, string>,
  id: string,
  now: number = Date.now(),
): Promise<number> {
  return table.update(id, { deletedAt: now, updatedAt: now } as never);
}

export const DEFAULT_SETTINGS = {
  weightUnit: "lbs",
  restTimerSeconds: 90,
  theme: "dark",
  trackRir: false,
  restTimerEnabled: false,
} as const;

/** The settings the UI reads, with every optional field resolved (older rows lack the new flags). */
export type ResolvedSettings = Pick<Settings, "weightUnit" | "restTimerSeconds"> & {
  trackRir: boolean;
  restTimerEnabled: boolean;
};

export function resolveSettings(row: Partial<Settings> | null | undefined): ResolvedSettings {
  return {
    weightUnit: row?.weightUnit ?? DEFAULT_SETTINGS.weightUnit,
    restTimerSeconds: row?.restTimerSeconds ?? DEFAULT_SETTINGS.restTimerSeconds,
    trackRir: row?.trackRir === true,
    restTimerEnabled: row?.restTimerEnabled === true,
  };
}

/** Return the user's settings row, creating it with defaults if missing. Race-safe (id == userId). */
export async function ensureSettings(database: SwoleDB = db, userId = LOCAL_USER_ID): Promise<Settings> {
  return database.transaction("rw", database.settings, async () => {
    const existing = await database.settings.get(userId);
    if (existing) return existing;
    const row: Settings = newRow({ id: userId, userId, ...DEFAULT_SETTINGS });
    await database.settings.add(row);
    return row;
  });
}
