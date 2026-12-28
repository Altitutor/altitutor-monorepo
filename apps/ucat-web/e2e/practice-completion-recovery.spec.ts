import { expect, test, type APIResponse, type Page, type Request } from "@playwright/test";
import { signInSeededStudent } from "./helpers/auth";
import type { PracticeSelectionInput } from "../src/features/practice/model/types";
import { practiceCompletionKey, PRACTICE_SESSION_KEY } from "../src/features/practice/lib/session-storage";

const syncPath = "/api/ucat/exam-attempts/sync";
const preferencesPath = "/api/ucat/interface-preferences";
// Practice completions write lasting evidence. Keep it out of the Study Plan learner's history.
const practiceStudentEmail = "edward.lee@student.test";

async function startPractice(page: Page, options: { lag?: boolean; atEnd?: boolean; timed?: boolean; fixed?: boolean } = {}) {
  const sectionResponse = page.waitForResponse((response) =>
    new URL(response.url()).pathname === "/rest/v1/vstudent_ucat_sections");
  const prefsRequest = page.waitForRequest((request) =>
    request.method() === "GET" && new URL(request.url()).pathname === preferencesPath);
  await signInSeededStudent(page, "/practice", practiceStudentEmail);
  const actor = (await prefsRequest).headers()["x-ucat-preferences-account"];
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
  const prefs = await page.request.patch(preferencesPath, { headers: actor
    ? { "x-ucat-preferences-account": actor } : undefined, data: { preferences: {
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
    filtersSnapshot: { ...filters, reviewTiming }, unlimited: !options.timed && !options.fixed,
  } });
  expect(session.ok()).toBe(true);
  const { id, stems } = await session.json();
  // Seed the same browser launch cache that the Practice wizard writes.
  await page.evaluate(({ key, value }) => sessionStorage.setItem(key, JSON.stringify(value)), {
    key: PRACTICE_SESSION_KEY,
    value: { mode: options.timed || options.fixed ? "set" : "unlimited", sessionId: id, stems, filters,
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
  // The first navigation can include a cold Next.js compile of the Progress route.
  await expect(page).toHaveURL(new RegExp(`/progress/practice-sessions/${session.id}$`), { timeout: 15_000 });
  const result = await page.request.get(`/api/ucat/progress/practice-sessions/${session.id}`);
  expect(result.ok()).toBe(true);
  const { completedAt, questionAttempts } = await result.json();
  expect(completedAt).toBeTruthy();
  expect(questionAttempts).toEqual(expect.arrayContaining([
    expect.objectContaining({ selectedOptionId: session.optionId }),
  ]));
}


const activeAttemptPath = "/api/ucat/exam-attempts/active";

async function expectNoStalePracticeActions(page: Page) {
  await expect(page.getByRole("link", { name: "Resume", exact: true })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Discard attempt", exact: true })).toHaveCount(0);
}

async function launchAnotherPractice(page: Page) {
  await expect(page.getByRole("heading", { name: "Verbal Reasoning", exact: true }).first()).toBeVisible();
  await expectNoStalePracticeActions(page);
  await page.getByRole("link", { name: "Practice questions", exact: true }).first().click();
  await expect(page).toHaveURL(/\/practice$/);
  await configurePracticeLaunch(page);
  await expect(page).toHaveURL(/\/exam$/);
  await expect(page.locator("[data-question-option-id]").first()).toBeVisible();
}

async function configurePracticeLaunch(page: Page) {
  const next = page.getByRole("button", { name: "Next", exact: true });
  await page.getByRole("button", { name: "Verbal Reasoning", exact: true }).click();
  await next.click();
  await page.getByRole("button", { name: /^Untimed/ }).click();
  await next.click();
  await page.getByRole("button", { name: /^Unlimited/ }).click();
  await next.click();
  await page.getByRole("button", { name: /^Review after each stem/ }).click();
  await next.click();
  await page.getByRole("button", { name: "Start practice" }).click();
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
    const respond = deferred();
    await page.route(`**${session.path}`, async (route) => {
      if (route.request().method() !== "PATCH") return route.continue();
      writes += 1;
      if (writes === 1) {
        await respond.promise;
        return route.fulfill({ status: 500, json: { error: "synthetic pre-write failure" } });
      }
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

    try {
      // Finish waits for queued answers and timing data before sending its PATCH.
      await expect.poll(() => writes, { timeout: 10_000 }).toBe(1);
      if (source === "exhaustion") {
        const prematureTitle = page.getByText(/ – Complete$/);
        await expect(page.getByRole("status").filter({ hasText: "Finishing practice..." })).toBeVisible();
        await expect(prematureTitle).toHaveCount(0, { timeout: 2_000 });
        await expect(page.getByText("Practice complete.", { exact: true })).toHaveCount(0);
      }
    } finally {
      respond.release();
    }
    await expect(page.getByRole("alert").filter({ hasText: "Couldn't confirm practice completion." })).toBeVisible({ timeout: 4_000 });
    await expect(page.getByText("Practice complete.", { exact: true })).toHaveCount(0);
    await expect(page.getByText(/ – Complete$/)).toHaveCount(0);
    expect(writes).toBe(1);
    const open = await page.request.get(session.path);
    expect((await open.json()).completedAt).toBeNull();
    await page.getByRole("button", { name: "Retry", exact: true }).click();
    await waitForResult(page, session);
    expect(writes).toBe(2);
    expect(errors).not.toContain("Failed to complete practice session");
  });
}

async function finishPractice(page: Page) {
  await page.getByRole("button", { name: "Finish practice", exact: true }).click();
  await page.getByRole("button", { name: "Yes", exact: true }).click();
}

for (const timed of [false, true]) {
  test(`a committed ${timed ? "timed" : "fixed"} practice opens Progress after a lost confirmation and reload`, async ({ page }) => {
    const session = await startPractice(page, { fixed: true, timed, atEnd: true });
    let confirmedOnServer = false;
    let waitingForRetry = false;
    const retryActivated = deferred();
    await page.route(`**${session.path}`, async (route) => {
      if (route.request().method() === "GET") {
        if (waitingForRetry) {
          await retryActivated.promise;
          return route.continue().catch(() => {});
        }
        return route.fulfill({ status: 503, json: { error: "Synthetic unreadable outcome" } });
      }
      const committed = await route.fetch();
      expect(committed.ok()).toBe(true);
      confirmedOnServer = true;
      await route.abort("connectionreset");
    });

    if (timed) {
      await page.clock.install();
      await page.clock.fastForward(20 * 60_000);
      await page.getByRole("button", { name: "Review answers", exact: true }).click();
    } else {
      const finish = page.getByRole("button", { name: "Finish", exact: true });
      const next = page.getByRole("button", { name: "Next", exact: true });
      for (let index = 0; index < 8; index += 1) {
        await expect(finish.or(next).first()).toBeVisible();
        if (await finish.isVisible()) break;
        await next.click();
      }
      await finish.click();
      await page.getByRole("button", { name: "Yes", exact: true }).click();
    }
    await expect(page.getByRole("button", { name: "Retry", exact: true })).toBeVisible();
    expect(confirmedOnServer).toBe(true);
    page.once("dialog", (dialog) => dialog.accept());
    await page.reload();
    const retryReadback = page.getByRole("button", { name: "Retry", exact: true });
    await expect(page.getByRole("alert").filter({ hasText: "Couldn't check whether practice finished." })).toBeVisible();
    await expect(page.locator("[data-question-option-id]")).toHaveCount(0);
    await expect(retryReadback).toBeEnabled();
    // A reload read can be in flight when Retry first becomes available.
    waitingForRetry = true;
    try {
      await retryReadback.click();
    } finally {
      retryActivated.release();
    }
    await waitForResult(page, session);
  });
}

test("a hung completion readback offers bounded Retry and retains the answer", async ({ page }) => {
  const session = await startPractice(page);
  const hung = deferred();
  let writes = 0;
  let reads = 0;
  await page.route(`**${session.path}`, async (route) => {
    if (route.request().method() === "PATCH" && ++writes === 1) {
      return route.fulfill({ status: 500, json: { error: "Synthetic pre-write failure" } });
    }
    if (route.request().method() === "GET" && writes === 1) {
      reads += 1;
      await hung.promise;
      return route.abort().catch(() => {});
    }
    await route.continue();
  });

  try {
    await finishPractice(page);
    await expect.poll(() => reads).toBeGreaterThan(0);
    const retry = page.getByRole("button", { name: "Retry", exact: true });
    await expect(retry).toBeEnabled({ timeout: 5_000 });
    await retry.click();
    await waitForResult(page, session);
    expect(writes).toBe(2);
  } finally {
    hung.release();
  }
});

test("an externally discarded practice gives a terminal outcome without Retry", async ({ page }) => {
  const session = await startPractice(page);
  await page.route(`**${session.path}`, async (route) => {
    if (route.request().method() !== "PATCH") return route.continue();
    const discarded = await page.request.post("/api/ucat/exam-attempts/discard", {
      data: { kind: "practice", attemptId: session.id },
    });
    expect(discarded.ok()).toBe(true);
    await route.continue();
  });

  await finishPractice(page);
  await expect(page.getByRole("alert").filter({ hasText: "This practice session has ended" })).toBeVisible({ timeout: 5_000 });
  await expect(page.getByRole("button", { name: "Retry", exact: true })).toHaveCount(0);
  await expect(page.getByText(/ – Complete$/)).toHaveCount(0);
  await page.getByRole("button", { name: "Back to practice", exact: true }).click();
  await expect(page).toHaveURL(/\/practice$/);
  await expectNoStalePracticeActions(page);
});

test("Lag mode does not apply an Alt+F queued before the Finish snapshot locks", async ({ page }) => {
  const session = await startPractice(page, { lag: true });
  const answer = page.locator('[data-tour="question-engine-flag"] span.rounded-sm');
  await expect(answer).toHaveCount(0);
  const respond = deferred();
  let submitted: { isFlagged?: boolean }[] | undefined;

  await page.route(`**${session.path}`, async (route) => {
    if (route.request().method() !== "PATCH") return route.continue();
    submitted = route.request().postDataJSON().answers;
    await respond.promise;
    await route.continue().catch(() => {});
  });

  try {
    await page.clock.install();
    await page.keyboard.press("Alt+f");
    await page.getByRole("button", { name: "Finish practice", exact: true }).click();
    await page.keyboard.press("Alt+y");
    await page.clock.runFor(1_000);
    await expect.poll(() => submitted?.[0]?.isFlagged).toBe(false);
    await expect(answer).toHaveCount(0, { timeout: 2_000 });
    respond.release();
    await waitForResult(page, session);
  } finally {
    respond.release();
  }
});

test("an incomplete reload read cannot reopen editing while the original Finish may commit", async ({ page }) => {
  const session = await startPractice(page, { fixed: true, atEnd: true });
  const first = deferred();
  const release = deferred();
  const releaseReadback = deferred();
  let holdReadback = false;
  let submission: unknown;
  let browserWrites = 0;
  await page.route(`**${session.path}`, async (route) => {
    if (route.request().method() !== "PATCH") {
      if (holdReadback) await releaseReadback.promise;
      return route.continue().catch(() => {});
    }
    browserWrites += 1;
    submission = route.request().postDataJSON();
    first.release();
    await release.promise;
    await route.abort().catch(() => {});
  });

  try {
    const finish = page.getByRole("button", { name: "Finish", exact: true });
    const next = page.getByRole("button", { name: "Next", exact: true });
    for (let index = 0; index < 8; index += 1) {
      await expect(finish.or(next).first()).toBeVisible();
      if (await finish.isVisible()) break;
      await next.click();
    }
    await finish.click();
    await page.getByRole("button", { name: "Yes", exact: true }).click();
    await first.promise;
    page.once("dialog", (dialog) => dialog.accept());
    const openRead = page.waitForResponse((response) =>
      new URL(response.url()).pathname === session.path && response.request().method() === "GET");
    const activeRead = page.waitForResponse((response) =>
      new URL(response.url()).pathname === activeAttemptPath && response.request().method() === "GET");
    await page.reload();
    expect((await (await activeRead).json()).active?.attemptId).toBe(session.id);
    expect((await (await openRead).json()).completedAt).toBeNull();
    await expect(page.getByRole("alert").filter({ hasText: "Practice completion is still unconfirmed." })).toBeVisible();
    await expect(page.locator("[data-question-option-id]")).toHaveCount(0);
    expect(browserWrites).toBe(1);

    // Let the student check status while the original Finish is still pending.
    holdReadback = true;
    await page.getByRole("button", { name: "Check status", exact: true }).press("Enter", { timeout: 10_000 });
    // Deliver the original request outside the reloaded page, then let the read settle.
    const committed = await page.request.patch(session.path, { data: submission });
    expect(committed.ok()).toBe(true);
    release.release();
    releaseReadback.release();
    await waitForResult(page, session);
    expect(browserWrites).toBe(1);
    await launchAnotherPractice(page);
  } finally {
    releaseReadback.release();
    release.release();
  }
});

test("a late next-stem response cannot replace the snapshot used to retry Finish after reload", async ({ page }) => {
  const session = await startPractice(page);
  const stemRequested = deferred();
  const releaseStem = deferred();
  const finishRequested = deferred();
  const releaseFinish = deferred();
  const snapshotKey = PRACTICE_SESSION_KEY;
  const initialStems: number = await page.evaluate((key) =>
    JSON.parse(sessionStorage.getItem(key) ?? "{}").stems.length, snapshotKey);
  let submitted: unknown;
  let retried: unknown;
  let ownerId: string | undefined;

  await page.route("**/api/ucat/practice-stems/next", async (route) => {
    const request = route.request().postDataJSON();
    if (request.preview || !request.excludeStemIds?.length) return route.continue();
    const delivered = await route.fetch();
    expect(delivered.ok()).toBe(true);
    expect((await delivered.json()).stem).toBeTruthy();
    stemRequested.release();
    await releaseStem.promise;
    await route.fulfill({ response: delivered }).catch(() => {});
  });
  await page.route(`**${session.path}`, async (route) => {
    if (route.request().method() !== "PATCH") return route.continue();
    if (submitted) {
      retried = route.request().postDataJSON();
      return route.continue();
    }
    submitted = route.request().postDataJSON();
    ownerId = route.request().headers()["x-ucat-practice-account"];
    finishRequested.release();
    await releaseFinish.promise;
    await route.abort().catch(() => {});
  });

  try {
    const next = page.locator('[data-tour="question-engine-next"]');
    for (let index = 0; index < 8; index += 1) {
      const submit = (await next.innerText()) === "Submit";
      await next.click();
      if (submit) break;
    }
    await page.getByRole("button", { name: "Yes", exact: true }).click();
    for (let index = 0; index < initialStems + 7; index += 1) {
      const advance = page.getByRole("button", { name: /^Next(?: question)?$/ });
      const loading = page.getByRole("button", { name: /Loading/ }).first();
      await expect(advance.or(loading).first()).toBeVisible();
      if (await loading.isVisible()) break;
      await advance.click();
    }
    await stemRequested.promise;
    await finishPractice(page);
    await finishRequested.promise;
    releaseStem.release();
    const cached = () => page.evaluate((key) => JSON.parse(sessionStorage.getItem(key) ?? "{}"), snapshotKey);
    await expect.poll(async () => (await cached()).stems.length).toBeGreaterThan(initialStems);
    expect(ownerId).toBeTruthy();
    const pending = await page.evaluate((key) => JSON.parse(sessionStorage.getItem(key) ?? "null"),
      practiceCompletionKey(ownerId!));
    expect(pending).toEqual({ sessionId: session.id, snapshot: { answers: (submitted as { answers: unknown }).answers } });

    page.once("dialog", (dialog) => dialog.accept());
    const activeRead = page.waitForResponse((response) =>
      new URL(response.url()).pathname === activeAttemptPath && response.request().method() === "GET");
    await page.reload();
    expect((await (await activeRead).json()).active?.attemptId).toBe(session.id);
    await expect(page.locator("[data-question-option-id]")).toHaveCount(0);
    await page.getByRole("button", { name: "Retry Finish", exact: true }).click();
    await expect.poll(() => retried).toEqual(submitted);
    releaseFinish.release();
    await waitForResult(page, session);
    await launchAnotherPractice(page);
  } finally {
    releaseStem.release();
    releaseFinish.release();
  }
});

test("a missing scoped attempt leaves pending Finish recovery without a futile Retry", async ({ page }) => {
  const session = await startPractice(page);
  let failedCompletion = false;
  await page.route(`**${session.path}`, async (route) => {
    if (route.request().method() === "PATCH") {
      failedCompletion = true;
      return route.fulfill({ status: 503, json: { error: "Synthetic unavailable write" } });
    }
    if (failedCompletion) {
      return route.fulfill({
        status: 404,
        json: { code: "PRACTICE_SESSION_NOT_FOUND", error: "Practice session not found" },
      });
    }
    await route.continue();
  });
  await finishPractice(page);
  await expect(page.getByRole("alert").filter({ hasText: "This practice session has ended" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Retry", exact: true })).toHaveCount(0);
  await page.getByRole("button", { name: "Back to practice", exact: true }).click();
  await expect(page).toHaveURL(/\/practice$/);
});

for (const stored of ["owned", "legacy frozen", "legacy marker"] as const) {
  test(`same-tab account switch preserves ${stored} Practice completion for its owner`, async ({ page, browser, baseURL }) => {
    const session = await startPractice(page);
    const { active } = await (await page.request.get(activeAttemptPath)).json();
    const resumeHref = stored === "owned" ? String(active.resumeHref) : "/exam";
    const otherContext = await browser.newContext({ baseURL });
    const otherPage = await otherContext.newPage();
    page.on("dialog", (dialog) => void dialog.accept());
    let submission: unknown;
    let initiatingAccount: string | undefined;
    let rejectWrite = true;
    let otherAccountActive = false;
    let otherAccountWrites = 0;
    let otherAccountReads = 0;

    await page.route(`**${session.path}`, async (route) => {
      if (route.request().method() !== "PATCH") {
        if (otherAccountActive) otherAccountReads += 1;
        return route.continue();
      }
      if (otherAccountActive) otherAccountWrites += 1;
      if (!rejectWrite) {
        expect(route.request().postDataJSON()).toEqual(submission);
        return route.continue();
      }
      submission = route.request().postDataJSON();
      initiatingAccount = route.request().headers()["x-ucat-practice-account"];
      await route.fulfill({ status: 500, json: { error: "Synthetic pre-write failure" } });
    });

    try {
      await finishPractice(page);
      await expect(page.getByRole("button", { name: "Retry", exact: true })).toBeVisible();
      expect(submission).toBeDefined();
      expect(initiatingAccount).toBeTruthy();
      await signInSeededStudent(otherPage, "/practice", "bob.taylor@student.test");

      const completionKey = practiceCompletionKey(initiatingAccount!);

      if (stored !== "owned") {
        // Convert the new storage format back to the historical launch record.
        await page.evaluate(({ key, pendingKey, mode, saved }) => {
          const launch = JSON.parse(sessionStorage.getItem(key) ?? "{}");
          sessionStorage.removeItem(pendingKey);
          delete launch.accountId;
          launch.completionPending = mode === "legacy marker" ? true : { answers: saved };
          sessionStorage.setItem(key, JSON.stringify(launch));
        }, { key: PRACTICE_SESSION_KEY, pendingKey: completionKey, mode: stored,
          saved: (submission as { answers: unknown }).answers });
      }

      const storedKey = stored === "owned" ? completionKey : PRACTICE_SESSION_KEY;
      const readCache = () => page.evaluate((key) => sessionStorage.getItem(key), storedKey);
      const originalCache = await readCache();
      expect(originalCache).toBeTruthy();

      const originalCookies = await page.context().cookies();
      await page.context().clearCookies();
      await page.context().addCookies(await otherContext.cookies());
      otherAccountActive = true;
      await page.reload();
      await expect(page).toHaveURL(/\/practice$/);
      await expect(page.getByRole("button", { name: "Retry Finish", exact: true })).toHaveCount(0);
      expect(otherAccountWrites).toBe(0);
      if (stored === "owned") expect(otherAccountReads).toBe(0);
      expect(await readCache()).toBe(originalCache);

      // The component can still identify the initiating account while the route authenticates the second account's cookie.
      const headers = { "x-ucat-practice-account": initiatingAccount! };
      expect((await page.request.get(session.path, { headers })).status()).toBe(409);
      expect((await page.request.patch(session.path, { headers, data: submission })).status()).toBe(409);

      if (stored === "owned") {
        const scopedRead = page.waitForResponse((response) =>
          new URL(response.url()).pathname === session.path && response.request().method() === "GET");
        await page.goto(resumeHref);
        expect((await scopedRead).status()).toBe(404);
        await expect(page).toHaveURL(/\/practice$/);
        expect(await readCache()).toBe(originalCache);
      }

      await page.context().clearCookies();
      await page.context().addCookies(originalCookies);
      otherAccountActive = false;
      rejectWrite = false;
      await page.goto(resumeHref);

      if (stored === "legacy marker") {
        await expect(page.getByText("Couldn't check whether practice finished.")).toBeVisible();
        await expect(page.getByRole("button", { name: "Retry Finish", exact: true })).toHaveCount(0);
        // A historical marker alone cannot reconstruct answers to submit.
        const completed = await page.request.patch(session.path, { data: submission });
        expect(completed.ok()).toBe(true);
        await page.getByRole("button", { name: "Retry", exact: true }).click();
      } else {
        await expect(page.locator("[data-question-option-id]")).toHaveCount(0);
        await page.getByRole("button", { name: "Retry Finish", exact: true }).click({ timeout: 8_000 });
      }
      await waitForResult(page, session);
      await expectNoStalePracticeActions(page);
      expect(await readCache()).toBeNull();
    } finally {
      await otherContext.close();
    }
  });
}

for (const oldOutcome of ["discarded", "committed"] as const) {
  test(`a stale ${oldOutcome} Finish cannot divert a replacement Practice launch`, async ({ page }) => {
    const old = await startPractice(page);
    page.on("dialog", (dialog) => void dialog.accept());
    let loseConfirmation = true;
    let ownerId: string | undefined;
    await page.route(`**${old.path}`, async (route) => {
      if (!loseConfirmation) return route.continue();
      if (route.request().method() === "PATCH") {
        ownerId = route.request().headers()["x-ucat-practice-account"];
        if (oldOutcome === "committed") {
          const committed = await route.fetch();
          expect(committed.ok()).toBe(true);
        }
      }
      await route.fulfill({ status: 503, json: { error: "Synthetic unavailable confirmation" } });
    });
    await finishPractice(page);
    await expect(page.getByRole("button", { name: "Retry", exact: true })).toBeVisible();
    expect(ownerId).toBeTruthy();
    const completionKey = practiceCompletionKey(ownerId!);
    expect(await page.evaluate((key) => sessionStorage.getItem(key), completionKey)).toBeTruthy();

    loseConfirmation = false;
    await page.goto("/practice");
    const replacement = page.waitForResponse((response) =>
      new URL(response.url()).pathname === "/api/ucat/practice-sessions"
      && response.request().method() === "POST");
    await configurePracticeLaunch(page);
    if (oldOutcome === "discarded") {
      const discard = page.waitForResponse((response) =>
        new URL(response.url()).pathname === "/api/ucat/exam-attempts/discard"
        && response.request().method() === "POST");
      await page.getByRole("button", { name: "Discard & start new" }).click();
      expect(await (await discard).json()).toMatchObject({ discarded: true });
    }
    const created = await replacement;
    expect(created.ok()).toBe(true);
    const { id } = await created.json();
    expect(id).not.toBe(old.id);
    const oldStatus = await page.request.get(old.path);
    if (oldOutcome === "discarded") expect(oldStatus.status()).toBe(410);
    else expect((await oldStatus.json()).completedAt).toBeTruthy();

    await expect(page).toHaveURL(/\/exam$/, { timeout: 8_000 });
    await expect(page.locator("[data-question-option-id]").first()).toBeVisible({ timeout: 8_000 });
    await expect.poll(async () => (await (await page.request.get(activeAttemptPath)).json()).active?.attemptId)
      .toBe(id);
    if (oldOutcome === "discarded") {
      expect(await page.evaluate((key) => sessionStorage.getItem(key), completionKey)).toBeNull();
    }
  });
}

const lateReadCases = [
  { oldOutcome: "discarded", quotaFirst: false },
  { oldOutcome: "discarded", quotaFirst: true },
  { oldOutcome: "committed", quotaFirst: false },
  { oldOutcome: "committed", quotaFirst: true },
  { oldOutcome: "incomplete", quotaFirst: true },
  { oldOutcome: "aborted", quotaFirst: true },
] as const;

for (const { oldOutcome, quotaFirst } of lateReadCases) {
  test(`a late ${oldOutcome} read preserves the replacement Practice (${quotaFirst ? "quota first" : "old status first"})`, async ({ page }) => {
    const old = await startPractice(page);
    page.on("dialog", (dialog) => void dialog.accept());
    const readStarted = deferred();
    const releaseRead = deferred();
    const releaseQuota = deferred();
    const quotaPath = "/api/ucat/quota-usage";
    let heldStatus: number | undefined;
    let holdStatus = false;
    let submission: unknown;
    let initiatingAccount: string | undefined;
    let incompleteRead: APIResponse | undefined;
    await page.route(`**${quotaPath}`, async (route) => {
      if (!holdStatus) return route.continue();
      const result = await route.fetch();
      await releaseQuota.promise;
      await route.fulfill({ response: result }).catch(() => {});
    });
    await page.route(`**${old.path}`, async (route) => {
      if (!holdStatus) {
        if (route.request().method() === "PATCH") {
          submission = route.request().postDataJSON();
          initiatingAccount = route.request().headers()["x-ucat-practice-account"];
        }
        return route.fulfill({ status: 503, json: { error: "Synthetic unavailable confirmation" } });
      }
      expect(route.request().headers()["x-ucat-practice-account"]).toBe(initiatingAccount);
      const result = incompleteRead ?? await route.fetch();
      heldStatus = result.status();
      readStarted.release();
      await releaseRead.promise;
      if (oldOutcome === "aborted") return route.abort().catch(() => {});
      await route.fulfill({ response: result }).catch(() => {});
    });

    let launcher: Page | undefined;
    try {
      await finishPractice(page);
      await expect(page.getByRole("button", { name: "Retry", exact: true })).toBeVisible();
      expect(submission).toBeDefined();
      expect(initiatingAccount).toBeTruthy();
      const completionKey = practiceCompletionKey(initiatingAccount!);
      const readCompletion = () => page.evaluate((key) => sessionStorage.getItem(key), completionKey);
      const frozenCompletion = await readCompletion();
      expect(JSON.parse(frozenCompletion ?? "null")).toMatchObject({ sessionId: old.id });
      if (oldOutcome === "incomplete") {
        incompleteRead = await page.request.get(old.path, {
          headers: { "x-ucat-practice-account": initiatingAccount! },
        });
        expect(incompleteRead.ok()).toBe(true);
        expect(await incompleteRead.json()).toMatchObject({ id: old.id, completedAt: null });
      }
      const settled = oldOutcome === "discarded"
        ? await page.request.post("/api/ucat/exam-attempts/discard", {
            data: { kind: "practice", attemptId: old.id },
          })
        : await page.request.patch(old.path, { data: submission });
      expect(settled.ok()).toBe(true);
      if (oldOutcome === "discarded") expect(await settled.json()).toMatchObject({ discarded: true });

      launcher = await page.context().newPage();
      await launcher.goto("/practice");
      await configurePracticeLaunch(launcher);
      await expect(launcher.locator("[data-question-option-id]").first()).toBeVisible();
      const launch = await launcher.evaluate((key) => sessionStorage.getItem(key), PRACTICE_SESSION_KEY);
      expect(launch).toBeTruthy();
      const { sessionId } = JSON.parse(launch!);
      expect(sessionId).not.toBe(old.id);

      // The replacement is ready before the old read's deadline begins.
      holdStatus = true;
      const activeOnReload = page.waitForResponse((response) =>
        new URL(response.url()).pathname === activeAttemptPath && response.request().method() === "GET");
      await page.reload();
      await readStarted.promise;
      expect((await (await activeOnReload).json()).active?.attemptId).toBe(sessionId);
      expect(heldStatus).toBe(oldOutcome === "discarded" ? 410 : 200);
      const isOldRead = (request: Request) =>
        new URL(request.url()).pathname === old.path && request.method() === "GET";
      const oldReadObserved = oldOutcome === "aborted"
        ? page.waitForEvent("requestfailed", { predicate: isOldRead }).then(() => null)
        : page.waitForResponse((response) => isOldRead(response.request()));
      const replacementRead = page.waitForRequest((request) =>
        new URL(request.url()).pathname === `/api/ucat/practice-sessions/${sessionId}` && request.method() === "GET");
      await page.evaluate(({ key, launch }) => sessionStorage.setItem(key, launch!), {
        key: PRACTICE_SESSION_KEY, launch,
      });
      if (quotaFirst) {
        releaseQuota.release();
        await replacementRead;
      }
      releaseRead.release();
      const response = await oldReadObserved;
      if (response) {
        expect(response.status()).toBe(heldStatus);
        if (oldOutcome === "committed") expect((await response.json()).completedAt).toBeTruthy();
        if (oldOutcome === "incomplete") expect((await response.json()).completedAt).toBeNull();
      }
      await replacementRead;
      releaseQuota.release();

      await expect(page.locator("[data-question-option-id]").first()).toBeVisible();
      await expect(page).toHaveURL(/\/exam$/);
      expect((await (await page.request.get(activeAttemptPath)).json()).active?.attemptId).toBe(sessionId);
      await page.unroute(`**${old.path}`);
      await page.unroute(`**${quotaPath}`);
      await launcher.close();
      launcher = undefined;

      const terminalRead = oldOutcome === "discarded" || oldOutcome === "committed";
      if (!terminalRead) {
        expect(await readCompletion()).toBe(frozenCompletion);
        return;
      }
      await expect.poll(readCompletion).toBeNull();

      let oldReadsDuringExit = 0;
      page.on("request", (request) => { if (isOldRead(request)) oldReadsDuringExit += 1; });
      await page.getByRole("button", { name: "Exit session", exact: true }).click();
      await page.getByRole("button", { name: "Exit and discard", exact: true }).click();
      const discard = page.waitForResponse((result) =>
        new URL(result.url()).pathname === "/api/ucat/exam-attempts/discard" && result.request().method() === "POST");
      await page.getByRole("alertdialog").getByRole("button", { name: "Discard attempt", exact: true }).click();
      const discarded = await discard;
      expect(discarded.request().postDataJSON()).toMatchObject({ attemptId: sessionId });
      expect(await discarded.json()).toMatchObject({ discarded: true });
      await expect(page).toHaveURL(/\/practice$/);
      await expectNoStalePracticeActions(page);
      expect(oldReadsDuringExit).toBe(0);
      expect(await page.evaluate((key) => sessionStorage.getItem(key), PRACTICE_SESSION_KEY)).toBeNull();
    } finally {
      releaseQuota.release();
      releaseRead.release();
      await launcher?.close();
    }
  });
}


for (const outcome of ["discarded", "completed"] as const) {
  test(`Resume opens the active Practice after another tab ${outcome} the cached attempt`, async ({ page }) => {
    const old = await startPractice(page);
    page.on("dialog", (dialog) => void dialog.accept());
    await page.goto("/practice");
    const launchId = (tab: Page) => tab.evaluate((key) =>
      JSON.parse(sessionStorage.getItem(key) ?? "null")?.sessionId ?? null, PRACTICE_SESSION_KEY);
    expect(await launchId(page)).toBe(old.id);

    const otherTab = await page.context().newPage();
    try {
      await otherTab.goto("/practice");
      expect(await launchId(otherTab)).toBeNull();

      if (outcome === "completed") {
        await otherTab.getByRole("link", { name: "Resume", exact: true }).click();
        await expect(otherTab.locator("[data-question-option-id]").first()).toBeVisible();
        await finishPractice(otherTab);
        await waitForResult(otherTab, old);
        await launchAnotherPractice(otherTab);
      } else {
        await configurePracticeLaunch(otherTab);
        const discard = otherTab.waitForResponse((response) =>
          new URL(response.url()).pathname === "/api/ucat/exam-attempts/discard"
          && response.request().method() === "POST");
        await otherTab.getByRole("button", { name: "Discard & start new" }).click();
        expect(await (await discard).json()).toMatchObject({ discarded: true });
        await expect(otherTab.locator("[data-question-option-id]").first()).toBeVisible();
      }

      const replacementId = await launchId(otherTab);
      expect(replacementId).toBeTruthy();
      expect(replacementId).not.toBe(old.id);
      expect(await launchId(page)).toBe(old.id);

      const activeRead = page.waitForResponse((response) =>
        new URL(response.url()).pathname === activeAttemptPath
        && response.request().method() === "GET");
      await page.reload();
      expect((await (await activeRead).json()).active?.attemptId).toBe(replacementId);
      expect(await launchId(page)).toBe(old.id);
      const scopedReads: string[] = [];
      page.on("request", (request) => {
        const { pathname } = new URL(request.url());
        if (request.method() === "GET" && pathname.startsWith("/api/ucat/practice-sessions/")) {
          scopedReads.push(pathname);
        }
      });
      await page.getByRole("link", { name: "Resume", exact: true }).click();
      const answer = page.locator("[data-question-option-id]").first();
      await expect(answer).toBeVisible({ timeout: 8_000 });
      await expect(page).toHaveURL((url) => url.pathname === "/exam"
        && url.searchParams.get("practiceSessionId") === replacementId);
      expect(await launchId(page)).toBe(replacementId);
      expect(scopedReads).toContain(`/api/ucat/practice-sessions/${replacementId}`);
      expect(scopedReads).not.toContain(old.path);
      if (outcome === "discarded") {
        const optionId = await answer.getAttribute("data-question-option-id");
        await answer.click();
        await finishPractice(page);
        await waitForResult(page, { id: replacementId, optionId, path: `/api/ucat/practice-sessions/${replacementId}` });
      }
    } finally {
      await otherTab.close();
    }
  });
}
