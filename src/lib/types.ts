export type ExerciseType =
  | "weight_reps"
  | "bodyweight_reps"
  | "assisted_bodyweight"
  | "duration"
  | "distance";
export type Source = "seed" | "custom";
export type WorkoutSource = "app" | "strong_import";
export type SetType = "normal" | "warmup" | "drop" | "failure";
export type WeightUnit = "lbs" | "kg";
export type DistanceUnit = "mi" | "km" | "m";

/** Fields present on every synced row. Timestamps are epoch ms. */
export interface SyncFields {
  id: string;
  userId: string;
  createdAt: number;
  updatedAt: number;
  deletedAt: number | null;
}

export interface Exercise extends SyncFields {
  name: string;
  type: ExerciseType;
  category: string;
  level: string | null;
  force: string | null;
  mechanic: string | null;
  equipmentId: string | null;
  primaryMuscleIds: string[];
  secondaryMuscleIds: string[];
  instructions: string[];
  source: Source;
  seedId: string | null;
  archived: boolean;
  /** True once the user edits/archives/deletes the row; seeding never overwrites these. */
  userModified: boolean;
  /** User-saved form video (http/https). When null the Form button searches YouTube. */
  formVideoUrl: string | null;
  /** User-saved image URL shown as a thumbnail. */
  formImageUrl: string | null;
  /**
   * Legacy per-exercise RIR flag. The global Settings -> Track RIR toggle now controls whether RIR
   * UI is shown; this field is kept (and backed up) for backward compatibility only.
   */
  trackRir: boolean;
}

export interface Equipment extends SyncFields {
  name: string;
  source: Source;
  userModified: boolean;
}

export interface Muscle extends SyncFields {
  name: string;
  source: Source;
  userModified: boolean;
}

export interface ExerciseAlias extends SyncFields {
  exerciseId: string;
  alias: string;
}

export interface Workout extends SyncFields {
  name: string;
  startedAt: number;
  endedAt: number | null;
  notes: string;
  source: WorkoutSource;
}

export interface WorkoutExercise extends SyncFields {
  workoutId: string;
  exerciseId: string;
  order: number;
  supersetGroup: number | null;
  notes: string;
  /** Targets copied from a template (null for ad-hoc exercises). */
  targetSets: number | null;
  /** Free-form rep target, e.g. "8-10". */
  targetReps: string | null;
  targetRir: number | null;
}

export interface WorkoutSet extends SyncFields {
  workoutExerciseId: string;
  order: number;
  setType: SetType;
  /** Non-warm-up type to restore when W is un-toggled (optional; absent = "normal"). Not indexed, so no migration. */
  preWarmupType?: Exclude<SetType, "warmup">;
  weight: number | null;
  weightUnit: WeightUnit;
  reps: number | null;
  seconds: number | null;
  distance: number | null;
  distanceUnit: DistanceUnit | null;
  rpe: number | null;
  /** Reps in reserve, 0-10 in 0.5 steps (older data: integers 0-5); null = not recorded. */
  rir: number | null;
  completedAt: number | null;
  note: string;
}

export interface Routine extends SyncFields {
  name: string;
  notes: string;
  /** Idempotency key for coach imports (null for hand-made templates). */
  sourceKey: string | null;
}

export interface RoutineExercise extends SyncFields {
  routineId: string;
  exerciseId: string;
  order: number;
  supersetGroup: number | null;
  targetSets: number | null;
  /** Free-form rep target, e.g. "8-10". */
  targetReps: string | null;
  /** Target reps in reserve, integer 0-5. */
  targetRir: number | null;
  notes: string;
}

export interface CoachThread extends SyncFields {
  title: string;
}

export interface CoachMessage extends SyncFields {
  threadId: string;
  order: number;
  role: "user" | "assistant";
  content: string;
}

export interface BodyMetric extends SyncFields {
  metric: string; // e.g. "bodyweight"
  value: number;
  unit: string;
  measuredAt: number;
}

export interface ImportRun extends SyncFields {
  kind: string; // e.g. "strong_csv"
  filename: string | null;
  status: "pending" | "done" | "failed";
  rowCount: number;
  summary: string;
}

/** One row per user; id equals userId. */
export interface Settings extends SyncFields {
  weightUnit: WeightUnit;
  restTimerSeconds: number;
  theme: "dark";
  /** Show the per-set RIR checkbox + input. Missing on older rows = false. */
  trackRir?: boolean;
  /** Start a rest countdown after completing a set. Missing on older rows = false. */
  restTimerEnabled?: boolean;
}

/** Device-local key/value row; never synced. */
export interface Meta {
  key: string;
  value: unknown;
}
