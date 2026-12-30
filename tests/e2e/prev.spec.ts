import { expect, test, type Page } from "@playwright/test";

const EX = "Barbell Bench Press - Medium Grip";

async function log(page: Page, rows: [string, string][]) {
  for (const [i, [w, r]] of rows.entries()) {
    if (i > 0) await page.getByRole("button", { name: "Add set" }).click();
    await page.getByLabel(`Set ${i + 1} weight`).fill(w);
    await page.getByLabel(`Set ${i + 1} reps`).fill(r);
    await page.getByLabel(`Set ${i + 1} done`).click();
  }
}

test("PREV matches each set to the same-numbered set last time; warm-ups don't shift numbering", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Start workout" }).click();
  await page.getByRole("button", { name: "Add exercise" }).click();
  const dlg = page.getByRole("dialog", { name: "Add exercise" });
  await dlg.getByLabel("Search exercises").fill(EX);
  await dlg.getByRole("button", { name: EX, exact: true }).click();
  await log(page, [["135", "8"], ["145", "6"], ["155", "4"]]);
  await page.getByRole("button", { name: "Finish", exact: true }).click();
  await page.getByRole("button", { name: "Finish & Save" }).click();
  await expect(page.getByRole("button", { name: "Start workout" })).toBeVisible();

  await page.getByRole("button", { name: "Start workout" }).click();
  await page.getByRole("button", { name: "Add exercise" }).click();
  await dlg.getByLabel("Search exercises").fill(EX);
  await dlg.getByRole("button", { name: EX }).click();
  await expect(page.getByTestId("set-header")).toContainText("Prev");
  await page.getByRole("button", { name: "Add set" }).click();
  await page.getByRole("button", { name: "Add set" }).click();
  await page.getByRole("button", { name: "Add set" }).click();
  const prev = page.getByRole("button", { name: "Copy previous set" });
  await expect(prev).toHaveText(["135 x 8", "145 x 6", "155 x 4", "—"]);

  // Marking set 1 as warm-up must not shift the working sets: working #1 still shows 135 x 8.
  await page.getByRole("button", { name: "Set 1 warm-up" }).click();
  await expect(page.getByRole("button", { name: /^Set W type/ })).toHaveCount(1);
  await expect(prev).toHaveText(["—", "135 x 8", "145 x 6", "155 x 4"]);
});
