import assert from 'node:assert/strict';
import { spawn, execFileSync } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright-core';

const dir = await mkdtemp(join(tmpdir(), 'khh-browser-'));
const port = process.env.TEST_PORT || '3199';
const base = 'http://127.0.0.1:' + port;
const wrangler = './node_modules/.bin/wrangler';
let server;
let browser;
let logs = '';
try {
  execFileSync(wrangler, ['d1', 'migrations', 'apply', 'DB', '--local', '--persist-to', dir], { stdio: 'ignore' });
  execFileSync(wrangler, ['d1', 'execute', 'DB', '--local', '--persist-to', dir, '--file', 'scripts/demo.sql'], { stdio: 'ignore' });
  server = spawn(wrangler, ['dev', '--ip', '127.0.0.1', '--port', port, '--persist-to', dir,
    '--var', 'MOCK_EMAIL:1', '--var', 'LOCAL_ADMIN:1'], { stdio: ['ignore', 'pipe', 'pipe'] });
  server.stdout.on('data', chunk => { logs += chunk; });
  server.stderr.on('data', chunk => { logs += chunk; });
  let ready = false;
  for (let attempt = 0; attempt < 100 && server.exitCode === null; attempt++) {
    try {
      if ((await fetch(base + '/order')).ok) {
        ready = true;
        break;
      }
    } catch {
      // Wrangler can take a few seconds to bind.
    }
    await new Promise(resolve => setTimeout(resolve, 150));
  }
  assert.ok(ready, 'Local Worker did not start');

  browser = await chromium.launch({
    executablePath: process.env.CHROMIUM_PATH || '/usr/bin/chromium',
    args: ['--no-sandbox', '--disable-dev-shm-usage']
  });
  const page = await browser.newPage({ viewport: { width: 320, height: 780 }, isMobile: true, hasTouch: true });
  page.setDefaultTimeout(10000);
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  const assertLayout = async (route, width) => {
    await page.setViewportSize({ width, height: 850 });
    await page.goto(base + route);
    await page.evaluate(async () => { await document.fonts.ready; });
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
      route + ' had horizontal overflow at ' + width + 'px');
  };

  for (const width of [320, 375, 390, 768, 1440]) {
    await assertLayout('/order', width);
    const logo = page.locator('.site-header').getByRole('img', { name: 'Kanarra Heights Homestead' });
    assert.equal(await logo.getAttribute('src'), '/khh-logo.svg');
    assert.ok(await logo.evaluate(img => img.complete && img.naturalWidth > 0));
    assert.equal(await page.locator('main img').count(), 0);
    assert.equal(await page.locator('.hero .eyebrow').textContent(), 'Kanarraville, Utah');
    assert.match(await page.locator('.hero-description').textContent(), /market pickup in Cedar City/);
    assert.equal(await page.locator('.hero h1').evaluate(heading => getComputedStyle(heading).color), 'rgb(47, 34, 31)');
    assert.equal(await page.locator('.bread').count(), 19);
    assert.equal(await page.getByText('Sold out', { exact: true }).count(), 1);
    const dip = page.locator('.bread').filter({ hasText: 'Chili Oil (This is a dip)' });
    assert.equal(await dip.locator('strong').textContent(), '$7.00');
    assert.ok(await page.getByRole('button', { name: 'Add one Plain' }).evaluate(
      button => button.getBoundingClientRect().height >= 44
    ));
    await assertLayout('/admin', width);
    await assertLayout('/admin?view=flavors', width);
    await assertLayout('/admin?view=orders', width);
    console.log('Storefront and three dashboard views fit at ' + width + 'px.');
  }

  await assertLayout('/order', 390);
  if (process.env.SCREENSHOT_DIR) await page.screenshot({ path: join(process.env.SCREENSHOT_DIR, 'storefront-mobile.png'), fullPage: true });
  await page.getByRole('button', { name: 'Add one Plain' }).click();
  await page.getByRole('button', { name: 'Add one Garlic Herb' }).click();
  await page.getByRole('button', { name: 'Add one Plain' }).click();
  assert.equal(await page.locator('#order-total').textContent(), '$33.00');
  await page.getByRole('button', { name: 'Remove one Plain' }).click();
  assert.equal(await page.locator('#order-total').textContent(), '$23.00');
  await page.reload();
  assert.equal(await page.locator('#order-total').textContent(), '$23.00');
  await page.getByLabel('Name', { exact: true }).fill('Mock mobile shopper');
  await page.getByLabel('Email', { exact: true }).fill('mobile@example.test');

  const lostResponse = async route => {
    const response = await route.fetch();
    assert.equal(response.status(), 200);
    await route.abort();
  };
  await page.route('**/api/order', lostResponse, { times: 1 });
  await page.getByRole('button', { name: 'Place pickup order' }).click();
  await page.getByRole('alert').getByText(/couldn’t confirm/).waitFor();
  await page.getByRole('button', { name: 'Retry confirmation' }).click();
  await page.getByRole('heading', { name: 'Order confirmed' }).waitFor();
  assert.ok(await page.getByRole('link', { name: 'Pay with Venmo' }).isVisible());

  await assertLayout('/admin?view=orders', 390);
  const card = page.locator('.order-details').filter({ hasText: 'Mock mobile shopper' });
  assert.equal(await card.count(), 1);
  await card.getByLabel('Paid', { exact: true }).check();
  await card.getByLabel('Picked up').check();
  await card.getByRole('button', { name: 'Save status' }).click();
  await page.getByText('Changes saved.').waitFor();
  assert.ok(await card.getByLabel('Paid', { exact: true }).isChecked());
  assert.ok(await card.getByLabel('Picked up').isChecked());

  await assertLayout('/admin?view=flavors', 390);
  await page.getByText('Add a flavor', { exact: true }).click();
  const form = page.locator('details[open] form');
  await form.getByLabel('Flavor name').fill('Mock Cinnamon');
  await form.getByLabel('Price in USD').fill('12.50');
  await form.getByLabel('Description').fill('Mock loaf for layout tests.');
  await form.getByRole('button', { name: 'Add flavor' }).click();
  await page.getByText('Mock Cinnamon · $12.50').waitFor();
  await page.getByRole('link', { name: 'Markets', exact: true }).click();
  const row = page.locator('.menu-row').filter({ hasText: 'Mock Cinnamon' });
  await row.getByLabel('Inventory limit').fill('4');
  await row.getByRole('button', { name: 'Add to menu' }).click();
  await page.getByText('Changes saved.').waitFor();
  await page.getByRole('button', { name: 'Close ordering' }).click();
  await page.getByText('Ordering closed', { exact: true }).waitFor();
  await page.goto(base + '/order');
  await page.getByText('Ordering for this market is closed.').waitFor();
  assert.equal(await page.getByRole('button', { name: 'Place pickup order' }).count(), 0);
  assert.deepEqual(errors, []);
  console.log('Mobile checkout, lost-response recovery, staff workflow and closed ordering passed.');
} catch (error) {
  console.error(logs);
  throw error;
} finally {
  await browser?.close();
  if (server && server.exitCode === null) {
    const stopped = new Promise(resolve => server.once('exit', resolve));
    server.kill('SIGTERM');
    await stopped;
  }
  await rm(dir, { recursive: true, force: true });
}
