import { db, newRow, softDelete, touch, type SwoleDB } from "./db";
import { inWindow, type ResolvedWindow } from "./dataWindow";
import { convertWeight, roundTo } from "./units";
import type { BodyMetric, WeightUnit } from "./types";

/** Optional bodyweight log, stored in the existing `bodyMetric` table (metric = "bodyweight"). */
export const BODYWEIGHT_METRIC = "bodyweight";
/** Sanity limits, in kg (≈ 22–1540 lbs). */
const MIN_KG = 10;
const MAX_KG = 700;

export const isUnit = (u: unknown): u is WeightUnit => u === "lbs" || u === "kg";

/** Entered value -> true when it is a plausible bodyweight in `unit`. */
export function validBodyweight(value: unknown, unit: WeightUnit): value is number {
  if (typeof value !== "number" || !Number.isFinite(value)) return false;
  const kg = convertWeight(value, unit, "kg");
  return kg >= MIN_KG && kg <= MAX_KG;
}

export interface BodyweightEntry {
  id: string;
  /** Epoch ms of the measurement. */
  at: number;
  /** As entered, in `unit`. */
  value: number;
  unit: WeightUnit;
  kg: number;
}

/** Live, valid bodyweight rows, oldest first. Rows with a bad unit/value are ignored, never thrown on. */
export function toEntries(rows: BodyMetric[]): BodyweightEntry[] {
  const out: BodyweightEntry[] = [];
  for (const r of rows) {
    if (r.deletedAt !== null || r.metric !== BODYWEIGHT_METRIC || !isUnit(r.unit) || !validBodyweight(r.value, r.unit) || !Number.isFinite(r.measuredAt)) continue;
    out.push({ id: r.id, at: r.measuredAt, value: r.value, unit: r.unit, kg: convertWeight(r.value, r.unit, "kg") });
  }
  return out.sort((a, b) => a.at - b.at || a.id.localeCompare(b.id));
}

export async function listBodyweight(d: SwoleDB = db): Promise<BodyweightEntry[]> {
  return toEntries(await d.bodyMetric.where("metric").equals(BODYWEIGHT_METRIC).toArray());
}

export async function logBodyweight(value: number, unit: WeightUnit, measuredAt: number = Date.now(), d: SwoleDB = db): Promise<BodyMetric | null> {
  if (!validBodyweight(value, unit) || !Number.isFinite(measuredAt)) return null;
  const row = newRow({ metric: BODYWEIGHT_METRIC, value: roundTo(value, 1), unit, measuredAt }) as BodyMetric;
  await d.bodyMetric.add(row);
  return row;
}

export async function updateBodyweight(id: string, value: number, unit: WeightUnit, d: SwoleDB = db): Promise<boolean> {
  if (!validBodyweight(value, unit)) return false;
  const cur = await d.bodyMetric.get(id);
  if (!cur || cur.deletedAt !== null || cur.metric !== BODYWEIGHT_METRIC) return false;
  await touch(d.bodyMetric, id, { value: roundTo(value, 1), unit });
  return true;
}

/** Soft delete (consistent with every other table; the row stays for merge/sync tombstones). */
export async function deleteBodyweight(id: string, d: SwoleDB = db): Promise<void> {
  const cur = await d.bodyMetric.get(id);
  if (cur && cur.metric === BODYWEIGHT_METRIC) await softDelete(d.bodyMetric, id);
}

/** Bodyweight (kg) in force at `ms`: latest entry at or before it, else the first entry (null if none). */
export function bodyweightKgAt(entries: BodyweightEntry[], ms: number): number | null {
  if (!entries.length) return null;
  let cur: BodyweightEntry | null = null;
  for (const e of entries) {
    if (e.at <= ms) cur = e;
    else break;
  }
  return (cur ?? entries[0]).kg;
}

/** Entries inside the window, oldest first. */
export const bodyweightInWindow = (entries: BodyweightEntry[], win: ResolvedWindow): BodyweightEntry[] => entries.filter((e) => inWindow(e.at, win));

/** e1RM ÷ bodyweight (both kg), 2 decimals; null when either is missing or not positive/finite. */
export function relativeStrength(e1rmKg: number | null, bodyweightKg: number | null): number | null {
  if (e1rmKg === null || bodyweightKg === null) return null;
  if (!Number.isFinite(e1rmKg) || !Number.isFinite(bodyweightKg) || e1rmKg <= 0 || bodyweightKg <= 0) return null;
  return roundTo(e1rmKg / bodyweightKg, 2);
}
export const formatRelative = (r: number | null): string => (r === null ? "—" : `${r.toFixed(2)}× BW`);

export interface BodyweightSummary {
  count: number;
  latestKg: number | null;
  latestAt: number | null;
  /** Latest minus first inside the window (kg); null with < 2 entries. */
  changeKg: number | null;
}
export function summarizeBodyweight(inWin: BodyweightEntry[]): BodyweightSummary {
  const last = inWin.at(-1) ?? null;
  return {
    count: inWin.length,
    latestKg: last?.kg ?? null,
    latestAt: last?.at ?? null,
    changeKg: inWin.length >= 2 ? last!.kg - inWin[0].kg : null,
  };
}
