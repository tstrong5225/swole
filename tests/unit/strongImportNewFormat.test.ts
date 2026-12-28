import "fake-indexeddb/auto";
import { describe, expect, it } from "vitest";
import { StrongImportError, importStrongCsv, parseStrongCsv } from "@/lib/strongImport";
import { freshDb } from "./helpers-coach";

const NH =
  "Date,Timezone,Workout,Workout Duration (s),Group,Exercise,Set,Weight (lb),Reps,RPE,Distance (ft),Duration (s),Rest Timer (s),Workout Notes,Exercise Notes";
// Date,Tz,Workout,WDur,Group,Exercise,Set,Weight,Reps,RPE,Dist,Dur,Rest,WNotes,ENotes
const D1 = "2024-03-01 18:30:00,UTC,Push,3900";
const CSV = [
  NH,
  `${D1},A,Synth Press,W,45,10,,,,,Warm,Felt ok`,
  `${D1},A,Synth Press,1,135,8,8,,,90,Warm,Felt ok`,
  `${D1},A,Synth Fly,2,30,12,,,,,Warm,`,
  `${D1},,Synth Curl,D,20,10,,,,,Warm,`,
  `${D1},B,Synth Row Machine,1,,,,300,30,,Warm,`,
  `${D1},B,Synth Row Machine,F,,,,0,45,,Warm,`,
  `${D1},A,Synth Plank,1,,,,,60,,Warm,`,
  `${D1},A,Synth Dip,Rest Timer,10,5,,,,,Warm,`,
  `${D1},A,Synth Dip2,1,10,5,,,,,Warm,`,
  `${D1},A,Synth Dip3,1,10,5,,,,,Warm,`,
].join("\r\n");

describe("new Strong header format", () => {
  it("parses names, durations, distance, notes, set markers, groups", () => {
    const [w] = parseStrongCsv(CSV);
    expect(w.name).toBe("Push");
    expect(w.endedAt - w.startedAt).toBe(3900 * 1000);
    expect(w.notes).toBe("Warm");
    expect(w.rows.map((r) => r.setType).slice(0, 6)).toEqual(["warmup", "normal", "normal", "drop", "normal", "failure"]);
    expect(w.rows[7].setType).toBe("normal"); // "Rest Timer" text tolerated
    expect(w.rows[1]).toMatchObject({ weight: 135, weightUnit: "lbs", reps: 8, rir: 2, seconds: null, exerciseNote: "Felt ok", note: "Felt ok" });
    expect(w.rows[4]).toMatchObject({ distance: 0.057, distanceUnit: "mi", seconds: 30, weight: null });
    expect(w.rows[5].distance).toBeNull(); // 0 = no distance
    expect(w.rows[6]).toMatchObject({ seconds: 60, reps: null });
    expect(w.rows.map((r) => r.group)).toEqual(["A", "A", "A", "", "B", "B", "A", "A", "A", "A"]);
  });

  it("is case/whitespace-insensitive and reports logical missing columns", () => {
    const csv = ` DATE ,  workout  , EXERCISE\n2024-01-01 10:00:00,X,Squat`;
    expect(parseStrongCsv(csv)[0].rows[0].exercise).toBe("Squat");
    expect(() => parseStrongCsv("Date,Reps\n1,2")).toThrow(/missing column: workout, exercise/);
    expect(() => parseStrongCsv("Date,Reps\n1,2")).toThrow(StrongImportError);
  });

  it("imports supersets per consecutive run, exercise notes, units and is idempotent", async () => {
    const db = await freshDb();
    const s = await importStrongCsv(CSV, "n.csv", db);
    expect(s).toMatchObject({ workouts: 1, sets: 10, duplicates: 0 });
    const wes = (await db.workoutExercise.toArray()).sort((a, b) => a.order - b.order);
    const exs = new Map((await db.exercise.toArray()).map((e) => [e.id, e.name]));
    expect(wes.map((x) => exs.get(x.exerciseId))).toEqual([
      "Synth Press", "Synth Fly", "Synth Curl", "Synth Row Machine", "Synth Plank", "Synth Dip", "Synth Dip2", "Synth Dip3",
    ]);
    // A(Press,Fly)=1; Curl none; B(Row) single => null; A(Plank,Dip,Dip2,Dip3)=2
    expect(wes.map((x) => x.supersetGroup)).toEqual([1, 1, null, null, 2, 2, 2, 2]);
    expect(wes[0].notes).toBe("Felt ok");
    expect(wes[1].notes).toBe("");
    const sets = await db.workoutSet.toArray();
    const row = sets.find((x) => x.distance !== null)!;
    expect(row).toMatchObject({ distance: 0.057, distanceUnit: "mi", seconds: 30 });
    expect(sets.find((x) => x.weight === 135)).toMatchObject({ rir: 2, weightUnit: "lbs" });

    expect(await importStrongCsv(CSV, null, db)).toMatchObject({ workouts: 0, duplicates: 1 });
    expect(await db.workout.count()).toBe(1);
  });

  it("converts kg <-> lb based on the user's setting", async () => {
    const kgCsv = "Date,Workout,Exercise,Weight (kg),Reps\n2024-01-01 10:00:00,X,Synth Lift,100,5";
    const lbs = await freshDb();
    await importStrongCsv(kgCsv, null, lbs);
    expect((await lbs.workoutSet.toArray())[0]).toMatchObject({ weight: 220.46, weightUnit: "lbs" });

    const kg = await freshDb();
    await kg.settings.put({ id: "local", userId: "local", createdAt: 1, updatedAt: 1, deletedAt: null, weightUnit: "kg", restTimerSeconds: 90, theme: "dark" });
    await importStrongCsv("Date,Workout,Exercise,Weight (lb),Reps\n2024-01-01 10:00:00,X,Synth Lift,220.46,5", null, kg);
    expect((await kg.workoutSet.toArray())[0]).toMatchObject({ weight: 100, weightUnit: "kg" });
  });

  it("still parses the old format", () => {
    const old = "Date,Workout Name,Duration,Exercise Name,Set Order,Weight,Reps,Distance,Seconds,Notes,Workout Notes,RPE\n2024-03-01 18:30:00,Push Day,1h 5m,Bench,1,135,8,0,0,hi,wn,8";
    const [w] = parseStrongCsv(old);
    expect(w.endedAt - w.startedAt).toBe(65 * 60000);
    expect(w.rows[0]).toMatchObject({ weight: 135, weightUnit: null, note: "hi", rir: 2, group: "" });
  });
});
