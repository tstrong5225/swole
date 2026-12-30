"use client";

import { useState } from "react";
import type { WeightUnit } from "@/lib/types";
import { saveSettings, useSettings } from "@/lib/useSettings";

const REST_PRESETS = [60, 90, 120];

function Switch({
  label,
  hint,
  on,
  onToggle,
}: {
  label: string;
  hint: string;
  on: boolean;
  onToggle: (next: boolean) => void;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      aria-label={label}
      onClick={() => onToggle(!on)}
      className="mt-3 flex min-h-12 w-full items-center justify-between gap-3 text-left"
    >
      <span>
        <span className="block font-medium">{label}</span>
        <span className="block text-sm text-muted">{hint}</span>
      </span>
      <span className={`rounded-full px-3 py-1 text-sm font-semibold ${on ? "bg-accent text-accent-fg" : "bg-surface-2 text-muted"}`}>
        {on ? "On" : "Off"}
      </span>
    </button>
  );
}

export function SettingsForm() {
  const s = useSettings();
  const [text, setText] = useState<string | null>(null);
  const shown = text ?? String(s.restTimerSeconds);
  const n = Number(shown);
  const valid = /^\d+$/.test(shown) && n >= 0 && n <= 3600;

  return (
    <section className="rounded-2xl border border-border bg-surface p-4">
      <h2 className="font-semibold">Workout</h2>
      <Switch
        label="Track RIR"
        hint="Adds an RIR (reps in reserve) checkbox to each set"
        on={s.trackRir}
        onToggle={(v) => void saveSettings({ trackRir: v })}
      />
      <Switch
        label="Rest timers"
        hint="Start a countdown after you complete a set"
        on={s.restTimerEnabled}
        onToggle={(v) => void saveSettings({ restTimerEnabled: v })}
      />
      {s.restTimerEnabled && (
        <div data-testid="rest-duration">
          <p className="mt-3 text-sm text-muted">Default rest</p>
          <div role="radiogroup" aria-label="Rest presets" className="mt-1 grid grid-cols-3 gap-2">
            {REST_PRESETS.map((p) => (
              <button
                key={p}
                type="button"
                role="radio"
                aria-checked={s.restTimerSeconds === p}
                onClick={() => {
                  setText(null);
                  void saveSettings({ restTimerSeconds: p });
                }}
                className={`h-12 rounded-xl font-semibold ${
                  s.restTimerSeconds === p ? "bg-accent text-accent-fg" : "border border-border bg-surface-2"
                }`}
              >
                {p}s
              </button>
            ))}
          </div>
          <label className="mt-3 block text-sm text-muted" htmlFor="rest-seconds">
            Custom rest (seconds)
          </label>
          <input
            id="rest-seconds"
            inputMode="numeric"
            value={shown}
            onFocus={(e) => e.currentTarget.select()}
            onChange={(e) => {
              setText(e.target.value);
              const v = Number(e.target.value);
              if (/^\d+$/.test(e.target.value) && v >= 0 && v <= 3600) void saveSettings({ restTimerSeconds: v });
            }}
            onBlur={() => setText(null)}
            aria-invalid={!valid}
            className="mt-1 h-12 w-full rounded-xl border border-border bg-surface-2 px-3 text-base"
          />
          {!valid && <p role="alert" className="mt-1 text-sm text-red-400">Enter 0–3600 seconds.</p>}
        </div>
      )}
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
