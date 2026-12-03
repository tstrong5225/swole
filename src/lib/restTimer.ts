import { db, type SwoleDB } from "./db";

/** Pure rest-timer math on a single `endsAt` epoch-ms timestamp. */
export const REST_STEP_SECONDS = 15;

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
