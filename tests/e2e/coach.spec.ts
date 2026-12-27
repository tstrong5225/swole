import { expect, test, type Page } from "@playwright/test";

const ROUTINE = {
  name: "Comeback Full Body",
  notes: "Ease back in.",
  days: [
    {
      name: "Day A",
      exercises: [
        { name: "Barbell Squat", equipment: "Barbell", muscleGroup: "Quadriceps", sets: 3, reps: "8-10", targetRir: 3, supersetGroup: null, notes: "" },
        { name: "Pushups", equipment: "Body Only", muscleGroup: "Chest", sets: 3, reps: "10-12", targetRir: 2, supersetGroup: 1, notes: "" },
        { name: "Bent Over Barbell Row", equipment: "Barbell", muscleGroup: "Lats", sets: 3, reps: "8-10", targetRir: 2, supersetGroup: 1, notes: "" },
        { name: "Playwright Custom Hold", equipment: "Other", muscleGroup: "Core", sets: 2, reps: "30s", targetRir: null, supersetGroup: null, notes: "" },
      ],
    },
  ],
};
const REPLY = `Here's a gentle comeback plan.\n\n- **Start light**, 3 RIR\n\n\`\`\`swole-routine\n${JSON.stringify(ROUTINE)}\n\`\`\`\n\n<img src=x onerror="window.__xss=1"> Enjoy!`;

async function mockCoach(page: Page, reply = REPLY) {
  const calls: unknown[] = [];
  await page.route("**/api/coach", async (route) => {
    calls.push(route.request().postDataJSON());
    await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ reply, provider: "openai", model: "m" }) });
  });
  return calls;
}
async function openCoach(page: Page) {
  await page.goto("/coach");
  await expect(page.getByRole("heading", { name: "AI Coach" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Build my comeback routine for tomorrow" })).toBeEnabled();
}

test("Coach tab fits 5 tabs, chips visible, composer above the tab bar", async ({ page }) => {
  await openCoach(page);
  const nav = page.getByRole("navigation", { name: "Main" });
  const links = nav.getByRole("link");
  await expect(links).toHaveCount(5);
  const vw = page.viewportSize()!.width;
  for (const l of await links.all()) {
    const b = (await l.boundingBox())!;
    expect(b.x).toBeGreaterThanOrEqual(0);
    expect(b.x + b.width).toBeLessThanOrEqual(vw + 1);
  }
  for (const c of ["Build my comeback routine for tomorrow", "Analyze my recent training & PRs", "Spot plateaus & volume gaps", "Suggest weights & RIR for my next session"]) {
    await expect(page.getByRole("button", { name: c })).toBeVisible();
  }
  const box = (await page.getByLabel("Message the coach").boundingBox())!;
  const tab = (await nav.boundingBox())!;
  expect(box.y + box.height).toBeLessThanOrEqual(tab.y + 1);
  await expect(page.getByTestId("coach-data-badge")).toContainText("0 workouts · 0 exercises · 0 templates");
});

test("chip -> routine card -> save to templates -> shows in Templates -> start workout", async ({ page }) => {
  const calls = await mockCoach(page);
  await openCoach(page);
  await page.getByRole("button", { name: "Build my comeback routine for tomorrow" }).click();

  const card = page.getByTestId("routine-card");
  await expect(card).toBeVisible();
  await expect(card).toContainText("Comeback Full Body");
  await expect(card).toContainText("Barbell Squat");
  await expect(card).toContainText("3 × 8-10 · RIR 3");
  await expect(card).toContainText("Superset A");
  // assistant text rendered as text, HTML not injected
  await expect(page.getByText("Start light")).toBeVisible();
  await expect(page.locator("img[src='x']")).toHaveCount(0);
  expect(await page.evaluate(() => (window as unknown as { __xss?: number }).__xss)).toBeUndefined();

  const sent = calls[0] as { mode: string; messages: { role: string }[]; workoutContext: { counts: { workouts: number }; availableExercises: { names: string[] } } };
  expect(sent.mode).toBe("routine");
  expect(sent.messages.at(-1)?.role).toBe("user");
  expect(sent.workoutContext.counts.workouts).toBe(0);
  expect(sent.workoutContext.availableExercises.names.length).toBeGreaterThan(100);

  const save = card.getByRole("button", { name: "Save to Templates" });
  await save.dblclick(); // double tap must not duplicate
  await expect(card.getByText("Saved to Templates")).toBeVisible();
  await expect(card).toContainText("Playwright Custom Hold");

  const dump = await page.evaluate(
    () =>
      new Promise<{ routines: { name: string; sourceKey: string }[]; res: { targetReps: string; targetRir: number | null; supersetGroup: number | null }[]; custom: number }>((resolve, reject) => {
        const open = indexedDB.open("swole");
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
          const d = open.result;
          const tx = d.transaction(["routine", "routineExercise", "exercise"], "readonly");
          const all = (n: string) => new Promise<Record<string, unknown>[]>((r) => (tx.objectStore(n).getAll().onsuccess = function () { r(this.result as Record<string, unknown>[]); }));
          Promise.all([all("routine"), all("routineExercise"), all("exercise")]).then(([routine, re, ex]) => {
            d.close();
            resolve({
              routines: routine as never,
              res: re as never,
              custom: ex.filter((e) => e.name === "Playwright Custom Hold").length,
            });
          });
        };
      }),
  );
  expect(dump.routines).toHaveLength(1);
  expect(dump.res).toHaveLength(4);
  expect(dump.custom).toBe(1);
  expect(dump.res.find((r) => r.targetReps === "10-12")?.targetRir).toBe(2);
  expect(dump.res.filter((r) => r.supersetGroup !== null)).toHaveLength(2);

  // Persisted chat survives reload, and the card still shows as saved
  await page.reload();
  await expect(page.getByTestId("routine-card").getByText("Saved to Templates")).toBeVisible();

  // Templates list on the Workout home
  await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Workout" }).click();
  const tcard = page.getByTestId("template-card");
  await expect(tcard).toHaveCount(1);
  await expect(tcard).toContainText("Comeback Full Body");
  await tcard.getByRole("button", { name: /^Start Comeback Full Body/ }).click();

  await expect(page.getByLabel("Workout name")).toHaveValue("Comeback Full Body");
  await expect(page.getByRole("region", { name: "Barbell Squat" })).toContainText("Target: 3 × 8-10 · RIR 3");
  await expect(page.getByTestId("superset-header")).toHaveCount(1);
  await expect(page.getByLabel("Set 3 reps").first()).toBeVisible();
  await expect(page.getByRole("group", { name: "Set 1 RIR" }).first()).toBeVisible();
});

test("start from the routine card; an in-progress workout is not destroyed", async ({ page }) => {
  await mockCoach(page);
  await openCoach(page);
  await page.getByRole("button", { name: "Build my comeback routine for tomorrow" }).click();
  const card = page.getByTestId("routine-card");
  await card.getByRole("button", { name: "Save to Templates" }).click();
  await card.getByRole("button", { name: "Start workout from this template" }).click();
  await expect(page).toHaveURL(/\/$/);
  await expect(page.getByLabel("Workout name")).toHaveValue("Comeback Full Body");

  await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Coach" }).click();
  await page.getByRole("button", { name: "Start workout from this template" }).click();
  await expect(page.getByText(/already in progress/)).toBeVisible();
  await page.getByRole("link", { name: "Resume it" }).click();
  await expect(page.getByLabel("Workout name")).toHaveValue("Comeback Full Body");
});

test("malformed routine JSON keeps the text and skips the card", async ({ page }) => {
  await mockCoach(page, "Try this:\n```swole-routine\n{ nope,\n```\nGood luck.");
  await openCoach(page);
  await page.getByRole("button", { name: "Analyze my recent training & PRs" }).click();
  await expect(page.getByText("Try this:")).toBeVisible();
  await expect(page.getByText("Good luck.")).toBeVisible();
  await expect(page.getByText(/couldn.t be read/)).toBeVisible();
  await expect(page.getByTestId("routine-card")).toHaveCount(0);
});

test("503 not configured shows a friendly message", async ({ page }) => {
  await page.route("**/api/coach", (route) =>
    route.fulfill({ status: 503, contentType: "application/json", body: JSON.stringify({ error: "AI Coach API key is not configured yet", code: "not_configured" }) }),
  );
  await openCoach(page);
  await page.getByLabel("Message the coach").fill("hello coach");
  await page.getByRole("button", { name: "Send" }).click();
  const err = page.getByTestId("coach-error");
  await expect(err).toContainText("isn't set up yet");
  await expect(err).toHaveAttribute("data-kind", "not_configured");
  await expect(page.getByText("hello coach")).toBeVisible();
});

test("offline shows a clear message and retry works once back online", async ({ page, context }) => {
  await openCoach(page);
  await context.setOffline(true);
  await page.getByLabel("Message the coach").fill("are you there");
  await page.getByRole("button", { name: "Send" }).click();
  await expect(page.getByTestId("coach-error")).toContainText(/offline|reach/i);
  await context.setOffline(false);
  await mockCoach(page, "Back online!");
  await page.getByRole("button", { name: "Retry" }).click();
  await expect(page.getByText("Back online!")).toBeVisible();
  await expect(page.getByText("are you there")).toHaveCount(1);
});

test("New Chat starts a fresh thread and old chats are listed", async ({ page }) => {
  await mockCoach(page, "First answer");
  await openCoach(page);
  await page.getByLabel("Message the coach").fill("question one");
  await page.getByRole("button", { name: "Send" }).click();
  await expect(page.getByText("First answer")).toBeVisible();
  await page.getByRole("button", { name: "New Chat" }).click();
  await expect(page.getByText("First answer")).toHaveCount(0);
  await page.getByRole("button", { name: "Chats" }).click();
  await page.getByRole("list", { name: "Saved chats" }).getByRole("button", { name: /^question one/ }).click();
  await expect(page.getByText("First answer")).toBeVisible();
});
