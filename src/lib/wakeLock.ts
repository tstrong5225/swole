/** Feature-detected screen wake lock. Every failure is swallowed. */
interface Sentinel {
  released: boolean;
  release(): Promise<void>;
}

export function wakeLockSupported(): boolean {
  return typeof navigator !== "undefined" && "wakeLock" in navigator;
}

let sentinel: Sentinel | null = null;

/** Request the lock if supported, visible and not already held. Never throws. */
export async function requestWakeLock(): Promise<boolean> {
  try {
    if (!wakeLockSupported() || document.visibilityState !== "visible") return false;
    if (sentinel && !sentinel.released) return true;
    sentinel = (await (navigator as Navigator & { wakeLock: { request(t: "screen"): Promise<Sentinel> } }).wakeLock.request("screen"));
    return true;
  } catch {
    sentinel = null;
    return false;
  }
}

export async function releaseWakeLock(): Promise<void> {
  const s = sentinel;
  sentinel = null;
  try {
    await s?.release();
  } catch {
    /* ignore */
  }
}

/**
 * Hold the lock while `shouldHold()` is true, re-acquiring when the tab becomes visible again
 * (browsers drop the lock on hide). Returns a cleanup function.
 */
export function keepWakeLock(shouldHold: () => boolean = () => true): () => void {
  if (typeof document === "undefined") return () => {};
  const onVis = () => {
    if (document.visibilityState === "visible" && shouldHold()) void requestWakeLock();
  };
  document.addEventListener("visibilitychange", onVis);
  if (shouldHold()) void requestWakeLock();
  return () => {
    document.removeEventListener("visibilitychange", onVis);
    void releaseWakeLock();
  };
}
