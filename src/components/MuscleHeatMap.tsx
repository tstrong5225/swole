"use client";

import { useState } from "react";
import { fromKg } from "@/lib/analytics";
import { HEAT_LABEL, REGION_IDS, type HeatLevel, type HeatMap, type RegionId } from "@/lib/muscleMap";
import type { WeightUnit } from "@/lib/types";
import { roundTo } from "@/lib/units";

export const HEAT_COLOR: Record<HeatLevel, string> = {
  untrained: "#2a2a2a",
  under: "#60a5fa",
  optimal: "#22c55e",
  high: "#f97316",
};

type Shape = { d: string };
/** Hand-drawn silhouettes in a 100 x 200 box. Regions are tappable; shapes are shared across both sides of the body. */
const FRONT: Partial<Record<RegionId, Shape[]>> = {
  traps: [{ d: "M44 21h12l2 8 9 4-6 4-8-5-8 5-6-4 9-4z" }],
  shoulders: [{ d: "M22 36q-8 4-8 13 2 6 9 5 6-6 6-16z" }, { d: "M78 36q8 4 8 13-2 6-9 5-6-6-6-16z" }],
  chest: [{ d: "M49 38q-9-3-16 3-2 10 3 16 7 3 13-1z" }, { d: "M51 38q9-3 16 3 2 10-3 16-7 3-13-1z" }],
  biceps: [{ d: "M13 52q-4 10-1 22 6 3 10 0 2-12-1-21z" }, { d: "M87 52q4 10 1 22-6 3-10 0-2-12 1-21z" }],
  forearms: [{ d: "M11 78q-3 12-2 24l9 2q3-12 3-25z" }, { d: "M89 78q3 12 2 24l-9 2q-3-12-3-25z" }],
  abs: [{ d: "M41 61h18l-1 36q-8 5-16 0z" }],
  hips: [{ d: "M30 98q-4 6-1 12l7 1q1-7-2-13z" }, { d: "M70 98q4 6 1 12l-7 1q-1-7 2-13z" }, { d: "M47 110h6l-1 22h-4z" }],
  quads: [{ d: "M34 106q8-4 13 1l-1 44q-7 5-12 1-3-24 0-46z" }, { d: "M66 106q-8-4-13 1l1 44q7 5 12 1 3-24 0-46z" }],
  calves: [{ d: "M36 158q6-3 10 0-1 18-3 30h-4q-4-14-3-30z" }, { d: "M64 158q-6-3-10 0 1 18 3 30h4q4-14 3-30z" }],
};
const BACK: Partial<Record<RegionId, Shape[]>> = {
  traps: [{ d: "M44 21h12l12 14-18 20-18-20z" }],
  shoulders: FRONT.shoulders,
  lats: [{ d: "M31 42q-4 20 6 40l12 4V57z" }, { d: "M69 42q4 20-6 40l-12 4V57z" }],
  triceps: [{ d: "M13 52q-4 10-1 22 6 3 10 0 2-12-1-21z" }, { d: "M87 52q4 10 1 22-6 3-10 0-2-12 1-21z" }],
  forearms: FRONT.forearms,
  lowerBack: [{ d: "M41 88h18l2 17q-11 4-22 0z" }],
  glutes: [{ d: "M37 106q12-4 13 2 0 12-8 16-8-2-5-18z" }, { d: "M63 106q-12-4-13 2 0 12 8 16 8-2 5-18z" }],
  hamstrings: [{ d: "M34 128q8-4 13 0l-1 28q-7 4-11 0-3-14-1-28z" }, { d: "M66 128q-8-4-13 0l1 28q7 4 11 0 3-14 1-28z" }],
  calves: [{ d: "M35 160q7-4 11 0-1 16-3 28h-5q-5-14-3-28z" }, { d: "M65 160q-7-4-11 0 1 16 3 28h5q5-14 3-28z" }],
};
const BODY_OUTLINE = [
  "M50 4a9 9 0 1 0 .01 0z",
  "M32 34q18-8 36 0l-2 66q-16 8-32 0z",
  "M31 36q-18 4-19 36l-3 34 11 2 5-34q5-12 8-22z",
  "M69 36q18 4 19 36l3 34-11 2-5-34q-5-12-8-22z",
  "M33 100h34l-2 96H52l-2-72-2 72H35z",
];

function Body({
  title,
  shapes,
  map,
  selected,
  onSelect,
}: {
  title: string;
  shapes: Partial<Record<RegionId, Shape[]>>;
  map: HeatMap;
  selected: RegionId | null;
  onSelect: (id: RegionId) => void;
}) {
  return (
    <figure className="min-w-0 flex-1">
      <svg viewBox="0 0 100 200" role="group" aria-label={`${title} view muscle map`} className="mx-auto block h-auto w-full max-w-[170px]">
        {BODY_OUTLINE.map((d, i) => (
          <path key={i} d={d} fill="#161616" stroke="#2c2c2c" strokeWidth="1" />
        ))}
        {(Object.keys(shapes) as RegionId[]).map((id) => {
          const r = map.regions[id];
          const isSel = selected === id;
          const label = `${r.label}: ${r.sets} working sets, ${HEAT_LABEL[r.level]}${r.recovering ? ", recovering" : ""}`;
          return (
            <g
              key={id}
              role="button"
              tabIndex={0}
              aria-label={label}
              aria-pressed={isSel}
              data-testid={`muscle-${id}`}
              data-level={r.level}
              onClick={() => onSelect(id)}
              onKeyDown={(e) => {
                if (e.key === "Enter" || e.key === " ") {
                  e.preventDefault();
                  onSelect(id);
                }
              }}
              className="cursor-pointer outline-none"
              style={{ touchAction: "manipulation" }}
            >
              {shapes[id]!.map((s, i) => (
                <path
                  key={i}
                  d={s.d}
                  fill={HEAT_COLOR[r.level]}
                  fillOpacity={r.level === "untrained" ? 1 : 0.9}
                  stroke={isSel ? "#ffffff" : r.recovering ? "#facc15" : "#0a0a0a"}
                  strokeWidth={isSel ? 2 : r.recovering ? 1.2 : 0.8}
                  strokeDasharray={!isSel && r.recovering ? "2 1.5" : undefined}
                  strokeLinejoin="round"
                />
              ))}
            </g>
          );
        })}
      </svg>
      <figcaption className="mt-1 text-center text-xs font-medium text-muted">{title}</figcaption>
    </figure>
  );
}

const fmtDate = (ms: number) => new Date(ms).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });

export function MuscleHeatMapCard({
  map,
  unit,
  now,
  windowLabel,
  onPickExercise,
}: {
  map: HeatMap;
  unit: WeightUnit;
  now: number;
  windowLabel: string;
  onPickExercise: (exerciseId: string) => void;
}) {
  const [sel, setSel] = useState<RegionId | null>(null);
  const r = sel ? map.regions[sel] : null;
  const any = REGION_IDS.some((id) => map.regions[id].sets > 0);
  return (
    <section className="mt-4 rounded-2xl border border-border bg-surface p-4" aria-label="Muscle heat map" data-testid="muscle-heatmap">
      <h2 className="font-semibold">Muscle heat map</h2>
      <p className="text-sm text-muted">Working sets per week in the selected window. Tap a muscle.</p>
      <div className="mt-2 flex gap-2">
        <Body title="Front" shapes={FRONT} map={map} selected={sel} onSelect={setSel} />
        <Body title="Back" shapes={BACK} map={map} selected={sel} onSelect={setSel} />
      </div>
      <ul className="mt-2 grid grid-cols-2 gap-x-2 gap-y-1 text-xs" aria-label="Legend">
        {(Object.keys(HEAT_LABEL) as HeatLevel[]).map((l) => (
          <li key={l} className="flex items-center gap-1.5">
            <span aria-hidden className="inline-block h-3 w-3 shrink-0 rounded-sm border border-border" style={{ background: HEAT_COLOR[l] }} />
            <span>
              {HEAT_LABEL[l]}
              <span className="text-muted">{l === "untrained" ? " · 0/wk" : l === "under" ? " · <6/wk" : l === "optimal" ? " · 6–20/wk" : " · >20/wk"}</span>
            </span>
          </li>
        ))}
        <li className="col-span-2 flex items-center gap-1.5 text-muted">
          <span aria-hidden className="inline-block h-3 w-3 shrink-0 rounded-sm border border-dashed" style={{ borderColor: "#facc15" }} />
          Dashed outline = trained in the last 48h (recovering)
        </li>
      </ul>
      <div className="mt-2 flex flex-wrap gap-1" role="group" aria-label="Choose a muscle">
        {REGION_IDS.map((id) => (
          <button
            key={id}
            type="button"
            aria-pressed={sel === id}
            data-testid={`chip-${id}`}
            onClick={() => setSel(id)}
            className={`min-h-9 rounded-full border px-2.5 text-xs ${sel === id ? "border-white bg-surface-2 font-semibold" : "border-border"}`}
          >
            <span aria-hidden className="mr-1 inline-block h-2 w-2 rounded-full" style={{ background: HEAT_COLOR[map.regions[id].level] }} />
            {map.regions[id].label.replace(/ \(.*\)/, "")}
          </button>
        ))}
      </div>
      <div className="mt-3 rounded-xl border border-border bg-surface-2 p-3" data-testid="muscle-detail" aria-live="polite">
        {!r ? (
          <p className="text-sm text-muted">
            {any ? "Tap any muscle for its sets, volume, last session and exercises." : `No working sets in ${windowLabel}.`}
          </p>
        ) : (
          <>
            <div className="flex items-baseline justify-between gap-2">
              <h3 className="font-semibold">{r.label}</h3>
              <span className="shrink-0 rounded-full px-2 py-0.5 text-xs font-semibold text-black" style={{ background: HEAT_COLOR[r.level] }}>
                {HEAT_LABEL[r.level]}
              </span>
            </div>
            <dl className="mt-2 grid grid-cols-3 gap-2 text-center">
              <div>
                <dt className="text-xs text-muted">Working sets</dt>
                <dd className="font-semibold tabular-nums" data-testid="muscle-sets">{r.sets}</dd>
              </div>
              <div>
                <dt className="text-xs text-muted">Volume ({unit})</dt>
                <dd className="font-semibold tabular-nums" data-testid="muscle-volume">{Math.round(fromKg(r.volumeKg, unit)).toLocaleString()}</dd>
              </div>
              <div>
                <dt className="text-xs text-muted">Per week</dt>
                <dd className="font-semibold tabular-nums">{r.weeklySets}</dd>
              </div>
            </dl>
            <p className="mt-2 text-sm text-muted" data-testid="muscle-last">
              {r.lastMs === null ? "Not trained in this window." : `Last trained ${fmtDate(r.lastMs)}${r.recovering ? " · still recovering" : ` · ${Math.max(0, Math.floor((now - r.lastMs) / 86_400_000))}d ago`}`}
            </p>
            {r.exercises.length > 0 && (
              <ul className="mt-1 space-y-1" aria-label={`${r.label} exercises`}>
                {r.exercises.slice(0, 8).map((e) => (
                  <li key={e.exerciseId}>
                    <button type="button" onClick={() => onPickExercise(e.exerciseId)} className="flex min-h-11 w-full items-center justify-between gap-2 rounded-lg px-2 text-left active:bg-surface">
                      <span className="min-w-0 truncate text-accent">{e.name}</span>
                      <span className="shrink-0 text-xs tabular-nums text-muted">
                        {e.sets} sets · {roundTo(fromKg(e.volumeKg, unit), 0).toLocaleString()} {unit}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </>
        )}
      </div>
      {map.unmappedSets > 0 && <p className="mt-2 text-xs text-muted">{map.unmappedSets} sets on exercises without a mapped muscle aren&apos;t shown.</p>}
    </section>
  );
}
