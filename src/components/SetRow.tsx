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
  parseRir,
  setGridTemplate,
  SET_TYPE_LABEL,
  SET_TYPE_LETTER,
} from "@/lib/workoutLogic";
import { completeSet, removeSet, toggleWarmup, uncompleteSet, updateSet } from "@/lib/workouts";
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
  /** Same-numbered set from the last session (matched by working/warm-up index), or null. */
  previous: WorkoutSet | null;
  /** Rest duration to start after completing; 0 when rest timers are off in Settings. */
  restSeconds: number;
  /** Called after a set is completed; tells whether the rest timer should start (supersets defer it). */
  onCompleted?: (setId: string) => { startRest: boolean };
  /** Global Settings -> Track RIR. When false no RIR UI is rendered at all. */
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
  const prevText = previous ? formatPrevious(previous, type, set.weightUnit) : "—";
  const isWarmup = set.setType === "warmup";
  // RIR checkbox: existing stored values load as checked with their number filled in.
  const [rirOn, setRirOn] = useState(set.rir !== null);
  const [rirText, setRirText] = useState(set.rir === null ? "" : String(set.rir));
  const [rirBad, setRirBad] = useState(false);
  const rirKey = `set:${set.id}:rir`;
  const rirFocused = useRef(false);
  // Follow external changes (e.g. Dexie updates) unless the user is typing in the field.
  useEffect(() => {
    if (rirFocused.current) return;
    setRirOn(set.rir !== null);
    setRirText(set.rir === null ? "" : String(set.rir));
    setRirBad(false);
  }, [set.rir]);

  function toggleRir(on: boolean) {
    setRirOn(on);
    setRirBad(false);
    if (!on) {
      cancelSave(rirKey);
      setRirText("");
      void updateSet(set.id, { rir: null });
    }
  }
  function editRir(v: string) {
    setRirText(v);
    const n = parseRir(v);
    if (n === undefined) {
      cancelSave(rirKey);
      setRirBad(true);
      return;
    }
    setRirBad(false);
    scheduleSave(rirKey, () => updateSet(set.id, { rir: n }));
  }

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
        style={{ gridTemplateColumns: setGridTemplate(fields.length) }}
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
                value={text[f]}
                onFocus={(e) => e.currentTarget.select()}
                onChange={(e) => edit(f, e.target.value)}
                onBlur={() => void flushSaves()}
                className={`${input} ${fieldErr[f] ? "border-red-400" : ""}`}
              />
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
          <svg
            aria-hidden="true"
            data-testid={done ? "check-done" : "check-todo"}
            viewBox="0 0 24 24"
            className={`pointer-events-none absolute inset-0 m-auto h-7 w-7 ${done ? "" : "opacity-30"}`}
            fill="none"
            stroke={done ? "#0a0a0a" : "var(--muted)"}
            strokeWidth="3.5"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <path className={done ? "check-path" : undefined} d="M5 12.5l4.5 4.5L19 7.5" />
          </svg>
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
      <div className="flex items-center gap-2 pb-1 pl-1" data-testid="set-extras">
        <button
          type="button"
          aria-label={`Set ${label} warm-up`}
          aria-pressed={isWarmup}
          title="Mark as warm-up set"
          onClick={() => void toggleWarmup(set.id)}
          className={`h-9 min-w-9 rounded-lg border px-2 text-sm font-bold ${
            isWarmup ? "border-accent text-accent" : "border-border bg-surface-2 text-muted"
          }`}
        >
          W
        </button>
        {trackRir && (
          <>
            <label className="flex h-9 items-center gap-1.5 rounded-lg border border-border bg-surface-2 px-2 text-sm text-muted">
              <input
                type="checkbox"
                aria-label={`Set ${label} RIR`}
                checked={rirOn}
                onChange={(e) => toggleRir(e.target.checked)}
                className="h-4 w-4 accent-[var(--accent)]"
              />
              RIR
            </label>
            {rirOn && (
              <input
                aria-label={`Set ${label} RIR value`}
                aria-invalid={rirBad ? true : undefined}
                data-field="rir"
                inputMode="decimal"
                placeholder="0–10"
                value={rirText}
                onFocus={(e) => {
                  rirFocused.current = true;
                  e.currentTarget.select();
                }}
                onChange={(e) => editRir(e.target.value)}
                onBlur={() => {
                  rirFocused.current = false;
                  void flushSaves();
                }}
                className={`h-9 w-16 rounded-lg border bg-surface-2 px-1 text-center text-base tabular-nums text-fg ${
                  rirBad ? "border-red-400" : "border-border"
                }`}
              />
            )}
            {rirBad && <span role="alert" className="text-xs text-red-400">0–10, in .5 steps</span>}
          </>
        )}
      </div>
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
