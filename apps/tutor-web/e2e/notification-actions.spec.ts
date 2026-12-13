import { randomUUID } from 'node:crypto';
import { expect, test as base } from '@playwright/test';
import { ownedPdfDatabase, signInForResource } from '../../../scripts/e2e/resource-pdf';

const worksheet = 'Fictional worksheet shared';
const classNotice = 'Fictional class moved';

const test = base.extend<{ inbox: { worksheetId: string; classId: string; database: ReturnType<typeof ownedPdfDatabase> } }>({
  inbox: async ({ baseURL }, provideInbox) => {
    const database = ownedPdfDatabase('TUTOR', baseURL);
    const worksheetId = randomUUID();
    const classId = randomUUID();
    const common = {
      staff_id: '00000000-0000-0000-0000-000000000010',
      app_scope: 'staff_web' as const,
      notification_type: 'test.notice',
      action_url: '/resources',
    };
    await database.from('notifications').insert([
      { ...common, id: worksheetId, title: worksheet, body: 'A practice worksheet is ready.' },
      { ...common, id: classId, title: classNotice, body: 'The next class starts at 4:30 pm.' },
    ]).throwOnError();
    try {
      await provideInbox({ worksheetId, classId, database });
    } finally {
      await database.from('notifications').delete().in('id', [worksheetId, classId]).throwOnError();
    }
  },
});

test('desktop notification actions preserve layout, focus and the destination', async ({ page, inbox }) => {
  await signInForResource(page, '/classes', 'john.doe@altitutor.test');
  const bell = page.getByRole('button', { name: /^Notifications/ });
  await expect(bell).toHaveAccessibleName('Notifications (2 unread)');
  await bell.click();
  const tray = page.getByRole('dialog', { name: 'Notifications' });
  const openWorksheet = tray.getByRole('button', { name: new RegExp(worksheet) });
  const row = tray.locator('[data-notification-row]').filter({ hasText: worksheet });
  const read = row.getByRole('button', { name: 'Mark as read' });
  const actionGroup = read.locator('..');
  await page.mouse.move(0, 0);
  await expect(actionGroup).toHaveCSS('opacity', '0');
  const layout = () => openWorksheet.evaluate((button: HTMLButtonElement) => [
    button.offsetWidth, button.offsetHeight,
  ]);
  const before = await layout();
  await openWorksheet.hover();
  await expect(actionGroup).toHaveCSS('opacity', '1');
  expect(await layout()).toEqual(before);
  await read.hover();
  await expect(page.getByRole('tooltip', { name: 'Mark as read' })).toBeVisible();
  const screenshot = test.info().outputPath('desktop-notification-actions.png');
  await page.screenshot({ path: screenshot, animations: 'disabled' });
  await test.info().attach('Desktop notification actions', { path: screenshot, contentType: 'image/png' });
  await page.mouse.move(0, 0);
  await openWorksheet.focus();
  await page.keyboard.press('Tab');
  await expect(read).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(read).toHaveCount(0);
  await expect(openWorksheet).toBeFocused();
  await expect(bell).toHaveAccessibleName('Notifications (1 unread)');
  await expect(page).toHaveURL((url) => url.pathname === '/classes');

  const dismiss = tray.locator('[data-notification-row]').filter({ hasText: classNotice })
    .getByRole('button', { name: 'Dismiss' });
  await dismiss.focus();
  await page.keyboard.press('Enter');
  await expect(tray.getByText(classNotice)).toHaveCount(0);
  await expect(openWorksheet).toBeFocused();
  await expect(bell).toHaveAccessibleName('Notifications');
  await expect(tray).toBeVisible();
  const { data } = await inbox.database.from('notifications').select('id, read_at, dismissed_at')
    .in('id', [inbox.worksheetId, inbox.classId]).throwOnError();
  expect(data.find((item) => item.id === inbox.worksheetId)?.read_at).toBeTruthy();
  expect(data.find((item) => item.id === inbox.classId)?.dismissed_at).toBeTruthy();
  await openWorksheet.click();
  await expect(page).toHaveURL((url) => url.pathname === '/resources');
  await expect(tray).toBeHidden();
});

test.describe('narrow touch', () => {
  test.use({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 844 } });

  test('marks a local generation notice read in one tap without writing an inbox row', async ({ page }) => {
    await signInForResource(page, '/classes', 'john.doe@altitutor.test');
    const inboxWrites: string[] = [];
    page.on('request', (request) => {
      if (request.method() === 'PATCH' && new URL(request.url()).pathname.startsWith('/api/notifications')) {
        inboxWrites.push(request.url());
      }
    });
    await page.evaluate(() => window.dispatchEvent(
      new CustomEvent('ucat-generation-starting', { detail: { totalStems: 3 } }),
    ));

    const bell = page.getByRole('button', { name: /^Notifications/ });
    await expect(bell).toHaveAccessibleName('Notifications (1 unread)');
    await bell.tap();
    const tray = page.getByRole('dialog', { name: 'Notifications' });
    const row = tray.locator('[data-notification-row]').filter({ hasText: 'AI generation in progress' });
    await row.getByRole('button', { name: 'Mark as read' }).tap();
    await expect(bell).toHaveAccessibleName('Notifications');
    await expect(row).toBeVisible();
    await expect(row.getByRole('button', { name: 'Mark as read' })).toHaveCount(0);

    await page.evaluate(() => window.dispatchEvent(
      new CustomEvent('ucat-generation-started', { detail: { runId: 'fictional-run' } }),
    ));
    await expect(bell).toHaveAccessibleName('Notifications');
    await expect(row.getByRole('button', { name: 'Mark as read' })).toHaveCount(0);
    await row.getByRole('button', { name: 'Dismiss' }).tap();
    await expect(tray.getByText('No notifications')).toBeVisible();
    await expect(page).toHaveURL((url) => url.pathname === '/classes');
    expect(inboxWrites).toEqual([]);
  });

  test('inline actions work on the first tap and retry a failed dismissal', async ({ page, inbox }) => {
    await signInForResource(page, '/classes', 'john.doe@altitutor.test');
    const bell = page.getByRole('button', { name: /^Notifications/ });
    await bell.tap();
    const tray = page.getByRole('dialog', { name: 'Notifications' });
    const read = tray.locator('[data-notification-row]').filter({ hasText: worksheet })
      .getByRole('button', { name: 'Mark as read' });
    await expect(read.locator('..')).toHaveCSS('opacity', '1');
    await expect(read).toHaveCSS('width', '44px');
    const screenshot = test.info().outputPath('touch-notification-actions.png');
    await page.screenshot({ path: screenshot, animations: 'disabled' });
    await test.info().attach('Narrow touch notification actions', { path: screenshot, contentType: 'image/png' });
    await read.tap();
    await expect(bell).toHaveAccessibleName('Notifications (1 unread)');

    const row = tray.locator('[data-notification-row]').filter({ hasText: classNotice });
    const dismiss = row.getByRole('button', { name: 'Dismiss' });
    await expect(dismiss).toHaveCSS('width', '44px');
    await page.route('**/api/notifications', (route) => route.fulfill({ status: 500 }));
    await dismiss.tap();
    await expect(page.getByText('Could not dismiss notification')).toBeVisible();
    await expect(row).toBeVisible();
    await page.unroute('**/api/notifications');
    await dismiss.tap();
    await expect(row).toHaveCount(0);
    await expect(bell).toHaveAccessibleName('Notifications');
    await expect(tray).toBeVisible();
    await expect(page).toHaveURL((url) => url.pathname === '/classes');
    const { data } = await inbox.database.from('notifications').select('dismissed_at')
      .eq('id', inbox.classId).single().throwOnError();
    expect(data.dismissed_at).toBeTruthy();
  });
});
