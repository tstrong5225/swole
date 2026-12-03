import { expect, test } from "@playwright/test";

test("seed, search, filter, custom exercise persists", async ({ page }) => {
  await page.goto("/exercises");
  const count = page.getByTestId("result-count");
  await expect(count).toHaveText("876 exercises", { timeout: 30_000 });

  await page.getByLabel("Search exercises").fill("bench press");
  await expect(count).not.toHaveText("876 exercises");
  const filtered = Number((await count.innerText()).split(" ")[0]);
  expect(filtered).toBeGreaterThan(5);
  expect(filtered).toBeLessThan(100);
  await expect(page.getByRole("link", { name: /Barbell Bench Press/ }).first()).toBeVisible();

  await page.getByLabel("Search exercises").fill("");
  await page.getByLabel("Equipment").selectOption({ label: "Barbell" });
  await expect(count).toHaveText("170 exercises");

  // Add custom exercise
  await page.getByRole("link", { name: "+ New" }).click();
  await page.getByRole("button", { name: "Save exercise" }).click();
  await expect(page.getByText("Name is required.")).toBeVisible();
  await expect(page.getByText("Pick at least one primary muscle.")).toBeVisible();
  await page.getByLabel("Name", { exact: true }).fill("Swole Test Curl");
  await page.getByLabel("Equipment").selectOption({ label: "＋ Add new equipment" });
  await page.getByLabel("New equipment name").fill("Swole Bar");
  await page.getByRole("button", { name: "Add", exact: true }).click();
  await page.getByRole("button", { name: "biceps", exact: false }).first().click();
  await page.getByRole("button", { name: "Save exercise" }).click();
  await expect(page.getByRole("heading", { name: "Swole Test Curl" })).toBeVisible();
  await expect(page.getByText("Swole Bar")).toBeVisible();
  await expect(page.getByText("No history yet")).toBeVisible();

  // Duplicate name rejected (case-insensitive)
  await page.goto("/exercises/new");
  await page.getByLabel("Name", { exact: true }).fill("swole test curl");
  await page.getByRole("button", { name: "Save exercise" }).click();
  await expect(page.getByText("An exercise with this name already exists.")).toBeVisible();

  await page.goto("/exercises");
  await page.getByLabel("Search exercises").fill("swole test");
  await expect(count).toHaveText("1 exercise");
  await expect(page.getByRole("link", { name: /Swole Test Curl/ })).toBeVisible();

  await page.reload();
  await page.getByLabel("Search exercises").fill("swole test");
  await expect(count).toHaveText("1 exercise");
  await expect(page.getByTestId("result-count")).toBeVisible();
});

test("about page credits free-exercise-db", async ({ page }) => {
  await page.goto("/settings");
  await page.getByRole("link", { name: /About/ }).click();
  await expect(page.getByRole("link", { name: "free-exercise-db" })).toHaveAttribute(
    "href",
    "https://github.com/yuhonas/free-exercise-db",
  );
});
