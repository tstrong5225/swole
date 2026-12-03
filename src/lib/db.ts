import Dexie, { type Table } from "dexie";
import type {
  BodyMetric,
  Equipment,
  Exercise,
  ExerciseAlias,
  ImportRun,
  Muscle,
  Routine,
  RoutineExercise,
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
  bodyMetric!: Table<BodyMetric, string>;
  importRun!: Table<ImportRun, string>;
  settings!: Table<Settings, string>;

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
