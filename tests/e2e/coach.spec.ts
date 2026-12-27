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
  // Timed hold: created as a duration exercise, so the logger has a seconds field prefilled with 30
  // and NO reps field (a "30s" target must never turn into 30 reps).
  const hold = page.getByRole("region", { name: "Playwright Custom Hold" });
  await expect(hold.getByLabel("Set 1 seconds")).toHaveValue("30");
  await expect(hold.getByLabel("Set 2 seconds")).toHaveValue("30");
  await expect(hold.getByLabel("Set 1 reps")).toHaveCount(0);
  // Rep-based squat got reps (8) from "8-10", not seconds.
  const squat = page.getByRole("region", { name: "Barbell Squat" });
  await expect(squat.getByLabel("Set 1 reps")).toHaveValue("8");
  await expect(squat.getByLabel("Set 1 seconds")).toHaveCount(0);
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

const LONG_REPLY = Array.from({ length: 40 }, (_, i) => `Paragraph ${i + 1}: keep your elbows tucked and brace before every rep.`).join("\n\n") + "\n\nFINAL-LINE-MARKER";

async function expectLastReplyVisible(page: Page) {
  const last = page.getByText("FINAL-LINE-MARKER");
  await expect(last).toBeVisible();
  const lb = (await last.boundingBox())!;
  const cb = (await page.getByLabel("Message the coach").locator("xpath=ancestor::form").boundingBox())!;
  expect(lb.y + lb.height).toBeLessThanOrEqual(cb.y + 1); // not hidden behind the composer
  const topEl = await page.evaluate(([x, y]) => document.elementFromPoint(x, y)?.textContent ?? "", [lb.x + 10, lb.y + lb.height / 2] as const);
  expect(topEl).toContain("FINAL-LINE-MARKER"); // hit test: the text itself is the topmost element
}

test("a long reply ends above the composer (with and without a running rest timer)", async ({ page }) => {
  await mockCoach(page, LONG_REPLY);
  await openCoach(page);
  await page.getByLabel("Message the coach").fill("tips?");
  await page.getByRole("button", { name: "Send" }).click();
  await expectLastReplyVisible(page);

  // Start a rest timer (persisted in the meta table) and reload.
  await page.evaluate(
    () =>
      new Promise<void>((resolve, reject) => {
        const open = indexedDB.open("swole");
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
          const d = open.result;
          const tx = d.transaction("meta", "readwrite");
          tx.objectStore("meta").put({ key: "restTimerEndsAt", value: Date.now() + 10 * 60_000 });
          tx.oncomplete = () => {
            d.close();
            resolve();
          };
          tx.onerror = () => reject(tx.error);
        };
      }),
  );
  await page.reload();
  const timer = page.getByTestId("rest-timer");
  await expect(timer).toBeVisible();
  const form = page.getByLabel("Message the coach").locator("xpath=ancestor::form");
  const tb = (await timer.boundingBox())!;
  const fb = (await form.boundingBox())!;
  const nav = (await page.getByRole("navigation", { name: "Main" }).boundingBox())!;
  expect(fb.y + fb.height).toBeLessThanOrEqual(tb.y + 1); // composer sits ABOVE the timer
  expect(tb.y + tb.height).toBeLessThanOrEqual(nav.y + 1); // timer sits above the tab bar
  // Timer controls are hit-testable (not covered by the composer).
  const skip = (await timer.getByRole("button", { name: "Skip" }).boundingBox())!;
  const hit = await page.evaluate(([x, y]) => document.elementFromPoint(x, y)?.closest("[data-testid=rest-timer]") !== null, [skip.x + skip.width / 2, skip.y + skip.height / 2] as const);
  expect(hit).toBe(true);
  await page.getByText("FINAL-LINE-MARKER").scrollIntoViewIfNeeded();
  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
  await expectLastReplyVisible(page);
  const lb = (await page.getByText("FINAL-LINE-MARKER").boundingBox())!;
  expect(lb.y + lb.height).toBeLessThanOrEqual(tb.y + 1); // and above the timer too
});

test("with the on-screen keyboard open, the last line stays above the composer without manual scrolling (finding D)", async ({ page }) => {
  await mockCoach(page, LONG_REPLY);
  await openCoach(page);
  await page.getByLabel("Message the coach").fill("tips?");
  await page.getByRole("button", { name: "Send" }).click();
  await expectLastReplyVisible(page);
  const setKb = (px: number) =>
    page.evaluate((kb) => {
      const vv = window.visualViewport!;
      Object.defineProperty(vv, "height", { configurable: true, get: () => window.innerHeight - kb });
      vv.dispatchEvent(new Event("resize"));
    }, px);
  const form = page.getByLabel("Message the coach").locator("xpath=ancestor::form");
  const last = page.getByText("FINAL-LINE-MARKER");
  const inner = await page.evaluate(() => window.innerHeight);

  await setKb(310);
  await expect.poll(async () => Math.round((await form.boundingBox())!.y + (await form.boundingBox())!.height)).toBe(inner - 310);
  await expect.poll(async () => {
    const lb = (await last.boundingBox())!;
    const fb = (await form.boundingBox())!;
    return lb.y + lb.height <= fb.y + 1 && lb.y >= 0;
  }).toBe(true);

  await setKb(0); // keyboard closes: back above the tab bar, still not hidden
  const nav = (await page.getByRole("navigation", { name: "Main" }).boundingBox())!;
  await expect.poll(async () => {
    const fb = (await form.boundingBox())!;
    const lb = (await last.boundingBox())!;
    return fb.y + fb.height <= nav.y + 1 && lb.y + lb.height <= fb.y + 1;
  }).toBe(true);
});

test("late reply for a deleted chat does not recreate it", async ({ page }) => {
  let release: () => void = () => {};
  const gate = new Promise<void>((r) => (release = r));
  await page.route("**/api/coach", async (route) => {
    await gate;
    await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ reply: "LATE-REPLY", provider: "openai", model: "m" }) });
  });
  await openCoach(page);
  // Create a second, unrelated chat first so the page has something else to show.
  await page.getByLabel("Message the coach").fill("doomed question");
  await page.getByRole("button", { name: "Send" }).click();
  await expect(page.getByText("doomed question")).toBeVisible();
  // Delete it from the chat list while the reply is pending (delete is disabled while pending in this tab,
  // so do it directly in IndexedDB like a second tab would).
  await page.evaluate(
    () =>
      new Promise<void>((resolve, reject) => {
        const open = indexedDB.open("swole");
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
          const d = open.result;
          const tx = d.transaction(["coachThread", "coachMessage"], "readwrite");
          for (const name of ["coachThread", "coachMessage"]) {
            const st = tx.objectStore(name);
            st.getAll().onsuccess = function () {
              for (const row of this.result as { deletedAt: number | null }[]) st.put({ ...row, deletedAt: Date.now() });
            };
          }
          tx.oncomplete = () => {
            d.close();
            resolve();
          };
          tx.onerror = () => reject(tx.error);
        };
      }),
  );
  release();
  await expect(page.getByText("Coach is thinking…")).toHaveCount(0);
  await page.reload();
  await expect(page.getByText("LATE-REPLY")).toHaveCount(0);
  await page.getByRole("button", { name: "Chats" }).click();
  await expect(page.getByText("No saved chats yet.")).toBeVisible();
});

test("passcode required: Coach asks once, stores it locally, and retries", async ({ page }) => {
  const seen: (string | undefined)[] = [];
  await page.route("**/api/coach", async (route) => {
    const pc = route.request().headers()["x-swole-passcode"];
    seen.push(pc);
    if (pc !== "sesame") {
      await route.fulfill({ status: 401, contentType: "application/json", body: JSON.stringify({ error: "This AI Coach needs a passcode.", code: "passcode_required" }) });
    } else {
      await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ reply: "Welcome in.", provider: "openai", model: "m" }) });
    }
  });
  await openCoach(page);
  await page.getByLabel("Message the coach").fill("hi");
  await page.getByRole("button", { name: "Send" }).click();
  await expect(page.getByTestId("coach-error")).toHaveAttribute("data-kind", "passcode");
  await page.getByLabel("Coach passcode").fill("sesame");
  await page.getByRole("button", { name: "Unlock" }).click();
  await expect(page.getByText("Welcome in.")).toBeVisible();
  expect(await page.evaluate(() => localStorage.getItem("swole.coachPasscode"))).toBe("sesame");
  // Second message sends the header straight away.
  await page.getByLabel("Message the coach").fill("again");
  await page.getByRole("button", { name: "Send" }).click();
  await expect(page.getByText("Welcome in.")).toHaveCount(2);
  expect(seen.at(-1)).toBe("sesame");
});

test("429 from the server shows its message", async ({ page }) => {
  await page.route("**/api/coach", (route) =>
    route.fulfill({ status: 429, contentType: "application/json", body: JSON.stringify({ error: "Too many Coach requests from this device. Please wait a while and try again.", code: "rate_limited" }) }),
  );
  await openCoach(page);
  await page.getByLabel("Message the coach").fill("hi");
  await page.getByRole("button", { name: "Send" }).click();
  await expect(page.getByTestId("coach-error")).toContainText("Too many Coach requests");
  await expect(page.getByTestId("coach-error")).toHaveAttribute("data-kind", "rate_limited");
});
