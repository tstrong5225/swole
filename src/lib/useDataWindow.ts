"use client";

import { useCallback, useMemo, useSyncExternalStore } from "react";
import { parseStoredWindow, sanitizeWindow, WINDOW_STORAGE_KEY, type DataWindow } from "./dataWindow";

/** One Data Window shared by Progress, Exercise Analytics and the AI Coach (persisted in localStorage). */
const listeners = new Set<() => void>();
let memory: string | null = null; // survives blocked/unavailable storage within the session

function readRaw(): string {
  if (memory !== null) return memory;
  try {
    return window.localStorage.getItem(WINDOW_STORAGE_KEY) ?? "";
  } catch {
    return "";
  }
}
function subscribe(cb: () => void): () => void {
  listeners.add(cb);
  const onStorage = (e: StorageEvent) => {
    if (e.key === WINDOW_STORAGE_KEY) {
      memory = null;
      cb();
    }
  };
  window.addEventListener("storage", onStorage);
  return () => {
    listeners.delete(cb);
    window.removeEventListener("storage", onStorage);
  };
}

export function setStoredWindow(w: DataWindow): void {
  const raw = JSON.stringify(sanitizeWindow(w));
  memory = raw;
  try {
    window.localStorage.setItem(WINDOW_STORAGE_KEY, raw);
  } catch {
    /* in-memory only */
  }
  listeners.forEach((l) => l());
}

export function useDataWindow(): [DataWindow, (w: DataWindow) => void] {
  const raw = useSyncExternalStore(subscribe, readRaw, () => "");
  const value = useMemo(() => parseStoredWindow(raw || null), [raw]);
  const set = useCallback((w: DataWindow) => setStoredWindow(w), []);
  return [value, set];
}
