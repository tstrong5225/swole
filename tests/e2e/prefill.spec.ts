import { expect, test, type Page } from "@playwright/test";
import { seedHistory } from "./helpers";

const EX = "Barbell Bench Press - Medium Grip";

async function seedTemplate(page: Page, name: string, exercise: string, targetSets: number) {
  await page.evaluate(
    async ([tname, ex, n]) => {
      const db = await new Promise<IDBDatabase>((res, rej) => {
        const r = indexedDB.open("swole");
        r.onsuccess = () => res(r.result);
        r.onerror = () => rej(r.error);
      });
      const exId = await new Promise<string>((res) => {
        db.transaction("exercise").objectStore("exercise").index("name").get(ex as string).onsuccess = (e) =>
          res((e.target as IDBRequest<{ id: string }>).result.id);
      });
      const at = Date.now();
      const base = () => ({ id: crypto.randomUUID(), userId: "local", createdAt: at, updatedAt: at, deletedAt: null });
      const routine = { ...base(), name: tname, notes: "", sourceKey: null };
      const re = { ...base(), routineId: routine.id, exerciseId: exId, order: 0, supersetGroup: null, targetSets: n, targetReps: "5", targetRir: null, notes: "" };
      await new Promise<void>((res, rej) => {
        const tx = db.transaction(["routine", "routineExercise"], "readwrite");
        tx.objectStore("routine").add(routine);
        tx.objectStore("routineExercise").add(re);
        tx.oncomplete = () => res();
        tx.onerror = () => rej(tx.error);
      });
      db.close();
    },
    [name, exercise, targetSets] as const,
  );
}

async function addExercise(page: Page) {
  await page.getByRole("button", { name: "Add exercise" }).click();
  const dlg = page.getByRole("dialog", { name: "Add exercise" });
  await dlg.getByLabel("Search exercises").fill(EX);
  await dlg.getByRole("button", { name: EX }).click();
}

const SESSION = { daysAgo: 2, items: [[EX, [[135, 10], [155, 8], [175, 8]]]] as [string, [number, number, "w"?][]][] };

async function expectSet(page: Page, n: number, weight: string, reps: string) {
  await expect(page.getByLabel(`Set ${n} weight`)).toHaveValue(weight);
  await expect(page.getByLabel(`Set ${n} reps`)).toHaveValue(reps);
}

test("template start pre-fills each set from the same-numbered previous set (matching PREV); set 4 carries set 3", async ({ page }) => {
  await seedHistory(page, [SESSION]);
  await seedTemplate(page, "Bench day", EX, 4);
  await page.reload();
  await page.getByRole("button", { name: /^Start Bench day/ }).click();
  await expect(page.getByLabel("Workout name")).toHaveValue("Bench day");

  await expectSet(page, 1, "135", "10");
  await expectSet(page, 2, "155", "8");
  await expectSet(page, 3, "175", "8");
  await expectSet(page, 4, "175", "8"); // beyond last session: carries the preceding set
  await expect(page.getByRole("button", { name: "Copy previous set" })).toHaveText(["135 x 10", "155 x 8", "175 x 8", "—"]);
});

test("ad-hoc add exercise + add set pre-fills per set; previous warm-ups don't shift working sets", async ({ page }) => {
  await seedHistory(page, [{ daysAgo: 2, items: [[EX, [[45, 12, "w"], [135, 10], [155, 8], [175, 8]]]] }]);
  await page.reload();
  await page.getByRole("button", { name: "Start workout" }).click();
  await addExercise(page);
  await expectSet(page, 1, "135", "10");
  await page.getByRole("button", { name: "Add set" }).click();
  await page.getByRole("button", { name: "Add set" }).click();
  await expectSet(page, 2, "155", "8");
  await expectSet(page, 3, "175", "8");
  await page.getByRole("button", { name: "Add set" }).click();
  await expectSet(page, 4, "175", "8");
  await expect(page.getByRole("button", { name: "Copy previous set" })).toHaveText(["135 x 10", "155 x 8", "175 x 8", "—"]);

  // Warm-up toggle only changes the type: set 1 keeps its values; PREV re-correlates as before.
  await page.getByRole("button", { name: "Set 1 warm-up" }).click();
  await expectSet(page, 1, "135", "10");
  await expect(page.getByRole("button", { name: "Copy previous set" }).first()).toHaveText("45 x 12");
});
