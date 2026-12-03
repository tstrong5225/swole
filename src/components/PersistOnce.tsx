"use client";

import { useEffect } from "react";
import { requestPersistOnce } from "@/lib/storage";

export function PersistOnce() {
  useEffect(() => {
    void requestPersistOnce().catch(() => {});
  }, []);
  return null;
}
