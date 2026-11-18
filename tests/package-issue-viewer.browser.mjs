// Run with node --test and an existing Playwright/Chromium installation.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { build } from 'esbuild';

test('package catalog issue viewer preserves modal behavior', async t => {
  const { chromium } = createRequire(import.meta.url)('playwright');
  const bundle = await build({ entryPoints: ['src/client/packages-ui.ts'], bundle: true, format: 'esm', write: false });
  const browser = await chromium.launch({ executablePath: process.env.UI_BASE_CHROMIUM_PATH });
  t.after(() => browser.close());
  const page = await browser.newPage();
  page.setDefaultTimeout(4000);
  const filePath = '<img src=x>';
  const issues = ['First & second', 'Last'];
  await page.route('http://package-viewer.test/**', route => {
    const pathname = new URL(route.request().url()).pathname;
    if (pathname === '/module.js') return route.fulfill({ contentType: 'text/javascript', body: bundle.outputFiles[0].text });
    if (pathname === '/api/package-catalog') return route.fulfill({ json: { entries: [], foundationSources: [], rejected: [{ filePath, issues }] } });
    return route.fulfill({ contentType: 'text/html', body: '<button id="background" onclick="this.dataset.clicked = 1">Background</button><main></main><script type="module">import { mountGlobalPackages } from "/module.js"; mountGlobalPackages(document.querySelector("main"));</script>' });
  });
  await page.goto('http://package-viewer.test/');
  const opener = page.locator('[data-rejected-issue]');
  await opener.click();
  const modal = page.getByRole('dialog', { name: 'Rejected manifest' });
  await modal.waitFor();
  const viewer = page.locator('uib-dialog#packageIssueDialog');
  assert.deepEqual(await viewer.locator('li').allTextContents(), [filePath, ...issues]);
  assert.equal(await viewer.locator('img').count(), 0);
  const close = modal.getByRole('button', { name: 'Close', exact: true });
  assert.equal(await close.evaluate(el => el.matches(':focus')), true);
  for (const key of ['Tab', 'Tab', 'Shift+Tab', 'Shift+Tab']) {
    await page.keyboard.press(key);
    assert.equal(await page.evaluate(() => !document.activeElement.matches('#background, [data-rejected-issue]')), true);
  }
  await page.mouse.click(3, 3);
  assert.equal(await modal.isVisible(), true);
  assert.equal(await page.locator('#background').getAttribute('data-clicked'), null);
  await page.keyboard.press('Escape');
  await modal.waitFor({ state: 'hidden' });
  assert.equal(await opener.evaluate(el => el.matches(':focus')), true);

  const previous = await viewer.elementHandle();
  await opener.click();
  assert.equal(await previous.evaluate(el => el.isConnected), false);
  assert.equal(await viewer.count(), 1);
  await close.click();
  await modal.waitFor({ state: 'hidden' });
  assert.equal(await opener.evaluate(el => el.matches(':focus')), true);
});
