"use client";

import { useEffect, useState } from "react";

async function check(): Promise<boolean> {
  if (!("serviceWorker" in navigator) || !("caches" in window)) return false;
  const reg = await navigator.serviceWorker.getRegistration();
  if (!reg?.active) return false;
  const names = (await caches.keys()).filter((k) => k.startsWith("swole-"));
  for (const n of names) if ((await (await caches.open(n)).keys()).length > 0) return true;
  return false;
}

export function OfflineStatus() {
  const [ready, setReady] = useState<boolean | null>(null);
  useEffect(() => {
    let live = true;
    const run = () => void check().then((r) => live && setReady(r)).catch(() => live && setReady(false));
    run();
    const t = setInterval(() => ready !== true && run(), 2000);
    return () => {
      live = false;
      clearInterval(t);
    };
  }, [ready]);
  return (
    <p role="status" data-testid="offline-status" className="mt-1 text-sm text-muted">
      {ready === null ? "Checking offline support…" : ready ? "Offline ready" : "Offline not ready yet"}
    </p>
  );
}
