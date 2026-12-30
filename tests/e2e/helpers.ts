import { expect, type Page } from "@playwright/test";

/** Rest timers are off by default; turn them on (and optionally set seconds) through Settings. */
export async function enableRestTimer(page: Page, seconds?: number) {
  await page.goto("/settings");
  const sw = page.getByRole("switch", { name: "Rest timers" });
  if ((await sw.getAttribute("aria-checked")) !== "true") await sw.click();
  await expect(sw).toHaveAttribute("aria-checked", "true");
  if (seconds !== undefined) await page.getByLabel("Custom rest (seconds)").fill(String(seconds));
}
