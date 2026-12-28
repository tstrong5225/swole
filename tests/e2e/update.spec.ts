import { expect, test, type Page } from "@playwright/test";

const EX = "Barbell Bench Press - Medium Grip";

async function startWithExercise(page: Page) {
  await page.goto("/");
  await page.getByRole("button", { name: "Start workout" }).click();
  await page.getByRole("button", { name: "Add exercise" }).click();
  const dlg = page.getByRole("dialog", { name: "Add exercise" });
  await dlg.getByLabel("Search exercises").fill(EX);
  await dlg.getByRole("button", { name: EX }).click();
  await expect(page.getByRole("heading", { name: EX })).toBeVisible();
}

const nav = (page: Page, name: string) =>
  page.getByRole("navigation", { name: "Main" }).getByRole("link", { name }).click();

test("Finish asks for confirmation; Keep Training continues, Finish & Save saves", async ({ page }) => {
  await startWithExercise(page);
  await page.getByLabel("Set 1 weight").fill("100");
  await page.getByLabel("Set 1 reps").fill("5");
  await page.getByLabel("Set 1 done").click();
  await expect(page.getByLabel("Set 1 done")).toBeChecked();

  await page.getByRole("button", { name: "Finish", exact: true }).click();
  const dlg = page.getByRole("dialog", { name: "Finish Workout?" });
  await expect(dlg).toBeVisible();
  await expect(dlg).toContainText("1 set completed");
  await dlg.getByRole("button", { name: "Keep Training" }).click();
  await expect(dlg).toBeHidden();
  await expect(page.getByLabel("Workout name")).toBeVisible();
  await expect(page.getByRole("button", { name: "Start workout" })).toHaveCount(0);

  await page.getByRole("button", { name: "Finish", exact: true }).click();
  await page.getByRole("dialog", { name: "Finish Workout?" }).getByRole("button", { name: "Finish & Save" }).click();
  await expect(page.getByRole("button", { name: "Start workout" })).toBeVisible();
  await expect(page.getByText("Last workout")).toBeVisible();
});

test("Finish with no completed sets keeps the empty-workout dialog", async ({ page }) => {
  await startWithExercise(page);
  await page.getByRole("button", { name: "Finish", exact: true }).click();
  await expect(page.getByRole("dialog", { name: "No completed sets" })).toBeVisible();
  await expect(page.getByRole("dialog", { name: "Finish Workout?" })).toHaveCount(0);
});

test("set table headers line up with their columns; no duplicate unit; muted check", async ({ page }) => {
  await startWithExercise(page);
  const center = async (loc: ReturnType<Page["locator"]>) => {
    const b = (await loc.boundingBox())!;
    return { x: b.x + b.width / 2, left: b.x, right: b.x + b.width };
  };
  const header = page.getByTestId("set-header");
  const h = (t: string) => header.getByText(t, { exact: true });
  await expect(h("LBS")).toBeVisible();
  await expect(h("REPS")).toBeVisible();
  const pairs: [string, ReturnType<Page["locator"]>][] = [
    ["Set", page.getByRole("button", { name: /^Set 1 type/ })],
    ["Previous", page.getByRole("button", { name: "Copy previous set" })],
    ["LBS", page.getByLabel("Set 1 weight")],
    ["REPS", page.getByLabel("Set 1 reps")],
    ["✓", page.getByLabel("Set 1 done")],
  ];
  for (const [text, col] of pairs) {
    const hc = await center(text === "✓" ? header.getByText("✓") : h(text.toUpperCase() === "SET" ? "Set" : text === "Previous" ? "Previous" : text));
    const cc = await center(col);
    expect(Math.abs(hc.x - cc.x), text).toBeLessThanOrEqual(3);
    expect(hc.left).toBeGreaterThanOrEqual(cc.left - 1);
    expect(hc.right).toBeLessThanOrEqual(cc.right + 1);
  }
  // PREVIOUS is no longer over the weight input
  const prev = await center(h("Previous"));
  const weight = await center(page.getByLabel("Set 1 weight"));
  expect(Math.abs(prev.x - weight.x)).toBeGreaterThan(20);

  // no unit text/placeholder inside the weight input
  await expect(page.getByLabel("Set 1 weight")).not.toHaveAttribute("placeholder", /.+/);
  await expect(page.getByRole("listitem").filter({ has: page.getByLabel("Set 1 weight") })).not.toContainText(/lbs/i);

  // unchecked set shows a muted (not checked-looking) tick; checked state is the solid check
  const todo = page.getByTestId("check-todo");
  await expect(todo).toBeVisible();
  expect(Number(await todo.evaluate((e) => getComputedStyle(e).opacity))).toBeLessThan(0.5);
  await expect(page.getByLabel("Set 1 done")).not.toBeChecked();
  await page.getByLabel("Set 1 weight").fill("100");
  await page.getByLabel("Set 1 reps").fill("5");
  await page.getByLabel("Set 1 done").click();
  await expect(page.getByTestId("check-done")).toBeVisible();
});

test("long workout name never overlaps Finish", async ({ page }) => {
  await startWithExercise(page);
  await page.getByLabel("Workout name").fill("An extremely long workout name that will not fit on one line at all");
  await page.getByLabel("Workout notes").click(); // blur the title
  const input = (await page.getByLabel("Workout name").boundingBox())!;
  const finish = (await page.getByRole("button", { name: "Finish", exact: true }).boundingBox())!;
  expect(input.x + input.width).toBeLessThanOrEqual(finish.x);
  expect(await page.getByLabel("Workout name").evaluate((e) => getComputedStyle(e).textOverflow)).toBe("ellipsis");
});

test("empty home shows the routine card until a template exists", async ({ page }) => {
  await page.goto("/");
  const card = page.getByTestId("empty-routines");
  await expect(card).toBeVisible();
  await expect(card.getByRole("link", { name: /Build your first routine with AI Coach/ })).toHaveAttribute("href", "/coach");
  await expect(card.getByRole("link", { name: /Import Strong CSV/ })).toHaveAttribute("href", "/settings");
});

test("accent: Blue is selectable, applies, and persists across reload", async ({ page }) => {
  await page.goto("/settings");
  const blue = page.getByRole("radio", { name: "Blue" });
  await expect(page.getByRole("radio", { name: "Volt Lime" })).toHaveAttribute("aria-checked", "true");
  await blue.click();
  await expect(blue).toHaveAttribute("aria-checked", "true");
  const accent = () => page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue("--accent").trim().toLowerCase());
  expect(await accent()).toBe("#3b82f6");
  await page.reload();
  expect(await accent()).toBe("#3b82f6");
  await expect(page.getByRole("radio", { name: "Blue" })).toHaveAttribute("aria-checked", "true");
  await nav(page, "Workout");
  const start = page.getByRole("button", { name: "Start workout" });
  await expect(start).toBeVisible();
  expect(await start.evaluate((e) => getComputedStyle(e).backgroundColor)).toBe("rgb(59, 130, 246)");
  expect(await start.evaluate((e) => getComputedStyle(e).color)).toBe("rgb(255, 255, 255)");
});

test("accent labels are fully visible on a phone (no truncation)", async ({ page }) => {
  await page.goto("/settings");
  for (const label of ["Volt Lime", "Blue", "Crimson", "Purple", "Orange"]) {
    const el = page.getByRole("radio", { name: label }).locator("[data-accent-label]");
    await expect(el).toHaveText(label);
    const m = await el.evaluate((e) => {
      const r = e.getBoundingClientRect();
      const p = e.parentElement!.getBoundingClientRect();
      return { overflow: e.scrollWidth > e.clientWidth + 1, textOverflow: getComputedStyle(e).textOverflow, inside: r.left >= p.left - 0.5 && r.right <= p.right + 0.5 };
    });
    expect(m, label).toEqual({ overflow: false, textOverflow: "clip", inside: true });
  }
});

test("accent is applied before first paint (no lime flash on load)", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("swole-accent", "purple"));
  await page.goto("/settings", { waitUntil: "commit" });
  await page.waitForFunction(() => document.documentElement.getAttribute("data-accent") === "purple");
  await page.addInitScript(() => localStorage.setItem("swole-accent", "bogus"));
  await page.reload();
  await expect(page.locator("html")).toHaveAttribute("data-accent", "lime");
});

test("Strong CSV import shows a summary, history, and skips duplicates on re-import", async ({ page }) => {
  const csv = [
    "Date,Workout Name,Duration,Exercise Name,Set Order,Weight,Reps,Distance,Seconds,Notes,Workout Notes,RPE",
    "2024-03-01 18:30:00,Strong Push,1h 5m,Barbell Bench Press - Medium Grip,1,135,8,0,0,,,8",
    "2024-03-01 18:30:00,Strong Push,1h 5m,Barbell Bench Press - Medium Grip,2,135,7,0,0,,,9",
    "2024-03-01 18:30:00,Strong Push,1h 5m,Imported Cable Thing,1,40,12,0,0,,,",
    "2024-03-03 09:00:00,Strong Legs,45m,Barbell Squat,1,185,5,0,0,,,",
  ].join("\n");
  const file = { name: "strong.csv", mimeType: "text/csv", buffer: Buffer.from("﻿" + csv) };

  await page.goto("/settings");
  await page.getByTestId("strong-file").setInputFiles(file);
  await expect(page.getByRole("status").filter({ hasText: "Imported" })).toHaveText(
    "Imported 2 workouts (4 sets), skipped 0 duplicates, added 1 custom exercise",
  );
  await page.getByTestId("strong-file").setInputFiles(file);
  await expect(page.getByRole("status").filter({ hasText: "Imported" })).toHaveText(
    "Imported 0 workouts (0 sets), skipped 2 duplicates, added 0 custom exercises",
  );
  await page.getByTestId("strong-file").setInputFiles({ name: "bad.csv", mimeType: "text/csv", buffer: Buffer.from("hello,world\n1,2") });
  await expect(page.getByRole("alert").filter({ hasText: "Strong" })).toBeVisible();

  await nav(page, "History");
  await expect(page.getByRole("link", { name: /Strong Push/ })).toBeVisible();
  await expect(page.getByRole("link", { name: /Strong Legs/ })).toBeVisible();
  await page.getByRole("link", { name: /Strong Push/ }).click();
  await expect(page.getByText("135 x 8")).toBeVisible();
});
