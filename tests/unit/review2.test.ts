import "fake-indexeddb/auto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { POST } from "@/app/api/coach/route";
import { askCoach, buildRequestBody, clearPasscode, getStoredPasscode, passcodeTooLong, PASSCODE_STORAGE_KEY, storePasscode, tryPasscode } from "@/lib/coachChat";
import { buildCoachContext } from "@/lib/coachContext";
import { CoachGuard, coachGuard } from "@/lib/coachGuard";
import { COACH_MAX_BODY_BYTES, COACH_MAX_CONTEXT_CHARS } from "@/lib/coachProtocol";
import { validateRoutine, type CoachRoutine } from "@/lib/coachRoutine";
import { BodyTimeoutError, readBodyLimited, validateRequest } from "@/lib/coachServer";
import { buildExerciseIndex, saveRoutineToTemplates } from "@/lib/routineImport";
import { fieldsFor } from "@/lib/workoutLogic";
import { startWorkoutFromRoutine } from "@/lib/workouts";
import type { Exercise } from "@/lib/types";
import { addWorkout, BENCH, freshDb } from "./helpers-coach";

const mk = (id: string, name: string, extra: Partial<Exercise> = {}) =>
  ({ type: "weight_reps", category: "", level: null, force: null, mechanic: null, equipmentId: null, primaryMuscleIds: [], secondaryMuscleIds: [], instructions: [], source: "custom", seedId: null, userModified: true, formVideoUrl: null, formImageUrl: null, trackRir: false, userId: "local", createdAt: 1, updatedAt: 1, archived: false, deletedAt: null, id, name, ...extra }) as unknown as Exercise;

describe("A: ambiguous built-in alias target", () => {
  it("two 'Barbell Squat' rows + 'Squats' -> squat matches nothing", () => {
    const idx = buildExerciseIndex([mk("a", "Barbell Squat"), mk("b", "Barbell Squat"), mk("c", "Squats")]);
    expect(idx.match("squat")).toBeNull();
  });
  it("a single built-in target still wins", () => {
    const idx = buildExerciseIndex([mk("a", "Barbell Squat"), mk("c", "Squats")]);
    expect(idx.match("squat")?.id).toBe("a");
  });
});

function plankRoutine(): CoachRoutine {
  const r = validateRoutine({
    name: "Core",
    notes: "",
    days: [{ name: "D", exercises: [{ name: "Plank", equipment: "Body Only", muscleGroup: "Core", sets: 3, reps: "30s", targetRir: null, supersetGroup: null, notes: "" }] }],
  });
  if (!r.ok) throw new Error(r.reason);
  return r.routine;
}

describe("B: timed prescription vs the shipped reps-based Plank", () => {
  it("creates a distinct 'Plank (timed)' duration variant, leaves Plank untouched, and logs seconds", async () => {
    const db = await freshDb();
    const plank = await db.exercise.filter((e) => e.name === "Plank").first();
    expect(plank?.type).toBe("bodyweight_reps"); // premise: the seed Plank logs reps
    const before = JSON.stringify(plank);

    const res = await saveRoutineToTemplates(plankRoutine(), "k1", db);
    expect(res.created).toEqual(["Plank (timed)"]);
    expect(JSON.stringify(await db.exercise.get(plank!.id))).toBe(before);

    const variant = (await db.exercise.filter((e) => e.name === "Plank (timed)").toArray())[0];
    expect(variant).toMatchObject({ type: "duration", source: "custom", equipmentId: plank!.equipmentId, primaryMuscleIds: plank!.primaryMuscleIds });
    const re = (await db.routineExercise.toArray())[0];
    expect(re.exerciseId).toBe(variant.id);

    const started = await startWorkoutFromRoutine(res.routineIds[0], db);
    expect(started.ok).toBe(true);
    const sets = await db.workoutSet.toArray();
    expect(sets).toHaveLength(3);
    expect(sets.every((s) => s.seconds === 30 && s.reps === null)).toBe(true);
    expect(fieldsFor(variant.type)).toContain("seconds");
  });

  it("a second import reuses the variant and a reps target still uses plain Plank", async () => {
    const db = await freshDb();
    await saveRoutineToTemplates(plankRoutine(), "k1", db);
    const again = await saveRoutineToTemplates(plankRoutine(), "k2", db);
    expect(again.created).toEqual([]);
    expect(again.matched).toEqual(["Plank (timed)"]);
    expect(await db.exercise.filter((e) => e.name === "Plank (timed)").count()).toBe(1);

    const reps = validateRoutine({ name: "R", notes: "", days: [{ name: "D", exercises: [{ name: "Plank", equipment: "", muscleGroup: "", sets: 2, reps: "12", targetRir: null, supersetGroup: null, notes: "" }] }] });
    if (!reps.ok) throw new Error(reps.reason);
    const r = await saveRoutineToTemplates(reps.routine, "k3", db);
    expect(r.matched).toEqual(["Plank"]);
    expect(r.created).toEqual([]);
  });
});

describe("C: oversized muscle labels", () => {
  it("fitted context and request body stay within both server limits", async () => {
    const db = await freshDb();
    await addWorkout(db, Date.now() - 86_400_000, [[BENCH, [[100, 8]]]]);
    const ctx = await buildCoachContext(db);
    ctx.muscleBalance = [{ muscle: "x".repeat(61_000), sets: 3, sharePct: 100 }, ...ctx.muscleBalance];
    const body = buildRequestBody([{ role: "user", content: "hi" }], ctx, "chat")!;
    expect(body).not.toBeNull();
    expect(new TextEncoder().encode(body).length).toBeLessThanOrEqual(COACH_MAX_BODY_BYTES);
    const parsed = JSON.parse(body);
    expect(JSON.stringify(parsed.workoutContext).length).toBeLessThanOrEqual(COACH_MAX_CONTEXT_CHARS);
    expect(validateRequest(parsed).ok).toBe(true);
    expect(parsed.workoutContext.muscleBalance.every((m: { muscle: string }) => m.muscle.length <= 60)).toBe(true);
  });
  it("a real over-long muscle name from the database is clamped at the source", async () => {
    const db = await freshDb();
    const bench = await db.exercise.filter((e) => e.name === BENCH).first();
    const m = await db.muscle.get(bench!.primaryMuscleIds[0]);
    await db.muscle.update(m!.id, { name: "m".repeat(61_000), userModified: true });
    await addWorkout(db, Date.now() - 86_400_000, [[BENCH, [[100, 8]]]]);
    const ctx = await buildCoachContext(db);
    expect(JSON.stringify(ctx).length).toBeLessThanOrEqual(COACH_MAX_CONTEXT_CHARS);
    expect(ctx.muscleBalance[0].muscle.length).toBeLessThanOrEqual(60);
  });
});

const ok = { messages: [{ role: "user", content: "hi" }], workoutContext: { unit: "lbs" }, mode: "chat" };
const req = (b: unknown, headers: Record<string, string> = {}) =>
  new Request("http://localhost/api/coach", { method: "POST", headers: { "content-type": "application/json", host: "localhost", ...headers }, body: JSON.stringify(b) });
const stalled = (headers: Record<string, string> = {}) =>
  new Request("http://localhost/api/coach", { method: "POST", headers: { host: "localhost", ...headers }, body: new ReadableStream<Uint8Array>({ start() {} }), duplex: "half" } as RequestInit);

describe("route-level behaviour", () => {
  beforeEach(() => {
    coachGuard.reset();
    delete process.env.SWOLE_COACH_PASSCODE;
    process.env.OPENAI_API_KEY = "sk-test";
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    delete process.env.OPENAI_API_KEY;
    delete process.env.SWOLE_COACH_PASSCODE;
  });
  const stub = () => {
    const f = vi.fn(async () => new Response(JSON.stringify({ choices: [{ message: { content: "ok" } }] }), { status: 200 }));
    vi.stubGlobal("fetch", f);
    return f;
  };

  it("E: stalled uploads do not occupy provider slots and time out with 408", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
    const f = stub();
    const hung = [1, 2, 3].map((i) => POST(stalled({ "x-forwarded-for": `7.7.7.${i}` })));
    const res = await POST(req(ok, { "x-forwarded-for": "8.8.8.8" }));
    expect(res.status).toBe(200); // not "busy": three stalled readers hold zero slots
    expect(f).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(16_000);
    for (const h of hung) expect((await h).status).toBe(408);
    expect(f).toHaveBeenCalledTimes(1);
  });

  it("E: readBodyLimited rejects with BodyTimeoutError and does not wait for cancel", async () => {
    const r = new Request("http://localhost/x", { method: "POST", body: new ReadableStream<Uint8Array>({ start() {}, cancel: () => new Promise(() => {}) }), duplex: "half" } as RequestInit);
    await expect(readBodyLimited(r, 1000, 30)).rejects.toBeInstanceOf(BodyTimeoutError);
  });

  it("E: the provider slot is still capped and released (busy only for validated requests)", async () => {
    const g = new CoachGuard({ perIp: 100, global: 100, windowMs: 1000, concurrency: 1, badPasscode: 5 }, () => 0);
    const a = g.acquire();
    expect(g.acquire()).toBeNull();
    a?.();
    expect(g.acquire()).not.toBeNull();
  });

  it("F: a non-Latin-1 passcode survives the header round trip", async () => {
    process.env.SWOLE_COACH_PASSCODE = "pä🙂ss%41";
    stub();
    const header = encodeURIComponent("pä🙂ss%41");
    expect(() => new Headers({ "x-swole-passcode": header })).not.toThrow();
    expect((await POST(req(ok, { "x-swole-passcode": header }))).status).toBe(200);
    expect((await POST(req(ok, { "x-swole-passcode": "pä🙂ss%41".replace(/[^\x00-\x7f]/g, "") }))).status).toBe(401);
  });

  it("G: missing credentials do not consume the wrong-guess budget", async () => {
    process.env.SWOLE_COACH_PASSCODE = "hunter2";
    stub();
    const ip = { "x-forwarded-for": "4.4.4.4" };
    for (let i = 0; i < 15; i++) expect((await POST(req(ok, ip))).status).toBe(401);
    expect((await POST(req(ok, { ...ip, "x-swole-passcode": "hunter2" }))).status).toBe(200);
    // wrong guesses still lock out
    for (let i = 0; i < 10; i++) expect((await POST(req(ok, { ...ip, "x-swole-passcode": `bad${i}` }))).status).toBe(401);
    expect((await POST(req(ok, { ...ip, "x-swole-passcode": "hunter2" }))).status).toBe(429);
  });
});

describe("F: client passcode handling", () => {
  const okFetch = (seen: { h?: Record<string, string> }, status = 200, body: object = { reply: "hi" }) =>
    (async (_u: string, init: RequestInit) => {
      seen.h = init.headers as Record<string, string>;
      return new Response(JSON.stringify(body), { status });
    }) as unknown as typeof fetch;
  const ctxP = async () => buildCoachContext(await freshDb());

  afterEach(() => {
    clearPasscode();
    vi.unstubAllGlobals();
  });

  it("sends a percent-encoded (ASCII-safe) header for emoji passcodes", async () => {
    const seen: { h?: Record<string, string> } = {};
    tryPasscode("🙂ü");
    const r = await askCoach([{ role: "user", content: "x" }], await ctxP(), "chat", okFetch(seen));
    expect(r.ok).toBe(true);
    expect(seen.h!["x-swole-passcode"]).toBe(encodeURIComponent("🙂ü"));
    expect(() => new Headers(seen.h)).not.toThrow();
  });

  it("a rejected candidate is never stored; an accepted one is (even when localStorage throws)", async () => {
    const store = new Map<string, string>();
    vi.stubGlobal("localStorage", { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => store.set(k, v), removeItem: (k: string) => store.delete(k) });
    const ctx = await ctxP();
    tryPasscode("wrong");
    const bad = await askCoach([{ role: "user", content: "x" }], ctx, "chat", okFetch({}, 401, { code: "passcode_required", error: "no" }));
    expect(bad).toMatchObject({ ok: false, kind: "passcode" });
    expect(store.has(PASSCODE_STORAGE_KEY)).toBe(false);
    expect(getStoredPasscode()).toBe("");

    vi.stubGlobal("localStorage", {
      getItem: () => { throw new Error("denied"); },
      setItem: () => { throw new Error("denied"); },
      removeItem: () => { throw new Error("denied"); },
    });
    tryPasscode("right");
    expect((await askCoach([{ role: "user", content: "x" }], ctx, "chat", okFetch({}))).ok).toBe(true);
    expect(getStoredPasscode()).toBe("right"); // in-memory fallback
    const seen: { h?: Record<string, string> } = {};
    await askCoach([{ role: "user", content: "x" }], ctx, "chat", okFetch(seen));
    expect(seen.h!["x-swole-passcode"]).toBe("right");
    expect(() => clearPasscode()).not.toThrow();
    expect(getStoredPasscode()).toBe("");
  });

  it("J: an oversized passcode is never sent, is discarded, and a short one works afterwards", async () => {
    const ctx = await ctxP();
    const calls: number[] = [];
    const f = (async () => {
      calls.push(1);
      return new Response(JSON.stringify({ reply: "hi" }), { status: 200 });
    }) as unknown as typeof fetch;
    tryPasscode("🙂".repeat(2000));
    const big = await askCoach([{ role: "user", content: "x" }], ctx, "chat", f);
    expect(big).toMatchObject({ ok: false, kind: "passcode" });
    expect(calls).toHaveLength(0);
    expect(passcodeTooLong("🙂".repeat(2000))).toBe(true);
    expect(passcodeTooLong("🙂ü")).toBe(false);
    const seen: { h?: Record<string, string> } = {};
    tryPasscode("ok");
    expect((await askCoach([{ role: "user", content: "x" }], ctx, "chat", okFetch(seen))).ok).toBe(true);
    expect(seen.h!["x-swole-passcode"]).toBe("ok");
  });

  it("J: a host 431 drops the candidate so the retry is not trapped", async () => {
    const ctx = await ctxP();
    tryPasscode("x".repeat(500));
    const r = await askCoach([{ role: "user", content: "x" }], ctx, "chat", okFetch({}, 431, {}));
    expect(r).toMatchObject({ ok: false, kind: "passcode" });
    const seen: { h?: Record<string, string> } = {};
    await askCoach([{ role: "user", content: "x" }], ctx, "chat", okFetch(seen));
    expect(seen.h!["x-swole-passcode"]).toBeUndefined();
  });

  it("storePasscode/clearPasscode round trip", () => {
    storePasscode("abc");
    expect(getStoredPasscode()).toBe("abc");
    clearPasscode();
    expect(getStoredPasscode()).toBe("");
  });
});
