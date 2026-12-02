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

function cellButton(page: Page, column: string, record: number) {
  return page.getByRole('button', { name: 'Edit ' + column + ', record ' + record, exact: true });
}

async function enterRecordName(page: Page, record: number, value: string) {
  await cellButton(page, 'Name', record).click();
  const input = page.getByRole('textbox', { name: 'Name, record ' + record, exact: true });
  await input.fill(value);
  await input.press('Enter');
}

async function chooseOption(page: Page, label: string, option: string) {
  await page.getByRole('combobox', { name: label, exact: true }).click();
  await page.getByRole('option', { name: option, exact: true }).click();
}

async function chooseRecordStatus(page: Page, record: number, option: string) {
  await cellButton(page, 'Status', record).click();
  await page.getByRole('option', { name: option, exact: true }).click();
}

async function createColumn(page: Page, name: string, type: string, configure?: () => Promise<void>) {
  await page.getByRole('button', { name: 'Add column', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Add column', exact: true });
  await dialog.getByRole('textbox', { name: 'Column name', exact: true }).fill(name);
  await chooseOption(page, 'Column type', type);
  await configure?.();
  await dialog.getByRole('button', { name: 'Add column', exact: true }).click();
  await expect(page.getByRole('button', { name: name + ' column actions', exact: true })).toBeVisible();
}

async function createAlternateView(page: Page, name: string, layout: string, columnLabel: string, field: string) {
  await page.getByRole('button', { name: 'Add view', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Add view', exact: true });
  await dialog.getByRole('textbox', { name: 'View name', exact: true }).fill(name);
  await chooseOption(page, 'View layout', layout);
  await chooseOption(page, columnLabel, field);
  await dialog.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByRole('button', { name, exact: true })).toHaveAttribute('aria-pressed', 'true');
}

async function jumpToTimelineMonth(page: Page, date: string) {
  await page.getByRole('button', { name: 'Jump to month', exact: true }).click();
  const picker = page.getByRole('textbox', { name: 'Type a date', exact: true });
  await picker.fill(date);
  await picker.press('Enter');
}

test('staff create a database in Files, edit typed records together, and reopen a saved view', async ({ page, browser, baseURL }) => {
  const title = 'Database ' + randomUUID().slice(0, 8);
  await signInAsAdmin(page);
  await page.goto('/files', { waitUntil: 'domcontentloaded' });
  await page.getByRole('button', { name: 'New', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Create database', exact: true }).click();
  const create = page.getByRole('dialog', { name: 'New database', exact: true });
  await create.getByRole('textbox', { name: 'Database name', exact: true }).fill(title);
  await create.getByRole('button', { name: 'Create database', exact: true }).click();
  await expect(page).toHaveURL(/\/files\/databases\/[\da-f-]+(?:\?.*)?$/i);
  const databaseUrl = page.url();

  const header = page.locator('[data-admin-page-header]');
  const breadcrumb = page.getByRole('navigation', { name: 'Breadcrumb', exact: true });
  await expect(breadcrumb).toHaveCount(1);
  await expect(breadcrumb.getByText(title, { exact: true })).toBeVisible();
  await expect(page.locator('[data-admin-main]').getByText(title, { exact: true })).toHaveCount(1);
  await header.getByRole('button', { name: 'Database actions', exact: true }).click();
  await expect(page.getByRole('menuitem', { name: 'Rename', exact: true })).toBeVisible();
  await page.keyboard.press('Escape');
  const propertiesToggle = header.getByRole('button', { name: 'Right sidebar', exact: true });
  const properties = page.getByRole('complementary', { name: 'Properties', exact: true });
  await expect(propertiesToggle).toHaveAttribute('aria-expanded', 'false');
  await expect(properties).toHaveCount(0);
  await propertiesToggle.click();
  await expect(propertiesToggle).toHaveAttribute('aria-expanded', 'true');
  await expect(properties.getByText('Database', { exact: true })).toBeVisible();
  await propertiesToggle.click();
  await expect(properties).toHaveCount(0);

  await createColumn(page, 'Status', 'Single select', async () => {
    await page.getByRole('textbox', { name: 'Options, one per line', exact: true }).fill('New\nReviewing\nDone');
  });

  const addRecord = page.getByRole('button', { name: 'Add record', exact: true });
  await addRecord.click();
  await enterRecordName(page, 1, 'Alpine');
  await chooseRecordStatus(page, 1, 'New');
  await addRecord.click();
  await enterRecordName(page, 2, 'Bayside');
  await chooseRecordStatus(page, 2, 'Reviewing');
  await expect(header.getByText('Saved', { exact: true })).toBeVisible();

  const peerContext = await browser.newContext({ baseURL });
  try {
    const peer = await peerContext.newPage();
    await signInAsAdmin(peer);
    await peer.goto(databaseUrl, { waitUntil: 'domcontentloaded' });
    await expect(cellButton(peer, 'Name', 1)).toHaveText('Alpine');
    await expect(cellButton(peer, 'Status', 1)).toHaveText('New');
    await chooseRecordStatus(page, 1, 'Done');
    await expect(cellButton(peer, 'Status', 1)).toHaveText('Done', { timeout: 10_000 });
  } finally {
    await peerContext.close();
  }

  await page.getByRole('button', { name: 'Open record 1', exact: true }).click();
  const record = page.getByRole('dialog', { name: 'Record 1', exact: true });
  await expect(record.getByRole('button', { name: 'Edit Name', exact: true })).toHaveText('Alpine');
  await expect(record.getByRole('button', { name: 'Edit Status', exact: true })).toHaveText('Done');
  await record.getByRole('button', { name: 'Done', exact: true }).click();

  await page.getByRole('button', { name: 'Sort', exact: true }).click();
  const sort = page.getByRole('dialog', { name: 'Sort records', exact: true });
  await sort.getByRole('button', { name: 'Name', exact: true }).click();
  await sort.getByRole('button', { name: 'Descending', exact: true }).click();
  await page.keyboard.press('Escape');
  await expect(cellButton(page, 'Name', 1)).toHaveText('Bayside');

  await page.getByRole('button', { name: 'Search', exact: true }).click();
  const search = page.getByRole('textbox', { name: 'Search records', exact: true });
  await search.fill('alp');
  await expect(cellButton(page, 'Name', 1)).toHaveText('Alpine');
  await expect(page.getByRole('button', { name: 'Open record 2', exact: true })).toHaveCount(0);
  await search.clear();
  await search.press('Escape');
  await expect(cellButton(page, 'Name', 1)).toHaveText('Bayside');

  await page.getByRole('button', { name: 'Filter', exact: true }).click();
  await chooseOption(page, 'Filter column', 'Status');
  await chooseOption(page, 'Filter value', 'Done');
  await page.getByRole('button', { name: 'Apply', exact: true }).click();
  await expect(cellButton(page, 'Name', 1)).toHaveText('Alpine');
  await expect(page.getByRole('button', { name: 'Open record 2', exact: true })).toHaveCount(0);

  await page.getByRole('button', { name: 'Add view', exact: true }).click();
  const addView = page.getByRole('dialog', { name: 'Add view', exact: true });
  await addView.getByRole('textbox', { name: 'View name', exact: true }).fill('Completed records');
  await addView.getByRole('button', { name: 'Save', exact: true }).click();
  const savedView = page.getByRole('button', { name: 'Completed records', exact: true });
  await expect(savedView).toHaveAttribute('aria-pressed', 'true');
  await page.getByRole('button', { name: 'All records', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Open record 2', exact: true })).toBeVisible();

  await breadcrumb.getByRole('link', { name: 'Files', exact: true }).click();
  await page.getByRole('list', { name: 'Files list', exact: true }).getByText(title, { exact: true }).click();
  await expect(page).toHaveURL(databaseUrl);
  await savedView.click();
  await expect(cellButton(page, 'Name', 1)).toHaveText('Alpine');
  await expect(cellButton(page, 'Status', 1)).toHaveText('Done');
  await expect(page.getByRole('button', { name: 'Open record 2', exact: true })).toHaveCount(0);

  const allRecords = page.getByRole('button', { name: 'All records', exact: true });
  await allRecords.click();
  await createColumn(page, 'Quantity', 'Number');
  await createColumn(page, 'Twice', 'Formula', async () => {
    await chooseOption(page, 'Operation', 'Multiply (×)');
    await chooseOption(page, 'Left operand', 'Quantity');
    await page.getByRole('spinbutton', { name: 'Right operand constant', exact: true }).fill('2');
  });
  await cellButton(page, 'Quantity', 1).click();
  const quantity = page.getByRole('textbox', { name: 'Quantity, record 1', exact: true });
  await quantity.fill('3');
  await quantity.press('Enter');
  await expect(cellButton(page, 'Quantity', 1).locator('xpath=ancestor::tr')).toContainText('6');
  await expect(cellButton(page, 'Twice', 1)).toHaveCount(0);

  await createColumn(page, 'Due', 'Date');
  await cellButton(page, 'Due', 1).click();
  const date = page.getByRole('textbox', { name: 'Type a date', exact: true });
  await date.fill('17 April 2027');
  await date.press('Enter');
  await expect(cellButton(page, 'Due', 1)).toHaveText('2027-04-17');
  await expect(header.getByText('Saved', { exact: true })).toBeVisible();

  await createAlternateView(page, 'Status board', 'Board', 'Group by', 'Status');
  const board = page.getByRole('region', { name: 'Board records', exact: true });
  await expect(board.getByRole('region', { name: 'Done', exact: true }).getByRole('button', { name: 'Alpine', exact: true })).toBeVisible();
  await board.getByRole('button', { name: 'Move Alpine', exact: true }).click();
  await page.getByRole('menuitem', { name: 'New', exact: true }).click();
  await expect(board.getByRole('region', { name: 'New', exact: true }).getByRole('button', { name: 'Alpine', exact: true })).toBeVisible();

  const unfilteredPage = (url: URL) => url.pathname.startsWith('/api/workspace-databases/')
    && url.searchParams.has('offset') && !url.searchParams.has('view') && !url.searchParams.has('record');
  let resumeRefresh = () => {};
  let refreshStarted = () => {};
  const holdRefresh = new Promise<void>((resolve) => { resumeRefresh = resolve; });
  const refresh = new Promise<void>((resolve) => { refreshStarted = resolve; });
  await page.route(unfilteredPage, async (route) => {
    refreshStarted();
    await holdRefresh;
    await route.fallback();
  });
  try {
    await allRecords.click();
    await refresh;
    await expect(page.getByRole('button', { name: 'Add view', exact: true })).toBeDisabled();
    await expect(cellButton(page, 'Name', 1)).toBeEnabled();
  } finally {
    resumeRefresh();
    await page.unrouteAll({ behavior: 'wait' });
  }
  await createAlternateView(page, 'Due timeline', 'Timeline', 'Date column', 'Due');
  const timeline = page.getByRole('region', { name: 'Timeline records', exact: true });
  await jumpToTimelineMonth(page, '1 April 2027');
  await expect(timeline.getByRole('table', { name: 'Schedule for April 2027', exact: true }).getByRole('button', { name: 'Alpine', exact: true })).toBeVisible();
  await expect(timeline.getByText('17 Apr', { exact: true })).toBeVisible();
  await page.reload({ waitUntil: 'domcontentloaded' });
  await expect(timeline.getByRole('button', { name: 'Alpine', exact: true })).toBeVisible();
});

test('timeline finds scheduled records beyond the first table page and keeps its month while paging', async ({ page }) => {
  await signInAsAdmin(page);
  const databaseId = randomUUID();
  const fieldId = randomUUID();
  const viewId = randomUUID();
  const endpoint = '/api/workspace-databases/' + databaseId;
  const create = await page.request.post('/api/workspace-databases', { data: {
    id: databaseId, name: 'Paginated timeline ' + databaseId.slice(0, 8), folderId: null, requestId: randomUUID(),
  } });
  expect(create.ok(), await create.text()).toBe(true);

  async function change(operation: Record<string, string | number | object | null>) {
    const response = await page.request.patch(endpoint, { data: { requestId: randomUUID(), operation } });
    expect(response.ok(), await response.text()).toBe(true);
  }

  await change({ type: 'add-field', id: fieldId, name: 'Due', fieldType: 'date', options: [], expectedSchemaRevision: 1 });
  await change({ type: 'save-view', id: viewId, name: 'Timeline', expectedSchemaRevision: 2,
    config: { sort: null, filter: null, layout: { type: 'timeline', fieldId } } });

  // The unfiltered first page contains only unscheduled records.
  for (let batch = 0; batch < 10; batch++) {
    await Promise.all(Array.from({ length: 10 }, () => change({ type: 'add-record', id: randomUUID() })));
  }
  const targetId = randomUUID();
  await change({ type: 'add-record', id: targetId });
  await change({ type: 'set-cell', recordId: targetId, fieldId, value: '2027-04-17', expectedRevision: 0 });

  await page.goto(`/files/databases/${databaseId}?view=${viewId}`, { waitUntil: 'domcontentloaded' });
  await jumpToTimelineMonth(page, '1 April 2027');
  const timeline = page.getByRole('region', { name: 'Timeline records', exact: true });
  const april = timeline.getByRole('table', { name: 'Schedule for April 2027', exact: true });
  await expect(april.getByText('17 Apr', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Next records', exact: true }).press('Enter');
  await expect(page.getByText('Page 2', { exact: true })).toBeVisible();
  await expect(april).toBeVisible();
  await expect(timeline.getByText('No scheduled records on this page.', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Previous records', exact: true }).press('Enter');
  await expect(april.getByText('17 Apr', { exact: true })).toBeVisible();
});
