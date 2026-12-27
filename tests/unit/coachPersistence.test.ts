import "fake-indexeddb/auto";
import { describe, expect, it } from "vitest";
import { exportBackup, restoreBackup, validateBackup } from "@/lib/backup";
import { appendMessage, deleteThread, getActiveThreadId, listMessages, listThreads, trimHistory } from "@/lib/coachChat";
import { validateRoutine } from "@/lib/coachRoutine";
import { saveRoutineToTemplates } from "@/lib/routineImport";
import { freshDb, REAL_SEED } from "./helpers-coach";

describe("coach threads", () => {
  it("creates a thread on first message, orders messages, tracks active thread, soft-deletes", async () => {
    const db = await freshDb();
    const a = await appendMessage(null, "user", "  first   question about squats and more text that is quite long indeed so that the title gets truncated ok ", db, 100);
    expect(a.message.order).toBe(0);
    const b = await appendMessage(a.threadId, "assistant", "answer", db, 200);
    expect(b.message.order).toBe(1);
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
  it("trimHistory keeps the newest messages, starts on a user turn, and caps length", () => {
    const msgs = Array.from({ length: 40 }, (_, i) => ({ role: (i % 2 ? "assistant" : "user") as "user" | "assistant", content: "x".repeat(9000) }));
    const t = trimHistory(msgs);
    expect(t.length).toBeLessThanOrEqual(30);
    expect(t[0].role).toBe("user");
    expect(t.every((m) => m.content.length <= 8000)).toBe(true);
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
