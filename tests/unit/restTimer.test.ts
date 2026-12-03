import "fake-indexeddb/auto";
import { describe, expect, it } from "vitest";
import { SwoleDB } from "@/lib/db";
import { adjust, clearRestEndsAt, formatClock, getRestEndsAt, isDone, remaining, setRestEndsAt, start } from "@/lib/restTimer";
import { flushSaves, hasPendingSaves, scheduleSave } from "@/lib/autosave";
import { releaseWakeLock, requestWakeLock, wakeLockSupported } from "@/lib/wakeLock";

describe("rest timer", () => {
  it("pure math", () => {
    const e = start(1000, 90);
    expect(e).toBe(91_000);
    expect(remaining(e, 31_000)).toBe(60_000);
    expect(remaining(e, 200_000)).toBe(0);
    expect(isDone(e, 90_999)).toBe(false);
    expect(isDone(e, 91_000)).toBe(true);
    expect(adjust(e, 15, 1000)).toBe(106_000);
    expect(adjust(e, -15, 1000)).toBe(76_000);
    expect(adjust(e, -500, 50_000)).toBe(50_000);
    expect(formatClock(1)).toBe("0:01");
    expect(formatClock(90_000)).toBe("1:30");
  });
  it("persists endsAt in meta", async () => {
    const d = new SwoleDB(`r-${Math.random()}`);
    expect(await getRestEndsAt(d)).toBeNull();
    await setRestEndsAt(12345, d);
    expect(await getRestEndsAt(d)).toBe(12345);
    await clearRestEndsAt(d);
    expect(await getRestEndsAt(d)).toBeNull();
  });
});

describe("autosave", () => {
  it("debounces, latest wins, flush runs immediately", async () => {
    const calls: number[] = [];
    scheduleSave("k", () => void calls.push(1));
    scheduleSave("k", () => void calls.push(2));
    expect(hasPendingSaves()).toBe(true);
    await flushSaves();
    expect(calls).toEqual([2]);
    expect(hasPendingSaves()).toBe(false);
    scheduleSave("k", () => void calls.push(3));
    await new Promise((r) => setTimeout(r, 350));
    expect(calls).toEqual([2, 3]);
  });
  it("swallows job errors", async () => {
    scheduleSave("e", () => {
      throw new Error("boom");
    });
    await expect(flushSaves()).resolves.toBeUndefined();
  });
});

describe("wake lock", () => {
  it("silently no-ops when unsupported", async () => {
    expect(wakeLockSupported()).toBe(false);
    expect(await requestWakeLock()).toBe(false);
    await expect(releaseWakeLock()).resolves.toBeUndefined();
  });
});
