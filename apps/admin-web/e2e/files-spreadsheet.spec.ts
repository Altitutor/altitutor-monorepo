import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { expect, test, type Locator, type Page } from '@playwright/test';

test.setTimeout(150_000);

async function signInAsAdmin(page: Page, email = 'admin@altitutor.test') {
  await page.goto('/login', { waitUntil: 'domcontentloaded' });
  await page.getByLabel('Email', { exact: true }).fill(email);
  await page.getByPlaceholder('Enter your password').fill('test-password');
  await page.getByRole('button', { name: 'Sign In', exact: true }).click();
  await expect(page).toHaveURL(/\/dashboard(?:\?|$)/, { timeout: 30_000 });
}

function workbookCell(page: Page, address: string, sheet = 'Sheet 1') {
  return page.getByRole('grid', { name: sheet, exact: true })
    .getByRole('gridcell', { name: new RegExp('^' + address + '(?::|$)') });
}

async function editWorkbookCell(page: Page, address: string, value: string, options: { sheet?: string; key?: string } = {}) {
  await workbookCell(page, address, options.sheet).dblclick();
  const editor = page.getByRole('textbox', { name: 'Edit ' + address, exact: true });
  await editor.fill(value);
  await editor.press(options.key ?? 'Enter');
}

async function dragCells(page: Page, from: Locator, to: Locator) {
  const start = await from.boundingBox();
  const end = await to.boundingBox();
  if (!start || !end) throw new Error('Workbook cells must be visible to drag.');
  await page.mouse.move(start.x + start.width / 2, start.y + start.height / 2);
  await page.mouse.down();
  await page.mouse.move(end.x + end.width / 2, end.y + end.height / 2, { steps: 5 });
  await page.mouse.up();
}

test('staff create and reopen a spreadsheet, edit formulas together, and insert rows and columns', async ({ page, browser, baseURL }) => {
  const originalTitle = 'Workbook ' + randomUUID().slice(0, 8);
  const title = originalTitle + ' renamed';
  await signInAsAdmin(page);
  await page.goto('/files', { waitUntil: 'domcontentloaded' });
  await page.getByRole('button', { name: 'Create', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Create spreadsheet', exact: true }).click();
  const create = page.getByRole('dialog', { name: 'New spreadsheet', exact: true });
  await create.getByRole('textbox', { name: 'Spreadsheet name', exact: true }).fill(originalTitle);
  const created = page.waitForResponse((response) =>
    new URL(response.url()).pathname === '/api/workbooks' && response.request().method() === 'POST');
  await create.getByRole('button', { name: 'Create spreadsheet', exact: true }).click();
  expect((await created).status()).toBe(201);
  await expect(page).toHaveURL(/\/files\/workbooks\/[\da-f-]+(?:\?.*)?$/i);
  const workbookUrl = page.url();

  const header = page.locator('[data-admin-page-header]');
  const breadcrumb = page.getByRole('navigation', { name: 'Breadcrumb', exact: true });
  await expect(breadcrumb).toHaveCount(1);
  await expect(breadcrumb.getByText(originalTitle, { exact: true })).toBeVisible();
  await header.getByRole('button', { name: 'Workbook actions', exact: true }).click();
  await expect(page.getByRole('menuitem', { name: 'Import CSV', exact: true })).toBeVisible();
  await expect(page.getByRole('menuitem', { name: 'Export CSV', exact: true })).toBeVisible();
  await expect(page.getByRole('menuitem', { name: 'Copy link', exact: true })).toBeVisible();
  await page.keyboard.press('Escape');

  const sidebar = header.getByRole('button', { name: 'Right sidebar', exact: true });
  const properties = page.getByRole('complementary', { name: 'Properties', exact: true });
  await expect(sidebar).toHaveAttribute('aria-expanded', 'false');
  await expect(properties).toHaveCount(0);
  await sidebar.click();
  await expect(properties.getByText('Spreadsheet', { exact: true })).toBeVisible();
  await properties.getByRole('button', { name: 'Edit workbook name' }).click();
  const inlineName = properties.getByRole('textbox', { name: 'Workbook name' });
  await expect(inlineName).toHaveValue(originalTitle);
  await inlineName.fill(title);
  await inlineName.press('Enter');
  await expect(breadcrumb.getByText(title, { exact: true })).toBeVisible();
  await sidebar.click();
  await expect(properties).toHaveCount(0);

  await workbookCell(page, 'A1').dblclick();
  await page.getByRole('textbox', { name: 'Edit A1', exact: true }).fill('12');
  await workbookCell(page, 'B1').click();
  await expect(workbookCell(page, 'B1')).toHaveAttribute('aria-selected', 'true');
  await expect(workbookCell(page, 'A1')).toHaveText('12');
  await editWorkbookCell(page, 'B1', '8');
  await expect(workbookCell(page, 'B1')).toHaveText('8');
  await expect(workbookCell(page, 'B2')).toHaveAttribute('aria-selected', 'true');

  const grid = page.getByRole('grid', { name: 'Sheet 1', exact: true });
  await editWorkbookCell(page, 'A4', 'Right', { key: 'Tab' });
  await expect(workbookCell(page, 'B4')).toHaveAttribute('aria-selected', 'true');
  await expect(workbookCell(page, 'A4')).toHaveText('Right');
  await expect(header.getByRole('status', { name: 'Saved', exact: true })).toBeVisible();
  await editWorkbookCell(page, 'B4', 'Left', { key: 'Shift+Tab' });
  await expect(workbookCell(page, 'A4')).toHaveAttribute('aria-selected', 'true');
  await expect(workbookCell(page, 'B4')).toHaveText('Left');
  await expect(header.getByRole('status', { name: 'Saved', exact: true })).toBeVisible();
  await editWorkbookCell(page, 'A4', 'Up', { key: 'Shift+Enter' });
  await expect(workbookCell(page, 'A3')).toHaveAttribute('aria-selected', 'true');
  await expect(workbookCell(page, 'A4')).toHaveText('Up');
  await expect(header.getByRole('status', { name: 'Saved', exact: true })).toBeVisible();
  await editWorkbookCell(page, 'A1', '12', { key: 'Shift+Tab' });
  await expect(workbookCell(page, 'A1')).toHaveAttribute('aria-selected', 'true');
  await expect(grid).toBeFocused();
  await grid.press('Tab');
  const sheetNavigation = page.getByRole('navigation', { name: 'Workbook sheets' });
  await expect(sheetNavigation.getByRole('button', { name: 'Sheet 1', exact: true })).toBeFocused();

  await dragCells(page, workbookCell(page, 'B2'), workbookCell(page, 'A1'));
  for (const address of ['A1', 'B1', 'A2', 'B2']) {
    await expect(workbookCell(page, address)).toHaveAttribute('aria-selected', 'true');
  }
  const copied = await grid.evaluate((element) => {
    const clipboardData = new DataTransfer();
    element.dispatchEvent(new ClipboardEvent('copy', { bubbles: true, clipboardData }));
    return clipboardData.getData('text/plain');
  });
  expect(copied).toBe('12\t8\n\t');
  await workbookCell(page, 'A1').click();
  await page.keyboard.press('Shift+ArrowRight');
  await expect(workbookCell(page, 'B1')).toHaveAttribute('aria-selected', 'true');
  await expect(workbookCell(page, 'B2')).toHaveAttribute('aria-selected', 'false');

  await page.keyboard.press('Shift+End');
  const rightEdge = workbookCell(page, 'Z1');
  await expect(rightEdge).toHaveAttribute('aria-selected', 'true');
  await expect(grid).toHaveAttribute('aria-activedescendant', await rightEdge.getAttribute('id') ?? '');
  await page.keyboard.press('Home');

  await grid.getByRole('columnheader', { name: 'B', exact: true }).click();
  await expect(workbookCell(page, 'B7')).toHaveAttribute('aria-selected', 'true');
  await expect(grid.getByRole('columnheader', { name: 'B', exact: true })).toHaveAttribute('aria-selected', 'true');
  await grid.getByRole('rowheader', { name: '4', exact: true }).click();
  await expect(workbookCell(page, 'E4')).toHaveAttribute('aria-selected', 'true');
  await expect(grid.getByRole('rowheader', { name: '4', exact: true })).toHaveAttribute('aria-selected', 'true');

  await workbookCell(page, 'E4').dblclick();
  const suggestionInput = page.getByLabel('Edit E4', { exact: true });
  await suggestionInput.fill('=SU');
  const sumSuggestion = page.getByRole('listbox', { name: 'Formula suggestions' }).getByRole('option', { name: 'SUM', exact: true });
  await expect(sumSuggestion).toBeVisible();
  await sumSuggestion.hover();
  await expect(page.getByRole('tooltip')).toContainText('SUM(number1, [number2], …)');
  await expect(page.getByRole('tooltip')).toContainText('Adds numbers');
  await suggestionInput.press('Tab');
  await expect(suggestionInput).toHaveValue('=SUM(');
  await suggestionInput.fill('=SUM(1,1)');
  await suggestionInput.press('Enter');
  await expect(workbookCell(page, 'E4')).toHaveText('2');
  await expect(header.getByRole('status', { name: 'Saved', exact: true })).toBeVisible();
  await editWorkbookCell(page, 'E4', '2');
  await expect(header.getByRole('status', { name: 'Saved', exact: true })).toBeVisible();
  await editWorkbookCell(page, 'E5', '4');
  await expect(workbookCell(page, 'E5')).toHaveText('4');
  await dragCells(page, workbookCell(page, 'E4'), workbookCell(page, 'E5'));
  await dragCells(page, workbookCell(page, 'E5').getByRole('button', { name: 'Fill handle' }), workbookCell(page, 'E7'));
  await expect(workbookCell(page, 'E7')).toHaveText('8');
  await grid.getByRole('rowheader', { name: '6', exact: true }).click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Delete row', exact: true }).click();
  await page.getByRole('dialog', { name: 'Delete row' }).getByRole('button', { name: 'Delete row' }).click();
  await expect(workbookCell(page, 'E6')).toHaveText('8');
  await expect(header.getByRole('status', { name: 'Saved', exact: true })).toBeVisible();

  const firstCell = workbookCell(page, 'A1');
  const start = await firstCell.boundingBox();
  const viewport = await grid.boundingBox();
  if (!start || !viewport) throw new Error('Workbook grid must be visible for edge selection.');
  const x = start.x + start.width / 2;
  await page.mouse.move(x, start.y + start.height / 2);
  await page.mouse.down();
  await page.mouse.move(x, viewport.y + viewport.height - 8, { steps: 5 });
  await expect.poll(() => grid.evaluate((element) => element.scrollTop)).toBeGreaterThan(0);
  await page.mouse.up();
  const coordinate = page.getByRole('textbox', { name: 'Cell address', exact: true });
  await coordinate.fill('A1');
  await coordinate.press('Enter');

  const formula = page.getByRole('textbox', { name: 'Formula or value', exact: true });
  await workbookCell(page, 'C1').click();
  await formula.fill('=SUM(');
  await dragCells(page, workbookCell(page, 'B1'), workbookCell(page, 'A1'));
  await expect(formula).toHaveValue('=SUM(A1:B1');
  await expect(formula).toBeFocused();
  await expect(workbookCell(page, 'C1')).toHaveAttribute('aria-selected', 'true');
  await formula.press('End');
  await formula.press(')');
  await formula.press('Enter');
  await expect(workbookCell(page, 'C2')).toHaveAttribute('aria-selected', 'true');
  await expect(workbookCell(page, 'C1')).toHaveText('20', { timeout: 15_000 });
  await expect(header.getByRole('status', { name: 'Saved', exact: true })).toBeVisible();

  await workbookCell(page, 'D1').dblclick();
  const inlineFormula = page.getByRole('textbox', { name: 'Edit D1', exact: true });
  await inlineFormula.fill('=SUM(');
  const referenceStart = await workbookCell(page, 'A1').boundingBox();
  const referenceViewport = await grid.boundingBox();
  if (!referenceStart || !referenceViewport) throw new Error('Workbook grid must be visible to pick a formula range.');
  const referenceX = referenceStart.x + referenceStart.width / 2;
  await page.mouse.move(referenceX, referenceStart.y + referenceStart.height / 2);
  await page.mouse.down();
  try {
    await page.mouse.move(referenceX, referenceViewport.y + referenceViewport.height - 8, { steps: 5 });
    await expect.poll(() => grid.evaluate((element) => element.scrollTop)).toBeGreaterThan(referenceStart.height * 8);
    await expect(formula).toHaveValue(/^=SUM\(A1:A[1-9]\d+$/);
    await expect(formula).toBeFocused();
  } finally {
    await page.mouse.up();
  }
  await expect(inlineFormula).toHaveCount(0);
  await formula.press('End');
  await formula.press(')');
  await formula.press('Enter');
  await expect(workbookCell(page, 'D2')).toHaveAttribute('aria-selected', 'true');
  await expect(workbookCell(page, 'D1')).toHaveText('12', { timeout: 15_000 });
  await expect(header.getByRole('status', { name: 'Saved', exact: true })).toBeVisible();

  const peerContext = await browser.newContext({ baseURL });
  try {
    const peer = await peerContext.newPage();
    await signInAsAdmin(peer, 'jane.smith@altitutor.test');
    await peer.goto(workbookUrl, { waitUntil: 'domcontentloaded' });
    await expect(workbookCell(peer, 'C1')).toHaveText('20', { timeout: 15_000 });
    await editWorkbookCell(page, 'B1', '13');
    await expect(workbookCell(peer, 'B1')).toHaveText('13', { timeout: 10_000 });
    await expect(workbookCell(peer, 'C1')).toHaveText('25', { timeout: 10_000 });
  } finally {
    await peerContext.close();
  }

  const rows = Number(await grid.getAttribute('aria-rowcount'));
  const columns = Number(await grid.getAttribute('aria-colcount'));
  await grid.getByRole('rowheader', { name: '1', exact: true }).click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Insert row above', exact: true }).click();
  await expect(grid).toHaveAttribute('aria-rowcount', String(rows + 1));
  await expect(workbookCell(page, 'C2')).toHaveText('25', { timeout: 15_000 });
  await grid.getByRole('columnheader', { name: 'A', exact: true }).click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Insert column left', exact: true }).click();
  await expect(grid).toHaveAttribute('aria-colcount', String(columns + 1));
  await expect(workbookCell(page, 'B2')).toHaveText('12');
  await expect(workbookCell(page, 'D2')).toHaveText('25', { timeout: 15_000 });

  await page.getByRole('button', { name: 'Add sheet', exact: true }).click();
  await editWorkbookCell(page, 'A1', 'Planning', { sheet: 'Sheet 2' });
  await expect(workbookCell(page, 'A1', 'Sheet 2')).toHaveText('Planning');
  await expect(header.getByRole('status', { name: 'Saved', exact: true })).toBeVisible();

  await breadcrumb.getByRole('link', { name: 'Files', exact: true }).click();
  await page.getByRole('list', { name: 'Files list', exact: true }).getByText(title, { exact: true }).click();
  await expect(page).toHaveURL(workbookUrl);
  await page.getByRole('button', { name: 'Sheet 1', exact: true }).click();
  await expect(grid).toHaveAttribute('aria-rowcount', String(rows + 1));
  await expect(grid).toHaveAttribute('aria-colcount', String(columns + 1));
  await expect(workbookCell(page, 'D2')).toHaveText('25', { timeout: 15_000 });
  await page.getByRole('button', { name: 'Sheet 2', exact: true }).click();
  await expect(workbookCell(page, 'A1', 'Sheet 2')).toHaveText('Planning');

  await header.getByRole('button', { name: 'Workbook actions', exact: true }).click();
  const download = page.waitForEvent('download');
  await page.getByRole('menuitem', { name: 'Download Excel (.xlsx)', exact: true }).click();
  const excel = await download;
  expect(excel.suggestedFilename()).toBe(`${title}.xlsx`);
  expect((await readFile(await excel.path())).subarray(0, 4).toString('hex')).toBe('504b0304');

  await workbookCell(page, 'B1', 'Sheet 2').dblclick();
  const inline = page.getByRole('textbox', { name: 'Edit B1', exact: true });
  await inline.fill('=');
  await expect(inline).toHaveAccessibleDescription(/Alt\+Page Up/);
  await inline.press('Alt+PageUp');
  const sourceSheet = page.getByRole('button', { name: 'Sheet 1', exact: true });
  await expect(sourceSheet).toHaveAttribute('aria-pressed', 'true');
  await expect(formula).toBeFocused();
  await expect(formula).toHaveValue('=');
  await formula.press('Alt+ArrowDown');
  for (let column = 0; column < 3; column += 1) await formula.press('Alt+ArrowRight');
  await expect(formula).toHaveValue("='Sheet 1'!D2");
  await formula.press('Enter');
  await expect(workbookCell(page, 'B2', 'Sheet 2')).toHaveAttribute('aria-selected', 'true');
  await expect(workbookCell(page, 'B1', 'Sheet 2')).toHaveText('25');
  await page.getByRole('button', { name: 'Sheet 1', exact: true }).click();
  await sourceSheet.click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Rename sheet', exact: true }).click();
  const rename = page.getByRole('dialog', { name: 'Rename sheet', exact: true });
  await rename.getByRole('textbox', { name: 'Sheet name', exact: true }).fill('Source Data');
  await rename.getByRole('button', { name: 'Save name', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Source Data', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Sheet 2', exact: true }).click();
  await expect(workbookCell(page, 'B1', 'Sheet 2')).toHaveText('25');
  await workbookCell(page, 'B1', 'Sheet 2').click();
  await expect(page.getByRole('textbox', { name: 'Formula or value', exact: true })).toHaveValue("='Source Data'!D2");
});

test('workbook formatting persists, Find selects cells, and menus stay anchored', async ({ page }) => {
  await signInAsAdmin(page);
  const id = randomUUID();
  const response = await page.request.post('/api/workbooks', {
    data: { id, title: 'Formatting ' + id.slice(0, 8), folderId: null },
  });
  expect(response.status()).toBe(201);
  await page.goto('/files/workbooks/' + id, { waitUntil: 'domcontentloaded' });
  const status = page.getByRole('status', { name: 'Saved', exact: true });
  const toolbar = page.getByRole('toolbar', { name: 'Spreadsheet tools' });
  const cell = workbookCell(page, 'A1');
  await editWorkbookCell(page, 'A1', '0.125');
  await expect(status).toBeVisible();
  await cell.click();
  const activeColumn = page.getByRole('columnheader', { name: 'A', exact: true });
  const activeRow = page.getByRole('rowheader', { name: '1', exact: true });
  const activeColumnColor = await activeColumn.evaluate((column) => getComputedStyle(column).backgroundColor);
  await expect(activeRow).toHaveCSS('background-color', activeColumnColor);
  await toolbar.getByRole('button', { name: 'Cell format', exact: true }).click();
  await page.getByRole('menuitemradio', { name: 'Percentage', exact: true }).click();
  await expect(cell).toHaveText('12.50%');
  await expect(status).toBeVisible();
  await toolbar.getByRole('button', { name: 'Cell fill', exact: true }).click();
  await page.getByRole('menuitemradio', { name: 'Yellow', exact: true }).click();
  await expect(cell).toHaveCSS('background-color', 'rgb(254, 240, 138)');
  await expect(status).toBeVisible();
  await toolbar.getByRole('button', { name: 'Bold', exact: true }).click();
  await expect(cell.locator('span')).toHaveCSS('font-weight', '700');
  await expect(status).toBeVisible();

  await toolbar.getByRole('button', { name: 'Find in sheet', exact: true }).click();
  await toolbar.getByRole('searchbox', { name: 'Find in sheet', exact: true }).fill('12.50%');
  await expect(cell).toHaveAttribute('aria-selected', 'true');
  await expect(toolbar.getByRole('status')).toHaveText('1 of 1');
  await toolbar.getByRole('searchbox').press('Escape');
  await expect(toolbar.getByRole('searchbox')).toHaveCount(0);
  await page.reload();
  await expect(cell).toHaveText('12.50%');
  await expect(cell).toHaveCSS('background-color', 'rgb(254, 240, 138)');
  await expect(cell.locator('span')).toHaveCSS('font-weight', '700');

  const bounds = await cell.boundingBox();
  if (!bounds) throw new Error('A1 must be visible to open its menu.');
  const point = { x: bounds.x + 12, y: bounds.y + 12 };
  await page.mouse.click(point.x, point.y, { button: 'right' });
  const menu = page.getByRole('menu', { name: 'Actions for cell', exact: true });
  await expect(menu.getByRole('menuitem', { name: 'Copy', exact: true })).toBeVisible();
  await expect.poll(async () => {
    const anchored = await menu.boundingBox();
    return anchored ? Math.max(Math.abs(anchored.x - point.x), Math.abs(anchored.y - point.y)) : Infinity;
  }).toBeLessThanOrEqual(1);
  await page.keyboard.press('Escape');

  const tabs = page.getByRole('navigation', { name: 'Workbook sheets' });
  const sheet = tabs.getByRole('button', { name: 'Sheet 1', exact: true });
  const add = tabs.getByRole('button', { name: 'Add sheet', exact: true });
  await expect(add).toBeVisible();
  const sheetLeft = (await sheet.boundingBox())?.x;
  const addLeft = (await add.boundingBox())?.x;
  expect(addLeft).toBeGreaterThan(sheetLeft ?? Infinity);
  await sheet.hover();
  const sheetActions = tabs.getByRole('button', { name: 'Actions for Sheet 1', exact: true });
  const triggerBounds = await sheetActions.boundingBox();
  if (!triggerBounds) throw new Error('Sheet actions must be visible.');
  await sheetActions.click();
  const sheetMenu = page.getByRole('menu', { name: 'Actions for Sheet 1', exact: true });
  await expect(sheetMenu.getByRole('menuitem', { name: 'Rename sheet', exact: true })).toBeVisible();
  await expect.poll(async () => {
    const above = await sheetMenu.boundingBox();
    return above ? above.y + above.height : Infinity;
  }).toBeLessThanOrEqual(triggerBounds.y + 1);
});
