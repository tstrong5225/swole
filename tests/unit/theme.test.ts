import { describe, expect, it } from "vitest";
import {
  ACCENTS,
  ACCENT_INIT_SCRIPT,
  ACCENT_STORAGE_KEY,
  DEFAULT_ACCENT,
  accentById,
  isAccentId,
  readAccent,
  writeAccent,
} from "@/lib/theme";

function mem(initial: Record<string, string> = {}) {
  const m = new Map(Object.entries(initial));
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), m };
}

describe("accent persistence", () => {
  it("defaults to Volt Lime #c6ff3d with dark text", () => {
    expect(DEFAULT_ACCENT).toBe("lime");
    expect(readAccent(mem())).toBe("lime");
    expect(accentById("lime")).toMatchObject({ color: "#c6ff3d", fg: "#0a0a0a" });
  });
  it("offers the five required options", () => {
    expect(ACCENTS.map((a) => [a.id, a.color.toLowerCase(), a.fg])).toEqual([
      ["lime", "#c6ff3d", "#0a0a0a"],
      ["blue", "#3b82f6", "#ffffff"],
      ["crimson", "#ef4444", "#ffffff"],
      ["purple", "#a855f7", "#ffffff"],
      ["orange", "#f97316", "#0a0a0a"],
    ]);
  });
  it("writes then reads back a valid accent", () => {
    const s = mem();
    expect(writeAccent("blue", s)).toBe(true);
    expect(s.m.get(ACCENT_STORAGE_KEY)).toBe("blue");
    expect(readAccent(s)).toBe("blue");
  });
  it("rejects invalid ids on write and falls back to lime on read", () => {
    const s = mem();
    expect(writeAccent("hotpink", s)).toBe(false);
    expect(writeAccent("__proto__", s)).toBe(false);
    expect(s.m.size).toBe(0);
    expect(readAccent(mem({ [ACCENT_STORAGE_KEY]: "hotpink" }))).toBe("lime");
    expect(readAccent(mem({ [ACCENT_STORAGE_KEY]: "constructor" }))).toBe("lime");
    expect(readAccent(mem({ [ACCENT_STORAGE_KEY]: "" }))).toBe("lime");
    expect(isAccentId(42)).toBe(false);
  });
  it("survives throwing or missing storage", () => {
    const bad = { getItem: () => { throw new Error("denied"); }, setItem: () => { throw new Error("denied"); } };
    expect(readAccent(bad)).toBe("lime");
    expect(writeAccent("blue", bad)).toBe(false);
    expect(readAccent(null)).toBe("lime");
    expect(writeAccent("blue", null)).toBe(false);
  });
  it("the pre-paint script applies the stored accent and ignores invalid values", () => {
    const run = (stored: string | null) => {
      const props: Record<string, string> = {};
      const attrs: Record<string, string> = {};
      const el = { style: { setProperty: (k: string, v: string) => (props[k] = v) }, setAttribute: (k: string, v: string) => (attrs[k] = v) };
      new Function("localStorage", "document", ACCENT_INIT_SCRIPT)(
        { getItem: () => stored },
        { documentElement: el },
      );
      return { props, attrs };
    };
    expect(run("blue")).toEqual({ props: { "--accent": "#3B82F6", "--accent-fg": "#ffffff" }, attrs: { "data-accent": "blue" } });
    expect(run("nope").props["--accent"]).toBe("#c6ff3d");
    expect(run(null).props["--accent"]).toBe("#c6ff3d");
  });
});
