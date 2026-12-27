/**
 * Parsing/validation of the ```swole-routine JSON block the AI Coach emits.
 * Pure: no DB, no DOM. Malformed blocks never throw; they come back as `invalid` segments.
 */

export interface CoachRoutineExercise {
  name: string;
  equipment: string;
  muscleGroup: string;
  sets: number;
  /** Free-form target, e.g. "8-10" or "5". */
  reps: string;
  targetRir: number | null;
  /** Exercises sharing the same non-null value within a day form a superset. */
  supersetGroup: number | null;
  notes: string;
}
export interface CoachRoutineDay {
  name: string;
  exercises: CoachRoutineExercise[];
}
export interface CoachRoutine {
  name: string;
  notes: string;
  days: CoachRoutineDay[];
}

export type Segment =
  | { type: "text"; text: string }
  | { type: "routine"; routine: CoachRoutine; blockIndex: number }
  | { type: "invalid"; reason: string; blockIndex: number };

const MAX_DAYS = 7;
const MAX_EXERCISES = 20;
const MAX_SETS = 12;
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const clean = (v: unknown, max: number): string =>
  typeof v === "string" ? v.replace(/[\u0000-\u001f\u007f]+/g, " ").replace(/\s+/g, " ").trim().slice(0, max) : "";

function toInt(v: unknown): number | null {
  if (typeof v === "number" && Number.isFinite(v)) return Math.round(v);
  if (typeof v === "string" && /^\s*\d+\s*$/.test(v)) return parseInt(v, 10);
  return null;
}

function parseReps(v: unknown): string | null {
  if (typeof v === "number" && Number.isFinite(v) && v > 0) return String(Math.round(v));
  if (typeof v !== "string") return null;
  const t = v.trim().replace(/\s*[–—]\s*/g, "-").replace(/\s+/g, " ");
  // "8", "8-10", "8 to 10", "AMRAP", "30s", "5 each side" – keep short text as-is.
  if (!t || t.length > 20) return null;
  return t;
}

/** Validate an already-parsed JSON value. Returns a normalised routine or an error string. */
export function validateRoutine(raw: unknown): { ok: true; routine: CoachRoutine } | { ok: false; reason: string } {
  if (!isObj(raw)) return { ok: false, reason: "not an object" };
  const name = clean(raw.name, 80);
  if (!name) return { ok: false, reason: "missing routine name" };
  if (!Array.isArray(raw.days) || raw.days.length === 0) return { ok: false, reason: "no days" };
  if (raw.days.length > MAX_DAYS) return { ok: false, reason: `too many days (max ${MAX_DAYS})` };
  const days: CoachRoutineDay[] = [];
  for (const [di, d] of raw.days.entries()) {
    if (!isObj(d)) return { ok: false, reason: `day ${di + 1} is not an object` };
    if (!Array.isArray(d.exercises) || d.exercises.length === 0) return { ok: false, reason: `day ${di + 1} has no exercises` };
    if (d.exercises.length > MAX_EXERCISES) return { ok: false, reason: `day ${di + 1} has too many exercises` };
    const exercises: CoachRoutineExercise[] = [];
    for (const [ei, e] of d.exercises.entries()) {
      if (!isObj(e)) return { ok: false, reason: `day ${di + 1} exercise ${ei + 1} is not an object` };
      const exName = clean(e.name, 100);
      if (!exName) return { ok: false, reason: `day ${di + 1} exercise ${ei + 1} has no name` };
      const sets = toInt(e.sets);
      if (sets === null || sets < 1 || sets > MAX_SETS) return { ok: false, reason: `${exName}: sets must be 1-${MAX_SETS}` };
      const reps = parseReps(e.reps);
      if (reps === null) return { ok: false, reason: `${exName}: invalid reps` };
      let targetRir: number | null = null;
      if (e.targetRir !== null && e.targetRir !== undefined && e.targetRir !== "") {
        const r = toInt(e.targetRir);
        if (r === null || r < 0 || r > 5) return { ok: false, reason: `${exName}: targetRir must be 0-5` };
        targetRir = r;
      }
      let supersetGroup: number | null = null;
      if (e.supersetGroup !== null && e.supersetGroup !== undefined && e.supersetGroup !== "") {
        const g = toInt(e.supersetGroup);
        if (g !== null) supersetGroup = g;
        else if (typeof e.supersetGroup === "string" && /^[A-Za-z]$/.test(e.supersetGroup.trim()))
          supersetGroup = e.supersetGroup.trim().toUpperCase().charCodeAt(0) - 64; // "A" -> 1
        else return { ok: false, reason: `${exName}: invalid supersetGroup` };
      }
      exercises.push({
        name: exName,
        equipment: clean(e.equipment, 40),
        muscleGroup: clean(e.muscleGroup, 40),
        sets,
        reps,
        targetRir,
        supersetGroup,
        notes: clean(e.notes, 200),
      });
    }
    // A superset needs 2+ members: lone group ids are dropped.
    const size = new Map<number, number>();
    for (const e of exercises) if (e.supersetGroup !== null) size.set(e.supersetGroup, (size.get(e.supersetGroup) ?? 0) + 1);
    for (const e of exercises) if (e.supersetGroup !== null && (size.get(e.supersetGroup) ?? 0) < 2) e.supersetGroup = null;
    days.push({ name: clean(d.name, 60) || `Day ${di + 1}`, exercises });
  }
  return { ok: true, routine: { name, notes: clean(raw.notes, 400), days } };
}

const FENCE = /```[ \t]*swole-routine[ \t]*\r?\n([\s\S]*?)```/gi;

/** Split an assistant reply into text and routine segments. Unterminated fences stay as text. */
export function parseCoachReply(text: string): Segment[] {
  const out: Segment[] = [];
  let last = 0;
  let idx = 0;
  for (const m of text.matchAll(FENCE)) {
    const start = m.index ?? 0;
    if (start > last) out.push({ type: "text", text: text.slice(last, start) });
    last = start + m[0].length;
    let parsed: unknown;
    try {
      parsed = JSON.parse(m[1]);
    } catch {
      out.push({ type: "invalid", reason: "the routine data was not valid JSON", blockIndex: idx++ });
      continue;
    }
    const v = validateRoutine(parsed);
    out.push(v.ok ? { type: "routine", routine: v.routine, blockIndex: idx++ } : { type: "invalid", reason: v.reason, blockIndex: idx++ });
  }
  if (last < text.length) out.push({ type: "text", text: text.slice(last) });
  return out.filter((s) => s.type !== "text" || s.text.trim() !== "");
}

export type RepTarget = { kind: "reps"; n: number } | { kind: "seconds"; n: number };

const REPS_RE = /^(\d{1,3})(?:\s*(?:-|to)\s*\d{1,3})?(?:\s*(?:reps?|each(?:\s+(?:side|leg|arm))?|per\s+(?:side|leg|arm)))?$/i;
const SECONDS_RE = /^(\d{1,4})(?:\s*(?:-|to)\s*\d{1,4})?\s*(s|secs?|seconds?|mins?|minutes?)\b/i;

/**
 * Interpret a free-form target. Only a CLEAR prescription yields a value: "8-10", "5 each side" are
 * reps (lower bound); "30s", "45-60 sec", "2 min hold" are seconds (lower bound). "AMRAP", "400m",
 * "to failure" or anything else is null, so nothing is guessed into a logging field.
 */
export function parseTarget(target: string | null): RepTarget | null {
  const t = target?.trim().replace(/\s*[–—]\s*/g, "-") ?? "";
  if (!t) return null;
  const secs = t.match(SECONDS_RE);
  if (secs) return { kind: "seconds", n: parseInt(secs[1], 10) * (/^m/i.test(secs[2]) ? 60 : 1) };
  const reps = t.match(REPS_RE);
  if (reps) return { kind: "reps", n: parseInt(reps[1], 10) };
  return null;
}

/** Reps for a clear rep prescription ("8-10" -> 8), else null (durations and free text are not reps). */
export function firstRep(reps: string | null): number | null {
  const t = parseTarget(reps);
  return t?.kind === "reps" ? t.n : null;
}

/** Seconds for a clear duration prescription ("30s" -> 30, "2 min" -> 120), else null. */
export function firstSeconds(target: string | null): number | null {
  const t = parseTarget(target);
  return t?.kind === "seconds" ? t.n : null;
}
