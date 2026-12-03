"use client";

import { useEffect, useState } from "react";
import { ensureSeeded } from "./seed";

/** "loading" until the exercise library is seeded; "error" if seeding failed. */
export function useSeeded(): "loading" | "ready" | "error" {
  const [state, setState] = useState<"loading" | "ready" | "error">("loading");
  useEffect(() => {
    let live = true;
    ensureSeeded().then(
      () => live && setState("ready"),
      () => live && setState("error"),
    );
    return () => {
      live = false;
    };
  }, []);
  return state;
}
