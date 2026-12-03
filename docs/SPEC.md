# Swole - spec for Phase 0 + 1 (personal workout tracker, Strong replacement)

Owner: Tyler (Samsung S26 Ultra / Android Chrome, plus Windows Chrome). No Apple devices. Units: lbs default (user setting lbs/kg).
Single user now, may share later => every row has `userId`; local constant LOCAL_USER_ID = "local"; auth that can add users is a LATER phase (do NOT build auth now, just keep userId everywhere).
Dark theme, ONE accent color. App name "Swole". Mobile-first (design at 360-412px wide), big tap targets.

## Stack (fixed)
Next.js 16 App Router + TypeScript (strict), Tailwind CSS, Dexie (+ dexie-react-hooks) for the local IndexedDB store, Vitest for unit tests, Playwright for smoke/e2e (mobile viewport, chromium installed already in ~/.cache/ms-playwright), Prisma schema (Postgres) written + `prisma validate`d only (no DB connection, no Neon yet).
Pages are client-rendered (offline-first). Use query params for ids (e.g. /exercise?id=...), NOT dynamic route segments, so a service worker can cache the shell. No server routes needed in this phase.
Hand-written service worker (public/sw.js) + manifest.webmanifest + icons (generate simple PNG icons with a script, e.g. sharp or a tiny node PNG writer; accent-colored "S"). App must load and work after `context.setOffline(true)` + reload in a production build.
Request `navigator.storage.persist()` on first run and show status in Settings.

## Sync-ready data rules (Dexie + Prisma must match)
- All ids are client-generated UUIDs (crypto.randomUUID()). Seed exercises get deterministic ids: `seed:<free-exercise-db id>`.
- Every table has: id, userId, createdAt, updatedAt (epoch ms), deletedAt (nullable, soft delete). Never hard-delete user data in app code.
- Weight stored AS ENTERED with its unit (`weight`, `weightUnit` 'lbs'|'kg'); kg is derived in helpers. Keep 0 vs null distinct (null = not recorded).
- e1RM is derived, never stored.

## Tables
- exercise: id, userId, name, type ('weight_reps'|'bodyweight_reps'|'assisted_bodyweight'|'duration'|'distance'), category, level, force, mechanic, equipmentId (nullable -> equipment), primaryMuscleIds[], secondaryMuscleIds[], instructions[], source ('seed'|'custom'), seedId (nullable), archived(bool) + sync fields
- equipment: id, userId, name, source ('seed'|'custom') + sync fields
- muscle: id, userId, name, source + sync fields
- exerciseAlias: id, userId, exerciseId, alias (for Strong import matching later) + sync fields
- workout: id, userId, name, startedAt, endedAt (nullable while in progress), notes, source ('app'|'strong_import') + sync fields
- workoutExercise: id, userId, workoutId, exerciseId, order, supersetGroup (nullable), notes + sync fields
- workoutSet: id, userId, workoutExerciseId, order, setType ('normal'|'warmup'|'drop'|'failure'), weight (nullable), weightUnit, reps (nullable), seconds (nullable), distance (nullable), distanceUnit (nullable), rpe (nullable), completedAt (nullable), note + sync fields
- routine, routineExercise (schema only, UI later)
- bodyMetric (schema only, UI later)
- importRun (schema only; used by Strong importer)
- settings: single row per user: userId, weightUnit, restTimerSeconds default 90, theme='dark'
Prisma schema mirrors these (snake_case mapping ok), with @@index([userId, updatedAt]) for sync.

## Exercise seed
docs/free-exercise-db.exercises.json is the full free-exercise-db dist file (876 exercises, Unlicense/public domain). Fields: id,name,force,level,mechanic,equipment,primaryMuscles[],secondaryMuscles[],instructions[],category,images[]. 77 have no equipment (map to equipment "Body weight/none"? -> map null equipment to 'body only'), 'other' stays 'Other', 'kettlebells' -> 'Kettlebell' etc (normalize Title Case, singular). Build a script (scripts/build-seed.ts or .mjs) that converts it to public/seed/exercises.json + equipment + muscles (17 muscles). Infer exercise.type: category 'cardio' -> 'duration'; equipment 'body only' -> 'bodyweight_reps'; names containing 'assisted' -> 'assisted_bodyweight' (check data); stretching -> 'duration'; everything else 'weight_reps'. Seeding into Dexie is idempotent (upsert by id, never overwrite user edits: if a seed exercise row has been modified by the user (updatedAt > seed time) keep it). Show attribution/licence on an About page (free-exercise-db by yuhonas, Unlicense, link) and keep the LICENSE note in the repo (docs/THIRD_PARTY.md). Images are NOT bundled in this phase (do not hotlink at render time either).

## Features
Phase 0: scaffold, theme, nav (bottom tab bar: Workout, Exercises, History? (History = list of past workouts), Settings), Dexie schema + persistence, seed, exercise library: search (name), filter by equipment and muscle, exercise detail page showing instructions + history; add custom exercise (name, type, equipment, primary/secondary muscles) incl. adding a new custom equipment inline; edit/archive custom exercises.
Phase 1: offline workout logging. Start empty workout, add exercises (searchable picker), add sets: weight, reps, set type (tap to cycle/choose), mark set complete (checkbox) which starts the rest timer; previous-set autofill (default a new set to the last completed set of that exercise from any past workout, or the previous set in this workout); rest timer based on stored end timestamp (not setInterval counting) with +15s/-15s/skip, uses document visibility to recover, optional vibration; screen wake lock while a workout is active (feature-detect); autosave every edit to Dexie; an in-progress workout survives reload/crash and shows a resume banner; finish (sets endedAt) and discard (soft delete) with confirm; delete/reorder exercise in the workout; delete a set. Per-exercise history on the exercise detail page: grouped by workout date (newest first), showing each set (weight x reps, set type), best set (by e1RM, Epley, reps<=10 only) per session, and a date picker/jump ("how I lifted on/near this date"). History tab lists workouts, tap to view. Warm-up sets excluded from "best set" and PR flags by default.
Feature flag: `NEXT_PUBLIC_FEATURE_STRONG_IMPORT` (default off). Strong import is NOT built in this phase except a pure parser lib behind the flag in a later chunk if told to.

## Quality bar
TypeScript strict, ESLint clean, `npm run test` (vitest), `npm run test:e2e` (playwright, mobile viewport Pixel 7 / 412x915, against `next build && next start` on a free port), `npm run build` green. Pure logic (e1RM, unit conversion, previous-set lookup, seed transform, rest-timer math, history grouping) is in src/lib with unit tests. Keep files small and readable. Update PROGRESS.md at the end of each chunk (what was done, decisions, known gaps, test results).
