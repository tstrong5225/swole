import "fake-indexeddb/auto";
import { beforeEach, describe, expect, it } from "vitest";
import { exportBackup, restoreBackup, validateBackup, BACKUP_TABLES, type Backup } from "@/lib/backup";
import {
  BODYWEIGHT_METRIC,
  bodyweightInWindow,
  bodyweightKgAt,
  deleteBodyweight,
  formatRelative,
  listBodyweight,
  logBodyweight,
  relativeStrength,
  summarizeBodyweight,
  toEntries,
  updateBodyweight,
  validBodyweight,
} from "@/lib/bodyweight";
import { loadTrainingData, exerciseStats } from "@/lib/analytics";
import { resolveWindow } from "@/lib/dataWindow";
import { SwoleDB, newRow } from "@/lib/db";
import { seedIfNeeded, type SeedData } from "@/lib/seed";
import type { BodyMetric } from "@/lib/types";
import { addWorkout, BENCH, freshDb } from "./helpers-coach";

const DAY = 86_400_000;
const NOW = new Date(2026, 5, 17, 12).getTime();
const SEED: SeedData = { equipment: [], muscles: [{ id: "seed:m1", name: "Chest" }], exercises: [] };
const LB = 0.45359237;

let db: SwoleDB;
beforeEach(async () => {
  db = new SwoleDB(`bw-${Math.random()}`);
  await seedIfNeeded(db, async () => SEED);
});

describe("bodyweight persistence (bodyMetric table)", () => {
  it("logs, lists oldest-first, edits and soft-deletes entries", async () => {
    const a = await logBodyweight(182.46, "lbs", NOW - 2 * DAY, db);
    const b = await logBodyweight(82, "kg", NOW - DAY, db);
    expect(a).toMatchObject({ metric: BODYWEIGHT_METRIC, unit: "lbs", value: 182.5, measuredAt: NOW - 2 * DAY, deletedAt: null, userId: "local" });
    let list = await listBodyweight(db);
    expect(list.map((e) => e.id)).toEqual([a!.id, b!.id]);
    expect(list[0].kg).toBeCloseTo(182.5 * LB, 6);
    expect(list[1].kg).toBe(82);

    expect(await updateBodyweight(a!.id, 180, "lbs", db)).toBe(true);
    expect((await db.bodyMetric.get(a!.id))!.value).toBe(180);
    expect((await db.bodyMetric.get(a!.id))!.updatedAt).toBeGreaterThanOrEqual(a!.updatedAt);
    expect(await updateBodyweight(a!.id, -5, "lbs", db)).toBe(false);
    expect(await updateBodyweight("missing", 80, "kg", db)).toBe(false);

    await deleteBodyweight(b!.id, db);
    list = await listBodyweight(db);
    expect(list.map((e) => e.id)).toEqual([a!.id]);
    expect((await db.bodyMetric.get(b!.id))!.deletedAt).not.toBeNull(); // soft delete: tombstone kept
    expect(await updateBodyweight(b!.id, 80, "kg", db)).toBe(false); // can't edit a deleted entry
  });

  it("rejects implausible / non-finite values and ignores foreign or corrupt rows", async () => {
    for (const [v, u] of [[0, "kg"], [-3, "kg"], [Number.NaN, "lbs"], [Infinity, "kg"], [5, "kg"], [5000, "lbs"]] as const) {
      expect(validBodyweight(v, u)).toBe(false);
      expect(await logBodyweight(v, u, NOW, db)).toBeNull();
    }
    expect(await logBodyweight(80, "kg", Number.NaN, db)).toBeNull();
    expect(await db.bodyMetric.count()).toBe(0);
    const base = newRow({ metric: "waist", value: 80, unit: "cm", measuredAt: NOW }) as BodyMetric;
    await db.bodyMetric.bulkAdd([
      base,
      { ...base, id: "x1", metric: BODYWEIGHT_METRIC, unit: "stone" },
      { ...base, id: "x2", metric: BODYWEIGHT_METRIC, unit: "kg", value: Number.NaN },
      { ...base, id: "x3", metric: BODYWEIGHT_METRIC, unit: "kg", value: 90 },
    ]);
    expect((await listBodyweight(db)).map((e) => e.id)).toEqual(["x3"]);
  });

  it("window filter, summary and timeline lookup", async () => {
    await logBodyweight(190, "lbs", NOW - 40 * DAY, db);
    await logBodyweight(186, "lbs", NOW - 10 * DAY, db);
    await logBodyweight(84, "kg", NOW - DAY, db);
    const all = await listBodyweight(db);
    const win = resolveWindow({ preset: "30d" }, NOW);
    const inWin = bodyweightInWindow(all, win);
    expect(inWin).toHaveLength(2);
    const s = summarizeBodyweight(inWin);
    expect(s.count).toBe(2);
    expect(s.latestKg).toBe(84);
    expect(s.changeKg).toBeCloseTo(84 - 186 * LB, 6);
    expect(summarizeBodyweight([])).toEqual({ count: 0, latestKg: null, latestAt: null, changeKg: null });
    // bodyweight in force on a date: latest at-or-before, else the first entry
    expect(bodyweightKgAt(all, NOW - 20 * DAY)).toBeCloseTo(190 * LB, 6);
    expect(bodyweightKgAt(all, NOW)).toBe(84);
    expect(bodyweightKgAt(all, NOW - 100 * DAY)).toBeNull(); // never use a future bodyweight for an older lift
    expect(bodyweightKgAt([], NOW)).toBeNull();
  });
});

describe("relative strength (e1RM ÷ bodyweight)", () => {
  it("is unit-safe: kg and lbs inputs give the same ratio", () => {
    const e1rmKg = 200 * LB; // a 200 lbs e1RM
    expect(relativeStrength(e1rmKg, 138 * LB)).toBe(1.45);
    expect(relativeStrength(100, 80)).toBe(1.25);
    expect(formatRelative(1.45)).toBe("1.45× BW");
    expect(formatRelative(null)).toBe("—");
  });
  it("is null (never NaN/Infinity) for missing, zero or non-finite inputs", () => {
    for (const [a, b] of [[null, 80], [100, null], [100, 0], [0, 80], [-1, 80], [Number.NaN, 80], [100, Infinity], [Infinity, 80]] as const) {
      expect(relativeStrength(a, b)).toBeNull();
    }
  });
  it("mixed units: lbs sets with kg bodyweight and vice versa", async () => {
    const d = await freshDb();
    await addWorkout(d, NOW - 3 * DAY, [[BENCH, [[225, 1]]]]); // 225 lbs single
    await addWorkout(d, NOW - 2 * DAY, [[BENCH, [[100, 3, null, "kg"]]]]); // 100 kg x3 (kg-logged set)
    await logBodyweight(90, "kg", NOW - 10 * DAY, d);
    const data = await loadTrainingData(d);
    const id = [...data.exercises.values()].find((e) => e.name === BENCH)!.id;
    const stats = exerciseStats(data.sessions, id);
    const bw = bodyweightKgAt(await listBodyweight(d), NOW);
    expect(relativeStrength(stats[0].topE1rmKg, bw)).toBe(1.13); // 225 lbs = 102.06 kg / 90
    expect(relativeStrength(stats[1].topE1rmKg, bw)).toBe(1.22); // 100 kg x3 -> e1RM 110 / 90
  });
});

describe("backup & restore of bodyweight (backwards compatible)", () => {
  it("exports bodyMetric and restores it (replace)", async () => {
    const row = (await logBodyweight(181.2, "lbs", NOW, db))!;
    const b = await exportBackup(db, NOW);
    expect(BACKUP_TABLES).toContain("bodyMetric");
    expect(b.tables.bodyMetric).toHaveLength(1);
    expect(b.counts.bodyMetric).toBe(1);
    const other = new SwoleDB(`bw2-${Math.random()}`);
    await seedIfNeeded(other, async () => SEED);
    const r = await restoreBackup(JSON.parse(JSON.stringify(b)), { mode: "replace", database: other, loadSeed: async () => SEED });
    expect(r.ok).toBe(true);
    expect(await other.bodyMetric.get(row.id)).toMatchObject({ value: 181.2, unit: "lbs", metric: "bodyweight", measuredAt: NOW });
  });

  it("an older backup without the bodyMetric table is valid; replace keeps device entries, merge adds nothing", async () => {
    await logBodyweight(80, "kg", NOW, db);
    const b = JSON.parse(JSON.stringify(await exportBackup(db, NOW))) as Backup;
    delete (b.tables as Partial<Record<string, unknown>>).bodyMetric;
    delete (b.counts as Partial<Record<string, unknown>>).bodyMetric;
    expect(validateBackup(b, db.verno).ok).toBe(true);
    const r = await restoreBackup(b, { mode: "replace", database: db, loadSeed: async () => SEED });
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.counts.bodyMetric).toBe(0);
    expect(await db.bodyMetric.count()).toBe(1); // untouched: the old file simply had no bodyweight data
    expect((await restoreBackup(b, { mode: "merge", database: db })).ok).toBe(true);
    expect(await db.bodyMetric.count()).toBe(1);
  });

  it("an older backup with an empty bodyMetric array preserves device bodyweight on replace; merge stays additive", async () => {
    await logBodyweight(80, "kg", NOW, db);
    const b = JSON.parse(JSON.stringify(await exportBackup(db, NOW))) as Backup;
    b.tables.bodyMetric = [];
    b.counts.bodyMetric = 0;
    expect((await restoreBackup(b, { mode: "replace", database: db, loadSeed: async () => SEED })).ok).toBe(true);
    expect(await db.bodyMetric.count()).toBe(1);
    expect((await restoreBackup(b, { mode: "merge", database: db })).ok).toBe(true);
    expect(await db.bodyMetric.count()).toBe(1);
  });

  it("a backup that contains bodyMetric rows still replaces device bodyweight", async () => {
    const mine = (await logBodyweight(80, "kg", NOW, db))!;
    const b = JSON.parse(JSON.stringify(await exportBackup(db, NOW))) as Backup;
    await db.bodyMetric.clear();
    const other = (await logBodyweight(90, "kg", NOW - DAY, db))!;
    expect((await restoreBackup(b, { mode: "replace", database: db, loadSeed: async () => SEED })).ok).toBe(true);
    expect(await db.bodyMetric.get(other.id)).toBeUndefined();
    expect(await db.bodyMetric.get(mine.id)).toBeDefined();
  });

  it("still rejects other missing tables and corrupt bodyMetric rows", async () => {
    const good = JSON.parse(JSON.stringify(await exportBackup(db, NOW))) as Backup;
    const miss = structuredClone(good);
    delete (miss.tables as Partial<Record<string, unknown>>).routine;
    expect(validateBackup(miss, db.verno).ok).toBe(false);
    const bad = structuredClone(good);
    bad.tables.bodyMetric = [newRow({ metric: BODYWEIGHT_METRIC, value: Number.NaN, unit: "kg", measuredAt: 1 }) as unknown as Backup["tables"]["bodyMetric"][number]];
    bad.counts.bodyMetric = 1;
    expect(validateBackup(bad, db.verno).ok).toBe(false);
  });

  it("merge: newer edit wins, tombstone propagates", async () => {
    const row = (await logBodyweight(80, "kg", NOW, db))!;
    const b = JSON.parse(JSON.stringify(await exportBackup(db, NOW))) as Backup;
    await updateBodyweight(row.id, 79, "kg", db);
    await db.bodyMetric.update(row.id, { updatedAt: row.updatedAt + 1000 });
    await restoreBackup(b, { mode: "merge", database: db });
    expect((await db.bodyMetric.get(row.id))!.value).toBe(79); // older incoming ignored
    b.tables.bodyMetric[0].deletedAt = row.updatedAt + 5000;
    b.tables.bodyMetric[0].updatedAt = row.updatedAt + 5000;
    await restoreBackup(b, { mode: "merge", database: db });
    expect(await listBodyweight(db)).toHaveLength(0);
  });

  it("toEntries ignores soft-deleted rows", () => {
    const r = newRow({ metric: BODYWEIGHT_METRIC, value: 80, unit: "kg", measuredAt: 1 }) as BodyMetric;
    expect(toEntries([r, { ...r, id: "d", deletedAt: 5 }])).toHaveLength(1);
  });
});
