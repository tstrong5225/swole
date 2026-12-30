"use client";

import { useState } from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { fromKg } from "@/lib/analytics";
import {
  bodyweightInWindow,
  deleteBodyweight,
  listBodyweight,
  logBodyweight,
  summarizeBodyweight,
  updateBodyweight,
  validBodyweight,
} from "@/lib/bodyweight";
import { parseYmd, toYmd, type ResolvedWindow } from "@/lib/dataWindow";
import type { WeightUnit } from "@/lib/types";
import { roundTo } from "@/lib/units";
import { LineChart } from "./Charts";

const dayLabel = (t: number) => new Date(t).toLocaleDateString(undefined, { month: "short", day: "numeric" });
const MAX_RECENT = 6;

/** Optional bodyweight log (Dexie `bodyMetric`, metric = "bodyweight") with a chart over the Data Window. */
export function BodyweightCard({ unit, win, now }: { unit: WeightUnit; win: ResolvedWindow; now: number }) {
  const entries = useLiveQuery(() => listBodyweight(), []);
  const [value, setValue] = useState("");
  const [date, setDate] = useState(() => toYmd(now));
  const [error, setError] = useState<string | null>(null);
  const [editId, setEditId] = useState<string | null>(null);
  const [editValue, setEditValue] = useState("");
  const today = toYmd(now);

  const all = entries ?? [];
  const inWin = bodyweightInWindow(all, win);
  const sum = summarizeBodyweight(inWin);
  const disp = (kg: number) => roundTo(fromKg(kg, unit), 1);
  const recent = [...all].reverse().slice(0, MAX_RECENT);

  async function add() {
    const n = Number(value);
    if (!value.trim() || !validBodyweight(n, unit)) {
      setError(`Enter a bodyweight in ${unit} (for example ${unit === "kg" ? "82.5" : "182"}).`);
      return;
    }
    const day = parseYmd(date);
    if (day === null || date > today) {
      setError("Pick a valid date that isn't in the future.");
      return;
    }
    // Today logs "now"; other days log midday so they sort sensibly.
    const at = date === today ? Date.now() : day + 12 * 3_600_000;
    const row = await logBodyweight(n, unit, at);
    if (!row) {
      setError("That bodyweight couldn't be saved.");
      return;
    }
    setError(null);
    setValue("");
  }

  async function saveEdit(id: string) {
    const n = Number(editValue);
    if (!editValue.trim() || !(await updateBodyweight(id, n, unit))) {
      setError(`Enter a bodyweight in ${unit}.`);
      return;
    }
    setError(null);
    setEditId(null);
  }

  return (
    <section className="mt-4 rounded-2xl border border-border bg-surface p-4" aria-label="Bodyweight" data-testid="bodyweight-card">
      <h2 className="font-semibold">Bodyweight</h2>
      <p className="text-sm text-muted">Optional. Powers relative strength (e1RM ÷ bodyweight) on exercises.</p>
      <form
        className="mt-2 grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto] items-end gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          void add();
        }}
      >
        <label className="min-w-0 text-xs text-muted">
          Bodyweight ({unit})
          <input
            aria-label={`Bodyweight (${unit})`}
            inputMode="decimal"
            value={value}
            onChange={(e) => setValue(e.target.value)}
            placeholder={unit === "kg" ? "82.5" : "182"}
            className="mt-0.5 h-11 w-full min-w-0 rounded-lg border border-border bg-surface-2 px-2 text-base text-fg"
          />
        </label>
        <label className="min-w-0 text-xs text-muted">
          Date
          <input
            aria-label="Bodyweight date"
            type="date"
            max={today}
            value={date}
            onChange={(e) => setDate(e.target.value)}
            className="mt-0.5 h-11 w-full min-w-0 rounded-lg border border-border bg-surface-2 px-2 text-sm text-fg"
          />
        </label>
        <button type="submit" className="h-11 rounded-lg bg-accent px-3 text-sm font-semibold text-accent-fg">
          Log Bodyweight
        </button>
      </form>
      {error && (
        <p role="alert" className="mt-1 text-sm text-red-400" data-testid="bodyweight-error">
          {error}
        </p>
      )}

      {inWin.length === 0 ? (
        <p className="mt-3 text-sm text-muted" data-testid="bodyweight-empty">
          {all.length === 0 ? "No bodyweight logged yet." : "No bodyweight entries in this window."}
        </p>
      ) : (
        <>
          <p className="mt-3 text-sm text-muted" data-testid="bodyweight-summary">
            Latest <b className="text-fg">{disp(sum.latestKg!)} {unit}</b>
            {sum.changeKg !== null && (
              <>
                {" · "}
                <span className={sum.changeKg === 0 ? "" : sum.changeKg > 0 ? "text-amber-300" : "text-accent"}>
                  {sum.changeKg > 0 ? "+" : ""}
                  {disp(sum.changeKg)} {unit}
                </span>{" "}
                in window
              </>
            )}
          </p>
          <LineChart title="Bodyweight" unit={unit} points={inWin.map((e) => ({ x: e.at, y: disp(e.kg), label: dayLabel(e.at) }))} />
        </>
      )}

      {recent.length > 0 && (
        <ul className="mt-2 divide-y divide-border" aria-label="Recent bodyweight entries">
          {recent.map((e) => (
            <li key={e.id} className="flex min-h-11 items-center justify-between gap-2 py-1 text-sm" data-testid="bodyweight-entry">
              <span className="shrink-0 text-muted">{new Date(e.at).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" })}</span>
              {editId === e.id ? (
                <span className="flex min-w-0 items-center gap-1">
                  <input
                    aria-label="Edit bodyweight"
                    inputMode="decimal"
                    autoFocus
                    value={editValue}
                    onChange={(ev) => setEditValue(ev.target.value)}
                    className="h-10 w-20 min-w-0 rounded-lg border border-border bg-surface-2 px-2 text-base"
                  />
                  <button type="button" onClick={() => void saveEdit(e.id)} className="h-10 rounded-lg bg-accent px-2 text-sm font-semibold text-accent-fg">
                    Save
                  </button>
                  <button type="button" onClick={() => setEditId(null)} className="h-10 rounded-lg px-2 text-sm text-muted">
                    Cancel
                  </button>
                </span>
              ) : (
                <span className="flex min-w-0 items-center gap-1">
                  <span className="font-semibold tabular-nums">{disp(e.kg)} {unit}</span>
                  <button
                    type="button"
                    aria-label={`Edit bodyweight ${toYmd(e.at)}`}
                    onClick={() => {
                      setEditId(e.id);
                      setEditValue(String(disp(e.kg)));
                    }}
                    className="h-10 rounded-lg px-2 text-sm text-accent"
                  >
                    Edit
                  </button>
                  <button type="button" aria-label={`Delete bodyweight ${toYmd(e.at)}`} onClick={() => void deleteBodyweight(e.id)} className="h-10 rounded-lg px-2 text-sm text-muted">
                    Delete
                  </button>
                </span>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
