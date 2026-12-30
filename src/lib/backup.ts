import type { Table } from "dexie";
import { db, LOCAL_USER_ID, type SwoleDB } from "./db";
import { isValidRir } from "./workoutLogic";
import { applySeedRows, fetchSeedData, isUserOwned, seedIfNeeded, SEED_VERSION, type SeedData } from "./seed";

export const BACKUP_FORMAT = "swole-backup";
export const BACKUP_VERSION = 1;
// Note: AI Coach chat threads (coachThread/coachMessage) are intentionally NOT part of backups:
// they are large, regenerable conversations that may contain personal notes. Saved templates
// (routine/routineExercise) ARE backed up, including their reps/RIR targets.
// Consequence: Replace restore ("delete everything on this device") also deletes the local chats and
// the active-chat pointer, so an old conversation can never be sent alongside restored training data.
// Merge leaves chats untouched.

/** Every Dexie table that holds user data (the local-only `meta` table is excluded). */
export const BACKUP_TABLES = [
  "exercise",
  "equipment",
  "muscle",
  "exerciseAlias",
  "workout",
  "workoutExercise",
  "workoutSet",
  "routine",
  "routineExercise",
  "bodyMetric",
  "importRun",
  "settings",
] as const;
export type BackupTable = (typeof BACKUP_TABLES)[number];
/**
 * Tables that older backup files may not contain at all (the Bodyweight log was added later). A
 * missing table is treated as "no rows" and is left untouched on restore (never cleared), so
 * restoring an older backup can't wipe bodyweight entries that exist on this device.
 */
const OPTIONAL_TABLES: readonly BackupTable[] = ["bodyMetric"];
/** Tables that also hold unmodified seed rows (omitted from backups, re-seeded on restore). */
const SEEDED: readonly BackupTable[] = ["exercise", "equipment", "muscle"];

type Row = Record<string, unknown> & { id: string; userId: string; updatedAt: number; deletedAt: number | null };

export interface Backup {
  format: typeof BACKUP_FORMAT;
  version: number;
  exportedAt: string;
  appSchemaVersion: number;
  userId: string;
  counts: Record<BackupTable, number>;
  tables: Record<BackupTable, Row[]>;
}

// ---- field checkers (never trust types) ----------------------------------------
type Check = (v: unknown) => boolean;
const str: Check = (v) => typeof v === "string";
const num: Check = (v) => typeof v === "number" && Number.isFinite(v);
const nnum: Check = (v) => v === null || num(v);
const bool: Check = (v) => typeof v === "boolean";
const strArr: Check = (v) => Array.isArray(v) && v.every(str);
const oneOf =
  (...o: string[]): Check =>
  (v) =>
    typeof v === "string" && o.includes(v);
const nOneOf =
  (...o: string[]): Check =>
  (v) =>
    v === null || oneOf(...o)(v);

const SYNC = { id: str, userId: str, createdAt: num, updatedAt: num, deletedAt: nnum };
const named = { name: str, source: oneOf("seed", "custom"), userModified: bool };

const SPECS: Record<BackupTable, Record<string, Check>> = {
  exercise: {
    ...SYNC,
    name: str,
    type: oneOf("weight_reps", "bodyweight_reps", "assisted_bodyweight", "duration", "distance"),
    category: str,
    level: (v) => v === null || str(v),
    force: (v) => v === null || str(v),
    mechanic: (v) => v === null || str(v),
    equipmentId: (v) => v === null || str(v),
    primaryMuscleIds: strArr,
    secondaryMuscleIds: strArr,
    instructions: strArr,
    source: oneOf("seed", "custom"),
    seedId: (v) => v === null || str(v),
    archived: bool,
    userModified: bool,
    formVideoUrl: (v) => v === null || str(v),
    formImageUrl: (v) => v === null || str(v),
    trackRir: bool,
  },
  equipment: { ...SYNC, ...named },
  muscle: { ...SYNC, ...named },
  exerciseAlias: { ...SYNC, exerciseId: str, alias: str },
  workout: { ...SYNC, name: str, startedAt: num, endedAt: nnum, notes: str, source: oneOf("app", "strong_import") },
  workoutExercise: {
    ...SYNC,
    workoutId: str,
    exerciseId: str,
    order: num,
    supersetGroup: nnum,
    notes: str,
    targetSets: nnum,
    targetReps: (v) => v === null || str(v),
    targetRir: (v) => v === null || (num(v) && Number.isInteger(v) && (v as number) >= 0 && (v as number) <= 5),
  },
  workoutSet: {
    ...SYNC,
    workoutExerciseId: str,
    order: num,
    setType: oneOf("normal", "warmup", "drop", "failure"),
    weight: nnum,
    weightUnit: oneOf("lbs", "kg"),
    reps: nnum,
    seconds: nnum,
    distance: nnum,
    distanceUnit: nOneOf("mi", "km", "m"),
    rpe: nnum,
    rir: (v) => v === null || isValidRir(v),
    completedAt: nnum,
    note: str,
  },
  routine: { ...SYNC, name: str, notes: str, sourceKey: (v) => v === null || str(v) },
  routineExercise: {
    ...SYNC,
    routineId: str,
    exerciseId: str,
    order: num,
    supersetGroup: nnum,
    targetSets: nnum,
    targetReps: (v) => v === null || str(v),
    targetRir: (v) => v === null || (num(v) && Number.isInteger(v) && (v as number) >= 0 && (v as number) <= 5),
    notes: str,
  },
  bodyMetric: { ...SYNC, metric: str, value: num, unit: str, measuredAt: num },
  importRun: {
    ...SYNC,
    kind: str,
    filename: (v) => v === null || str(v),
    status: oneOf("pending", "done", "failed"),
    rowCount: num,
    summary: str,
  },
  settings: { ...SYNC, weightUnit: oneOf("lbs", "kg"), restTimerSeconds: num, theme: oneOf("dark"), trackRir: bool, restTimerEnabled: bool },
};

/** Fields added after backup version 1 shipped: old backups lack them and get these defaults. */
const DEFAULTS: Partial<Record<BackupTable, Record<string, unknown>>> = {
  exercise: { formVideoUrl: null, formImageUrl: null, trackRir: false },
  workoutSet: { rir: null },
  // Added with Dexie v6; older backups simply lack them.
  workoutExercise: { targetSets: null, targetReps: null, targetRir: null },
  routine: { sourceKey: null },
  // Optional settings flags: older backups lack them and default to off.
  settings: { trackRir: false, restTimerEnabled: false },
  routineExercise: { targetReps: null, targetRir: null },
};

const isObj = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

export interface ValidationResult {
  ok: boolean;
  errors: string[];
}

const MAX_ERRORS = 20;

export function validateBackup(obj: unknown, currentSchemaVersion: number = db.verno): ValidationResult {
  const errors: string[] = [];
  const err = (m: string) => {
    if (errors.length < MAX_ERRORS) errors.push(m);
    else if (errors.length === MAX_ERRORS) errors.push("...and more errors");
  };
  if (!isObj(obj)) return { ok: false, errors: ["Not a Swole backup (expected a JSON object)."] };
  if (obj.format !== BACKUP_FORMAT) {
    return { ok: false, errors: [`Not a Swole backup file (format must be "${BACKUP_FORMAT}").`] };
  }
  if (typeof obj.version !== "number" || !Number.isInteger(obj.version) || obj.version < 1) {
    return { ok: false, errors: ["Invalid backup version."] };
  }
  if (obj.version > BACKUP_VERSION) {
    return {
      ok: false,
      errors: [
        `This backup was made by a newer version of Swole (backup version ${obj.version}; this app supports up to ${BACKUP_VERSION}). Update the app and try again.`,
      ],
    };
  }
  if (typeof obj.exportedAt !== "string" || Number.isNaN(Date.parse(obj.exportedAt))) err("exportedAt must be a date string.");
  if (typeof obj.appSchemaVersion !== "number" || !Number.isInteger(obj.appSchemaVersion) || obj.appSchemaVersion < 1) {
    err("appSchemaVersion must be a positive integer.");
  } else if (obj.appSchemaVersion > Math.round(currentSchemaVersion)) {
    err(`Backup uses a newer database schema (${obj.appSchemaVersion} > ${Math.round(currentSchemaVersion)}). Update the app.`);
  }
  if (typeof obj.userId !== "string" || !obj.userId) err("userId must be a non-empty string.");
  else if (obj.userId !== LOCAL_USER_ID) err(`Backup belongs to a different user ("${obj.userId}"); it cannot be restored here.`);
  if (hasForbiddenKey(obj)) err("Backup contains forbidden keys (__proto__, constructor, prototype).");
  if (!isObj(obj.counts)) err("counts is missing.");
  if (!isObj(obj.tables)) {
    err("tables is missing.");
    return { ok: false, errors };
  }
  const tables = obj.tables;
  for (const t of BACKUP_TABLES) {
    const rows = tables[t];
    if (rows === undefined && OPTIONAL_TABLES.includes(t)) continue;
    if (!Array.isArray(rows)) {
      err(`tables.${t} is missing or not an array.`);
      continue;
    }
    if (isObj(obj.counts) && !(obj.counts[t] === undefined && OPTIONAL_TABLES.includes(t)) && obj.counts[t] !== rows.length) {
      err(`counts.${t} (${String(obj.counts[t])}) does not match ${rows.length} rows; file may be truncated.`);
    }
    const spec = SPECS[t];
    const seen = new Set<string>();
    rows.forEach((row, i) => {
      if (!isObj(row)) return err(`${t}[${i}] is not an object.`);
      for (const [k, check] of Object.entries(spec)) {
        if (!(k in row) && DEFAULTS[t] && k in DEFAULTS[t]!) continue;
        if (!(k in row) || !check(row[k])) err(`${t}[${i}].${k} is missing or invalid.`);
      }
      if (typeof row.id === "string") {
        if (row.userId !== LOCAL_USER_ID) err(`${t}[${i}] belongs to a different user ("${String(row.userId)}").`);
        if (seen.has(row.id)) err(`${t}[${i}] has duplicate id "${row.id}".`);
        seen.add(row.id);
        if (t === "settings" && row.id !== row.userId) err(`settings[${i}].id must equal userId.`);
      }
    });
  }
  return { ok: errors.length === 0, errors };
}

const FORBIDDEN_KEYS = new Set(["__proto__", "constructor", "prototype"]);
function hasForbiddenKey(v: unknown, depth = 0): boolean {
  if (depth > 6 || typeof v !== "object" || v === null) return false;
  if (Array.isArray(v)) return v.some((x) => hasForbiddenKey(x, depth + 1));
  return Object.keys(v).some((k) => FORBIDDEN_KEYS.has(k) || hasForbiddenKey((v as Record<string, unknown>)[k], depth + 1));
}

const isActiveWorkout = (w: { endedAt?: unknown; deletedAt?: unknown }) => w.endedAt === null && w.deletedAt === null;
const ONE_ACTIVE_MSG = "The backup would leave more than one workout in progress. Finish or discard the extra workout and export again.";

function pick(table: BackupTable, row: Record<string, unknown>): Row {
  const out: Record<string, unknown> = {};
  for (const k of Object.keys(SPECS[table])) out[k] = row[k] === undefined ? DEFAULTS[table]?.[k] : row[k];
  return out as Row;
}

// ---- export ------------------------------------------------------------------------
export async function exportBackup(database: SwoleDB = db, now: number = Date.now()): Promise<Backup> {
  const tableObjs = BACKUP_TABLES.map((t) => database.table(t));
  const data = await database.transaction("r", tableObjs, async () => {
    const out = {} as Record<BackupTable, Row[]>;
    for (const t of BACKUP_TABLES) {
      let rows = (await database.table(t).toArray()) as Row[];
      if (SEEDED.includes(t)) {
        rows = rows.filter((r) => isUserOwned(r as unknown as Parameters<typeof isUserOwned>[0]));
      }
      out[t] = rows.map((r) => pick(t, r));
    }
    return out;
  });
  const counts = {} as Record<BackupTable, number>;
  for (const t of BACKUP_TABLES) counts[t] = data[t].length;
  return {
    format: BACKUP_FORMAT,
    version: BACKUP_VERSION,
    exportedAt: new Date(now).toISOString(),
    appSchemaVersion: Math.round(database.verno),
    userId: LOCAL_USER_ID,
    counts,
    tables: data,
  };
}

// ---- restore -----------------------------------------------------------------------
export type RestoreMode = "replace" | "merge";
export type RestoreResult =
  | { ok: true; mode: RestoreMode; counts: Record<BackupTable, number>; applied: Record<BackupTable, number>; seedError?: string }
  | { ok: false; errors: string[] };

function incomingWins(table: BackupTable, existing: Row | undefined, incoming: Row): boolean {
  if (!existing) return true;
  if (SEEDED.includes(table)) {
    const eo = isUserOwned(existing as never);
    const io = isUserOwned(incoming as never);
    if (io && !eo) return true;
    if (!io && eo) return false;
  }
  if (incoming.updatedAt !== existing.updatedAt) return incoming.updatedAt > existing.updatedAt;
  return incoming.deletedAt !== null && existing.deletedAt === null; // tombstone wins ties
}

const META_RESET_ON_REPLACE = ["seedVersion", "restTimerEndsAt", "coachActiveThread"];

export async function restoreBackup(
  obj: unknown,
  opts: { mode: RestoreMode; database?: SwoleDB; loadSeed?: () => Promise<SeedData> },
): Promise<RestoreResult> {
  const database = opts.database ?? db;
  if (opts.mode !== "replace" && opts.mode !== "merge") return { ok: false, errors: ["Unknown restore mode."] };
  const v = validateBackup(obj, database.verno);
  if (!v.ok) return { ok: false, errors: v.errors };
  const backup = obj as Backup;
  if (opts.mode === "replace" && backup.tables.workout.filter(isActiveWorkout).length > 1) {
    return { ok: false, errors: [ONE_ACTIVE_MSG] };
  }
  // Load seed data BEFORE touching anything, so a failed fetch changes nothing.
  let seed: SeedData | null = null;
  if (opts.mode === "replace") {
    try {
      seed = await (opts.loadSeed ?? fetchSeedData)();
    } catch (e) {
      return {
        ok: false,
        errors: [
          `Could not load the built-in exercise data (${e instanceof Error ? e.message : String(e)}). Nothing was changed; check your connection and try again.`,
        ],
      };
    }
  }
  const rows = {} as Record<BackupTable, Row[]>;
  const present = (t: BackupTable) => Array.isArray(backup.tables[t]);
  for (const t of BACKUP_TABLES) rows[t] = (backup.tables[t] ?? []).map((r) => pick(t, r));
  const applied = {} as Record<BackupTable, number>;
  const tableObjs = BACKUP_TABLES.map((t) => database.table(t) as Table<Row, string>);

  try {
    await database.transaction("rw", [...tableObjs, database.coachThread, database.coachMessage, database.meta], async () => {
      if (opts.mode === "replace") {
        await database.coachThread.clear();
        await database.coachMessage.clear();
        for (const t of BACKUP_TABLES) {
          // Optional table absent from an older backup (or exported empty before bodyweight logging existed): keep what is on this device
          if (!present(t) || (t === "bodyMetric" && rows[t].length === 0)) {
            applied[t] = 0;
            continue;
          }
          await database.table(t).clear();
          await database.table(t).bulkPut(rows[t]);
          applied[t] = rows[t].length;
        }
        await database.meta.bulkDelete(META_RESET_ON_REPLACE);
        await applySeedRows(database, seed as SeedData);
        await database.meta.put({ key: "seedVersion", value: SEED_VERSION });
        return;
      }
      const isActive = (w: Row) => w.endedAt === null && w.deletedAt === null;
      const existingActive = await database.workout.filter((w) => w.endedAt === null && w.deletedAt === null).toArray();
      const incomingActive = rows.workout.filter(isActive);
      if (incomingActive.some((w) => !existingActive.some((e) => e.id === w.id)) && existingActive.length > 0) {
        throw new Error(
          "Both this device and the backup have a workout in progress. Finish or discard the current workout, then merge again.",
        );
      }
      for (const t of BACKUP_TABLES) {
        const table = database.table(t) as Table<Row, string>;
        const existing = await table.bulkGet(rows[t].map((r) => r.id));
        const raw = (backup.tables[t] ?? []) as unknown as Record<string, unknown>[];
        const wins = rows[t]
          .map((r, i) => {
            const ex = existing[i];
            if (ex && DEFAULTS[t]) {
              // Fields an older backup never had must not overwrite what this device has.
              for (const k of Object.keys(DEFAULTS[t]!)) {
                if (!(k in raw[i]) || raw[i][k] === undefined) (r as Record<string, unknown>)[k] = (ex as Record<string, unknown>)[k];
              }
            }
            return { r, ex };
          })
          .filter(({ r, ex }) => incomingWins(t, ex, r))
          .map(({ r }) => r);
        await table.bulkPut(wins);
        applied[t] = wins.length;
      }
      if ((await database.workout.filter(isActiveWorkout).count()) > 1) throw new Error(ONE_ACTIVE_MSG);
    });
  } catch (e) {
    return { ok: false, errors: [`Restore failed and nothing was changed: ${e instanceof Error ? e.message : String(e)}`] };
  }

  const result: RestoreResult = { ok: true, mode: opts.mode, counts: Object.fromEntries(BACKUP_TABLES.map((t) => [t, rows[t].length])) as Record<BackupTable, number>, applied };
  try {
    await seedIfNeeded(database, opts.loadSeed);
  } catch (e) {
    result.seedError = e instanceof Error ? e.message : String(e);
  }
  return result;
}

// ---- workouts CSV ------------------------------------------------------------------
export const CSV_HEADERS = [
  "Date",
  "Workout Name",
  "Duration",
  "Exercise Name",
  "Set Order",
  "Weight",
  "Reps",
  "Distance",
  "Seconds",
  "Notes",
  "Workout Notes",
  "RPE",
  "RIR",
] as const;

/** RFC 4180 quoting; text fields starting with = + - @ (or tab/CR) get a leading apostrophe. */
export function csvText(v: string): string {
  const safe = /^[=+\-@\t\r]/.test(v) ? `'${v}` : v;
  return /[",\r\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}
const csvNum = (v: number | null, empty = "0"): string => (v === null || !Number.isFinite(v) ? empty : String(v));
const p2 = (n: number) => String(n).padStart(2, "0");

export function formatCsvDate(ms: number): string {
  const d = new Date(ms);
  return `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())} ${p2(d.getHours())}:${p2(d.getMinutes())}:${p2(d.getSeconds())}`;
}
export function formatCsvDuration(ms: number): string {
  const mins = Math.max(0, Math.round(ms / 60000));
  return mins >= 60 ? `${Math.floor(mins / 60)}h ${mins % 60}m` : `${mins}m`;
}

export async function exportWorkoutsCsv(database: SwoleDB = db): Promise<string> {
  const [workouts, wes, sets, exercises] = await database.transaction(
    "r",
    [database.workout, database.workoutExercise, database.workoutSet, database.exercise],
    () =>
      Promise.all([
        database.workout.filter((w) => w.deletedAt === null && w.endedAt !== null).toArray(),
        database.workoutExercise.filter((x) => x.deletedAt === null).toArray(),
        database.workoutSet.filter((s) => s.deletedAt === null && s.completedAt !== null).toArray(),
        database.exercise.toArray(),
      ]),
  );
  const names = new Map(exercises.map((e) => [e.id, e.name]));
  const setsByWe = new Map<string, typeof sets>();
  for (const s of sets) setsByWe.set(s.workoutExerciseId, [...(setsByWe.get(s.workoutExerciseId) ?? []), s]);
  const wesByWorkout = new Map<string, typeof wes>();
  for (const x of wes) wesByWorkout.set(x.workoutId, [...(wesByWorkout.get(x.workoutId) ?? []), x]);

  const lines: string[] = [CSV_HEADERS.join(",")];
  for (const w of workouts.sort((a, b) => a.startedAt - b.startedAt || a.id.localeCompare(b.id))) {
    const duration = formatCsvDuration((w.endedAt as number) - w.startedAt);
    const exs = (wesByWorkout.get(w.id) ?? []).sort((a, b) => a.order - b.order || a.id.localeCompare(b.id));
    for (const x of exs) {
      const list = (setsByWe.get(x.id) ?? []).sort((a, b) => a.order - b.order || a.id.localeCompare(b.id));
      list.forEach((s, i) => {
        lines.push(
          [
            formatCsvDate(w.startedAt),
            csvText(w.name),
            duration,
            csvText(names.get(x.exerciseId) ?? "Unknown exercise"),
            String(i + 1),
            csvNum(s.weight),
            csvNum(s.reps),
            csvNum(s.distance),
            csvNum(s.seconds),
            csvText(s.note),
            csvText(w.notes),
            csvNum(s.rpe, ""),
            csvNum(s.rir, ""),
          ].join(","),
        );
      });
    }
  }
  return lines.join("\r\n") + "\r\n";
}

// ---- last backup bookkeeping + download --------------------------------------------
const LAST_BACKUP_KEY = "lastBackupAt";
const NUDGE_DISMISSED_KEY = "backupNudgeDismissedAt";
export const NUDGE_AFTER_MS = 7 * 24 * 3600 * 1000;

export async function getLastBackupAt(database: SwoleDB = db): Promise<number | null> {
  const v = (await database.meta.get(LAST_BACKUP_KEY))?.value;
  return typeof v === "number" && Number.isFinite(v) ? v : null;
}
export const setLastBackupAt = (at: number = Date.now(), database: SwoleDB = db) =>
  database.meta.put({ key: LAST_BACKUP_KEY, value: at });
export async function getNudgeDismissedAt(database: SwoleDB = db): Promise<number | null> {
  const v = (await database.meta.get(NUDGE_DISMISSED_KEY))?.value;
  return typeof v === "number" && Number.isFinite(v) ? v : null;
}
export const dismissBackupNudge = (at: number = Date.now(), database: SwoleDB = db) =>
  database.meta.put({ key: NUDGE_DISMISSED_KEY, value: at });

/** Pure decision: show the nudge when never backed up or stale, and not recently dismissed. */
export function shouldNudge(
  now: number,
  lastBackupAt: number | null,
  dismissedAt: number | null,
  finishedWorkouts: number,
): boolean {
  if (finishedWorkouts < 1) return false;
  if (dismissedAt !== null && now - dismissedAt < NUDGE_AFTER_MS) return false;
  return lastBackupAt === null || now - lastBackupAt > NUDGE_AFTER_MS;
}

export const localDateStamp = (ms: number = Date.now()): string => {
  const d = new Date(ms);
  return `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}`;
};

/** Offline-safe download via Blob + anchor. */
export function downloadFile(filename: string, content: string, mime: string): void {
  const url = URL.createObjectURL(new Blob([content], { type: mime }));
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
