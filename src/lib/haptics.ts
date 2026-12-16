/** Short haptic where supported (Android Chrome). Silent no-op elsewhere. */
export function haptic(pattern: number | number[]): boolean {
  try {
    if (typeof navigator !== "undefined" && typeof navigator.vibrate === "function") return navigator.vibrate(pattern);
  } catch {
    /* blocked by browser policy */
  }
  return false;
}

export const HAPTIC_SET_DONE = 15;
export const HAPTIC_EXERCISE_DONE: number[] = [20, 50, 40];
