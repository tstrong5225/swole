import "fake-indexeddb/auto";
import { beforeEach, describe, expect, it } from "vitest";
import {
  BACKUP_TABLES,
  csvText,
  exportBackup,
  exportWorkoutsCsv,
  restoreBackup,
  shouldNudge,
  validateBackup,
  type Backup,
} from "@/lib/backup";
import { LOCAL_USER_ID, SwoleDB, newRow } from "@/lib/db";
import { seedIfNeeded, type SeedData } from "@/lib/seed";
import type { Exercise, WorkoutSet } from "@/lib/types";

const SEED: SeedData = {
  equipment: [{ id: "seed:eq1", name: "Barbell" }],
  muscles: [{ id: "seed:m1", name: "Chest" }],
  exercises: [
    { id: "seed:bench", name: "Bench", type: "weight_reps", category: "strength", level: null, force: null, mechanic: null, equipmentId: "seed:eq1", primaryMuscleIds: ["seed:m1"], secondaryMuscleIds: [], instructions: ["a"] },
    { id: "seed:squat", name: "Squat", type: "weight_reps", category: "strength", level: null, force: null, mechanic: null, equipmentId: "seed:eq1", primaryMuscleIds: [], secondaryMuscleIds: [], instructions: [] },
  ],
};
const loadSeed = async () => SEED;

let db: SwoleDB;
beforeEach(async () => {
  db = new SwoleDB(`b-${Math.random()}`);
  await seedIfNeeded(db, loadSeed);
});

const set = (o: Partial<WorkoutSet>): WorkoutSet =>
  newRow({
    workoutExerciseId: "we1", order: 0, setType: "normal" as const, weight: 100, weightUnit: "lbs" as const, reps: 5,
    seconds: null, distance: null, distanceUnit: null, rpe: null, rir: null, completedAt: 5, note: "", ...o,
  });

async function fixture() {
  const T = 1_700_000_000_000;
  const custom = newRow<Omit<Exercise, "id" | "userId" | "createdAt" | "updatedAt" | "deletedAt">>({
    name: "Zercher, \"Special\"", type: "weight_reps", category: "strength", level: null, force: null, mechanic: null,
    equipmentId: null, primaryMuscleIds: ["seed:m1"], secondaryMuscleIds: [], instructions: [], source: "custom",
    seedId: null, archived: false, userModified: true, formVideoUrl: null, formImageUrl: null, trackRir: false,
  }, T);
  await db.exercise.add(custom as Exercise);
  await db.exercise.update("seed:bench", { archived: true, userModified: true, updatedAt: T + 5 });
  await db.exercise.update("seed:squat", { deletedAt: T + 6, updatedAt: T + 6 });
  await db.settings.update("local", { weightUnit: "kg", restTimerSeconds: 45, updatedAt: T + 7 });
  await db.workout.bulkAdd([
    newRow({ id: "w1", name: "Push", startedAt: T, endedAt: T + 3_900_000, notes: "n", source: "app" as const }, T),
    newRow({ id: "w2", name: "Active", startedAt: T + 100, endedAt: null, notes: "", source: "app" as const }, T),
    newRow({ id: "w3", name: "Gone", startedAt: T + 50, endedAt: T + 60, notes: "", source: "app" as const, deletedAt: T + 9 }, T),
  ]);
  await db.workoutExercise.bulkAdd([
    newRow({ id: "we1", workoutId: "w1", exerciseId: custom.id, order: 0, supersetGroup: null, notes: "", targetSets: null, targetReps: null, targetRir: null }, T),
    newRow({ id: "we2", workoutId: "w1", exerciseId: "seed:bench", order: 1, supersetGroup: 2, notes: "x", targetSets: null, targetReps: null, targetRir: null }, T),
  ]);
  await db.workoutSet.bulkAdd([
    set({ id: "s1", setType: "warmup", weight: 45, reps: 10, order: 0 }),
    set({ id: "s2", order: 1, weight: 135, reps: 8, rpe: 8.5, rir: 2 }),
    set({ id: "s3", order: 2, setType: "drop", note: "=cmd, \"q\"\nline2", weight: 100.5 }),
    set({ id: "s4", order: 3, setType: "failure", completedAt: null }),
    set({ id: "s5", order: 4, deletedAt: T + 10 }),
    set({ id: "s6", workoutExerciseId: "we2", order: 0, weight: 60, weightUnit: "kg", distance: 1.5, distanceUnit: "km", seconds: 30, reps: null }),
  ]);
  await db.routine.add(newRow({ id: "r1", name: "R", notes: "", sourceKey: null }, T));
  await db.routineExercise.add(newRow({ id: "re1", routineId: "r1", exerciseId: "seed:bench", order: 0, supersetGroup: null, targetSets: 3, targetReps: null, targetRir: null, notes: "" }, T));
  await db.bodyMetric.add(newRow({ id: "bm1", metric: "bodyweight", value: 80.2, unit: "kg", measuredAt: T }, T));
  await db.importRun.add(newRow({ id: "ir1", kind: "strong_csv", filename: null, status: "done" as const, rowCount: 3, summary: "s" }, T));
  await db.exerciseAlias.add(newRow({ id: "al1", exerciseId: custom.id, alias: "zz" }, T));
  return custom;
}

const userOwned = (r: { source?: string; userModified?: boolean; deletedAt: number | null }) =>
  r.source === "custom" || r.userModified === true || r.deletedAt !== null;

describe("backup round trip", () => {
  it("export -> wipe -> restore(replace) reproduces every table", async () => {
    await fixture();
    const backup = JSON.parse(JSON.stringify(await exportBackup(db)));
    expect(backup.format).toBe("swole-backup");
    expect(backup.tables.exercise.map((e: { id: string }) => e.id).sort()).not.toContain("seed:nothing");
    expect(backup.tables.workoutSet).toHaveLength(6); // tombstone + incomplete included
    expect(backup.tables.workout.some((w: { deletedAt: number | null }) => w.deletedAt)).toBe(true);
    expect(backup.counts.exercise).toBe(3); // custom + modified + deleted seed rows only

    const fresh = new SwoleDB(`b-${Math.random()}`);
    const res = await restoreBackup(backup, { mode: "replace", database: fresh, loadSeed });
    expect(res.ok).toBe(true);
    for (const t of BACKUP_TABLES) {
      const a = await db.table(t).toArray();
      const b = await fresh.table(t).toArray();
      const norm = (rows: { id: string }[]) => rows.sort((x, y) => x.id.localeCompare(y.id));
      if (t === "exercise" || t === "equipment" || t === "muscle") {
        expect(norm(b.filter(userOwned))).toEqual(norm(a.filter(userOwned)));
        expect(b.map((r) => r.id).sort()).toEqual(a.map((r) => r.id).sort()); // seeds re-seeded
      } else expect(norm(b)).toEqual(norm(a));
    }
    expect((await fresh.settings.get("local"))?.weightUnit).toBe("kg");
    expect((await fresh.workout.get("w2"))?.endedAt).toBeNull(); // active workout restored as-is
  });

  it("replace clears rows absent from the backup", async () => {
    await fixture();
    const backup = await exportBackup(db);
    await db.workout.add(newRow({ id: "extra", name: "x", startedAt: 1, endedAt: 2, notes: "", source: "app" as const }));
    await restoreBackup(backup, { mode: "replace", database: db, loadSeed });
    expect(await db.workout.get("extra")).toBeUndefined();
  });
});

describe("merge", () => {
  it("newer updatedAt wins; tombstone beats older live row; older incoming ignored", async () => {
    await fixture();
    const backup = JSON.parse(JSON.stringify(await exportBackup(db))) as Backup;
    // local diverges
    await db.routine.update("r1", { name: "local-newer", updatedAt: 9_999_999_999_999 });
    await db.bodyMetric.update("bm1", { value: 1, updatedAt: 1 }); // older locally
    await db.workout.update("w1", { name: "live-old", updatedAt: 1, deletedAt: null });
    const rows = backup.tables;
    rows.workout.find((w) => w.id === "w1")!.deletedAt = 2_000_000_000_000; // tombstone in backup
    rows.workout.find((w) => w.id === "w1")!.updatedAt = 2_000_000_000_000;
    const res = await restoreBackup(backup, { mode: "merge", database: db, loadSeed });
    expect(res.ok).toBe(true);
    expect((await db.routine.get("r1"))?.name).toBe("local-newer");
    expect((await db.bodyMetric.get("bm1"))?.value).toBe(80.2);
    expect((await db.workout.get("w1"))?.deletedAt).toBe(2_000_000_000_000);
  });

  it("merging an old backup row keeps local fields the backup lacks", async () => {
    await fixture();
    const backup = JSON.parse(JSON.stringify(await exportBackup(db))) as Backup;
    const id = backup.tables.exercise[0].id;
    await db.exercise.update(id, { trackRir: true, formVideoUrl: "https://example.com/v", updatedAt: 1 });
    const row = backup.tables.exercise.find((e) => e.id === id) as Record<string, unknown>;
    delete row.trackRir; delete row.formVideoUrl; delete row.formImageUrl;
    row.updatedAt = 9_000_000_000_000;
    expect((await restoreBackup(backup, { mode: "merge", database: db, loadSeed })).ok).toBe(true);
    const got = await db.exercise.get(id);
    expect(got?.trackRir).toBe(true);
    expect(got?.formVideoUrl).toBe("https://example.com/v");
  });

  it("modified seed row in backup beats untouched local seed row", async () => {
    await fixture();
    const backup = await exportBackup(db);
    const other = new SwoleDB(`b-${Math.random()}`);
    await seedIfNeeded(other, loadSeed);
    await restoreBackup(backup, { mode: "merge", database: other, loadSeed });
    expect((await other.exercise.get("seed:bench"))?.archived).toBe(true);
  });

  it("refuses two active workouts", async () => {
    await fixture();
    const backup = await exportBackup(db);
    const other = new SwoleDB(`b-${Math.random()}`);
    await other.workout.add(newRow({ id: "other-active", name: "o", startedAt: 1, endedAt: null, notes: "", source: "app" as const }));
    const res = await restoreBackup(backup, { mode: "merge", database: other, loadSeed });
    expect(res.ok).toBe(false);
    expect(await other.workout.count()).toBe(1);
  });
});

describe("atomicity", () => {
  it.each(["replace", "merge"] as const)("a failure midway (%s) leaves the DB unchanged", async (mode) => {
    await fixture();
    const backup = await exportBackup(db);
    const target = new SwoleDB(`b-${Math.random()}`);
    await seedIfNeeded(target, loadSeed);
    await target.workout.add(newRow({ id: "keep", name: "keep", startedAt: 1, endedAt: 2, notes: "", source: "app" as const }));
    const before = await Promise.all(BACKUP_TABLES.map((t) => target.table(t).toArray()));
    const boom = () => {
      throw new Error("boom");
    };
    target.workoutSet.hook("creating", boom); // fails midway, after earlier tables were written
    const res = await restoreBackup(backup, { mode, database: target, loadSeed });
    target.workoutSet.hook("creating").unsubscribe(boom);
    expect(res.ok).toBe(false);
    const after = await Promise.all(BACKUP_TABLES.map((t) => target.table(t).toArray()));
    expect(after).toEqual(before);
    expect(await target.meta.get("seedVersion")).toBeDefined();
  });
});

describe("validateBackup", () => {
  const good = async () => JSON.parse(JSON.stringify(await exportBackup(db))) as Backup;
  it("accepts a valid export", async () => {
    await fixture();
    expect(validateBackup(await good(), db.verno)).toEqual({ ok: true, errors: [] });
  });
  it("rejects wrong format, newer version, non-objects", async () => {
    const b = await good();
    expect(validateBackup({ ...b, format: "other" }).ok).toBe(false);
    const newer = validateBackup({ ...b, version: 2 });
    expect(newer.ok).toBe(false);
    expect(newer.errors[0]).toMatch(/newer version/);
    expect(validateBackup({ ...b, version: "1" }).ok).toBe(false);
    expect(validateBackup({ ...b, appSchemaVersion: 99 }, 3).ok).toBe(false);
    expect(validateBackup(null).ok).toBe(false);
    expect(validateBackup([]).ok).toBe(false);
  });
  it("rejects NaN/Infinity/wrong types/missing fields/missing tables/dupes/count mismatch", async () => {
    await fixture();
    const mutate = (fn: (b: Backup) => void) => {
      return good().then((b) => {
        fn(b);
        return validateBackup(b, db.verno);
      });
    };
    expect((await mutate((b) => ((b.tables.workoutSet[0] as Record<string, unknown>).weight = NaN))).ok).toBe(false);
    // JSON turns NaN into null; a raw NaN object must also fail
    expect((await mutate((b) => ((b.tables.workoutSet[0] as Record<string, unknown>).reps = Infinity))).ok).toBe(false);
    expect((await mutate((b) => ((b.tables.workout[0] as Record<string, unknown>).name = 5))).ok).toBe(false);
    expect((await mutate((b) => delete (b.tables.workout[0] as Record<string, unknown>).startedAt)).ok).toBe(false);
    expect((await mutate((b) => ((b.tables.workoutSet[0] as Record<string, unknown>).setType = "bogus"))).ok).toBe(false);
    expect((await mutate((b) => delete (b.tables as Partial<Record<string, unknown>>).routine)).ok).toBe(false);
    expect((await mutate((b) => b.tables.workout.push({ ...b.tables.workout[0] }))).ok).toBe(false);
    expect((await mutate((b) => (b.counts.workout = 99))).ok).toBe(false);
    expect((await mutate((b) => ((b.tables.settings[0] as Record<string, unknown>).id = "zzz"))).ok).toBe(false);
  });
  it("restoreBackup refuses invalid input without touching data", async () => {
    await fixture();
    const before = await db.workout.count();
    const res = await restoreBackup({ format: "nope" }, { mode: "replace", database: db, loadSeed });
    expect(res.ok).toBe(false);
    expect(await db.workout.count()).toBe(before);
  });
});

describe("backup hardening (E3)", () => {
  const wk = (id: string, endedAt: number | null) =>
    newRow({ id, name: "W", startedAt: 1, endedAt, notes: "", source: "app" as const });

  it("replace with failing seed fetch changes nothing", async () => {
    await db.workout.add(wk("keep", 5) as never);
    const backup = await exportBackup(db);
    const res = await restoreBackup(backup, {
      mode: "replace",
      database: db,
      loadSeed: async () => {
        throw new Error("offline");
      },
    });
    expect(res.ok).toBe(false);
    expect(res.ok === false && res.errors[0]).toMatch(/Nothing was changed/);
    expect(await db.exercise.count()).toBe(2);
  });
  it("replace rebuilds the seed catalog", async () => {
    const backup = await exportBackup(db);
    expect((await restoreBackup(backup, { mode: "replace", database: db, loadSeed })).ok).toBe(true);
    expect(await db.exercise.count()).toBe(2);
  });
  it("rejects foreign user ids, duplicate ids and proto keys", async () => {
    await db.workout.add(wk("w1", 5) as never);
    const mk = async () => JSON.parse(JSON.stringify(await exportBackup(db)));
    let b = await mk();
    b.userId = "other";
    expect(validateBackup(b).ok).toBe(false);
    b = await mk();
    b.tables.workout[0].userId = "other";
    expect(validateBackup(b).errors.join()).toMatch(/different user/);
    b = await mk();
    b.tables.workout.push({ ...b.tables.workout[0] });
    b.counts.workout = 2;
    expect(validateBackup(b).errors.join()).toMatch(/duplicate/);
    b = JSON.parse(JSON.stringify(await exportBackup(db)).replace('"tables":{', '"tables":{"__proto__":{"x":1},'));
    expect(validateBackup(b).errors.join()).toMatch(/forbidden/);
    expect(LOCAL_USER_ID).toBeTruthy();
  });
  it("rejects more than one active workout (replace and merge)", async () => {
    await db.workout.bulkAdd([wk("a1", null), wk("a2", null)] as never[]);
    const backup = await exportBackup(db);
    const fresh = new SwoleDB(`b-${Math.random()}`);
    for (const mode of ["replace", "merge"] as const) {
      const res = await restoreBackup(backup, { mode, database: fresh, loadSeed });
      expect(res.ok).toBe(false);
      expect(await fresh.workout.count()).toBe(0);
    }
  });
});

describe("CSV", () => {
  it("csvText quoting and formula safety", () => {
    expect(csvText("plain")).toBe("plain");
    expect(csvText("a,b")).toBe('"a,b"');
    expect(csvText('say "hi"')).toBe('"say ""hi"""');
    expect(csvText("l1\nl2")).toBe('"l1\nl2"');
    expect(csvText("=1+1")).toBe("'=1+1");
    expect(csvText("-x")).toBe("'-x");
    expect(csvText("+x")).toBe("'+x");
    expect(csvText("@x")).toBe("'@x");
    expect(csvText("=a,b")).toBe("\"'=a,b\"");
  });

  it("golden output", async () => {
    await fixture();
    const csv = await exportWorkoutsCsv(db);
    const d = (ms: number) => {
      const x = new Date(ms);
      const p = (n: number) => String(n).padStart(2, "0");
      return `${x.getFullYear()}-${p(x.getMonth() + 1)}-${p(x.getDate())} ${p(x.getHours())}:${p(x.getMinutes())}:${p(x.getSeconds())}`;
    };
    const T = d(1_700_000_000_000);
    expect(csv).toBe(
      [
        "Date,Workout Name,Duration,Exercise Name,Set Order,Weight,Reps,Distance,Seconds,Notes,Workout Notes,RPE,RIR",
        `${T},Push,1h 5m,"Zercher, ""Special""",1,45,10,0,0,,n,,`,
        `${T},Push,1h 5m,"Zercher, ""Special""",2,135,8,0,0,,n,8.5,2`,
        `${T},Push,1h 5m,"Zercher, ""Special""",3,100.5,5,0,0,"'=cmd, ""q""\nline2",n,,`,
        `${T},Push,1h 5m,Bench,1,60,0,1.5,30,,n,,`,
        "",
      ].join("\r\n"),
    );
  });

  it("formats short durations and excludes unfinished/deleted workouts", async () => {
    await db.exercise.update("seed:bench", { name: "=Bench" });
    await db.workout.bulkAdd([
      newRow({ id: "a", name: "A", startedAt: 1_700_000_000_000, endedAt: 1_700_000_000_000 + 45 * 60000, notes: "", source: "app" as const }),
      newRow({ id: "b", name: "B", startedAt: 1_700_100_000_000, endedAt: null, notes: "", source: "app" as const }),
    ]);
    await db.workoutExercise.bulkAdd([
      newRow({ id: "ea", workoutId: "a", exerciseId: "seed:bench", order: 0, supersetGroup: null, notes: "", targetSets: null, targetReps: null, targetRir: null }),
      newRow({ id: "eb", workoutId: "b", exerciseId: "seed:bench", order: 0, supersetGroup: null, notes: "", targetSets: null, targetReps: null, targetRir: null }),
    ]);
    await db.workoutSet.bulkAdd([set({ workoutExerciseId: "ea", id: "x" }), set({ workoutExerciseId: "eb", id: "y" })]);
    const lines = (await exportWorkoutsCsv(db)).trimEnd().split("\r\n");
    expect(lines).toHaveLength(2);
    expect(lines[1]).toContain(",A,45m,'=Bench,1,100,5,");
  });
});

describe("nudge", () => {
  const D = 24 * 3600 * 1000;
  it("rules", () => {
    expect(shouldNudge(100 * D, null, null, 0)).toBe(false);
    expect(shouldNudge(100 * D, null, null, 1)).toBe(true);
    expect(shouldNudge(100 * D, 95 * D, null, 1)).toBe(false);
    expect(shouldNudge(100 * D, 90 * D, null, 1)).toBe(true);
    expect(shouldNudge(100 * D, 90 * D, 99 * D, 1)).toBe(false);
  });
});
