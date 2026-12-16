import type { Table } from "dexie";
import { db, ensureSettings, LOCAL_USER_ID, type SwoleDB } from "./db";
import type { Equipment, Exercise, ExerciseType, Muscle, SyncFields } from "./types";

/** Bump when public/seed/*.json changes so devices re-run the (non-clobbering) upsert. */
export const SEED_VERSION = 2;
const META_KEY = "seedVersion";

export interface SeedExercise {
  id: string;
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
}
export interface SeedNamed {
  id: string;
  name: string;
}
export interface SeedData {
  exercises: SeedExercise[];
  equipment: SeedNamed[];
  muscles: SeedNamed[];
}

export interface SeedManifest {
  version: number;
  counts: { exercises: number; equipment: number; muscles: number };
}

/** Throws unless the payload matches the manifest for the SEED_VERSION this code expects. */
export function verifySeedPayload(manifest: unknown, data: SeedData): void {
  const m = manifest as Partial<SeedManifest> | null;
  if (!m || m.version !== SEED_VERSION) {
    throw new Error(`Seed data is out of date (expected version ${SEED_VERSION}, got ${String(m?.version)}).`);
  }
  for (const k of ["exercises", "equipment", "muscles"] as const) {
    if (!Array.isArray(data[k]) || data[k].length !== m.counts?.[k] || data[k].length === 0) {
      throw new Error(`Seed data for ${k} does not match the expected version ${SEED_VERSION}.`);
    }
  }
}

export async function fetchSeedData(): Promise<SeedData> {
  const get = async <T>(f: string): Promise<T> => {
    const r = await fetch(`/seed/${f}.json?v=${SEED_VERSION}`);
    if (!r.ok) throw new Error(`Failed to load seed ${f}: ${r.status}`);
    return r.json() as Promise<T>;
  };
  const [manifest, exercises, equipment, muscles] = await Promise.all([
    get<SeedManifest>("manifest"),
    get<SeedExercise[]>("exercises"),
    get<SeedNamed[]>("equipment"),
    get<SeedNamed[]>("muscles"),
  ]);
  const data = { exercises, equipment, muscles };
  verifySeedPayload(manifest, data);
  return data;
}

/** A row the user has touched (edited, archived, soft-deleted) or created themselves. */
export function isUserOwned(row: (SyncFields & { source: string; userModified?: boolean }) | undefined): boolean {
  return !!row && (row.source === "custom" || row.userModified === true || row.deletedAt !== null);
}

async function upsertSeedRows<T extends SyncFields & { source: "seed" | "custom"; userModified: boolean }>(
  table: Table<T, string>,
  build: (now: number) => T[],
  now: number,
): Promise<void> {
  const incoming = build(now);
  const existing = await table.bulkGet(incoming.map((r) => r.id));
  const out: T[] = [];
  incoming.forEach((row, i) => {
    const old = existing[i];
    if (isUserOwned(old)) return;
    // Refresh untouched seed rows in place, keeping their original timestamps.
    out.push(old ? { ...row, createdAt: old.createdAt, updatedAt: old.updatedAt } : row);
  });
  await table.bulkPut(out);
}

/**
 * Idempotent, non-clobbering seed. Returns true if it did any work.
 * Skips instantly when this device already seeded SEED_VERSION.
 */
export async function seedIfNeeded(
  database: SwoleDB = db,
  load: () => Promise<SeedData> = fetchSeedData,
): Promise<boolean> {
  await ensureSettings(database);
  if (((await database.meta.get(META_KEY))?.value as number | undefined) === SEED_VERSION) return false;
  const data = await load();
  await database.transaction(
    "rw",
    [database.exercise, database.equipment, database.muscle, database.meta],
    async () => {
      if (((await database.meta.get(META_KEY))?.value as number | undefined) === SEED_VERSION) return;
      await applySeedRows(database, data);
      await database.meta.put({ key: META_KEY, value: SEED_VERSION });
    },
  );
  return true;
}

/** Non-clobbering upsert of seed rows. Must run inside a rw transaction covering exercise/equipment/muscle. */
export async function applySeedRows(database: SwoleDB, data: SeedData): Promise<void> {
  const now = Date.now();
  const base = { userId: LOCAL_USER_ID, deletedAt: null, source: "seed" as const, userModified: false };
  await upsertSeedRows<Equipment>(
    database.equipment,
    (t) => data.equipment.map((e) => ({ ...base, ...e, createdAt: t, updatedAt: t })),
    now,
  );
  await upsertSeedRows<Muscle>(
    database.muscle,
    (t) => data.muscles.map((m) => ({ ...base, ...m, createdAt: t, updatedAt: t })),
    now,
  );
  await upsertSeedRows<Exercise>(
    database.exercise,
    (t) =>
      data.exercises.map((e) => ({
        ...base,
        ...e,
        seedId: e.id.replace(/^seed:/, ""),
        archived: false,
        formVideoUrl: null,
        formImageUrl: null,
        trackRir: false,
        createdAt: t,
        updatedAt: t,
      })),
    now,
  );
}

let inflight: Promise<boolean> | null = null;

/** Shared, de-duplicated seed run for the app's real database (safe under React strict mode). */
export function ensureSeeded(): Promise<boolean> {
  inflight ??= seedIfNeeded().catch((e) => {
    inflight = null; // allow retry
    throw e;
  });
  return inflight;
}
