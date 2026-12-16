import "fake-indexeddb/auto";
import Dexie from "dexie";
import { beforeEach, describe, expect, it } from "vitest";
import { exportBackup, restoreBackup, validateBackup, type Backup } from "@/lib/backup";
import { SwoleDB } from "@/lib/db";
import { LibraryError, setExerciseFormSettings } from "@/lib/exerciseOps";
import { formSearchUrl, formUrlFor, parseHttpUrl } from "@/lib/exercises";
import { seedIfNeeded, type SeedData } from "@/lib/seed";

const SEED: SeedData = {
  equipment: [{ id: "seed:eq1", name: "Barbell" }],
  muscles: [{ id: "seed:m1", name: "Chest" }],
  exercises: [
    { id: "seed:bench", name: "Bench", type: "weight_reps", category: "strength", level: null, force: null, mechanic: null, equipmentId: "seed:eq1", primaryMuscleIds: ["seed:m1"], secondaryMuscleIds: [], instructions: [] },
  ],
};
const loadSeed = async () => SEED;
let db: SwoleDB;
beforeEach(async () => {
  db = new SwoleDB(`f-${Math.random()}`);
  await seedIfNeeded(db, loadSeed);
});

describe("form urls", () => {
  it("default is a YouTube search", () => {
    expect(formSearchUrl("Bench Press (Close Grip)")).toBe(
      "https://www.youtube.com/results?search_query=Bench%20Press%20(Close%20Grip)%20proper%20form",
    );
    expect(formUrlFor({ name: "Squat", formVideoUrl: null })).toContain("youtube.com/results");
  });
  it("saved video wins; unsafe saved values fall back", () => {
    expect(formUrlFor({ name: "x", formVideoUrl: "https://example.com/v" })).toBe("https://example.com/v");
    expect(formUrlFor({ name: "x", formVideoUrl: "javascript:alert(1)" })).toContain("youtube.com/results");
  });
  it("parseHttpUrl", () => {
    expect(parseHttpUrl("  ")).toBeNull();
    expect(parseHttpUrl("data:text/html,x")).toBeNull();
    expect(parseHttpUrl("nope")).toBeNull();
    expect(parseHttpUrl("http://a.com")).toBe("http://a.com/");
  });
});

describe("form settings", () => {
  it("saves on a built-in exercise, marks it user-owned, clears with blank", async () => {
    await setExerciseFormSettings("seed:bench", { videoUrl: "https://e.com/v", imageUrl: "https://e.com/i.jpg" }, db);
    expect(await db.exercise.get("seed:bench")).toMatchObject({ formVideoUrl: "https://e.com/v", formImageUrl: "https://e.com/i.jpg", userModified: true });
    await setExerciseFormSettings("seed:bench", { videoUrl: "", imageUrl: "" }, db);
    expect(await db.exercise.get("seed:bench")).toMatchObject({ formVideoUrl: null, formImageUrl: null });
  });
  it("rejects bad urls without writing", async () => {
    await expect(setExerciseFormSettings("seed:bench", { videoUrl: "javascript:1", imageUrl: "" }, db)).rejects.toBeInstanceOf(LibraryError);
    expect((await db.exercise.get("seed:bench"))?.userModified).toBe(false);
  });
});

describe("v4 migration and backup", () => {
  it("v3 rows gain null form fields", async () => {
    const name = `m-${Math.random()}`;
    const old = new Dexie(name);
    old.version(1).stores({ exercise: "id" });
    await old.table("exercise").add({ id: "e", name: "E", deletedAt: null, source: "custom", createdAt: 1, updatedAt: 1 });
    old.close();
    const upgraded = new SwoleDB(name);
    expect(await upgraded.exercise.get("e")).toMatchObject({ formVideoUrl: null, formImageUrl: null });
  });
  it("round-trips form fields", async () => {
    await setExerciseFormSettings("seed:bench", { videoUrl: "https://e.com/v", imageUrl: "https://e.com/i" }, db);
    const b = JSON.parse(JSON.stringify(await exportBackup(db))) as Backup;
    const db2 = new SwoleDB(`f2-${Math.random()}`);
    const r = await restoreBackup(b, { mode: "replace", database: db2, loadSeed });
    expect(r.ok).toBe(true);
    expect(await db2.exercise.get("seed:bench")).toMatchObject({ formVideoUrl: "https://e.com/v", formImageUrl: "https://e.com/i" });
  });
  it("old backups without the fields still validate and restore with defaults", async () => {
    await setExerciseFormSettings("seed:bench", { videoUrl: "https://e.com/v", imageUrl: "" }, db);
    const b = JSON.parse(JSON.stringify(await exportBackup(db))) as Backup;
    for (const r of b.tables.exercise) {
      delete r.formVideoUrl;
      delete r.formImageUrl;
    }
    expect(validateBackup(b, db.verno).ok).toBe(true);
    const db2 = new SwoleDB(`f3-${Math.random()}`);
    expect((await restoreBackup(b, { mode: "replace", database: db2, loadSeed })).ok).toBe(true);
    expect(await db2.exercise.get("seed:bench")).toMatchObject({ formVideoUrl: null, formImageUrl: null });
  });
});
