import { expect, test, type Page } from "@playwright/test";

async function start(page: Page) {
  await page.addInitScript(() => {
    (window as unknown as { __v: unknown[] }).__v = [];
    navigator.vibrate = ((p: unknown) => {
      (window as unknown as { __v: unknown[] }).__v.push(p);
      return true;
    }) as typeof navigator.vibrate;
  });
  await page.goto("/");
  await page.getByRole("button", { name: "Start workout" }).click();
  await page.getByRole("button", { name: "Add exercise" }).click();
  const dlg = page.getByRole("dialog", { name: "Add exercise" });
  await dlg.getByLabel("Search exercises").fill("Barbell Curl");
  await dlg.getByRole("button", { name: "Barbell Curl", exact: true }).click();
  await page.getByLabel("Set 1 weight").fill("50");
  await page.getByLabel("Set 1 reps").fill("8");
}

test("completing a set: green row, check, haptic, exercise-done cue", async ({ page }) => {
  await start(page);
  const row = page.getByTestId("set-row").first();
  await expect(row).toHaveAttribute("data-done", "false");
  await page.getByLabel("Set 1 done").click();
  await expect(row).toHaveAttribute("data-done", "true");
  await expect(row.locator("svg path.check-path")).toBeVisible();
  const bg = await row.evaluate((e) => getComputedStyle(e).backgroundColor);
  await expect.poll(async () => row.evaluate((e) => getComputedStyle(e).backgroundColor)).toMatch(/rgba\(34, 197, 94/);
  void bg;
  // only set -> whole exercise done: stronger haptic pattern + done badge + pulse
  const v = await page.evaluate(() => (window as unknown as { __v: unknown[] }).__v);
  expect(v).toContainEqual([20, 50, 40]);
  await expect(page.getByTestId("exercise-done")).toBeVisible();
  await expect(page.getByTestId("exercise-complete-pulse")).toBeAttached();

  // undo clears the highlight
  await page.getByLabel("Set 1 done").click();
  await expect(row).toHaveAttribute("data-done", "false");
  await expect(page.getByTestId("exercise-done")).toHaveCount(0);

  // a non-final set gets the short buzz
  await page.getByRole("button", { name: "Add set" }).click();
  await page.getByLabel("Set 1 done").click();
  await expect(page.getByLabel("Set 1 done")).toBeChecked();
  expect(await page.evaluate(() => (window as unknown as { __v: unknown[] }).__v)).toContain(15);
});

test("reduced motion: no animations, state still shown", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await start(page);
  await page.getByLabel("Set 1 done").click();
  const path = page.getByTestId("set-row").first().locator("svg path.check-path");
  await expect(path).toBeVisible();
  expect(await path.evaluate((e) => getComputedStyle(e).animationName)).toBe("none");
  await expect(page.getByTestId("set-row").first()).toHaveAttribute("data-done", "true");
});
