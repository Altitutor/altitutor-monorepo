import { createHash, randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { expect, test, type Locator, type Page } from '@playwright/test';

test.setTimeout(120_000);

function onePagePdf() {
  const stream = 'BT /F1 18 Tf 72 720 Td (Altitutor Files print check) Tj ET';
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 5 0 R >> >> /Contents 4 0 R >>',
    `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ];
  let source = '%PDF-1.4\n';
  const offsets = objects.map((object, index) => {
    const offset = source.length;
    source += `${index + 1} 0 obj\n${object}\nendobj\n`;
    return offset;
  });
  const xref = source.length;
  source += `xref\n0 ${offsets.length + 1}\n0000000000 65535 f \n`;
  for (const offset of offsets) source += `${String(offset).padStart(10, '0')} 00000 n \n`;
  return Buffer.from(source + `trailer\n<< /Size ${offsets.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`);
}

async function signIn(page: Page) {
  await page.goto('/login', { waitUntil: 'domcontentloaded' });
  await page.getByLabel('Email').fill('admin@altitutor.test');
  await page.getByPlaceholder('Enter your password').fill('test-password');
  await page.getByRole('button', { name: 'Sign In' }).click();
  await expect(page).toHaveURL(/\/dashboard(?:\?|$)/, { timeout: 30_000 });
}

async function createFolder(page: Page, name: string) {
  await page.getByRole('button', { name: 'New', exact: true }).click();
  await page.getByRole('menuitem', { name: 'New folder', exact: true }).click();
  await page.getByRole('dialog').getByRole('textbox', { name: 'Folder name' }).fill(name);
  await page.getByRole('dialog').getByRole('button', { name: 'Create folder' }).click();
}

async function moveViaDrag(page: Page, source: Locator, destination: Locator) {
  const dataTransfer = await page.evaluateHandle(() => new DataTransfer());
  try {
    await source.dispatchEvent('dragstart', { dataTransfer });
    await destination.dispatchEvent('dragover', { dataTransfer });
    await expect(destination).toHaveAttribute('data-drop-active', 'true');
    await destination.dispatchEvent('drop', { dataTransfer });
    await expect(destination.and(page.locator('[data-drop-active=true]'))).toHaveCount(0);
  } finally {
    await dataTransfer.dispose();
  }
}

test('staff organise a real upload, link a Topic, and download the original bytes', async ({ page }) => {
  const folderName = `Lesson folder ${randomUUID().slice(0, 8)}`;
  const fileName = 'Function planning notes.txt';
  const bytes = Buffer.from('Review the graph and identify the domain.\n');
  await signIn(page);
  await page.goto('/files', { waitUntil: 'domcontentloaded' });
  await expect(page.getByRole('list', { name: 'Files list', exact: true })).toBeVisible({ timeout: 20_000 });
  await page.getByRole('button', { name: 'Display options', exact: true }).click();
  await page.getByRole('button', { name: 'Grid', exact: true }).click();
  await expect(page.getByRole('list', { name: 'Files grid', exact: true })).toBeVisible();
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Display options', exact: true }).click();
  await page.getByRole('button', { name: 'List', exact: true }).click();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('list', { name: 'Files list', exact: true })).toBeVisible();
  await createFolder(page, folderName);

  const folder = page.getByRole('link', { name: folderName, exact: true });
  await expect(folder).toBeVisible();
  await page.getByRole('button', { name: `Expand ${folderName}` }).click();
  await expect(page.getByText('This folder is empty.')).toBeVisible();
  await expect(page).toHaveURL(/\/files$/);
  await folder.click();
  await expect(page).toHaveURL(/\/files\/folders\//);
  const folderUrl = page.url();
  await expect(page.getByRole('navigation', { name: 'Breadcrumb' }).getByText(folderName)).toBeVisible();

  await page.locator('input[type=file][aria-label="Upload files"]').setInputFiles({
    name: fileName, mimeType: 'text/plain', buffer: bytes,
  });
  const item = page.getByRole('button', { name: fileName, exact: true });
  await expect(item).toBeVisible({ timeout: 20_000 });
  await item.click();
  const preview = page.getByRole('dialog', { name: fileName, exact: true });
  await expect(preview.getByRole('region', { name: 'File preview' })).toBeVisible({ timeout: 30_000 });
  await expect(page).toHaveURL(/\/files\/folders\/[^?]+\?preview=/, { timeout: 15_000 });
  const fileId = new URL(page.url()).searchParams.get('preview');
  expect(fileId).toBeTruthy();
  const details = page.getByRole('complementary', { name: 'File properties' });
  await expect(details.getByText('Internal', { exact: true })).toBeVisible();
  await expect(details.getByRole('combobox', { name: 'Select topic' })).toHaveCount(0);
  await details.getByRole('combobox', { name: 'Select subject' }).click();
  await page.getByPlaceholder('Search subjects...').fill('Mathematical Methods');
  await page.getByRole('option', { name: /Mathematical Methods/ }).first().click();
  await details.getByRole('combobox', { name: 'Select topic' }).click();
  await page.getByRole('option', { name: /Functions and Graphs/ }).click();
  await expect(details.getByRole('link', { name: /Functions and Graphs/ })).toHaveAttribute('href', /\/subjects\/.+\/topics\//);
  await expect(details.getByRole('link', { name: /Open linked Subject/ })).toHaveAttribute('href', /\/subjects\//);
  await expect(details.getByText('Internal', { exact: true })).toBeVisible();
  await details.getByRole('button', { name: /Remove internal link/ }).click();
  await expect(details.getByText('No linked topics.')).toBeVisible();

  const downloadEvent = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Download file', exact: true }).click();
  const download = await downloadEvent;
  expect(download.suggestedFilename()).toBe(fileName);
  const storedPath = await download.path();
  expect(createHash('sha256').update(await readFile(storedPath)).digest('hex'))
    .toBe(createHash('sha256').update(bytes).digest('hex'));

  await page.goBack();
  await expect(preview).toHaveCount(0);
  await expect(page).toHaveURL(folderUrl);
  await page.goto(`/files/items/${fileId}`, { waitUntil: 'domcontentloaded' });
  await expect(preview).toBeVisible({ timeout: 30_000 });
  await preview.getByRole('button', { name: 'Close file preview' }).click();
  await expect(page).toHaveURL(folderUrl);

  const pdfName = 'Office Print browser check.pdf';
  await page.locator('input[type=file][aria-label="Upload files"]').setInputFiles({
    name: pdfName, mimeType: 'application/pdf', buffer: onePagePdf(),
  });
  await page.getByRole('button', { name: pdfName, exact: true }).click();
  await expect(page.locator('iframe[title="Preview of Office Print browser check.pdf"]')).toBeVisible({ timeout: 30_000 });
  await page.getByRole('button', { name: 'File actions', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Office Print', exact: true }).click();
  await expect(page.getByRole('dialog', { name: 'Print to office', exact: true })).toBeVisible();
});

test('staff use card actions, move files and folders, and undo a move', async ({ page }) => {
  const suffix = randomUUID().slice(0, 8);
  const sourceFolder = `Source ${suffix}`;
  const targetFolder = `Destination ${suffix}`;
  const filename = `Long ${suffix} ${'W'.repeat(165)}.txt`;
  await signIn(page);
  await page.goto('/files', { waitUntil: 'domcontentloaded' });
  await createFolder(page, sourceFolder);
  await createFolder(page, targetFolder);
  await page.locator('input[type=file][aria-label="Upload files"]').setInputFiles({
    name: filename, mimeType: 'text/plain', buffer: Buffer.from('Files organisation test'),
  });
  const file = page.getByRole('button', { name: filename, exact: true });
  const source = page.getByRole('link', { name: sourceFolder, exact: true });
  const target = page.getByRole('link', { name: targetFolder, exact: true });

  await page.getByRole('button', { name: 'Display options', exact: true }).click();
  await page.getByRole('button', { name: 'Grid', exact: true }).click();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('list', { name: 'Files grid', exact: true })).toBeVisible();
  const label = file.getByText(filename, { exact: true });
  await expect(label).toHaveAttribute('title', filename);
  await expect(label).toHaveCSS('text-overflow', 'ellipsis');
  await expect.poll(() => label.evaluate((element) => element.scrollWidth > element.clientWidth)).toBe(true);

  const actions = page.getByRole('button', { name: `Actions for ${filename}`, exact: true });
  const contextMenu = page.locator('[data-files-row-context-menu]').and(page.getByRole('menu', {
    name: `Actions for ${filename}`, exact: true,
  }));
  await file.click({ button: 'right' });
  await expect(contextMenu.getByRole('menuitem', { name: 'Preview file', exact: true })).toBeVisible();
  await expect(actions).toHaveAttribute('aria-expanded', 'false');
  await page.keyboard.press('Escape');
  await expect(contextMenu).toHaveCount(0);
  await file.press('Shift+F10');
  await expect(contextMenu.getByRole('menuitem', { name: 'Move to folder', exact: true })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(contextMenu).toHaveCount(0);
  await expect(file).toBeFocused();
  await actions.click();
  await expect(actions).toHaveAttribute('aria-expanded', 'true');
  await expect(page.getByRole('menuitem', { name: 'Move to folder', exact: true })).toBeVisible();
  await page.keyboard.press('Escape');

  await moveViaDrag(page, source, target.locator('..'));
  await expect(source).toHaveCount(0);
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect(source).toBeVisible();

  await moveViaDrag(page, file, target.locator('..'));
  await expect(file).toHaveCount(0);
  await target.click();
  await expect(file).toBeVisible();
  await moveViaDrag(page, file, page.getByLabel('Drop in Files root'));
  await expect(file).toHaveCount(0);
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect(file).toBeVisible();
});
