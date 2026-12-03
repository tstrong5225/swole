import { describe, expect, it } from "vitest";
import { filterExercises, normalizeName, rankRecent, validateName } from "@/lib/exercises";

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

describe("secondary muscle filter", () => {
  const l = [
    { name: "A", equipmentId: "b", primaryMuscleIds: ["chest"], secondaryMuscleIds: ["triceps"] },
    { name: "B", equipmentId: "b", primaryMuscleIds: ["triceps"], secondaryMuscleIds: [] },
  ];
  it("primary only by default, both when included", () => {
    expect(filterExercises(l, { query: "", equipmentId: "", muscleId: "triceps" })).toHaveLength(1);
    expect(filterExercises(l, { query: "", equipmentId: "", muscleId: "triceps", includeSecondary: true })).toHaveLength(2);
  });
});

describe("normalizeName / rankRecent", () => {
  it("collapses whitespace and case", () => expect(normalizeName("  Swole   CURL ")).toBe("swole curl"));
  it("puts recent first in recency order", () => {
    const l = [{ id: "a" }, { id: "b" }, { id: "c" }];
    expect(rankRecent(l, ["c", "b"]).map((x) => x.id)).toEqual(["c", "b", "a"]);
  });
});

describe("validateName", () => {
  const ex = [{ id: "1", name: "Swole Curl" }];
  it("requires a name", () => expect(validateName("  ", ex)).toMatch(/required/));
  it("rejects case-insensitive duplicates", () => expect(validateName("swole CURL ", ex)).toMatch(/exists/));
  it("allows own name when editing", () => expect(validateName("Swole Curl", ex, "1")).toBeNull());
  it("treats inner whitespace as equal", () => expect(validateName("Swole   curl", ex)).toMatch(/exists/));
  it("accepts new names", () => expect(validateName("Other", ex)).toBeNull());
});
