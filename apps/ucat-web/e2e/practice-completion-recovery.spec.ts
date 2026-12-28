import { expect, test, type Page } from "@playwright/test";
import { signInSeededStudent } from "./helpers/auth";
import type { PracticeSelectionInput } from "../src/features/practice/model/types";
import { PRACTICE_SESSION_KEY } from "../src/features/practice/lib/session-storage";

const syncPath = "/api/ucat/exam-attempts/sync";
const preferencesPath = "/api/ucat/interface-preferences";

async function startPractice(page: Page, options: { lag?: boolean; atEnd?: boolean; timed?: boolean } = {}) {
  const sectionResponse = page.waitForResponse((response) =>
    new URL(response.url()).pathname === "/rest/v1/vstudent_ucat_sections");
  await signInSeededStudent(page, "/practice");
  const sections: { id: string; section_number: number }[] = await (await sectionResponse).json();
  const verbal = sections.find(({ section_number }) => section_number === 1);
  expect(verbal).toBeDefined();
  const current = await page.request.get("/api/ucat/exam-attempts/active");
  expect(current.ok()).toBe(true);
  const { active } = await current.json();
  if (active) {
    const discarded = await page.request.post("/api/ucat/exam-attempts/discard", {
      data: { kind: active.kind, attemptId: active.attemptId },
    });
    expect(discarded.ok()).toBe(true);
  }
  const prefs = await page.request.patch(preferencesPath, { data: { preferences: {
    examToolbarLayout: "compact_top", examToolbarVisible: true,
    lagModeEnabled: options.lag ?? false, nextQuestionPopupEnabled: false,
  } } });
  expect(prefs.ok()).toBe(true);
  const reviewTiming = options.atEnd ? "atEnd" : "afterEachStem";
  const filters: PracticeSelectionInput = {
    section: "verbal_reasoning", unansweredOnly: false, incorrectOnly: false,
    categoryIds: [], timeMode: options.timed ? "exam" : "off", timeSpeedMultiplier: 1,
    customTimeMinutes: null, questionCount: 1, timePerQuestionSeconds: options.timed ? 45 : null,
  };
  const session = await page.request.post("/api/ucat/practice-sessions", { data: {
    sectionKey: filters.section, ucatSectionId: verbal?.id,
    filtersSnapshot: { ...filters, reviewTiming }, unlimited: !options.timed,
  } });
  expect(session.ok()).toBe(true);
  const { id, stems } = await session.json();
  // Seed the same browser launch cache that the Practice wizard writes.
  await page.evaluate(({ key, value }) => sessionStorage.setItem(key, JSON.stringify(value)), {
    key: PRACTICE_SESSION_KEY,
    value: { mode: options.timed ? "set" : "unlimited", sessionId: id, stems, filters,
      timePerQuestionSeconds: filters.timePerQuestionSeconds, reviewTiming },
  });
  await page.goto("/exam");
  // The owned dev server mounts a developer-only drawer over the exam footer.
  await page.addStyleTag({ content: ".tsqd-parent-container { display: none !important; }" });
  await expect(page).toHaveURL(/\/exam$/);
  const answer = page.locator("[data-question-option-id]").first();
  await expect(answer).toBeVisible();
  const optionId = await answer.getAttribute("data-question-option-id");
  await answer.click();
  await expect.poll(async () => {
    const response = await page.request.get("/api/ucat/exam-attempts/active");
    return Object.values((await response.json()).active?.engineSnapshot?.selectedAnswers ?? {}).includes(optionId);
  }, { message: `Wait for the selected answer to sync through ${syncPath}` }).toBe(true);
  return { id: String(id), optionId, path: `/api/ucat/practice-sessions/${id}` };
}

function deferred() {
  let release!: () => void;
  const promise = new Promise<void>((resolve) => { release = resolve; });
  return { promise, release };
}

async function waitForResult(page: Page, session: Awaited<ReturnType<typeof startPractice>>) {
  await expect(page).toHaveURL(new RegExp(`/progress/practice-sessions/${session.id}$`));
  const result = await page.request.get(`/api/ucat/progress/practice-sessions/${session.id}`);
  expect(result.ok()).toBe(true);
  const { completedAt, questionAttempts } = await result.json();
  expect(completedAt).toBeTruthy();
  expect(questionAttempts).toEqual(expect.arrayContaining([
    expect.objectContaining({ selectedOptionId: session.optionId }),
  ]));
}

for (const shortcut of ["Y", "N"] as const) {
  test(`Lagged Finish owns completion when Alt+${shortcut} follows the click`, async ({ page }) => {
    const session = await startPractice(page, { lag: true });
    const intercepted = deferred();
    const respond = deferred();
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    let writes = 0;
    let allowRetry = false;
    let abandoned = false;
    await page.route(`**${session.path}`, async (route) => {
      if (route.request().method() !== "PATCH") return route.continue();
      const write = ++writes;
      if (allowRetry) return route.continue();
      intercepted.release();
      await respond.promise;
      if (abandoned) return route.abort();
      if (write !== 1 || shortcut === "Y") {
        return route.fulfill({ status: 500, json: { error: "synthetic pre-write failure" } });
      }
      const committed = await route.fetch();
      expect(committed.ok()).toBe(true);
      await route.fulfill({ status: 500, json: { error: "synthetic response loss" } });
    });

    try {
      await page.getByRole("button", { name: "Finish practice", exact: true }).click();
      const yes = page.getByRole("button", { name: "Yes", exact: true });
      await page.clock.install();
      await yes.evaluate((button, key) => {
        (button as HTMLButtonElement).click();
        button.dispatchEvent(new KeyboardEvent("keydown", {
          key: key.toLowerCase(), code: `Key${key}`, altKey: true, bubbles: true,
        }));
      }, shortcut);
      // Run beyond the maximum simulated lag while the PATCH is still pending.
      await page.clock.runFor(1_000);
      await intercepted.promise;
      expect(writes).toBe(1);
      await page.keyboard.press("Alt+n");
      await page.keyboard.press("b");
      await expect(page.getByRole("button", { name: "No", exact: true })).toBeDisabled({ timeout: 2_000 });
      await expect(page.locator(`[data-question-option-id="${session.optionId}"] input`)).toBeChecked();
      respond.release();
      if (shortcut === "Y") {
        const retry = page.getByRole("button", { name: "Retry", exact: true });
        await expect(retry).toBeEnabled();
        await page.clock.runFor(1_000);
        expect(writes).toBe(1);
        allowRetry = true;
        await retry.click();
        await page.clock.runFor(1_000);
      }
      await waitForResult(page, session);
      expect(writes).toBe(shortcut === "Y" ? 2 : 1);
      expect(errors).not.toContain("Failed to complete practice session");
    } finally {
      abandoned = true;
      respond.release();
    }
  });
}

for (const source of ["exhaustion", "timed", "quota"] as const) {
  test(`${source} completion shows recovery before reporting success`, async ({ page }) => {
    if (source !== "timed") {
      await page.route("**/api/ucat/practice-stems/next", async (route) => {
        if (!route.request().postDataJSON().excludeStemIds?.length) return route.continue();
        if (source === "quota") {
          await route.fulfill({ status: 403, json: { code: "QUOTA_EXCEEDED", area: "practice", used: 1, limit: 1, period: "weekly" } });
        } else {
          await route.fulfill({ status: 200, json: { stem: null } });
        }
      });
    }
    const session = await startPractice(page, { atEnd: source !== "quota", timed: source === "timed" });
    let writes = 0;
    await page.route(`**${session.path}`, async (route) => {
      if (route.request().method() !== "PATCH") return route.continue();
      writes += 1;
      if (writes === 1) return route.fulfill({ status: 500, json: { error: "synthetic pre-write failure" } });
      await route.continue();
    });
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));

    if (source === "timed") {
      await page.clock.install();
      await page.clock.fastForward(20 * 60_000);
      await page.getByRole("button", { name: "Review answers", exact: true }).click();
    } else if (source === "quota") {
      for (let index = 0; index < 8; index += 1) {
        const action = page.locator('[data-tour="question-engine-next"]');
        const submit = (await action.innerText()) === "Submit";
        await action.click();
        if (submit) break;
      }
      const confirm = page.getByRole("button", { name: "Yes", exact: true });
      await confirm.click();
      const finish = page.getByRole("button", { name: "Finish session", exact: true });
      const next = page.getByRole("button", { name: /^Next(?: question)?$/ });
      for (let index = 0; index < 8; index += 1) {
        await expect(finish.or(next).first()).toBeVisible();
        if (await finish.isVisible()) break;
        await next.click();
      }
      await finish.click();
    } else {
      const next = page.locator('[data-tour="question-engine-next"]');
      for (let index = 0; index < 8 && await next.isVisible(); index += 1) {
        await next.click();
      }
    }

    await expect(page.getByRole("alert").filter({ hasText: "Couldn't confirm practice completion." })).toBeVisible({ timeout: 4_000 });
    await expect(page.getByText("Practice complete.", { exact: true })).toHaveCount(0);
    expect(writes).toBe(1);
    const open = await page.request.get(session.path);
    expect((await open.json()).completedAt).toBeNull();
    await page.getByRole("button", { name: "Retry", exact: true }).click();
    await waitForResult(page, session);
    expect(writes).toBe(2);
    expect(errors).not.toContain("Failed to complete practice session");
  });
}
