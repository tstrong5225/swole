import "fake-indexeddb/auto";
import { beforeEach, describe, expect, it } from "vitest";
import { SwoleDB } from "@/lib/db";
import {
  addCustomEquipment,
  createCustomExercise,
  setExerciseArchived,
  updateCustomExercise,
  LibraryError,
} from "@/lib/exerciseOps";

let db: SwoleDB;
beforeEach(() => {
  db = new SwoleDB(`ops-${Math.random()}`);
});
const f = (name: string) => ({
  name,
  type: "weight_reps" as const,
  equipmentId: "e",
  primaryMuscleIds: ["m"],
  secondaryMuscleIds: ["m", "x"],
});

describe("exercise ops", () => {
  it("concurrent creates with the same normalized name: exactly one wins", async () => {
    const r = await Promise.allSettled([
      createCustomExercise(f("Swole  Curl"), db),
      createCustomExercise(f(" swole curl"), db),
    ]);
    expect(r.filter((x) => x.status === "fulfilled")).toHaveLength(1);
    expect(r.find((x) => x.status === "rejected")).toMatchObject({ reason: expect.any(LibraryError) });
    expect(await db.exercise.count()).toBe(1);
    expect((await db.exercise.toCollection().first())?.secondaryMuscleIds).toEqual(["x"]);
  });
  it("concurrent custom equipment adds dedupe", async () => {
    const [a, b] = await Promise.all([addCustomEquipment("Swole  Bar", db), addCustomEquipment("swole bar", db)]);
    expect(a.id).toBe(b.id);
    expect(await db.equipment.count()).toBe(1);
  });
  it("rejects editing deleted or built-in rows at write time", async () => {
    const row = await createCustomExercise(f("Mine"), db);
    await db.exercise.update(row.id, { deletedAt: Date.now() });
    await expect(updateCustomExercise(row.id, f("Mine 2"), db)).rejects.toBeInstanceOf(LibraryError);
    await expect(setExerciseArchived(row.id, true, db)).rejects.toBeInstanceOf(LibraryError);
    expect(await db.exercise.get(row.id)).toMatchObject({ name: "Mine" });
  });
  it("edit marks userModified and rejects duplicates of other rows", async () => {
    const a = await createCustomExercise(f("A"), db);
    await createCustomExercise(f("B"), db);
    await expect(updateCustomExercise(a.id, f("b"), db)).rejects.toBeInstanceOf(LibraryError);
    await updateCustomExercise(a.id, f("A2"), db);
    expect(await db.exercise.get(a.id)).toMatchObject({ name: "A2", userModified: true });
  });
});
