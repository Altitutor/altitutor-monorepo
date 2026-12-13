import { expect, test as base } from '@playwright/test';
import { ownedPdfDatabase, resourcePdfTest, signInForResource, expectResourcePages, captureRuntimeErrors, expectResourcePageZoom } from '../../../scripts/e2e/resource-pdf';

const test = resourcePdfTest('TUTOR');

test('a tutor reads both resource PDF pages and reopens the file @compat', async ({ page, browserName, resourcePdf }) => {
  const errors = captureRuntimeErrors(page);
  await signInForResource(page, resourcePdf.href, 'john.doe@altitutor.test');
  const viewer = page.getByLabel(resourcePdf.filename, { exact: true });
  await expectResourcePages(viewer);
  await page.setViewportSize({ width: 390, height: 844 });
  await expectResourcePages(viewer);
  await expectResourcePageZoom(page, viewer, browserName);
  await page.getByRole('link', { name: 'Resources', exact: true }).last().click();
  await expect(page).toHaveURL((url) => url.pathname === '/resources');
  await expect(page.getByRole('heading', { level: 1, name: 'Resources', exact: true })).toBeVisible();
  await page.goto(resourcePdf.href);
  await expectResourcePages(viewer);
  await page.reload();
  await expectResourcePages(viewer);
  const screenshot = test.info().outputPath('resource-pages.png');
  await viewer.screenshot({ path: screenshot });
  await test.info().attach('Rendered resource pages', { path: screenshot, contentType: 'image/png' });
  expect(errors).toEqual([]);
});

const subtopicTest = resourcePdfTest('TUTOR', '30000000-0000-0000-0000-000000000010');

subtopicTest('a tutor searches and browses to a resource file', async ({ page, resourcePdf }) => {
  await signInForResource(page, '/resources', 'john.doe@altitutor.test');
  const openPalette = page.getByRole('button', { name: 'Open quick navigator' });
  await openPalette.click();
  const search = page.getByRole('combobox', { name: 'Search pages and resources' });
  await search.fill('Functions and Graphs');
  await expect(page.getByRole('option', { name: /Resources.*Functions and Graphs 12MATH$/ })).toBeVisible();
  await expect(page.getByRole('option', { name: /Resources.*Functions and Graphs Flashcards/ })).toBeVisible();
  await search.fill('12MATH 1.1');
  await expect(page.getByRole('option', { name: /Resources.*Linear Functions/ }).first()).toBeVisible();
  await search.fill(resourcePdf.filename);
  const fileResult = page.getByRole('option', { name: new RegExp(resourcePdf.filename) });
  await expect(fileResult).toContainText('Resources');
  await expect(fileResult).toContainText('Mathematical Methods');
  await expect(fileResult).toContainText('Functions and Graphs');
  await expect(fileResult).toContainText('Linear Functions');
  await search.press('Escape');
  await expect(search).toBeHidden();

  await openPalette.click();
  await page.getByRole('option', { name: 'Resources', exact: true }).click();
  const scope = page.getByRole('navigation', { name: 'Search scope' });
  await search.fill('Mathematical Methods');
  await page.getByRole('option', { name: /Mathematical Methods/ }).click();
  await search.fill('Linear Functions');
  const matchingTopic = page.getByRole('option', { name: /Linear Functions/ });
  await expect(matchingTopic).toContainText('Functions and Graphs');
  await matchingTopic.click();
  await expect(scope.getByRole('button', { name: /Linear Functions/ })).toHaveAttribute('aria-current', 'location');
  await search.press('Escape');
  await expect(scope.getByRole('button', { name: /Functions and Graphs/ })).toHaveAttribute('aria-current', 'location');
  await page.getByRole('option', { name: /Linear Functions/ }).click();
  await expect(scope.getByRole('button', { name: /Linear Functions/ })).toHaveAttribute('aria-current', 'location');
  await search.fill(resourcePdf.filename);
  await fileResult.click();
  await expect(page).toHaveURL((url) => url.pathname === resourcePdf.href);
  await expectResourcePages(page.getByLabel(resourcePdf.filename, { exact: true }));
});

base('Quick Navigator keeps ranked topic selection and traps focus after a resize', async ({ page, baseURL }) => {
  const database = ownedPdfDatabase('TUTOR', baseURL);
  const topicId = '30000000-0000-0000-0000-000000000010';
  const { data: topic } = await database.from('topics').select('name').eq('id', topicId).single().throwOnError();
  await database.from('topics').update({ name: 'Topics' }).eq('id', topicId).throwOnError();
  try {
    await signInForResource(page, '/classes', 'john.doe@altitutor.test');
    const trigger = page.getByRole('button', { name: 'Open quick navigator' });
    await trigger.focus();
    await trigger.press('Enter');
    const navigator = page.getByRole('dialog', { name: 'Quick Navigator' });
    const search = navigator.getByRole('combobox');
    await expect(search).toBeFocused();
    await expect(search).toHaveCSS('border-top-width', '0px');
    await expect(search.locator('..')).not.toHaveCSS('box-shadow', 'none');
    await search.fill('Topics');
    await expect(navigator.getByRole('option', { name: 'Resources', exact: true })).toHaveCount(1);
    await expect(navigator.getByRole('option', { selected: true })).toHaveText(/1\.1 Topics/);
    await search.press('Enter');
    await expect(navigator.getByRole('button', { name: /1\.1 Topics/ })).toHaveAttribute('aria-current', 'location');

    await navigator.getByRole('button', { name: 'Search', exact: true }).click();
    await page.setViewportSize({ width: 390, height: 844 });
    const done = navigator.getByRole('button', { name: 'Done', exact: true });
    await expect(search).toBeFocused();
    await search.press('Tab');
    await expect(done).toBeFocused();
    await done.press('Shift+Tab');
    await expect(search).toBeFocused();
    expect(await page.evaluate(() => matchMedia('(pointer: fine)').matches)).toBe(true);
    await search.press('Tab');
    await expect(done).toBeFocused();
    await page.setViewportSize({ width: 1024, height: 768 });
    await expect(done).toBeHidden();
    await expect(search).toBeFocused();
    await search.press('Tab');
    await expect(search).toBeFocused();
    await search.press('Escape');
    await expect(navigator).toBeHidden();
    await expect(trigger).toBeFocused();
  } finally {
    await database.from('topics').update({ name: topic.name }).eq('id', topicId).throwOnError();
  }
});

base.describe('Quick Navigator on narrow touch', () => {
  base.use({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 844 } });

  base('places Done above search and Open Resources below subjects', async ({ page }) => {
    await signInForResource(page, '/classes', 'john.doe@altitutor.test');
    const trigger = page.getByRole('button', { name: 'Open quick navigator' });
    await trigger.tap();
    const navigator = page.getByRole('dialog', { name: 'Quick Navigator' });
    const search = navigator.getByRole('combobox');
    const done = navigator.getByRole('button', { name: 'Done', exact: true });
    await expect(search).toBeFocused();
    await expect(search).toHaveCSS('border-top-width', '0px');
    await expect(navigator.getByRole('option', { name: 'Resources', exact: true })).toHaveCount(1);
    const searchBounds = await search.boundingBox();
    const doneBounds = await done.boundingBox();
    expect(doneBounds!.y + doneBounds!.height).toBeLessThanOrEqual(searchBounds!.y);

    await navigator.getByRole('option', { name: 'Resources', exact: true }).tap();
    const subjects = navigator.getByRole('listbox');
    await expect(subjects.getByRole('option').first()).toBeVisible();
    const openResources = navigator.getByRole('button', { name: 'Open Resources', exact: true });
    await expect(openResources).toBeInViewport();
    await expect(done).toBeInViewport();
    const subjectBounds = await subjects.boundingBox();
    expect((await openResources.boundingBox())!.y).toBeGreaterThan(subjectBounds!.y);
    const screenshot = base.info().outputPath('touch-quick-navigator.png');
    await page.screenshot({ path: screenshot, animations: 'disabled' });
    await base.info().attach('Narrow touch Resources', { path: screenshot, contentType: 'image/png' });
    await done.tap();
    await expect(navigator).toBeHidden();
    await expect(trigger).toBeFocused();

    await trigger.tap();
    await navigator.getByRole('option', { name: 'Resources', exact: true }).tap();
    await openResources.tap();
    await expect(page).toHaveURL((url) => url.pathname === '/resources');
  });
});
