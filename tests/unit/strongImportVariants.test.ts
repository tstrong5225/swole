import "fake-indexeddb/auto";
import { describe, expect, it } from "vitest";
import { importStrongCsv } from "@/lib/strongImport";
import { newRow, type SwoleDB } from "@/lib/db";
import type { Exercise, ExerciseType } from "@/lib/types";
import { freshDb } from "./helpers-coach";

const H = "Date,Workout Name,Exercise Name,Set Order,Weight (lb),Reps,Distance (m),Seconds";
const csv = (...rows: string[]) => [H, ...rows].join("\n");
const D1 = "2024-03-01 10:00:00,Core";
const D2 = "2024-03-02 10:00:00,Core";

const D3 = "2024-03-04 10:00:00,Other";

async function seed(db: SwoleDB, name: string, type: ExerciseType) {
  const equipmentId = (await db.exercise.filter((e) => e.name === "Plank").first())!.equipmentId;
  const row = newRow(
    {
      name, type, category: "strength", level: null, force: null, mechanic: null, equipmentId,
      primaryMuscleIds: [], secondaryMuscleIds: [], instructions: [], source: "custom", seedId: null,
      archived: false, userModified: false, formVideoUrl: null, formImageUrl: null, trackRir: false,
    },
    1,
  ) as Exercise;
  await db.exercise.add(row);
  return row;
}

const byName = async (db: SwoleDB, name: string) =>
  db.exercise.filter((e) => e.name === name && e.deletedAt === null).toArray();
const startsWith = (db: SwoleDB, p: string) => db.exercise.filter((e) => e.name.startsWith(p)).count();

describe("Strong import: variants for existing exercises that cannot store the data", () => {
  it("timed Plank on a bodyweight_reps exercise keeps seconds via a (timed) variant, type unchanged", async () => {
    const db = await freshDb();
    expect((await byName(db, "Plank"))[0].type).toBe("bodyweight_reps");
    const s = await importStrongCsv(csv(`${D1},Plank,1,,,,35`, `${D1},Plank,2,,,,46`, `${D2},Plank,1,,,,60`), null, db);
    expect(s).toMatchObject({ workouts: 2, sets: 3, customExercises: 1 });
    const [v] = await byName(db, "Plank (timed)");
    expect(v).toMatchObject({ type: "duration", source: "custom" });
    expect((await byName(db, "Plank"))[0].type).toBe("bodyweight_reps");
    expect((await db.workoutExercise.toArray()).every((w) => w.exerciseId === v.id)).toBe(true);
    expect((await db.workoutSet.toArray()).map((x) => x.seconds).sort()).toEqual([35, 46, 60]);

    const again = await importStrongCsv(csv(`${D1},Plank,1,,,,35`, `${D2},Plank,1,,,,60`), null, db);
    expect(again).toMatchObject({ workouts: 0, duplicates: 2, customExercises: 0 });
    const later = await importStrongCsv(csv(`2024-03-03 10:00:00,Core,Plank,1,,,,50`), null, db);
    expect(later.customExercises).toBe(0);
    expect(await startsWith(db, "Plank (")).toBe(1);
  });

  it("weight 0 on a bodyweight exercise is not data loss (no variant)", async () => {
    const db = await freshDb();
    const s = await importStrongCsv(csv(`${D1},Hanging Leg Raise,1,0,10,,`, `${D1},Hanging Leg Raise,2,0,12,,`), null, db);
    expect(s.customExercises).toBe(0);
    expect(await startsWith(db, "Hanging Leg Raise (")).toBe(0);
  });

  it("positive weight on a bodyweight exercise goes to a (weighted) variant", async () => {
    const db = await freshDb();
    await importStrongCsv(csv(`${D1},Hanging Leg Raise,1,25,10,,`), null, db);
    expect((await byName(db, "Hanging Leg Raise (weighted)"))[0].type).toBe("weight_reps");
    expect((await db.workoutSet.toArray())[0]).toMatchObject({ weight: 25, reps: 10 });
  });

  it("reuses an existing unique compatible variant, including a numbered fallback", async () => {
    const db = await freshDb();
    await seed(db, "Plank (timed)", "duration");
    await importStrongCsv(csv(`${D1},Plank,1,,,,30`), null, db);
    expect(await startsWith(db, "Plank (")).toBe(1);

    const db2 = await freshDb();
    await seed(db2, "Plank (timed) 2", "duration");
    const s = await importStrongCsv(csv(`${D1},Plank,1,,,,30`), null, db2);
    expect(s.customExercises).toBe(0);
    expect(await startsWith(db2, "Plank (")).toBe(1);
  });

  it("uses a numbered fallback when the variant name is taken by an incompatible exercise", async () => {
    const db = await freshDb();
    await seed(db, "Plank (timed)", "bodyweight_reps");
    await importStrongCsv(csv(`${D1},Plank,1,,,,30`, `${D2},Plank,1,,,,40`), null, db);
    expect((await byName(db, "Plank (timed) 2"))[0].type).toBe("duration");
    expect((await byName(db, "Plank (timed)"))[0].type).toBe("bodyweight_reps");
    await importStrongCsv(csv(`2024-03-09 10:00:00,Core,Plank,1,,,,45`), null, db);
    expect(await startsWith(db, "Plank (timed)")).toBe(2);
  });

  it("decides once per name across the file; newly created exercises keep their detected type", async () => {
    const db = await freshDb();
    await importStrongCsv(
      csv(`${D1},Plank,1,,,,35`, `${D2},Plank,1,,,,40`, `${D3},Synth Hold,1,,,,20`, `${D3},Synth Run,1,,,500,120`),
      null,
      db,
    );
    expect((await byName(db, "Synth Hold"))[0].type).toBe("duration");
    expect((await byName(db, "Synth Run"))[0].type).toBe("distance");
    expect(await byName(db, "Plank (timed)")).toHaveLength(1);
    expect(await startsWith(db, "Synth Hold (")).toBe(0);
  });
});
