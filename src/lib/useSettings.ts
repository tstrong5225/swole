"use client";

import { useEffect } from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { db, ensureSettings, LOCAL_USER_ID, resolveSettings, touch, type ResolvedSettings } from "./db";

/** Live settings (defaults until loaded); creates the row on first use. Missing flags resolve to false. */
export function useSettings(): ResolvedSettings {
  useEffect(() => {
    void ensureSettings();
  }, []);
  const row = useLiveQuery(() => db.settings.get(LOCAL_USER_ID), []);
  return resolveSettings(row);
}

/** Update settings, creating the row first if it does not exist yet. */
export async function saveSettings(changes: Partial<ResolvedSettings>): Promise<void> {
  await ensureSettings();
  await touch(db.settings, LOCAL_USER_ID, changes);
}
