import { timingSafeEqual } from "node:crypto";

/**
 * Server-only abuse protection for /api/coach. Swole has no login, so the route would otherwise let
 * anyone who finds the URL spend the owner's provider credits. Everything here is best-effort and
 * IN-MEMORY: state lives in one server instance. On serverless hosts (Vercel) each warm instance has
 * its own counters and a cold start resets them, so this is a speed bump, not a hard cap. The hard
 * caps are the provider's own spend limit, Vercel deployment protection, and SWOLE_COACH_PASSCODE.
 */

export const PASSCODE_HEADER = "x-swole-passcode";

export interface GuardLimits {
  /** Max requests per IP in `windowMs`. */
  perIp: number;
  /** Max requests across all callers in `windowMs`. */
  global: number;
  windowMs: number;
  /** Max in-flight provider calls at once. */
  concurrency: number;
  /** Max wrong-passcode attempts per IP in `windowMs`. */
  badPasscode: number;
}

export const DEFAULT_LIMITS: GuardLimits = { perIp: 20, global: 120, windowMs: 60 * 60_000, concurrency: 3, badPasscode: 10 };

export type GuardDecision =
  | { ok: true }
  | { ok: false; status: 401 | 429; code: "passcode_required" | "rate_limited" | "busy"; error: string; retryAfterSec?: number };

/**
 * First hop of x-forwarded-for, else x-real-ip, else "unknown". Only meaningful behind a proxy that
 * overwrites these headers (Vercel does); on a host that passes client-supplied values through, an
 * attacker can spoof them, so per-IP limits are then bypassable (the global cap and provider spend
 * limit still apply). Everyone behind one shared IP (office/CGNAT) shares that IP's budgets.
 */
export function clientIp(req: Request): string {
  const xff = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim();
  return (xff || req.headers.get("x-real-ip")?.trim() || "unknown").slice(0, 64);
}

/**
 * The client sends the passcode percent-encoded (header values must be ISO-8859-1, so an emoji or
 * accented character would otherwise make fetch throw). Plain ASCII passcodes are unchanged. A
 * malformed escape falls back to the raw value.
 */
export function decodePasscodeHeader(v: string | null): string | null {
  if (v === null) return null;
  try {
    return decodeURIComponent(v);
  } catch {
    return v;
  }
}

export function passcodeMatches(expected: string, given: string | null): boolean {
  if (given === null) return false;
  const a = Buffer.from(expected);
  const b = Buffer.from(given);
  // Compare equal-length digests-by-padding to avoid leaking the length through an early return.
  const len = Math.max(a.length, b.length, 1);
  const pa = Buffer.alloc(len);
  const pb = Buffer.alloc(len);
  a.copy(pa);
  b.copy(pb);
  return timingSafeEqual(pa, pb) && a.length === b.length;
}

export class CoachGuard {
  private ip = new Map<string, number[]>();
  private bad = new Map<string, number[]>();
  private all: number[] = [];
  private inflight = 0;

  constructor(
    private limits: GuardLimits = DEFAULT_LIMITS,
    private now: () => number = Date.now,
  ) {}

  private prune(list: number[], t: number): number[] {
    const from = t - this.limits.windowMs;
    let i = 0;
    while (i < list.length && list[i] <= from) i++;
    return i ? list.slice(i) : list;
  }
  private sweep(m: Map<string, number[]>, t: number) {
    if (m.size < 500) return;
    for (const [k, v] of m) {
      const p = this.prune(v, t);
      if (p.length) m.set(k, p);
      else m.delete(k);
    }
    // Hard ceiling so a spoofed-header flood can't grow memory: forget the oldest keys.
    for (const k of m.keys()) {
      if (m.size <= 2000) break;
      m.delete(k);
    }
  }

  /**
   * Decide whether a request may proceed. `passcode` is the server's SWOLE_COACH_PASSCODE (empty =
   * disabled). On success the caller MUST call `release()` when the provider call finishes.
   */
  check(ip: string, passcode: string | undefined, given: string | null): GuardDecision {
    const t = this.now();
    if (passcode) {
      const failures = this.prune(this.bad.get(ip) ?? [], t);
      if (failures.length >= this.limits.badPasscode) {
        return { ok: false, status: 429, code: "rate_limited", error: "Too many incorrect passcode attempts. Try again later.", retryAfterSec: this.retry(failures, t) };
      }
      if (!given) {
        // First-visit challenge (no credential sent): not a guess, so it must not eat the wrong-guess budget.
        return { ok: false, status: 401, code: "passcode_required", error: "This AI Coach needs a passcode." };
      }
      if (!passcodeMatches(passcode, given)) {
        this.bad.set(ip, [...failures, t]);
        this.sweep(this.bad, t);
        return { ok: false, status: 401, code: "passcode_required", error: "That passcode is not correct." };
      }
    }
    const mine = this.prune(this.ip.get(ip) ?? [], t);
    this.all = this.prune(this.all, t);
    if (mine.length >= this.limits.perIp) {
      return { ok: false, status: 429, code: "rate_limited", error: "Too many Coach requests from this device. Please wait a while and try again.", retryAfterSec: this.retry(mine, t) };
    }
    if (this.all.length >= this.limits.global) {
      return { ok: false, status: 429, code: "rate_limited", error: "The AI Coach has hit its request limit for now. Please try again later.", retryAfterSec: this.retry(this.all, t) };
    }
    if (this.inflight >= this.limits.concurrency) return this.busy();
    this.ip.set(ip, [...mine, t]);
    this.sweep(this.ip, t);
    this.all.push(t);
    return { ok: true };
  }

  private busy(): GuardDecision {
    return { ok: false, status: 429, code: "busy", error: "The AI Coach is busy with other requests. Try again in a moment.", retryAfterSec: 5 };
  }

  /**
   * Reserve a provider-call slot. Call this only AFTER the request body has been read and validated,
   * so a client that stalls mid-upload never holds a slot. Returns null when all slots are in use;
   * otherwise a release function (idempotent) that MUST be called when the provider call finishes.
   */
  acquire(): (() => void) | null {
    if (this.inflight >= this.limits.concurrency) return null;
    this.inflight++;
    let released = false;
    return () => {
      if (released) return;
      released = true;
      this.inflight--;
    };
  }

  /** Test helper: busy decision for responses. */
  busyDecision(): GuardDecision {
    return this.busy();
  }

  private retry(list: number[], t: number): number {
    return Math.max(1, Math.ceil(((list[0] ?? t) + this.limits.windowMs - t) / 1000));
  }

  /** Test helper. */
  reset() {
    this.ip.clear();
    this.bad.clear();
    this.all = [];
    this.inflight = 0;
  }
}

export const coachGuard = new CoachGuard();
