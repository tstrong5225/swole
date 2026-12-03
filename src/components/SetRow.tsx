"use client";

import { useState } from "react";
import { flushSaves, scheduleSave } from "@/lib/autosave";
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
}: {
  set: WorkoutSet;
  label: string;
  type: ExerciseType;
  previous: WorkoutSet | null;
  restSeconds: number;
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

  function edit(f: Field, v: string) {
    setText((t) => ({ ...t, [f]: v }));
    const n = parseNum(v);
    if (n === undefined) return;
    setError(null);
    scheduleSave(`set:${set.id}:${f}`, () => updateSet(set.id, { [f]: n }));
  }

  function copyPrevious() {
    if (!previous || done) return;
    const changes: Partial<Record<Field, number | null>> = {};
    const next = { ...text };
    for (const f of fields) {
      changes[f] = previous[f];
      next[f] = formatNum(previous[f]);
    }
    setText(next);
    setError(null);
    void updateSet(set.id, { ...changes, ...(fields.includes("weight") ? { weightUnit: previous.weightUnit } : {}) });
  }

  async function toggleDone(checked: boolean) {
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
    if (restSeconds > 0) await setRestEndsAt(startRest(Date.now(), restSeconds));
  }

  const ph: Record<Field, string> = {
    weight: type === "assisted_bodyweight" ? "assist" : set.weightUnit,
    reps: "reps",
    seconds: "sec",
    distance: "dist",
  };
  const badge = SET_TYPE_LETTER[set.setType] || label;

  return (
    <li className={set.setType === "warmup" ? "opacity-70" : ""} data-testid="set-row">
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
          onClick={copyPrevious}
          className="h-11 truncate text-sm text-muted disabled:opacity-100"
        >
          {prevText}
        </button>
        {fields.map((f) => (
          <input
            key={f}
            aria-label={`Set ${label} ${f === "weight" && type === "assisted_bodyweight" ? "assist" : f}`}
            inputMode={f === "reps" || f === "seconds" ? "numeric" : "decimal"}
            placeholder={ph[f]}
            value={text[f]}
            disabled={false}
            onFocus={(e) => e.currentTarget.select()}
            onChange={(e) => edit(f, e.target.value)}
            onBlur={() => void flushSaves()}
            className={input}
          />
        ))}
        <input
          type="checkbox"
          aria-label={`Set ${label} done`}
          checked={done}
          onChange={(e) => void toggleDone(e.target.checked)}
          className="h-11 w-11 accent-[var(--accent)]"
        />
        <button
          type="button"
          aria-label={`Remove set ${label}`}
          onClick={() => void removeSet(set.id)}
          className="h-11 w-11 text-xl text-muted active:text-red-400"
        >
          ×
        </button>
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
