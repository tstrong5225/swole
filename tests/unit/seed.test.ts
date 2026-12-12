import "fake-indexeddb/auto";
import { readFileSync } from "node:fs";
import { beforeEach, describe, expect, it } from "vitest";
import { ensureSettings, SwoleDB, touch } from "@/lib/db";
import { seedIfNeeded, SEED_VERSION, verifySeedPayload, type SeedData } from "@/lib/seed";

const read = <T>(f: string): T => JSON.parse(readFileSync(`public/seed/${f}.json`, "utf8"));
const data: SeedData = {
  exercises: read("exercises"),
  equipment: read("equipment"),
  muscles: read("muscles"),
};
const load = async () => data;

let db: SwoleDB;
beforeEach(() => {
  db = new SwoleDB(`test-${Math.random()}`);
});

describe("seed data", () => {
  it("has 876 exercises, unique ids", () => {
    expect(data.exercises).toHaveLength(876);
    expect(new Set(data.exercises.map((e) => e.id)).size).toBe(876);
    expect(data.muscles).toHaveLength(17);
  });
  it("every exercise has valid equipment and >=1 primary muscle", () => {
    const eq = new Set(data.equipment.map((e) => e.id));
    const mu = new Set(data.muscles.map((m) => m.id));
    for (const e of data.exercises) {
      expect(e.equipmentId && eq.has(e.equipmentId), e.id).toBe(true);
      expect(e.primaryMuscleIds.length, e.id).toBeGreaterThan(0);
      for (const m of [...e.primaryMuscleIds, ...e.secondaryMuscleIds]) expect(mu.has(m)).toBe(true);
    }
  });
  it("infers types", () => {
    const by = (n: string) => data.exercises.find((e) => e.name === n)!;
    expect(by("Band Assisted Pull-Up").type).toBe("assisted_bodyweight");
    expect(by("3/4 Sit-Up").type).toBe("bodyweight_reps");
    expect(by("Barbell Curl").type).toBe("weight_reps");
    for (const e of data.exercises.filter((e) => ["cardio", "stretching"].includes(e.category)))
      expect(e.type).toBe("duration");
    expect(data.exercises.find((e) => e.id === "seed:3_4_Sit-Up")).toBeTruthy();
  });
  it("no exercise lists a muscle as both primary and secondary", () => {
    for (const e of data.exercises)
      expect(e.secondaryMuscleIds.filter((m) => e.primaryMuscleIds.includes(m)), e.id).toEqual([]);
  });
  it("null equipment maps to Body Only", () => {
    expect(data.equipment.find((e) => e.id === "seed-eq:body-only")?.name).toBe("Body Only");
  });
});

describe("seedIfNeeded", () => {
  it("seeds 876 exercises and defaults settings", async () => {
    expect(await seedIfNeeded(db, load)).toBe(true);
    expect(await db.exercise.count()).toBe(876);
    expect(await db.equipment.count()).toBe(12);
    expect(await db.muscle.count()).toBe(17);
    expect((await db.meta.get("seedVersion"))?.value).toBe(SEED_VERSION);
    expect(await db.settings.get("local")).toMatchObject({ weightUnit: "lbs", restTimerSeconds: 90, theme: "dark" });
  });
  it("is idempotent", async () => {
    await seedIfNeeded(db, load);
    expect(await seedIfNeeded(db, load)).toBe(false);
    await db.meta.clear(); // force a re-run
    expect(await seedIfNeeded(db, load)).toBe(true);
    expect(await db.exercise.count()).toBe(876);
  });
  it("never clobbers user-modified rows", async () => {
    await seedIfNeeded(db, load);
    await touch(db.exercise, "seed:Barbell_Curl", { name: "My Curl", userModified: true }, Date.now() + 1000);
    await touch(db.exercise, "seed:3_4_Sit-Up", { archived: true, userModified: true }, Date.now() + 1000);
    await db.meta.clear();
    await seedIfNeeded(db, load);
    expect((await db.exercise.get("seed:Barbell_Curl"))?.name).toBe("My Curl");
    expect((await db.exercise.get("seed:3_4_Sit-Up"))?.archived).toBe(true);
  });
  it("keeps edits even if the clock rolled back (updatedAt <= createdAt)", async () => {
    await seedIfNeeded(db, load);
    const row = (await db.exercise.get("seed:Barbell_Curl"))!;
    await db.exercise.update("seed:Barbell_Curl", { name: "Mine", userModified: true, updatedAt: row.createdAt - 5000 });
    await db.meta.clear();
    await seedIfNeeded(db, load);
    expect((await db.exercise.get("seed:Barbell_Curl"))?.name).toBe("Mine");
  });
  it("leaves custom rows alone and refreshes untouched seed rows", async () => {
    await seedIfNeeded(db, load);
    await db.exercise.update("seed:Barbell_Curl", { name: "stale" }); // no updatedAt bump
    await db.meta.clear();
    await seedIfNeeded(db, load);
    expect((await db.exercise.get("seed:Barbell_Curl"))?.name).toBe("Barbell Curl");
  });
  it("ensureSettings is race-safe", async () => {
    const [a, b] = await Promise.all([ensureSettings(db), ensureSettings(db)]);
    expect(a.id).toBe(b.id);
    expect(await db.settings.count()).toBe(1);
  });
});

describe("seed payload verification", () => {
  const manifest = read<{ version: number }>("manifest");
  it("manifest matches the shipped files", () => {
    expect(() => verifySeedPayload(manifest, data)).not.toThrow();
    expect(manifest.version).toBe(SEED_VERSION);
  });
  it("rejects stale/mismatched payloads", () => {
    expect(() => verifySeedPayload({ ...manifest, version: SEED_VERSION - 1 }, data)).toThrow(/out of date/);
    expect(() => verifySeedPayload(manifest, { ...data, exercises: data.exercises.slice(1) })).toThrow(/does not match/);
  });
});
