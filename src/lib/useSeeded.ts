"use client";

import { useCallback, useEffect, useState } from "react";
import { ensureSeeded } from "./seed";

export interface SeededState {
  status: "loading" | "ready" | "error";
  retry: () => void;
}

/** Tracks seeding of the exercise library; `retry` re-runs it after a failure. */
export function useSeeded(): SeededState {
  const [status, setStatus] = useState<SeededState["status"]>("loading");
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let live = true;
    ensureSeeded().then(
      () => live && setStatus("ready"),
      () => live && setStatus("error"),
    );
    return () => {
      live = false;
    };
  }, [attempt]);
  const retry = useCallback(() => {
    setStatus("loading");
    setAttempt((n) => n + 1);
  }, []);
  return { status, retry };
}
