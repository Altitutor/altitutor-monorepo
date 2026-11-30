import { randomUUID } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import { createClient } from '@supabase/supabase-js';
import type { Database } from '@altitutor/shared';

test.setTimeout(120_000);

const studentId = '28200000-0000-4000-8000-000000000001';
test.beforeAll(async () => {
  const url = process.env.ADMIN_E2E_SUPABASE_URL!;
  if (!['localhost', '127.0.0.1'].includes(new URL(url).hostname)) throw new Error('Fixtures require a local database');
  const db = createClient<Database>(url, process.env.ADMIN_E2E_SERVICE_ROLE_KEY!, { auth: { persistSession: false, autoRefreshToken: false } });
  const student = await db.from('students').upsert({ id: studentId, first_name: 'Journey', last_name: 'Browser check', status: 'TRIAL' });
  if (student.error) throw student.error;
  const online = await db.from('students').upsert({ id: '28200000-0000-4000-8000-000000000005', first_name: 'Unified Online', last_name: 'Browser check', status: null });
  if (online.error) throw online.error;
  const product = await db.from('student_online_product_relationships').upsert({ student_id: '28200000-0000-4000-8000-000000000005', product: 'UCAT_WEB', started_at: '2026-10-01T12:00:00Z' }, { onConflict: 'student_id,product' });
  if (product.error) throw product.error;

  const journey = await db.from('onboarding_journeys').upsert({ id: '28200000-0000-4000-8000-000000000002', student_id: studentId, label: 'Journey Browser check', enquiry_at: '2026-10-30T12:00:00Z' });
  if (journey.error) throw journey.error;
  const family = await db.from('onboarding_journeys').upsert({ id: '28200000-0000-4000-8000-000000000004', label: 'Family browser enquiry', enquiry_email: 'family-browser-check@altitutor.test', enquiry_at: '2026-10-30T12:00:00Z' });
  if (family.error) throw family.error;
  const closedStudent = await db.from('students').upsert({ id: '28200000-0000-4000-8000-000000000006', first_name: 'Completed onboarding', last_name: 'Browser check', status: 'ACTIVE' });
  if (closedStudent.error) throw closedStudent.error;
  const closedJourney = await db.from('onboarding_journeys').upsert({ id: '28200000-0000-4000-8000-000000000007', student_id: '28200000-0000-4000-8000-000000000006', label: 'Completed onboarding Browser check', enquiry_at: '2026-10-30T12:00:00Z', closed_at: null, closure_reason: null, closed_evidence: null });
  if (closedJourney.error) throw closedJourney.error;
  const closedFamily = await db.from('onboarding_journeys').upsert({ id: '28200000-0000-4000-8000-000000000008', label: 'Completed family enquiry Browser check', enquiry_email: 'completed-family-browser@altitutor.test', enquiry_at: '2026-10-30T12:00:00Z', closed_at: null, closure_reason: null, closed_evidence: null });
  if (closedFamily.error) throw closedFamily.error;
  const closed = await db.from('onboarding_journeys').update({ closed_at: '2026-10-31T12:00:00Z', closure_reason: 'completed' }).in('id', ['28200000-0000-4000-8000-000000000007', '28200000-0000-4000-8000-000000000008']);
  if (closed.error) throw closed.error;
  const sender = await db.from('owned_numbers').upsert({ id: '28200000-0000-4000-8000-000000000003', phone_e164: '+61428200000', label: 'Browser iMessage', provider: 'IMESSAGE', sender_type: 'PHONE' });
  if (sender.error) throw sender.error;
  const parent = await db.from('parents').upsert({ id: '32800000-0000-4000-8000-000000000001', first_name: 'Context', last_name: 'Parent', phone: '+61428200001', email: 'context-parent@altitutor.test' });
  if (parent.error) throw parent.error;
  const links = await db.from('parents_students').upsert([
    { parent_id: '32800000-0000-4000-8000-000000000001', student_id: '10000000-0000-0000-0000-000000000001' },
    { parent_id: '32800000-0000-4000-8000-000000000001', student_id: '10000000-0000-0000-0000-000000000002' },
  ], { onConflict: 'parent_id,student_id' });
  if (links.error) throw links.error;
  const contact = await db.from('contacts').select('id').eq('parent_id', '32800000-0000-4000-8000-000000000001').single();
  if (contact.error) throw contact.error;
  const parentConversation = await db.from('conversations').upsert({ id: '32800000-0000-4000-8000-000000000002', contact_id: contact.data.id, owned_number_id: '28200000-0000-4000-8000-000000000003' });
  if (parentConversation.error) throw parentConversation.error;
  const parentMessage = await db.from('messages').upsert({ id: '32800000-0000-4000-8000-000000000003', conversation_id: '32800000-0000-4000-8000-000000000002', direction: 'INBOUND', body: 'Context parent browser fixture', status: 'RECEIVED', from_number_e164: '+61428200001', to_number_e164: '+61428200000' });
  if (parentMessage.error) throw parentMessage.error;
  const tasks = await db.from('tasks').upsert(Array.from({ length: 105 }, (_, index) => ({ id: `28200001-0000-4000-8000-${String(index + 1).padStart(12, '0')}`, title: `Board drag check ${String(index + 1).padStart(3, '0')}`, status: ['backlog', 'todo', 'in_progress'][index % 3], priority: 1 })));
  if (tasks.error) throw tasks.error;
  const done = await db.from('tasks').upsert({ id: '28200001-0000-4000-8000-000000000106', title: 'Board edge done', status: 'done' });
  if (done.error) throw done.error;
});

async function signIn(page: Page) {
  await page.goto('/login', { waitUntil: 'domcontentloaded' });
  await page.getByLabel('Email').fill('admin@altitutor.test');
  await page.getByPlaceholder('Enter your password').fill('test-password');
  await page.getByRole('button', { name: 'Sign In' }).click();
  await expect(page).toHaveURL(/\/dashboard(?:\?|$)/, { timeout: 30_000 });
}

test('Student views share one directory and open the Student page', async ({ page }) => {
  await signIn(page);
  await page.goto('/students', { waitUntil: 'domcontentloaded' });
  const views = page.getByLabel('Views', { exact: true });
  await expect(views.getByRole('button', { name: 'In person', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await views.getByRole('button', { name: 'Online', exact: true }).click();
  await expect(page).toHaveURL(/\/students\?/);
  await expect(page.getByRole('row').filter({ hasText: 'StudentProductsOnline since' })).toBeVisible();
  await views.getByRole('button', { name: 'Trial', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Enquiry', exact: true })).toBeVisible();
  await page.getByRole('button', { name: /^Family browser enquiry/ }).click();
  const enquiry = page.getByRole('dialog');
  const nextContact = enquiry.getByRole('button', { name: /Agreed next contact date/ });
  await nextContact.scrollIntoViewIfNeeded();
  await expect(nextContact).toBeInViewport();
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: /^Journey Browser check / }).click();
  await expect(page).toHaveURL(new RegExp(`/students/${studentId}`));
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await page.goto('/students', { waitUntil: 'domcontentloaded' });
  await page.getByRole('button', { name: 'Alice Williams', exact: true }).click();
  await expect(page).toHaveURL(/\/students\/[\da-f-]+/);
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await page.goto('/online-students');
  await expect(page).toHaveURL(/\/students\?/);
  await expect(views.getByRole('button', { name: 'Online', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await page.goto('/trial-students');
  await expect(views.getByRole('button', { name: 'Trial', exact: true })).toHaveAttribute('aria-pressed', 'true');
});

test('Student properties and onboarding stay in the responsive sidebar', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await signIn(page);
  await page.goto(`/students/${studentId}`);
  const properties = page.getByRole('complementary', { name: 'Properties', exact: true });
  const sidebar = page.getByRole('complementary', { name: 'Student onboarding', exact: true });
  await expect(properties).toBeVisible();
  await expect(properties.getByRole('heading', { name: 'Account', exact: true })).toBeVisible();
  await expect(sidebar).toBeVisible();
  await expect(sidebar.getByRole('heading', { name: 'Next actions' })).toBeVisible();
  await expect(sidebar.getByRole('heading', { name: 'Milestones' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Right sidebar', exact: true })).toHaveCount(0);
  await page.setViewportSize({ width: 850, height: 900 });
  await expect(properties).toBeHidden();
  const toggle = page.getByRole('button', { name: 'Right sidebar', exact: true });
  await toggle.click();
  await expect(properties).toBeVisible();
  await expect(sidebar).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(properties).toBeHidden();
  await expect(toggle).toBeFocused();
  await toggle.click();
  await properties.getByRole('button', { name: 'Edit', exact: true }).click();
  await properties.locator('#student-first-name').fill('Unsaved browser draft');
  await page.keyboard.press('Escape');
  await toggle.click();
  await expect(properties.locator('#student-first-name')).toHaveValue('Unsaved browser draft');
  await page.setViewportSize({ width: 1440, height: 900 });
  await expect(properties.locator('#student-first-name')).toHaveValue('Unsaved browser draft');
  await properties.getByRole('button', { name: 'Cancel', exact: true }).click();
});

test('Student account actions live in the record menu and command palette', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await signIn(page);
  await page.goto('/students/10000000-0000-0000-0000-000000000001');
  const properties = page.getByRole('complementary', { name: 'Properties', exact: true });
  await expect(properties.getByText('Has account', { exact: true })).toBeVisible();
  await expect(properties.getByRole('heading', { name: 'Password reset', exact: true })).toHaveCount(0);
  await page.getByRole('button', { name: 'Record actions', exact: true }).click();
  await expect(page.getByRole('menuitem', { name: 'Edit details', exact: true })).toBeVisible();
  await page.getByRole('menuitem', { name: 'Send password reset', exact: true }).click();
  const resetDialog = page.getByRole('dialog', { name: 'Password reset', exact: true });
  await expect(resetDialog).toBeVisible();
  await resetDialog.getByRole('button', { name: 'Close', exact: true }).click();
  await expect(resetDialog).toBeHidden();
  await page.getByRole('button', { name: 'Open command palette', exact: true }).click();
  await page.getByRole('searchbox').fill('Send password reset');
  await expect(page.getByRole('option', { name: /Send password reset/ })).toBeVisible();
});

test('Parent conversation leads to actions for every linked student', async ({ page }) => {
  await signIn(page);
  await page.goto('/messages', { waitUntil: 'domcontentloaded' });
  const conversation = page.getByRole('button', { name: /^Context Parent / });
  await expect(conversation).toBeVisible();
  await expect(page.getByRole('region', { name: 'Messages conversation', exact: true })).toHaveCount(0);
  expect((await page.locator('[data-pane-toolbar]').boundingBox())!.width).toBeGreaterThan(640);
  await expect(page).not.toHaveURL(/[?&](contact|group|conversation)=/);
  await conversation.getByText('Context Parent', { exact: true }).click();
  const divider = page.getByRole('separator', { name: 'Resize conversation panes' });
  await expect(divider).toHaveAttribute('aria-valuenow', '320');
  await divider.focus();
  await page.keyboard.press('ArrowRight');
  await expect(divider).toHaveAttribute('aria-valuenow', '336');
  const header = page.locator('[data-admin-page-header]');
  const parentName = header.getByRole('button', { name: 'Context Parent', exact: true });
  await parentName.click({ button: 'right' });
  await expect(page.getByRole('combobox', { name: 'Search menu' })).toBeVisible();
  await page.keyboard.press('Escape');
  await parentName.click();
  await expect(page).toHaveURL(/\/parents\/[^/?]+/);
  await page.getByRole('button', { name: 'Record actions', exact: true }).click();
  await expect(page.getByRole('menuitem', { name: 'Go to Alice Williams', exact: true })).toBeVisible();
  await page.getByRole('menuitem', { name: 'Go to Bob Taylor', exact: true }).click();
  await expect(page).toHaveURL(/\/students\/[^/?]+/);
  await expect(page.getByRole('navigation', { name: 'Breadcrumb', exact: true })).toContainText('Bob Taylor');
});

test('closing onboarding refreshes the Student page without reloading', async ({ page }) => {
  const id = randomUUID();
  const url = process.env.ADMIN_E2E_SUPABASE_URL!;
  if (!['localhost', '127.0.0.1'].includes(new URL(url).hostname)) throw new Error('Fixtures require a local database');
  const db = createClient<Database>(url, process.env.ADMIN_E2E_SERVICE_ROLE_KEY!, { auth: { persistSession: false, autoRefreshToken: false } });
  const student = await db.from('students').insert({ id, first_name: 'Close journey', last_name: 'Browser check', status: 'TRIAL' });
  if (student.error) throw student.error;
  const journey = await db.from('onboarding_journeys').insert({ student_id: id, label: 'Close journey Browser check', enquiry_at: '2026-10-30T12:00:00Z' });
  if (journey.error) throw journey.error;
  await page.setViewportSize({ width: 1600, height: 900 });
  await signIn(page);
  await page.goto(`/students/${id}`, { waitUntil: 'domcontentloaded' });
  const properties = page.getByRole('complementary', { name: 'Properties', exact: true });
  const sidebar = page.getByRole('complementary', { name: 'Student onboarding', exact: true });
  await expect(properties).toBeVisible();
  await expect(sidebar).toBeVisible();
  await sidebar.getByText('Close journey', { exact: true }).click();
  await sidebar.getByLabel('Closure reason').selectOption('withdrawn');
  await sidebar.getByLabel('Closure detail').fill('Local browser regression: explicit withdrawal');
  await sidebar.getByRole('button', { name: 'Close and discontinue', exact: true }).click();
  await expect(sidebar).toBeHidden();
  await expect(properties).toBeVisible();
});

test('individual conversations start with Emails hidden and allow opting in', async ({ page }) => {
  await signIn(page);
  await page.goto('/messages');
  await page.getByRole('button', { name: /^Alice Williams / }).click();
  await page.getByRole('button', { name: 'Filter', exact: true }).click();
  const emails = page.getByRole('menuitemcheckbox', { name: 'Emails', exact: true });
  await expect(emails).toHaveAttribute('aria-checked', 'false');
  await emails.click();
  await expect(emails).toHaveAttribute('aria-checked', 'true');
});

test('create actions and record menus belong to their pane', async ({ page }) => {
  await page.setViewportSize({ width: 1500, height: 900 });
  await signIn(page);
  await page.goto('/students?pane=' + encodeURIComponent('/tasks?search=Board%20drag%20check%20002'));
  const students = page.locator('[data-admin-main]');
  const tasks = page.frameLocator('iframe[data-admin-pane-frame]');
  const board = tasks.getByRole('region', { name: 'Board', exact: true });
  await expect(board).toBeVisible({ timeout: 30_000 });
  const student = students.getByRole('row').filter({ hasText: 'Alice Williams' });
  const createStudent = students.getByRole('button', { name: 'Create student', exact: true });

  await createStudent.hover();
  const hint = page.getByRole('tooltip');
  await expect(hint).toContainText('Create student');
  await expect(hint).toContainText('C');
  await page.keyboard.press('c');
  const localDialog = page.locator('[data-dialog-scope-portal]').getByRole('dialog');
  await expect(localDialog).toBeVisible();
  await expect(board).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(localDialog).toBeHidden();

  await student.hover();
  await page.keyboard.press('m');
  await expect(page.getByRole('menuitem', { name: 'Copy ID', exact: true })).toBeVisible();
  await page.keyboard.press('Escape');

  const task = tasks.locator('[data-work-item-card]').filter({ hasText: 'Board drag check 002' });
  await task.hover();
  await page.keyboard.press('m');
  await expect(tasks.getByRole('dialog', { name: 'Task preview' }).getByRole('option', { name: 'Open task', exact: true })).toBeVisible();
  await page.keyboard.press('Escape');
  await tasks.getByRole('button', { name: 'Create task', exact: true }).click();
  const taskDialog = tasks.locator('[data-dialog-scope-portal]').getByRole('dialog', { name: 'Create Task' });
  await expect(taskDialog).toBeVisible();
  await expect(createStudent).toBeEnabled();
  await page.keyboard.press('Escape');
  await expect(taskDialog).toBeHidden();

  await tasks.getByRole('button', { name: 'Create task', exact: true }).focus();
  await page.keyboard.press('ControlOrMeta+k');
  const palette = page.getByRole('dialog', { name: 'Command palette' });
  await expect(palette).toBeVisible();
  await expect(tasks.getByRole('dialog', { name: 'Command palette' })).toHaveCount(0);
  await palette.getByRole('searchbox', { name: 'Search commands and entities' }).fill('Create task');
  await palette.getByRole('option', { name: /Create task/i }).click();
  const viewportDialog = page.getByRole('dialog', { name: 'Create Task', exact: true });
  await expect(viewportDialog).toBeVisible();
  expect(await viewportDialog.evaluate(node => node.closest('[data-dialog-scope-portal]'))).toBeNull();
  await page.keyboard.press('Escape');

  await page.goto('/tasks?view=list&search=Board%20drag%20check%20002');
  await page.locator('[data-work-item-row]').filter({ hasText: 'Board drag check 002' }).hover();
  await page.keyboard.press('m');
  await expect(page.getByRole('dialog', { name: 'Task preview' }).getByRole('option', { name: 'Open task', exact: true })).toBeVisible();
});

test('Students and Parents lists scroll through the toolbar and table together', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 360 });
  await signIn(page);
  for (const path of ['/parents', '/students?view=list']) {
    // Park the pointer outside the directory so navigation cannot leave a record preview over the table.
    await page.mouse.move(1, 1);
    await page.goto(path, { waitUntil: 'domcontentloaded' });
    const toolbar = page.getByRole('button', { name: 'Display options', exact: true });
    const row = page.getByRole('table').first().locator('tbody tr').first();
    await expect(row).toBeInViewport();
    await expect(toolbar).toBeVisible();
    await row.hover({ position: { x: 4, y: 8 } });
    const before = (await toolbar.boundingBox())!.y;
    await page.mouse.wheel(0, 300);
    await expect.poll(async () => (await toolbar.boundingBox())?.y).toBeLessThan(before);
  }
});

test('Sessions and Classes calendar grids scroll under the pointer at tablet width', async ({ page }) => {
  await page.setViewportSize({ width: 1024, height: 768 });
  await signIn(page);
  for (const [path, label] of [
    ['/sessions?view=calendar&calendarMode=week', 'Sessions calendar grid'],
    ['/classes?view=calendar', 'Classes calendar grid'],
  ]) {
    await page.goto(path, { waitUntil: 'domcontentloaded' });
    const grid = page.getByRole('region', { name: label, exact: true });
    await expect(grid).toBeVisible({ timeout: 30000 });
    await expect.poll(() => grid.evaluate(element => element.scrollHeight - element.clientHeight)).toBeGreaterThan(0);
    await grid.hover({ position: { x: 140, y: 120 } });
    await page.mouse.wheel(0, 400);
    await expect.poll(() => grid.evaluate(element => element.scrollTop)).toBeGreaterThan(0);
  }
});

test('work-item boards align toolbars, span the page and scroll columns independently', async ({ page }) => {
  await page.setViewportSize({ width: 1000, height: 900 });
  await signIn(page);
  await page.goto('/students', { waitUntil: 'domcontentloaded' });
  // Wait for the page action portal before measuring the header's final height.
  await expect(page.getByRole('button', { name: 'Create student', exact: true })).toBeVisible();
  const toolbarInsets = async () => {
    const button = (await page.getByRole('button', { name: 'Display options', exact: true }).boundingBox())!;
    const main = (await page.locator('[data-admin-main]').boundingBox())!;
    const header = (await page.locator('[data-admin-page-header]').boundingBox())!;
    return { right: Math.round(main.x + main.width - button.x - button.width), top: Math.round(button.y - header.y - header.height) };
  };
  // Compare page insets, so the shell's width animation cannot skew the reference.
  const studentsToolbar = await toolbarInsets();
  for (const path of ['/tasks', '/issues', '/projects']) {
    await page.goto(path);
    await expect(page.getByRole('navigation', { name: 'Breadcrumb', exact: true })).toContainText(path.slice(1).replace(/^./, char => char.toUpperCase()));
    const display = page.getByRole('button', { name: 'Display options', exact: true });
    await expect(display).toBeVisible({ timeout: 30_000 });
    await expect.poll(toolbarInsets).toEqual(studentsToolbar);
    const board = page.getByRole('region', { name: 'Board', exact: true });
    await expect(board).toBeVisible();
    expect(await board.evaluate(el => el.scrollWidth > el.clientWidth)).toBe(true);
    const main = await page.locator('[data-admin-main]').boundingBox();
    const boardBox = await board.boundingBox();
    expect(Math.abs(boardBox!.x - main!.x)).toBeLessThanOrEqual(1);
    if (path === '/tasks') {
      const backlog = board.getByRole('region', { name: 'Backlog column', exact: true });
      const todo = board.getByRole('region', { name: 'Todo column', exact: true });
      await backlog.hover();
      await page.mouse.wheel(0, 300);
      await expect.poll(() => backlog.evaluate(el => el.scrollTop)).toBeGreaterThan(0);
      expect(await todo.evaluate(el => el.scrollTop)).toBe(0);
      await page.mouse.wheel(500, 0);
      await expect.poll(() => board.evaluate(el => el.scrollLeft)).toBeGreaterThan(0);
    }
  }
});

test('conversation composer collapses controls to tooltip-equipped icons before overflow', async ({ page }) => {
  await page.setViewportSize({ width: 1074, height: 900 });
  await signIn(page);
  await page.goto('/messages');
  await page.getByRole('button', { name: /^Alice Williams / }).click();
  const controls = page.locator('[data-message-composer-controls]');
  await expect(controls).toBeVisible();
  // The sender picker also covers long phone numbers and the attachment control.
  await controls.getByRole('button', { name: /Select sender|\+61400000000/ }).click();
  await page.getByRole('option', { name: /\+61428200000/ }).click();
  const template = controls.getByRole('button', { name: 'Template', exact: true });
  await expect(template).toHaveText('');
  const buttons = controls.getByRole('button');
  const boxes = await buttons.evaluateAll(elements => elements.map(el => { const rect = el.getBoundingClientRect(); return { top: rect.top, right: rect.right, left: rect.left }; }));
  expect(Math.max(...boxes.map(box => box.top)) - Math.min(...boxes.map(box => box.top))).toBeLessThan(2);
  for (const label of ['Template', 'Insert variable', 'Attach files', 'Select sender']) {
    await controls.getByRole('button', { name: label, exact: true }).hover();
    await expect(page.getByRole('tooltip', { name: label, exact: true })).toBeVisible();
  }
});

test('task pills share a surface on cards and the editor follows the properties breakpoint', async ({ page }) => {
  await page.setViewportSize({ width: 1536, height: 900 });
  await signIn(page);
  await page.goto('/tasks?search=Board%20drag%20check%20001');
  const card = page.getByRole('region', { name: 'Backlog column', exact: true }).getByRole('button', { name: /^Board drag check 001 / });
  const surface = (button: ReturnType<Page['getByRole']>) => button.evaluate(el => {
    const style = getComputedStyle(el);
    return { background: style.backgroundColor, border: style.borderColor, radius: style.borderRadius, height: style.height, font: style.fontWeight };
  });
  await expect(card).toBeVisible();
  const priorityStyle = await surface(card.getByRole('button', { name: 'Urgent', exact: true }));
  expect(await surface(card.getByRole('button', { name: 'Date', exact: true }))).toEqual(priorityStyle);
  await card.getByText('Board drag check 001', { exact: true }).click();
  const detail = page.locator('[data-admin-main]');
  await expect(detail.getByRole('navigation', { name: 'Breadcrumb', exact: true })).toContainText('Board drag check 001');
  const properties = detail.getByRole('complementary', { name: 'Properties', exact: true });
  const toggle = detail.getByRole('button', { name: 'Right sidebar', exact: true });
  const inlineDate = detail.getByRole('button', { name: 'Date', exact: true });
  const dueDate = properties.getByRole('button', { name: 'Select date', exact: true });
  const priority = properties.getByRole('button', { name: 'Urgent', exact: true });

  await expect(dueDate).toBeVisible();
  await expect(priority).toBeVisible();
  await expect(toggle).toHaveCount(0);
  await expect(inlineDate).toHaveCount(0);

  await page.setViewportSize({ width: 800, height: 900 });
  await expect(inlineDate).toBeVisible();
  await expect(properties).toHaveCount(0);
  await toggle.click();
  await expect(dueDate).toBeVisible();
  await expect(priority).toBeVisible();
});

test('Messages breadcrumb returns to the conversation list in the same pane', async ({ page }) => {
  await page.setViewportSize({ width: 1100, height: 900 });
  await signIn(page);
  await page.goto('/tasks?pane=%2Fmessages&activePane=1');
  const messages = page.frameLocator('iframe[data-admin-pane-frame][title="Messages pane content"]');
  const header = messages.locator('[data-admin-page-header]');
  const back = header.getByRole('button', { name: 'Messages', exact: true });
  if (await back.isVisible()) await back.click();
  await messages.getByRole('button', { name: /^Alice Williams / }).getByText('Alice Williams', { exact: true }).click();
  await expect(messages.locator('[data-message-composer-controls]')).toBeVisible();
  await back.click();
  await expect(header.getByRole('navigation', { name: 'Breadcrumb' })).toHaveText('Messages');
  await messages.locator('[data-pane-toolbar]').getByRole('button', { name: 'Search', exact: true }).click();
  await expect(messages.getByPlaceholder('Search conversations')).toBeVisible();
  await expect(page).toHaveURL(/\/tasks\?/);
});

test('A narrow Messages conversation only shows thread controls', async ({ page }) => {
  await page.setViewportSize({ width: 1100, height: 900 });
  await signIn(page);
  await page.goto('/messages');
  await page.getByRole('button', { name: /^Alice Williams / }).click({ modifiers: ['Shift'] });
  const messages = page.frameLocator('iframe[data-admin-pane-frame][title="Messages pane content"]');
  await expect(messages.locator('[data-message-composer-controls]')).toBeVisible();
  await expect(messages.getByText('Thanks for your help!', { exact: true })).toBeVisible();
  await expect(messages.getByLabel('Views', { exact: true })).toBeHidden();
  await expect(messages.locator('[data-admin-page-header]')).toHaveCount(1);
  await expect(messages.getByRole('button', { name: 'Search', exact: true })).toHaveCount(1);
  await expect(messages.getByRole('button', { name: 'Display options', exact: true })).toBeHidden();
});


declare global {
  interface Window {
    boardDragMeasurement?: { running: boolean; lastFrame: number; frames: number[] };
  }
}

test('board dragging stays responsive and persists a cross-column move', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await signIn(page);
  await page.goto('/tasks?search=Board%20drag%20check');
  const backlog = page.getByRole('region', { name: 'Backlog column', exact: true });
  const todo = page.getByRole('region', { name: 'Todo column', exact: true });
  const card = backlog.locator('[aria-roledescription="sortable"]').first();
  await expect(card).toBeVisible();
  const title = (await card.innerText()).split('\n')[0];
  const measurements: number[] = [];
  for (let trial = 0; trial < 3; trial++) {
    const box = (await card.boundingBox())!;
    await page.mouse.move(box.x + 50, box.y + 15);
    await page.evaluate(() => {
      const measurement = { running: true, lastFrame: performance.now(), frames: [] as number[] };
      window.boardDragMeasurement = measurement;
      const frame = (now: number) => {
        if (!measurement.running) return;
        measurement.frames.push(now - measurement.lastFrame);
        measurement.lastFrame = now;
        requestAnimationFrame(frame);
      };
      requestAnimationFrame(frame);
    });
    await page.mouse.down();
    for (let step = 1; step <= 50; step++) {
      await page.mouse.move(box.x + 50 + step * 7, box.y + 15 + Math.sin(step / 6) * 25);
      await page.waitForTimeout(16);
    }
    await page.keyboard.press('Escape');
    await page.mouse.up();
    measurements.push(await page.evaluate(() => {
      const measurement = window.boardDragMeasurement!;
      measurement.running = false;
      return Math.max(...measurement.frames);
    }));
  }
  test.info().annotations.push({ type: 'drag-max-frame-ms', description: JSON.stringify(measurements) });
  expect([...measurements].sort((left, right) => left - right)[1]).toBeLessThan(150);
  const from = (await card.boundingBox())!;
  const target = (await todo.boundingBox())!;
  await page.mouse.move(from.x + 50, from.y + 15);
  await page.mouse.down();
  await page.mouse.move(target.x + 50, target.y + 20, { steps: 25 });
  const saved = page.waitForResponse((response) => {
    const request = response.request();
    if (!response.url().endsWith('/rpc/admin_work_item_change') || request.method() !== 'POST') return false;
    const body = request.postDataJSON();
    return body.p_kind === 'task' && body.p_changes?.status === 'todo';
  });
  await page.mouse.up();
  await expect(todo.getByText(title, { exact: true })).toBeVisible();
  expect((await saved).ok()).toBe(true);
  // Isolate the moved card so column virtualization does not hide it after navigation.
  await page.goto(`/tasks?search=${encodeURIComponent(title)}`);
  await expect(todo.getByText(title, { exact: true })).toBeVisible();
});


test('board outer card edges align with the toolbar at both horizontal ends', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await signIn(page);
  await page.goto('/tasks', { waitUntil: 'domcontentloaded' });
  const board = page.getByRole('region', { name: 'Board', exact: true });
  const firstCard = board.getByRole('region', { name: 'Backlog column', exact: true }).locator('[aria-roledescription="sortable"]').first();
  const firstView = page.getByLabel('Views', { exact: true }).getByRole('button').first();
  await expect(firstCard).toBeVisible();
  await expect.poll(async () => Math.abs((await firstCard.boundingBox())!.x - (await firstView.boundingBox())!.x)).toBeLessThanOrEqual(1);
  await board.evaluate(el => { el.scrollLeft = el.scrollWidth; });
  const lastCard = board.getByRole('region', { name: 'Done column', exact: true }).getByText('Board edge done', { exact: true }).locator('..');
  await expect(lastCard).toBeInViewport();
  const display = page.getByRole('button', { name: 'Display options', exact: true });
  await expect.poll(async () => {
    const card = (await lastCard.boundingBox())!;
    const control = (await display.boundingBox())!;
    return Math.abs(card.x + card.width - control.x - control.width);
  }).toBeLessThanOrEqual(1);
});


test('Shift opens a record or a collection in a separate pane', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await signIn(page);
  await page.goto('/tasks?search=Board%20drag%20check%20001');
  const card = page.getByRole('region', { name: 'Board', exact: true }).getByText('Board drag check 001', { exact: true });
  await card.click({ modifiers: ['Shift'] });
  const task = page.frameLocator('iframe[data-admin-pane-frame][title="Tasks pane content"]');
  await expect(task.getByRole('navigation', { name: 'Breadcrumb' })).toContainText('Board drag check 001');
  await expect(card).toBeVisible();
  const peer = page.locator('iframe[data-admin-pane-frame]');
  await page.getByRole('button', { name: 'Close Tasks pane', exact: true }).last().press('Enter');
  await expect(peer).toHaveCount(0);
  await expect(page.getByRole('region', { name: 'Tasks pane', exact: true })).toBeFocused();
  await page.keyboard.press('Shift+g');
  await page.keyboard.press('Shift+m');
  const messages = page.frameLocator('iframe[data-admin-pane-frame][title="Messages pane content"]');
  await expect(messages.getByRole('button', { name: 'Create conversation', exact: true })).toBeVisible();
  await expect(card).toBeVisible();
});


test('Student presets share every column and clearing filters reveals every relationship', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1050 });
  await signIn(page);
  await page.goto('/students', { waitUntil: 'domcontentloaded' });
  const display = page.getByRole('button', { name: 'Display options', exact: true });
  await display.click();
  const options = page.getByRole('dialog', { name: 'Display options', exact: true });
  for (const column of ['Products', 'Online since', 'Onboarding status']) {
    await expect(options.getByRole('button', { name: column, exact: true })).toBeVisible();
    await options.getByRole('button', { name: column, exact: true }).click();
  }
  await options.getByRole('button', { name: 'Clear all filters', exact: true }).click();
  await page.keyboard.press('Escape');
  for (const name of ['Alice Williams', 'Journey Browser check', 'Unified Online Browser check']) {
    await expect(page.getByRole('row').filter({ has: page.getByText(name, { exact: true }) })).toBeVisible();
  }
  await expect(page.getByRole('row').filter({ hasText: 'Unified Online Browser check' })).toContainText('Altitutor UCAT');
  const views = page.getByLabel('Views', { exact: true });
  await views.getByRole('button', { name: 'Online', exact: true }).click();
  await display.click();
  await expect(options.getByRole('button', { name: 'Onboarding status', exact: true })).toBeVisible();
  await page.keyboard.press('Escape');
  await views.getByRole('button', { name: 'Trial', exact: true }).click();
  await display.click();
  await options.getByRole('button', { name: 'Clear all filters', exact: true }).click();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('region', { name: 'Board', exact: true }).getByText('Unified Online Browser check', { exact: true })).toBeVisible();
  const board = page.getByRole('region', { name: 'Board', exact: true });
  const viewEdge = (await views.getByRole('button', { name: 'In person', exact: true }).boundingBox())!.x;
  const firstCard = board.getByRole('button', { name: /^Family browser enquiry/ });
  expect(Math.abs((await firstCard.boundingBox())!.x - viewEdge)).toBeLessThanOrEqual(1);
  await board.evaluate(element => { element.scrollLeft = element.scrollWidth; });
  const lastCard = board.getByRole('button', { name: /^Unified Online Browser check/ });
  const card = (await lastCard.boundingBox())!;
  const toolbar = (await display.boundingBox())!;
  expect(Math.abs(card.x + card.width - toolbar.x - toolbar.width)).toBeLessThanOrEqual(1);
});


test('Workspace URLs restore separate pane routes and the selected pane', async ({ page }) => {
  await page.setViewportSize({ width: 580, height: 900 });
  await signIn(page);
  const params = new URLSearchParams({ search: 'Board drag check 001' });
  params.append('pane', '/projects?sort=name');
  params.append('pane', '/login');
  params.set('activePane', '1');
  await page.goto(`/tasks?${params}`);
  const projects = page.getByRole('tab', { name: 'Projects', exact: true });
  await expect(projects).toHaveAttribute('aria-selected', 'true');
  await expect(page.locator('iframe[data-admin-pane-frame]')).toHaveCount(1);
  await page.reload();
  await expect(projects).toHaveAttribute('aria-selected', 'true');
  const frame = page.frameLocator('iframe[data-admin-pane-frame][title="Projects pane content"]');
  await expect(frame.getByRole('navigation', { name: 'Breadcrumb' })).toContainText('Projects');
  await projects.press('ArrowLeft');
  await expect(page.getByRole('tab', { name: 'Tasks', exact: true })).toBeFocused();
  await expect(page.locator('[data-admin-main]').getByText('Board drag check 001', { exact: true })).toBeVisible();
});


test('Student directory filters the whole dataset before pagination and denies anonymous access', async ({ page, request }) => {
  const input = { search: 'Browser check', filters: {}, sortBy: 'last_name', sortDirection: 'asc', page: 1, pageSize: 1 };
  const denied = await request.post('/api/students/directory', { data: input });
  expect(denied.status()).toBe(401);
  await signIn(page);
  const first = await page.request.post('/api/students/directory', { data: input });
  expect(first.ok()).toBe(true);
  const firstPage = await first.json();
  expect(firstPage.total).toBeGreaterThanOrEqual(2);
  expect(firstPage.entries).toHaveLength(1);
  const second = await page.request.post('/api/students/directory', { data: { ...input, page: 2 } });
  const secondPage = await second.json();
  expect(secondPage.total).toBe(firstPage.total);
  expect(secondPage.entries).toHaveLength(1);
  expect(secondPage.entries[0].id).not.toBe(firstPage.entries[0].id);
  const online = await page.request.post('/api/students/directory', { data: { ...input, filters: { relationship: ['online'], product: ['UCAT_WEB'] } } });
  const onlinePage = await online.json();
  expect(onlinePage.total).toBe(1);
  expect(onlinePage.entries[0]).toMatchObject({ kind: 'student', student: { status: null }, label: 'Unified Online Browser check' });
  const mixed = await page.request.post('/api/students/directory', { data: { ...input, pageSize: 50, filters: { relationship: ['online', 'trial'] } } });
  const mixedPage = await mixed.json();
  expect(mixedPage.entries.map((entry: { label: string }) => entry.label)).toEqual(expect.arrayContaining(['Unified Online Browser check', 'Journey Browser check']));
  const families = await page.request.post('/api/students/directory', { data: { ...input, search: 'Family browser enquiry', filters: { relationship: ['trial'], queue: ['open'] } } });
  expect((await families.json()).entries[0]).toMatchObject({ kind: 'enquiry', student: null, label: 'Family browser enquiry' });
});


test('Trial queue can show completed onboarding for active Students and family enquiries', async () => {
  const db = createClient<Database>(process.env.ADMIN_E2E_SUPABASE_URL!, (process.env.ADMIN_E2E_PUBLIC_KEY ?? process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY)!, { auth: { persistSession: false, autoRefreshToken: false } });
  const signedIn = await db.auth.signInWithPassword({ email: 'admin@altitutor.test', password: 'test-password' });
  if (signedIn.error) throw signedIn.error;
  const response = await db.rpc('search_student_directory_admin', {
    p_request: { search: 'Completed', filters: { relationship: ['trial'], queue: ['closed'] }, page: 1, pageSize: 50 },
    p_journeys: [
      { id: '28200000-0000-4000-8000-000000000007', student_id: '28200000-0000-4000-8000-000000000006', stage: 'Enquiry', open: false },
      { id: '28200000-0000-4000-8000-000000000008', student_id: null, stage: 'Enquiry', open: false },
    ],
  });
  if (response.error) throw response.error;
  const result = response.data as { entries: Array<{ kind: string; student: { status: string } | null; label: string }> };
  expect(result.entries).toHaveLength(2);
  expect(result.entries.find(entry => entry.kind === 'student')).toMatchObject({ student: { status: 'ACTIVE' } });
  expect(result.entries.find(entry => entry.kind === 'enquiry')).toMatchObject({ student: null, label: 'Completed family enquiry Browser check' });
});

test('Record actions start in-person onboarding for a student with an existing UCAT login', async ({ page }) => {
  const url = process.env.ADMIN_E2E_SUPABASE_URL!;
  if (!['localhost', '127.0.0.1'].includes(new URL(url).hostname)) throw new Error('Fixtures require a local database');
  const db = createClient<Database>(url, process.env.ADMIN_E2E_SERVICE_ROLE_KEY!, { auth: { persistSession: false, autoRefreshToken: false } });
  const id = randomUUID();
  const email = `ucat-account-${id}@altitutor.test`;
  const lastName = `Browser check ${id.slice(0, 8)}`;
  const user = await db.auth.admin.createUser({ email, email_confirm: true });
  if (user.error) throw user.error;
  const student = await db.from('students').insert({
    id, first_name: 'Existing UCAT', last_name: lastName, email, status: null, user_id: user.data.user.id,
  });
  if (student.error) throw student.error;
  const online = await db.from('student_online_product_relationships').insert({
    student_id: id, product: 'UCAT_WEB', started_at: '2026-10-01T12:00:00Z',
  });
  if (online.error) throw online.error;

  await signIn(page);
  await page.goto('/students');
  await page.getByLabel('Views', { exact: true }).getByRole('button', { name: 'Online', exact: true }).click();
  const row = page.getByRole('row').filter({ has: page.getByText(`Existing UCAT ${lastName}`, { exact: true }) });
  await row.getByRole('button', { name: 'Record actions', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Start in-person onboarding', exact: true }).click();
  const account = page.getByRole('dialog', { name: 'Student account', exact: true });
  await expect(account.getByRole('button', { name: 'Start in-person onboarding', exact: true })).toBeVisible();
  await account.getByRole('button', { name: 'Close', exact: true }).click();
  await expect(account).toBeHidden();

  const recordActions = page.getByRole('button', { name: 'Record actions', exact: true });
  await recordActions.click();
  await page.getByRole('menuitem', { name: 'Start in-person onboarding', exact: true }).click();
  await expect(account.getByRole('heading', { name: 'Password reset', exact: true })).toBeVisible();
  await account.getByRole('button', { name: 'Start in-person onboarding', exact: true }).click();
  await expect(account.getByRole('button', { name: 'Send registration link', exact: true })).toBeVisible();
  await expect(account.getByRole('heading', { name: 'Password reset', exact: true })).toBeVisible();
  await account.getByRole('button', { name: 'Close', exact: true }).click();

  await recordActions.click();
  await page.getByRole('menuitem', { name: 'Send registration link', exact: true }).click();
  const generated = page.waitForResponse((response) =>
    response.url().endsWith('/api/students/send-registration-invite') && response.request().method() === 'POST',
  );
  await account.getByRole('button', { name: 'Send registration link', exact: true }).click();
  const registration = page.getByRole('dialog', { name: 'Send Registration Link', exact: true });
  await expect(registration).toBeVisible();
  expect((await generated).status()).toBe(200);
  await page.keyboard.press('Escape');
  await expect(registration).toBeHidden();
  await expect(account.getByRole('heading', { name: 'Password reset', exact: true })).toBeVisible();

  const persisted = await db.from('students').select('status,user_id').eq('id', id).single();
  if (persisted.error) throw persisted.error;
  expect(persisted.data).toEqual({ status: 'TRIAL', user_id: user.data.user.id });
  const ucat = await db.from('student_online_product_relationships').select('product').eq('student_id', id).single();
  if (ucat.error) throw ucat.error;
  expect(ucat.data.product).toBe('UCAT_WEB');
});

test('browser Back and Forward change only the navigated pane', async ({ page }) => {
  await page.setViewportSize({ width: 1450, height: 900 });
  await signIn(page);
  await page.goto('/students?pane=%2Ftasks&activePane=1');
  const frameSelector = 'iframe[data-admin-pane-frame]';
  const peer = page.frameLocator(frameSelector);
  await expect(peer.getByRole('button', { name: 'Create task', exact: true })).toBeVisible();

  await page.evaluate((selector) => {
    document.querySelector('#workspace-pane-primary')?.setAttribute('data-history-probe', 'primary');
    document.querySelector(selector)?.setAttribute('data-history-probe', 'peer');
    window.dispatchEvent(new CustomEvent('admin-pane-request', {
      cancelable: true,
      detail: { action: 'navigate', href: '/parents' },
    }));
  }, frameSelector);

  const expectPanesPreserved = async () => {
    await expect(page.locator('#workspace-pane-primary')).toHaveAttribute('data-history-probe', 'primary');
    await expect(page.locator(frameSelector)).toHaveAttribute('data-history-probe', 'peer');
    await expect(page).toHaveURL(/\/students(?:\?|$)/);
  };
  const parentButton = peer.getByRole('button', { name: 'Create parent', exact: true });
  await expect(parentButton).toBeVisible();
  await expectPanesPreserved();

  await page.evaluate(() => window.history.back());
  await expect(peer.getByRole('button', { name: 'Create task', exact: true })).toBeVisible();
  await expectPanesPreserved();

  await page.evaluate(() => window.history.forward());
  await expect(parentButton).toBeVisible();
  await expectPanesPreserved();
});
