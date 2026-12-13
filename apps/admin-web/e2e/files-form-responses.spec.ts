import { randomUUID } from 'node:crypto';
import { expect, test, type APIRequestContext, type Page } from '@playwright/test';

test.setTimeout(180_000);

async function signIn(page: Page) {
  await page.goto('/login', { waitUntil: 'domcontentloaded' });
  await page.getByLabel('Email', { exact: true }).fill('admin@altitutor.test');
  await page.getByPlaceholder('Enter your password').fill('test-password');
  await page.getByRole('button', { name: 'Sign In', exact: true }).click();
  await expect(page).toHaveURL(/\/dashboard(?:\?|$)/, { timeout: 30_000 });
}

async function createForm(page: Page, title: string) {
  await page.getByRole('button', { name: 'Create', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Create form', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'New form' });
  await dialog.getByRole('textbox', { name: 'Form name' }).fill(title);
  await dialog.getByRole('button', { name: 'Create form', exact: true }).click();
  await expect(page).toHaveURL(/\/files\/forms\/[\da-f-]+$/, { timeout: 25_000 });
  await expect(page.getByText('Unpublished draft', { exact: true })).toBeVisible();
  return new URL(page.url()).pathname.split('/').at(-1)!;
}

async function chooseSection(page: Page, current: 'Form editor' | 'Responses', next: 'Form editor' | 'Responses') {
  await page.getByRole('navigation', { name: 'Breadcrumb' })
    .getByRole('button', { name: `Form section: ${current}` }).click();
  await page.getByRole('menuitem', { name: next, exact: true }).click();
}

async function loadForm(api: APIRequestContext, id: string) {
  const response = await api.get(`/api/forms/${id}`);
  expect(response.ok()).toBe(true);
  const { form }: { form: {
    name: string;
    draft_revision: string;
    latest_published_version_id: string | null;
    folder_id: string | null;
    draft_blocks: object[];
  } } = await response.json();
  return form;
}

async function reviseForm(api: APIRequestContext, id: string, expectedRevision: string, name: string, blocks: object[] = []) {
  const revision = randomUUID();
  const { latest_published_version_id: expectedPublishedVersionId } = await loadForm(api, id);
  const response = await api.patch(`/api/forms/${id}`, { data: {
    expectedRevision, expectedPublishedVersionId, revision, name, purpose: 'feedback', workflowKey: null, workflowRequestExpiryDays: null,
    accessType: 'public_link', submissionLimit: 'unlimited', blocks, thankYouMessage: 'Thanks for your response.',
  } });
  expect(response.ok(), await response.text()).toBe(true);
  return revision;
}

test('Files creates one Form, preserves published snapshots and opens historical read-only Responses', async ({ page }) => {
  await signIn(page);
  const origin = new URL(page.url()).origin;
  const title = `Office feedback ${randomUUID().slice(0, 8)}`;
  await page.goto('/settings/forms', { waitUntil: 'domcontentloaded' });
  await expect(page).toHaveURL(new URL('/files?kind=form', origin).href, { timeout: 25_000 });
  const id = await createForm(page, title);
  await chooseSection(page, 'Form editor', 'Responses');
  await expect(page.getByText('Publish this form to start collecting responses.')).toBeVisible();
  await page.goBack();
  await expect(page.getByRole('button', { name: 'Form section: Form editor' })).toBeVisible();

  await page.goto('/files');
  const list = page.getByRole('list', { name: 'Files list', exact: true, includeHidden: true });
  const matchingForm = list.locator('button').filter({ hasText: title });
  await expect(matchingForm).toHaveCount(1);
  await page.getByRole('button', { name: 'Display options' }).click();
  await page.getByRole('button', { name: 'Add filter' }).click();
  const filters = page.getByRole('combobox', { name: 'Search filters' });
  await filters.fill('Database');
  await page.getByRole('option', { name: 'Type → Database', exact: true }).click();
  await expect(matchingForm).toHaveCount(1);
  await filters.fill('Form');
  await page.getByRole('option', { name: 'Type → Form', exact: true }).click();
  await expect(matchingForm).toHaveCount(1);
  await page.keyboard.press('Escape');
  await page.goto('/files?layout=grid');
  await expect(page.getByRole('button', { name: title, exact: true })).toHaveCount(1);

  const questionId = `question_${randomUUID()}`;
  const question = { id: questionId, type: 'short_text', title: 'Comment', required: true };
  const form = await loadForm(page.request, id);
  const v1 = await reviseForm(page.request, id, form.draft_revision, title, [question]);
  const publicationRequest = randomUUID();
  const publish = () => page.request.post(`/api/forms/${id}/publish`, { data: { revision: v1, requestId: publicationRequest } });
  const first = await publish();
  expect(first.ok(), await first.text()).toBe(true);
  const retry = await publish();
  expect(retry.ok()).toBe(true);
  expect((await retry.json()).version.id).toBe((await first.json()).version.id);

  await page.goto(`/files/form-responses/${id}`, { waitUntil: 'domcontentloaded' });
  await expect(page).toHaveURL(new URL(`/files/forms/${id}/responses`, origin).href);
  await expect(page.getByRole('navigation', { name: 'Breadcrumb' })).toContainText(title);
  await expect(page.getByText('No form responses on this page.')).toBeVisible();
  const peopleResponse = await page.request.get('/api/forms/respondents?type=student');
  expect(peopleResponse.ok()).toBe(true);
  const options: { people: { id: string }[] } = await peopleResponse.json();
  expect(options.people.length).toBeGreaterThan(0);

  const answer = 'A canonical example response';
  const submission = await page.request.post('/api/forms/manual-responses', { data: {
    formId: id, respondentType: 'student', respondentId: options.people[0].id,
    idempotencyKey: randomUUID(), answers: { [questionId]: answer },
  } });
  expect(submission.ok()).toBe(true);
  await expect(page.getByRole('cell', { name: answer, exact: true })).toBeVisible({ timeout: 12_000 });

  const endpoint = `/api/workspace-form-responses/${id}`;
  const responseTable = await page.request.get(endpoint);
  expect(responseTable.ok()).toBe(true);
  const { rows }: { rows: { id: string; submittedAt: string }[] } = await responseTable.json();
  expect(rows).toHaveLength(1);
  const cursor = new URLSearchParams({ before: rows[0].submittedAt, beforeId: rows[0].id });
  expect((await (await page.request.get(`${endpoint}?${cursor}`)).json()).rows).toEqual([]);

  const v2 = await reviseForm(page.request, id, v1, `${title} revised`, [{ ...question, title: 'Updated wording' }]);
  await chooseSection(page, 'Responses', 'Form editor');
  await expect(page.getByText(/^Updated wording/)).toBeVisible();
  await page.getByRole('button', { name: 'View published v1' }).click();
  await expect(page.getByText(/^Comment/)).toBeVisible();
  await page.getByRole('button', { name: 'View latest draft' }).click();
  await page.getByRole('button', { name: 'Publish', exact: true }).click();
  await page.getByRole('alertdialog', { name: 'Publish form?' }).getByRole('button', { name: 'Publish', exact: true }).click();
  await expect(page.getByRole('button', { name: 'View published v2' })).toBeVisible();
  const duplicate = await page.request.post(`/api/forms/${id}/publish`, { data: { revision: v2, requestId: randomUUID() } });
  expect(duplicate.status()).toBe(409);
  await chooseSection(page, 'Form editor', 'Responses');

  await page.getByRole('button', { name: 'Open response 1', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Form response', exact: true });
  await expect(dialog).toContainText(answer);
  await expect(dialog).toContainText('Version 1');
  await expect(dialog).toContainText('Comment');
  await expect(dialog.getByRole('button', { name: 'Delete' })).toHaveCount(0);
});

test.describe('narrow touch editor', () => {
  test.use({ hasTouch: true });

  test('a nested Form preserves rapid edits, retry and staff conflict on a narrow screen', async ({ page, context }) => {
    await signIn(page);
    const folderName = `Forms folder ${randomUUID().slice(0, 8)}`;
    await page.goto('/files');
    await page.getByRole('button', { name: 'Create', exact: true }).click();
    await page.getByRole('menuitem', { name: 'Create folder', exact: true }).click();
    await page.getByRole('textbox', { name: 'Folder name' }).fill(folderName);
    await page.getByRole('button', { name: 'Create folder', exact: true }).click();
    await page.getByRole('link', { name: folderName, exact: true }).click();
    await expect(page).toHaveURL(/\/files\/folders\/[\da-f-]+$/, { timeout: 25_000 });
    const id = await createForm(page, 'Training survey');
    const form = await loadForm(page.request, id);
    expect(form.folder_id).toBeTruthy();
    await page.setViewportSize({ width: 390, height: 844 });
    await page.getByRole('tab', { name: 'Edit', exact: true }).tap();

    let releaseFirst!: () => void;
    const delayFirst = new Promise<void>((resolve) => { releaseFirst = resolve; });
    let shouldDelay = true;
    await page.route(`**/api/forms/${id}`, async (route) => {
      if (route.request().method() !== 'PATCH' || !shouldDelay) return route.continue();
      shouldDelay = false;
      await delayFirst;
      await route.fulfill({ status: 503, json: { error: 'Simulated save failure.' } });
    });

    const name = page.getByRole('textbox', { name: 'Name', exact: true });
    await name.fill('Training survey first draft');
    await expect.poll(() => shouldDelay, { timeout: 15_000 }).toBe(false);
    await name.fill('Training survey latest draft');
    await expect(page.getByRole('button', { name: 'Publish', exact: true })).toBeDisabled();
    releaseFirst();
    await expect(page.getByText('Simulated save failure.', { exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'Retry save' }).click();
    await expect(page.getByRole('status').filter({ hasText: 'Draft saved' })).toBeVisible();
    expect((await loadForm(page.request, id)).name).toBe('Training survey latest draft');

    await page.unroute(`**/api/forms/${id}`);
    let releaseConflict!: () => void;
    const conflictDelay = new Promise<void>((resolve) => { releaseConflict = resolve; });
    let pendingConflict = false;
    await page.route(`**/api/forms/${id}`, async (route) => {
      if (route.request().method() === 'PATCH' && !pendingConflict) {
        pendingConflict = true;
        await conflictDelay;
      }
      await route.continue();
    });
    await name.fill('My recovered staff edit');
    await expect.poll(() => pendingConflict, { timeout: 15_000 }).toBe(true);
    const otherTab = await context.newPage();
    await otherTab.goto(`/files/forms/${id}`, { waitUntil: 'domcontentloaded' });
    const latest = await loadForm(otherTab.request, id);
    const otherRevision = await reviseForm(otherTab.request, id, latest.draft_revision, 'Other staff edit', latest.draft_blocks);
    await otherTab.close();
    await page.bringToFront();
    releaseConflict();
    await expect(page.getByText('Another staff member saved this form.')).toBeVisible();
    const stale = await page.request.post(`/api/forms/${id}/publish`, { data: {
      revision: latest.draft_revision, requestId: randomUUID(),
    } });
    expect(stale.status()).toBe(409);
    await chooseSection(page, 'Form editor', 'Responses');
    await expect(page.getByText('Publish this form to start collecting responses.')).toBeVisible();
    await chooseSection(page, 'Responses', 'Form editor');
    const edit = page.getByRole('tab', { name: 'Edit', exact: true });
    if (await edit.getAttribute('aria-selected') !== 'true') await edit.tap();
    await expect(name).toHaveValue('My recovered staff edit');
    await page.getByRole('button', { name: 'Keep my draft and retry' }).click();
    await expect(page.getByRole('status').filter({ hasText: 'Draft saved' })).toBeVisible();
    const saved = await loadForm(page.request, id);
    expect(saved.name).toBe('My recovered staff edit');
    expect(saved.draft_revision).not.toBe(otherRevision);
  });
});

test('unsigned requests cannot author forms or read private responses', async ({ request }) => {
  const id = randomUUID();
  const denied = await Promise.all([
    request.post('/api/forms', { data: { id, name: 'Private', folderId: null } }),
    request.get(`/api/forms/${id}`),
    request.get(`/api/workspace-form-responses/${id}`),
  ]);
  expect(denied.map((response) => response.status())).toEqual([401, 401, 401]);
});
