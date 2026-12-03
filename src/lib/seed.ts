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

export async function fetchSeedData(): Promise<SeedData> {
  const get = async <T>(f: string): Promise<T> => {
    const r = await fetch(`/seed/${f}.json`);
    if (!r.ok) throw new Error(`Failed to load seed ${f}: ${r.status}`);
    return r.json() as Promise<T>;
  };
  const [exercises, equipment, muscles] = await Promise.all([
    get<SeedExercise[]>("exercises"),
    get<SeedNamed[]>("equipment"),
    get<SeedNamed[]>("muscles"),
  ]);
  return { exercises, equipment, muscles };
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
  const now = Date.now();
  const base = { userId: LOCAL_USER_ID, deletedAt: null, source: "seed" as const, userModified: false };

  await database.transaction(
    "rw",
    [database.exercise, database.equipment, database.muscle, database.meta],
    async () => {
      if (((await database.meta.get(META_KEY))?.value as number | undefined) === SEED_VERSION) return;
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
            createdAt: t,
            updatedAt: t,
          })),
        now,
      );
      await database.meta.put({ key: META_KEY, value: SEED_VERSION });
    },
  );
  return true;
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
