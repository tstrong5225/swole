/** Accent colour options, persisted in localStorage and applied via CSS custom properties on <html>. */
export const ACCENT_STORAGE_KEY = "swole-accent";

export interface AccentOption {
  id: string;
  label: string;
  color: string;
  fg: string;
}

export const ACCENTS: readonly AccentOption[] = [
  { id: "lime", label: "Volt Lime", color: "#c6ff3d", fg: "#0a0a0a" },
  { id: "blue", label: "Blue", color: "#3B82F6", fg: "#ffffff" },
  { id: "crimson", label: "Crimson", color: "#EF4444", fg: "#ffffff" },
  { id: "purple", label: "Purple", color: "#A855F7", fg: "#ffffff" },
  { id: "orange", label: "Orange", color: "#F97316", fg: "#0a0a0a" },
];

export const DEFAULT_ACCENT = "lime";

type StorageLike = Pick<Storage, "getItem" | "setItem">;

export function isAccentId(v: unknown): v is string {
  return typeof v === "string" && ACCENTS.some((a) => a.id === v);
}

export function accentById(id: unknown): AccentOption {
  return ACCENTS.find((a) => a.id === id) ?? ACCENTS.find((a) => a.id === DEFAULT_ACCENT)!;
}

/** Stored accent id; unknown/missing/unreadable storage falls back to the default (lime). */
export function readAccent(storage?: StorageLike | null): string {
  try {
    const s = storage === undefined ? globalThis.localStorage : storage;
    const v = s?.getItem(ACCENT_STORAGE_KEY);
    return isAccentId(v) ? v : DEFAULT_ACCENT;
  } catch {
    return DEFAULT_ACCENT;
  }
}

/** Persist a valid accent id. Returns false (and stores nothing) for an invalid id or failing storage. */
export function writeAccent(id: string, storage?: StorageLike | null): boolean {
  if (!isAccentId(id)) return false;
  try {
    const s = storage === undefined ? globalThis.localStorage : storage;
    if (!s) return false;
    s.setItem(ACCENT_STORAGE_KEY, id);
    return true;
  } catch {
    return false;
  }
}

/** Apply an accent to an element's inline style (normally document.documentElement). */
export function applyAccent(id: string, el: HTMLElement = document.documentElement): void {
  const a = accentById(id);
  el.style.setProperty("--accent", a.color);
  el.style.setProperty("--accent-fg", a.fg);
  el.setAttribute("data-accent", a.id);
}

/** Tiny script run in <head> before first paint so a reload never flashes the default accent. */
export const ACCENT_INIT_SCRIPT = `(function(){try{var o=${JSON.stringify(
  Object.fromEntries(ACCENTS.map((a) => [a.id, [a.color, a.fg]])),
)};var k=localStorage.getItem(${JSON.stringify(ACCENT_STORAGE_KEY)});if(!Object.prototype.hasOwnProperty.call(o,k))k=${JSON.stringify(
  DEFAULT_ACCENT,
)};var e=document.documentElement;e.style.setProperty("--accent",o[k][0]);e.style.setProperty("--accent-fg",o[k][1]);e.setAttribute("data-accent",k)}catch(e){}})();`;
