"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useState } from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { db, newRow, touch } from "@/lib/db";
import { TYPE_LABELS, validateName } from "@/lib/exercises";
import { useSeeded } from "@/lib/useSeeded";
import type { Exercise, ExerciseType } from "@/lib/types";

const field = "h-12 w-full rounded-xl border border-border bg-surface px-3 text-base text-fg";
const ADD = "__add__";

function MusclePicker({
  label, muscles, selected, onToggle, error, disabled = [],
}: {
  label: string;
  muscles: { id: string; name: string }[];
  selected: string[];
  onToggle: (id: string) => void;
  error?: string | null;
  disabled?: string[];
}) {
  return (
    <fieldset className="mt-5">
      <legend className="mb-2 text-sm font-medium">{label}</legend>
      <div className="flex flex-wrap gap-2">
        {muscles.map((m) => {
          const on = selected.includes(m.id);
          return (
            <button
              key={m.id}
              type="button"
              aria-pressed={on}
              disabled={disabled.includes(m.id)}
              onClick={() => onToggle(m.id)}
              className={`h-11 rounded-full border px-4 text-sm disabled:opacity-30 ${
                on ? "border-accent bg-accent font-semibold text-accent-fg" : "border-border bg-surface"
              }`}
            >
              {m.name}
            </button>
          );
        })}
      </div>
      {error && <p role="alert" className="mt-1 text-sm text-red-400">{error}</p>}
    </fieldset>
  );
}

export function ExerciseForm() {
  const editId = useSearchParams().get("id");
  const router = useRouter();
  const ready = useSeeded() === "ready";
  const equipment = useLiveQuery(
    () => (ready ? db.equipment.filter((e) => e.deletedAt === null).sortBy("name") : []),
    [ready],
  );
  const muscles = useLiveQuery(
    () => (ready ? db.muscle.filter((e) => e.deletedAt === null).sortBy("name") : []),
    [ready],
  );
  const all = useLiveQuery(
    () => (ready ? db.exercise.filter((e) => e.deletedAt === null).toArray() : []),
    [ready],
  );

  const [name, setName] = useState("");
  const [type, setType] = useState<ExerciseType>("weight_reps");
  const [equipmentId, setEquipmentId] = useState("");
  const [newEquip, setNewEquip] = useState<string | null>(null);
  const [primary, setPrimary] = useState<string[]>([]);
  const [secondary, setSecondary] = useState<string[]>([]);
  const [submitted, setSubmitted] = useState(false);
  const [equipError, setEquipError] = useState<string | null>(null);
  const [loaded, setLoaded] = useState(!editId);
  const [notEditable, setNotEditable] = useState(false);

  useEffect(() => {
    if (!editId || !ready) return;
    void db.exercise.get(editId).then((e) => {
      if (!e || e.source !== "custom") setNotEditable(true);
      else {
        setName(e.name);
        setType(e.type);
        setEquipmentId(e.equipmentId ?? "");
        setPrimary(e.primaryMuscleIds);
        setSecondary(e.secondaryMuscleIds);
      }
      setLoaded(true);
    });
  }, [editId, ready]);

  if (!ready || !loaded || !equipment || !muscles || !all)
    return <p role="status" className="text-muted">Loading exercise library...</p>;
  if (notEditable)
    return (
      <p>
        Only custom exercises can be edited. <Link href="/exercises" className="text-accent">Back</Link>
      </p>
    );

  const nameError = validateName(name, all, editId ?? undefined);
  const primaryError = primary.length === 0 ? "Pick at least one primary muscle." : null;
  const equipmentError = !equipmentId ? "Choose equipment." : null;
  const invalid = !!(nameError || primaryError || equipmentError);

  const toggle = (list: string[], set: (v: string[]) => void, id: string) =>
    set(list.includes(id) ? list.filter((x) => x !== id) : [...list, id]);

  async function addEquipment() {
    const n = (newEquip ?? "").trim();
    if (!n) return setEquipError("Equipment name is required.");
    const dupe = equipment!.find((e) => e.name.toLowerCase() === n.toLowerCase());
    if (dupe) {
      setEquipmentId(dupe.id);
    } else {
      const row = newRow({ name: n, source: "custom" as const });
      await db.equipment.add(row);
      setEquipmentId(row.id);
    }
    setNewEquip(null);
    setEquipError(null);
  }

  async function save(ev: React.FormEvent) {
    ev.preventDefault();
    setSubmitted(true);
    if (invalid) return;
    const fields = {
      name: name.trim(),
      type,
      equipmentId,
      primaryMuscleIds: primary,
      secondaryMuscleIds: secondary.filter((m) => !primary.includes(m)),
    };
    if (editId) {
      await touch(db.exercise, editId, fields);
      router.push(`/exercise?id=${encodeURIComponent(editId)}`);
    } else {
      const row = newRow<Omit<Exercise, "id" | "userId" | "createdAt" | "updatedAt" | "deletedAt">>({
        ...fields,
        category: "strength",
        level: null,
        force: null,
        mechanic: null,
        instructions: [],
        source: "custom",
        seedId: null,
        archived: false,
      });
      await db.exercise.add(row);
      router.push(`/exercise?id=${encodeURIComponent(row.id)}`);
    }
  }

  return (
    <form onSubmit={(e) => void save(e)} noValidate>
      <Link href={editId ? `/exercise?id=${encodeURIComponent(editId)}` : "/exercises"} className="inline-block py-2 text-sm text-muted">
        ← Cancel
      </Link>
      <h1 className="mb-4 text-2xl font-bold tracking-tight">{editId ? "Edit exercise" : "New exercise"}</h1>

      <label htmlFor="ex-name" className="mb-1 block text-sm font-medium">Name</label>
      <input
        id="ex-name"
        value={name}
        onChange={(e) => setName(e.target.value)}
        aria-invalid={submitted && !!nameError}
        aria-describedby={submitted && nameError ? "ex-name-err" : undefined}
        autoComplete="off"
        className={field}
      />
      {submitted && nameError && <p id="ex-name-err" role="alert" className="mt-1 text-sm text-red-400">{nameError}</p>}

      <label htmlFor="ex-type" className="mb-1 mt-5 block text-sm font-medium">Type</label>
      <select id="ex-type" value={type} onChange={(e) => setType(e.target.value as ExerciseType)} className={field}>
        {Object.entries(TYPE_LABELS).map(([v, l]) => (<option key={v} value={v}>{l}</option>))}
      </select>

      <label htmlFor="ex-equip" className="mb-1 mt-5 block text-sm font-medium">Equipment</label>
      <select
        id="ex-equip"
        value={newEquip !== null ? ADD : equipmentId}
        onChange={(e) => {
          if (e.target.value === ADD) setNewEquip("");
          else {
            setNewEquip(null);
            setEquipmentId(e.target.value);
          }
        }}
        className={field}
      >
        <option value="">Select equipment…</option>
        {equipment.map((e) => (<option key={e.id} value={e.id}>{e.name}</option>))}
        <option value={ADD}>＋ Add new equipment</option>
      </select>
      {newEquip !== null && (
        <div className="mt-2 flex gap-2">
          <input
            aria-label="New equipment name"
            value={newEquip}
            onChange={(e) => setNewEquip(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                void addEquipment();
              }
            }}
            className={field}
          />
          <button type="button" onClick={() => void addEquipment()} className="h-12 shrink-0 rounded-xl bg-accent px-4 font-semibold text-accent-fg">
            Add
          </button>
        </div>
      )}
      {equipError && <p role="alert" className="mt-1 text-sm text-red-400">{equipError}</p>}
      {submitted && equipmentError && newEquip === null && <p role="alert" className="mt-1 text-sm text-red-400">{equipmentError}</p>}

      <MusclePicker
        label="Primary muscles"
        muscles={muscles}
        selected={primary}
        onToggle={(id) => {
          toggle(primary, setPrimary, id);
          setSecondary(secondary.filter((m) => m !== id));
        }}
        error={submitted ? primaryError : null}
      />
      <MusclePicker
        label="Secondary muscles (optional)"
        muscles={muscles}
        selected={secondary}
        onToggle={(id) => toggle(secondary, setSecondary, id)}
        disabled={primary}
      />

      <button type="submit" className="mt-8 h-14 w-full rounded-xl bg-accent text-lg font-semibold text-accent-fg active:opacity-80">
        {editId ? "Save changes" : "Save exercise"}
      </button>
    </form>
  );
}
