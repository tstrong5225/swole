/**
 * Debounced, flushable autosave. Latest job per key wins; `flushSaves` runs everything pending now.
 * Call `installAutosaveFlush()` once to flush on tab hide / pagehide; call `flushSaves()` on blur.
 */
export const SAVE_DELAY_MS = 250;

type Job = () => Promise<unknown> | unknown;
const jobs = new Map<string, Job>();
const timers = new Map<string, ReturnType<typeof setTimeout>>();
const tails = new Map<string, Promise<unknown>>();
let inflight: Promise<unknown>[] = [];

export function scheduleSave(
  key: string,
  job: Job,
  delay = SAVE_DELAY_MS,
): void {
  jobs.set(key, job);
  const t = timers.get(key);
  if (t) clearTimeout(t);
  timers.set(
    key,
    setTimeout(() => void runKey(key), Math.min(delay, 300)),
  );
}

/** Drop a pending (not yet started) save for this key. */
export function cancelSave(key: string): void {
  const t = timers.get(key);
  if (t) clearTimeout(t);
  timers.delete(key);
  jobs.delete(key);
}

function runKey(key: string): Promise<unknown> {
  const t = timers.get(key);
  if (t) clearTimeout(t);
  timers.delete(key);
  const job = jobs.get(key);
  jobs.delete(key);
  if (!job) return Promise.resolve();
  // Serialize per key: a newer job waits for an older in-flight one; otherwise start synchronously.
  const exec = (): Promise<unknown> => {
    try {
      return Promise.resolve(job());
    } catch (e) {
      return Promise.reject(e);
    }
  };
  const prev = tails.get(key);
  const p: Promise<unknown> = (prev ? prev.then(exec) : exec())
    .catch(() => {})
    .finally(() => {
      inflight = inflight.filter((x) => x !== p);
      if (tails.get(key) === p) tails.delete(key);
    });
  tails.set(key, p);
  inflight.push(p);
  return p;
}

/** Run all pending saves immediately and wait for them (and any already running). */
export async function flushSaves(): Promise<void> {
  for (const key of [...jobs.keys()]) void runKey(key);
  await Promise.all(inflight);
}

export const hasPendingSaves = (): boolean => jobs.size > 0;

let installed = false;
export function installAutosaveFlush(): void {
  if (installed || typeof document === "undefined") return;
  installed = true;
  const flush = () => void flushSaves();
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") flush();
  });
  window.addEventListener("pagehide", flush);
}
