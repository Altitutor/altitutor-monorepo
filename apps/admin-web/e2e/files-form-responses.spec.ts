import { randomUUID } from 'node:crypto';
import { expect, test } from '@playwright/test';

test.setTimeout(120_000);

test('a published form opens as a live responses table in Files', async ({ page }) => {
  await page.goto('/login', { waitUntil: 'domcontentloaded' });
  await page.getByLabel('Email', { exact: true }).fill('admin@altitutor.test');
  await page.getByPlaceholder('Enter your password').fill('test-password');
  await page.getByRole('button', { name: 'Sign In', exact: true }).click();
  await expect(page).toHaveURL(/\/dashboard(?:\?|$)/, { timeout: 30_000 });

  const title = `Office feedback ${randomUUID().slice(0, 8)}`;
  const questionId = `question_${randomUUID()}`;
  const draft = await page.request.post('/api/forms', { data: {
    name: title,
    blocks: [{ id: questionId, type: 'short_text', title: 'Comment', required: true }],
  } });
  expect(draft.ok()).toBe(true);
  const result: { form: { id: string } } = await draft.json();
  const formId = result.form.id;
  await page.goto('/files', { waitUntil: 'domcontentloaded' });
  const list = page.getByRole('list', { name: 'Files list', exact: true });
  await expect(list).toBeVisible();
  await page.getByRole('button', { name: 'Search', exact: true }).click();
  await page.getByRole('textbox', { name: 'Search records', exact: true }).fill(title);
  await page.getByRole('textbox', { name: 'Search records', exact: true }).press('Escape');
  await expect(page.getByText('No matching files.')).toBeVisible();
  const publish = await page.request.post(`/api/forms/${formId}/publish`);
  expect(publish.ok()).toBe(true);
  await list.getByText(`${title} responses`, { exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`/files/form-responses/${formId}$`));
  await expect(page.getByRole('navigation', { name: 'Breadcrumb' })).toContainText(`${title} responses`);
  await expect(page.getByText('No form responses on this page.')).toBeVisible();
  const peopleResponse = await page.request.get('/api/forms/respondents?type=student');
  expect(peopleResponse.ok()).toBe(true);
  const options: { people: { id: string }[] } = await peopleResponse.json();
  expect(options.people.length).toBeGreaterThan(0);

  const answer = 'A canonical example response';
  const submission = await page.request.post('/api/forms/manual-responses', { data: {
    formId,
    respondentType: 'student',
    respondentId: options.people[0].id,
    idempotencyKey: randomUUID(),
    answers: { [questionId]: answer },
  } });
  expect(submission.ok()).toBe(true);
  await expect(page.getByRole('cell', { name: answer, exact: true })).toBeVisible({ timeout: 12_000 });

  const endpoint = `/api/workspace-form-responses/${formId}`;
  const responseTable = await page.request.get(endpoint);
  expect(responseTable.ok()).toBe(true);
  const { rows }: { rows: { id: string; submittedAt: string }[] } = await responseTable.json();
  expect(rows).toHaveLength(1);
  const cursor = new URLSearchParams({ before: rows[0].submittedAt, beforeId: rows[0].id });
  const followingPage = await page.request.get(`${endpoint}?${cursor}`);
  expect(followingPage.ok()).toBe(true);
  expect((await followingPage.json()).rows).toEqual([]);

  const edited = await page.request.patch(`/api/forms/${formId}`, { data: {
    blocks: [{ id: questionId, type: 'short_text', title: 'Updated wording', required: true }],
  } });
  expect(edited.ok()).toBe(true);
  expect((await page.request.post(`/api/forms/${formId}/publish`)).ok()).toBe(true);
  await page.reload({ waitUntil: 'domcontentloaded' });

  await page.getByRole('button', { name: 'Open response 1', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Form response', exact: true });
  await expect(dialog).toContainText(answer);
  await expect(dialog).toContainText('Version 1');
  await expect(dialog).toContainText('Comment');
});
