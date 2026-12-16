import { expect, test } from "@playwright/test";

test("form button: YouTube search by default, saved video + image once set", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Start workout" }).click();
  await page.getByRole("button", { name: "Add exercise" }).click();
  const dlg = page.getByRole("dialog", { name: "Add exercise" });
  const EX = "Barbell Curl";
  await dlg.getByLabel("Search exercises").fill(EX);
  await dlg.getByRole("button", { name: EX, exact: true }).click();

  const form = page.getByRole("link", { name: `Form help for ${EX}` });
  await expect(form).toHaveAttribute("href", /youtube\.com\/results\?search_query=Barbell%20Curl%20proper%20form/);
  await expect(form).toHaveAttribute("target", "_blank");

  await page.getByRole("link", { name: EX, exact: true }).click();
  await page.getByLabel("Video link").fill("javascript:alert(1)");
  await page.getByRole("button", { name: "Save form links" }).click();
  await expect(page.getByRole("alert").filter({ hasText: "http" })).toBeVisible();
  await page.getByLabel("Video link").fill("https://example.com/curl");
  await page.getByLabel("Image link (optional)").fill("https://example.com/curl.png");
  await page.getByRole("button", { name: "Save form links" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Saved." })).toBeVisible();

  await page.goBack();
  await expect(page.getByRole("link", { name: `Form help for ${EX}` }).first()).toHaveAttribute("href", "https://example.com/curl");
});
