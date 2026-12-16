import "fake-indexeddb/auto";
import { expect, it, vi } from "vitest";
import { newRow } from "@/lib/db";
import { bestSetOf, sessionNearDate, type HistorySession } from "@/lib/history";
import type { WorkoutSet } from "@/lib/types";
import { kgToLbs } from "@/lib/units";

function set(weight: number, reps: number, overrides: Partial<WorkoutSet> = {}): WorkoutSet {
  return newRow({
    workoutExerciseId: "entry", order: 0, setType: "normal", weight, weightUnit: "kg",
    reps, seconds: null, distance: null, distanceUnit: null, rpe: null, rir: null,
    completedAt: 1000, note: "", ...overrides,
  });
}

it("excludes tombstones from best-set scoring", () => {
  const live = set(100, 5);
  const deleted = set(200, 5, { deletedAt: 2000 });
  expect(bestSetOf([live, deleted])).toBe(live);
});

it("ranks fallback by weight before reps", () => {
  const heavier = set(60, 11);
  const lighter = set(kgToLbs(59.999999), 15, { weightUnit: "lbs" });
  expect(bestSetOf([lighter, heavier])).toBe(heavier);
});

function session(workoutId: string, date: number): HistorySession {
  return { workoutId, workoutName: workoutId, date, sets: [], bestSet: null, inProgress: false };
}

it("breaks DST calendar-day ties toward the earlier day", () => {
  vi.stubEnv("TZ", "America/Chicago");
  try {
    const earlier = session("Saturday", new Date(2026, 2, 7, 12).getTime());
    const later = session("Monday", new Date(2026, 2, 9, 12).getTime());
    expect(sessionNearDate([later, earlier], "2026-03-08")).toBe(earlier);
  } finally {
    vi.unstubAllEnvs();
  }
});
