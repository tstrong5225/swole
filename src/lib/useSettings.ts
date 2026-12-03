"use client";

import { useEffect } from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { DEFAULT_SETTINGS, db, ensureSettings, LOCAL_USER_ID, touch } from "./db";
import type { Settings } from "./types";

/** Live settings row (defaults until loaded); creates the row on first use. */
export function useSettings(): Pick<Settings, "weightUnit" | "restTimerSeconds"> {
  useEffect(() => {
    void ensureSettings();
  }, []);
  const row = useLiveQuery(() => db.settings.get(LOCAL_USER_ID), []);
  return row ?? DEFAULT_SETTINGS;
}

/** Update settings, creating the row first if it does not exist yet. */
export async function saveSettings(changes: Partial<Pick<Settings, "weightUnit" | "restTimerSeconds">>): Promise<void> {
  await ensureSettings();
  await touch(db.settings, LOCAL_USER_ID, changes);
}
