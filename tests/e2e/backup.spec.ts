import { expect, test, devices } from "@playwright/test";
import { readFileSync } from "node:fs";

const EX = "Backup Test Press";
const HEADER = "Date,Workout Name,Duration,Exercise Name,Set Order,Weight,Reps,Distance,Seconds,Notes,Workout Notes,RPE,RIR";

test("export JSON + CSV, restore into a clean profile", async ({ page, browser, baseURL }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(String(e)));

  // custom exercise
  await page.goto("/exercises/new");
  await page.getByLabel("Name", { exact: true }).fill(EX);
  await page.getByLabel("Equipment").selectOption({ label: "Barbell" });
  await page.getByRole("button", { name: "biceps", exact: false }).first().click();
  await page.getByRole("button", { name: "Save exercise" }).click();
  await expect(page.getByRole("heading", { name: EX })).toBeVisible();

  // log 135 x 8
  await page.goto("/");
  await page.getByRole("button", { name: "Start workout" }).click();
  await page.getByRole("button", { name: "Add exercise" }).click();
  const dlg = page.getByRole("dialog", { name: "Add exercise" });
  await dlg.getByLabel("Search exercises").fill(EX);
  await dlg.getByRole("button", { name: EX }).click();
  await page.getByLabel("Workout name").fill("Backup day");
  await page.getByLabel("Set 1 weight").fill("135");
  await page.getByLabel("Set 1 reps").fill("8");
  await page.getByLabel("Set 1 done").click();
  await expect(page.getByLabel("Set 1 done")).toBeChecked();
  await page.getByRole("button", { name: "Finish", exact: true }).click();
  await page.getByRole("button", { name: "Finish & Save" }).click();
  await expect(page.getByRole("button", { name: "Start workout" })).toBeVisible();
  await expect(page.getByTestId("backup-nudge")).toBeVisible();

  // exports
  await page.goto("/settings");
  await expect(page.getByTestId("last-backup")).toContainText("never");
  const [jsonDl] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("button", { name: "Export backup (JSON)" }).click(),
  ]);
  expect(jsonDl.suggestedFilename()).toMatch(/^swole-backup-\d{4}-\d{2}-\d{2}\.json$/);
  const jsonPath = test.info().outputPath("backup.json");
  await jsonDl.saveAs(jsonPath);
  await expect(page.getByTestId("last-backup")).not.toContainText("never");

  const [csvDl] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("button", { name: "Export workouts (CSV)" }).click(),
  ]);
  expect(csvDl.suggestedFilename()).toMatch(/^swole-workouts-\d{4}-\d{2}-\d{2}\.csv$/);
  const csv = readFileSync((await csvDl.path())!, "utf8");
  const lines = csv.trimEnd().split("\r\n");
  expect(lines[0]).toBe(HEADER);
  expect(lines).toHaveLength(2);
  expect(lines[1]).toMatch(new RegExp(`^\\d{4}-\\d{2}-\\d{2} \\d{2}:\\d{2}:\\d{2},Backup day,\\d+m,${EX},1,135,8,0,0,,,,$`));

  // nudge gone after backup
  await page.goto("/");
  await expect(page.getByRole("button", { name: "Start workout" })).toBeVisible();
  await expect(page.getByTestId("backup-nudge")).toHaveCount(0);

  // clean profile
  const ctx = await browser.newContext({ ...devices["Pixel 7"], baseURL });
  const p2 = await ctx.newPage();
  p2.on("pageerror", (e) => errors.push(String(e)));
  await p2.goto("/settings");
  await p2.getByLabel("Restore from backup").setInputFiles(jsonPath);
  const restore = p2.getByRole("dialog", { name: "Restore backup" });
  await expect(restore).toBeVisible();
  await expect(restore).toContainText("workout: 1");
  await expect(restore).toContainText("Warning: all current data");
  await expect(restore.getByRole("radio", { name: /Replace/ })).toHaveAttribute("aria-checked", "true");
  await restore.getByRole("button", { name: "Replace with backup" }).click();
  await expect(p2.getByRole("status").filter({ hasText: "Restored (replace)" })).toBeVisible();

  await p2.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "History" }).click();
  await p2.getByRole("link", { name: /Backup day/ }).click();
  await expect(p2.getByRole("heading", { name: "Backup day" })).toBeVisible();
  await expect(p2.getByText("135 x 8")).toBeVisible();

  await p2.goto("/exercises");
  await p2.getByLabel("Search exercises").fill(EX);
  await p2.getByRole("link", { name: new RegExp(EX) }).click();
  await expect(p2.getByRole("heading", { name: EX, level: 1 })).toBeVisible();
  await expect(p2.getByTestId("history-session")).toContainText("135 x 8");

  // library was re-seeded
  await p2.goto("/exercises");
  await expect(p2.getByTestId("result-count")).toHaveText("877 exercises", { timeout: 30_000 });
  await ctx.close();
  expect(errors).toEqual([]);
});
