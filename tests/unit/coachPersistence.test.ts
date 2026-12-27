import "fake-indexeddb/auto";
import { describe, expect, it, vi } from "vitest";
import { exportBackup, restoreBackup, validateBackup } from "@/lib/backup";
import { appendMessage, askCoach, buildRequestBody, deleteThread, getActiveThreadId, listMessages, listThreads, setActiveThreadId, trimHistory, utf8Bytes } from "@/lib/coachChat";
import { buildCoachContext } from "@/lib/coachContext";
import { COACH_MAX_BODY_BYTES, COACH_MAX_CONTEXT_CHARS } from "@/lib/coachProtocol";
import { validateRoutine } from "@/lib/coachRoutine";
import { saveRoutineToTemplates } from "@/lib/routineImport";
import { freshDb, REAL_SEED } from "./helpers-coach";

describe("coach threads", () => {
  it("creates a thread on first message, orders messages, tracks active thread, soft-deletes", async () => {
    const db = await freshDb();
    const a = await appendMessage(null, "user", "  first   question about squats and more text that is quite long indeed so that the title gets truncated ok ", db, 100);
    expect(a.message.order).toBe(0);
    const b = await appendMessage(a.threadId, "assistant", "answer", db, 200);
    expect(b!.message.order).toBe(1);
    expect((await listMessages(a.threadId, db)).map((m) => m.role)).toEqual(["user", "assistant"]);
    expect(await getActiveThreadId(db)).toBe(a.threadId);
    const t = (await listThreads(db))[0];
    expect(t.title.length).toBeLessThanOrEqual(60);
    expect(t.updatedAt).toBe(200);
    const c = await appendMessage(null, "user", "second chat", db, 300);
    expect((await listThreads(db)).map((x) => x.id)).toEqual([c.threadId, a.threadId]);
    await deleteThread(c.threadId, db);
    expect(await getActiveThreadId(db)).toBeNull();
    expect((await listThreads(db)).map((x) => x.id)).toEqual([a.threadId]);
    expect(await listMessages(c.threadId, db)).toEqual([]);
  });
  it("a late assistant reply never recreates a deleted chat or moves the active selection (finding 9)", async () => {
    const db = await freshDb();
    const a = await appendMessage(null, "user", "question", db, 100);
    await deleteThread(a.threadId, db, 150);
    const other = await appendMessage(null, "user", "other chat", db, 160);
    expect(await getActiveThreadId(db)).toBe(other.threadId);
    // the reply for the deleted chat arrives now
    expect(await appendMessage(a.threadId, "assistant", "late reply", db, 200)).toBeNull();
    expect(await appendMessage(null, "assistant", "orphan", db, 210)).toBeNull();
    expect((await listThreads(db)).map((t) => t.id)).toEqual([other.threadId]);
    expect(await db.coachThread.count()).toBe(2); // no new thread was created
    expect(await getActiveThreadId(db)).toBe(other.threadId);
    expect(await db.coachMessage.filter((m) => m.content === "late reply" || m.content === "orphan").count()).toBe(0);
  });
  it("a reply to a live chat that is no longer selected is saved without changing the selection", async () => {
    const db = await freshDb();
    const a = await appendMessage(null, "user", "first", db, 100);
    const b = await appendMessage(null, "user", "second", db, 200);
    expect(await getActiveThreadId(db)).toBe(b.threadId);
    expect(await appendMessage(a.threadId, "assistant", "answer to first", db, 300)).not.toBeNull();
    expect(await getActiveThreadId(db)).toBe(b.threadId);
    expect((await listMessages(a.threadId, db)).map((m) => m.content)).toEqual(["first", "answer to first"]);
  });
  it("trimHistory keeps the newest messages, starts on a user turn, and caps length", () => {
    const msgs = Array.from({ length: 40 }, (_, i) => ({ role: (i % 2 ? "assistant" : "user") as "user" | "assistant", content: "x".repeat(9000) }));
    const t = trimHistory(msgs);
    expect(t.length).toBeLessThanOrEqual(30);
    expect(t[0].role).toBe("user");
    expect(t.every((m) => m.content.length <= 8000)).toBe(true);
  });
});

describe("request size (finding 7)", () => {
  const alt = (n: number, ch: string) =>
    Array.from({ length: n }, (_, i) => ({ role: (i % 2 === 0 ? "user" : "assistant") as "user" | "assistant", content: ch.repeat(8000) }));

  it("29 alternating 8,000-char CJK messages (user first and last) are trimmed to fit the byte limit", () => {
    const msgs = alt(29, "深");
    expect(utf8Bytes(msgs)).toBeGreaterThan(COACH_MAX_BODY_BYTES); // would be rejected as-is
    const t = trimHistory(msgs, COACH_MAX_BODY_BYTES - 1_000);
    expect(utf8Bytes(t)).toBeLessThanOrEqual(COACH_MAX_BODY_BYTES - 1_000);
    expect(t[0].role).toBe("user");
    expect(t.at(-1)).toEqual(msgs.at(-1)); // the newest message always survives
    // oldest complete turns were dropped: the kept messages are a suffix
    expect(t.length).toBeLessThan(29);
    expect(t.length % 2).toBe(1);
  });

  it("buildRequestBody stays within the byte limit with a big multilingual history AND a big context", async () => {
    const db = await freshDb();
    const ctx = await buildCoachContext(db);
    ctx.availableExercises.names = Array.from({ length: 5000 }, (_, i) => `深蹲变式${i}号`);
    const body = buildRequestBody(alt(29, "é深🙂"), ctx, "chat")!;
    expect(body).not.toBeNull();
    const bytes = utf8Bytes(body);
    expect(bytes).toBeLessThanOrEqual(COACH_MAX_BODY_BYTES);
    const parsed = JSON.parse(body);
    expect(JSON.stringify(parsed.workoutContext).length).toBeLessThanOrEqual(COACH_MAX_CONTEXT_CHARS);
    expect(parsed.messages.at(-1).role).toBe("user");
  });

  it("askCoach sends the byte-fitted body, the stored passcode header, and maps 401/429", async () => {
    const db = await freshDb();
    const ctx = await buildCoachContext(db);
    const store = new Map<string, string>([["swole.coachPasscode", "pc"]]);
    vi.stubGlobal("localStorage", { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => store.set(k, v), removeItem: (k: string) => store.delete(k) });
    let seen: { headers: Record<string, string>; body: string } | null = null;
    const f = (async (_u: string, init: RequestInit) => {
      seen = { headers: init.headers as Record<string, string>, body: init.body as string };
      return new Response(JSON.stringify({ reply: "hi" }), { status: 200 });
    }) as unknown as typeof fetch;
    const r = await askCoach(alt(29, "深"), ctx, "chat", f);
    expect(r).toEqual({ ok: true, reply: "hi" });
    expect(seen!.headers["x-swole-passcode"]).toBe("pc");
    expect(utf8Bytes(seen!.body)).toBeLessThanOrEqual(COACH_MAX_BODY_BYTES);
    store.delete("swole.coachPasscode");

    const res = (status: number, body: object) => (async () => new Response(JSON.stringify(body), { status })) as unknown as typeof fetch;
    expect(await askCoach(alt(1, "a"), ctx, "chat", res(401, { code: "passcode_required", error: "needs passcode" }))).toMatchObject({ ok: false, kind: "passcode" });
    expect(await askCoach(alt(1, "a"), ctx, "chat", res(429, { code: "rate_limited", error: "slow down" }))).toMatchObject({ ok: false, kind: "rate_limited", message: "slow down" });
    vi.unstubAllGlobals();
  });
});

describe("Replace restore removes private chats (finding 2)", () => {
  it("clears chat threads, messages and the active pointer; Merge keeps them", async () => {
    const source = await freshDb();
    const backup = JSON.parse(JSON.stringify(await exportBackup(source)));

    const device = await freshDb();
    const chat = await appendMessage(null, "user", "my private note about an injury", device);
    await appendMessage(chat.threadId, "assistant", "private answer", device);
    expect(await getActiveThreadId(device)).toBe(chat.threadId);

    const merged = await restoreBackup(backup, { mode: "merge", database: device, loadSeed: async () => REAL_SEED });
    expect(merged.ok).toBe(true);
    expect(await device.coachMessage.count()).toBe(2);
    expect(await getActiveThreadId(device)).toBe(chat.threadId);

    const res = await restoreBackup(backup, { mode: "replace", database: device, loadSeed: async () => REAL_SEED });
    expect(res.ok).toBe(true);
    expect(await device.coachThread.count()).toBe(0);
    expect(await device.coachMessage.count()).toBe(0);
    expect(await getActiveThreadId(device)).toBeNull();
    expect((await device.meta.get("coachActiveThread"))?.value ?? null).toBeNull();
    // the next prompt has nothing old to send
    await setActiveThreadId(null, device);
    expect(await listMessages(chat.threadId, device)).toEqual([]);
  });
});

describe("backup compatibility with templates", () => {
  it("round-trips reps/RIR template targets; coach chats are not in backups", async () => {
    const db = await freshDb();
    const r = validateRoutine({ name: "P", notes: "", days: [{ name: "A", exercises: [{ name: "Barbell Squat", sets: 3, reps: "8-10", targetRir: 2, supersetGroup: null }] }] });
    if (!r.ok) throw new Error(r.reason);
    await saveRoutineToTemplates(r.routine, "k", db);
    await appendMessage(null, "user", "hello", db);
    const backup = await exportBackup(db);
    expect(backup.appSchemaVersion).toBe(6);
    expect(Object.keys(backup.tables)).not.toContain("coachThread");
    expect(backup.tables.routineExercise[0]).toMatchObject({ targetReps: "8-10", targetRir: 2, targetSets: 3 });
    expect(backup.tables.routine[0]).toMatchObject({ sourceKey: "k:d0" });

    const fresh = await freshDb();
    const res = await restoreBackup(JSON.parse(JSON.stringify(backup)), { mode: "replace", database: fresh, loadSeed: async () => REAL_SEED });
    expect(res.ok).toBe(true);
    expect((await fresh.routineExercise.toArray())[0]).toMatchObject({ targetReps: "8-10", targetRir: 2 });
  });

  it("restores an old (pre-v6) backup that lacks the new fields", async () => {
    const db = await freshDb();
    const r = validateRoutine({ name: "P", notes: "", days: [{ name: "A", exercises: [{ name: "Barbell Squat", sets: 3, reps: "8", targetRir: 2, supersetGroup: null }] }] });
    if (!r.ok) throw new Error(r.reason);
    await saveRoutineToTemplates(r.routine, "k", db);
    const backup = JSON.parse(JSON.stringify(await exportBackup(db)));
    backup.appSchemaVersion = 5;
    delete backup.tables.routine[0].sourceKey;
    for (const k of ["targetReps", "targetRir"]) delete backup.tables.routineExercise[0][k];
    expect(validateBackup(backup, 6).ok).toBe(true);
    const fresh = await freshDb();
    const res = await restoreBackup(backup, { mode: "replace", database: fresh, loadSeed: async () => REAL_SEED });
    expect(res.ok).toBe(true);
    expect((await fresh.routineExercise.toArray())[0]).toMatchObject({ targetReps: null, targetRir: null });
    expect((await fresh.routine.toArray())[0].sourceKey).toBeNull();
  });
});
