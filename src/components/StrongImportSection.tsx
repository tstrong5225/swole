"use client";

import { useRef, useState } from "react";
import { ensureSeeded } from "@/lib/seed";
import { formatImportSummary, importStrongCsv, StrongImportError } from "@/lib/strongImport";

const MAX_BYTES = 20 * 1024 * 1024;

export function StrongImportSection() {
  const fileRef = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ kind: "ok" | "error"; text: string } | null>(null);

  async function onFile(file: File | undefined) {
    if (!file) return;
    setBusy(true);
    setMsg(null);
    try {
      if (file.size > MAX_BYTES) throw new StrongImportError("That file is too large to be a Strong export.");
      // Match against the built-in library, not an empty one (this page can load before seeding ran).
      await ensureSeeded();
      const summary = await importStrongCsv(await file.text(), file.name);
      setMsg({ kind: "ok", text: formatImportSummary(summary) });
    } catch (e) {
      setMsg({
        kind: "error",
        text: e instanceof StrongImportError ? e.message : "Could not import this file. Is it a Strong CSV export?",
      });
    } finally {
      setBusy(false);
      if (fileRef.current) fileRef.current.value = "";
    }
  }

  return (
    <section className="mt-4 rounded-2xl border border-border bg-surface p-4">
      <h2 className="font-semibold">Import from Strong</h2>
      <p className="mt-1 text-sm text-muted">
        Adds workouts from a Strong CSV export. Existing workouts are never changed; duplicates are skipped.
      </p>
      <button
        type="button"
        disabled={busy}
        onClick={() => fileRef.current?.click()}
        className="mt-3 h-12 w-full rounded-xl border border-border bg-surface-2 font-medium disabled:opacity-50"
      >
        {busy ? "Importing..." : "Import Strong CSV"}
      </button>
      <input
        ref={fileRef}
        type="file"
        accept=".csv,text/csv"
        aria-label="Strong CSV file"
        data-testid="strong-file"
        className="sr-only"
        tabIndex={-1}
        onChange={(e) => void onFile(e.target.files?.[0])}
      />
      {msg && (
        <p role={msg.kind === "error" ? "alert" : "status"} className={`mt-2 text-sm ${msg.kind === "error" ? "text-red-400" : "text-[var(--done)]"}`}>
          {msg.text}
        </p>
      )}
    </section>
  );
}
