import { db, ensureSettings, newRow, type SwoleDB } from "./db";
import { normalizeName } from "./exercises";
import { fieldsFor } from "./workoutLogic";
import type {
  Exercise,
  ExerciseType,
  ImportRun,
  SetType,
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

/** Set Order cell -> set type: W warm-up, D drop, F failure, anything else (numbers) normal. */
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
  weight: number | null;
  reps: number | null;
  distance: number | null;
  seconds: number | null;
  note: string;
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

const COLUMNS = {
  date: "date",
  workout: "workout name",
  duration: "duration",
  exercise: "exercise name",
  order: "set order",
  weight: "weight",
  reps: "reps",
  distance: "distance",
  seconds: "seconds",
  notes: "notes",
  workoutNotes: "workout notes",
  rpe: "rpe",
  rir: "rir",
} as const;

export const workoutFingerprint = (startedAt: number, name: string) =>
  `${Math.floor(startedAt / 1000)}|${normalizeName(name)}`;

/**
 * Parse Strong's CSV (comma or semicolon, optional BOM) into workouts. Consecutive rows with the same
 * Date + Workout Name form one workout; the same pair re-appearing later is flagged as a duplicate.
 */
export function parseStrongCsv(input: string): StrongWorkout[] {
  const text = input.replace(/^﻿/, "");
  if (!text.trim()) throw new StrongImportError("The file is empty.");
  const rows = parseCsvRows(text, detectDelimiter(text));
  const header = rows[0].map((h) => h.trim().replace(/^﻿/, "").toLowerCase());
  const col = (name: string) => header.indexOf(name);
  const missing = [COLUMNS.date, COLUMNS.workout, COLUMNS.exercise].filter((c) => col(c) < 0);
  if (missing.length)
    throw new StrongImportError(`This doesn't look like a Strong export (missing column: ${missing.join(", ")}).`);
  const at = (r: string[], name: string) => {
    const i = col(name);
    return i < 0 ? undefined : r[i];
  };

  const out: StrongWorkout[] = [];
  const seen = new Set<string>();
  let current: StrongWorkout | null = null;
  let currentKey = "";
  for (let i = 1; i < rows.length; i++) {
    const r = rows[i];
    const line = i + 1;
    const exercise = (at(r, COLUMNS.exercise) ?? "").trim().replace(/\s+/g, " ");
    if (!exercise && !(at(r, COLUMNS.date) ?? "").trim()) continue; // stray blank-ish row
    const startedAt = parseLocalDate(at(r, COLUMNS.date));
    if (startedAt === null) throw new StrongImportError(`Row ${line}: invalid date "${(at(r, COLUMNS.date) ?? "").trim()}".`);
    if (!exercise) continue;
    const name = (at(r, COLUMNS.workout) ?? "").trim().replace(/\s+/g, " ").slice(0, 120) || "Workout";
    const key = workoutFingerprint(startedAt, name);
    if (!current || key !== currentKey) {
      const dur = parseDuration(at(r, COLUMNS.duration));
      current = {
        startedAt,
        endedAt: startedAt + (dur ?? 0),
        name,
        notes: unguard((at(r, COLUMNS.workoutNotes) ?? "").trim()),
        rows: [],
        duplicateInFile: seen.has(key),
      };
      currentKey = key;
      seen.add(key);
      out.push(current);
    } else if (!current.notes) {
      current.notes = unguard((at(r, COLUMNS.workoutNotes) ?? "").trim());
    }
    const rpe = parseNumber(at(r, COLUMNS.rpe));
    current.rows.push({
      line,
      setType: parseSetType(at(r, COLUMNS.order)),
      exercise,
      weight: parseNumber(at(r, COLUMNS.weight)),
      reps: parseNumber(at(r, COLUMNS.reps)),
      distance: parseNumber(at(r, COLUMNS.distance)),
      seconds: parseNumber(at(r, COLUMNS.seconds)),
      note: unguard((at(r, COLUMNS.notes) ?? "").trim()),
      rpe: rpe !== null && rpe >= 0 && rpe <= 10 ? rpe : null,
      rir: rirFrom(at(r, COLUMNS.rir), at(r, COLUMNS.rpe)),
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
          evidence.set(k, [...(evidence.get(k) ?? []), r]);
        }

      let customExercises = 0;
      const resolve = async (name: string): Promise<Exercise> => {
        const k = normalizeName(name);
        const hit = byName.get(k);
        if (hit) return hit;
        const rows = evidence.get(k) ?? [];
        const row = newRow<Omit<Exercise, "id" | "userId" | "createdAt" | "updatedAt" | "deletedAt">>(
          {
            name: name.slice(0, 120),
            type: detectType(rows),
            category: "strength",
            level: null,
            force: null,
            mechanic: null,
            equipmentId: null,
            primaryMuscleIds: [],
            secondaryMuscleIds: [],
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
        await d.exercise.add(row);
        byName.set(k, row);
        customExercises++;
        return row;
      };

      let workouts = 0;
      let sets = 0;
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
        await d.workout.add(w);

        const order: string[] = [];
        const byEx = new Map<string, StrongRow[]>();
        for (const r of sw.rows) {
          const k = normalizeName(r.exercise);
          if (!byEx.has(k)) {
            byEx.set(k, []);
            order.push(r.exercise);
          }
          byEx.get(k)!.push(r);
        }
        const setRows: WorkoutSet[] = [];
        for (const [ei, exName] of order.entries()) {
          const ex = await resolve(exName);
          const we = newRow<Omit<WorkoutExercise, "id" | "userId" | "createdAt" | "updatedAt" | "deletedAt">>(
            {
              workoutId: w.id,
              exerciseId: ex.id,
              order: ei,
              supersetGroup: null,
              notes: "",
              targetSets: null,
              targetReps: null,
              targetRir: null,
            },
            now,
          ) as WorkoutExercise;
          await d.workoutExercise.add(we);
          const used = new Set<string>(fieldsFor(ex.type));
          for (const [si, r] of byEx.get(normalizeName(exName))!.entries()) {
            setRows.push(
              newRow<Omit<WorkoutSet, "id" | "userId" | "createdAt" | "updatedAt" | "deletedAt">>(
                {
                  workoutExerciseId: we.id,
                  order: si,
                  setType: r.setType,
                  weight: used.has("weight") ? r.weight : null,
                  weightUnit: settings.weightUnit,
                  reps: used.has("reps") ? r.reps : null,
                  seconds: used.has("seconds") ? r.seconds : null,
                  distance: used.has("distance") ? r.distance : null,
                  distanceUnit: null,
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
        await d.workoutSet.bulkAdd(setRows);
        workouts++;
        sets += setRows.length;
      }

      const summary: StrongImportSummary = { workouts, sets, duplicates, customExercises };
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
