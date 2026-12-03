import { describe, expect, it } from "vitest";
import { filterExercises, validateName } from "@/lib/exercises";

const list = [
  { name: "Barbell Bench Press", equipmentId: "b", primaryMuscleIds: ["chest"] },
  { name: "Dumbbell Bench Press", equipmentId: "d", primaryMuscleIds: ["chest"] },
  { name: "Barbell Curl", equipmentId: "b", primaryMuscleIds: ["biceps"] },
];

describe("filterExercises", () => {
  it("matches case-insensitively and combines filters", () => {
    expect(filterExercises(list, { query: "BENCH press", equipmentId: "", muscleId: "" })).toHaveLength(2);
    expect(filterExercises(list, { query: "", equipmentId: "b", muscleId: "" })).toHaveLength(2);
    expect(filterExercises(list, { query: "bench", equipmentId: "b", muscleId: "chest" })).toHaveLength(1);
    expect(filterExercises(list, { query: "", equipmentId: "", muscleId: "" })).toHaveLength(3);
  });
});

describe("validateName", () => {
  const ex = [{ id: "1", name: "Swole Curl" }];
  it("requires a name", () => expect(validateName("  ", ex)).toMatch(/required/));
  it("rejects case-insensitive duplicates", () => expect(validateName("swole CURL ", ex)).toMatch(/exists/));
  it("allows own name when editing", () => expect(validateName("Swole Curl", ex, "1")).toBeNull());
  it("accepts new names", () => expect(validateName("Other", ex)).toBeNull());
});
