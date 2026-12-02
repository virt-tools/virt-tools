import { chromium } from 'playwright';

const url = 'http://127.0.0.1:4173/tools/kubernetes-label-selector-matcher/';
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
const errors = [];
page.on('pageerror', (error) => errors.push(String(error)));
page.on('console', (message) => { if (message.type() === 'error') errors.push('console: ' + message.text()); });
await page.goto(url, { waitUntil: 'load' });
await page.waitForFunction(() => !document.getElementById('verdict').textContent.includes('not computed'));

const read = () => page.evaluate(() => ({
  verdict: document.getElementById('verdict').textContent.trim(),
  badge: (document.querySelector('#verdict .badge') || { textContent: '' }).textContent.trim(),
  summary: document.getElementById('summary').textContent.trim(),
  errorHidden: document.getElementById('error').hidden,
  error: document.getElementById('error').textContent.trim(),
  status: document.getElementById('status').textContent.trim(),
  requirements: document.querySelectorAll('#req-rows tr').length,
  reqWrapHidden: document.getElementById('req-wrap').hidden,
  candidates: [...document.querySelectorAll('#candidate-rows tr')].map((row) =>
    [...row.querySelectorAll('td')].map((cell) => cell.textContent.trim())),
  yes: document.querySelectorAll('#candidate-rows .yes').length,
  no: document.querySelectorAll('#candidate-rows .no').length,
  labelForSelector: !!document.querySelector('label[for="selector"]'),
  h1: document.querySelectorAll('h1').length,
  header: !!document.getElementById('site-header'),
}));

const first = await read();
console.log('default:', JSON.stringify(first));
if (!first.verdict.includes('1 of 4')) throw new Error('default verdict wrong: ' + first.verdict);
if (first.requirements !== 3) throw new Error('expected 3 requirements, got ' + first.requirements);
if (first.candidates.length !== 4) throw new Error('expected 4 candidates, got ' + first.candidates.length);
if (first.yes !== 1 || first.no !== 3) throw new Error('match classes wrong');
if (first.candidates[1][0] !== 'web-2') throw new Error('name prefix not rendered');
if (!first.candidates[0][3].includes('frontend')) throw new Error('failing value not named');
if (!first.header) throw new Error('shared header did not mount');
if (first.h1 !== 1) throw new Error('expected one h1');

// A blank candidate list is refused and hides the tables.
await page.fill('#candidates', '');
await page.click('#calculate');
const refused = await read();
console.log('blank:', JSON.stringify({ errorHidden: refused.errorHidden, error: refused.error, verdict: refused.verdict, reqWrapHidden: refused.reqWrapHidden }));
if (refused.errorHidden) throw new Error('blank candidates were not refused');
if (!refused.error.includes('at least one candidate')) throw new Error('unexpected refusal: ' + refused.error);
if (refused.verdict !== 'not computed') throw new Error('result was not cleared on error');
if (!refused.reqWrapHidden) throw new Error('tables stayed visible on error');

// The example button restores the documented example.
await page.click('#example');
const example = await read();
if (!example.verdict.includes('1 of 4')) throw new Error('example did not restore: ' + example.verdict);
if (!example.errorHidden) throw new Error('error stayed visible after example');

// A selector error names the offending requirement.
await page.fill('#selector', 'tier > frontend');
await page.click('#calculate');
const badSelector = await read();
if (badSelector.errorHidden || !badSelector.error.includes('Requirement 1')) {
  throw new Error('selector error not shown: ' + JSON.stringify(badSelector));
}

// Keyboard: the submit button is reachable and Enter re-runs the result.
await page.click('#example');
await page.focus('#calculate');
const statusBefore = (await read()).status;
await page.keyboard.press('Enter');
await page.waitForTimeout(150);
const afterKeyboard = await read();
if (afterKeyboard.errorHidden !== true || afterKeyboard.verdict !== example.verdict) {
  throw new Error('keyboard submit did not re-run the result');
}
if (!afterKeyboard.status) throw new Error('status line missing after keyboard submit');

// Narrow phone width must not scroll sideways.
await page.screenshot({ path: process.env.SHOT || '/tmp/ls-page.png', fullPage: true });
await page.setViewportSize({ width: 320, height: 720 });
await page.waitForTimeout(200);
const narrow = await page.evaluate(() => ({
  scrollWidth: document.documentElement.scrollWidth,
  innerWidth: window.innerWidth,
  tableScroll: getComputedStyle(document.getElementById('candidate-wrap')).overflowX,
}));
console.log('narrow:', JSON.stringify(narrow));
if (narrow.scrollWidth > narrow.innerWidth + 1) throw new Error('horizontal overflow at 320px');

await page.screenshot({ path: process.env.SHOT_NARROW || '/tmp/ls-page-narrow.png', fullPage: false });
console.log('page errors:', errors.length ? JSON.stringify(errors) : 'none');
await browser.close();
if (errors.length) throw new Error('page reported errors');
console.log('browser probe OK');
