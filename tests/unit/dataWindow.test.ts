import { describe, expect, it } from "vitest";
import {
  DEFAULT_WINDOW,
  filterWindow,
  inPrior,
  inWindow,
  parseStoredWindow,
  parseYmd,
  resolveWindow,
  sanitizeWindow,
  toYmd,
  windowFromParams,
  windowToQuery,
} from "@/lib/dataWindow";

const DAY = 86_400_000;
const NOW = new Date(2026, 5, 17, 15, 30).getTime(); // Wed 2026-06-17 15:30 local
const at = (y: number, m: number, d: number, h = 12) => new Date(y, m - 1, d, h).getTime();

describe("Data Window presets", () => {
  it.each([
    ["7d", 7, "2026-06-11"],
    ["30d", 30, "2026-05-19"],
    ["90d", 90, "2026-03-20"],
    ["1y", 365, "2025-06-18"],
  ] as const)("%s covers %i whole local days ending today", (preset, days, start) => {
    const w = resolveWindow({ preset }, NOW);
    expect(w.startDate).toBe(start);
    expect(w.endDate).toBe("2026-06-17");
    expect(w.spanDays).toBe(days);
    expect(w.startMs).toBe(at(...(start.split("-").map(Number) as [number, number, number]), 0));
    expect(w.endMs).toBeGreaterThanOrEqual(NOW);
    expect(w.label).toContain(start);
    // prior = the same number of days immediately before
    expect(w.priorEndMs).toBe(w.startMs - 1);
    expect(Math.round((w.priorEndMs! + 1 - w.priorStartMs!) / DAY)).toBe(days);
  });

  it("includes the first and last instant, excludes just outside", () => {
    const w = resolveWindow({ preset: "7d" }, NOW);
    expect(inWindow(at(2026, 6, 11, 0), w)).toBe(true);
    expect(inWindow(at(2026, 6, 10, 23), w)).toBe(false);
    expect(inWindow(at(2026, 6, 17, 23), w)).toBe(true);
    expect(inPrior(at(2026, 6, 10, 23), w)).toBe(true);
    expect(inPrior(at(2026, 6, 4, 0), w)).toBe(true);
    expect(inPrior(at(2026, 6, 3, 23), w)).toBe(false);
  });

  it("All is open-ended with no prior period and spans from the earliest session", () => {
    const w = resolveWindow({ preset: "all" }, NOW, at(2026, 1, 1));
    expect(w.startMs).toBe(-Infinity);
    expect(w.priorStartMs).toBeNull();
    expect(w.startDate).toBe("2026-01-01");
    expect(w.spanDays).toBe(168);
    expect(inWindow(at(1999, 1, 1), w)).toBe(true);
    // no history at all: still a finite, sane span
    const empty = resolveWindow({ preset: "all" }, NOW, null);
    expect(empty.spanDays).toBe(1);
    expect(Number.isFinite(empty.effStartMs)).toBe(true);
  });

  it("filterWindow keeps only dated items inside", () => {
    const w = resolveWindow({ preset: "30d" }, NOW);
    const items = [at(2026, 6, 1), at(2026, 4, 1), at(2026, 6, 17)].map((date) => ({ date }));
    expect(filterWindow(items, w)).toHaveLength(2);
  });
});

describe("Custom window edge cases", () => {
  it("uses both dates inclusively", () => {
    const w = resolveWindow({ preset: "custom", startDate: "2026-05-01", endDate: "2026-05-10" }, NOW);
    expect(inWindow(at(2026, 5, 1, 0), w)).toBe(true);
    expect(inWindow(at(2026, 5, 10, 23), w)).toBe(true);
    expect(inWindow(at(2026, 5, 11, 0), w)).toBe(false);
    expect(w.spanDays).toBe(10);
    expect(w.swapped).toBe(false);
    expect(Math.round((w.priorEndMs! + 1 - w.priorStartMs!) / DAY)).toBe(10);
    expect(toYmd(w.priorStartMs!)).toBe("2026-04-21");
  });

  it("swaps inverted dates", () => {
    const w = resolveWindow({ preset: "custom", startDate: "2026-05-10", endDate: "2026-05-01" }, NOW);
    expect(w.swapped).toBe(true);
    expect(w.startDate).toBe("2026-05-01");
    expect(w.endDate).toBe("2026-05-10");
    expect(inWindow(at(2026, 5, 5), w)).toBe(true);
  });

  it("start only runs to today; end only runs from the beginning of history", () => {
    const s = resolveWindow({ preset: "custom", startDate: "2026-06-01" }, NOW);
    expect(s.endDate).toBe("2026-06-17");
    expect(s.spanDays).toBe(17);
    const e = resolveWindow({ preset: "custom", endDate: "2026-03-01" }, NOW, at(2025, 12, 1));
    expect(e.startMs).toBe(-Infinity);
    expect(e.priorStartMs).toBeNull();
    expect(inWindow(at(2026, 2, 1), e)).toBe(true);
    expect(inWindow(at(2026, 3, 2), e)).toBe(false);
  });

  it("no usable dates behaves like All and is flagged incomplete", () => {
    const w = resolveWindow({ preset: "custom" }, NOW, at(2026, 2, 1));
    expect(w.incomplete).toBe(true);
    expect(w.startMs).toBe(-Infinity);
    const junk = resolveWindow({ preset: "custom", startDate: "2026-02-31", endDate: "nope" }, NOW);
    expect(junk.incomplete).toBe(true);
  });

  it("a start in the future never produces an inverted range", () => {
    const w = resolveWindow({ preset: "custom", startDate: "2027-01-01" }, NOW);
    expect(w.startMs).toBeLessThanOrEqual(w.endMs);
    expect(w.spanDays).toBeGreaterThanOrEqual(1);
    expect(Number.isFinite(w.spanDays)).toBe(true);
  });

  it("parseYmd is strict", () => {
    expect(parseYmd("2026-02-28")).toBe(at(2026, 2, 28, 0));
    for (const bad of ["2026-02-30", "2026-13-01", "26-01-01", "", "2026-1-1", null, undefined, 5]) expect(parseYmd(bad)).toBeNull();
  });
});

describe("Data Window serialisation", () => {
  it("sanitizes untrusted values", () => {
    expect(sanitizeWindow(null)).toEqual(DEFAULT_WINDOW);
    expect(sanitizeWindow({ preset: "bogus" })).toEqual(DEFAULT_WINDOW);
    expect(sanitizeWindow({ preset: "30d", startDate: "2026-01-01" })).toEqual({ preset: "30d" });
    expect(sanitizeWindow({ preset: "custom", startDate: "2026-01-01", endDate: "x" })).toEqual({ preset: "custom", startDate: "2026-01-01" });
    expect(parseStoredWindow("{not json")).toEqual(DEFAULT_WINDOW);
    expect(parseStoredWindow(null)).toEqual(DEFAULT_WINDOW);
    expect(parseStoredWindow('{"preset":"1y"}')).toEqual({ preset: "1y" });
  });

  it("round-trips through URL params (Progress -> Exercise)", () => {
    const get = (q: string) => {
      const p = new URLSearchParams(q);
      return (k: string) => p.get(k);
    };
    expect(windowFromParams(get(""))).toBeNull();
    expect(windowToQuery({ preset: "30d" })).toBe("w=30d");
    expect(windowFromParams(get("w=30d"))).toEqual({ preset: "30d" });
    const q = windowToQuery({ preset: "custom", startDate: "2026-01-01", endDate: "2026-02-01" });
    expect(windowFromParams(get(q))).toEqual({ preset: "custom", startDate: "2026-01-01", endDate: "2026-02-01" });
    expect(windowFromParams(get("from=2026-01-01"))).toEqual({ preset: "custom", startDate: "2026-01-01" });
    expect(windowFromParams(get("w=garbage&from=2026-01-01&to=2026-01-09"))).toEqual({ preset: "custom", startDate: "2026-01-01", endDate: "2026-01-09" });
  });
});
