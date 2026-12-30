import { expect, test, type Page } from "@playwright/test";
import { expectNoOverflowOrNaN, seedHistory } from "./helpers";

const BENCH = "Barbell Bench Press - Medium Grip";
const num = async (page: Page, testId: string) => Number((await page.getByTestId(testId).innerText()).replace(/[^\d.]/g, ""));

async function openProgress(page: Page) {
  await seedHistory(page);
  await page.goto("/progress");
  await expect(page.getByRole("radiogroup", { name: "Data window" }).first()).toBeVisible();
  await expect(page.getByTestId("muscle-heatmap")).toBeVisible();
}
const window = (page: Page) => page.getByTestId("progress-window");

for (const width of [360, 390]) {
  test(`Progress at ${width}px: Data Window drives every card, no overflow`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 });
    await openProgress(page);
    await expect(window(page).getByRole("radio", { name: "90D" })).toHaveAttribute("aria-checked", "true");
    for (const l of ["7D", "30D", "90D", "1Y", "All", "Custom"]) await expect(window(page).getByRole("radio", { name: l, exact: true })).toBeVisible();

    // every card is present
    for (const id of ["muscle-heatmap", "balance-card", "consistency-card", "bodyweight-card", "warmup-roi", "tonnage"]) await expect(page.getByTestId(id)).toBeVisible();
    await expectNoOverflowOrNaN(page);

    // Volume responds to the window: 7D < 30D <= 90D <= All(lifetime)
    await window(page).getByRole("radio", { name: "7D" }).click();
    const v7 = await num(page, "window-volume");
    await window(page).getByRole("radio", { name: "30D" }).click();
    const v30 = await num(page, "window-volume");
    await window(page).getByRole("radio", { name: "All" }).click();
    const vAll = await num(page, "window-volume");
    const life = await num(page, "lifetime-volume");
    expect(v7).toBeGreaterThan(0);
    expect(v30).toBeGreaterThan(v7);
    expect(vAll).toBe(life);
    expect(life).toBeGreaterThan(v30);
    await expect(page.getByTestId("progress-window-label")).toContainText("All time");
    await expectNoOverflowOrNaN(page);

    // training days in the consistency card follow the window too
    await window(page).getByRole("radio", { name: "7D" }).click();
    await expect(page.getByTestId("training-days")).toHaveText("2");
    await window(page).getByRole("radio", { name: "1Y" }).click();
    await expect(page.getByTestId("training-days")).toHaveText("6");

    // balance card has plain-English callouts
    await expect(page.getByTestId("balance-pushpull-callout")).toContainText(/Push|Pull|Balanced/);
    await expect(page.getByTestId("balance-upperlower-callout")).toContainText(/Upper|Lower|Balanced/);
    await expectNoOverflowOrNaN(page);
  });
}

test("Custom window: pickers, inverted dates are swapped, partial dates tolerated, empty windows are clean", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 800 });
  await openProgress(page);
  await window(page).getByRole("radio", { name: "Custom" }).click();
  const from = window(page).getByLabel("From");
  const to = window(page).getByLabel("To");
  await expect(from).toBeVisible();
  await expect(to).toBeVisible();
  const iso = (d: number) => new Date(Date.now() - d * 86_400_000 - new Date().getTimezoneOffset() * 60_000).toISOString().slice(0, 10);

  // inverted: start after end -> swapped, still shows the data in range
  await from.fill(iso(0));
  await to.fill(iso(10));
  await expect(page.getByTestId("progress-window-label")).toContainText("swapped");
  await expect(page.getByTestId("training-days")).toHaveText("3"); // days 1, 3, 8

  // only a start date
  await to.fill("");
  await from.fill(iso(5));
  await expect(page.getByTestId("training-days")).toHaveText("2");

  // a range with no workouts: friendly empty state, no NaN, no overflow
  await from.fill(iso(120));
  await to.fill(iso(100));
  await expect(page.getByTestId("window-empty")).toContainText("No finished workouts in this window");
  await expect(page.getByTestId("training-days")).toHaveText("0");
  await expect(page.getByTestId("muscle-detail")).toContainText("No working sets");
  await expectNoOverflowOrNaN(page);

  // survives a reload (shared, persisted window)
  await page.reload();
  await expect(window(page).getByRole("radio", { name: "Custom" })).toHaveAttribute("aria-checked", "true");
  await expect(window(page).getByLabel("From")).toHaveValue(iso(120));
});

test("Muscle heat map: tap a muscle for sets, volume, last trained and linked exercises", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 800 });
  await openProgress(page);
  await window(page).getByRole("radio", { name: "30D" }).click();
  await expect(page.getByTestId("muscle-detail")).toContainText("Tap any muscle");
  // legend
  for (const l of ["Untrained", "Under-trained", "Optimal", "High Volume"]) await expect(page.getByRole("list", { name: "Legend" })).toContainText(l);

  const tap = (id: string) => page.getByTestId(`muscle-${id}`).first().locator("path").first().click();
  const chest = page.getByTestId("muscle-chest").first();
  await expect(chest).toHaveAttribute("data-level", /under|optimal|high/);
  await tap("chest");
  const detail = page.getByTestId("muscle-detail");
  await expect(detail.getByRole("heading", { name: "Chest" })).toBeVisible();
  await expect(chest).toHaveAttribute("aria-pressed", "true");
  // 30D: workouts at 1d (3 working sets), 8d (3), 15d (1 working + 1 warm-up excluded) = 7 sets
  await expect(page.getByTestId("muscle-sets")).toHaveText("7");
  // volume = (185*5*3) + (185+190+190)*5 + 190*5 = 2775 + 2825 + 950 = 6550 lbs
  await expect(page.getByTestId("muscle-volume")).toHaveText("6,550");
  await expect(page.getByTestId("muscle-last")).toContainText("Last trained");

  // switching the window recalculates the open drill-down
  await window(page).getByRole("radio", { name: "7D" }).click();
  await expect(page.getByTestId("muscle-sets")).toHaveText("3");
  // an untrained muscle
  await page.getByTestId("chip-calves").click();
  await expect(detail).toContainText("Untrained");
  await expect(detail).toContainText("Not trained in this window");

  // pick via the back-view SVG region too, then jump to the exercise analytics from the list
  await tap("lats");
  await expect(detail.getByRole("heading", { name: "Upper Back / Lats" })).toBeVisible();
  await page.getByTestId("chip-chest").click();
  await detail.getByRole("button", { name: new RegExp(BENCH) }).click();
  const ana = page.getByTestId("exercise-analytics");
  await expect(ana).toBeVisible();
  await expect(ana.getByTestId("rep-range-curve")).toBeVisible();
  await expect(ana.getByTestId("overload-strip")).toBeVisible();
  await expect(page.locator("#progress-ex")).toHaveValue(/.+/);
  await expectNoOverflowOrNaN(page);
});

test("Exercise analytics: rep-range curve, overload badges, URL window, relative strength with bodyweight", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 800 });
  await openProgress(page);
  const value = await page.locator("#progress-ex option", { hasText: BENCH }).getAttribute("value");
  await page.locator("#progress-ex").selectOption(value!);
  const ana = page.getByTestId("exercise-analytics");
  await expect(ana).toBeVisible();

  // rep-range curve: 5-rep best of 190 lbs in 30D, 1-3 / 7-10 / 11+ empty
  await window(page).getByRole("radio", { name: "30D" }).click();
  await expect(ana.getByTestId("rep-bracket-4-6")).toContainText("190 lbs");
  await expect(ana.getByTestId("rep-bracket-1-3")).toContainText("—");
  await expect(ana.getByTestId("rep-bracket-4-6")).toContainText(/vs prior|no prior|prior/);

  // overload badges: 30D sessions are 15d (190), 8d (190 x5 vs 190 -> beat? 185,190,190), 1d (185s)
  const badges = ana.getByTestId("overload-badge");
  expect(await badges.count()).toBe(3);
  const verdicts = await badges.evaluateAll((els) => els.map((e) => e.getAttribute("data-verdict")));
  expect(verdicts).toEqual(["up", "same", "down"]); // 175 (40d, before window) -> 190 up -> 190 same -> 185 down
  await expect(ana.getByTestId("window-improvement")).toContainText("%");
  await expectNoOverflowOrNaN(page);

  // no bodyweight yet -> hint
  await expect(ana.getByTestId("relative-strength")).toContainText("Log your bodyweight");

  // Bodyweight logged TODAY must not be applied to older lifts (never use a future bodyweight)
  await page.getByLabel("Bodyweight (lbs)").fill("180");
  await page.getByRole("button", { name: "Log Bodyweight" }).click();
  await expect(page.getByTestId("bodyweight-entry")).toHaveCount(1);
  await expect(ana.getByTestId("relative-strength-value")).toHaveCount(0);
  await expect(ana.getByTestId("relative-strength")).toContainText("No bodyweight logged on or before");

  // Log an EARLIER dated bodyweight (20 days ago, before the best session): best 30D e1RM = 190x5 = 221.67 lbs / 180 lbs = 1.23
  const d = new Date();
  d.setDate(d.getDate() - 20);
  const ymd = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  await page.getByLabel("Bodyweight date").fill(ymd);
  await page.getByLabel("Bodyweight (lbs)").fill("180");
  await page.getByRole("button", { name: "Log Bodyweight" }).click();
  await expect(page.getByTestId("bodyweight-entry")).toHaveCount(2);
  await expect(ana.getByTestId("relative-strength-value")).toHaveText("1.23× BW");

  // the exercise page honours the window query from the Progress link
  const href = await page.getByRole("link", { name: /Open exercise details/ }).getAttribute("href");
  expect(href).toContain("w=30d");
  await page.goto(href!);
  await expect(page.getByTestId("exercise-window").getByRole("radio", { name: "30D" })).toHaveAttribute("aria-checked", "true");
  await expect(page.getByTestId("rep-bracket-4-6")).toContainText("190 lbs");
  await page.getByTestId("exercise-window").getByRole("radio", { name: "All" }).click();
  expect(await page.getByTestId("overload-badge").count()).toBeGreaterThan(3);
  // custom dates in the URL
  await page.goto(href!.replace(/w=30d/, "w=custom&from=2020-01-01&to=2020-02-01"));
  await expect(page.getByTestId("exercise-window").getByRole("radio", { name: "Custom" })).toHaveAttribute("aria-checked", "true");
  await expect(page.getByTestId("exercise-analytics")).toContainText("No sessions in this window");
  await expectNoOverflowOrNaN(page);
});

test("Bodyweight log: add, validate, edit, delete, persists, honours the unit setting", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 800 });
  await openProgress(page);
  const card = page.getByTestId("bodyweight-card");
  await expect(page.getByTestId("bodyweight-empty")).toContainText("No bodyweight logged yet");

  // invalid input
  await card.getByRole("button", { name: "Log Bodyweight" }).click();
  await expect(page.getByTestId("bodyweight-error")).toBeVisible();
  await card.getByLabel("Bodyweight (lbs)").fill("-4");
  await card.getByRole("button", { name: "Log Bodyweight" }).click();
  await expect(page.getByTestId("bodyweight-error")).toBeVisible();
  await expect(page.getByTestId("bodyweight-entry")).toHaveCount(0);

  await card.getByLabel("Bodyweight (lbs)").fill("182.4");
  await card.getByRole("button", { name: "Log Bodyweight" }).click();
  await expect(page.getByTestId("bodyweight-entry")).toHaveCount(1);
  await expect(page.getByTestId("bodyweight-summary")).toContainText("182.4 lbs");
  await expect(page.getByTestId("bodyweight-error")).toHaveCount(0);
  await expectNoOverflowOrNaN(page);

  // edit
  await card.getByRole("button", { name: /^Edit bodyweight/ }).click();
  await card.getByLabel("Edit bodyweight").fill("181");
  await card.getByRole("button", { name: "Save" }).click();
  await expect(page.getByTestId("bodyweight-entry")).toContainText("181 lbs");

  // persists across reload; switching the unit in Settings shows it in kg
  await page.reload();
  await expect(page.getByTestId("bodyweight-entry")).toContainText("181 lbs");
  await page.goto("/settings");
  await page.getByRole("radiogroup", { name: "Weight unit" }).getByRole("radio", { name: /kg/ }).click();
  await expect(page.getByRole("radiogroup", { name: "Weight unit" }).getByRole("radio", { name: /kg/ })).toHaveAttribute("aria-checked", "true");
  await page.goto("/progress");
  await expect(page.getByTestId("bodyweight-entry")).toContainText(/82\.1 kg/);
  await expect(card.getByLabel("Bodyweight (kg)")).toBeVisible();

  // delete
  await card.getByRole("button", { name: /^Delete bodyweight/ }).click();
  await expect(page.getByTestId("bodyweight-entry")).toHaveCount(0);
  await expect(page.getByTestId("bodyweight-empty")).toBeVisible();
});

test("Warm-up ROI: ranks exercises with 2+ sessions each way; building-data state otherwise", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 800 });
  await openProgress(page); // bench: 2 sessions with warm-ups (15d, 1d) and 2 without (40d, 8d) in 90D
  const rows = page.getByTestId("warmup-roi-row");
  await expect(rows).toHaveCount(1);
  await expect(rows.first()).toContainText(BENCH);
  await expect(rows.first()).toContainText("2 with · 2 without");
  await expect(rows.first()).toContainText(/Warm-ups help|No difference|Better without/);
  await expectNoOverflowOrNaN(page);
  // 7D: nothing comparable yet -> friendly state, no rows
  await window(page).getByRole("radio", { name: "7D" }).click();
  await expect(page.getByTestId("warmup-roi-empty")).toContainText("Still building data");
  await expect(rows).toHaveCount(0);
  await expectNoOverflowOrNaN(page);
});

test("Warm-up ROI building state: one session each way is not enough", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 800 });
  const ex = (daysAgo: number, warm: boolean) => ({ daysAgo, items: [[BENCH, warm ? [[95, 5, "w"], [200, 5]] : [[180, 5]]]] }) as never;
  await seedHistory(page, [ex(30, true), ex(10, false)]);
  await page.goto("/progress");
  await expect(page.getByTestId("warmup-roi-empty")).toContainText("Still building data");
  await expect(page.getByTestId("warmup-roi")).toContainText("1 with / 1 without");
  await expect(page.getByTestId("warmup-roi-row")).toHaveCount(0);
  await expectNoOverflowOrNaN(page);
});
