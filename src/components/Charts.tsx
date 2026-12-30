"use client";

import { useId, useState } from "react";

export interface ChartPoint {
  /** Epoch ms (x position for the line chart) or bucket start. */
  x: number;
  y: number;
  /** X-axis / tooltip label. */
  label: string;
  /** Highlight (e.g. a PR). */
  badge?: boolean;
}

const W = 320;
const H = 150;
const PAD = { l: 38, r: 10, t: 10, b: 22 };

function niceMax(v: number): number {
  if (!(v > 0)) return 1;
  const p = 10 ** Math.floor(Math.log10(v));
  const f = v / p;
  return (f <= 1 ? 1 : f <= 2 ? 2 : f <= 5 ? 5 : 10) * p;
}
const fmt = (n: number) => (Math.abs(n) >= 10000 ? `${Math.round(n / 1000)}k` : Math.abs(n) >= 1000 ? `${(n / 1000).toFixed(1)}k` : String(Math.round(n * 10) / 10));

function Frame({ title, unit, children, tip, points }: { title: string; unit: string; children: React.ReactNode; tip: ChartPoint | null; points: ChartPoint[] }) {
  return (
    <figure className="mt-3" aria-label={title}>
      <figcaption className="flex items-baseline justify-between text-sm">
        <span className="font-medium">{title}</span>
        <span className="tabular-nums text-muted" aria-live="polite">
          {tip ? `${tip.label}: ${fmt(tip.y)} ${unit}`.trim() : unit}
        </span>
      </figcaption>
      {children}
      <details className="text-xs text-muted">
        <summary className="cursor-pointer py-1">Data table</summary>
        <table className="w-full">
          <tbody>
            {points.map((p, i) => (
              <tr key={i}>
                <td>{p.label}</td>
                <td className="text-right tabular-nums">{fmt(p.y)} {unit}{p.badge ? " · PR" : ""}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </details>
    </figure>
  );
}

function Axes({ max, min = 0, unit }: { max: number; min?: number; unit?: string }) {
  void unit;
  return (
    <>
      {[0, 0.5, 1].map((f) => {
        const y = PAD.t + (H - PAD.t - PAD.b) * (1 - f);
        return (
          <g key={f}>
            <line x1={PAD.l} x2={W - PAD.r} y1={y} y2={y} stroke="var(--border)" strokeWidth="1" />
            <text x={PAD.l - 4} y={y + 3} textAnchor="end" fontSize="9" fill="var(--muted)">
              {fmt(min + (max - min) * f)}
            </text>
          </g>
        );
      })}
    </>
  );
}

/** Line/area chart over time with PR dots and a tap/hover tooltip. Single series, accent colored. */
export function LineChart({ title, unit, points: raw, empty = "Not enough data yet." }: { title: string; unit: string; points: ChartPoint[]; empty?: string }) {
  const [hover, setHover] = useState<number | null>(null);
  const gid = useId();
  const points = raw.filter((p) => Number.isFinite(p.x) && Number.isFinite(p.y));
  if (points.length === 0) return <p className="mt-3 text-sm text-muted">{title}: {empty}</p>;
  const xs = points.map((p) => p.x);
  const x0 = Math.min(...xs);
  const x1 = Math.max(...xs);
  const ys = points.map((p) => p.y);
  const hi = Math.max(...ys);
  const lo = Math.min(...ys);
  const span = niceMax(hi - Math.min(0, lo)) || 1;
  const min = lo >= 0 && lo > hi * 0.5 ? Math.floor(lo * 0.9) : Math.min(0, lo);
  const max = lo >= 0 && lo > hi * 0.5 ? Math.max(min + 1, Math.ceil(hi * 1.05)) : span;
  const sx = (x: number) => PAD.l + (x1 === x0 ? (W - PAD.l - PAD.r) / 2 : ((x - x0) / (x1 - x0)) * (W - PAD.l - PAD.r));
  const sy = (y: number) => PAD.t + (H - PAD.t - PAD.b) * (1 - (y - min) / (max - min || 1));
  const d = points.map((p, i) => `${i ? "L" : "M"}${sx(p.x).toFixed(1)},${sy(p.y).toFixed(1)}`).join(" ");
  const area = `${d} L${sx(points[points.length - 1].x).toFixed(1)},${H - PAD.b} L${sx(points[0].x).toFixed(1)},${H - PAD.b} Z`;
  const pick = (clientX: number, el: SVGSVGElement) => {
    const r = el.getBoundingClientRect();
    const x = ((clientX - r.left) / r.width) * W;
    let best = 0;
    points.forEach((p, i) => {
      if (Math.abs(sx(p.x) - x) < Math.abs(sx(points[best].x) - x)) best = i;
    });
    setHover(best);
  };
  const tip = hover !== null ? points[hover] : null;
  return (
    <Frame title={title} unit={unit} tip={tip} points={points}>
      <svg
        viewBox={`0 0 ${W} ${H}`}
        role="img"
        aria-label={`${title}: ${points.length} points, latest ${fmt(points[points.length - 1].y)} ${unit}`}
        className="mt-1 h-auto w-full touch-pan-y"
        onPointerMove={(e) => pick(e.clientX, e.currentTarget)}
        onPointerDown={(e) => pick(e.clientX, e.currentTarget)}
        onPointerLeave={() => setHover(null)}
      >
        <defs>
          <linearGradient id={gid} x1="0" x2="0" y1="0" y2="1">
            <stop offset="0" stopColor="var(--accent)" stopOpacity="0.28" />
            <stop offset="1" stopColor="var(--accent)" stopOpacity="0" />
          </linearGradient>
        </defs>
        <Axes max={max} min={min} />
        {points.length > 1 && <path d={area} fill={`url(#${gid})`} />}
        <path d={d} fill="none" stroke="var(--accent)" strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" />
        {points.map((p, i) => (
          <circle
            key={i}
            cx={sx(p.x)}
            cy={sy(p.y)}
            r={p.badge ? 4.5 : 3}
            fill={p.badge ? "var(--accent)" : "var(--surface)"}
            stroke={p.badge ? "var(--surface)" : "var(--accent)"}
            strokeWidth="2"
          />
        ))}
        {tip && <line x1={sx(tip.x)} x2={sx(tip.x)} y1={PAD.t} y2={H - PAD.b} stroke="var(--muted)" strokeDasharray="3 3" />}
        <text x={PAD.l} y={H - 6} fontSize="9" fill="var(--muted)">{points[0].label}</text>
        <text x={W - PAD.r} y={H - 6} fontSize="9" textAnchor="end" fill="var(--muted)">{points[points.length - 1].label}</text>
      </svg>
      {points.some((p) => p.badge) && <p className="text-xs text-accent">● Filled dots are PRs</p>}
    </Frame>
  );
}

/** Rounded-top bar chart; the last bar is accent, earlier bars a softer tint. */
export function BarChart({ title, unit, points }: { title: string; unit: string; points: ChartPoint[] }) {
  const [hover, setHover] = useState<number | null>(null);
  if (points.length === 0) return <p className="mt-3 text-sm text-muted">{title}: no data yet.</p>;
  const max = niceMax(Math.max(...points.map((p) => p.y)));
  const slot = (W - PAD.l - PAD.r) / points.length;
  const bw = Math.max(3, Math.min(26, slot - 4));
  const tip = hover !== null ? points[hover] : null;
  return (
    <Frame title={title} unit={unit} tip={tip} points={points}>
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`${title}: ${points.length} bars`} className="mt-1 h-auto w-full" onPointerLeave={() => setHover(null)}>
        <Axes max={max} />
        {points.map((p, i) => {
          const h = (H - PAD.t - PAD.b) * (p.y / max);
          const x = PAD.l + slot * i + (slot - bw) / 2;
          const y = H - PAD.b - h;
          return (
            <g key={i} onPointerEnter={() => setHover(i)} onPointerDown={() => setHover(i)}>
              <rect x={PAD.l + slot * i} y={PAD.t} width={slot} height={H - PAD.t - PAD.b} fill="transparent" />
              {p.y > 0 && (
                <rect x={x} y={y} width={bw} height={Math.max(1, h)} rx={Math.min(3, bw / 2)} fill="var(--accent)" opacity={i === points.length - 1 || hover === i ? 1 : 0.55} />
              )}
            </g>
          );
        })}
        <text x={PAD.l} y={H - 6} fontSize="9" fill="var(--muted)">{points[0].label}</text>
        <text x={W - PAD.r} y={H - 6} fontSize="9" textAnchor="end" fill="var(--muted)">{points[points.length - 1].label}</text>
      </svg>
    </Frame>
  );
}

/** Horizontal bars: one row per label; the lowest values stand out via a muted vs accent split. */
export function HBars({ rows, unit, flagBelow }: { rows: { label: string; value: number }[]; unit: string; flagBelow?: number }) {
  const max = Math.max(1, ...rows.map((r) => r.value));
  return (
    <ul className="mt-2 space-y-2">
      {rows.map((r) => {
        const low = flagBelow !== undefined && r.value < flagBelow;
        return (
          <li key={r.label} className="flex items-center gap-2 text-sm" data-low={low}>
            <span className="w-24 shrink-0 truncate">{r.label}</span>
            <span className="h-3 flex-1 rounded-full bg-surface-2" aria-hidden="true">
              <span className="block h-3 rounded-full" style={{ width: `${(r.value / max) * 100}%`, background: low ? "#fb923c" : "var(--accent)" }} />
            </span>
            <span className="w-16 shrink-0 text-right tabular-nums text-muted">
              {Math.round(r.value * 10) / 10} {unit}
            </span>
          </li>
        );
      })}
    </ul>
  );
}
