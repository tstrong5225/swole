import { expect, type Page } from "@playwright/test";

/** Rest timers are off by default; turn them on (and optionally set seconds) through Settings. */
export async function enableRestTimer(page: Page, seconds?: number) {
  await page.goto("/settings");
  const sw = page.getByRole("switch", { name: "Rest timers" });
  if ((await sw.getAttribute("aria-checked")) !== "true") await sw.click();
  await expect(sw).toHaveAttribute("aria-checked", "true");
  if (seconds !== undefined) await page.getByLabel("Custom rest (seconds)").fill(String(seconds));
}

export type SeedSet = [weight: number, reps: number, warmup?: "w"];
export type SeedWorkout = { daysAgo: number; items: [exercise: string, sets: SeedSet[]][] };

/** Shared history for the Progress / Coach specs (all weights in lbs). */
export const HISTORY: SeedWorkout[] = [
  { daysAgo: 200, items: [["Barbell Bench Press - Medium Grip", [[150, 5]]]] },
  { daysAgo: 40, items: [["Barbell Bench Press - Medium Grip", [[175, 5], [175, 5]]], ["Bent Over Barbell Row", [[125, 8]]]] },
  { daysAgo: 15, items: [["Barbell Bench Press - Medium Grip", [[95, 10, "w"], [190, 5]]]] },
  { daysAgo: 8, items: [["Barbell Bench Press - Medium Grip", [[185, 5], [190, 5], [190, 5]]]] },
  { daysAgo: 3, items: [["Barbell Squat", [[225, 5], [225, 5], [225, 5]]], ["Barbell Curl", [[60, 10]]]] },
  { daysAgo: 1, items: [["Barbell Bench Press - Medium Grip", [[135, 10, "w"], [185, 5], [185, 5], [185, 5]]], ["Bent Over Barbell Row", [[135, 8], [135, 8]]]] },
];

/**
 * Write finished workouts straight into IndexedDB (raw API, so it works before any page code runs)
 * and leave the app on /. Reload/navigate afterwards so live queries pick the rows up.
 */
export async function seedHistory(page: Page, history: SeedWorkout[] = HISTORY) {
  await page.goto("/");
  await expect(page.getByRole("button", { name: "Start workout" })).toBeVisible();
  await page.evaluate(async (hist) => {
    const open = () =>
      new Promise<IDBDatabase>((res, rej) => {
        const r = indexedDB.open("swole");
        r.onsuccess = () => res(r.result);
        r.onerror = () => rej(r.error);
      });
    const db = await open();
    // The built-in exercise library is seeded asynchronously.
    for (let i = 0; i < 100; i++) {
      const n = await new Promise<number>((res) => (db.transaction("exercise").objectStore("exercise").count().onsuccess = (e) => res((e.target as IDBRequest<number>).result)));
      if (n > 100) break;
      await new Promise((r) => setTimeout(r, 100));
    }
    const idOf = (name: string) =>
      new Promise<string>((res, rej) => {
        db.transaction("exercise").objectStore("exercise").index("name").get(name).onsuccess = (e) => {
          const row = (e.target as IDBRequest<{ id: string } | undefined>).result;
          if (row) res(row.id);
          else rej(new Error(`no exercise ${name}`));
        };
      });
    const base = (at: number) => ({ id: crypto.randomUUID(), userId: "local", createdAt: at, updatedAt: at, deletedAt: null });
    const rows: { store: string; row: Record<string, unknown> }[] = [];
    for (const w of hist) {
      const at = Date.now() - w.daysAgo * 86_400_000;
      const wk = { ...base(at), name: "Seeded workout", startedAt: at, endedAt: at + 3_600_000, notes: "", source: "app" };
      rows.push({ store: "workout", row: wk });
      let order = 0;
      for (const [name, sets] of w.items) {
        const we = { ...base(at), workoutId: wk.id, exerciseId: await idOf(name), order: order++, supersetGroup: null, notes: "", targetSets: null, targetReps: null, targetRir: null };
        rows.push({ store: "workoutExercise", row: we });
        sets.forEach(([weight, reps, warm], k) =>
          rows.push({
            store: "workoutSet",
            row: { ...base(at), workoutExerciseId: we.id, order: k, setType: warm ? "warmup" : "normal", weight, weightUnit: "lbs", reps, seconds: null, distance: null, distanceUnit: null, rpe: null, rir: null, completedAt: at + k, note: "" },
          }),
        );
      }
    }
    await new Promise<void>((res, rej) => {
      const tx = db.transaction(["workout", "workoutExercise", "workoutSet"], "readwrite");
      for (const { store, row } of rows) tx.objectStore(store).add(row);
      tx.oncomplete = () => res();
      tx.onerror = () => rej(tx.error);
    });
    db.close();
  }, history);
}

/** No horizontal scroll, and no NaN/Infinity leaked into any SVG attribute. */
export async function expectNoOverflowOrNaN(page: Page) {
  const r = await page.evaluate(() => ({
    scroll: document.documentElement.scrollWidth,
    client: document.documentElement.clientWidth,
    bad: [...document.querySelectorAll("svg")].filter((s) => /NaN|Infinity/.test(s.outerHTML)).length,
    wide: [...document.querySelectorAll("main *")]
      .filter((el) => { const b = el.getBoundingClientRect(); return b.width > 0 && (b.right > document.documentElement.clientWidth + 1 || b.left < -1); })
      .filter((el) => !el.closest("[class*='overflow-x-auto']") && !el.closest("svg") && !(el as HTMLElement).className?.toString().includes("sr-only"))
      .slice(0, 5)
      .map((el) => `${el.tagName}.${(el as HTMLElement).className?.toString().slice(0, 60)}`),
  }));
  expect(r.scroll, "document scrollWidth").toBeLessThanOrEqual(r.client);
  expect(r.bad, "SVGs containing NaN/Infinity").toBe(0);
  expect(r.wide, "elements poking out of the viewport").toEqual([]);
}
