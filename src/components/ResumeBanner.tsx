"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useLiveQuery } from "dexie-react-hooks";
import { getActiveWorkout } from "@/lib/workouts";

/** Shown on every tab except Workout while a workout is in progress. */
export function ResumeBanner() {
  const pathname = usePathname();
  const active = useLiveQuery(() => getActiveWorkout(), []);
  if (!active || pathname === "/") return null;
  return (
    <Link
      href="/"
      className="mb-4 flex min-h-12 items-center justify-between rounded-2xl bg-accent px-4 py-2 font-semibold text-accent-fg"
    >
      <span>Workout in progress · {active.name}</span>
      <span>Resume ›</span>
    </Link>
  );
}
