import "fake-indexeddb/auto";
import { describe, expect, it } from "vitest";
import { matchPreviousSets } from "@/lib/workoutLogic";
import * as W from "@/lib/workouts";
import { addWorkout, BENCH, freshDb, exId } from "./helpers-coach";

type S = { setType: "normal" | "warmup" | "drop" | "failure"; id?: string };
const n = (id: string): S => ({ setType: "normal", id });
const w = (id: string): S => ({ setType: "warmup", id });

describe("matchPreviousSets (per-set PREV)", () => {
  it("working set #N matches previous working set #N (no last-set repetition)", () => {
    const prev = [n("p1"), n("p2"), n("p3")];
    const m = matchPreviousSets([n("a"), n("b"), n("c")], prev);
    expect(m.map((x) => x?.id)).toEqual(["p1", "p2", "p3"]);
  });
  it("extra current sets get null", () => {
    const m = matchPreviousSets([n("a"), n("b"), n("c"), n("d")], [n("p1"), n("p2")]);
    expect(m.map((x) => x?.id ?? null)).toEqual(["p1", "p2", null, null]);
  });
  it("warm-ups do not shift working numbering, in either session", () => {
    const prev = [w("pw1"), w("pw2"), n("p1"), n("p2")];
    const m = matchPreviousSets([w("w1"), n("a"), n("b")], prev);
    expect(m.map((x) => x?.id)).toEqual(["pw1", "p1", "p2"]);
    // no warm-ups last time -> warm-up row is null, working rows still line up
    const m2 = matchPreviousSets([w("w1"), n("a"), n("b")], [n("p1"), n("p2")]);
    expect(m2.map((x) => x?.id ?? null)).toEqual([null, "p1", "p2"]);
    // warm-up rows beyond previous warm-ups are null
    const m3 = matchPreviousSets([w("x"), w("y")], [w("pw1")]);
    expect(m3.map((x) => x?.id ?? null)).toEqual(["pw1", null]);
  });
  it("drop/failure rows count as working sets", () => {
    const m = matchPreviousSets([n("a"), { setType: "drop", id: "b" }], [n("p1"), n("p2")]);
    expect(m.map((x) => x?.id)).toEqual(["p1", "p2"]);
  });
});

describe("previousSessionSets", () => {
  it("returns the most recent finished session's completed sets in order; ignores active/other workouts", async () => {
    const db = await freshDb();
    await addWorkout(db, 1_000_000, [[BENCH, [[100, 10], [100, 9], [100, 8]]]]);
    await addWorkout(db, 2_000_000, [[BENCH, [[45, 10, null, undefined, "warmup"], [135, 5], [140, 4], [145, 3]]]]);
    await addWorkout(db, 3_000_000, [[BENCH, [[999, 1]]]], { endedAt: null }); // active
    const id = await exId(db, BENCH);
    const sets = await W.previousSessionSets(id, undefined, db);
    expect(sets.map((s) => [s.setType, s.weight])).toEqual([["warmup", 45], ["normal", 135], ["normal", 140], ["normal", 145]]);
    const cur = [{ setType: "warmup" as const }, { setType: "normal" as const }, { setType: "normal" as const }, { setType: "normal" as const }, { setType: "normal" as const }];
    const m = matchPreviousSets(cur, sets);
    expect(m.map((x) => x?.weight ?? null)).toEqual([45, 135, 140, 145, null]);
  });
  it("excludes the current workout and returns [] with no history", async () => {
    const db = await freshDb();
    const id = await exId(db, BENCH);
    expect(await W.previousSessionSets(id, undefined, db)).toEqual([]);
    const only = await addWorkout(db, 1_000_000, [[BENCH, [[100, 5]]]]);
    expect(await W.previousSessionSets(id, only.id, db)).toEqual([]);
  });
});
