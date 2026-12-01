/* Regression checks for the Grow Light PPFD & DLI Calculator.
 *
 * Expected numbers come from an independent implementation of the photon
 * arithmetic in this file (DLI = PPFD × seconds / 1e6), not from the page's
 * own helpers, plus the worked examples published by Purdue Extension and
 * Virginia Cooperative Extension.
 */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'grow-light-dli-calculator';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* dli-core:start */';
const endMarker = '/* dli-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const coreSource = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\.|localStorage|fetch\(|XMLHttpRequest/.test(coreSource),
  'the core stays free of DOM, storage and network access');
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(coreSource + '\nmodule.exports = DLICore;', sandbox);
const C = sandbox.module.exports;

// ---- Independent oracle: seconds-based photon arithmetic.
const SECONDS_PER_HOUR = 3600;
const MICROMOLES_PER_MOLE = 1000000;
const oracleDli = (ppfd, hours) => (ppfd * hours * SECONDS_PER_HOUR) / MICROMOLES_PER_MOLE;
const oraclePpfd = (dli, hours) => (dli * MICROMOLES_PER_MOLE) / (hours * SECONDS_PER_HOUR);
const oracleHours = (dli, ppfd) => (dli * MICROMOLES_PER_MOLE) / (ppfd * SECONDS_PER_HOUR);

const compare = (actual, expected, label, tolerance) => {
  if (expected && typeof expected === 'object' && !Array.isArray(expected)) {
    assert.ok(actual && typeof actual === 'object', `${label}: expected an object`);
    for (const key of Object.keys(expected)) compare(actual[key], expected[key], `${label}.${key}`, tolerance);
    return;
  }
  if (typeof expected === 'number') {
    assert.ok(typeof actual === 'number' && Number.isFinite(actual), `${label}: not a finite number (${actual})`);
    assert.ok(Math.abs(actual - expected) <= (tolerance === undefined ? 1e-6 : tolerance),
      `${label}: ${actual} is not ${expected}`);
    return;
  }
  assert.equal(actual, expected, label);
};
const run = (input) => C.build(input);

// ---- Catalog record.
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record missing');
assert.equal(record.name, 'Grow Light PPFD & DLI Calculator');
assert.equal(record.category, 'Home & Garden');
assert.equal(record.subcategory, 'Estimation & calculation');
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.equal(record.reviewedAt, null);
assert.equal(record.listed, true);
assert.ok(record.tags.includes('ppfd') && record.tags.includes('dli'), 'tags name both quantities');
assert.ok(record.tags.includes('daily-light-integral'), 'the long spelling is a tag');
assert.ok(record.aliases.includes('DLI Calculator') && record.aliases.includes('PPFD Calculator'),
  'aliases cover both search spellings');
assert.ok(record.aliases.length >= 8, 'aliases cover the search spellings');
assert.ok(record.method.length > 1000, 'method records the relation and the limits');
assert.ok(record.method.includes('0.0036'), 'method states the per-hour constant');
assert.ok(record.method.includes('0.0864'), 'method states the per-day constant');
assert.ok(typeof record.guidance === 'string' && record.guidance.length > 60, 'guidance states the limits');
assert.equal(record.sources.length, 2, 'two sources');
for (const source of record.sources) {
  assert.match(source.url, /^https:\/\//, 'source has an https URL');
  assert.ok(source.title.length > 80, 'source title is specific');
}
assert.ok(record.sources.some((source) => source.url.includes('purdue.edu')), 'Purdue Extension is cited');
assert.ok(record.sources.some((source) => source.url.includes('pubs.ext.vt.edu')), 'Virginia Cooperative Extension is cited');

assert.equal(catalog.tools.length, 2626, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2365, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Home & Garden').length, 62, 'Home & Garden count');

// ---- Every catalog case replays through the same core the page uses.
for (const item of record.testCases) {
  if (item.expectedError) {
    assert.throws(() => run(item.input), (error) => error.message === item.expectedError,
      `[${item.name}] expected the error "${item.expectedError}"`);
  } else {
    compare(run(item.input), item.expected, `[${item.name}]`);
  }
}
assert.ok(record.testCases.length >= 18, 'the catalog carries the golden, boundary and validation cases');

// ---- The three directions are inverses of one another.
for (const ppfd of [25, 100, 400, 900, 2000]) {
  for (const hours of [0.5, 6, 12, 18, 24]) {
    const dli = oracleDli(ppfd, hours);
    if (dli < C.LIMITS.dli.min) continue; // below the accepted DLI range, refused by design
    const fromPpfd = run({ mode: 'ppfd-to-dli', ppfd: String(ppfd), hours: String(hours) });
    assert.ok(Math.abs(fromPpfd.dli - dli) <= 1e-9, `dli ${ppfd} x ${hours}`);
    const back = run({ mode: 'dli-to-ppfd', dli: String(dli), hours: String(hours) });
    assert.ok(Math.abs(back.ppfd - ppfd) <= 1e-6 * ppfd, `ppfd round trip ${ppfd} x ${hours}`);
    const byHours = run({ mode: 'hours-for-dli', dli: String(dli), ppfd: String(ppfd) });
    assert.ok(Math.abs(byHours.hours - hours) <= 1e-6 * hours, `hours round trip ${ppfd} x ${hours}`);
    assert.ok(Math.abs(back.ppfd - oraclePpfd(dli, hours)) <= 1e-9, `oracle ppfd ${ppfd} x ${hours}`);
    assert.ok(Math.abs(byHours.hours - oracleHours(dli, ppfd)) <= 1e-9, `oracle hours ${ppfd} x ${hours}`);
  }
}

// ---- The 24-hour average is the same photon total spread over the day.
for (const [ppfd, hours] of [[400, 18], [800, 12], [200, 16], [1500, 20]]) {
  const out = run({ mode: 'ppfd-to-dli', ppfd: String(ppfd), hours: String(hours) });
  const expected = (ppfd * hours) / 24;
  assert.ok(Math.abs(out.avgPpfd24 - expected) <= 1e-9, `24 h average for ${ppfd} x ${hours}`);
  assert.ok(Math.abs(out.avgPpfd24 * 24 * SECONDS_PER_HOUR / MICROMOLES_PER_MOLE - out.dli) <= 1e-12,
    'the average multiplied by a full day returns the DLI');
}

// ---- The published examples.
const msuStyle = run({ mode: 'dli-to-ppfd', dli: '12', hours: '18' });
assert.ok(Math.abs(msuStyle.ppfd - 185.185185) <= 1e-6, '12 mol/m²/day over 18 h is about 185 µmol/m²/s');
const purdueStyle = run({ mode: 'ppfd-to-dli', ppfd: '52', hours: '12' });
assert.ok(Math.abs(purdueStyle.dli - 2.2464) <= 1e-9, '52 µmol/m²/s for 12 h is 2.25 mol/m²/day');
assert.ok(Math.abs(C.FACTOR - 0.0036) <= 1e-15, 'the per-hour factor is 3600 / 1000000');

// ---- Formatting keeps the display short but the numbers intact.
const four = run({ mode: 'ppfd-to-dli', ppfd: '400', hours: '18' });
assert.equal(four.dliText, '25.92');
assert.equal(four.avgPpfd24Text, '300');
assert.equal(four.ppfdText, '400');
assert.equal(four.hoursText, '18');
const fractional = run({ mode: 'dli-to-ppfd', dli: '25', hours: '16' });
assert.equal(fractional.ppfdText, '434', 'a whole number is not padded with a decimal zero');
const hoursOnly = run({ mode: 'hours-for-dli', dli: '12', ppfd: '200' });
assert.equal(hoursOnly.hoursText, '16.67');

// ---- Validation refuses rather than clamps.
assert.throws(() => run({ mode: 'ppfd-to-dli', ppfd: '-5', hours: '18' }),
  /must be a number/, 'a signed value is not a plain magnitude');
assert.throws(() => run({ mode: 'nonsense', ppfd: '400', hours: '18' }),
  /Choose one of the three directions/, 'an unknown direction is refused');
const exponent = run({ mode: 'ppfd-to-dli', ppfd: '1e2', hours: '18' });
assert.ok(Math.abs(exponent.dli - 6.48) <= 1e-12, '1e2 parses as one hundred, the exponent form of the parser');

// ---- Page contract.
assert.match(html, /<h1>Grow Light PPFD &amp; DLI Calculator<\/h1>/, 'page heading');
assert.match(html, /role="status" aria-live="polite"/, 'live status region');
assert.match(html, /role="alert"/, 'error region');
for (const id of ['in-ppfd', 'in-hours', 'in-dli']) {
  assert.ok(html.includes(`for="${id}"`), `label for ${id}`);
}
assert.match(html, /<meta name="description"/, 'page description');
assert.match(html, /src="\/assets\/tools\.js"/, 'shared tool chrome');

console.log(`grow-light-dli-calculator: ${record.testCases.length} catalog cases and the photon oracle passed`);
