import { expect, test, type Page } from "@playwright/test";
import { enableRestTimer } from "./helpers";

async function addExercise(page: Page, name: string) {
  await page.getByRole("button", { name: "Add exercise" }).click();
  const dlg = page.getByRole("dialog", { name: "Add exercise" });
  await dlg.getByLabel("Search exercises").fill(name);
  await dlg.getByRole("button", { name, exact: true }).click();
  await expect(page.getByRole("heading", { name })).toBeVisible();
}

test("superset: group, round-robin focus, rest after round, ungroup", async ({ page }) => {
  await enableRestTimer(page);
  await page.goto("/");
  await page.getByRole("button", { name: "Start workout" }).click();
  const A = "Barbell Bench Press - Medium Grip";
  const B = "Barbell Curl";
  await addExercise(page, A);
  await addExercise(page, B);

  await page.getByRole("button", { name: "Superset..." }).click();
  await page.getByRole("checkbox", { name: `Select ${A}` }).click();
  await page.getByRole("checkbox", { name: `Select ${B}` }).click();
  await page.getByRole("button", { name: "Make superset" }).click();
  await expect(page.getByTestId("superset-label")).toHaveText(["A1", "A2"]);

  const a = page.getByRole("region", { name: A });
  const b = page.getByRole("region", { name: B });
  await b.getByRole("button", { name: "Add set" }).click();
  await a.getByLabel("Set 1 weight").fill("100");
  await a.getByLabel("Set 1 reps").fill("5");
  await b.getByLabel("Set 1 weight").fill("40");
  await b.getByLabel("Set 1 reps").fill("10");

  await a.getByLabel("Set 1 done").click();
  // Next set is highlighted and scrolled to, but no input takes focus (no soft keyboard).
  await expect(b.locator("[data-set-id][data-next=true]")).toHaveCount(1);
  await expect(page.locator("input:focus")).toHaveCount(0);
  await expect(page.getByTestId("rest-timer")).toBeHidden();
  await b.getByLabel("Set 1 done").click();
  await expect(page.getByTestId("rest-timer")).toBeVisible();

  await page.getByRole("button", { name: "Ungroup superset A" }).click();
  await expect(page.getByTestId("superset-label")).toHaveCount(0);
});
