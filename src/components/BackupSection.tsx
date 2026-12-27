"use client";

import { useRef, useState } from "react";
import { useLiveQuery } from "dexie-react-hooks";
import {
  downloadFile,
  exportBackup,
  exportWorkoutsCsv,
  getLastBackupAt,
  localDateStamp,
  restoreBackup,
  setLastBackupAt,
  validateBackup,
  BACKUP_TABLES,
  type Backup,
  type RestoreMode,
} from "@/lib/backup";
import { db } from "@/lib/db";
import { getActiveWorkout } from "@/lib/workouts";
import { Modal } from "./Dialog";

interface Pending {
  backup: Backup;
  filename: string;
  hasActive: boolean;
}

const btn = "h-12 w-full rounded-xl border border-border bg-surface-2 font-medium disabled:opacity-50";

export function BackupSection() {
  const last = useLiveQuery(async () => (await getLastBackupAt()) ?? 0, []);
  const [message, setMessage] = useState<{ kind: "ok" | "error"; text: string } | null>(null);
  const [pending, setPending] = useState<Pending | null>(null);
  const [mode, setMode] = useState<RestoreMode | null>("replace");
  const [busy, setBusy] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    setMessage(null);
    try {
      await fn();
    } catch (e) {
      setMessage({ kind: "error", text: e instanceof Error ? e.message : String(e) });
    } finally {
      setBusy(false);
    }
  };

  const exportJson = () =>
    run(async () => {
      const backup = await exportBackup();
      downloadFile(`swole-backup-${localDateStamp()}.json`, JSON.stringify(backup), "application/json");
      await setLastBackupAt();
      setMessage({ kind: "ok", text: "Backup exported." });
    });

  const exportCsv = () =>
    run(async () => {
      downloadFile(`swole-workouts-${localDateStamp()}.csv`, await exportWorkoutsCsv(), "text/csv");
      setMessage({ kind: "ok", text: "Workouts exported." });
    });

  const onFile = (file: File | undefined) => {
    if (!file) return;
    void run(async () => {
      let parsed: unknown;
      try {
        parsed = JSON.parse(await file.text());
      } catch {
        throw new Error("That file is not valid JSON, so it can't be a Swole backup.");
      }
      const v = validateBackup(parsed, db.verno);
      if (!v.ok) throw new Error(`Can't restore this file: ${v.errors.slice(0, 5).join(" ")}`);
      const hasActive = !!(await getActiveWorkout());
      setMode(hasActive ? null : "replace"); // with a workout in progress the user must choose explicitly
      setPending({ backup: parsed as Backup, filename: file.name, hasActive });
    });
  };

  const confirm = () => {
    if (!pending || !mode) return;
    const p = pending;
    void run(async () => {
      const res = await restoreBackup(p.backup, { mode });
      setPending(null);
      if (!res.ok) {
        setMessage({ kind: "error", text: res.errors.join(" ") });
        return;
      }
      const total = BACKUP_TABLES.reduce((n, t) => n + res.applied[t], 0);
      setMessage({
        kind: "ok",
        text:
          `Restored (${res.mode}): ${total} rows written — ${res.counts.workout} workouts, ${res.counts.workoutSet} sets, ${res.counts.exercise} exercises.` +
          (res.seedError ? ` Exercise library will finish loading on next start (${res.seedError}).` : ""),
      });
    }).finally(() => {
      if (fileRef.current) fileRef.current.value = "";
    });
  };

  const cancel = () => {
    setPending(null);
    if (fileRef.current) fileRef.current.value = "";
  };

  return (
    <section className="mt-4 rounded-2xl border border-border bg-surface p-4" aria-labelledby="backup-h">
      <h2 id="backup-h" className="font-semibold">Backup</h2>
      <p data-testid="last-backup" className="mt-1 text-sm text-muted">
        Last backup: {last === undefined ? "…" : last ? new Date(last).toLocaleString() : "never"}
      </p>
      <p className="mt-1 text-xs text-muted">Backups include workouts, templates and settings. AI Coach chats are not included.</p>
      <div className="mt-3 flex flex-col gap-2">
        <button type="button" disabled={busy} onClick={() => void exportJson()} className={btn}>
          Export backup (JSON)
        </button>
        <button type="button" disabled={busy} onClick={() => void exportCsv()} className={btn}>
          Export workouts (CSV)
        </button>
        <label className="text-sm text-muted" htmlFor="restore-file">Restore from backup</label>
        <input
          id="restore-file"
          ref={fileRef}
          type="file"
          accept=".json,application/json"
          disabled={busy}
          onChange={(e) => onFile(e.target.files?.[0])}
          className="block w-full text-sm file:mr-3 file:h-12 file:rounded-xl file:border file:border-border file:bg-surface-2 file:px-4 file:text-fg"
        />
      </div>
      {message && (
        <p
          role={message.kind === "error" ? "alert" : "status"}
          className={`mt-3 text-sm ${message.kind === "error" ? "text-red-400" : "text-accent"}`}
        >
          {message.text}
        </p>
      )}
      {pending && (
        <Modal
          label="Restore backup"
          onClose={cancel}
          dismissOnBackdrop={false}
          overlayClassName="fixed inset-0 z-[80] flex items-end justify-center bg-black/70 p-4 sm:items-center"
          className="max-h-full w-full max-w-sm overflow-y-auto rounded-2xl border border-border bg-surface p-4"
        >
          <h2 className="text-lg font-semibold">Restore backup</h2>
          <p className="mt-1 text-sm text-muted">
            {pending.filename} · exported {new Date(pending.backup.exportedAt).toLocaleString()}
          </p>
          <ul className="mt-2 text-sm" data-testid="restore-counts">
            {BACKUP_TABLES.filter((t) => pending.backup.counts[t] > 0).map((t) => (
              <li key={t}>{t}: {pending.backup.counts[t]}</li>
            ))}
          </ul>
          {pending.hasActive && (
            <p role="alert" className="mt-3 text-sm text-red-400">
              A workout is in progress on this device. Replace removes it (unless the backup has one); Merge keeps it.
              Choose a mode to continue.
            </p>
          )}
          <div role="radiogroup" aria-label="Restore mode" className="mt-3 flex flex-col gap-2">
            {(["replace", "merge"] as RestoreMode[]).map((m) => (
              <button
                key={m}
                type="button"
                role="radio"
                aria-checked={mode === m}
                onClick={() => setMode(m)}
                className={`rounded-xl p-3 text-left ${mode === m ? "bg-accent text-accent-fg" : "border border-border bg-surface-2"}`}
              >
                <span className="font-semibold">{m === "replace" ? "Replace (default)" : "Merge"}</span>
                <span className="block text-sm">
                  {m === "replace"
                    ? "Delete everything on this device (including AI Coach chats, which backups never contain) and use the backup."
                    : "Keep both; the newer version of each item wins."}
                </span>
              </button>
            ))}
          </div>
          {mode === "replace" && (
            <p role="alert" className="mt-3 text-sm font-semibold text-red-400">
              Warning: all current data on this device will be replaced by the backup, and all AI Coach chats on this device will be deleted. This cannot be undone.
            </p>
          )}
          <div className="mt-4 flex flex-col gap-2">
            <button
              type="button"
              disabled={!mode || busy}
              onClick={confirm}
              className="h-12 rounded-xl bg-accent font-semibold text-accent-fg disabled:opacity-50"
            >
              {mode === "merge" ? "Merge backup" : "Replace with backup"}
            </button>
            <button type="button" onClick={cancel} className={btn}>Cancel</button>
          </div>
        </Modal>
      )}
    </section>
  );
}
