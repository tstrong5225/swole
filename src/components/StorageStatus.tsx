"use client";

import { useEffect, useState } from "react";
import { OfflineStatus } from "./OfflineStatus";
import {
  getEstimate,
  getPersistStatus,
  requestPersist,
  requestPersistOnce,
  type PersistStatus,
  type StorageEstimate,
} from "@/lib/storage";

const LABEL: Record<PersistStatus, string> = {
  persisted: "Persistent — the browser won't evict your data",
  "not-persisted": "Not persistent — the browser may clear data under pressure",
  unsupported: "Not supported in this browser",
};

const mb = (n: number) => `${(n / 1024 / 1024).toFixed(1)} MB`;

export function StorageStatus() {
  const [status, setStatus] = useState<PersistStatus | null>(null);
  const [estimate, setEstimate] = useState<StorageEstimate | null>(null);
  const [error, setError] = useState(false);

  useEffect(() => {
    let live = true;
    // Run the first-run request (no-op if already done), then show the fresh status.
    void requestPersistOnce()
      .catch(getPersistStatus)
      .then((s) => live && setStatus(s));
    void getEstimate().then((e) => live && setEstimate(e));
    return () => {
      live = false;
    };
  }, []);

  async function onRequest() {
    setError(false);
    const r = await requestPersist();
    if (r === "failed") setError(true);
    setStatus(await getPersistStatus());
  }

  return (
    <section className="rounded-2xl border border-border bg-surface p-4">
      <h2 className="font-semibold">Storage</h2>
      <p role="status" aria-live="polite" data-testid="persist-status" className="mt-1 text-sm text-muted">
        {status === null ? "Checking…" : LABEL[status]}
      </p>
      <OfflineStatus />
      {error && (
        <p role="alert" className="mt-1 text-sm text-red-400">
          The request failed. Try again.
        </p>
      )}
      {estimate && (
        <p className="mt-1 text-sm text-muted">
          Using {mb(estimate.usage)} of {mb(estimate.quota)}
        </p>
      )}
      {status !== null && status !== "persisted" && status !== "unsupported" && (
        <button
          type="button"
          onClick={() => void onRequest()}
          className="mt-3 h-12 w-full rounded-xl bg-accent font-semibold text-accent-fg active:opacity-80"
        >
          Request persistent storage
        </button>
      )}
    </section>
  );
}
