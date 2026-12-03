"use client";

import { useEffect, useState } from "react";
import { getPersistStatus, requestPersist, type PersistStatus } from "@/lib/storage";

const LABEL: Record<PersistStatus, string> = {
  persisted: "Persistent — the browser won't evict your data",
  "not-persisted": "Not persistent — the browser may clear data under pressure",
  unsupported: "Not supported in this browser",
};

export function StorageStatus() {
  const [status, setStatus] = useState<PersistStatus | null>(null);

  useEffect(() => {
    let live = true;
    void getPersistStatus().then((s) => live && setStatus(s));
    return () => {
      live = false;
    };
  }, []);

  return (
    <section className="rounded-2xl border border-border bg-surface p-4">
      <h2 className="font-semibold">Storage</h2>
      <p data-testid="persist-status" className="mt-1 text-sm text-muted">
        {status === null ? "Checking…" : LABEL[status]}
      </p>
      {status !== "persisted" && status !== "unsupported" && (
        <button
          type="button"
          onClick={() => void requestPersist().then(setStatus)}
          className="mt-3 h-12 w-full rounded-xl bg-accent font-semibold text-accent-fg active:opacity-80"
        >
          Request persistent storage
        </button>
      )}
    </section>
  );
}
