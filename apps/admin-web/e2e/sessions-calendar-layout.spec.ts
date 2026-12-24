import { expect, test } from '@playwright/test';

test('sessions calendar hour rows stay joined at reduced zoom', async ({ page }) => {
  await page.setViewportSize({ width: 1660, height: 1510 });
  await page.goto('/login');
  await page.getByLabel('Email').fill('admin@altitutor.test');
  await page.getByPlaceholder('Enter your password').fill('test-password');
  await page.getByRole('button', { name: 'Sign In', exact: true }).click();
  await expect(page).toHaveURL(/\/dashboard$/, { timeout: 30_000 });

  // The seed's sessions are relative to today. Use an empty week with the
  // standard 9 am to 9 pm grid so the calendar has surplus vertical space.
  await page.goto('/sessions?date=2099-06-17');
  const calendar = page.getByRole('region', { name: 'Sessions calendar grid' });
  await expect(calendar.getByText('9 AM', { exact: true })).toBeVisible();
  const zoom = page.getByRole('slider', { name: 'Calendar vertical zoom' });
  await zoom.fill('60');
  await expect(zoom).toHaveValue('60');

  const hourRows = calendar.locator(':scope > div > .contents');
  await expect(hourRows).toHaveCount(12);
  const measurements = await hourRows.evaluateAll((rows) => {
    const cells = rows.map((row) => Array.from(row.children, (cell) =>
      cell.getBoundingClientRect(),
    ));
    const offsets = cells.slice(1).flatMap((row, index) =>
      row.map((cell, column) => Math.abs(cell.top - cells[index][column].bottom)),
    );
    const [firstCell] = cells[0];
    const viewport = rows[0].parentElement?.parentElement;
    return {
      columns: cells[0].length,
      hourHeight: firstCell.height,
      viewportHeight: viewport?.clientHeight ?? 0,
      largestOffset: Math.max(...offsets),
    };
  });

  expect(measurements.columns).toBe(8);
  expect(measurements.hourHeight).toBe(60);
  expect(measurements.viewportHeight).toBeGreaterThan(12 * measurements.hourHeight + 100);
  expect(measurements.largestOffset).toBeLessThan(1);
});
