import { randomInt, randomUUID } from 'node:crypto';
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
  return createClient<Database>(url, key, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
}

async function seedContact(db: ReturnType<typeof localDatabase>, readStates: boolean[]) {
  const contactPhone = `+614${randomInt(10_000_000, 99_999_990)}`;
  const contactId = randomUUID();
  expect((await db.from('contacts').insert({
    id: contactId, phone_e164: contactPhone, contact_type: 'OTHER',
  })).error).toBeNull();

  const threads = [];
  for (const read of readStates) {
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
    expect((await db.from('messages').insert({
      id: messageId, conversation_id: id, direction: 'INBOUND', status: 'RECEIVED',
      body: 'Synthetic assignment test message',
      from_number_e164: contactPhone, to_number_e164: senderPhone,
    })).error).toBeNull();
    if (read) {
      expect((await db.from('conversation_reads').insert({
        conversation_id: id, staff_id: assigneeId, last_read_message_id: messageId,
      })).error).toBeNull();
    }
    threads.push({ id, messageId });
  }
  return { contactId, threads };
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
  const { contactId, threads: [unread, read] } = await seedContact(db, [false, true]);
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
  const { contactId, threads: [thread] } = await seedContact(db, [false]);
  const statuses = trackAssignments(page);
  await signIn(page);
  await page.goto(`/messages?contact=${contactId}`);
  await assignmentButton(page.getByRole('group', { name: 'Conversation responsibility' })).click();
  const option = page.getByRole('option', { name: assigneeName, exact: true });
  await expect(option).toBeVisible();
  expect((await otherAdmin.from('conversation_reads').insert({
    conversation_id: thread.id, staff_id: assigneeId, last_read_message_id: thread.messageId,
  })).error).toBeNull();

  await option.click();
  await expect(page.getByText('Only unread conversations can be assigned.', { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Mark as unread', exact: true }).first()).toBeVisible();
  expect(statuses).toEqual([400]);
  expect(await assignee(db, thread.id)).toBeNull();
});

test('rolls back the entire assignment if a thread is read just before the batch write', async ({ page, baseURL }) => {
  const db = localDatabase(baseURL, process.env.ADMIN_E2E_SERVICE_ROLE_KEY);
  const { contactId, threads: [first, second] } = await seedContact(db, [false, false]);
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
