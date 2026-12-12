"use client";

import Link from "next/link";
import { useLiveQuery } from "dexie-react-hooks";
import { dismissBackupNudge, getLastBackupAt, getNudgeDismissedAt, shouldNudge } from "@/lib/backup";
import { listFinishedWorkouts } from "@/lib/summaries";

/** Small dismissible reminder on the Workout tab. */
export function BackupNudge() {
  const show = useLiveQuery(async () => {
    const [last, dismissed, finished] = await Promise.all([
      getLastBackupAt(),
      getNudgeDismissedAt(),
      listFinishedWorkouts(),
    ]);
    return shouldNudge(Date.now(), last, dismissed, finished.length);
  }, []);
  if (!show) return null;
  return (
    <div role="status" data-testid="backup-nudge" className="mt-4 flex items-center gap-2 rounded-xl border border-border bg-surface p-3 text-sm">
      <p className="flex-1">
        Back up your workouts. <Link href="/settings" className="font-semibold text-accent underline">Export in Settings</Link>
      </p>
      <button type="button" aria-label="Dismiss backup reminder" onClick={() => void dismissBackupNudge()} className="h-10 w-10 rounded-lg text-muted">
        ✕
      </button>
    </div>
  );
}
