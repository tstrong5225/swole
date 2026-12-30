"use client";

import { useId, useState } from "react";
import { resolveWindow, toYmd, WINDOW_BUTTONS, WINDOW_PRESETS, type DataWindow } from "@/lib/dataWindow";

/**
 * The unified Data Window control: 7D / 30D / 90D / 1Y / All / Custom. Custom shows two date pickers;
 * inverted dates are swapped and a single date is accepted (see resolveWindow).
 */
export function DataWindowPicker({
  value,
  onChange,
  earliestMs,
  hideSummary = false,
  testId = "data-window",
}: {
  value: DataWindow;
  onChange: (w: DataWindow) => void;
  earliestMs?: number | null;
  hideSummary?: boolean;
  testId?: string;
}) {
  const [now] = useState(() => Date.now());
  const id = useId();
  const resolved = resolveWindow(value, now, earliestMs);
  const today = toYmd(now);
  const pick = (preset: DataWindow["preset"]) => {
    if (preset === value.preset) return;
    if (preset === "custom") {
      // Start from the range that was just on screen so the pickers aren't blank.
      onChange({ preset, startDate: Number.isFinite(resolved.startMs) ? resolved.startDate : undefined, endDate: resolved.endDate });
    } else onChange({ preset });
  };
  return (
    <div data-testid={testId}>
      <div role="radiogroup" aria-label="Data window" className="grid grid-cols-6 gap-1">
        {WINDOW_PRESETS.map((p) => (
          <button
            key={p}
            type="button"
            role="radio"
            aria-checked={value.preset === p}
            onClick={() => pick(p)}
            className={`h-10 min-w-0 rounded-lg px-0 text-[13px] font-semibold ${value.preset === p ? "bg-accent text-accent-fg" : "border border-border bg-surface-2"}`}
          >
            {WINDOW_BUTTONS[p]}
          </button>
        ))}
      </div>
      {value.preset === "custom" && (
        <div className="mt-2 grid grid-cols-2 gap-2">
          <label className="min-w-0 text-xs text-muted" htmlFor={`${id}-from`}>
            From
            <input
              id={`${id}-from`}
              type="date"
              max={today}
              value={value.startDate ?? ""}
              onChange={(e) => onChange({ ...value, startDate: e.target.value || undefined })}
              className="mt-0.5 h-11 w-full min-w-0 rounded-lg border border-border bg-surface-2 px-2 text-sm text-fg"
            />
          </label>
          <label className="min-w-0 text-xs text-muted" htmlFor={`${id}-to`}>
            To
            <input
              id={`${id}-to`}
              type="date"
              max={today}
              value={value.endDate ?? ""}
              onChange={(e) => onChange({ ...value, endDate: e.target.value || undefined })}
              className="mt-0.5 h-11 w-full min-w-0 rounded-lg border border-border bg-surface-2 px-2 text-sm text-fg"
            />
          </label>
        </div>
      )}
      {!hideSummary && (
        <p className="mt-1 text-xs text-muted" data-testid={`${testId}-label`} aria-live="polite">
          {resolved.label}
          {resolved.swapped && " · start was after end, so the dates were swapped"}
          {resolved.incomplete && " · pick a start and/or end date"}
        </p>
      )}
    </div>
  );
}
