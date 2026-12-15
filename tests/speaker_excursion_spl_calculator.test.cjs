/* Speaker excursion and maximum SPL: an independent Python model (50-digit Decimal
   closed form, plus an exact on-axis Rayleigh integral over the piston face) as the
   oracle, the published displacement table from the cited calculator, the scaling
   identities, the catalog cases and the page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'speaker-excursion-spl-calculator';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const start = html.indexOf('/* xsc-core:start */');
const end = html.indexOf('/* xsc-core:end */');
assert.ok(start > -1 && end > start, 'core markers missing');
const coreSource = html.slice(start, end + '/* xsc-core:end */'.length);
assert.ok(!/document\.|window\./.test(coreSource), 'the core stays free of DOM access');
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(coreSource + '\nmodule.exports = ExcursionCore;', sandbox);
const C = sandbox.module.exports;

const near = (actual, expected, label, eps = 1e-12) => {
  assert.ok(Number.isFinite(actual), label + ': ' + actual + ' is not a finite number');
  assert.ok(Math.abs(actual - expected) <= eps * Math.max(1, Math.abs(expected)),
    label + ': ' + actual + ' is not within ' + eps + ' of ' + expected);
};
const failure = (input) => {
  try { C.analyze(input); } catch (error) { return error.message; }
  return null;
};
const db = (value) => 20 * Math.log10(value);
const base = (extra) => Object.assign({ mode: 'spl', sd: '530', xmax: '6', drivers: '1', freq: '40', dist: '1', space: '2pi' }, extra);

// ---- Constants and messages.
assert.equal(C.RHO, 1.2);
assert.equal(C.P_REF, 20e-6);
assert.deepEqual(Object.keys(C.SPACES).sort(), ['2pi', '4pi', 'halfpi', 'pi']);
assert.equal(JSON.stringify(C.TABLE_HZ), JSON.stringify([20, 31.5, 40, 63, 80, 100]));
assert.equal(JSON.stringify(C.LIMITS.sd), JSON.stringify([20, 3000]));
assert.equal(JSON.stringify(C.LIMITS.xmax), JSON.stringify([0.1, 50]));
assert.equal(JSON.stringify(C.LIMITS.drivers), JSON.stringify([1, 16]));
assert.equal(JSON.stringify(C.LIMITS.freq), JSON.stringify([10, 500]));
assert.equal(JSON.stringify(C.LIMITS.dist), JSON.stringify([0.25, 50]));
assert.equal(JSON.stringify(C.LIMITS.target), JSON.stringify([60, 140]));
assert.deepEqual(Object.keys(C.MESSAGES).sort(), ['dist', 'drivers', 'freq', 'mode', 'sd', 'target', 'xmax']);

// ---- Published anchor: the displacement table on the cited calculator page. One
//      radiator with Vd = 0.78 L plays 98.3, 106.1 and 118.2 dB at 20, 31.5 and
//      63 Hz, one metre, half space, rho = 1.18 there and 1.2 here.
const anchor = C.analyze(base({ sd: '530', xmax: String(0.00078 / 0.053 * 1000), freq: '20' }));
near(anchor.vdMax, 0.00078, 'the anchor volume displacement is 0.78 L', 1e-9);
near(anchor.splMax, 98.3, 'published 98.3 dB at 20 Hz', 2e-3);
near(C.analyze(base({ sd: '530', xmax: String(0.00078 / 0.053 * 1000), freq: '31.5' })).splMax, 106.1,
  'published 106.1 dB at 31.5 Hz', 2e-3);
near(C.analyze(base({ sd: '530', xmax: String(0.00078 / 0.053 * 1000), freq: '63' })).splMax, 118.2,
  'published 118.2 dB at 63 Hz', 2e-3);

// ---- Identities: the level is linear in Vd, so each factor tells exactly.
const one = C.analyze(base({}));
const twoDrivers = C.analyze(base({ drivers: '2' }));
near(twoDrivers.splMax - one.splMax, db(2), 'two drivers add 6.02 dB', 1e-12);
near(twoDrivers.vdMax, 2 * one.vdMax, 'two drivers double Vd', 1e-12);
near(C.analyze(base({ dist: '2' })).splMax, one.splMax - db(2), 'doubling distance takes 6.02 dB', 1e-12);
near(C.analyze(base({ xmax: '12' })).splMax - one.splMax, db(2), 'doubling Xmax adds 6.02 dB', 1e-12);
near(C.analyze(base({ freq: '80' })).splMax - one.splMax, db(4), 'doubling frequency adds 12.04 dB', 1e-12);
near(C.analyze(base({ sd: '1060' })).splMax - one.splMax, db(2), 'doubling Sd adds 6.02 dB', 1e-12);
near(C.analyze(base({ space: '4pi' })).splMax, one.splMax - db(2), 'free air is 6.02 dB below half space', 1e-12);
near(C.analyze(base({ space: 'pi' })).splMax - one.splMax, db(2), 'a wall adds 6.02 dB over half space', 1e-12);
near(C.analyze(base({ space: 'halfpi' })).splMax - C.analyze(base({ space: 'pi' })).splMax, db(2),
  'a corner adds another 6.02 dB', 1e-12);

// ---- The table follows the same f^2 slope, and the entry frequency is in it.
const entry = C.analyze(base({ freq: '40' }));
const row = entry.table.find((item) => item.freq === 40);
near(row.spl, entry.splMax, 'the table reproduces the headline level at 40 Hz', 1e-12);
for (const item of entry.table) {
  near(item.spl, entry.splMax + db((item.freq / 40) ** 2), 'table row at ' + item.freq + ' Hz', 1e-12);
}

// ---- Both directions invert: the excursion solved for a level replays that level.
for (const [sd, xmax, drivers, freq, dist, space] of [
  ['530', '6', '1', '40', '1', '2pi'], ['220', '3', '2', '63', '2.5', '4pi'],
  ['1220', '12', '4', '25', '4', 'pi'], ['100', '1.5', '8', '100', '0.5', 'halfpi'],
]) {
  const ceiling = C.analyze({ mode: 'spl', sd, xmax, drivers, freq, dist, space });
  const target = ceiling.splMax - 3;
  const ask = C.analyze({ mode: 'excursion', sd, xmax, drivers, freq, dist, space, target: String(target) });
  near(ask.xUsed, Number(xmax) / Math.pow(10, 3 / 20), 'the 3 dB down point asks for half the displacement', 1e-9);
  const back = C.analyze({ mode: 'spl', sd, xmax: String(ask.xUsed), drivers, freq, dist, space });
  near(back.splMax, target, 'excursion and level are inverses', 1e-9);
  near(ask.xRatio, 1 / Math.pow(10, 3 / 20), 'xRatio is the excursion fraction', 1e-12);
  assert.equal(ask.overXmax, false, 'a 3 dB target stays inside Xmax');
}

// ---- Over-excursion: the flag and the warning appear exactly above Xmax.
const over = C.analyze(base({ mode: 'excursion', target: '120', freq: '30' }));
assert.ok(over.xRatio > 1, '120 dB at 30 Hz needs more than 6 mm');
assert.equal(over.overXmax, true);
assert.ok(over.warnings.some((line) => line.startsWith('The target needs')), 'over-excursion warning');
assert.ok(over.warnings.some((line) => line.includes('cannot reach that level')), 'over-excursion meaning');
const under = C.analyze(base({ mode: 'excursion', target: '80' }));
assert.equal(under.overXmax, false);
assert.ok(under.warnings.some((line) => line.startsWith('This asks for only')), 'headroom warning');
const quiet = C.analyze(base({ mode: 'spl' }));
assert.equal(quiet.warnings.length, 0, 'an ordinary mid-bass check raises no warning');
assert.ok(C.analyze(base({ freq: '315' })).warnings.some((line) => line.startsWith('Above about 200 Hz')),
  'piston-range warning');
assert.ok(C.analyze(base({ dist: '25' })).warnings.some((line) => line.startsWith('Beyond 10 m')),
  'room-field warning');
assert.ok(C.analyze(base({ sd: '1220', xmax: '50', drivers: '16', freq: '10', dist: '0.25' }))
  .warnings.some((line) => line.startsWith('A displacement-limited ceiling')), 'hearing warning');

// ---- The independent fixture: 152 Decimal vectors, the Rayleigh ratio, the cases.
const fixture = JSON.parse(fs.readFileSync(path.join(root, 'tests/fixtures/speaker_excursion_vectors.json'), 'utf8'));
assert.equal(fixture.slug, slug);
assert.equal(fixture.vectors.length, 152, 'vector count');
for (const vector of fixture.vectors) {
  const got = C.analyze(vector.input);
  for (const [key, want] of Object.entries(vector.expected)) {
    if (typeof want === 'number') near(got[key], want, vector.name + ' ' + key, 1e-9);
    else assert.equal(got[key], want, vector.name + ' ' + key);
  }
}
assert.equal(fixture.rayleigh.length, 5, 'Rayleigh checks');
for (const check of fixture.rayleigh) {
  assert.ok(check.ratio > 0.99 && check.ratio < 1.005,
    'the exact on-axis integral agrees with the far-field form at ' + check.freq + ' Hz: ' + check.ratio);
}

// ---- Input handling: strings from the page, numbers from a harness, commas.
assert.equal(C.analyze(base({ sd: 530, xmax: 6, drivers: 1, freq: 40, dist: 1 })).splMax > 100, true);
near(C.analyze(base({ sd: '530,0', xmax: '6,0', freq: '40,0', dist: '1,0' })).splMax, one.splMax, 'decimal commas', 1e-12);
near(C.analyze(base({ sd: ' 530 ', xmax: ' 6 ', freq: ' 40 ', dist: ' 1 ' })).splMax, one.splMax, 'spaces', 1e-12);
near(C.analyze(base({ sd: '+530', xmax: '+6', freq: '+40', dist: '+1' })).splMax, one.splMax, 'leading plus', 1e-12);
assert.equal(failure(base({ sd: '' })), 'Enter the effective piston area Sd.');
assert.equal(failure(base({ xmax: '' })), 'Enter the one-way Xmax.');
assert.equal(failure(base({ drivers: '' })), 'Enter the number of drivers.');
assert.equal(failure(base({ freq: '' })), 'Enter the frequency.');
assert.equal(failure(base({ dist: '' })), 'Enter the listening distance.');
assert.equal(failure(base({ mode: 'excursion', target: '' })), 'Enter the target SPL.');
assert.equal(failure(base({ sd: '10' })), 'Sd must be a number from 20 to 3000 square centimetres.');
assert.equal(failure(base({ xmax: '0' })), 'Xmax must be a number from 0.1 to 50 millimetres.');
assert.equal(failure(base({ drivers: '1.5' })), 'The number of drivers must be a whole number from 1 to 16.');
assert.equal(failure(base({ drivers: '17' })), 'The number of drivers must be a whole number from 1 to 16.');
assert.equal(failure(base({ freq: '600' })), 'The frequency must be a number from 10 to 500 hertz.');
assert.equal(failure(base({ dist: '0.1' })), 'The distance must be a number from 0.25 to 50 metres.');
assert.equal(failure(base({ space: 'sphere' })), 'Choose the radiation space.');
assert.equal(failure(base({ mode: 'both' })), 'Choose what to work out: the maximum SPL or the excursion.');
assert.equal(failure(base({ mode: 'excursion', target: '150' })), 'The target must be a number from 60 to 140 dB SPL.');

// ---- The catalog record and its cases.
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const matches = catalog.tools.filter((tool) => tool.slug === slug);
assert.equal(matches.length, 1, 'slug must exist exactly once');
const record = matches[0];
assert.equal(record.name, 'Speaker Excursion & Max SPL Calculator');
assert.equal(record.category, 'Audio');
assert.equal(record.subcategory, 'Estimation & calculation');
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.equal(record.reviewedAt, null);
assert.equal(record.listed, true);
assert.equal(record.legacyCategory, null);
assert.equal(new Set(record.tags).size, record.tags.length, 'duplicate tags');
assert.equal(new Set(record.aliases).size, record.aliases.length, 'duplicate aliases');
assert.ok(record.method.length > 1500, 'method must document the model, the limits and what it leaves out');
assert.ok(record.guidance.length > 200, 'guidance must state the input tolerances');
assert.equal(record.sources.length, 3);
assert.equal(record.sources[0].url, 'https://subwoofercalculator.com/max-spl');
assert.equal(record.sources[1].url, 'https://www.baudline.com/erik/bass/xmaxer.html');
assert.equal(record.sources[2].url, 'https://audioxpress.com/article/bass-reflex-performance-envelope-part-2-system-analysis');
assert.equal(record.testCases.length, 24, 'catalog case count');
assert.equal(record.testCases.filter((testCase) => testCase.kind === 'golden').length, 8);
assert.equal(record.testCases.filter((testCase) => testCase.kind === 'boundary').length, 7);
assert.equal(record.testCases.filter((testCase) => testCase.kind === 'validation').length, 9);
assert.equal(JSON.stringify(record.testCases), JSON.stringify(fixture.cases), 'the catalog cases are the fixture cases');

const compare = (label, actual, expected) => {
  if (typeof expected === 'number') {
    assert.ok(Math.abs(actual - expected) <= 5.5e-7 + 1e-12 * Math.abs(expected),
      label + ': ' + actual + ' != ' + expected);
    return;
  }
  if (typeof expected === 'boolean' || typeof expected === 'string') {
    assert.equal(actual, expected, label);
    return;
  }
  for (const [key, value] of Object.entries(expected)) compare(label + ' ' + key, actual[key], value);
};
for (const testCase of record.testCases) {
  if (testCase.expectedError) {
    assert.equal(failure(testCase.input), testCase.expectedError, testCase.name);
    continue;
  }
  compare(testCase.name, C.analyze(testCase.input), testCase.expected);
}

// ---- Page contract: shared shell, accessible controls, no runtime foreign APIs.
assert.ok(!/fetch\(|XMLHttpRequest|localStorage|sessionStorage|indexedDB|WebSocket/.test(html),
  'network or storage API found');
assert.ok(!/<script[^>]+src="https?:/i.test(html), 'remote script');
assert.ok(!/<link[^>]+href="https?:/i.test(html), 'remote stylesheet');
assert.ok(!/on(?:click|input|change|submit)=/i.test(html), 'inline handler');
assert.ok(!/\beval\s*\(|new\s+Function\b/.test(html), 'unsafe script evaluation');
const inlineScripts = Array.from(html.matchAll(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/gi),
  (match) => match[1]);
assert.equal(inlineScripts.length, 1, 'one inline script');
for (const script of inlineScripts) {
  assert.ok(!/[^\x00-\x7F]/.test(script), 'the inline script stays ASCII so the CSP hash is stable');
}
assert.ok(html.includes('<form id="xsc-form" novalidate>'), 'form missing');
assert.ok(html.includes('type="submit"') && html.includes('type="button"'), 'buttons missing');
assert.ok(html.includes('role="alert"'), 'error announcement missing');
assert.ok(html.includes('aria-live="polite" aria-atomic="true"'), 'result region missing');
assert.ok(html.includes('/assets/app.js') && html.includes('/assets/style.css'), 'shared shell assets missing');
for (const id of ['mode', 'sd', 'xmax', 'drivers', 'freq', 'dist', 'space', 'target']) {
  assert.ok(html.includes('for="' + id + '"'), 'missing label for ' + id);
  assert.ok(html.includes('id="' + id + '"'), 'missing control ' + id);
}
for (const id of ['xsc-form', 'xsc-err', 'xsc-out', 'note', 'reset', 'submit', 'target-field']) {
  assert.ok(html.includes('id="' + id + '"'), 'missing id ' + id);
}
assert.ok(html.includes('min-height:44px'), 'controls must stay at a 44 px touch target');
assert.ok(/@media \(max-width:360px\)/.test(html), 'small-screen rule missing');
assert.ok(!/style="[^"]*width:\s*\d{3,}px/.test(html), 'fixed wide inline styles');
assert.ok(html.includes('aria-describedby="target-help"'), 'the conditional field keeps its help text');

const publicCount = catalog.tools.filter((tool) => tool.listed).length;
assert.equal(publicCount, 2716, 'public total');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Audio').length, 76, 'Audio count');

console.log('speaker-excursion-spl-calculator: 24 catalog cases, ' + fixture.vectors.length +
  ' reference vectors, scaling identities and page contracts passed');
