import { db, ensureSettings, newRow, type SwoleDB } from "./db";
import { normalizeName } from "./exercises";
import { fieldsFor } from "./workoutLogic";
import type {
  DistanceUnit,
  Exercise,
  ExerciseType,
  ImportRun,
  SetType,
  WeightUnit,
  Workout,
  WorkoutExercise,
  WorkoutSet,
} from "./types";

/** Thrown for files that are not a usable Strong export; the message is shown to the user. */
export class StrongImportError extends Error {}

// ---- CSV tokenizer -----------------------------------------------------------------

/** RFC 4180-style parse: quoted fields, "" escapes, newlines inside quotes, CRLF/LF/CR rows. */
export function parseCsvRows(text: string, delimiter: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  let touched = false; // current row has any content (so blank lines are dropped)
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else quoted = false;
      } else field += c;
    } else if (c === '"' && field === "") {
      quoted = true;
      touched = true;
    } else if (c === delimiter) {
      row.push(field);
      field = "";
      touched = true;
    } else if (c === "\n" || c === "\r") {
      if (c === "\r" && text[i + 1] === "\n") i++;
      if (touched || field !== "") {
        row.push(field);
        rows.push(row);
      }
      row = [];
      field = "";
      touched = false;
    } else {
      field += c;
      touched = true;
    }
  }
  if (quoted) throw new StrongImportError("The CSV has an unterminated quoted field.");
  if (touched || field !== "") {
    row.push(field);
    rows.push(row);
  }
  return rows;
}

/** Pick the delimiter from the header line (ignoring quoted text): whichever of , ; is more common. */
export function detectDelimiter(text: string): string {
  let quoted = false;
  let commas = 0;
  let semis = 0;
  for (const c of text) {
    if (c === '"') quoted = !quoted;
    else if (!quoted) {
      if (c === "\n" || c === "\r") break;
      if (c === ",") commas++;
      else if (c === ";") semis++;
    }
  }
  return semis > commas ? ";" : ",";
}

// ---- field parsing -----------------------------------------------------------------

/** Number from a CSV cell ("12", "22.5", "22,5"); null when blank or not numeric. */
export function parseNumber(v: string | undefined): number | null {
  const t = (v ?? "").trim();
  if (!t) return null;
  const s = /^-?\d+,\d+$/.test(t) ? t.replace(",", ".") : t;
  if (!/^-?(\d+\.?\d*|\.\d+)$/.test(s)) return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

/** "45m", "1h 5m", "1h", "45s", "1h5m30s", "1:05:00", "45:00" -> milliseconds; null when unrecognised. */
export function parseDuration(v: string | undefined): number | null {
  const t = (v ?? "").trim().toLowerCase();
  if (!t) return null;
  const colon = /^(?:(\d+):)?(\d{1,2}):(\d{2})$/.exec(t);
  if (colon) return ((Number(colon[1] ?? 0) * 60 + Number(colon[2])) * 60 + Number(colon[3])) * 1000;
  const m = /^(?:(\d+)\s*h)?\s*(?:(\d+)\s*m(?:in)?)?\s*(?:(\d+)\s*s(?:ec)?)?$/.exec(t);
  if (!m || (m[1] === undefined && m[2] === undefined && m[3] === undefined)) return null;
  return ((Number(m[1] ?? 0) * 60 + Number(m[2] ?? 0)) * 60 + Number(m[3] ?? 0)) * 1000;
}

/** "YYYY-MM-DD[ T]HH:mm[:ss[.SSS]]" (or date only) as LOCAL time -> epoch ms; null when invalid. */
export function parseLocalDate(v: string | undefined): number | null {
  const m = /^(\d{4})-(\d{1,2})-(\d{1,2})(?:[ T](\d{1,2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?)?$/.exec((v ?? "").trim());
  if (!m) return null;
  const [y, mo, d, h, mi, s] = [m[1], m[2], m[3], m[4] ?? "0", m[5] ?? "0", m[6] ?? "0"].map(Number);
  const dt = new Date(y, mo - 1, d, h, mi, s);
  if (dt.getFullYear() !== y || dt.getMonth() !== mo - 1 || dt.getDate() !== d || h > 23 || mi > 59 || s > 59) return null;
  return dt.getTime();
}

/** Set Order cell -> set type: W warm-up, D drop, F failure, anything else (numbers, rest-timer text) normal. */
export function parseSetType(v: string | undefined): SetType {
  switch ((v ?? "").trim().toUpperCase()) {
    case "W":
      return "warmup";
    case "D":
      return "drop";
    case "F":
      return "failure";
    default:
      return "normal";
  }
}

/**
 * RIR for a row: an explicit numeric RIR column wins (rounded, clamped to integer 0-5; 5 = "5+").
 * Otherwise RPE 6-10 maps to max(0, round(10 - RPE)); anything else leaves RIR unset.
 */
export function rirFrom(rirCell: string | undefined, rpeCell: string | undefined): number | null {
  const rir = parseNumber(rirCell);
  if (rir !== null) return Math.min(5, Math.max(0, Math.round(rir)));
  const rpe = parseNumber(rpeCell);
  if (rpe !== null && rpe >= 6 && rpe <= 10) return Math.max(0, Math.round(10 - rpe));
  return null;
}

/** Undo the export-side formula-injection guard (a leading apostrophe before = + - @). */
const unguard = (v: string) => (/^'[=+\-@\t\r]/.test(v) ? v.slice(1) : v);

// ---- parsing a whole file ----------------------------------------------------------

export interface StrongRow {
  line: number;
  setType: SetType;
  exercise: string;
  /** Weight as written in the file, in `weightUnit` (null unit = already the user's unit). */
  weight: number | null;
  weightUnit: WeightUnit | null;
  reps: number | null;
  /** Distance already normalised to `distanceUnit` (null unit = unspecified). */
  distance: number | null;
  distanceUnit: DistanceUnit | null;
  seconds: number | null;
  note: string;
  exerciseNote: string;
  /** Strong's superset/circuit label ("" = none). */
  group: string;
  rpe: number | null;
  rir: number | null;
}

export interface StrongWorkout {
  startedAt: number;
  endedAt: number;
  name: string;
  notes: string;
  rows: StrongRow[];
  /** Same Date + Workout Name block seen earlier in this file. */
  duplicateInFile: boolean;
}

/** Accepted header aliases (lower case, single spaces), in priority order. */
const ALIASES = {
  workout: ["workout name", "workout"],
  exercise: ["exercise name", "exercise"],
  order: ["set order", "set"],
  workoutDuration: ["workout duration (s)", "workout duration", "duration"],
  seconds: ["duration (s)", "seconds"],
  reps: ["reps"],
  group: ["group"],
  notes: ["exercise notes", "notes"],
  exerciseNotes: ["exercise notes"],
  workoutNotes: ["workout notes"],
  rpe: ["rpe"],
  rir: ["rir"],
} as const;
const WEIGHT_ALIASES: [string, "lb" | "kg" | null][] = [
  ["weight (lb)", "lb"],
  ["weight (lbs)", "lb"],
  ["weight (kg)", "kg"],
  ["weight", null],
];
const DISTANCE_ALIASES: [string, DistanceUnit | "ft" | null][] = [
  ["distance (ft)", "ft"],
  ["distance (mi)", "mi"],
  ["distance (m)", "m"],
  ["distance (km)", "km"],
  ["distance", null],
];

export const workoutFingerprint = (startedAt: number, name: string) =>
  `${Math.floor(startedAt / 1000)}|${normalizeName(name)}`;

const LB_PER_KG = 2.2046226218;
const round = (n: number, dp: number) => Math.round(n * 10 ** dp) / 10 ** dp;

/** Convert a parsed weight into the user's unit (2 decimals when converting). */
export function convertWeight(w: number | null, from: WeightUnit | null, to: WeightUnit): number | null {
  if (w === null || from === null || from === to) return w;
  return round(from === "kg" ? w * LB_PER_KG : w / LB_PER_KG, 2);
}

/**
 * Parse Strong's CSV (comma or semicolon, optional BOM) into workouts. Consecutive rows with the same
 * Date + Workout Name form one workout; the same pair re-appearing later is flagged as a duplicate.
 * Both the older ("Workout Name", "Set Order", ...) and newer ("Workout", "Set", "Group", ...) headers work.
 */
export function parseStrongCsv(input: string): StrongWorkout[] {
  const text = input.replace(/^﻿/, "");
  if (!text.trim()) throw new StrongImportError("The file is empty.");
  const rows = parseCsvRows(text, detectDelimiter(text));
  const header = rows[0].map((h) => h.replace(/^﻿/, "").trim().replace(/\s+/g, " ").toLowerCase());
  const find = (names: readonly string[]) => {
    for (const n of names) {
      const i = header.indexOf(n);
      if (i >= 0) return i;
    }
    return -1;
  };
  const ci = {
    date: find(["date"]),
    workout: find(ALIASES.workout),
    exercise: find(ALIASES.exercise),
    order: find(ALIASES.order),
    workoutDuration: find(ALIASES.workoutDuration),
    seconds: find(ALIASES.seconds),
    reps: find(ALIASES.reps),
    group: find(ALIASES.group),
    notes: find(ALIASES.notes),
    exerciseNotes: find(ALIASES.exerciseNotes),
    workoutNotes: find(ALIASES.workoutNotes),
    rpe: find(ALIASES.rpe),
    rir: find(ALIASES.rir),
  };
  const missing = (["date", "workout", "exercise"] as const).filter((c) => ci[c] < 0);
  if (missing.length)
    throw new StrongImportError(`This doesn't look like a Strong export (missing column: ${missing.join(", ")}).`);
  const weightAlias = WEIGHT_ALIASES.find(([n]) => header.includes(n));
  const weightCol = weightAlias ? header.indexOf(weightAlias[0]) : -1;
  const weightUnit: WeightUnit | null = weightAlias?.[1] === "lb" ? "lbs" : weightAlias?.[1] === "kg" ? "kg" : null;
  const distAlias = DISTANCE_ALIASES.find(([n]) => header.includes(n));
  const distCol = distAlias ? header.indexOf(distAlias[0]) : -1;
  const distSrc = distAlias?.[1] ?? null;
  const at = (r: string[], i: number) => (i < 0 ? undefined : r[i]);
  // Workout duration: numeric seconds ("Workout Duration (s)") or legacy "1h 5m" text.
  const workoutDurationMs = (v: string | undefined) => {
    const n = parseNumber(v);
    return n !== null ? n * 1000 : parseDuration(v);
  };

  const out: StrongWorkout[] = [];
  const seen = new Set<string>();
  let current: StrongWorkout | null = null;
  let currentKey = "";
  for (let i = 1; i < rows.length; i++) {
    const r = rows[i];
    const line = i + 1;
    const exercise = (at(r, ci.exercise) ?? "").trim().replace(/\s+/g, " ");
    if (!exercise && !(at(r, ci.date) ?? "").trim()) continue; // stray blank-ish row
    const startedAt = parseLocalDate(at(r, ci.date));
    if (startedAt === null) throw new StrongImportError(`Row ${line}: invalid date "${(at(r, ci.date) ?? "").trim()}".`);
    if (!exercise) continue;
    const name = (at(r, ci.workout) ?? "").trim().replace(/\s+/g, " ").slice(0, 120) || "Workout";
    const key = workoutFingerprint(startedAt, name);
    if (!current || key !== currentKey) {
      const dur = workoutDurationMs(at(r, ci.workoutDuration));
      current = {
        startedAt,
        endedAt: startedAt + (dur ?? 0),
        name,
        notes: unguard((at(r, ci.workoutNotes) ?? "").trim()),
        rows: [],
        duplicateInFile: seen.has(key),
      };
      currentKey = key;
      seen.add(key);
      out.push(current);
    } else if (!current.notes) {
      current.notes = unguard((at(r, ci.workoutNotes) ?? "").trim());
    }
    const rpe = parseNumber(at(r, ci.rpe));
    let distance = parseNumber(at(r, distCol));
    if (distance !== null && distSrc === "ft") distance = round(distance / 5280, 3);
    if (distance !== null && distance <= 0) distance = null; // 0 = no distance
    current.rows.push({
      line,
      setType: parseSetType(at(r, ci.order)),
      exercise,
      weight: parseNumber(at(r, weightCol)),
      weightUnit,
      reps: parseNumber(at(r, ci.reps)),
      distance,
      distanceUnit: distance === null ? null : distSrc === "ft" ? "mi" : distSrc,
      seconds: parseNumber(at(r, ci.seconds)),
      note: unguard((at(r, ci.notes) ?? "").trim()),
      exerciseNote: unguard((at(r, ci.exerciseNotes) ?? "").trim()),
      group: (at(r, ci.group) ?? "").trim(),
      rpe: rpe !== null && rpe >= 0 && rpe <= 10 ? rpe : null,
      rir: rirFrom(at(r, ci.rir), at(r, ci.rpe)),
    });
  }
  if (!out.length) throw new StrongImportError("No workouts were found in this file.");
  return out;
}

/** Seconds-only -> duration; any distance -> distance; otherwise weight & reps. */
export function detectType(rows: Pick<StrongRow, "reps" | "distance" | "seconds">[]): ExerciseType {
  const pos = (n: number | null) => n !== null && n > 0;
  if (rows.some((r) => pos(r.distance))) return "distance";
  if (rows.some((r) => pos(r.seconds)) && !rows.some((r) => pos(r.reps))) return "duration";
  return "weight_reps";
}

// ---- import ------------------------------------------------------------------------

export interface StrongImportSummary {
  workouts: number;
  sets: number;
  duplicates: number;
  customExercises: number;
}

export function formatImportSummary(s: StrongImportSummary): string {
  const n = (c: number, one: string, many = `${one}s`) => `${c} ${c === 1 ? one : many}`;
  return `Imported ${n(s.workouts, "workout")} (${n(s.sets, "set")}), skipped ${n(s.duplicates, "duplicate")}, added ${n(
    s.customExercises,
    "custom exercise",
  )}`;
}

const alive = <T extends { deletedAt: number | null }>(r: T) => r.deletedAt === null;

/**
 * Import a Strong CSV. Everything is validated first, then written in one transaction (all or
 * nothing). Existing workouts are never changed; duplicates (same start second + name) are skipped.
 */
export async function importStrongCsv(
  text: string,
  filename: string | null = null,
  d: SwoleDB = db,
  now = Date.now(),
): Promise<StrongImportSummary> {
  const parsed = parseStrongCsv(text);
  const settings = await ensureSettings(d);

  return d.transaction(
    "rw",
    [d.workout, d.workoutExercise, d.workoutSet, d.exercise, d.exerciseAlias, d.importRun, d.settings],
    async () => {
      const existing = new Set(
        (await d.workout.filter(alive).toArray()).map((w) => workoutFingerprint(w.startedAt, w.name)),
      );

      // name -> exercise: live non-archived first, then archived; oldest wins; aliases fill gaps.
      const all = (await d.exercise.filter(alive).toArray()).sort(
        (a, b) => Number(a.archived) - Number(b.archived) || a.createdAt - b.createdAt,
      );
      const byName = new Map<string, Exercise>();
      for (const e of all) if (!byName.has(normalizeName(e.name))) byName.set(normalizeName(e.name), e);
      const byId = new Map(all.map((e) => [e.id, e]));
      for (const a of (await d.exerciseAlias.filter(alive).toArray()).sort((x, y) => x.createdAt - y.createdAt)) {
        const e = byId.get(a.exerciseId);
        const k = normalizeName(a.alias);
        if (e && k && !byName.has(k)) byName.set(k, e);
      }

      // Per-exercise-name evidence across the whole file decides the type of new exercises.
      const evidence = new Map<string, StrongRow[]>();
      for (const w of parsed)
        for (const r of w.rows) {
          const k = normalizeName(r.exercise);
          const list = evidence.get(k);
          if (list) list.push(r);
          else evidence.set(k, [r]);
        }

      const newExercises: Exercise[] = [];
      const addNew = (name: string, type: ExerciseType, rows: StrongRow[], base: Exercise | null): Exercise => {
        const row = newRow<Omit<Exercise, "id" | "userId" | "createdAt" | "updatedAt" | "deletedAt">>(
          {
            name: name.slice(0, 120),
            type,
            category: base?.category ?? "strength",
            level: null,
            force: null,
            mechanic: null,
            equipmentId: base?.equipmentId ?? null,
            primaryMuscleIds: base ? [...base.primaryMuscleIds] : [],
            secondaryMuscleIds: base ? [...base.secondaryMuscleIds] : [],
            instructions: [],
            source: "custom",
            seedId: null,
            archived: false,
            userModified: true,
            formVideoUrl: null,
            formImageUrl: null,
            trackRir: rows.some((r) => r.rir !== null),
          },
          now,
        ) as Exercise;
        newExercises.push(row);
        return row;
      };

      const createdKeys = new Set<string>(); // names created by this import (already typed from the evidence)
      const variantByKey = new Map<string, Exercise>(); // exercise name -> variant, decided once per file
      const pos = (n: number | null) => n !== null && n > 0;
      const covers = (type: ExerciseType, needs: Set<string>) => {
        const f = new Set<string>(fieldsFor(type));
        return [...needs].every((x) => f.has(x));
      };
      const SUFFIX: Partial<Record<ExerciseType, string>> = {
        duration: " (timed)",
        distance: " (distance)",
        weight_reps: " (weighted)",
      };

      /**
       * `base` is an existing exercise that cannot store a value the file recorded. Its type must not
       * change, so link a separate custom variant of the type detectType picks from the same rows: a
       * UNIQUE compatible same-named one is reused (also from earlier imports), else a single numbered
       * fallback from an earlier import, else a new one (numbered when the name is taken).
       */
      const variantFor = (base: Exercise, key: string, rows: StrongRow[], needs: Set<string>): Exercise => {
        const done = variantByKey.get(key);
        if (done) return done;
        const type = detectType(rows);
        const suffix = SUFFIX[type];
        if (!suffix || !covers(type, needs)) return base; // no better home for the data: keep as is
        const stem = base.name.slice(0, 120 - suffix.length - 4);
        const vName = `${base.name.slice(0, 120 - suffix.length)}${suffix}`;
        const vKey = normalizeName(vName);
        const pool = [...all.filter((x) => !x.archived), ...newExercises];
        const ok = (x: Exercise) => covers(x.type, needs);
        const same = pool.filter((x) => normalizeName(x.name) === vKey && ok(x));
        let pick: Exercise | undefined = same.length === 1 ? same[0] : undefined;
        if (!pick) {
          const numPrefix = normalizeName(`${stem}${suffix}`);
          const earlier = pool.filter(
            (x) =>
              x.source === "custom" &&
              ok(x) &&
              x.type === type &&
              x.equipmentId === base.equipmentId &&
              normalizeName(x.name).startsWith(`${numPrefix} `) &&
              /^\d+$/.test(normalizeName(x.name).slice(numPrefix.length + 1)),
          );
          if (earlier.length === 1) pick = earlier[0];
        }
        if (!pick) {
          let name = vName;
          const taken = new Set([...all.map((x) => normalizeName(x.name)), ...byName.keys(), ...pool.map((x) => normalizeName(x.name))]);
          for (let n = 2; taken.has(normalizeName(name)); n++) name = `${stem}${suffix} ${n}`;
          pick = addNew(name, type, rows, base);
        }
        variantByKey.set(key, pick);
        return pick;
      };

      const resolve = (name: string): Exercise => {
        const k = normalizeName(name);
        const hit = byName.get(k);
        const rows = evidence.get(k) ?? [];
        if (hit) {
          if (createdKeys.has(k)) return hit;
          // Values the file recorded (0 / blank = nothing recorded) that this exercise cannot store.
          const needs = new Set<string>();
          if (rows.some((r) => pos(r.seconds))) needs.add("seconds");
          if (rows.some((r) => pos(r.distance))) needs.add("distance");
          if (rows.some((r) => pos(r.weight))) needs.add("weight");
          return covers(hit.type, needs) ? hit : variantFor(hit, k, rows, needs);
        }
        const row = addNew(name, detectType(rows), rows, null);
        createdKeys.add(k);
        byName.set(k, row);
        return row;
      };

      const workoutRows: Workout[] = [];
      const weRows: WorkoutExercise[] = [];
      const setRows: WorkoutSet[] = [];
      let duplicates = 0;
      for (const sw of parsed) {
        const fp = workoutFingerprint(sw.startedAt, sw.name);
        if (sw.duplicateInFile || existing.has(fp)) {
          duplicates++;
          continue;
        }
        existing.add(fp);
        const w = newRow<Omit<Workout, "id" | "userId" | "createdAt" | "updatedAt" | "deletedAt">>(
          { name: sw.name, startedAt: sw.startedAt, endedAt: sw.endedAt, notes: sw.notes, source: "strong_import" },
          now,
        ) as Workout;
        workoutRows.push(w);

        // Exercise blocks in CSV order (first appearance).
        const order: string[] = [];
        const byEx = new Map<string, StrongRow[]>();
        for (const r of sw.rows) {
          const k = normalizeName(r.exercise);
          let list = byEx.get(k);
          if (!list) {
            list = [];
            byEx.set(k, list);
            order.push(r.exercise);
          }
          list.push(r);
        }

        // Superset groups: maximal runs of consecutive blocks sharing a non-empty Group, 2+ exercises.
        const groups = order.map((n) => byEx.get(normalizeName(n))![0].group);
        const supersetOf: (number | null)[] = order.map(() => null);
        let nextGroup = 1;
        for (let start = 0; start < order.length; ) {
          let end = start + 1;
          while (groups[start] && end < order.length && groups[end] === groups[start]) end++;
          if (groups[start] && end - start >= 2) {
            for (let j = start; j < end; j++) supersetOf[j] = nextGroup;
            nextGroup++;
          }
          start = end;
        }

        for (const [ei, exName] of order.entries()) {
          const ex = resolve(exName);
          const rows = byEx.get(normalizeName(exName))!;
          const we = newRow<Omit<WorkoutExercise, "id" | "userId" | "createdAt" | "updatedAt" | "deletedAt">>(
            {
              workoutId: w.id,
              exerciseId: ex.id,
              order: ei,
              supersetGroup: supersetOf[ei],
              notes: rows.find((r) => r.exerciseNote)?.exerciseNote ?? "",
              targetSets: null,
              targetReps: null,
              targetRir: null,
            },
            now,
          ) as WorkoutExercise;
          weRows.push(we);
          const used = new Set<string>(fieldsFor(ex.type));
          for (const [si, r] of rows.entries()) {
            setRows.push(
              newRow<Omit<WorkoutSet, "id" | "userId" | "createdAt" | "updatedAt" | "deletedAt">>(
                {
                  workoutExerciseId: we.id,
                  order: si,
                  setType: r.setType,
                  weight: used.has("weight") ? convertWeight(r.weight, r.weightUnit, settings.weightUnit) : null,
                  weightUnit: settings.weightUnit,
                  reps: used.has("reps") ? r.reps : null,
                  seconds: used.has("seconds") ? r.seconds : null,
                  distance: used.has("distance") ? r.distance : null,
                  distanceUnit: used.has("distance") && r.distance !== null ? r.distanceUnit : null,
                  rpe: r.rpe,
                  rir: r.rir,
                  completedAt: sw.startedAt,
                  note: r.note,
                },
                now,
              ) as WorkoutSet,
            );
          }
        }
      }

      await d.exercise.bulkAdd(newExercises);
      await d.workout.bulkAdd(workoutRows);
      await d.workoutExercise.bulkAdd(weRows);
      await d.workoutSet.bulkAdd(setRows);

      const summary: StrongImportSummary = {
        workouts: workoutRows.length,
        sets: setRows.length,
        duplicates,
        customExercises: newExercises.length,
      };
      await d.importRun.add(
        newRow<Omit<ImportRun, "id" | "userId" | "createdAt" | "updatedAt" | "deletedAt">>(
          {
            kind: "strong_csv",
            filename,
            status: "done",
            rowCount: parsed.reduce((n, w) => n + w.rows.length, 0),
            summary: formatImportSummary(summary),
          },
          now,
        ) as ImportRun,
      );
      return summary;
    },
  );
}
