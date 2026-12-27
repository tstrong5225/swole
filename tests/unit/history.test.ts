import "fake-indexeddb/auto";
import { beforeEach, describe, expect, it } from "vitest";
import { SwoleDB, newRow } from "@/lib/db";
import { bestSetOf, getExerciseHistory, sessionNearDate, type HistorySession } from "@/lib/history";
import type { WeightUnit, WorkoutSet } from "@/lib/types";

let db: SwoleDB;
beforeEach(() => {
  db = new SwoleDB(`h-${Math.random()}`);
});

const mk = (weight: number | null, reps: number | null, o: Partial<WorkoutSet> = {}): WorkoutSet =>
  newRow({
    workoutExerciseId: "x", order: 0, setType: "normal", weight, weightUnit: "lbs" as WeightUnit, reps,
    seconds: null, distance: null, distanceUnit: null, rpe: null, rir: null, completedAt: 1, note: "", ...o,
  });

async function workout(id: string, startedAt: number, ended: boolean, sets: WorkoutSet[], order = 0) {
  await db.workout.add(newRow({ id, name: id, startedAt, endedAt: ended ? startedAt + 1 : null, notes: "", source: "app" as const }));
  const weId = `we-${id}`;
  await db.workoutExercise.add(newRow({ id: weId, workoutId: id, exerciseId: "bench", order, supersetGroup: null, notes: "", targetSets: null, targetReps: null, targetRir: null }));
  await db.workoutSet.bulkAdd(sets.map((s, i) => ({ ...s, workoutExerciseId: weId, order: i })));
}
const D = (s: string) => new Date(`${s}T12:00:00`).getTime();

describe("bestSetOf", () => {
  it("highest e1RM, ignores warm-ups and reps>10", () => {
    const a = mk(100, 5); // 116.7
    const b = mk(110, 3); // 121
    const w = mk(300, 1, { setType: "warmup" });
    const c = mk(50, 20); // not eligible for e1rm
    expect(bestSetOf([a, b, w, c])).toBe(b);
  });
  it("converts units via kg", () => {
    const lb = mk(225, 5); // 102 kg *1.167 = 119 kg
    const kgs = mk(105, 5, { weightUnit: "kg" }); // 122.5
    expect(bestSetOf([lb, kgs])).toBe(kgs);
    expect(bestSetOf([kgs, mk(300, 5)])).toMatchObject({ weight: 300 }); // 300 lb = 136 kg
  });
  it("fallback heaviest x reps when only high reps; null when none", () => {
    const a = mk(40, 15);
    const b = mk(50, 12);
    expect(bestSetOf([a, b])).toBe(b);
    expect(bestSetOf([mk(10, 20, { setType: "warmup" })])).toBeNull();
    expect(bestSetOf([])).toBeNull();
  });
});

describe("getExerciseHistory", () => {
  it("groups newest first, completed only, includes active as inProgress, skips deleted", async () => {
    await workout("w1", D("2026-01-01"), true, [mk(100, 5), mk(100, 5, { completedAt: null }), mk(60, 5, { setType: "warmup" })]);
    await workout("w2", D("2026-02-01"), true, [mk(110, 5), mk(50, 5, { deletedAt: 5 })]);
    await workout("w3", D("2026-03-01"), false, [mk(120, 3)]);
    await workout("w4", D("2026-04-01"), true, [mk(999, 1)]);
    await db.workout.update("w4", { deletedAt: 1 });
    const h = await getExerciseHistory("bench", db);
    expect(h.map((s) => s.workoutId)).toEqual(["w3", "w2", "w1"]);
    expect(h.map((s) => s.inProgress)).toEqual([true, false, false]);
    expect(h[2].sets).toHaveLength(2); // normal + warmup, incomplete excluded
    expect(h[2].bestSet).toMatchObject({ weight: 100 });
    expect(h[1].sets).toHaveLength(1);
    expect(await getExerciseHistory("other", db)).toEqual([]);
  });
});

describe("sessionNearDate", () => {
  const s = (id: string, d: string) => ({ workoutId: id, date: D(d) }) as HistorySession;
  const sessions = [s("c", "2026-03-10"), s("b", "2026-02-10"), s("a", "2026-01-10")];
  it("nearest, ties -> earlier, empty -> null", () => {
    expect(sessionNearDate(sessions, "2026-02-11")?.workoutId).toBe("b");
    expect(sessionNearDate(sessions, "2026-03-09")?.workoutId).toBe("c");
    expect(sessionNearDate(sessions, "2026-01-10")?.workoutId).toBe("a");
    expect(sessionNearDate([s("x", "2026-01-01"), s("y", "2026-01-05")], "2026-01-03")?.workoutId).toBe("x");
    expect(sessionNearDate([], "2026-01-01")).toBeNull();
  });
});
