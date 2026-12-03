/**
 * Debounced, flushable autosave. Latest job per key wins; `flushSaves` runs everything pending now.
 * Call `installAutosaveFlush()` once to flush on tab hide / pagehide; call `flushSaves()` on blur.
 */
export const SAVE_DELAY_MS = 250;

type Job = () => Promise<unknown> | unknown;
const jobs = new Map<string, Job>();
const timers = new Map<string, ReturnType<typeof setTimeout>>();
let inflight: Promise<unknown>[] = [];

export function scheduleSave(key: string, job: Job, delay = SAVE_DELAY_MS): void {
  jobs.set(key, job);
  const t = timers.get(key);
  if (t) clearTimeout(t);
  timers.set(
    key,
    setTimeout(() => void runKey(key), Math.min(delay, 300)),
  );
}

function runKey(key: string): Promise<unknown> {
  const t = timers.get(key);
  if (t) clearTimeout(t);
  timers.delete(key);
  const job = jobs.get(key);
  jobs.delete(key);
  if (!job) return Promise.resolve();
  const p: Promise<unknown> = Promise.resolve()
    .then(job)
    .catch(() => {})
    .finally(() => {
      inflight = inflight.filter((x) => x !== p);
    });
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
