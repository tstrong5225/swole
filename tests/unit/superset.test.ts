import "fake-indexeddb/auto";
import { beforeEach, describe, expect, it } from "vitest";
import { SwoleDB, newRow } from "@/lib/db";
import type { Exercise } from "@/lib/types";
import * as W from "@/lib/workouts";
import { gatherOrder, groupLetter, moveInOrder, nextInSuperset, supersetInfo } from "@/lib/workoutLogic";

let db: SwoleDB;
beforeEach(() => {
  db = new SwoleDB(`ss-${Math.random()}`);
});

async function ex(id: string) {
  await db.exercise.add(
    newRow({
      id, name: id, type: "weight_reps", category: "", level: null, force: null, mechanic: null, equipmentId: null,
      primaryMuscleIds: [], secondaryMuscleIds: [], instructions: [], source: "custom", seedId: null,
      archived: false, userModified: true, formVideoUrl: null, formImageUrl: null, trackRir: false,
    } as Omit<Exercise, "userId" | "createdAt" | "updatedAt" | "deletedAt">),
  );
}
async function setup(n: number) {
  const w = await W.startWorkout(db, 1000);
  const ids: string[] = [];
  for (let i = 0; i < n; i++) {
    await ex(`e${i}`);
    const r = await W.addExerciseToWorkout(w.id, `e${i}`, db, 1000 + i);
    if (!r.ok) throw new Error("x");
    ids.push(r.workoutExercise.id);
  }
  return { w, ids };
}
const order = async (wid: string) =>
  (await db.workoutExercise.where("workoutId").equals(wid).filter((x) => x.deletedAt === null).toArray())
    .sort((a, b) => a.order - b.order)
    .map((x) => `${x.exerciseId}:${x.supersetGroup ?? "-"}`);

/** Group ids are random; relabel by first appearance. */
const norm = (rows: string[]) => {
  const m = new Map<string, string>();
  return rows.map((r) => {
    const [e, g] = r.split(":");
    if (g === "-") return r;
    if (!m.has(g)) m.set(g, `G${m.size + 1}`);
    return `${e}:${m.get(g)}`;
  });
};

describe("superset pure logic", () => {
  it("letters", () => {
    expect([0, 1, 25, 26].map(groupLetter)).toEqual(["A", "B", "Z", "AA"]);
  });
  it("labels groups by first appearance, ignores singletons", () => {
    const m = supersetInfo([
      { id: "a", group: 5 }, { id: "b", group: 5 }, { id: "c", group: null },
      { id: "d", group: 2 }, { id: "e", group: 2 }, { id: "f", group: 2 }, { id: "g", group: 9 },
    ]);
    expect([...m.entries()].map(([k, v]) => `${k}=${v.label}`)).toEqual(["a=A1", "b=A2", "d=B1", "e=B2", "f=B3"]);
    expect(m.get("f")?.isLast).toBe(true);
  });
  it("gathers selected next to the first", () => {
    const items = ["a", "b", "c", "d"].map((id) => ({ id }));
    expect(gatherOrder(items, new Set(["b", "d"])).map((x) => x.id)).toEqual(["a", "b", "d", "c"]);
  });
  it("moves: within group, hops whole group, edges", () => {
    const it = [
      { id: "a", group: null }, { id: "b", group: 1 }, { id: "c", group: 1 }, { id: "d", group: null },
    ];
    const ids = (r: typeof it | null) => r?.map((x) => x.id).join("");
    expect(ids(moveInOrder(it, "a", "down"))).toBe("bcad");
    expect(ids(moveInOrder(it, "d", "up"))).toBe("adbc");
    expect(ids(moveInOrder(it, "c", "up"))).toBe("acbd");
    expect(moveInOrder(it, "b", "up")).toBeNull();
    expect(moveInOrder(it, "c", "down")).toBeNull();
    expect(moveInOrder(it, "a", "up")).toBeNull();
  });
  it("round-robin with uneven sets; rest only after the round", () => {
    const m = [
      { sets: [{ id: "a1", done: false }, { id: "a2", done: false }, { id: "a3", done: false }] },
      { sets: [{ id: "b1", done: false }, { id: "b2", done: false }] },
      { sets: [{ id: "c1", done: false }] },
    ];
    expect(nextInSuperset(m, "a1")).toEqual({ nextSetId: "b1", startRest: false });
    expect(nextInSuperset(m, "b1")).toEqual({ nextSetId: "c1", startRest: false });
    expect(nextInSuperset(m, "c1")).toEqual({ nextSetId: "a1", startRest: true });
    m[0].sets[0].done = m[1].sets[0].done = m[2].sets[0].done = true;
    expect(nextInSuperset(m, "c1")).toEqual({ nextSetId: "a2", startRest: true });
    // c is exhausted: b2 wraps straight to a2 and ends the round
    expect(nextInSuperset(m, "a2")).toEqual({ nextSetId: "b2", startRest: false });
    m[0].sets[1].done = true;
    expect(nextInSuperset(m, "b2")).toEqual({ nextSetId: "a3", startRest: true });
    m[1].sets[1].done = true;
    expect(nextInSuperset(m, "a3")).toEqual({ nextSetId: null, startRest: true });
    expect(nextInSuperset(m, "zzz")).toBeNull();
  });
});

describe("superset db ops", () => {
  it("makes a superset, gathers and renumbers", async () => {
    const { w, ids } = await setup(4);
    expect((await W.makeSuperset([ids[0], ids[2]], db)).ok).toBe(true);
    expect(norm(await order(w.id))).toEqual(["e0:G1", "e2:G1", "e1:-", "e3:-"]);
    expect((await W.makeSuperset([ids[1], ids[3]], db)).ok).toBe(true);
    expect(norm(await order(w.id))).toEqual(["e0:G1", "e2:G1", "e1:G2", "e3:G2"]);
  });
  it("rejects <2, grouped members", async () => {
    const { ids } = await setup(3);
    expect(await W.makeSuperset([ids[0]], db)).toEqual({ ok: false, reason: "need_two" });
    await W.makeSuperset([ids[0], ids[1]], db);
    expect(await W.makeSuperset([ids[1], ids[2]], db)).toEqual({ ok: false, reason: "already_grouped" });
  });
  it("ungroups whole group; removing a member dissolves a pair", async () => {
    const { w, ids } = await setup(3);
    await W.makeSuperset(ids, db);
    await W.ungroupSuperset(ids[1], db);
    expect(await order(w.id)).toEqual(["e0:-", "e1:-", "e2:-"]);
    await W.makeSuperset([ids[0], ids[1]], db);
    await W.removeExerciseFromWorkout(ids[0], db);
    expect(await order(w.id)).toEqual(["e1:-", "e2:-"]);
  });
  it("moveExercise keeps groups contiguous", async () => {
    const { w, ids } = await setup(3);
    await W.makeSuperset([ids[1], ids[2]], db);
    expect((await W.moveExercise(ids[0], "down", db)).ok).toBe(true);
    expect(norm(await order(w.id))).toEqual(["e1:G1", "e2:G1", "e0:-"]);
    expect((await W.moveExercise(ids[1], "up", db)).ok).toBe(false);
  });
});
