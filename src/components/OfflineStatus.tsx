"use client";

import { useEffect, useState } from "react";
import { SEED_VERSION } from "@/lib/seed";

const REQUIRED = [
  "/",
  "/exercises",
  "/history",
  "/settings",
  ...["manifest", "exercises", "equipment", "muscles"].map((f) => `/seed/${f}.json?v=${SEED_VERSION}`),
];

function askCacheName(worker: ServiceWorker): Promise<string | null> {
  return new Promise((resolve) => {
    const ch = new MessageChannel();
    const t = setTimeout(() => resolve(null), 2000);
    ch.port1.onmessage = (e) => {
      clearTimeout(t);
      resolve(typeof e.data === "string" ? e.data : null);
    };
    worker.postMessage({ type: "cache-name" }, [ch.port2]);
  });
}

/** Ready only when the controlling worker's own versioned cache holds the required shell entries. */
async function check(): Promise<boolean> {
  if (!("serviceWorker" in navigator) || !("caches" in window)) return false;
  const reg = await navigator.serviceWorker.getRegistration();
  if (!reg?.active) return false;
  const name = await askCacheName(reg.active);
  if (!name || !(await caches.has(name))) return false;
  const cache = await caches.open(name);
  for (const u of REQUIRED) if (!(await cache.match(u))) return false;
  return true;
}

export function OfflineStatus() {
  const [ready, setReady] = useState<boolean | null>(null);
  useEffect(() => {
    let live = true;
    const run = () => void check().then((r) => live && setReady(r)).catch(() => live && setReady(false));
    run();
    const onCtl = () => run();
    navigator.serviceWorker?.addEventListener("controllerchange", onCtl);
    const t = setInterval(() => ready !== true && run(), 2000);
    return () => {
      live = false;
      clearInterval(t);
      navigator.serviceWorker?.removeEventListener("controllerchange", onCtl);
    };
  }, [ready]);
  return (
    <p role="status" data-testid="offline-status" className="mt-1 text-sm text-muted">
      {ready === null ? "Checking offline support…" : ready ? "Offline ready" : "Offline not ready yet"}
    </p>
  );
}
