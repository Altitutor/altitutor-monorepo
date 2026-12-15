import { execFileSync } from 'node:child_process';
import { randomInt, randomUUID } from 'node:crypto';
import path from 'node:path';
import { expect, test, type Locator, type Page } from '@playwright/test';
import type { Database } from '@altitutor/shared';
import { createClient } from '@supabase/supabase-js';

const assigneeId = '00000000-0000-0000-0000-000000000002';
const assigneeName = 'Jane Smith';

function localDatabase(baseURL: string | undefined, key: string | undefined) {
  const url = process.env.ADMIN_E2E_SUPABASE_URL;
  if (!url || !key || !baseURL || ![url, baseURL].every(value =>
    ['localhost', '127.0.0.1'].includes(new URL(value).hostname)
  )) {
    throw new Error('Conversation assignment tests require a local app and database.');
  }
  execFileSync('python3', [
    path.resolve(__dirname, '../../../scripts/verify_test_database_target.py'),
    '--allow-hosted-ci',
    url,
  ], { stdio: 'inherit' });
  return createClient<Database>(url, key, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
}

async function seedContact(
  db: ReturnType<typeof localDatabase>,
  threadStates: ('read' | 'unread' | 'historical' | 'historical-read' | 'outbound-read')[],
) {
  const contactPhone = `+614${randomInt(10_000_000, 99_999_990)}`;
  const contactId = randomUUID();
  expect((await db.from('contacts').insert({
    id: contactId, phone_e164: contactPhone, contact_type: 'OTHER',
  })).error).toBeNull();

  const threads = [];
  for (const state of threadStates) {
    const senderId = randomUUID();
    const senderPhone = `+614${randomInt(10_000_000, 99_999_990)}`;
    expect((await db.from('owned_numbers').insert({
      id: senderId, phone_e164: senderPhone, provider: 'TWILIO',
    })).error).toBeNull();
    const id = randomUUID();
    expect((await db.from('conversations').insert({
      id, contact_id: contactId, owned_number_id: senderId,
    })).error).toBeNull();
    const messageId = randomUUID();
    const isHistorical = state === 'historical' || state === 'historical-read';
    const isOutbound = state === 'outbound-read';
    expect((await db.from('messages').insert({
      id: messageId, conversation_id: id,
      direction: isOutbound ? 'OUTBOUND' : 'INBOUND', status: isOutbound ? 'DELIVERED' : 'RECEIVED',
      body: isHistorical ? 'Synthetic historical inbound' : 'Synthetic assignment test message',
      from_number_e164: isOutbound ? senderPhone : contactPhone,
      to_number_e164: isOutbound ? contactPhone : senderPhone,
      is_historical_import: isHistorical,
      created_at: new Date(Date.now() - (state === 'historical' ? 60_000 : 120_000)).toISOString(),
    })).error).toBeNull();
    if (state === 'read' || state.endsWith('-read')) {
      expect((await db.from('conversation_reads').insert({
        conversation_id: id, staff_id: assigneeId, last_read_message_id: messageId,
      })).error).toBeNull();
    }
    threads.push({ id, messageId, senderPhone, senderId });
  }
  return { contactId, contactPhone, threads };
}

async function signIn(page: Page) {
  await page.goto('/login');
  await page.getByLabel('Email', { exact: true }).fill('admin@altitutor.test');
  await page.getByPlaceholder('Enter your password').fill('test-password');
  await page.getByRole('button', { name: 'Sign In', exact: true }).click();
  await expect(page).toHaveURL(/\/dashboard$/, { timeout: 30_000 });
}

function rowFor(page: Page, contactId: string) {
  return page.locator('[data-conversation-row]').filter({
    has: page.locator(`[data-pane-href="/messages?contact=${contactId}"]`),
  });
}

function assignmentButton(scope: Locator) {
  return scope.getByRole('button', { name: /^Assign conversation/ });
}

function trackAssignments(page: Page) {
  const statuses: number[] = [];
  const origin = new URL(process.env.ADMIN_E2E_SUPABASE_URL!).origin;
  page.on('response', response => {
    const url = new URL(response.url());
    const request = response.request();
    if (url.origin === origin &&
        url.pathname === '/rest/v1/conversations' && request.method() === 'PATCH' &&
        request.postDataJSON()?.assigned_staff_id === assigneeId) {
      statuses.push(response.status());
    }
  });
  return statuses;
}

async function assignee(db: ReturnType<typeof localDatabase>, id: string) {
  const { data, error } = await db.from('conversations').select('assigned_staff_id').eq('id', id).single();
  expect(error).toBeNull();
  return data?.assigned_staff_id;
}

test('assigns only the unread thread for a mixed contact and can clear it from the header', async ({ page, baseURL }) => {
  const db = localDatabase(baseURL, process.env.ADMIN_E2E_SERVICE_ROLE_KEY);
  const { contactId, threads: [unread, read] } = await seedContact(db, ['unread', 'read']);
  const statuses = trackAssignments(page);
  await signIn(page);
  await page.goto('/messages');
  const row = rowFor(page, contactId);
  await row.hover();
  await assignmentButton(row).click();
  await page.getByRole('option', { name: assigneeName, exact: true }).click();
  await expect(row.getByRole('button', { name: `Assign conversation, ${assigneeName}` })).toBeVisible();
  expect(statuses).toEqual([204]);
  expect(await assignee(db, unread.id)).toBe(assigneeId);
  expect(await assignee(db, read.id)).toBeNull();

  await page.goto(`/messages?contact=${contactId}`);
  const header = page.getByRole('group', { name: 'Conversation responsibility' });
  await assignmentButton(header).click();
  await page.getByRole('option', { name: 'Unassigned', exact: true }).click();
  await expect(header.getByRole('button', { name: 'Assign conversation', exact: true })).toBeVisible();
  expect(await assignee(db, unread.id)).toBeNull();
});

test('shows recovery without retry when another admin reads a thread during header assignment', async ({ page, baseURL }) => {
  const db = localDatabase(baseURL, process.env.ADMIN_E2E_SERVICE_ROLE_KEY);
  const otherAdmin = localDatabase(baseURL, process.env.ADMIN_E2E_PUBLIC_KEY);
  expect((await otherAdmin.auth.signInWithPassword({
    email: 'jane.smith@altitutor.test', password: 'test-password',
  })).error).toBeNull();
  const { contactId, threads: [thread] } = await seedContact(db, ['unread']);
  const statuses = trackAssignments(page);
  await signIn(page);
  await page.goto(`/messages?contact=${contactId}`);
  const header = page.getByRole('group', { name: 'Conversation responsibility' });
  const headerActions = page.getByRole('group', { name: 'Conversation actions', exact: true }).filter({
    has: page.getByRole('button', { name: 'Search', exact: true }),
  });
  await assignmentButton(header).click();
  const option = page.getByRole('option', { name: assigneeName, exact: true });
  await expect(option).toBeVisible();
  expect((await otherAdmin.from('conversation_reads').insert({
    conversation_id: thread.id, staff_id: assigneeId, last_read_message_id: thread.messageId,
  })).error).toBeNull();

  await option.click();
  const feedback = page.getByText('Only unread conversations can be assigned.', { exact: true });
  await expect(feedback).toBeVisible();
  const markUnread = headerActions.getByRole('button', { name: 'Mark as unread', exact: true });
  await expect(markUnread).toBeVisible();
  expect(statuses).toEqual([400]);
  expect(await assignee(db, thread.id)).toBeNull();
  await page.getByRole('listitem').filter({ has: feedback }).getByRole('button', { name: 'Close toast' }).click();

  const markedUnread = page.waitForResponse(response =>
    new URL(response.url()).pathname === '/rest/v1/conversation_reads' &&
    response.request().method() === 'DELETE'
  );
  await markUnread.click();
  expect((await markedUnread).status()).toBe(204);
  await expect(headerActions.getByRole('button', { name: 'Mark as read', exact: true })).toBeVisible();
  await assignmentButton(header).click();
  await option.click();
  await expect(header.getByRole('button', { name: `Assign conversation, ${assigneeName}` })).toBeVisible();
  expect(statuses).toEqual([400, 204]);
  expect(await assignee(db, thread.id)).toBe(assigneeId);
});

test('rolls back the entire assignment if a thread is read just before the batch write', async ({ page, baseURL }) => {
  const db = localDatabase(baseURL, process.env.ADMIN_E2E_SERVICE_ROLE_KEY);
  const { contactId, threads: [first, second] } = await seedContact(db, ['unread', 'unread']);
  const statuses = trackAssignments(page);
  await signIn(page);
  await page.goto('/messages');
  const row = rowFor(page, contactId);
  await row.hover();
  await assignmentButton(row).click();
  await page.route('**/rest/v1/conversations?*', async route => {
    if (route.request().method() === 'PATCH') {
      const { error } = await db.from('conversation_reads').upsert({
        conversation_id: second.id, staff_id: assigneeId, last_read_message_id: second.messageId,
      }, { onConflict: 'conversation_id,staff_id' });
      expect(error).toBeNull();
    }
    await route.continue();
  });

  await page.getByRole('option', { name: assigneeName, exact: true }).click();
  await expect(page.getByText('Only unread conversations can be assigned.', { exact: true })).toBeVisible();
  expect(statuses).toEqual([400]);
  expect(await assignee(db, first.id)).toBeNull();
  expect(await assignee(db, second.id)).toBeNull();
});

test('subtracts both read routes from the navbar before its unread count refreshes', async ({ page, baseURL }) => {
  const db = localDatabase(baseURL, process.env.ADMIN_E2E_SERVICE_ROLE_KEY);
  const { contactId } = await seedContact(db, ['unread', 'unread']);
  await signIn(page);
  await page.goto('/messages');
  const link = page.getByRole('link', { name: /^Messages(?:, [0-9]+ unread conversations?)?$/ });
  await expect(link).toHaveAccessibleName(/^Messages, [0-9]+ unread conversations$/);
  const count = Number((await link.getAttribute('aria-label'))?.match(/[0-9]+/)?.[0]);
  expect(count).toBeGreaterThanOrEqual(2);
  const row = rowFor(page, contactId);
  await row.hover();
  const unreadCountRequest = '**/rest/v1/rpc/get_unread_contact_conversation_count';
  let releaseRefetch!: () => void;
  const holdRefetch = new Promise<void>(resolve => { releaseRefetch = resolve; });
  await page.route(unreadCountRequest, async route => {
    await holdRefetch;
    await route.continue();
  });
  try {
    const cleared = page.waitForResponse(response =>
      new URL(response.url()).pathname === '/rest/v1/conversations' &&
      response.request().method() === 'PATCH' &&
      response.request().postDataJSON()?.assigned_staff_id === null,
    );
    await row.getByRole('button', { name: 'Mark as read', exact: true }).click();
    expect((await cleared).status()).toBe(204);
    const remaining = count - 2;
    const expectedLabel = remaining === 0 ? 'Messages' :
      `Messages, ${remaining} unread conversation${remaining === 1 ? '' : 's'}`;
    await expect(link).toHaveAccessibleName(expectedLabel);
  } finally {
    releaseRefetch();
  }
});

for (const action of ['Mark as unread', 'Mark as read'] as const) {
  test(`refreshes the navbar without guessing the route count on ${action}`, async ({ page, baseURL }) => {
    const db = localDatabase(baseURL, process.env.ADMIN_E2E_SERVICE_ROLE_KEY);
    const markingRead = action === 'Mark as read';
    const { contactId, threads: [first] } = await seedContact(db, markingRead
      ? ['unread', 'unread']
      : ['read', 'outbound-read', 'historical-read']);
    await signIn(page);

    if (markingRead) {
      await page.evaluate(senderId => {
        sessionStorage.setItem('admin-messaging-ui', JSON.stringify({
          state: { filters: { page: { listFilter: 'all', ownedNumberFilter: senderId } } },
          version: 0,
        }));
      }, first.senderId);
      // Prevent the pre-hydration all-sender request from populating the cache.
      await page.route('**/rest/v1/conversations?**', async route => {
        const params = new URL(route.request().url()).searchParams;
        if (route.request().method() === 'GET' && params.get('select')?.includes('scheduled_message_at') &&
            !params.has('owned_number_id')) {
          await route.abort();
        } else {
          await route.continue();
        }
      });
    }

    await page.goto('/messages');
    const summary = (count: number) => count === 0 ? 'Messages' :
      `Messages, ${count} unread conversation${count === 1 ? '' : 's'}`;
    const badge = page.getByRole('link', { name: /^Messages(?:, [0-9]+ unread conversations?)?$/ });
    await expect(badge).toHaveAccessibleName(/^Messages, [0-9]+ unread conversations?$/);
    const before = Number((await badge.getAttribute('aria-label'))?.match(/[0-9]+/)?.[0]);
    const row = rowFor(page, contactId);
    await row.hover();

    let release!: () => void;
    const hold = new Promise<void>(resolve => { release = resolve; });
    const rpc = '**/rest/v1/rpc/get_unread_contact_conversation_count';
    await page.route(rpc, async route => {
      await hold;
      await route.continue();
    });
    try {
      const write = page.waitForResponse(response => {
        const pathname = new URL(response.url()).pathname;
        return markingRead
          ? pathname === '/rest/v1/conversations' && response.request().method() === 'PATCH'
          : pathname === '/rest/v1/conversation_reads' && response.request().method() === 'DELETE';
      });
      await row.getByRole('button', { name: action, exact: true }).click();
      expect((await write).status()).toBe(204);
      await expect(badge).toHaveAccessibleName(summary(before));
    } finally {
      release();
    }
    await expect(badge).toHaveAccessibleName(summary(before + (markingRead ? -2 : 1)));
  });
}

for (const surface of ['list', 'header'] as const) {
  test(`rejects a reread route before the unread snapshot refreshes in the ${surface}`, async ({ page, baseURL }) => {
    const db = localDatabase(baseURL, process.env.ADMIN_E2E_SERVICE_ROLE_KEY);
    const otherAdmin = localDatabase(baseURL, process.env.ADMIN_E2E_PUBLIC_KEY);
    expect((await otherAdmin.auth.signInWithPassword({
      email: 'jane.smith@altitutor.test', password: 'test-password',
    })).error).toBeNull();
    const { contactId, threads: [first, second] } = await seedContact(db, ['read', 'read']);
    const statuses = trackAssignments(page);
    await signIn(page);
    await page.goto(surface === 'header' ? `/messages?contact=${contactId}` : '/messages');
    const row = rowFor(page, contactId);
    const header = page.getByRole('group', { name: 'Conversation responsibility' });
    const actions = surface === 'list' ? row : page.getByRole('group', { name: 'Conversation actions', exact: true }).filter({
      has: page.getByRole('button', { name: 'Search', exact: true }),
    });
    await expect(row).toBeVisible();
    if (surface === 'list') await row.hover();
    const markUnread = actions.getByRole('button', { name: 'Mark as unread', exact: true });
    await expect(markUnread).toBeVisible();

    let assigning = false;
    let reread = false;
    let releaseInbox!: () => void;
    const holdInbox = new Promise<void>(resolve => { releaseInbox = resolve; });
    await page.route('**/rest/v1/rpc/get_unread_message_conversation_ids', async route => {
      const ids: unknown = route.request().postDataJSON()?.p_conversation_ids;
      if (assigning && !reread && Array.isArray(ids) && ids.length === 2 &&
          ids.includes(first.id) && ids.includes(second.id)) {
        const { error } = await otherAdmin.from('conversation_reads').insert({
          conversation_id: second.id, staff_id: assigneeId, last_read_message_id: second.messageId,
        });
        expect(error).toBeNull();
        reread = true;
      } else {
        // Keep the browser's list snapshot stale until the assignment settles.
        await holdInbox;
      }
      await route.continue();
    });

    try {
      const markedUnread = page.waitForResponse(response =>
        new URL(response.url()).pathname === '/rest/v1/conversation_reads' &&
        response.request().method() === 'DELETE', { timeout: 12_000 }
      );
      await markUnread.click();
      expect((await markedUnread).status()).toBe(204);
      await expect(actions.getByRole('button', { name: 'Mark as read', exact: true })).toBeVisible();
      const scope = surface === 'list' ? row : header;
      if (surface === 'list') await row.hover();
      await assignmentButton(scope).click();
      assigning = true;
      await page.getByRole('option', { name: assigneeName, exact: true }).click();
      const feedback = page.getByText('Only unread conversations can be assigned.', { exact: true });
      await expect.poll(async () => statuses.length > 0 || await feedback.isVisible()).toBe(true);
      expect(reread).toBe(true);
      expect({
        statuses,
        feedback: await feedback.isVisible(),
        assignees: [await assignee(db, first.id), await assignee(db, second.id)],
      }).toEqual({ statuses: [], feedback: true, assignees: [null, null] });
    } finally {
      releaseInbox();
    }
  });
}

for (const surface of ['list', 'header'] as const) {
  test(`assigns the live route from the ${surface} when failed-message removal exposes a historical sibling`, async ({ page, baseURL }) => {
    const db = localDatabase(baseURL, process.env.ADMIN_E2E_SERVICE_ROLE_KEY);
    const admin = localDatabase(baseURL, process.env.ADMIN_E2E_PUBLIC_KEY);
    expect((await admin.auth.signInWithPassword({
      email: 'admin@altitutor.test', password: 'test-password',
    })).error).toBeNull();
    const { contactId, contactPhone, threads: [live, historical] } = await seedContact(db, ['unread', 'historical']);
    expect((await db.from('conversation_reads').insert({
      conversation_id: historical.id, staff_id: assigneeId, last_read_message_id: historical.messageId,
    })).error).toBeNull();
    const failureId = randomUUID();
    expect((await db.from('messages').insert({
      id: failureId, conversation_id: live.id, direction: 'OUTBOUND', status: 'UNDELIVERED',
      body: 'Synthetic failed message', from_number_e164: live.senderPhone, to_number_e164: contactPhone,
    })).error).toBeNull();
    const removal = await admin.rpc('hide_staff_failed_message', { p_message_id: failureId });
    expect(removal.error).toBeNull();
    expect(removal.data).toBe(historical.id);
    const inboxUnread = await admin.rpc('get_unread_message_conversation_ids', {
      p_conversation_ids: [live.id, historical.id],
    });
    expect(inboxUnread.error).toBeNull();
    expect(inboxUnread.data).toEqual(expect.arrayContaining([live.id, historical.id]));

    const statuses = trackAssignments(page);
    await signIn(page);
    await page.goto(surface === 'header' ? `/messages?contact=${contactId}` : '/messages');
    const scope = surface === 'header'
      ? page.getByRole('group', { name: 'Conversation responsibility' })
      : rowFor(page, contactId);
    if (surface === 'list') await scope.hover();
    await assignmentButton(scope).click();
    await page.getByRole('option', { name: assigneeName, exact: true }).click();
    await expect.poll(() => statuses).toEqual([204]);
    expect(await assignee(db, live.id)).toBe(assigneeId);
    expect(await assignee(db, historical.id)).toBeNull();
    if (surface === 'header') {
      await expect(page.getByRole('region', { name: 'Messages conversation' })
        .getByText('Synthetic historical inbound', { exact: true })).toBeVisible();
    }
  });
}
