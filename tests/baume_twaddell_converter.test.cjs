/* Baumé & Twaddell scale converter: exact moduli, published anchor pairs,
   round trips across all five scales, refusals, catalog replay and the page
   contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'baume-twaddell-converter';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* baume-core:start */';
const endMarker = '/* baume-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(core), 'the core stays free of DOM access');
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = BaumeCore;', sandbox);
const C = sandbox.module.exports;

const plain = (value) => JSON.parse(JSON.stringify(value));
const run = (scale, value) => plain(C.calculate({ scale, value }));
const failure = (scale, value) => {
  try { run(scale, value); } catch (error) { return error.message; }
  return null;
};
const close = (got, want, label, tolerance = 1e-9) => {
  assert.ok(Math.abs(got - want) <= Math.max(tolerance, Math.abs(want) * 1e-12),
    label + ': ' + got + ' != ' + want);
};

// ---- Exported definitions.
assert.equal(C.HEAVY_MODULUS, 145);
assert.equal(C.LIGHT_MODULUS, 140);
assert.equal(C.LIGHT_OFFSET, 130);
assert.equal(C.TWADDELL_DIVISOR, 200);
assert.equal(C.OECHSLE_FACTOR, 1000);
assert.equal(C.DEFAULT_SCALE, 'be-heavy');
assert.equal(C.DEFAULT_VALUE, '30');
assert.deepEqual(plain(C.SCALES.map((scale) => scale.id)), ['be-heavy', 'be-light', 'twaddell', 'sg', 'oechsle']);
for (const scale of C.SCALES) {
  assert.ok(C.LIMITS[scale.id].min < C.LIMITS[scale.id].max, 'limits are ordered: ' + scale.id);
}

// ---- Each scale reduces to specific gravity by its own definition.
assert.equal(C.sgFrom('sg', 1.25), 1.25);
close(C.sgFrom('be-heavy', 30), 145 / 115, 'heavy 30');
close(C.sgFrom('be-light', 10), 1, 'light 10 is water');
close(C.sgFrom('be-light', 0), 140 / 130, 'light 0');
close(C.sgFrom('twaddell', 160), 1.8, 'Tw 160');
close(C.sgFrom('oechsle', 84), 1.084, 'Oe 84');
for (const scale of ['be-heavy', 'be-light', 'twaddell', 'sg', 'oechsle']) {
  const value = { 'be-heavy': 25, 'be-light': 15, twaddell: 90, sg: 1.12, oechsle: 55 }[scale];
  assert.ok(Number.isFinite(C.sgFrom(scale, value)), 'finite SG from ' + scale);
}

// ---- The forward formulas are the exact inverses of the reverse ones.
const SAMPLES = [0.62, 0.74, 0.8, 0.9333, 1, 1.077, 1.084, 1.265, 1.4, 1.8, 2.2, 3.22, 3.9];
for (const sg of SAMPLES) {
  const fromHeavy = 145 * (1 - 1 / sg);
  const fromLight = 140 / sg - 130;
  const fromTw = 200 * (sg - 1);
  const fromOe = 1000 * (sg - 1);
  close(C.sgFrom('be-heavy', fromHeavy), sg, 'heavy round trip ' + sg);
  close(C.sgFrom('be-light', fromLight), sg, 'light round trip ' + sg);
  close(C.sgFrom('twaddell', fromTw), sg, 'Twaddell round trip ' + sg);
  close(C.sgFrom('oechsle', fromOe), sg, 'Oechsle round trip ' + sg);
}

// ---- Published anchor pairs.
const oe = run('oechsle', '84');
close(oe.sg, 1.084, '84 Oe is SG 1.084 (Oechsle scale example)');
close(oe.oechsle, 84, '84 Oe reads back as 84 Oe');
const tw = run('twaddell', '160');
close(tw.sg, 1.8, '160 Tw is SG 1.8 (Twaddell scale example)');
const water = run('sg', '1');
assert.equal(water.beHeavy, 0);
assert.equal(water.beLight, 10);
assert.equal(water.twaddell, 0);
assert.equal(water.oechsle, 0);
assert.equal(water.direction, 'The density of water');
assert.deepEqual(water.warnings, []);
const heavy = run('be-heavy', '30');
close(heavy.twaddell, 52.17391304347826, '30 Be heavy in Twaddell');
close(heavy.oechsle, 260.8695652173913, '30 Be heavy in Oechsle');
assert.equal(heavy.direction, 'Denser than water');
const light = run('be-light', '20');
close(light.sg, 140 / 150, '20 Be light');
assert.equal(light.direction, 'Lighter than water');
close(run('be-light', '0').sg, 1.0769230769230769, 'light 0 is denser than water');

// ---- Random round trips through every scale.
let seed = 20261208;
const random = () => {
  seed = (seed * 1103515245 + 12345) % 2147483648;
  return seed / 2147483648;
};
let trips = 0;
for (let i = 0; i < 200; i += 1) {
  const sg = 0.76 + random() * 0.62;   /* every scale stays inside its accepted range */
  for (const scale of ['be-heavy', 'be-light', 'twaddell', 'oechsle']) {
    const value = {
      'be-heavy': 145 * (1 - 1 / sg),
      'be-light': 140 / sg - 130,
      twaddell: 200 * (sg - 1),
      oechsle: 1000 * (sg - 1)
    }[scale];
    if (value < C.LIMITS[scale].min || value > C.LIMITS[scale].max) continue;
    const result = C.sgFrom(scale, value);
    close(result, sg, 'random ' + scale, 1e-9);
    trips += 1;
  }
}
assert.ok(trips >= 700, 'random round trips ran: ' + trips);

// ---- Warnings describe the liquid, not the display rounding.
const lightWarning = run('be-light', '5').warnings;
assert.equal(lightWarning.length, 1, 'light reading below 10 Be warns');
assert.ok(/below 10 .B. light|below 10/.test(lightWarning[0]), 'light warning text');
assert.equal(run('be-light', '30').warnings.length, 0, 'a genuinely light reading is silent');
assert.equal(run('be-heavy', '-5').warnings.length, 1, 'negative heavy reading warns');
assert.equal(run('be-heavy', '30').warnings.length, 0, 'a normal heavy reading is silent');
assert.equal(run('twaddell', '-10').warnings.length, 1, 'negative Twaddell warns');
assert.equal(run('twaddell', '160').warnings.length, 0, 'positive Twaddell is silent');
assert.equal(run('oechsle', '-10').warnings.length, 1, 'negative Oechsle warns');
assert.equal(run('oechsle', '84').warnings.length, 0, 'positive Oechsle is silent');

// ---- Refusals.
assert.equal(failure('be-heavy', ''), 'Enter a reading to convert.');
assert.equal(failure('sg', '   '), 'Enter a reading to convert.');
assert.equal(failure('sg', 'abc'), 'Enter the reading as a number.');
assert.equal(failure('sg', '1.2.3'), 'Enter the reading as a number.');
assert.equal(failure('sg', 'Infinity'), 'Enter the reading as a number.');
assert.equal(failure('be-heavy', '101'), C.LIMITS['be-heavy'].message);
assert.equal(failure('be-heavy', '-51'), C.LIMITS['be-heavy'].message);
assert.equal(failure('be-light', '61'), C.LIMITS['be-light'].message);
assert.equal(failure('twaddell', '501'), C.LIMITS.twaddell.message);
assert.equal(failure('sg', '0.2'), C.LIMITS.sg.message);
assert.equal(failure('oechsle', '401'), C.LIMITS.oechsle.message);
assert.equal(failure('api', '35'), 'Choose a hydrometer scale.');
assert.equal(failure(null, '35'), 'Choose a hydrometer scale.');

// ---- Scale aliases the page may be driven with.
assert.equal(C.pickScale('Specific Gravity'), 'sg');
assert.equal(C.pickScale('heavy'), 'be-heavy');
assert.equal(C.pickScale('light'), 'be-light');
assert.equal(C.pickScale('tw'), 'twaddell');
assert.equal(C.pickScale('oe'), 'oechsle');

// ---- Catalog record: replay every case exactly.
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record present');
assert.equal(catalog.tools.filter((tool) => tool.slug === slug).length, 1, 'slug appears once');
assert.equal(record.category, 'Converters');
assert.equal(record.listed, true);
assert.equal(record.risk, 'low');
assert.ok(record.testCases.length >= 20, 'the record pins at least 20 cases');
assert.ok(record.sources.length >= 2 && record.sources.every((source) => /^https:\/\//.test(source.url)), 'sources carry https URLs');
for (const testCase of record.testCases) {
  const { scale, value } = testCase.input;
  if (testCase.expectedError) {
    assert.equal(failure(scale, value), testCase.expectedError, testCase.name);
    continue;
  }
  const result = run(scale, value);
  for (const [key, expected] of Object.entries(testCase.expected)) {
    if (typeof expected === 'number') close(result[key], expected, testCase.name + ' ' + key);
    else assert.deepEqual(result[key], expected, testCase.name + ' ' + key);
  }
}

// The new record's slug, name and aliases must not collide with any other record.
const keyOwners = new Map();
for (const tool of catalog.tools) {
  for (const key of [tool.slug, tool.name].concat(tool.aliases || [])) {
    const folded = String(key).toLowerCase();
    if (!keyOwners.has(folded)) keyOwners.set(folded, new Set());
    keyOwners.get(folded).add(tool.slug);
  }
}
for (const key of [record.slug, record.name].concat(record.aliases)) {
  assert.deepEqual(Array.from(keyOwners.get(String(key).toLowerCase())), [slug], 'catalog key is unique: ' + key);
}
assert.equal(new Set(record.aliases).size, record.aliases.length, 'aliases are internally unique');
assert.equal(new Set(record.tags).size, record.tags.length, 'tags are internally unique');
for (const tag of ['hydrometer', 'baume', 'twaddell', 'oechsle', 'specific-gravity']) {
  assert.ok(record.tags.includes(tag), 'new tag present: ' + tag);
}

// ---- Page contract: shared assets, labelled controls, no storage or network.
const markupIds = new Set([...html.matchAll(/\sid="([^"]+)"/g)].map((match) => match[1]));
const requestedIds = [...html.matchAll(/getElementById\("([^"]+)"\)/g)].map((match) => match[1]);
assert.ok(requestedIds.length >= 6, 'the page looks up its controls');
for (const id of requestedIds) assert.ok(markupIds.has(id), 'script looks up a missing element id: ' + id);
assert.ok(/<label class="f" for="in-value">/.test(html), 'the reading field has a visible label');
assert.ok(/<label class="f" for="in-scale">/.test(html), 'the scale picker has a label');
assert.ok(/aria-live="polite"/.test(html), 'results are announced');
assert.ok(/role="alert"/.test(html), 'errors are announced');
assert.ok(/\/assets\/style\.css/.test(html), 'shared stylesheet');
assert.ok(/\/assets\/theme-init\.js/.test(html) && /\/assets\/app\.js/.test(html), 'shared scripts');
assert.ok(/<main>/.test(html) && /<h1>/.test(html), 'landmark and heading');
assert.ok(/min-height:44px/.test(html), 'the button keeps a touch-sized target');
assert.ok(/focus-visible/.test(html), 'keyboard focus is visible');
assert.ok(/inputmode="decimal"/.test(html), 'a numeric keyboard is offered on touch');
assert.ok(/<form id="scale-form" novalidate>/.test(html), 'the form is a real form and does not native-validate');
assert.equal((html.match(/<option value="/g) || []).length, 5, 'five scales in the picker');
assert.equal((html.match(/<option value="be-heavy" selected>/g) || []).length, 1, 'the heavy scale is the default');
assert.ok(/id="in-value"[^>]*value="30"/.test(html), 'the page opens on its default reading');
for (const scale of C.SCALES) {
  assert.ok(html.includes('<option value="' + scale.id + '"'), 'scale option present: ' + scale.id);
}
assert.ok(!/fetch\s*\(|XMLHttpRequest|localStorage|sessionStorage|indexedDB|sendBeacon|new Function|eval\s*\(/.test(html),
  'no network, storage or dynamic evaluation');
assert.ok(!/https?:\/\//.test(html), 'no external URLs');
assert.ok(!/<img\b|<iframe\b|@import/.test(html), 'no foreign assets');
assert.ok(!/[^\x00-\x7F]/.test(html), 'the page source stays ASCII');

console.log('baume-twaddell converter: 5 scales, exact moduli, published anchors, ' + trips +
  ' random round trips, ' + record.testCases.length + ' catalog cases and the page contract pass');
