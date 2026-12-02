import { randomUUID } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';

test.setTimeout(120_000);

async function signInAsAdmin(page: Page) {
  await page.goto('/login', { waitUntil: 'domcontentloaded' });
  await page.getByLabel('Email', { exact: true }).fill('admin@altitutor.test');
  await page.getByPlaceholder('Enter your password').fill('test-password');
  await page.getByRole('button', { name: 'Sign In', exact: true }).click();
  await expect(page).toHaveURL(/\/dashboard(?:\?|$)/, { timeout: 30_000 });
}

function workbookCell(page: Page, address: string, sheet = 'Sheet 1') {
  return page.getByRole('grid', { name: sheet, exact: true })
    .getByRole('gridcell', { name: new RegExp('^' + address + '(?::|$)') });
}

async function editWorkbookCell(page: Page, address: string, value: string, sheet?: string) {
  await workbookCell(page, address, sheet).dblclick();
  const editor = page.getByRole('textbox', { name: 'Edit ' + address, exact: true });
  await editor.fill(value);
  await editor.press('Enter');
}

test('staff create and reopen a spreadsheet, edit formulas together, and insert rows and columns', async ({ page, browser, baseURL }) => {
  const title = 'Workbook ' + randomUUID().slice(0, 8);
  await signInAsAdmin(page);
  await page.goto('/files', { waitUntil: 'domcontentloaded' });
  await page.getByRole('button', { name: 'Create spreadsheet', exact: true }).click();
  const create = page.getByRole('dialog', { name: 'New spreadsheet', exact: true });
  await create.getByRole('textbox', { name: 'Spreadsheet name', exact: true }).fill(title);
  await create.getByRole('button', { name: 'Create spreadsheet', exact: true }).click();
  await expect(page).toHaveURL(/\/files\/workbooks\/[\da-f-]+(?:\?.*)?$/i);
  const workbookUrl = page.url();

  const header = page.locator('[data-admin-page-header]');
  const breadcrumb = page.getByRole('navigation', { name: 'Breadcrumb', exact: true });
  await expect(breadcrumb).toHaveCount(1);
  await expect(breadcrumb.getByText(title, { exact: true })).toBeVisible();
  await expect(page.locator('[data-admin-main]').getByText(title, { exact: true })).toHaveCount(1);
  await header.getByRole('button', { name: 'Workbook actions', exact: true }).click();
  await expect(page.getByRole('menuitem', { name: 'Rename workbook', exact: true })).toBeVisible();
  await page.keyboard.press('Escape');

  await editWorkbookCell(page, 'A1', '12');
  await expect(workbookCell(page, 'A1')).toHaveText('12');
  await editWorkbookCell(page, 'B1', '8');
  await expect(workbookCell(page, 'B1')).toHaveText('8');
  await workbookCell(page, 'C1').click();
  await page.getByRole('textbox', { name: 'Formula or value', exact: true }).fill('=SUM(A1:B1)');
  await page.getByRole('button', { name: 'Apply cell value', exact: true }).click();
  await expect(workbookCell(page, 'C1')).toHaveText('20', { timeout: 15_000 });
  await expect(header.getByText('Saved', { exact: true })).toBeVisible();

  const peerContext = await browser.newContext({ baseURL });
  try {
    const peer = await peerContext.newPage();
    await signInAsAdmin(peer);
    await peer.goto(workbookUrl, { waitUntil: 'domcontentloaded' });
    await expect(workbookCell(peer, 'C1')).toHaveText('20', { timeout: 15_000 });
    await editWorkbookCell(page, 'B1', '13');
    await expect(workbookCell(peer, 'B1')).toHaveText('13', { timeout: 10_000 });
    await expect(workbookCell(peer, 'C1')).toHaveText('25', { timeout: 10_000 });
  } finally {
    await peerContext.close();
  }

  const grid = page.getByRole('grid', { name: 'Sheet 1', exact: true });
  const rows = Number(await grid.getAttribute('aria-rowcount'));
  const columns = Number(await grid.getAttribute('aria-colcount'));
  await workbookCell(page, 'A1').click();
  await page.getByRole('button', { name: 'Insert row above', exact: true }).click();
  await expect(grid).toHaveAttribute('aria-rowcount', String(rows + 1));
  await expect(workbookCell(page, 'C2')).toHaveText('25', { timeout: 15_000 });
  await workbookCell(page, 'A2').click();
  await page.getByRole('button', { name: 'Insert column left', exact: true }).click();
  await expect(grid).toHaveAttribute('aria-colcount', String(columns + 1));
  await expect(workbookCell(page, 'B2')).toHaveText('12');
  await expect(workbookCell(page, 'D2')).toHaveText('25', { timeout: 15_000 });

  await page.getByRole('button', { name: 'Add sheet', exact: true }).click();
  await editWorkbookCell(page, 'A1', 'Planning', 'Sheet 2');
  await expect(workbookCell(page, 'A1', 'Sheet 2')).toHaveText('Planning');
  await expect(header.getByText('Saved', { exact: true })).toBeVisible();

  await breadcrumb.getByRole('link', { name: 'Files', exact: true }).click();
  await page.getByRole('button', { name: title, exact: false }).click();
  await expect(page).toHaveURL(workbookUrl);
  await page.getByRole('button', { name: 'Sheet 1', exact: true }).click();
  await expect(grid).toHaveAttribute('aria-rowcount', String(rows + 1));
  await expect(grid).toHaveAttribute('aria-colcount', String(columns + 1));
  await expect(workbookCell(page, 'D2')).toHaveText('25', { timeout: 15_000 });
  await page.getByRole('button', { name: 'Sheet 2', exact: true }).click();
  await expect(workbookCell(page, 'A1', 'Sheet 2')).toHaveText('Planning');
});
