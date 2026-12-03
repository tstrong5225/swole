import "fake-indexeddb/auto";
import { expect, it, vi } from "vitest";
import { flushSaves, installAutosaveFlush, scheduleSave } from "@/lib/autosave";
import { SwoleDB } from "@/lib/db";
import { keepWakeLock, releaseWakeLock } from "@/lib/wakeLock";

it("keeps the newest save when an older write is in flight", async () => {
  const db = new SwoleDB(`review-${crypto.randomUUID()}`);
  const olderStarted = Promise.withResolvers<void>();
  const letOlderWrite = Promise.withResolvers<void>();
  const newerWritten = Promise.withResolvers<void>();
  scheduleSave("note", async () => {
    olderStarted.resolve();
    await letOlderWrite.promise;
    await db.meta.put({ key: "note", value: "older" });
  });
  const firstFlush = flushSaves();
  await olderStarted.promise;
  scheduleSave("note", async () => {
    await db.meta.put({ key: "note", value: "newer" });
    newerWritten.resolve();
  });
  const lastFlush = flushSaves();
  // Give a concurrently dispatched newer write time to commit before releasing the old write.
  let timeout: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([newerWritten.promise, new Promise<void>((resolve) => {
      timeout = setTimeout(resolve, 100);
    })]);
    letOlderWrite.resolve();
    await Promise.all([firstFlush, lastFlush]);
    expect((await db.meta.get("note"))?.value).toBe("newer");
  } finally {
    clearTimeout(timeout);
    await db.delete();
  }
});

it("starts the pending save during pagehide dispatch", async () => {
  const window = new EventTarget();
  vi.stubGlobal("window", window);
  vi.stubGlobal("document", new EventTarget());
  try {
    installAutosaveFlush();
    const save = vi.fn();
    scheduleSave("pagehide", save);
    window.dispatchEvent(new Event("pagehide"));
    expect(save).toHaveBeenCalledOnce();
  } finally {
    await flushSaves();
    vi.unstubAllGlobals();
  }
});

it("releases a wake lock granted after cleanup", async () => {
  const pending = Promise.withResolvers<{ released: boolean; release: () => Promise<void> }>();
  const release = vi.fn(async () => {});
  const request = vi.fn(() => pending.promise);
  vi.stubGlobal("navigator", { wakeLock: { request } });
  vi.stubGlobal("document", Object.assign(new EventTarget(), { visibilityState: "visible" }));
  try {
    const cleanup = keepWakeLock();
    expect(request).toHaveBeenCalledOnce();
    cleanup();
    pending.resolve({ released: false, release });
    await pending.promise;
    await Promise.resolve();
    expect(release).toHaveBeenCalledOnce();
  } finally {
    await releaseWakeLock();
    vi.unstubAllGlobals();
  }
});
