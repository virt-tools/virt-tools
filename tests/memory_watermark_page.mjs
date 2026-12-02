import assert from 'node:assert/strict';
import { chromium } from 'playwright';

const baseURL = process.env.BASE_URL || 'http://127.0.0.1:4173';
const browser = await chromium.launch({ headless: true });
const context = await browser.newContext({ serviceWorkers: 'block', locale: 'en-US', viewport: { width: 390, height: 900 } });
const page = await context.newPage();
const errors = [];
page.on('pageerror', (error) => errors.push(error.message));
const text = async (selector) => (await page.locator(selector).innerText()).trim();
const fill = async (selector, value) => page.locator(selector).fill(String(value));

await page.goto(`${baseURL}/tools/memory-watermark-planner/`);
await page.locator('#site-header[data-ready=true]').waitFor();

// Default render: 16 GiB single zone at the kernel defaults.
assert.equal(await text('#high'), '48.77');
assert.match(await text('#high-alt'), /low mark of 32\.38 MiB/);
assert.equal(await text('#min'), '16.00 MiB (4096 pages)');
assert.equal(await text('#gap'), '16.38 MiB (4194 pages)');
assert.equal(await text('#low'), '32.38 MiB');
assert.equal(await text('#promo'), '65.15 MiB');
assert.equal(await text('#share'), '0.3 %');
assert.equal(await text('#bound-badge'), 'SCALE FACTOR SETS THE GAP');
assert.match(await text('#foot'), /The gap is set by the scale term \(4194 pages\), which beats a quarter of the min watermark \(1024 pages\)/);

// The quarter-min floor wins on a small zone at a tiny scale.
await fill('#lowmem', 8192); await fill('#zone', 1024); await fill('#minfree', 32768); await fill('#scale', 1);
assert.equal(await text('#high'), '6.00');
assert.equal(await text('#bound-badge'), 'QUARTER-MIN FLOOR SETS THE GAP');

// The example button: 32 GiB host, 30000 MiB Normal zone.
await page.getByRole('button', { name: 'Load example' }).click();
assert.equal(await text('#high'), '89.30');
assert.equal(await text('#bound-badge'), 'SCALE FACTOR SETS THE GAP');

// Refusals hide the result.
await page.locator('#lowmem').fill('');
assert.match(await text('#err'), /whole number of MiB/);
assert.equal(await page.locator('#out').isVisible(), false);
await fill('#lowmem', 8192); await fill('#zone', 16384);
assert.match(await text('#err'), /cannot be larger than the lowmem total/);
assert.equal(await page.locator('#out').isVisible(), false);

// Keyboard: Enter submits from a field.
await fill('#lowmem', 16384); await fill('#zone', 16384); await fill('#minfree', 16384); await fill('#scale', 10);
await page.locator('#scale').press('Enter');
assert.equal(await text('#high'), '48.77');

// Sources render from the catalog under the localized heading.
assert.equal(await page.locator('.tool-sources h2').innerText(), 'Sources');
assert.equal(await page.locator('.tool-sources a').count(), 2);

// 320 px stays inside the viewport.
await page.setViewportSize({ width: 320, height: 720 });
assert.equal(await page.evaluate(() => document.scrollingElement.scrollWidth), 320);
assert.equal(await page.evaluate(() => window.innerWidth), 320);

assert.deepEqual(errors, [], 'no page errors');
console.log('page probe: default 48.77 MiB, floor 6.00 MiB, example 89.30 MiB, refusals, Enter key, 2 sources, 320 px fits');
await browser.close();
