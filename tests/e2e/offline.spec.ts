import { expect, test } from "@playwright/test";

const EX = "Barbell Bench Press - Medium Grip";

test("works offline after one online visit", async ({ page, context }) => {
  await page.goto("/");
  await expect
    .poll(
      () =>
        page.evaluate(async () => {
          const reg = await navigator.serviceWorker.ready;
          if (!reg.active) return 0;
          let n = 0;
          for (const k of await caches.keys()) n += (await (await caches.open(k)).keys()).length;
          return n;
        }),
      { timeout: 30_000 },
    )
    .toBeGreaterThan(10);
  // Make sure this page is controlled by the SW before going offline.
  await page.reload();
  await expect.poll(() => page.evaluate(() => !!navigator.serviceWorker.controller)).toBe(true);

  await page.goto("/exercises");
  await expect(page.getByLabel("Search exercises").first()).toBeVisible();
  await page.goto("/settings");
  await expect(page.getByTestId("offline-status")).toHaveText("Offline ready", { timeout: 15_000 });
  await page.goto("/");

  await context.setOffline(true);
  await page.reload();
  await expect(page.getByRole("button", { name: "Start workout" })).toBeVisible();

  await page.getByRole("button", { name: "Start workout" }).click();
  await page.getByRole("button", { name: "Add exercise" }).click();
  const dlg = page.getByRole("dialog", { name: "Add exercise" });
  await dlg.getByLabel("Search exercises").fill(EX);
  await dlg.getByRole("button", { name: EX }).click();
  await expect(page.getByRole("heading", { name: EX })).toBeVisible();
  await page.getByLabel("Set 1 weight").fill("135");
  await page.getByLabel("Set 1 reps").fill("8");
  await page.getByLabel("Set 1 done").click();
  await expect(page.getByLabel("Set 1 done")).toBeChecked();

  await page.reload();
  await expect(page.getByLabel("Set 1 weight")).toHaveValue("135");
  await expect(page.getByLabel("Set 1 reps")).toHaveValue("8");
  await expect(page.getByLabel("Workout name")).toBeVisible();

  await page.getByRole("link", { name: "Exercises" }).click();
  await expect(page).toHaveURL(/\/exercises$/);
  await expect(page.getByLabel("Search exercises").first()).toBeVisible();
  await page.reload();
  await expect(page.getByLabel("Search exercises").first()).toBeVisible();

  await page.goto("/history");
  await expect(page.getByRole("heading", { name: "History" })).toBeVisible();
  await page.goto("/about");
  await expect(page.getByRole("heading", { name: /about/i }).first()).toBeVisible();
  await page.goto("/exercise?id=nope");
  await expect(page.locator("main")).toBeVisible();

  await context.setOffline(false);
  await page.goto("/");
  await expect(page.getByLabel("Set 1 weight")).toHaveValue("135");
  await page.getByRole("link", { name: "History" }).click();
  await expect(page).toHaveURL(/\/history$/);
});
