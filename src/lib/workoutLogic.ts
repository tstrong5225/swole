import type {
  Exercise,
  ExerciseType,
  SetType,
  WeightUnit,
  WorkoutSet,
} from "./types";
import { roundTo } from "./units";

export function defaultWorkoutName(now: number): string {
  return `Workout ${new Date(now).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" })}`;
}

/** "1:05:09" / "5:09" elapsed clock. */
export function formatElapsed(ms: number): string {
  const total = Math.floor(Math.max(0, ms) / 1000);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const ss = String(s).padStart(2, "0");
  return h > 0 ? `${h}:${String(m).padStart(2, "0")}:${ss}` : `${m}:${ss}`;
}

/** "" -> null (not recorded); invalid -> undefined; accepts "," decimals. */
export function parseNum(text: string): number | null | undefined {
  const t = text.trim().replace(",", ".");
  if (t === "") return null;
  if (!/^\d*\.?\d*$/.test(t) || t === ".") return undefined;
  const n = Number(t);
  return Number.isFinite(n) ? n : undefined;
}

export const formatNum = (n: number | null): string =>
  n === null ? "" : String(roundTo(n, 2));

export const SET_TYPE_LETTER: Record<SetType, string> = {
  normal: "",
  warmup: "W",
  drop: "D",
  failure: "F",
};
export const SET_TYPE_LABEL: Record<SetType, string> = {
  normal: "Normal",
  warmup: "Warm-up",
  drop: "Drop set",
  failure: "Failure",
};

/** Badge text per set: normal sets are numbered among normal sets; others show their letter. */
export function setLabels(sets: Pick<WorkoutSet, "setType">[]): string[] {
  let n = 0;
  return sets.map((s) =>
    s.setType === "normal" ? String(++n) : SET_TYPE_LETTER[s.setType],
  );
}

type SetData = Pick<WorkoutSet, "weight" | "reps" | "seconds" | "distance">;

/** Which inputs an exercise type uses. */
export function fieldsFor(
  type: ExerciseType,
): ("weight" | "reps" | "seconds" | "distance")[] {
  switch (type) {
    case "weight_reps":
    case "assisted_bodyweight":
      return ["weight", "reps"];
    case "bodyweight_reps":
      return ["reps"];
    case "duration":
      return ["seconds"];
    case "distance":
      return ["distance", "seconds"];
  }
}

/** Names of required fields still empty, or [] when the set can be marked done. */
export function missingForComplete(type: ExerciseType, s: SetData): string[] {
  return fieldsFor(type).filter((f) =>
    f === "reps"
      ? !(typeof s.reps === "number" && Number.isInteger(s.reps) && s.reps > 0)
      : s[f] === null || s[f] === undefined,
  );
}

/** True if any input field holds a value (0 counts as data). */
export const hasData = (s: SetData): boolean =>
  s.weight !== null ||
  s.reps !== null ||
  s.seconds !== null ||
  s.distance !== null;

type PrevCandidate = SetData &
  Pick<WorkoutSet, "setType" | "weightUnit" | "distanceUnit">;

/**
 * Pick the "previous" set from completed sets sorted oldest -> newest:
 * the latest non-warm-up set, else the latest of any type, else null.
 */
export function pickPreviousSet<T extends Pick<WorkoutSet, "setType">>(
  completedOldestFirst: T[],
): T | null {
  for (let i = completedOldestFirst.length - 1; i >= 0; i--)
    if (completedOldestFirst[i].setType !== "warmup")
      return completedOldestFirst[i];
  return completedOldestFirst.at(-1) ?? null;
}

/** "135 x 8", "8 reps", "90s", "5 km x 20:00"; unit appended only if it differs from `unit`. "-" if none. */
export function formatPrevious(
  s: PrevCandidate | null,
  type: Exercise["type"],
  unit: WeightUnit,
): string {
  if (!s) return "-";
  const w =
    s.weight === null
      ? null
      : `${formatNum(s.weight)}${s.weightUnit !== unit ? ` ${s.weightUnit}` : ""}`;
  const secs = s.seconds === null ? null : `${formatNum(s.seconds)}s`;
  const dist =
    s.distance === null
      ? null
      : `${formatNum(s.distance)} ${s.distanceUnit ?? ""}`.trim();
  const reps = s.reps === null ? null : formatNum(s.reps);
  const parts: Record<ExerciseType, (string | null)[]> = {
    weight_reps: [w, reps],
    assisted_bodyweight: [w, reps],
    bodyweight_reps: [reps === null ? null : `${reps} reps`],
    duration: [secs],
    distance: [dist, secs],
  };
  const p = parts[type].filter((x): x is string => x !== null);
  return p.length ? p.join(" x ") : "-";
}
