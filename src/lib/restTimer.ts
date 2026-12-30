import { db, type SwoleDB } from "./db";

/** Pure rest-timer math on a single `endsAt` epoch-ms timestamp. */
export const REST_STEP_SECONDS = 15;

/**
 * Seconds a completed set should start the rest timer with: 0 (no timer at all) unless the user
 * turned rest timers on in Settings.
 */
export function restSecondsFor(s: { restTimerEnabled?: boolean; restTimerSeconds: number }): number {
  if (s.restTimerEnabled !== true) return 0;
  const n = Math.round(s.restTimerSeconds);
  return Number.isFinite(n) && n > 0 ? n : 0;
}

export const start = (now: number, seconds: number): number => now + Math.max(0, Math.round(seconds)) * 1000;
export const remaining = (endsAt: number, now: number): number => Math.max(0, endsAt - now);
export const isDone = (endsAt: number, now: number): boolean => endsAt <= now;
/** Add (or subtract) seconds; never earlier than `now`. */
export const adjust = (endsAt: number, deltaSeconds: number, now: number): number =>
  Math.max(now, endsAt + deltaSeconds * 1000);

/** "1:30", rounding partial seconds up so 0:00 only shows when finished. */
export function formatClock(ms: number): string {
  const total = Math.ceil(Math.max(0, ms) / 1000);
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, "0")}`;
}

// ---- persistence (device-local `meta` table) so the timer survives reload ----
const KEY = "restTimerEndsAt";

export async function getRestEndsAt(d: SwoleDB = db): Promise<number | null> {
  const v = (await d.meta.get(KEY))?.value;
  return typeof v === "number" && Number.isFinite(v) ? v : null;
}
export async function setRestEndsAt(endsAt: number, d: SwoleDB = db): Promise<void> {
  await d.meta.put({ key: KEY, value: endsAt });
}
export async function clearRestEndsAt(d: SwoleDB = db): Promise<void> {
  await d.meta.delete(KEY);
}

/** Clear only if the persisted value still equals `expected` (atomic). Returns whether it cleared. */
export async function clearRestEndsAtIf(expected: number, d: SwoleDB = db): Promise<boolean> {
  return d.transaction("rw", d.meta, async () => {
    const v = (await d.meta.get(KEY))?.value;
    if (v !== expected) return false;
    await d.meta.delete(KEY);
    return true;
  });
}
/** Apply a delta to the current persisted value atomically. Returns the new value, or null if no timer. */
export async function adjustRestEndsAt(deltaSeconds: number, now = Date.now(), d: SwoleDB = db): Promise<number | null> {
  return d.transaction("rw", d.meta, async () => {
    const v = (await d.meta.get(KEY))?.value;
    if (typeof v !== "number" || !Number.isFinite(v)) return null;
    const next = adjust(v, deltaSeconds, now);
    await d.meta.put({ key: KEY, value: next });
    return next;
  });
}
