import { expect } from '@playwright/test';
import { resourcePdfTest, signInForResource, expectResourcePages, captureRuntimeErrors, expectResourcePageZoom } from '../../../scripts/e2e/resource-pdf';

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
  await expect(page.getByRole('option', { name: /Files.*Functions and Graphs/ })).toBeVisible();
  await search.fill('12MATH 1.1');
  await expect(page.getByRole('option', { name: /Files.*Linear Functions/ }).first()).toBeVisible();
  await search.fill(resourcePdf.filename);
  const fileResult = page.getByRole('option', { name: new RegExp(resourcePdf.filename) });
  await expect(fileResult).toContainText('Files');
  await expect(fileResult).toContainText('Mathematical Methods');
  await expect(fileResult).toContainText('Functions and Graphs');
  await expect(fileResult).toContainText('Linear Functions');
  await search.press('Escape');
  await expect(search).toBeHidden();

  await openPalette.click();
  await page.getByRole('option', { name: 'Subjects', exact: true }).click();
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
