"use client";

import { useState } from "react";
import type { WeightUnit } from "@/lib/types";
import { saveSettings, useSettings } from "@/lib/useSettings";

export function SettingsForm() {
  const s = useSettings();
  const [text, setText] = useState<string | null>(null);
  const shown = text ?? String(s.restTimerSeconds);
  const n = Number(shown);
  const valid = /^\d+$/.test(shown) && n >= 0 && n <= 3600;

  return (
    <section className="rounded-2xl border border-border bg-surface p-4">
      <h2 className="font-semibold">Workout</h2>
      <label className="mt-3 block text-sm text-muted" htmlFor="rest-seconds">
        Rest timer default (seconds)
      </label>
      <input
        id="rest-seconds"
        inputMode="numeric"
        value={shown}
        onFocus={(e) => e.currentTarget.select()}
        onChange={(e) => {
          setText(e.target.value);
          const v = Number(e.target.value);
          if (/^\d+$/.test(e.target.value) && v >= 0 && v <= 3600)
            void saveSettings({ restTimerSeconds: v });
        }}
        onBlur={() => setText(null)}
        aria-invalid={!valid}
        className="mt-1 h-12 w-full rounded-xl border border-border bg-surface-2 px-3 text-base"
      />
      {!valid && <p role="alert" className="mt-1 text-sm text-red-400">Enter 0–3600 seconds.</p>}
      <p className="mt-4 text-sm text-muted">Weight unit</p>
      <div role="radiogroup" aria-label="Weight unit" className="mt-1 grid grid-cols-2 gap-2">
        {(["lbs", "kg"] as WeightUnit[]).map((u) => (
          <button
            key={u}
            type="button"
            role="radio"
            aria-checked={s.weightUnit === u}
            onClick={() => void saveSettings({ weightUnit: u })}
            className={`h-12 rounded-xl font-semibold ${
              s.weightUnit === u ? "bg-accent text-accent-fg" : "border border-border bg-surface-2"
            }`}
          >
            {u}
          </button>
        ))}
      </div>
    </section>
  );
}
