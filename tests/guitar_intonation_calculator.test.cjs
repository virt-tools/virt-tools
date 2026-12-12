/* Regression checks for the guitar intonation core, catalog cases and page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'guitar-intonation-calculator';
const html = fs.readFileSync(path.join(root, `frontend/tools/${slug}/index.html`), 'utf8');
const start = html.indexOf('/* guitar-intonation-core:start */');
const end = html.indexOf('/* guitar-intonation-core:end */');
assert.ok(start > -1 && end > start, 'guitar intonation core markers missing');
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(html.slice(start, end) + '\nmodule.exports = GuitarIntonation;', sandbox);
const C = sandbox.module.exports;

const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const matches = catalog.tools.filter((tool) => tool.slug === slug);
assert.equal(matches.length, 1, 'catalog slug must exist exactly once');
const entry = matches[0];
assert.equal(entry.category, 'Music');
assert.equal(entry.subcategory, 'Estimation & calculation');
assert.equal(entry.risk, 'low');
assert.equal(entry.maturity, 'draft');
assert.equal(entry.listed, true);
assert.equal(entry.icon, '\u{1F3B8}');
assert.ok(Array.isArray(entry.aliases) && entry.aliases.length >= 8, 'aliases present');
assert.ok(Array.isArray(entry.sources) && entry.sources.length >= 2, 'sources present');
assert.ok(entry.sources.every((source) => typeof source.url === 'string' && /^https:\/\//.test(source.url)),
  'sources carry fetched URLs');
assert.ok(typeof entry.method === 'string' && entry.method.length > 800, 'method documented');
const pageDirs = fs.readdirSync(path.join(root, 'frontend', 'tools'), { withFileTypes: true })
  .filter((entry) => entry.isDirectory()).length;
assert.equal(catalog.tools.filter((tool) => tool.listed !== false).length, pageDirs,
  'every listed tool record has a page');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Music').length, 73, 'Music count');

const slugs = new Set(catalog.tools.map((tool) => tool.slug));
assert.equal(slugs.size, catalog.tools.length, 'slugs unique');
const names = catalog.tools.map((tool) => tool.name.toLowerCase());
assert.equal(new Set(names).size, names.length, 'names unique');
const aliases = catalog.tools.flatMap((tool) => (tool.slug === slug ? [] : tool.aliases || []))
  .map((alias) => alias.toLowerCase());
for (const alias of entry.aliases) {
  assert.ok(!aliases.includes(alias.toLowerCase()), `alias ${alias} is already used`);
}
assert.ok(!catalog.tools.some((tool) => tool.slug !== slug &&
  /saddle intonation|bridge compensation|intonation adjustment|saddle position/i
    .test([tool.name, ...(tool.aliases || [])].join(' '))), 'no other intonation-adjustment tool');

const failure = (input) => {
  try {
    C.compute(input);
  } catch (error) {
    return error.message;
  }
  return null;
};
const close = (left, right, tolerance = 1e-9) =>
  assert.ok(Math.abs(Number(left) - Number(right)) <= tolerance, `${left} != ${right}`);
const mottola = (scaleMm, cents) => {
  const n = 12 + cents / 100;
  return (scaleMm - scaleMm / Math.pow(2, n / 12) - scaleMm / 2) * 2;
};

// --- Constants, defaults and the documented geometry. ---
assert.equal(C.MM_PER_INCH, 25.4);
assert.equal(C.MIN_CENTS, -100);
assert.equal(C.MAX_CENTS, 100);
assert.equal(C.COMMON_SCALES.length, 7);
close(C.movement(648, 6), 2.241909687542, 1e-9);
close(C.movement(648, -6), -648 * (Math.pow(2, 6 / 1200) - 1), 1e-12);
const defaults = C.compute({});
assert.equal(defaults.unit, 'mm');
close(defaults.scaleMm, 648);
close(defaults.cents, 6);
close(defaults.movementMm, 2.241909687542, 1e-9);
close(defaults.newScaleMm, 650.241909687542, 1e-9);
assert.equal(defaults.direction, 'away');
close(defaults.percent, 0.345973717213, 1e-9);
close(defaults.centsPerUnit, 2.671657483128, 1e-9);
close(defaults.ratio, 1.00347174851, 1e-12);
assert.equal(defaults.chart.length, 7);
assert.equal(defaults.warnings.length, 0, 'six cents is not a caution');
assert.equal(defaults.notes.length, 3, 'movement, steps and nut notes');
assert.equal(defaults.chart.filter((row) => row.current).length, 1, 'one scale is marked current');

// --- Every catalog case must agree with the core. ---
let goldenCount = 0;
let boundaryCount = 0;
let validationCount = 0;
for (const testCase of entry.testCases) {
  if (testCase.kind === 'validation') {
    validationCount += 1;
    assert.equal(failure(testCase.input), testCase.expectedError, `${testCase.name}: validation message`);
    continue;
  }
  if (testCase.kind === 'golden') goldenCount += 1;
  else if (testCase.kind === 'boundary') boundaryCount += 1;
  else assert.fail(`unexpected test kind ${testCase.kind}`);
  const result = C.compute(testCase.input);
  const expected = testCase.expected;
  close(result.movementMm, expected.movementMm, 1e-8);
  close(result.newScaleMm, expected.newScaleMm, 1e-8);
  close(result.percent, expected.percent, 1e-8);
  close(result.centsPerUnit, expected.centsPerUnit, 1e-8);
  close(result.ratio, expected.ratio, 1e-10);
  assert.equal(result.direction, expected.direction, `${testCase.name}: direction`);
  const digits = result.unit === 'mm' ? 2 : 3;
  const toUnit = (value) => (result.unit === 'in' ? value / 25.4 : value);
  assert.equal(C.round(toUnit(result.movementMm), digits), expected.movementDisplay, `${testCase.name}: movement display`);
  assert.equal(C.round(toUnit(result.newScaleMm), digits), expected.newScaleDisplay, `${testCase.name}: scale display`);
}
assert.equal(goldenCount, 7, 'expected seven golden cases');
assert.equal(boundaryCount, 7, 'expected seven boundary cases');
assert.equal(validationCount, 11, 'expected eleven validation cases');

// --- Three hundred generated measurements against the algebra and the published form. ---
let seed = 20261206;
const random = () => {
  seed = (seed * 1103515245 + 12345) % 2147483648;
  return seed / 2147483648;
};
let sweeps = 0;
for (let index = 0; index < 300; index += 1) {
  const unit = random() < 0.7 ? 'mm' : 'in';
  const bounds = C.BOUNDS[unit];
  const scale = (bounds.min + random() * (bounds.max - bounds.min)).toFixed(3);
  const cents = (random() * 200 - 100).toFixed(2);
  const result = C.compute({ unit, scale, cents });
  const scaleMm = Number(scale) * (unit === 'in' ? 25.4 : 1);
  const centsValue = Number(cents);
  close(result.movementMm, mottola(scaleMm, centsValue), 1e-8);
  close(result.movementMm, scaleMm * (1 - Math.pow(2, -centsValue / 1200)), 1e-12);
  close(result.newScaleMm, result.scaleMm + result.movementMm, 1e-12);
  close(result.percent, result.movementMm / result.scaleMm * 100, 1e-12);
  close(result.ratio, Math.pow(2, centsValue / 1200), 1e-15);
  close(result.centsPerUnit, 1200 / ((unit === 'in' ? scaleMm / 25.4 : scaleMm) * Math.LN2), 1e-9);
  const expectedDirection = Math.abs(result.movementMm) < 5e-10 ? 'none'
    : (result.movementMm > 0 ? 'away' : 'toward');
  assert.equal(result.direction, expectedDirection, 'direction follows the sign of the movement');
  assert.equal(result.chart.length, C.COMMON_SCALES.length, 'one row per common scale');
  for (let row = 1; row < result.chart.length; row += 1) {
    assert.ok(result.chart[row].mm > result.chart[row - 1].mm, 'table scales rise');
    assert.ok(Math.abs(result.chart[row].movementMm) > Math.abs(result.chart[row - 1].movementMm),
      'movement grows with scale at a fixed error');
  }
  const absCents = Math.abs(centsValue);
  const displayMovement = Math.abs(unit === 'in' ? result.movementMm / 25.4 : result.movementMm);
  const expectedWarnings = expectedDirection === 'none' ? 0
    : Number(absCents > 50) + Number(displayMovement > 5);
  assert.equal(result.warnings.length, expectedWarnings, `warning count in ${JSON.stringify({ unit, scale, cents })}`);
  assert.equal(result.notes.length, expectedDirection === 'none' ? 1 : 3 + expectedWarnings,
    `note count in ${JSON.stringify({ unit, scale, cents })}`);
  for (const line of result.warnings) {
    assert.ok(result.notes.includes(line), 'every warning also appears in the notes');
  }
  sweeps += 1;
}
assert.equal(sweeps, 300, 'three hundred generated measurements');

// --- Behaviour the sweeps cannot reach reliably. ---
const noChange = C.compute({ unit: 'mm', scale: '645', cents: '0' });
assert.equal(noChange.direction, 'none');
close(noChange.movementMm, 0);
close(noChange.ratio, 1);
assert.equal(noChange.notes.length, 1);
assert.equal(noChange.warnings.length, 0);
assert.ok(noChange.notes[0].includes('already matches the open string'), 'in-tune note');

const flat = C.compute({ unit: 'mm', scale: '628.65', cents: '-8' });
assert.equal(flat.direction, 'toward');
assert.ok(flat.movementMm < 0);
close(flat.movementMm, -flat.scaleMm * (Math.pow(2, 8 / 1200) - 1), 1e-12);

const huge = C.compute({ unit: 'mm', scale: '648', cents: '100' });
assert.equal(huge.warnings.length, 2, '100 cents and 37 mm are both cautions');
assert.ok(huge.notes.some((line) => line.includes('worn string')), 'string-problem caution');
assert.ok(huge.notes.some((line) => line.includes('run out of travel')), 'travel caution');

const inch = C.compute({ unit: 'in', scale: '25.5', cents: '10' });
close(inch.scaleMm, 647.7, 1e-12);
close(inch.centsPerUnit, 1200 / (25.5 * Math.LN2), 1e-9);
assert.ok(inch.centsPerUnit > 60 && inch.centsPerUnit < 70, 'about 67.9 cents per inch');
assert.equal(C.round(inch.movementMm / 25.4, 3), 0.147, 'inch display of the movement');

const bass = C.compute({ unit: 'in', scale: '34', cents: '12' });
assert.ok(bass.movementMm > inch.movementMm, 'the bass saddle moves further than the guitar saddle');

// --- Page contract. ---
assert.ok(/<html lang="en">/.test(html), 'language attribute');
assert.ok(/name="viewport"/.test(html), 'viewport meta');
assert.ok(html.includes('/assets/style.css'), 'shared stylesheet');
assert.ok(html.includes('/assets/tools.js') && html.includes('/assets/app.js'), 'shared scripts');
assert.equal((html.match(/<h1>/g) || []).length, 1, 'exactly one h1');
assert.ok(html.includes('id="site-header"'), 'shared header mount');
assert.ok(html.includes('role="status"') && html.includes('aria-live="polite"'), 'live status region');
for (const id of ['unit', 'scale', 'cents', 'calculate', 'reset', 'intonation-status', 'headline-out',
  'headline-sub', 'direction-out', 'cents-out', 'ratio-out', 'sensitivity-out', 'percent-out',
  'newscale-out', 'scale-body', 'copy', 'copy-status', 'notes', 'mode-cap', 'intonation-note']) {
  assert.ok(html.includes(`id="${id}"`), `missing control or output ${id}`);
}
assert.ok(/<form id="intonation-form" novalidate>/.test(html), 'form contract');
assert.ok(/<button id="calculate" class="primary" type="submit">/.test(html), 'submit button');
assert.ok(/<option value="mm" selected>/.test(html), 'millimetres selected by default');
assert.ok(/id="scale"[^>]*value="648"/.test(html), 'default scale length');
assert.ok(/id="cents"[^>]*value="6"/.test(html), 'default pitch error');
assert.ok(/id="copy"[^>]*disabled/.test(html), 'copy starts disabled');
assert.ok(!/innerHTML|insertAdjacentHTML|document\.write/.test(html), 'no raw HTML sinks');
assert.ok(!/localStorage|sessionStorage|indexedDB/.test(html), 'no browser storage');
assert.ok(!/https?:\/\//.test(html.replace(/<meta name="description"[^>]*>/, '')), 'no external requests');
assert.ok(!/\bfetch\(|XMLHttpRequest/.test(html), 'no network calls');
assert.ok(!/\beval\s*\(|new Function\s*\(/.test(html), 'no runtime compilation');
assert.ok(!/\son[a-z]+\s*=/.test(html.replace(/<script[\s\S]*?<\/script>/g, '')), 'no inline handlers');

console.log(`${slug}: ${goldenCount} golden, ${boundaryCount} boundary and ${validationCount} validation cases passed; ` +
  `${sweeps} generated measurements agreed with Mottola's fret-position form, the doubling-free length ratio, ` +
  'the scale table, the cautions, the in-tune case and the page contract');
