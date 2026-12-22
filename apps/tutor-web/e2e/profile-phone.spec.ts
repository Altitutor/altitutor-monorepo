import { expect, test, type Page } from '@playwright/test';

// The input library accepts this synthetic German number, but the database
// enforces the E.164 limit of 15 digits, including the country code.
const overlongPhone = '+4920000000000000';
const validPhone = overlongPhone.slice(0, -1);
const formatError = 'Enter a valid phone number with a country code and no more than 15 digits.';

async function openProfile(page: Page) {
  await page.goto('/login?next=/settings/profile');
  await page.getByLabel('Email').fill('john.doe@altitutor.test');
  await page.getByPlaceholder('Enter your password').fill('test-password');
  await page.getByRole('button', { name: 'Sign In' }).click();
  await expect(page.getByRole('heading', { name: 'Personal Information' })).toBeVisible({ timeout: 30_000 });
}

async function saveDetails(page: Page) {
  const [response] = await Promise.all([
    page.waitForResponse((response) =>
      new URL(response.url()).pathname === '/api/profile' && response.request().method() === 'PATCH'),
    page.getByRole('button', { name: 'Save Changes' }).click(),
  ]);
  return response;
}

test('the Tutor profile form explains the database phone format rejection', async ({ page }) => {
  await openProfile(page);
  await page.getByRole('button', { name: 'Edit' }).click();
  await page.locator('input[type="tel"]').fill(overlongPhone);

  const response = await saveDetails(page);

  expect(await response.json(), `PATCH status ${response.status()}`).toEqual({ error: formatError });
  expect(response.status()).toBe(400);
  await expect(page.getByText(formatError).first()).toBeVisible();
  await expect(page.getByRole('button', { name: 'Save Changes' })).toBeEnabled();
});

test('a phone-only PATCH returns a safe, actionable format error', async ({ page }) => {
  await openProfile(page);
  const response = await page.request.patch('/api/profile', {
    data: { phone_number: overlongPhone },
  });

  expect(await response.json(), `PATCH status ${response.status()}`).toEqual({ error: formatError });
  expect(response.status()).toBe(400);
});

test('a Tutor can save a valid phone and clear it from the form', async ({ page }) => {
  await openProfile(page);
  const original = await page.request.get('/api/profile');
  expect(original.ok()).toBe(true);
  const { data } = await original.json();

  try {
    await page.getByRole('button', { name: 'Edit' }).click();
    const phoneInput = page.locator('input[type="tel"]');
    await phoneInput.fill(validPhone);
    const saved = await saveDetails(page);
    expect(saved.status()).toBe(200);
    expect((await saved.json()).data.phone).toBe(validPhone);

    await page.reload();
    await page.getByRole('button', { name: 'Edit' }).click();
    expect((await phoneInput.inputValue()).replace(/\D/g, '')).toBe(validPhone.slice(1));
    await phoneInput.fill('');
    const cleared = await saveDetails(page);
    expect(cleared.status()).toBe(200);
    expect((await cleared.json()).data.phone).toBeNull();
    const profile = await page.request.get('/api/profile');
    expect((await profile.json()).data.phone).toBeNull();
  } finally {
    const restored = await page.request.patch('/api/profile', { data: { phone_number: data.phone } });
    expect(restored.ok()).toBe(true);
  }
});
