export type PersistStatus = "persisted" | "not-persisted" | "unsupported";

export async function getPersistStatus(): Promise<PersistStatus> {
  if (typeof navigator === "undefined" || !navigator.storage?.persisted) return "unsupported";
  return (await navigator.storage.persisted()) ? "persisted" : "not-persisted";
}

/** Ask the browser for persistent storage. Returns whether it is now persisted. */
export async function requestPersist(): Promise<PersistStatus> {
  if (typeof navigator === "undefined" || !navigator.storage?.persist) return "unsupported";
  const granted = await navigator.storage.persist();
  return granted ? "persisted" : "not-persisted";
}

const KEY = "swole.persistRequested";

/** Request persistence once per browser profile (first app load). */
export async function requestPersistOnce(): Promise<void> {
  try {
    if (localStorage.getItem(KEY)) return;
    localStorage.setItem(KEY, "1");
  } catch {
    // storage blocked; fall through and ask anyway
  }
  await requestPersist();
}
