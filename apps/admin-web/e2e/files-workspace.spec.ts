import { createHash, randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { expect, test } from '@playwright/test';

test.setTimeout(120_000);

test('staff organise a real upload, link a Topic, and download the original bytes', async ({ page }) => {
  const folderName = `Lesson folder ${randomUUID().slice(0, 8)}`;
  const fileName = 'Function planning notes.txt';
  const bytes = Buffer.from('Review the graph and identify the domain.\n');
  await page.goto('/login', { waitUntil: 'domcontentloaded' });
  await page.getByLabel('Email').fill('admin@altitutor.test');
  await page.getByPlaceholder('Enter your password').fill('test-password');
  await page.getByRole('button', { name: 'Sign In' }).click();
  await expect(page).toHaveURL(/\/dashboard(?:\?|$)/, { timeout: 30_000 });

  await page.goto('/files', { waitUntil: 'domcontentloaded' });
  await expect(page.getByRole('list', { name: 'Files list', exact: true })).toBeVisible({ timeout: 20_000 });
  await page.getByRole('button', { name: 'New folder', exact: true }).click();
  await page.getByRole('dialog').getByRole('textbox', { name: 'Folder name' }).fill(folderName);
  await page.getByRole('dialog').getByRole('button', { name: 'Create folder' }).click();

  const folder = page.getByRole('link', { name: folderName, exact: true });
  await expect(folder).toBeVisible();
  await page.getByRole('button', { name: `Expand ${folderName}` }).click();
  await expect(page.getByText('This folder is empty.')).toBeVisible();
  await expect(page).toHaveURL(/\/files$/);
  await folder.click();
  await expect(page).toHaveURL(/\/files\/folders\//);
  await expect(page.getByRole('navigation', { name: 'Breadcrumb' }).getByText(folderName)).toBeVisible();

  await page.locator('input[type=file][aria-label="Upload files"]').setInputFiles({
    name: fileName, mimeType: 'text/plain', buffer: bytes,
  });
  const item = page.getByRole('button', { name: new RegExp(fileName) });
  await expect(item).toBeVisible({ timeout: 20_000 });
  await item.click();
  await expect(page.getByRole('region', { name: 'File preview' })).toBeVisible({ timeout: 30_000 });
  await expect(page).toHaveURL(/\/files\/items\//, { timeout: 15_000 });
  const details = page.getByRole('complementary', { name: 'File properties' });
  await expect(details.getByText('Internal', { exact: true })).toBeVisible();
  await expect(details.getByRole('combobox', { name: 'Select topic' })).toHaveCount(0);
  await details.getByRole('combobox', { name: 'Select subject' }).click();
  await page.getByPlaceholder('Search subjects...').fill('Mathematical Methods');
  await page.getByRole('option', { name: /Mathematical Methods/ }).first().click();
  await details.getByRole('combobox', { name: 'Select topic' }).click();
  await page.getByRole('option', { name: /Functions and Graphs/ }).click();
  await expect(details.getByRole('link', { name: /Functions and Graphs/ })).toHaveAttribute('href', /\/subjects\/.+\/topics\//);
  await expect(details.getByRole('link', { name: /Mathematical Methods|Methods/ })).toHaveAttribute('href', /\/subjects\//);
  await expect(details.getByText('Internal', { exact: true })).toBeVisible();
  await details.getByRole('button', { name: /Remove internal link/ }).click();
  await expect(details.getByText('No linked topics.')).toBeVisible();

  const downloadEvent = page.waitForEvent('download');
  await page.getByRole('link', { name: 'Download file', exact: true }).click();
  const download = await downloadEvent;
  expect(download.suggestedFilename()).toBe(fileName);
  const storedPath = await download.path();
  expect(createHash('sha256').update(await readFile(storedPath)).digest('hex'))
    .toBe(createHash('sha256').update(bytes).digest('hex'));
});
