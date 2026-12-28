import { expect, test } from "@playwright/test";

test.skip(process.env.SCREENSHOTS !== "1", "set SCREENSHOTS=1 to capture");
test.use({ viewport: { width: 412, height: 915 } });

const OUT = "/workspace/swole/screenshots";

test("capture screenshots", async ({ page }) => {
  await page.goto("/exercises");
  await expect(page.getByTestId("result-count")).toHaveText("876 exercises", { timeout: 30_000 });
  await page.screenshot({ path: `${OUT}/exercise-library.png` });

  await page.goto("/");
  await page.getByRole("button", { name: "Start workout" }).click();
  for (const name of ["Barbell Bench Press - Medium Grip"]) {
    await page.getByRole("button", { name: "Add exercise" }).click();
    const dlg = page.getByRole("dialog", { name: "Add exercise" });
    await dlg.getByLabel("Search exercises").fill(name);
    await dlg.getByRole("button", { name }).click();
  }
  await page.getByLabel("Set 1 weight").fill("135");
  await page.getByLabel("Set 1 reps").fill("8");
  await page.getByLabel("Set 1 done").click();
  await expect(page.getByLabel("Set 1 done")).toBeChecked();
  await expect(page.getByTestId("rest-timer")).toBeVisible();
  await page.getByRole("button", { name: "Add set" }).click();
  await page.screenshot({ path: `${OUT}/workout-rest-timer.png` });

  await page.getByRole("button", { name: "Finish", exact: true }).click();
  await page.getByRole("button", { name: "Finish & Save" }).click();
  await expect(page.getByRole("button", { name: "Start workout" })).toBeVisible();

  await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Exercises" }).click();
  await page.getByLabel("Search exercises").fill("Barbell Bench Press");
  await page.getByRole("link", { name: /^Barbell Bench Press - Medium/ }).first().click();
  await expect(page.getByTestId("history-session")).toHaveCount(1);
  await page.screenshot({ path: `${OUT}/exercise-history.png`, fullPage: true });

  await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "History" }).click();
  await expect(page.getByRole("link", { name: /Workout/ }).first()).toBeVisible();
  await page.screenshot({ path: `${OUT}/history-tab.png` });
});
