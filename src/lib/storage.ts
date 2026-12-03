export type PersistStatus = "persisted" | "not-persisted" | "unsupported";

export interface StorageEstimate {
  usage: number;
  quota: number;
}

export async function getPersistStatus(): Promise<PersistStatus> {
  if (typeof navigator === "undefined" || !navigator.storage?.persisted) return "unsupported";
  try {
    return (await navigator.storage.persisted()) ? "persisted" : "not-persisted";
  } catch {
    return "unsupported";
  }
}

/** Storage usage/quota, or null if unavailable or the call rejects. */
export async function getEstimate(): Promise<StorageEstimate | null> {
  if (typeof navigator === "undefined" || !navigator.storage?.estimate) return null;
  try {
    const { usage, quota } = await navigator.storage.estimate();
    return usage === undefined || quota === undefined ? null : { usage, quota };
  } catch {
    return null;
  }
}

/**
 * Ask the browser for persistent storage. Resolves to the resulting status; a rejected
 * request is reported as "failed" (distinct from a denial) so callers can retry later.
 */
export async function requestPersist(): Promise<PersistStatus | "failed"> {
  if (typeof navigator === "undefined" || !navigator.storage?.persist) return "unsupported";
  try {
    return (await navigator.storage.persist()) ? "persisted" : "not-persisted";
  } catch {
    return "failed";
  }
}

const KEY = "swole.persistRequested";

/**
 * Request persistence once per browser profile. The first-run flag is only set after the
 * request completes without error, so a failed request is retried on the next load.
 * Returns the fresh status afterwards.
 */
export async function requestPersistOnce(): Promise<PersistStatus> {
  let done = false;
  try {
    done = !!localStorage.getItem(KEY);
  } catch {
    // storage blocked; ask anyway
  }
  if (!done) {
    const result = await requestPersist();
    if (result !== "failed") {
      try {
        localStorage.setItem(KEY, "1");
      } catch {
        // ignore
      }
    }
  }
  return getPersistStatus();
}
