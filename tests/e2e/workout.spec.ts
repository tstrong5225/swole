import { expect, test, type Page } from "@playwright/test";
import { enableRestTimer } from "./helpers";

const EX = "Barbell Bench Press - Medium Grip";

async function addExercise(page: Page, name = EX) {
  await page.getByRole("button", { name: "Add exercise" }).click();
  const dlg = page.getByRole("dialog", { name: "Add exercise" });
  await dlg.getByLabel("Search exercises").fill(name);
  await dlg.getByRole("button", { name }).click();
  await expect(page.getByRole("heading", { name })).toBeVisible();
}

test("log a workout, history, discard", async ({ page }) => {
  const errors: string[] = [];
  page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
  page.on("pageerror", (e) => errors.push(String(e)));

  await enableRestTimer(page);
  await page.goto("/");
  await page.getByRole("button", { name: "Start workout" }).click();
  await expect(page.getByLabel("Workout name")).toBeVisible();
  await addExercise(page);

  await page.getByLabel("Set 1 weight").fill("135");
  await page.getByLabel("Set 1 reps").fill("8");
  await page.getByLabel("Set 1 done").click();
  await expect(page.getByLabel("Set 1 done")).toBeChecked();
  await expect(page.getByTestId("rest-timer")).toBeVisible();

  await page.getByRole("button", { name: "Add set" }).click();
  await expect(page.getByLabel("Set 2 weight")).toHaveValue("135");
  await expect(page.getByLabel("Set 2 reps")).toHaveValue("8");
  await page.getByRole("button", { name: /^Set 2 type/ }).click();
  await page.getByRole("button", { name: /^Warm-up/ }).click();
  await expect(page.getByLabel("Set W weight")).toBeVisible();

  // Done is refused without reps
  await page.getByRole("button", { name: "Add set" }).click();
  await page.getByLabel("Set 2 reps").fill("");
  await page.getByLabel("Set 2 done").click();
  await expect(page.getByText(/Can.t complete yet/)).toContainText("reps");
  await page.getByRole("button", { name: "Remove set 2" }).click();

  await page.getByLabel("Workout name").fill("Push day");
  await page.getByLabel("Workout notes").fill("felt good");
  await page.getByLabel("Set 1 weight").click(); // blur -> flush
  await expect
    .poll(() =>
      page.evaluate(
        () =>
          new Promise<string>((resolve) => {
            const open = indexedDB.open("swole");
            open.onerror = () => resolve("");
            open.onsuccess = () => {
              const d = open.result;
              try {
                const r = d.transaction("workout", "readonly").objectStore("workout").getAll();
                r.onsuccess = () => {
                  d.close();
                  resolve(r.result.map((w: { name: string; notes: string }) => `${w.name}|${w.notes}`).join(","));
                };
                r.onerror = () => resolve("");
              } catch {
                d.close();
                resolve("");
              }
            };
          }),
      ),
    )
    .toContain("Push day|felt good");

  await page.reload();
  await expect(page.getByLabel("Workout name")).toHaveValue("Push day");
  await expect(page.getByLabel("Workout notes")).toHaveValue("felt good");
  await expect(page.getByLabel("Set 1 weight")).toHaveValue("135");
  await expect(page.getByLabel("Set 1 reps")).toHaveValue("8");
  await expect(page.getByLabel("Set 1 done")).toBeChecked();
  await expect(page.getByLabel("Set W weight")).toBeVisible();
  await expect(page.getByTestId("rest-timer")).toBeVisible();
  await expect(page.getByTestId("elapsed")).toBeVisible();

  // resume banner on other tabs
  await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Exercises" }).click();
  await expect(page.getByRole("link", { name: /Workout in progress/ })).toBeVisible();
  await page.getByRole("link", { name: /Workout in progress/ }).click();

  await page.getByRole("button", { name: "Skip" }).click();
  await expect(page.getByTestId("rest-timer")).toBeHidden();
  await page.getByRole("button", { name: "Finish", exact: true }).click();
  await page.getByRole("button", { name: "Finish & Save" }).click();
  await expect(page.getByRole("button", { name: "Start workout" })).toBeVisible();
  await expect(page.getByText("Last workout")).toBeVisible();

  // second workout: Previous
  await page.getByRole("button", { name: "Start workout" }).click();
  await addExercise(page);
  await expect(page.getByRole("button", { name: "Copy previous set" })).toHaveText("135 x 8");

  // exercise detail history
  await page.getByRole("link", { name: EX, exact: true }).click();
  await expect(page.getByRole("heading", { name: EX, level: 1 })).toBeVisible();
  const session = page.getByTestId("history-session");
  await expect(session).toHaveCount(1);
  await expect(session).toContainText("Push day");
  await expect(session).toContainText("135 x 8");
  await expect(session).toContainText("est. 1RM");
  const d = new Date();
  const iso = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  await page.getByLabel("Jump to date").fill(iso);
  await expect(session).toHaveAttribute("data-highlight", "true");

  // history tab
  await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "History" }).click();
  await page.getByRole("link", { name: /Push day/ }).click();
  await expect(page.getByRole("heading", { name: "Push day" })).toBeVisible();
  await expect(page.getByText("135 x 8")).toBeVisible();

  // discard flow on the active (second) workout
  await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Workout" }).click();
  await page.getByRole("button", { name: "Finish" }).click();
  await expect(page.getByRole("dialog", { name: "No completed sets" })).toBeVisible();
  await page.getByRole("button", { name: "Discard instead" }).click();
  await expect(page.getByRole("button", { name: "Start workout" })).toBeVisible();

  await page.getByRole("button", { name: "Start workout" }).click();
  await page.getByRole("button", { name: "Discard workout" }).click();
  await page.getByRole("button", { name: "Keep logging" }).click();
  await page.getByRole("button", { name: "Discard workout" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Discard", exact: true }).click();
  await expect(page.getByRole("button", { name: "Start workout" })).toBeVisible();

  // delete from history
  await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "History" }).click();
  await page.getByRole("link", { name: /Push day/ }).click();
  await page.getByRole("button", { name: "Delete workout" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Delete", exact: true }).click();
  await expect(page.getByText("No workouts yet")).toBeVisible();

  expect(errors).toEqual([]);
});

test("settings: rest timer and unit", async ({ page }) => {
  await enableRestTimer(page);
  await page.getByLabel("Custom rest (seconds)").fill("45");
  await page.getByRole("radio", { name: "kg" }).click();
  await expect(page.getByRole("radio", { name: "kg" })).toHaveAttribute("aria-checked", "true");
  await page.waitForTimeout(300);
  await page.reload();
  await expect(page.getByLabel("Custom rest (seconds)")).toHaveValue("45");
  await expect(page.getByRole("radio", { name: "kg" })).toHaveAttribute("aria-checked", "true");
});
