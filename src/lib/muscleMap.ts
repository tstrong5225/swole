import { isWorking, setVolumeKg, type ExSession } from "./analytics";
import { inWindow, type ResolvedWindow } from "./dataWindow";
import type { Exercise } from "./types";

/**
 * Body regions drawn on the interactive Front/Back heat map, mapped from Swole's seeded muscle
 * groups (public/seed/muscles.json): Abdominals, Abductors, Adductors, Biceps, Calves, Chest,
 * Forearms, Glutes, Hamstrings, Lats, Lower Back, Middle Back, Neck, Quadriceps, Shoulders,
 * Traps, Triceps.
 */
export const REGION_IDS = [
  "traps", "shoulders", "chest", "biceps", "triceps", "forearms", "abs",
  "lats", "lowerBack", "glutes", "hips", "quads", "hamstrings", "calves",
] as const;
export type RegionId = (typeof REGION_IDS)[number];

export const REGION_LABEL: Record<RegionId, string> = {
  traps: "Traps & Neck",
  shoulders: "Shoulders",
  chest: "Chest",
  biceps: "Biceps",
  triceps: "Triceps",
  forearms: "Forearms",
  abs: "Abs / Core",
  lats: "Upper Back / Lats",
  lowerBack: "Lower Back",
  glutes: "Glutes",
  hips: "Hips (Abductors/Adductors)",
  quads: "Quads",
  hamstrings: "Hamstrings",
  calves: "Calves",
};

const MUSCLE_REGION: Record<string, RegionId> = {
  abdominals: "abs",
  abductors: "hips",
  adductors: "hips",
  biceps: "biceps",
  calves: "calves",
  chest: "chest",
  forearms: "forearms",
  glutes: "glutes",
  hamstrings: "hamstrings",
  lats: "lats",
  "lower back": "lowerBack",
  "middle back": "lats",
  neck: "traps",
  quadriceps: "quads",
  shoulders: "shoulders",
  traps: "traps",
  triceps: "triceps",
};
/** Region for a muscle name (case-insensitive); custom/unknown muscles -> null. */
export const regionOfMuscle = (name: string): RegionId | null => MUSCLE_REGION[name.trim().toLowerCase()] ?? null;

/** Distinct regions an exercise trains as a PRIMARY muscle. */
export function exerciseRegions(ex: Pick<Exercise, "primaryMuscleIds"> | undefined, muscles: Map<string, string>): RegionId[] {
  const out = new Set<RegionId>();
  for (const id of ex?.primaryMuscleIds ?? []) {
    const r = regionOfMuscle(muscles.get(id) ?? "");
    if (r) out.add(r);
  }
  return [...out];
}

export type HeatLevel = "untrained" | "under" | "optimal" | "high";
export const HEAT_LABEL: Record<HeatLevel, string> = { untrained: "Untrained", under: "Under-trained", optimal: "Optimal", high: "High Volume" };
/** Weekly working-set thresholds per region. */
export const UNDER_BELOW = 6;
export const HIGH_ABOVE = 20;
export const RECOVERING_MS = 48 * 3_600_000;

export function heatLevel(weeklySets: number): HeatLevel {
  if (!(weeklySets > 0)) return "untrained";
  if (weeklySets < UNDER_BELOW) return "under";
  return weeklySets > HIGH_ABOVE ? "high" : "optimal";
}

export interface RegionExercise {
  exerciseId: string;
  name: string;
  sets: number;
  volumeKg: number;
}
export interface RegionStat {
  id: RegionId;
  label: string;
  sets: number;
  volumeKg: number;
  lastMs: number | null;
  /** sets / weeks in the window. */
  weeklySets: number;
  level: HeatLevel;
  /** Trained within the last 48h (still recovering). */
  recovering: boolean;
  exercises: RegionExercise[];
}
export interface HeatMap {
  regions: Record<RegionId, RegionStat>;
  weeks: number;
  /** Working sets on exercises with no mappable primary muscle (custom muscles). */
  unmappedSets: number;
}

/** Working sets / volume per body region for sessions inside `win` (each set counts once per distinct region). */
export function computeHeatMap(
  sessions: ExSession[],
  exercises: Map<string, Exercise>,
  muscles: Map<string, string>,
  win: ResolvedWindow,
  now: number,
): HeatMap {
  const weeks = Math.max(1, win.spanDays / 7);
  const acc = new Map<RegionId, { sets: number; vol: number; last: number | null; ex: Map<string, RegionExercise> }>();
  let unmappedSets = 0;
  for (const s of sessions) {
    if (!inWindow(s.date, win)) continue;
    const working = s.sets.filter(isWorking);
    if (!working.length) continue;
    const ex = exercises.get(s.exerciseId);
    const regs = exerciseRegions(ex, muscles);
    if (!regs.length) {
      unmappedSets += working.length;
      continue;
    }
    const vol = working.reduce((a, w) => a + setVolumeKg(w, s.type), 0);
    for (const r of regs) {
      const cur = acc.get(r) ?? { sets: 0, vol: 0, last: null, ex: new Map<string, RegionExercise>() };
      cur.sets += working.length;
      cur.vol += vol;
      cur.last = cur.last === null ? s.date : Math.max(cur.last, s.date);
      const e = cur.ex.get(s.exerciseId) ?? { exerciseId: s.exerciseId, name: ex?.name ?? "Unknown exercise", sets: 0, volumeKg: 0 };
      e.sets += working.length;
      e.volumeKg += vol;
      cur.ex.set(s.exerciseId, e);
      acc.set(r, cur);
    }
  }
  const regions = {} as Record<RegionId, RegionStat>;
  for (const id of REGION_IDS) {
    const a = acc.get(id);
    const weekly = a ? a.sets / weeks : 0;
    regions[id] = {
      id,
      label: REGION_LABEL[id],
      sets: a?.sets ?? 0,
      volumeKg: a?.vol ?? 0,
      lastMs: a?.last ?? null,
      weeklySets: Math.round(weekly * 10) / 10,
      level: heatLevel(weekly),
      recovering: a?.last != null && now - a.last < RECOVERING_MS && now - a.last >= 0,
      exercises: a ? [...a.ex.values()].sort((x, y) => y.sets - x.sets || x.name.localeCompare(y.name)) : [],
    };
  }
  return { regions, weeks, unmappedSets };
}
