import { expect, type Response } from '@playwright/test';
import { expectResourcePages, resourcePdfTest, signInForResource } from '../../../scripts/e2e/resource-pdf';

const test = resourcePdfTest('STUDENT');
const diagnosticEnabled = process.env.STUDENT_E2E_RESOURCE_DIAGNOSTICS === 'true';
const diagnosticTitle = 'Student resource file read diagnostic';

test('observes a denied file read, rendered PDF retry, and recovered preview', async ({ page, baseURL, resourcePdf }) => {
  test.setTimeout(90_000);
  const appOrigin = new URL(baseURL!).origin;
  const apiOrigin = new URL(process.env.STUDENT_E2E_SUPABASE_URL!).origin;
  const envelopes: Record<string, unknown>[] = [];
  await page.route('http://127.0.0.1:65530/**', (route) => {
    const eventLine = route.request().postData()?.split('\n')
      .find(line => line.includes(`"message":"${diagnosticTitle}"`));
    if (eventLine) envelopes.push(JSON.parse(eventLine));
    return route.fulfill({
      status: 200,
      headers: {
        'Access-Control-Allow-Origin': appOrigin,
        'Access-Control-Allow-Methods': 'POST, OPTIONS',
        'Access-Control-Allow-Headers': 'content-type',
      },
      body: '{}',
    });
  });

  const isFileLookup = (url: URL) => url.origin === apiOrigin &&
    url.pathname === '/rest/v1/vstudent_topics_files' && url.searchParams.has('code');
  let denyLookup = true;
  const pdfRetry: { lookup?: Promise<Response> } = {};
  await page.route(isFileLookup, route => denyLookup
    ? route.fulfill({ status: 401, json: { code: '42501', message: 'Synthetic denial' } })
    : route.fallback());
  await page.route(url => url.origin === apiOrigin && url.pathname.includes('/storage/v1/object/') &&
    url.pathname.endsWith(resourcePdf.storagePath), async route => {
    if (route.request().method() !== 'GET') return route.fallback();
    if (!pdfRetry.lookup) return route.fulfill({ status: 400, json: { message: 'Synthetic PDF download failure' } });
    await pdfRetry.lookup;
    return route.fallback();
  });

  await signInForResource(page, resourcePdf.href, 'alice.williams@student.test');
  await expect(page.getByRole('heading', { name: 'Couldn’t verify resource access' })).toBeVisible({ timeout: 25_000 });
  denyLookup = false;
  await page.getByRole('button', { name: 'Try again', exact: true }).click();
  const viewer = page.getByLabel(resourcePdf.filename, { exact: true });
  const retryFile = page.getByRole('button', { name: 'Retry file', exact: true }).and(page.locator(':enabled'));
  const retryPdf = viewer.getByRole('button', { name: 'Retry PDF', exact: true });
  await expect(retryFile.or(retryPdf)).toBeVisible({ timeout: 25_000 });
  if (await retryFile.isVisible()) await retryFile.click();
  await expect(retryPdf).toBeVisible({ timeout: 25_000 });
  expect(envelopes).toHaveLength(0);

  pdfRetry.lookup = page.waitForResponse(response => isFileLookup(new URL(response.url())) && response.ok());
  await retryPdf.click();
  await pdfRetry.lookup;
  await expectResourcePages(viewer);

  if (diagnosticEnabled) {
    await expect.poll(() => envelopes.length).toBe(1);
    const event = envelopes[0];
    expect(Object.keys(event).sort()).toEqual(
      ['contexts', 'environment', 'event_id', 'fingerprint', 'level', 'message', 'platform', 'release', 'tags', 'timestamp'],
    );
    expect(event).toMatchObject({
      message: diagnosticTitle,
      release: process.env.STUDENT_E2E_DIAGNOSTIC_HEAD,
      contexts: {
        student_resource_file: {
          status: 401,
          sql_code: '42501',
          denied: { browserSession: 'present', credential: 'authenticated_claim' },
          lastPresentation: 'pdf_ready',
          presentation: expect.arrayContaining([{ state: 'pdf_retry', ms: expect.any(Number) }]),
          disposition: 'preview_recovered',
        },
      },
    });
    const encoded = JSON.stringify(event, null, 2);
    expect(encoded).not.toContain(resourcePdf.filename);
    expect(encoded).not.toContain(resourcePdf.href);
    expect(encoded).not.toMatch(/bearer|student\.test|localhost|127\.0\.0\.1|cookie|refresh_token|Synthetic denial|replay/i);
    await test.info().attach('Sanitized opt-in envelope', { body: encoded, contentType: 'application/json' });
  } else {
    expect(envelopes).toHaveLength(0);
    await test.info().attach('Flag-off control', {
      body: JSON.stringify({ head: process.env.STUDENT_E2E_DIAGNOSTIC_HEAD, showedPdfRetry: true, renderedPages: 2, envelopes: 0 }),
      contentType: 'application/json',
    });
  }
});
