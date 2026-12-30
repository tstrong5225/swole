import "fake-indexeddb/auto";
import { beforeEach, describe, expect, it } from "vitest";
import { exportBackup, restoreBackup, validateBackup, type Backup } from "@/lib/backup";
import { DEFAULT_SETTINGS, ensureSettings, resolveSettings, SwoleDB, touch } from "@/lib/db";
import { restSecondsFor, start } from "@/lib/restTimer";
import { isValidRir, parseRir } from "@/lib/workoutLogic";
import * as W from "@/lib/workouts";
import { freshDb, REAL_SEED } from "./helpers-coach";

describe("settings defaults", () => {
  it("new rows and rows lacking the fields resolve to trackRir=false, restTimerEnabled=false", async () => {
    expect(DEFAULT_SETTINGS.trackRir).toBe(false);
    expect(DEFAULT_SETTINGS.restTimerEnabled).toBe(false);
    const db = new SwoleDB(`s-${Math.random()}`);
    expect(await ensureSettings(db)).toMatchObject({ trackRir: false, restTimerEnabled: false });
    // legacy row without the optional fields
    expect(resolveSettings({ weightUnit: "kg", restTimerSeconds: 75 })).toEqual({
      weightUnit: "kg", restTimerSeconds: 75, trackRir: false, restTimerEnabled: false,
    });
    expect(resolveSettings(undefined)).toMatchObject({ trackRir: false, restTimerEnabled: false, restTimerSeconds: 90 });
  });
});

describe("RIR parsing/validation", () => {
  it("accepts 0-10 integers and .5 steps; empty means null (not logged)", () => {
    expect(parseRir("")).toBeNull();
    expect(parseRir("  ")).toBeNull();
    for (const [t, n] of [["0", 0], ["2", 2], ["2.5", 2.5], ["2,5", 2.5], ["10", 10], ["0.5", 0.5], ["3.", 3]] as const) expect(parseRir(t)).toBe(n);
  });
  it("rejects out-of-range, non-.5 and junk", () => {
    for (const t of ["11", "10.5", "-1", "2.3", "abc", "1e1", "1.25", ".", "100"]) expect(parseRir(t), t).toBeUndefined();
    expect(isValidRir(null)).toBe(false);
    expect(isValidRir(4.5)).toBe(true);
    expect(isValidRir(4.4)).toBe(false);
  });
  it("legacy stored values 0..5 stay valid and unchecked stores null", async () => {
    for (const n of [0, 1, 2, 3, 4, 5]) expect(isValidRir(n)).toBe(true);
    const db = await freshDb();
    const w = await W.startWorkout(db, 1000);
    const r = await W.addExerciseToWorkout(w.id, (await db.exercise.toArray())[0].id, db, 1000);
    if (!r.ok) throw new Error("x");
    const [s] = await db.workoutSet.where("workoutExerciseId").equals(r.workoutExercise.id).toArray();
    await W.updateSet(s.id, { rir: 2.5 }, db);
    expect((await db.workoutSet.get(s.id))?.rir).toBe(2.5);
    await W.updateSet(s.id, { rir: null }, db); // checkbox unchecked
    expect((await db.workoutSet.get(s.id))?.rir).toBeNull();
  });
});

describe("rest timer setting", () => {
  it("disabled (default) never starts a timer, whatever the duration", () => {
    expect(restSecondsFor({ restTimerSeconds: 90 })).toBe(0);
    expect(restSecondsFor({ restTimerEnabled: false, restTimerSeconds: 120 })).toBe(0);
    expect(restSecondsFor(resolveSettings(undefined))).toBe(0);
  });
  it("enabled uses the preset/custom duration; 0 still means no timer", () => {
    for (const s of [60, 90, 120, 45, 200]) expect(restSecondsFor({ restTimerEnabled: true, restTimerSeconds: s })).toBe(s);
    expect(restSecondsFor({ restTimerEnabled: true, restTimerSeconds: 0 })).toBe(0);
    expect(start(1000, restSecondsFor({ restTimerEnabled: true, restTimerSeconds: 45 }))).toBe(46_000);
  });
});

describe("backup/restore of the new settings", () => {
  let db: SwoleDB;
  beforeEach(async () => {
    db = await freshDb();
  });
  it("round-trips the flags", async () => {
    await ensureSettings(db);
    await touch(db.settings, "local", { trackRir: true, restTimerEnabled: true, restTimerSeconds: 75 });
    const b = JSON.parse(JSON.stringify(await exportBackup(db))) as Backup;
    expect(b.tables.settings[0]).toMatchObject({ trackRir: true, restTimerEnabled: true, restTimerSeconds: 75 });
    const db2 = new SwoleDB(`r-${Math.random()}`);
    const r = await restoreBackup(b, { mode: "replace", database: db2, loadSeed: async () => REAL_SEED });
    expect(r.ok).toBe(true);
    expect(await db2.settings.get("local")).toMatchObject({ trackRir: true, restTimerEnabled: true, restTimerSeconds: 75 });
  });
  it("old backups without the fields validate and restore as off", async () => {
    await ensureSettings(db);
    const b = JSON.parse(JSON.stringify(await exportBackup(db))) as Backup;
    for (const r of b.tables.settings) {
      delete (r as Record<string, unknown>).trackRir;
      delete (r as Record<string, unknown>).restTimerEnabled;
    }
    expect(validateBackup(b, db.verno).ok).toBe(true);
    const db2 = new SwoleDB(`r-${Math.random()}`);
    expect((await restoreBackup(b, { mode: "replace", database: db2, loadSeed: async () => REAL_SEED })).ok).toBe(true);
    expect(resolveSettings(await db2.settings.get("local"))).toMatchObject({ trackRir: false, restTimerEnabled: false });
  });
  it("rejects non-boolean flags", async () => {
    await ensureSettings(db);
    const b = JSON.parse(JSON.stringify(await exportBackup(db))) as Backup;
    (b.tables.settings[0] as Record<string, unknown>).trackRir = "yes";
    expect(validateBackup(b, db.verno).ok).toBe(false);
  });
});
