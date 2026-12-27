"use client";

import Link from "next/link";
import { useRef, useState } from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { useRouter } from "next/navigation";
import { db } from "@/lib/db";
import type { CoachRoutine } from "@/lib/coachRoutine";
import { saveRoutineToTemplates } from "@/lib/routineImport";
import { startWorkoutFromRoutine } from "@/lib/workouts";

const GROUP_COLORS = ["#c6ff3d", "#38bdf8", "#fb923c", "#f472b6"];

/** Preview of a coach-suggested routine with one-tap "Save to Templates" and "Start". */
export function RoutineCard({ routine, sourceKey }: { routine: CoachRoutine; sourceKey: string }) {
  const router = useRouter();
  const inFlight = useRef(false);
  const [saving, setSaving] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const [activeBlocked, setActiveBlocked] = useState(false);
  const [created, setCreated] = useState<string[]>([]);
  const [unavailable, setUnavailable] = useState<{ day: number; names: string[] } | null>(null);

  // Saved state comes from the DB so it survives reloads and double-taps in other tabs.
  const saved = useLiveQuery(
    async () => {
      const rows = await db.routine.filter((r) => r.deletedAt === null && r.sourceKey?.startsWith(`${sourceKey}:d`) === true).toArray();
      return rows.sort((a, b) => (a.sourceKey ?? "").localeCompare(b.sourceKey ?? "", undefined, { numeric: true }));
    },
    [sourceKey],
  );
  const savedByDay = new Map((saved ?? []).map((r) => [r.sourceKey, r.id]));
  const allSaved = routine.days.every((_, i) => savedByDay.has(`${sourceKey}:d${i}`));

  async function save() {
    if (inFlight.current || allSaved) return;
    inFlight.current = true;
    setSaving(true);
    setNote(null);
    try {
      const r = await saveRoutineToTemplates(routine, sourceKey);
      setCreated(r.created);
    } catch {
      setNote("Couldn't save the template. Please try again.");
    } finally {
      inFlight.current = false;
      setSaving(false);
    }
  }

  async function start(day: number, allowPartial = false) {
    const id = savedByDay.get(`${sourceKey}:d${day}`);
    if (!id || inFlight.current) return;
    inFlight.current = true;
    setUnavailable(null);
    setNote(null);
    try {
      const r = await startWorkoutFromRoutine(id, undefined, undefined, { allowPartial });
      if (r.ok) router.push("/");
      else if (r.reason === "active") setActiveBlocked(true);
      else if (r.reason === "unavailable") setUnavailable({ day, names: r.unavailable });
      else setNote("That template has no usable exercises (they were deleted or archived).");
    } finally {
      inFlight.current = false;
    }
  }

  return (
    <div data-testid="routine-card" aria-label={`Routine: ${routine.name}`} role="group" className="mt-3 rounded-2xl border border-accent/40 bg-surface-2 p-3">
      <p className="text-xs uppercase tracking-wide text-accent">Routine</p>
      <h3 className="text-lg font-bold">{routine.name}</h3>
      {routine.notes && <p className="mt-1 text-sm text-muted">{routine.notes}</p>}
      {routine.days.map((day, di) => {
        const letters = new Map<number, string>();
        for (const e of day.exercises) if (e.supersetGroup !== null && !letters.has(e.supersetGroup)) letters.set(e.supersetGroup, String.fromCharCode(65 + letters.size));
        return (
          <div key={di} className="mt-3" data-testid="routine-day">
            <p className="font-semibold">{day.name}</p>
            <ul className="mt-1 space-y-1">
              {day.exercises.map((e, ei) => {
                const letter = e.supersetGroup !== null ? letters.get(e.supersetGroup) : undefined;
                return (
                  <li
                    key={ei}
                    className="rounded-lg bg-surface px-2 py-1.5 text-sm"
                    style={letter ? { borderLeft: `4px solid ${GROUP_COLORS[(letter.charCodeAt(0) - 65) % GROUP_COLORS.length]}` } : undefined}
                  >
                    <span className="font-medium">{e.name}</span>
                    <span className="block text-muted">
                      {e.sets} × {e.reps}
                      {e.targetRir !== null && ` · RIR ${e.targetRir}`}
                      {letter && ` · Superset ${letter}`}
                    </span>
                    {e.notes && <span className="block text-xs text-muted">{e.notes}</span>}
                  </li>
                );
              })}
            </ul>
            {allSaved && (
              <button
                type="button"
                onClick={() => void start(di)}
                className="mt-2 h-11 w-full rounded-xl bg-accent font-semibold text-accent-fg"
              >
                {routine.days.length > 1 ? `Start ${day.name}` : "Start workout from this template"}
              </button>
            )}
          </div>
        );
      })}
      {!allSaved ? (
        <button
          type="button"
          onClick={() => void save()}
          disabled={saving}
          className="mt-3 h-12 w-full rounded-xl bg-accent font-semibold text-accent-fg disabled:opacity-60"
        >
          {saving ? "Saving..." : "Save to Templates"}
        </button>
      ) : (
        <p role="status" className="mt-3 rounded-lg bg-[var(--done-bg)] px-3 py-2 text-sm font-semibold text-[var(--done)]">
          ✓ Saved to Templates{created.length ? ` (created ${created.length} custom exercise${created.length > 1 ? "s" : ""}: ${created.join(", ")})` : ""}
        </p>
      )}
      {activeBlocked && (
        <p role="alert" className="mt-2 text-sm text-amber-300">
          A workout is already in progress, so nothing was replaced. <Link href="/" className="underline">Resume it</Link>, or finish/discard it and start this template from the Workout tab.
        </p>
      )}
      {unavailable && (
        <div role="alert" className="mt-2 text-sm text-amber-300">
          <p>
            {unavailable.names.join(", ")} {unavailable.names.length === 1 ? "is" : "are"} archived or deleted and would be left out.
          </p>
          <button type="button" onClick={() => void start(unavailable.day, true)} className="mt-1 h-11 rounded-xl bg-surface px-3 font-semibold text-fg">
            Start without {unavailable.names.length === 1 ? "it" : "them"}
          </button>
        </div>
      )}
      {note && <p role="alert" className="mt-2 text-sm text-red-400">{note}</p>}
    </div>
  );
}
