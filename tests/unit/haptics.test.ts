import { afterEach, describe, expect, it, vi } from "vitest";
import { haptic } from "@/lib/haptics";

afterEach(() => vi.unstubAllGlobals());

describe("haptic", () => {
  it("is a silent no-op without navigator.vibrate", () => {
    vi.stubGlobal("navigator", {});
    expect(haptic(10)).toBe(false);
  });
  it("calls vibrate with the pattern", () => {
    const vibrate = vi.fn(() => true);
    vi.stubGlobal("navigator", { vibrate });
    expect(haptic([1, 2])).toBe(true);
    expect(vibrate).toHaveBeenCalledWith([1, 2]);
  });
  it("swallows errors", () => {
    vi.stubGlobal("navigator", { vibrate: () => { throw new Error("blocked"); } });
    expect(haptic(5)).toBe(false);
  });
});
