import { describe, expect, it } from "vitest";
import { firstRep, firstSeconds, parseCoachReply, parseTarget, validateRoutine } from "@/lib/coachRoutine";

const good = {
  name: "Comeback",
  notes: "Ramp up",
  days: [
    {
      name: "Day A",
      exercises: [
        { name: "Barbell Squat", equipment: "Barbell", muscleGroup: "Quadriceps", sets: 3, reps: "8-10", targetRir: 3, supersetGroup: null, notes: "" },
        { name: "Pushups", equipment: "Body Only", muscleGroup: "Chest", sets: "3", reps: 12, targetRir: 2, supersetGroup: 1, notes: "" },
        { name: "Bent Over Barbell Row", equipment: "Barbell", muscleGroup: "Lats", sets: 3, reps: "10", targetRir: 2, supersetGroup: 1, notes: "" },
      ],
    },
  ],
};
const fence = (o: unknown) => "```swole-routine\n" + (typeof o === "string" ? o : JSON.stringify(o)) + "\n```";

describe("validateRoutine", () => {
  it("normalises a good routine", () => {
    const r = validateRoutine(good);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const [a, b] = r.routine.days[0].exercises.slice(1);
    expect(a.sets).toBe(3);
    expect(a.reps).toBe("12");
    expect(a.supersetGroup).toBe(1);
    expect(b.supersetGroup).toBe(1);
  });
  it("drops lone superset groups and accepts letter groups", () => {
    const r = validateRoutine({ ...good, days: [{ name: "d", exercises: [{ ...good.days[0].exercises[0], supersetGroup: "A" }, { ...good.days[0].exercises[0], name: "x", supersetGroup: 5 }] }] });
    expect(r.ok && r.routine.days[0].exercises.map((e) => e.supersetGroup)).toEqual([null, null]);
  });
  it.each([
    ["non-object", 5],
    ["no name", { ...good, name: " " }],
    ["no days", { ...good, days: [] }],
    ["8 days", { ...good, days: Array(8).fill(good.days[0]) }],
    ["bad sets", { ...good, days: [{ name: "d", exercises: [{ ...good.days[0].exercises[0], sets: 0 }] }] }],
    ["bad rir", { ...good, days: [{ name: "d", exercises: [{ ...good.days[0].exercises[0], targetRir: 9 }] }] }],
    ["bad reps", { ...good, days: [{ name: "d", exercises: [{ ...good.days[0].exercises[0], reps: {} }] }] }],
    ["empty day", { ...good, days: [{ name: "d", exercises: [] }] }],
  ])("rejects %s", (_n, v) => {
    expect(validateRoutine(v).ok).toBe(false);
  });
  it("strips control chars and caps lengths", () => {
    const r = validateRoutine({ ...good, name: "A\u0000\nB" + "x".repeat(200) });
    expect(r.ok && r.routine.name.length).toBeLessThanOrEqual(80);
    expect(r.ok && r.routine.name).not.toContain("\u0000");
  });
});

describe("parseCoachReply", () => {
  it("splits text and routine", () => {
    const segs = parseCoachReply(`Here you go:\n\n${fence(good)}\n\nEnjoy.`);
    expect(segs.map((s) => s.type)).toEqual(["text", "routine", "text"]);
  });
  it("malformed JSON becomes an invalid segment and keeps surrounding text", () => {
    const segs = parseCoachReply(`Plan:\n${fence("{ not json,}")}\nbye`);
    expect(segs.map((s) => s.type)).toEqual(["text", "invalid", "text"]);
  });
  it("schema-invalid block is invalid; unterminated fence stays text", () => {
    expect(parseCoachReply(fence({ name: "x", days: [] }))[0].type).toBe("invalid");
    const open = "```swole-routine\n{\"name\":";
    expect(parseCoachReply(open)).toEqual([{ type: "text", text: open }]);
  });
  it("plain text and html pass through as text only", () => {
    const t = "<img src=x onerror=alert(1)> hello";
    expect(parseCoachReply(t)).toEqual([{ type: "text", text: t }]);
  });
  it("handles multiple blocks with stable indexes", () => {
    const segs = parseCoachReply(`${fence(good)}\n${fence(good)}`);
    expect(segs.filter((s) => s.type === "routine").map((s) => (s as { blockIndex: number }).blockIndex)).toEqual([0, 1]);
  });
  it("parseTarget separates reps from durations and refuses to guess", () => {
    expect(parseTarget("8-10")).toEqual({ kind: "reps", n: 8 });
    expect(parseTarget("5 each side")).toEqual({ kind: "reps", n: 5 });
    expect(parseTarget("12 reps")).toEqual({ kind: "reps", n: 12 });
    expect(parseTarget("10 to 12")).toEqual({ kind: "reps", n: 10 });
    expect(parseTarget("30s")).toEqual({ kind: "seconds", n: 30 });
    expect(parseTarget("45–60 sec")).toEqual({ kind: "seconds", n: 45 });
    expect(parseTarget("2 min hold")).toEqual({ kind: "seconds", n: 120 });
    for (const t of ["AMRAP", "400m", "5 sets", "to failure", "", null]) expect(parseTarget(t)).toBeNull();
    expect(firstRep("30s")).toBeNull();
    expect(firstSeconds("30s")).toBe(30);
    expect(firstSeconds("8-10")).toBeNull();
  });
  it("firstRep", () => {
    expect(firstRep("8-10")).toBe(8);
    expect(firstRep("AMRAP")).toBeNull();
  });
});
