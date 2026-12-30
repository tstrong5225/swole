import { expect, test, type Page } from "@playwright/test";
import { expectNoOverflowOrNaN, seedHistory } from "./helpers";

type CoachCtx = {
  dataWindow: { preset: string; label: string; startDate: string; endDate: string };
  counts: { workouts: number };
  recentWorkouts: unknown[];
  analytics: { window: { startDate: string } } & Record<string, unknown>;
};

async function mockCoach(page: Page) {
  const calls: { messages: { role: string; content: string }[]; workoutContext: CoachCtx; mode: string }[] = [];
  await page.route("**/api/coach", async (route) => {
    calls.push(route.request().postDataJSON());
    await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ reply: "Targets: **Bench 190 x 5**.", provider: "openai", model: "m" }) });
  });
  return calls;
}
const picker = (page: Page) => page.getByTestId("coach-window");

for (const width of [360, 390]) {
  test(`Coach at ${width}px: Data Window selector + 3 quick prompts, zero overflow`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 });
    await seedHistory(page);
    await page.goto("/coach");
    await expect(page.getByRole("heading", { name: "AI Coach" })).toBeVisible();
    await expect(picker(page)).toBeVisible();
    for (const l of ["7D", "30D", "90D", "1Y", "All", "Custom"]) await expect(picker(page).getByRole("radio", { name: l, exact: true })).toBeVisible();
    for (const c of ["Today's Targets", "Plateau & Deload Check", "Muscle Balance & Weak Points"]) await expect(page.getByRole("button", { name: c })).toBeVisible();
    await expect(page.getByRole("button", { name: "Today's Targets" })).toBeEnabled();
    await expectNoOverflowOrNaN(page);
    const box = (await picker(page).boundingBox())!;
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(width + 1);

    // the badge reports the in-window workout count and the date range
    const badge = page.getByTestId("coach-data-badge");
    await picker(page).getByRole("radio", { name: "7D" }).click();
    await expect(badge).toContainText("2 workouts");
    await picker(page).getByRole("radio", { name: "30D" }).click();
    await expect(badge).toContainText("4 workouts");
    await picker(page).getByRole("radio", { name: "All" }).click();
    await expect(badge).toContainText("6 workouts");
    await picker(page).getByRole("radio", { name: "Custom" }).click();
    await expect(picker(page).getByLabel("From")).toBeVisible();
    await expect(picker(page).getByLabel("To")).toBeVisible();
    await expectNoOverflowOrNaN(page);
  });
}

test("Coach sends only the selected window, labelled, with the new analytics, via one-tap prompts", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 800 });
  const calls = await mockCoach(page);
  await seedHistory(page);
  await page.goto("/coach");
  await expect(page.getByRole("button", { name: "Today's Targets" })).toBeEnabled();

  await picker(page).getByRole("radio", { name: "7D" }).click();
  await expect(page.getByTestId("coach-data-badge")).toContainText("2 workouts");
  await page.getByRole("button", { name: "Today's Targets" }).click();
  await expect(page.getByText("Bench 190 x 5")).toBeVisible();
  expect(calls).toHaveLength(1);
  expect(calls[0].mode).toBe("analysis");
  expect(calls[0].messages.at(-1)!.content).toContain("Today's Targets");
  const ctx = calls[0].workoutContext;
  expect(ctx.dataWindow.preset).toBe("7d");
  expect(ctx.dataWindow.label).toContain("Last 7 days");
  expect(ctx.counts.workouts).toBe(2);
  expect(ctx.recentWorkouts).toHaveLength(2);
  expect(ctx.analytics.window.startDate).toBe(ctx.dataWindow.startDate);
  for (const k of ["balance", "signals", "lastSessions", "repRangePrs", "relativeStrength", "warmupComparison"]) expect(ctx.analytics).toHaveProperty(k);
  expect(JSON.stringify(ctx).length).toBeLessThanOrEqual(60_000);

  // a wider window sends more workouts
  await picker(page).getByRole("radio", { name: "All" }).click();
  await expect(page.getByTestId("coach-data-badge")).toContainText("6 workouts");
  await page.getByRole("button", { name: "Plateau & Deload Check" }).click();
  await expect.poll(() => calls.length).toBe(2);
  expect(calls[1].workoutContext.dataWindow.preset).toBe("all");
  expect(calls[1].workoutContext.counts.workouts).toBe(6);
  expect(calls[1].messages.at(-1)!.content).toContain("deload");

  await page.getByRole("button", { name: "Muscle Balance & Weak Points" }).click();
  await expect.poll(() => calls.length).toBe(3);
  expect(calls[2].messages.at(-1)!.content).toContain("push vs pull");
  await expectNoOverflowOrNaN(page);
});

test("Coach custom window: inverted dates are swapped in the payload", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 800 });
  const calls = await mockCoach(page);
  await seedHistory(page);
  await page.goto("/coach");
  await expect(page.getByRole("button", { name: "Today's Targets" })).toBeEnabled();
  await picker(page).getByRole("radio", { name: "Custom" }).click();
  const iso = (d: number) => new Date(Date.now() - d * 86_400_000 - new Date().getTimezoneOffset() * 60_000).toISOString().slice(0, 10);
  await picker(page).getByLabel("From").fill(iso(0));
  await picker(page).getByLabel("To").fill(iso(10));
  await expect(page.getByTestId("coach-window-picker-label")).toContainText("swapped");
  await expect(page.getByTestId("coach-data-badge")).toContainText("3 workouts");
  await page.getByRole("button", { name: "Today's Targets" }).click();
  await expect.poll(() => calls.length).toBe(1);
  expect(calls[0].workoutContext.dataWindow.startDate).toBe(iso(10));
  expect(calls[0].workoutContext.dataWindow.endDate).toBe(iso(0));
  expect(calls[0].workoutContext.counts.workouts).toBe(3);
});
