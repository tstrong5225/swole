import { db, newRow, type SwoleDB } from "./db";
import { normalizeName, parseHttpUrl, validateName } from "./exercises";
import type { Equipment, Exercise, ExerciseType } from "./types";

/** A user-facing failure (duplicate name, stale/ineligible row). */
export class LibraryError extends Error {}

export interface ExerciseFields {
  name: string;
  type: ExerciseType;
  equipmentId: string;
  primaryMuscleIds: string[];
  secondaryMuscleIds: string[];
}

/** Create a custom exercise. Uniqueness check and write share one rw transaction. */
export async function createCustomExercise(f: ExerciseFields, database: SwoleDB = db): Promise<Exercise> {
  return database.transaction("rw", database.exercise, async () => {
    const all = await database.exercise.filter((e) => e.deletedAt === null).toArray();
    const err = validateName(f.name, all);
    if (err) throw new LibraryError(err);
    const row = newRow<Omit<Exercise, "id" | "userId" | "createdAt" | "updatedAt" | "deletedAt">>({
      ...f,
      name: f.name.trim().replace(/\s+/g, " "),
      secondaryMuscleIds: f.secondaryMuscleIds.filter((m) => !f.primaryMuscleIds.includes(m)),
      category: "strength",
      level: null,
      force: null,
      mechanic: null,
      instructions: [],
      source: "custom",
      seedId: null,
      archived: false,
      userModified: true,
      formVideoUrl: null,
      formImageUrl: null,
      trackRir: false,
    });
    await database.exercise.add(row);
    return row;
  });
}

/** Edit a custom exercise. Re-checks eligibility and name uniqueness at write time. */
export async function updateCustomExercise(id: string, f: ExerciseFields, database: SwoleDB = db): Promise<void> {
  await database.transaction("rw", database.exercise, async () => {
    const cur = await database.exercise.get(id);
    assertEditable(cur);
    const all = await database.exercise.filter((e) => e.deletedAt === null).toArray();
    const err = validateName(f.name, all, id);
    if (err) throw new LibraryError(err);
    await database.exercise.update(id, {
      ...f,
      name: f.name.trim().replace(/\s+/g, " "),
      secondaryMuscleIds: f.secondaryMuscleIds.filter((m) => !f.primaryMuscleIds.includes(m)),
      userModified: true,
      updatedAt: Date.now(),
    });
  });
}

export async function setExerciseArchived(id: string, archived: boolean, database: SwoleDB = db): Promise<void> {
  await database.transaction("rw", database.exercise, async () => {
    assertEditable(await database.exercise.get(id));
    await database.exercise.update(id, { archived, userModified: true, updatedAt: Date.now() });
  });
}

export const NOT_EDITABLE_MESSAGE =
  "This exercise can't be edited: it was deleted, doesn't exist, or is a built-in exercise.";

export function isEditable(e: Exercise | undefined): e is Exercise {
  return !!e && e.source === "custom" && e.deletedAt === null;
}
function assertEditable(e: Exercise | undefined): asserts e is Exercise {
  if (!isEditable(e)) throw new LibraryError(NOT_EDITABLE_MESSAGE);
}

/** Add custom equipment, or return the existing one with the same normalized name. One transaction. */
export async function addCustomEquipment(name: string, database: SwoleDB = db): Promise<Equipment> {
  const key = normalizeName(name);
  if (!key) throw new LibraryError("Equipment name is required.");
  return database.transaction("rw", database.equipment, async () => {
    const dupe = await database.equipment.filter((e) => e.deletedAt === null && normalizeName(e.name) === key).first();
    if (dupe) return dupe;
    const row = newRow<Omit<Equipment, "id" | "userId" | "createdAt" | "updatedAt" | "deletedAt">>({
      name: name.trim().replace(/\s+/g, " "),
      source: "custom",
      userModified: true,
    });
    await database.equipment.add(row);
    return row as Equipment;
  });
}

export interface FormSettings {
  /** Blank clears. Throws LibraryError on a non-http(s) URL. */
  videoUrl: string;
  imageUrl: string;
}

/** Save form video/image links. Works for built-in and custom exercises (marks the row user-owned). */
export async function setExerciseFormSettings(id: string, f: FormSettings, database: SwoleDB = db): Promise<void> {
  const video = parseHttpUrl(f.videoUrl);
  const image = parseHttpUrl(f.imageUrl);
  if (f.videoUrl.trim() && !video) throw new LibraryError("Video link must start with http:// or https://");
  if (f.imageUrl.trim() && !image) throw new LibraryError("Image link must start with http:// or https://");
  await database.transaction("rw", database.exercise, async () => {
    const cur = await database.exercise.get(id);
    if (!cur || cur.deletedAt !== null) throw new LibraryError("Exercise not found.");
    await database.exercise.update(id, { formVideoUrl: video, formImageUrl: image, userModified: true, updatedAt: Date.now() });
  });
}

/** Turn RIR tracking on/off for any exercise (marks a built-in row user-owned so it persists). */
export async function setExerciseTrackRir(id: string, on: boolean, database: SwoleDB = db): Promise<void> {
  await database.transaction("rw", database.exercise, async () => {
    const cur = await database.exercise.get(id);
    if (!cur || cur.deletedAt !== null) throw new LibraryError("Exercise not found.");
    await database.exercise.update(id, { trackRir: on, userModified: true, updatedAt: Date.now() });
  });
}
