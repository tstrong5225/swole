"use client";

import { useEffect, useRef, useState } from "react";
import { cancelSave, flushSaves, scheduleSave } from "@/lib/autosave";
import { start as startRest, setRestEndsAt } from "@/lib/restTimer";
import type { ExerciseType, SetType, WorkoutSet } from "@/lib/types";
import {
  fieldsFor,
  formatNum,
  formatPrevious,
  parseNum,
  SET_TYPE_LABEL,
  SET_TYPE_LETTER,
} from "@/lib/workoutLogic";
import { completeSet, removeSet, uncompleteSet, updateSet } from "@/lib/workouts";
import { ActionSheet } from "./Dialog";

type Field = "weight" | "reps" | "seconds" | "distance";

const input =
  "h-11 w-full min-w-0 rounded-lg border border-border bg-surface-2 px-1 text-center text-base tabular-nums text-fg disabled:opacity-60";

export function SetRow({
  set,
  label,
  type,
  previous,
  restSeconds,
  onCompleted,
  trackRir = false,
}: {
  set: WorkoutSet;
  label: string;
  type: ExerciseType;
  previous: WorkoutSet | null;
  restSeconds: number;
  /** Called after a set is completed; tells whether the rest timer should start (supersets defer it). */
  onCompleted?: (setId: string) => { startRest: boolean };
  /** Show the RIR chips for this set. */
  trackRir?: boolean;
}) {
  const fields = fieldsFor(type);
  const [text, setText] = useState<Record<Field, string>>({
    weight: formatNum(set.weight),
    reps: formatNum(set.reps),
    seconds: formatNum(set.seconds),
    distance: formatNum(set.distance),
  });
  const [error, setError] = useState<string | null>(null);
  const [menu, setMenu] = useState(false);
  const done = set.completedAt !== null;
  const prevText = formatPrevious(previous, type, set.weightUnit);

  const busy = useRef(false);
  const [justDone, setJustDone] = useState(false);
  const justTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => void (justTimer.current && clearTimeout(justTimer.current)), []);
  const [pending, setPending] = useState(false);
  const [fieldErr, setFieldErr] = useState<Partial<Record<Field, boolean>>>({});
  const key = (f: Field) => `set:${set.id}:${f}`;

  function edit(f: Field, v: string) {
    setText((t) => ({ ...t, [f]: v }));
    const n = parseNum(v);
    if (n === undefined) {
      cancelSave(key(f));
      setFieldErr((e) => ({ ...e, [f]: true }));
      setError(`Enter a valid number for ${f === "weight" && type === "assisted_bodyweight" ? "assist" : f}.`);
      return;
    }
    setFieldErr((e) => ({ ...e, [f]: false }));
    setError(null);
    scheduleSave(key(f), () => updateSet(set.id, { [f]: n }));
  }

  async function copyPrevious() {
    if (!previous || done || busy.current) return;
    busy.current = true;
    try {
      for (const f of fields) cancelSave(key(f));
      await flushSaves();
      const changes: Partial<Record<Field, number | null>> = {};
      const next = { ...text };
      for (const f of fields) {
        changes[f] = previous[f];
        next[f] = formatNum(previous[f]);
      }
      setText(next);
      setFieldErr({});
      setError(null);
      await updateSet(set.id, { ...changes, ...(fields.includes("weight") ? { weightUnit: previous.weightUnit } : {}) });
    } finally {
      busy.current = false;
    }
  }

  async function toggleDone(checked: boolean) {
    if (busy.current) return;
    busy.current = true;
    setPending(true);
    try {
      if (checked) {
        const bad = fields.find((f) => parseNum(text[f]) === undefined);
        if (bad) {
          cancelSave(key(bad));
          setFieldErr((e) => ({ ...e, [bad]: true }));
          setError(`Can't complete yet — fix ${bad === "weight" && type === "assisted_bodyweight" ? "assist" : bad}.`);
          return;
        }
      }
      await flushSaves();
      if (!checked) {
        await uncompleteSet(set.id);
        return;
      }
      const r = await completeSet(set.id);
      if (!r.ok) {
        setError(
          r.reason.startsWith("missing:")
            ? `Can't complete yet — enter ${r.reason.slice(8).trim()}.`
            : `Can't complete this set (${r.reason}).`,
        );
        return;
      }
      setError(null);
      setJustDone(true);
      if (justTimer.current) clearTimeout(justTimer.current);
      justTimer.current = setTimeout(() => setJustDone(false), 900);
      const { startRest: rest } = onCompleted?.(set.id) ?? { startRest: true };
      if (rest && restSeconds > 0) await setRestEndsAt(startRest(Date.now(), restSeconds));
    } finally {
      busy.current = false;
      setPending(false);
    }
  }

  const ph: Record<Field, string> = {
    weight: type === "assisted_bodyweight" ? "assist" : set.weightUnit,
    reps: "reps",
    seconds: "sec",
    distance: "dist",
  };
  const badge = SET_TYPE_LETTER[set.setType] || label;

  return (
    <li
      className={`rounded-lg transition-colors focus-within:ring-2 focus-within:ring-accent/60 ${
        set.setType === "warmup" ? "opacity-70" : ""
      } ${done ? "set-done-row bg-[var(--done-bg)]" : ""} ${justDone ? "just-done" : ""}`}
      data-done={done}
      data-testid="set-row"
      data-set-id={set.id}
    >
      <div
        className="grid items-center gap-1 py-1"
        style={{ gridTemplateColumns: `2.75rem minmax(3.25rem,1fr) repeat(${fields.length}, 4.25rem) 2.75rem 2.75rem` }}
      >
        <button
          type="button"
          aria-label={`Set ${label} type: ${SET_TYPE_LABEL[set.setType]}`}
          onClick={() => setMenu(true)}
          className={`h-11 w-11 rounded-lg border border-border font-bold ${
            set.setType === "warmup" ? "bg-surface text-muted" : set.setType === "normal" ? "bg-surface-2" : "bg-surface-2 text-accent"
          }`}
        >
          {badge}
        </button>
        <button
          type="button"
          aria-label="Copy previous set"
          disabled={!previous || done}
          onClick={() => void copyPrevious()}
          className="h-11 truncate text-sm text-muted disabled:opacity-100"
        >
          {prevText}
        </button>
        {fields.map((f) => {
          const name = f === "weight" && type === "assisted_bodyweight" ? "assist" : f;
          const isW = f === "weight";
          return (
            <div key={f} className="relative">
              <input
                aria-label={`Set ${label} ${name}${isW ? ` (${set.weightUnit})` : ""}`}
                aria-invalid={fieldErr[f] ? true : undefined}
                data-field={f}
                inputMode={f === "reps" || f === "seconds" ? "numeric" : "decimal"}
                placeholder={ph[f]}
                value={text[f]}
                onFocus={(e) => e.currentTarget.select()}
                onChange={(e) => edit(f, e.target.value)}
                onBlur={() => void flushSaves()}
                className={`${input} ${isW ? "pb-3" : ""} ${fieldErr[f] ? "border-red-400" : ""}`}
              />
              {isW && (
                <span aria-hidden="true" className="pointer-events-none absolute inset-x-0 bottom-0.5 text-center text-[10px] leading-none text-muted">
                  {set.weightUnit}
                </span>
              )}
            </div>
          );
        })}
        <span className="relative block h-11 w-11">
          <input
            type="checkbox"
            aria-label={`Set ${label} done`}
            checked={done}
            disabled={pending}
            onChange={(e) => void toggleDone(e.target.checked)}
            className="check-box h-11 w-11 cursor-pointer appearance-none rounded-lg border-2 border-border bg-surface-2 transition-colors checked:border-[var(--done)] checked:bg-[var(--done)]"
          />
          {done && (
            <svg
              aria-hidden="true"
              viewBox="0 0 24 24"
              className="pointer-events-none absolute inset-0 m-auto h-7 w-7"
              fill="none"
              stroke="#0a0a0a"
              strokeWidth="3.5"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <path className="check-path" d="M5 12.5l4.5 4.5L19 7.5" />
            </svg>
          )}
        </span>
        <button
          type="button"
          aria-label={`Remove set ${label}`}
          onClick={() => void removeSet(set.id)}
          className="h-11 w-11 text-xl text-muted active:text-red-400"
        >
          ×
        </button>
      </div>
      {trackRir && (
        <div role="group" aria-label={`Set ${label} RIR`} className="flex items-center gap-1 pb-1 pl-1">
          <span className="w-9 shrink-0 text-xs uppercase text-muted">RIR</span>
          {[0, 1, 2, 3, 4, 5].map((n) => (
            <button
              key={n}
              type="button"
              aria-label={`Set ${label} RIR ${n === 5 ? "5 or more" : n}`}
              aria-pressed={set.rir === n}
              onClick={() => void updateSet(set.id, { rir: set.rir === n ? null : n })}
              className={`h-11 min-w-0 flex-1 rounded-lg border text-base font-semibold ${
                set.rir === n ? "border-accent bg-accent text-accent-fg" : "border-border bg-surface-2"
              }`}
            >
              {n === 5 ? "5+" : n}
            </button>
          ))}
        </div>
      )}
      {error && (
        <p role="alert" className="pb-1 pl-12 text-sm text-red-400">
          {error}
        </p>
      )}
      {menu && (
        <ActionSheet
          title="Set type"
          onClose={() => setMenu(false)}
          options={(["normal", "warmup", "drop", "failure"] as SetType[]).map((t) => ({
            label: t === "normal" ? "Normal" : `${SET_TYPE_LABEL[t]} (${SET_TYPE_LETTER[t]})`,
            active: set.setType === t,
            onClick: () => void updateSet(set.id, { setType: t }),
          }))}
        />
      )}
    </li>
  );
}
