import { expect, test } from "@playwright/test";

test("RIR: toggle per exercise, chips, saved to history", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Start workout" }).click();
  await page.getByRole("button", { name: "Add exercise" }).click();
  const dlg = page.getByRole("dialog", { name: "Add exercise" });
  const EX = "Barbell Curl";
  await dlg.getByLabel("Search exercises").fill(EX);
  await dlg.getByRole("button", { name: EX, exact: true }).click();

  await expect(page.getByRole("group", { name: "Set 1 RIR" })).toHaveCount(0);
  await page.getByRole("button", { name: `${EX} options` }).click();
  await page.getByRole("button", { name: /Track RIR: off/ }).click();
  await expect(page.getByRole("group", { name: "Set 1 RIR" })).toBeVisible();

  await page.getByLabel("Set 1 weight").fill("60");
  await page.getByLabel("Set 1 reps").fill("10");
  await page.getByRole("button", { name: "Set 1 RIR 2", exact: true }).click();
  await expect(page.getByRole("button", { name: "Set 1 RIR 2", exact: true })).toHaveAttribute("aria-pressed", "true");
  await page.getByLabel("Set 1 done").click();
  await expect(page.getByLabel("Set 1 done")).toBeChecked();
  await page.reload();
  await expect(page.getByRole("button", { name: "Set 1 RIR 2", exact: true })).toHaveAttribute("aria-pressed", "true");
  await page.getByRole("button", { name: "Finish", exact: true }).click();
  await page.getByRole("button", { name: "Finish & Save" }).click();
  await expect(page.getByRole("button", { name: "Start workout" })).toBeVisible();

  await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "History" }).click();
  await page.getByRole("main").getByRole("link", { name: /Workout/ }).first().click();
  await expect(page.getByText("RIR 2")).toBeVisible();
});
