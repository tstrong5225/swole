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

type SetField = ReturnType<typeof fieldsFor>[number];

/** Single grid template shared by the set-table header and every set row so columns cannot drift. */
export function setGridTemplate(fieldCount: number): string {
  return `2.75rem minmax(3.25rem,1fr) repeat(${fieldCount}, 4.25rem) 2.75rem 2.75rem`;
}

/** Column header for an input field; weight follows the sets' unit (ASSIST for assisted bodyweight). */
export function fieldHeader(f: SetField, type: ExerciseType, units: ("lbs" | "kg")[]): string {
  switch (f) {
    case "weight": {
      if (type === "assisted_bodyweight") return "ASSIST";
      const u = new Set(units);
      return u.size === 1 ? [...u][0].toUpperCase() : u.size === 0 ? "LBS" : "WT";
    }
    case "reps":
      return "REPS";
    case "seconds":
      return "SEC";
    case "distance":
      return "DIST";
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

export const RIR_MAX = 10;

/** A storable RIR: a finite number 0-10 in whole or half steps. */
export function isValidRir(v: unknown): v is number {
  return typeof v === "number" && Number.isFinite(v) && v >= 0 && v <= RIR_MAX && Number.isInteger(v * 2);
}

/**
 * Parse RIR text. "" -> null (not logged); a valid 0-10 value in 0.5 steps -> that number;
 * anything else (letters, 11, 2.3, negatives) -> undefined. Accepts "," as the decimal mark.
 */
export function parseRir(text: string): number | null | undefined {
  const t = text.trim().replace(",", ".");
  if (t === "") return null;
  if (!/^\d{1,2}(\.\d?)?$/.test(t)) return undefined;
  const n = Number(t);
  return isValidRir(n) ? n : undefined;
}

/** "RIR 2", "RIR 1.5"; "" when not recorded. */
export const formatRir = (rir: number | null | undefined): string =>
  rir === null || rir === undefined ? "" : `RIR ${rir}`;

/**
 * Match every current set row to the same-numbered set of the previous session.
 * Warm-up rows match previous warm-up #N; every other row matches previous working (non-warm-up)
 * set #N, counted separately, so warm-ups never shift working-set numbering. Rows beyond what the
 * previous session had get null. `previous` must be in session order (completed sets only).
 */
export function matchPreviousSets<C extends Pick<WorkoutSet, "setType">, P extends Pick<WorkoutSet, "setType">>(
  current: C[],
  previous: P[],
): (P | null)[] {
  const prevWarm = previous.filter((s) => s.setType === "warmup");
  const prevWork = previous.filter((s) => s.setType !== "warmup");
  let w = 0;
  let k = 0;
  return current.map((s) => (s.setType === "warmup" ? (prevWarm[w++] ?? null) : (prevWork[k++] ?? null)));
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

// ---- supersets -------------------------------------------------------------------

export interface GroupItem {
  id: string;
  group: number | null;
}

/** Letter for the n-th superset (0 -> A, 25 -> Z, 26 -> AA). */
export function groupLetter(n: number): string {
  let s = "";
  let k = n;
  do {
    s = String.fromCharCode(65 + (k % 26)) + s;
    k = Math.floor(k / 26) - 1;
  } while (k >= 0);
  return s;
}

export interface SupersetInfo {
  /** "A1", "A2", ... */
  label: string;
  letter: string;
  /** 0-based position inside its group. */
  index: number;
  size: number;
  isFirst: boolean;
  isLast: boolean;
}

/**
 * Labels for exercises (in workout order). Groups are lettered by first appearance. A group with
 * fewer than 2 members is not a superset and gets no label.
 */
export function supersetInfo(items: GroupItem[]): Map<string, SupersetInfo> {
  const sizes = new Map<number, number>();
  for (const it of items) if (it.group !== null) sizes.set(it.group, (sizes.get(it.group) ?? 0) + 1);
  const letters = new Map<number, string>();
  const seen = new Map<number, number>();
  const out = new Map<string, SupersetInfo>();
  for (const it of items) {
    const g = it.group;
    if (g === null || (sizes.get(g) ?? 0) < 2) continue;
    if (!letters.has(g)) letters.set(g, groupLetter(letters.size));
    const index = seen.get(g) ?? 0;
    seen.set(g, index + 1);
    const size = sizes.get(g)!;
    const letter = letters.get(g)!;
    out.set(it.id, { label: `${letter}${index + 1}`, letter, index, size, isFirst: index === 0, isLast: index === size - 1 });
  }
  return out;
}

/**
 * New order after making `selected` a superset: members are gathered (in their current relative
 * order) at the position of the first selected exercise. Callers must only select ungrouped
 * exercises, so no other group can be split.
 */
export function gatherOrder<T extends { id: string }>(items: T[], selected: Set<string>): T[] {
  const picked = items.filter((x) => selected.has(x.id));
  const out: T[] = [];
  let placed = false;
  for (const it of items) {
    if (!selected.has(it.id)) out.push(it);
    else if (!placed) {
      out.push(...picked);
      placed = true;
    }
  }
  return out;
}

/**
 * Reorder one step. A grouped exercise only swaps inside its own group (so groups stay
 * contiguous); an ungrouped exercise hops over a whole neighbouring group. Returns null at an edge.
 */
export function moveInOrder<T extends GroupItem>(items: T[], id: string, dir: "up" | "down"): T[] | null {
  const i = items.findIndex((x) => x.id === id);
  if (i < 0) return null;
  const me = items[i];
  const step = dir === "up" ? -1 : 1;
  const j = i + step;
  if (j < 0 || j >= items.length) return null;
  const out = items.slice();
  if (me.group !== null) {
    if (items[j].group !== me.group) return null;
    [out[i], out[j]] = [out[j], out[i]];
    return out;
  }
  const nb = items[j];
  if (nb.group === null) {
    [out[i], out[j]] = [out[j], out[i]];
    return out;
  }
  let lo = j;
  let hi = j;
  while (lo > 0 && items[lo - 1].group === nb.group) lo--;
  while (hi < items.length - 1 && items[hi + 1].group === nb.group) hi++;
  const block = items.slice(lo, hi + 1);
  if (dir === "up") out.splice(lo, block.length + 1, me, ...block);
  else out.splice(i, block.length + 1, ...block, me);
  return out;
}

export interface SupersetSet {
  id: string;
  done: boolean;
}
export interface SupersetMember {
  /** Sets in order. */
  sets: SupersetSet[];
}

/**
 * After completing `setId` (treated as done) inside a superset, find where to go next and whether
 * the rest timer should start.
 *
 * Round-robin: look at the following exercises in the group, wrapping around, and take the first
 * incomplete set of the first exercise that still has one (exercises with fewer sets drop out).
 * The round has ended, so rest starts, when the search wraps past the last exercise, or when
 * nothing is left. Returns null when `setId` isn't in the group.
 */
export function nextInSuperset(
  members: SupersetMember[],
  setId: string,
): { nextSetId: string | null; startRest: boolean } | null {
  const cur = members.findIndex((m) => m.sets.some((s) => s.id === setId));
  if (cur < 0) return null;
  const n = members.length;
  for (let k = 1; k <= n; k++) {
    const idx = (cur + k) % n;
    const next = members[idx].sets.find((s) => !s.done && s.id !== setId);
    if (next) return { nextSetId: next.id, startRest: cur + k >= n };
  }
  return { nextSetId: null, startRest: true };
}
