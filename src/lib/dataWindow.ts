/**
 * Unified Data Window: one timeframe model shared by Progress, Exercise Analytics and the AI Coach.
 * Pure (no React, no Dexie). Dates are LOCAL calendar days; a window always covers whole days.
 */

export const WINDOW_PRESETS = ["7d", "30d", "90d", "1y", "all", "custom"] as const;
export type WindowPreset = (typeof WINDOW_PRESETS)[number];
export const WINDOW_BUTTONS: Record<WindowPreset, string> = { "7d": "7D", "30d": "30D", "90d": "90D", "1y": "1Y", all: "All", custom: "Custom" };
const PRESET_DAYS: Record<"7d" | "30d" | "90d" | "1y", number> = { "7d": 7, "30d": 30, "90d": 90, "1y": 365 };
const PRESET_NAME: Record<WindowPreset, string> = {
  "7d": "Last 7 days",
  "30d": "Last 30 days",
  "90d": "Last 90 days",
  "1y": "Last year",
  all: "All time",
  custom: "Custom range",
};

const DAY = 86_400_000;
export const DEFAULT_WINDOW: DataWindow = { preset: "90d" };

export interface DataWindow {
  preset: WindowPreset;
  /** Custom only: ISO YYYY-MM-DD (local day). Either may be missing or invalid. */
  startDate?: string;
  endDate?: string;
}

export interface ResolvedWindow {
  preset: WindowPreset;
  /** Human label incl. the date range, e.g. "Last 30 days (2026-12-01 to 2026-12-30)". */
  label: string;
  /** Inclusive bounds in epoch ms; startMs is -Infinity for an open start (All, or Custom with only an end). */
  startMs: number;
  endMs: number;
  /** Finite bounds actually spanned by data/time: used for week counts and the calendar grid. */
  effStartMs: number;
  effEndMs: number;
  /** Whole days spanned by [effStartMs, effEndMs] (>= 1). */
  spanDays: number;
  /** Equal-length period immediately before this one; null when there is none (All, open custom). */
  priorStartMs: number | null;
  priorEndMs: number | null;
  /** Local YYYY-MM-DD of effStartMs / effEndMs. */
  startDate: string;
  endDate: string;
  /** Custom dates were entered start > end and have been swapped. */
  swapped: boolean;
  /** Custom with no usable dates: behaves like All. */
  incomplete: boolean;
}

const pad = (n: number) => String(n).padStart(2, "0");
export const toYmd = (ms: number): string => {
  const d = new Date(ms);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
};
export const startOfDay = (ms: number): number => {
  const d = new Date(ms);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
};
const addDays = (dayStart: number, n: number): number => {
  const d = new Date(dayStart);
  d.setDate(d.getDate() + n);
  return d.getTime();
};
const endOfDay = (ms: number): number => addDays(startOfDay(ms), 1) - 1;

/** Strict local-day parse of YYYY-MM-DD ("2026-02-31" and junk -> null). Returns local midnight. */
export function parseYmd(s: unknown): number | null {
  if (typeof s !== "string") return null;
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s.trim());
  if (!m) return null;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const dt = new Date(y, mo - 1, d);
  if (dt.getFullYear() !== y || dt.getMonth() !== mo - 1 || dt.getDate() !== d) return null;
  return dt.getTime();
}

export const isPreset = (v: unknown): v is WindowPreset => typeof v === "string" && (WINDOW_PRESETS as readonly string[]).includes(v);

/** Validate untrusted input (URL params, localStorage) into a DataWindow; anything odd -> default. */
export function sanitizeWindow(v: unknown): DataWindow {
  if (typeof v !== "object" || v === null) return DEFAULT_WINDOW;
  const o = v as Record<string, unknown>;
  if (!isPreset(o.preset)) return DEFAULT_WINDOW;
  if (o.preset !== "custom") return { preset: o.preset };
  const out: DataWindow = { preset: "custom" };
  if (parseYmd(o.startDate) !== null) out.startDate = String(o.startDate).trim();
  if (parseYmd(o.endDate) !== null) out.endDate = String(o.endDate).trim();
  return out;
}

/**
 * @param earliestMs timestamp of the oldest session (used only to give "All"/open windows a finite
 *   calendar span); pass null/undefined when there is no history.
 */
export function resolveWindow(w: DataWindow, now: number, earliestMs?: number | null): ResolvedWindow {
  const today = startOfDay(now);
  let startMs = -Infinity;
  let endMs = endOfDay(now);
  let swapped = false;
  let incomplete = false;
  let priorStartMs: number | null = null;
  let priorEndMs: number | null = null;

  if (w.preset === "custom") {
    let s = parseYmd(w.startDate);
    let e = parseYmd(w.endDate);
    if (s === null && e === null) incomplete = true;
    if (s !== null && e !== null && s > e) {
      [s, e] = [e, s];
      swapped = true;
    }
    if (s !== null) startMs = s;
    endMs = e !== null ? endOfDay(e) : endOfDay(now);
    if (startMs > endMs) startMs = startOfDay(endMs); // start typed alone in the future
    if (Number.isFinite(startMs)) {
      const days = Math.max(1, Math.round((endOfDay(endMs) + 1 - startMs) / DAY));
      priorEndMs = startMs - 1;
      priorStartMs = addDays(startMs, -days);
    }
  } else if (w.preset !== "all") {
    const n = PRESET_DAYS[w.preset];
    startMs = addDays(today, -(n - 1));
    priorEndMs = startMs - 1;
    priorStartMs = addDays(startMs, -n);
  }

  const effEndMs = Math.min(endMs, endOfDay(now));
  let effStartMs = startMs;
  if (!Number.isFinite(effStartMs)) effStartMs = startOfDay(earliestMs !== null && earliestMs !== undefined && Number.isFinite(earliestMs) ? earliestMs : now);
  if (effStartMs > effEndMs) effStartMs = startOfDay(effEndMs);
  const spanDays = Math.max(1, Math.round((effEndMs + 1 - effStartMs) / DAY));
  const startDate = toYmd(effStartMs);
  const endDate = toYmd(effEndMs);
  const label =
    w.preset === "all" || incomplete
      ? `${w.preset === "all" ? PRESET_NAME.all : "All time (custom dates not set)"} (${startDate} to ${endDate})`
      : `${PRESET_NAME[w.preset]} (${Number.isFinite(startMs) ? startDate : "start of history"} to ${toYmd(endMs)})`;
  return { preset: w.preset, label, startMs, endMs, effStartMs, effEndMs, spanDays, priorStartMs, priorEndMs, startDate, endDate, swapped, incomplete };
}

export const inWindow = (ms: number, w: Pick<ResolvedWindow, "startMs" | "endMs">): boolean => ms >= w.startMs && ms <= w.endMs;
export const inPrior = (ms: number, w: Pick<ResolvedWindow, "priorStartMs" | "priorEndMs">): boolean =>
  w.priorStartMs !== null && w.priorEndMs !== null && ms >= w.priorStartMs && ms <= w.priorEndMs;
export const filterWindow = <T extends { date: number }>(items: T[], w: Pick<ResolvedWindow, "startMs" | "endMs">): T[] =>
  items.filter((x) => inWindow(x.date, w));

// ---- URL params (Progress -> Exercise detail links) -----------------------------------------
export function windowToQuery(w: DataWindow): string {
  const s = sanitizeWindow(w);
  const p = new URLSearchParams({ w: s.preset });
  if (s.preset === "custom") {
    if (s.startDate) p.set("from", s.startDate);
    if (s.endDate) p.set("to", s.endDate);
  }
  return p.toString();
}
/** Read `w`, `from`, `to`. Returns null when the URL carries no window at all. */
export function windowFromParams(get: (key: string) => string | null): DataWindow | null {
  const w = get("w");
  const from = get("from");
  const to = get("to");
  if (!w && !from && !to) return null;
  if (w && isPreset(w) && w !== "custom") return { preset: w };
  return sanitizeWindow({ preset: "custom", startDate: from ?? undefined, endDate: to ?? undefined });
}

// ---- persistence (shared across Progress, Coach, Exercise) ------------------------------------------
export const WINDOW_STORAGE_KEY = "swole.dataWindow";
export const parseStoredWindow = (raw: string | null): DataWindow => {
  if (!raw) return DEFAULT_WINDOW;
  try {
    return sanitizeWindow(JSON.parse(raw));
  } catch {
    return DEFAULT_WINDOW;
  }
};
