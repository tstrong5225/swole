import "fake-indexeddb/auto";
import { describe, expect, it } from "vitest";
import { SwoleDB } from "@/lib/db";
import { exportWorkoutsCsv } from "@/lib/backup";
import {
  StrongImportError,
  formatImportSummary,
  importStrongCsv,
  parseDuration,
  parseStrongCsv,
  rirFrom,
} from "@/lib/strongImport";
import { addWorkout, BENCH, freshDb } from "./helpers-coach";

const H = "Date,Workout Name,Duration,Exercise Name,Set Order,Weight,Reps,Distance,Seconds,Notes,Workout Notes,RPE";
const STANDARD = [
  H,
  '2024-03-01 18:30:00,Push Day,1h 5m,Barbell Bench Press - Medium Grip,W,45,10,0,0,,,',
  '2024-03-01 18:30:00,Push Day,1h 5m,Barbell Bench Press - Medium Grip,1,135,8,0,0,"felt ""heavy"",\nsecond line",Great session,8',
  "2024-03-01 18:30:00,Push Day,1h 5m,Cable Fly Thing,1,30,12,0,0,,Great session,",
  "2024-03-03 09:00:00,Legs,45m,Barbell Squat,1,185,5,0,0,,,9.5",
].join("\n");

async function emptyDb() {
  return new SwoleDB(`strong-${Math.random()}`);
}

describe("parseStrongCsv", () => {
  it("parses the standard export, quoted notes, set types, RPE", () => {
    const w = parseStrongCsv(STANDARD);
    expect(w).toHaveLength(2);
    expect(w[0].name).toBe("Push Day");
    expect(w[0].startedAt).toBe(new Date(2024, 2, 1, 18, 30, 0).getTime());
    expect(w[0].endedAt - w[0].startedAt).toBe(65 * 60000);
    expect(w[0].notes).toBe("Great session");
    expect(w[0].rows.map((r) => r.setType)).toEqual(["warmup", "normal", "normal"]);
    expect(w[0].rows[1].note).toBe('felt "heavy",\nsecond line');
    expect(w[0].rows[1].rpe).toBe(8);
    expect(w[1].rows[0].rpe).toBe(9.5);
  });
  it("detects semicolon delimiters and decimal commas", () => {
    const csv = [H.replaceAll(",", ";"), '2024-03-01 10:00:00;Pull;30m;Row;D;22,5;10;0;0;"a;b";;'].join("\r\n");
    const [w] = parseStrongCsv(csv);
    expect(w.rows[0]).toMatchObject({ setType: "drop", weight: 22.5, reps: 10, note: "a;b" });
  });
  it("strips a UTF-8 BOM", () => {
    const [w] = parseStrongCsv("﻿" + STANDARD);
    expect(w.name).toBe("Push Day");
  });
  it("rejects non-Strong files with clear errors", () => {
    expect(() => parseStrongCsv("")).toThrow(StrongImportError);
    expect(() => parseStrongCsv("a,b,c\n1,2,3")).toThrow(/doesn't look like a Strong export/);
    expect(() => parseStrongCsv(`${H}\nnot-a-date,X,1m,Squat,1,1,1,0,0,,,`)).toThrow(/invalid date/);
    expect(() => parseStrongCsv(`${H}\n`)).toThrow(/No workouts/);
    expect(() => parseStrongCsv(`${H}\n2024-01-01 10:00:00,"unterminated`)).toThrow(StrongImportError);
  });
  it("flags a workout block repeated in the same file", () => {
    const body = STANDARD.split("\n").slice(1).join("\n");
    const w = parseStrongCsv(`${STANDARD}\n${body}`);
    expect(w.map((x) => x.duplicateInFile)).toEqual([false, false, true, true]);
  });
});

describe("durations and RIR", () => {
  it("parses duration formats", () => {
    expect(parseDuration("45m")).toBe(45 * 60000);
    expect(parseDuration("1h 5m")).toBe(65 * 60000);
    expect(parseDuration("1h")).toBe(3600000);
    expect(parseDuration("45s")).toBe(45000);
    expect(parseDuration("")).toBeNull();
    expect(parseDuration("soon")).toBeNull();
  });
  it("converts RPE 6-10 to RIR, otherwise leaves it unset", () => {
    expect(rirFrom("", "10")).toBe(0);
    expect(rirFrom("", "9")).toBe(1);
    expect(rirFrom("", "8")).toBe(2);
    expect(rirFrom("", "6")).toBe(4);
    expect(rirFrom("", "9.5")).toBe(1); // round(0.5) = 1
    expect(rirFrom("", "")).toBeNull();
    expect(rirFrom("", "abc")).toBeNull();
    expect(rirFrom("", "5")).toBeNull();
    expect(rirFrom("", "11")).toBeNull();
  });
  it("an explicit RIR column wins and is clamped to 0-5", () => {
    expect(rirFrom("3", "10")).toBe(3);
    expect(rirFrom("0", "6")).toBe(0);
    expect(rirFrom("8", "")).toBe(5);
    expect(rirFrom("-2", "")).toBe(0);
  });
});

describe("importStrongCsv", () => {
  it("imports workouts, creates custom exercises once, stores RIR/RPE and finished sets", async () => {
    const db = await freshDb();
    const s = await importStrongCsv(STANDARD, "strong.csv", db);
    expect(s).toEqual({ workouts: 2, sets: 4, duplicates: 0, customExercises: 1 });
    expect(formatImportSummary(s)).toBe("Imported 2 workouts (4 sets), skipped 0 duplicates, added 1 custom exercise");

    const ws = (await db.workout.toArray()).sort((a, b) => a.startedAt - b.startedAt);
    expect(ws.every((w) => w.source === "strong_import" && w.endedAt !== null && w.endedAt >= w.startedAt)).toBe(true);
    const sets = await db.workoutSet.toArray();
    expect(sets.every((x) => x.completedAt !== null && x.weightUnit === "lbs")).toBe(true);
    expect(sets.find((x) => x.weight === 135)).toMatchObject({ rpe: 8, rir: 2, reps: 8 });
    expect(sets.find((x) => x.weight === 45)).toMatchObject({ setType: "warmup", rir: null });
    expect(sets.find((x) => x.weight === 185)).toMatchObject({ rpe: 9.5, rir: 1 });
    // matched the seeded bench press (no duplicate) and created the unknown one as custom
    expect(await db.exercise.filter((e) => e.name === BENCH).count()).toBe(1);
    const custom = await db.exercise.filter((e) => e.name === "Cable Fly Thing").toArray();
    expect(custom).toHaveLength(1);
    expect(custom[0]).toMatchObject({ source: "custom", type: "weight_reps", archived: false });
    const run = await db.importRun.toArray();
    expect(run).toHaveLength(1);
    expect(run[0]).toMatchObject({ kind: "strong_csv", filename: "strong.csv", status: "done" });
  });

  it("skips duplicates on re-import and never duplicates custom exercises", async () => {
    const db = await freshDb();
    await importStrongCsv(STANDARD, null, db);
    const before = { w: await db.workout.count(), s: await db.workoutSet.count(), e: await db.exercise.count() };
    const again = await importStrongCsv(STANDARD, null, db);
    expect(again).toEqual({ workouts: 0, sets: 0, duplicates: 2, customExercises: 0 });
    expect(formatImportSummary(again)).toBe("Imported 0 workouts (0 sets), skipped 2 duplicates, added 0 custom exercises");
    expect({ w: await db.workout.count(), s: await db.workoutSet.count(), e: await db.exercise.count() }).toEqual(before);
  });

  it("skips a workout already in history (any source) and repeats inside one file", async () => {
    const db = await freshDb();
    await addWorkout(db, new Date(2024, 2, 3, 9, 0, 0, 250).getTime(), [[BENCH, [[100, 5]]]], { name: "Legs" });
    const body = STANDARD.split("\n").slice(1).join("\n");
    const s = await importStrongCsv(`${STANDARD}\n${body}`, null, db);
    expect(s.workouts).toBe(1); // Push Day only
    expect(s.duplicates).toBe(3); // Legs (history) + both blocks repeated
    expect(await db.workout.count()).toBe(2);
  });

  it("detects timed and distance exercises", async () => {
    const db = await emptyDb();
    const csv = [
      H,
      "2024-04-01 07:00:00,Cardio,30m,Plank Hold,1,0,0,0,60,,,",
      "2024-04-01 07:00:00,Cardio,30m,Plank Hold,2,0,0,0,45,,,",
      "2024-04-01 07:00:00,Cardio,30m,Run Outside,1,0,0,5000,1500,,,",
      "2024-04-01 07:00:00,Cardio,30m,Pushup Max,1,0,20,0,0,,,",
    ].join("\n");
    const s = await importStrongCsv(csv, null, db);
    expect(s).toMatchObject({ workouts: 1, sets: 4, customExercises: 3 });
    const type = async (n: string) => (await db.exercise.filter((e) => e.name === n).first())!.type;
    expect(await type("Plank Hold")).toBe("duration");
    expect(await type("Run Outside")).toBe("distance");
    expect(await type("Pushup Max")).toBe("weight_reps");
    const plank = (await db.exercise.filter((e) => e.name === "Plank Hold").first())!;
    const we = (await db.workoutExercise.filter((x) => x.exerciseId === plank.id).first())!;
    const sets = await db.workoutSet.where("workoutExerciseId").equals(we.id).sortBy("order");
    expect(sets.map((x) => [x.seconds, x.weight, x.reps])).toEqual([[60, null, null], [45, null, null]]);
  });

  it("uses the user's weight unit and matches names case-insensitively and by alias", async () => {
    const db = await freshDb();
    await db.settings.put({ id: "local", userId: "local", createdAt: 1, updatedAt: 1, deletedAt: null, weightUnit: "kg", restTimerSeconds: 90, theme: "dark" });
    const bench = (await db.exercise.filter((e) => e.name === BENCH).first())!;
    await db.exerciseAlias.add({ id: "a1", userId: "local", createdAt: 1, updatedAt: 1, deletedAt: null, exerciseId: bench.id, alias: "Bench (Barbell)" });
    const csv = [H, "2024-05-01 10:00:00,A,10m,barbell BENCH press - medium grip,1,60,5,0,0,,,", "2024-05-02 10:00:00,B,10m,Bench (Barbell),1,60,5,0,0,,,"].join("\n");
    const s = await importStrongCsv(csv, null, db);
    expect(s).toMatchObject({ workouts: 2, sets: 2, customExercises: 0 });
    expect((await db.workoutSet.toArray()).every((x) => x.weightUnit === "kg")).toBe(true);
  });

  it("is atomic: an invalid file writes nothing", async () => {
    const db = await freshDb();
    const bad = `${H}\n2024-01-01 10:00:00,A,5m,Squatty,1,1,1,0,0,,,\nnot-a-date,B,5m,X,1,1,1,0,0,,,`;
    await expect(importStrongCsv(bad, null, db)).rejects.toThrow(StrongImportError);
    expect(await db.workout.count()).toBe(0);
    expect(await db.importRun.count()).toBe(0);
  });

  it("round-trips Swole's own CSV export (RIR column) without duplicating", async () => {
    const src = await freshDb();
    await addWorkout(src, new Date(2024, 5, 1, 12, 0, 0).getTime(), [[BENCH, [[135, 8, 2], [135, 7, 0]]]], { name: "Mine" });
    const csv = await exportWorkoutsCsv(src);
    const dst = await freshDb();
    const s = await importStrongCsv(csv, null, dst);
    expect(s).toMatchObject({ workouts: 1, sets: 2 });
    expect((await dst.workoutSet.toArray()).map((x) => x.rir).sort()).toEqual([0, 2]);
    expect(await importStrongCsv(csv, null, dst)).toMatchObject({ workouts: 0, duplicates: 1 });
  });
});
