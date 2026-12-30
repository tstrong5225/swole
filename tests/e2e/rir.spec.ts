import { expect, test } from "@playwright/test";

test("RIR: Settings toggle, per-set checkbox + numeric input, saved to history", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Start workout" }).click();
  await page.getByRole("button", { name: "Add exercise" }).click();
  const dlg = page.getByRole("dialog", { name: "Add exercise" });
  const EX = "Barbell Curl";
  await dlg.getByLabel("Search exercises").fill(EX);
  await dlg.getByRole("button", { name: EX, exact: true }).click();

  // Off by default: no RIR UI at all (warm-up toggle is always available).
  await expect(page.getByLabel("Set 1 RIR", { exact: true })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Set 1 warm-up" })).toBeVisible();

  await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Settings" }).click();
  await page.getByRole("switch", { name: "Track RIR" }).click();
  await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Workout" }).click();

  await expect(page.getByLabel("Set 1 RIR value")).toHaveCount(0);
  await page.getByLabel("Set 1 weight").fill("60");
  await page.getByLabel("Set 1 reps").fill("10");
  await page.getByLabel("Set 1 RIR", { exact: true }).check();
  await page.getByLabel("Set 1 RIR value").fill("2.5");
  await page.getByLabel("Set 1 done").click();
  await expect(page.getByLabel("Set 1 done")).toBeChecked();
  await page.reload();
  await expect(page.getByLabel("Set 1 RIR", { exact: true })).toBeChecked();
  await expect(page.getByLabel("Set 1 RIR value")).toHaveValue("2.5");
  await page.getByRole("button", { name: "Finish", exact: true }).click();
  await page.getByRole("button", { name: "Finish & Save" }).click();
  await expect(page.getByRole("button", { name: "Start workout" })).toBeVisible();

  await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "History" }).click();
  await page.getByRole("main").getByRole("link", { name: /Workout/ }).first().click();
  await expect(page.getByText("RIR 2.5")).toBeVisible();
});
