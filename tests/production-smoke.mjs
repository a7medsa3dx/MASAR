import assert from 'node:assert/strict';
import { chromium } from 'playwright';

const baseURL = process.env.TEAMHUB_URL || 'https://el-lithy-group.pages.dev';
const browser = await chromium.launch({ headless: true });
const errors = [];

try {
  const context = await browser.newContext({
    viewport: { width: 1365, height: 900 },
    serviceWorkers: 'allow'
  });
  const page = await context.newPage();
  page.on('pageerror', error => errors.push(error.message));

  const response = await page.goto(baseURL, { waitUntil: 'domcontentloaded', timeout: 60000 });
  assert.ok(response && response.ok(), `Production returned HTTP ${response?.status()}`);
  await page.waitForSelector('#loginSection, #homeWidgets', { timeout: 30000 });
  assert.match(await page.title(), /Masar/);

  const loginState = await page.locator('#loginSection').isVisible().catch(() => false);
  if (loginState) {
    for (const selector of ['#loginForm', '#employeeCode', '#password', '#loginButton']) {
      assert.equal(await page.locator(selector).count(), 1, `Missing login control: ${selector}`);
    }
  }

  const manifest = await page.evaluate(async () => {
    const link = document.querySelector('link[rel="manifest"]');
    if (!link) return null;
    const response = await fetch(link.href, { cache: 'no-store' });
    return response.ok ? response.json() : null;
  });
  assert.ok(manifest, 'PWA manifest is missing or unavailable');
  assert.equal(manifest.name, 'Masar');
  assert.equal(manifest.short_name, 'Masar');
  if (loginState) assert.equal((await page.locator('main.container > h1').textContent()).trim(), 'Masar');

  await page.waitForTimeout(2500);
  assert.deepEqual(errors, [], `Uncaught browser errors: ${errors.join(' | ')}`);

  await page.setViewportSize({ width: 390, height: 844 });
  await page.waitForTimeout(300);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  assert.ok(overflow <= 2, `Unexpected horizontal overflow on mobile: ${overflow}px`);

  console.log(`Production smoke test passed: ${baseURL}`);
  console.log(`Page title: ${await page.title()}; manifest: ${manifest.short_name || manifest.name}`);
  await context.close();
} finally {
  await browser.close();
}
