"use client";

import { useEffect, useState } from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { adjustRestEndsAt, clearRestEndsAt, clearRestEndsAtIf, formatClock, getRestEndsAt, remaining, REST_STEP_SECONDS } from "@/lib/restTimer";

const btn = "h-11 min-w-12 rounded-xl border border-border bg-surface-2 px-3 text-sm font-semibold active:opacity-70";

/** Sticky rest countdown above the tab bar; state lives in `meta` as an end timestamp. */
export function RestTimerBar() {
  const endsAt = useLiveQuery(() => getRestEndsAt(), []);
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    if (endsAt == null) return;
    const tick = () => setNow(Date.now());
    const id = setInterval(tick, 250);
    document.addEventListener("visibilitychange", tick);
    window.addEventListener("focus", tick);
    return () => {
      clearInterval(id);
      document.removeEventListener("visibilitychange", tick);
      window.removeEventListener("focus", tick);
    };
  }, [endsAt]);

  const finished = endsAt != null && endsAt <= now;
  useEffect(() => {
    if (!finished || endsAt == null) return;
    // Only buzz if it just finished (not a stale value from a long-closed tab).
    if (Date.now() - endsAt < 10_000 && typeof navigator.vibrate === "function") navigator.vibrate([200, 100, 200]);
    void clearRestEndsAtIf(endsAt);
  }, [finished, endsAt]);

  const visible = endsAt != null && !finished;
  // Publish the bar's height so other fixed bars (the Coach composer) can stack above it.
  useEffect(() => {
    if (!visible) return;
    document.documentElement.style.setProperty("--rest-h", "calc(4rem + 1px)");
    return () => {
      document.documentElement.style.removeProperty("--rest-h");
    };
  }, [visible]);

  if (!visible) return null;
  const change = (s: number) => void adjustRestEndsAt(s);
  return (
    <div
      role="timer"
      aria-label="Rest timer"
      data-testid="rest-timer"
      className="fixed inset-x-0 z-40 bottom-[calc(var(--tabbar-h)+env(safe-area-inset-bottom))] border-t border-border bg-surface-2 px-[calc(env(safe-area-inset-left)+1rem)]"
    >
      <div className="mx-auto flex h-16 max-w-2xl items-center gap-2">
        <span className="text-xs uppercase text-muted">Rest</span>
        <span data-testid="rest-remaining" className="flex-1 text-2xl font-bold tabular-nums text-accent">
          {formatClock(remaining(endsAt, now))}
        </span>
        <button type="button" className={btn} onClick={() => change(-REST_STEP_SECONDS)}>-15s</button>
        <button type="button" className={btn} onClick={() => change(REST_STEP_SECONDS)}>+15s</button>
        <button type="button" className={`${btn} text-accent`} onClick={() => void clearRestEndsAt()}>Skip</button>
      </div>
    </div>
  );
}
