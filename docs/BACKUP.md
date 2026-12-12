# Backup, restore and CSV export

## JSON backup (`swole-backup-YYYY-MM-DD.json`)
```
{ "format": "swole-backup", "version": 1, "exportedAt": "<ISO>", "appSchemaVersion": 3,
  "userId": "local", "counts": { "<table>": n, ... }, "tables": { "<table>": [rows...] } }
```
- Tables: exercise, equipment, muscle, exerciseAlias, workout, workoutExercise, workoutSet, routine,
  routineExercise, bodyMetric, importRun, settings. Rows are exactly the Dexie rows (ids preserved).
- Soft-deleted rows (tombstones) and the in-progress workout are included.
- exercise / equipment / muscle: only rows that are custom, user-modified or soft-deleted are stored;
  untouched seed rows are re-created from the bundled seed after restore.
- The device-local `meta` table (seed version, rest timer, backup bookkeeping) is not exported.
- Files with another `format`, a `version` newer than this app, or an `appSchemaVersion` newer than the local
  database are refused. Every row is type-checked (finite numbers, enums, required fields, unique ids,
  `counts` must match); one bad row rejects the whole file.

## Restore
- **Replace** (default): in ONE transaction every user-data table is cleared and filled from the file;
  the seed marker is reset and the seed re-applied afterwards. The active workout is restored as in the file.
- **Merge**: per row (by id) the larger `updatedAt` wins; on a tie a tombstone wins. A user-modified seed row beats an
  untouched local one. Refused if both sides have a different workout in progress.
- Both modes are atomic: any error rolls back everything. If a workout is active on the device the UI
  makes you choose the mode explicitly.

## Workouts CSV (`swole-workouts-YYYY-MM-DD.csv`)
Strong-style, CRLF line endings, header:
`Date,Workout Name,Duration,Exercise Name,Set Order,Weight,Reps,Distance,Seconds,Notes,Workout Notes,RPE`
- One row per completed, non-deleted set of finished, non-deleted workouts (oldest first).
- Date: local `YYYY-MM-DD HH:MM:SS` of workout start. Duration: `45m` / `1h 5m`.
- Weight and Distance are in the unit they were entered in; **there is no unit column**.
- Set Order is 1-based per exercise, counting only exported sets.
- Notes = the set note; Workout Notes = the workout note (repeated on each row). Empty weight/reps/distance/seconds are `0`; empty RPE is blank.
- **Set type (warm-up/drop/failure) is not exportable**; warm-up sets are exported like any other set.
- RFC 4180 quoting; text fields (names, notes) starting with `= + - @` get a leading `'` to defuse spreadsheet formulas. Numbers are never altered.
