/* Sine bar angle calculator: parsing and validation, the block-stack round trip,
   the realised angle and its error, the per-step sensitivity, catalog replay and
   the page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'sine-bar-angle-calculator';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* sine-bar-core:start */';
const endMarker = '/* sine-bar-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(core), 'the core stays free of DOM access');
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = SineBarCore;', sandbox);
const C = sandbox.module.exports;

const plain = (value) => JSON.parse(JSON.stringify(value));
const run = (spec) => plain(C.calculate(spec));
const failure = (spec) => {
  try { C.calculate(spec); } catch (error) { return error.message; }
  return null;
};
const RAD = Math.PI / 180;
const RAD_ARCSEC = 180 / Math.PI * 3600;
const halfUp = (value) => Math.floor(value / 0.001 + 0.5) * 0.001;
const fixed = (value, places) => Number(value).toFixed(places);

// ---- Exported contract.
assert.deepEqual(plain(Object.keys(C.UNITS)), ['mm', 'in']);
assert.equal(C.UNITS.mm.step, 0.001);
assert.equal(C.UNITS.in.step, 0.0001);
assert.equal(C.UNITS.mm.decimals, 3);
assert.equal(C.UNITS.in.decimals, 4);
assert.equal(C.UNITS.mm.minBar, 10);
assert.equal(C.UNITS.mm.maxBar, 1000);
assert.equal(C.UNITS.in.minBar, 0.4);
assert.equal(C.UNITS.in.maxBar, 40);
assert.equal(C.MAX_ANGLE, 89.5);
assert.deepEqual(plain(C.DEFAULTS), { mode: 'set', unit: 'mm', bar: 100, angle: 15, stack: 25.882 });
assert.equal(C.parseNumber(' 15 ', 'value'), 15);
assert.equal(C.parseNumber('12,5', 'value'), 12.5);
assert.equal(C.parseNumber('1e2', 'value'), 100);
assert.equal(C.roundTo(25.8819, 0.001), 25.882);
assert.ok(Math.abs(C.roundTo(1.71010, 0.0001) - 1.7101) < 1e-12);
assert.equal(C.fixed(0, 3), '0.000');
assert.equal(C.fixed(-0.0004, 3), '0.000');
assert.equal(C.show(100, 3), '100');
assert.equal(C.show(3.937, 3), '3.937');
assert.equal(C.dms(15.5), '15\u00b0 30\u2032 00\u2033');
assert.equal(C.dms(0), '0\u00b0 00\u2032 00\u2033');
assert.equal(C.dms(89.999999), '90\u00b0 00\u2032 00\u2033');

// ---- The published relation: stack = distance x sin(angle).
const base = { mode: 'set', unit: 'mm', bar: '100', angle: '30' };
const thirty = run(base);
assert.equal(thirty.big, '50.000 mm');
assert.equal(thirty.stackText, '50.000 mm');
assert.equal(thirty.exactText, '50.0000 mm');
assert.equal(thirty.errorText, '+0.00 arcsec');
assert.equal(thirty.realisedText, '30 deg (30\u00b0 00\u2032 00\u2033)');
assert.ok(Math.abs(thirty.stackValue - 50) < 1e-12, 'sin(30) on a 100 mm bar is exactly 50');
assert.equal(thirty.complementText, '60\u00b0 00\u2032 00\u2033, stack 86.603 mm');
assert.equal(thirty.rows.length, 7);
assert.equal(thirty.copyText.split('\n')[0], 'Sine bar setting');

const fifteen = run({ mode: 'set', unit: 'mm', bar: '100', angle: '15' });
assert.equal(fifteen.big, '25.882 mm');
assert.equal(fifteen.stackValue.toFixed(3), '25.882');
assert.equal(fifteen.errorText, '+0.20 arcsec');
assert.equal(fifteen.sensitivityText, '2.14 arcsec');
assert.equal(fifteen.sensitivityLabel, 'Per 0.001 mm step');

const inch = run({ mode: 'set', unit: 'in', bar: '5', angle: '20' });
assert.equal(inch.big, '1.7101 in');
assert.equal(inch.exactText, '1.71010 in');
assert.equal(inch.errorText, '-0.03 arcsec');
assert.equal(inch.sensitivityLabel, 'Per 0.0001 in step');
assert.ok(Math.abs(inch.stackValue - 1.7101) < 1e-12);

const measured = run({ mode: 'measure', unit: 'mm', bar: '100', stack: '50' });
assert.equal(measured.big, '30\u00b0 00\u2032 00\u2033');
assert.equal(measured.angleText, '30 deg');
assert.equal(measured.errorText, null, 'a measured stack has no rounding error row');
assert.equal(measured.rows.length, 6);
assert.equal(measured.rows[0][0], 'Roll centre distance');

// ---- A steeper request never yields a lower stack while the angle grows.
let previous = -1;
for (const angle of [0, 1, 5, 10, 20, 30, 45, 60, 75, 85, 89.5]) {
  const result = run({ mode: 'set', unit: 'mm', bar: '100', angle: String(angle) });
  assert.ok(result.stackValue >= previous, 'the stack is monotonic at ' + angle);
  previous = result.stackValue;
  assert.ok(result.stackValue < 100 || angle === 89.5, 'the stack stays below the bar');
}

// ---- The realised angle is the arcsine of the rounded stack.
const fortyFive = run({ mode: 'set', unit: 'mm', bar: '100', angle: '45' });
const expectedRealised = Math.asin(fortyFive.stackValue / 100) / RAD;
assert.equal(fortyFive.realisedText, C.show(expectedRealised, 5) + ' deg (' + C.dms(expectedRealised) + ')');
assert.equal(fortyFive.errorText, '+' + fixed((expectedRealised - 45) * 3600, 2) + ' arcsec');
assert.ok(Math.abs((expectedRealised - 45) * 3600 - 0.94) < 0.01, 'the block rounding error is about 0.94 arcsec');

// ---- Closed-form anchors independent of the page: 30 degrees is half the
// distance, 45 degrees is the distance over root two, and a 5 in bar at 30
// degrees is exactly 2.5 in.
assert.ok(Math.abs(run({ mode: 'set', unit: 'mm', bar: '100', angle: '30' }).stackValue - 50) < 1e-12);
assert.ok(Math.abs(fortyFive.stackValue - 100 / Math.SQRT2) <= 0.0005 + 1e-12);
assert.equal(run({ mode: 'set', unit: 'in', bar: '5', angle: '30' }).big, '2.5000 in');
assert.equal(run({ mode: 'measure', unit: 'mm', bar: '100', stack: '50' }).angleText, '30 deg', 'read back 50 mm as 30 deg');

// ---- Seeded set-mode trials recomputed along an independent path.
const seeded = (() => {
  let state = 202611302320;
  return () => {
    state = (state * 1103515245 + 12345) % 2147483648;
    return state / 2147483648;
  };
})();
let checkedSet = 0;
for (let trial = 0; trial < 300; trial += 1) {
  const id = seeded() < 0.6 ? 'mm' : 'in';
  const unit = C.UNITS[id];
  const barRaw = unit.minBar + seeded() * (unit.maxBar - unit.minBar);
  const bar = id === 'mm' ? Math.round(barRaw * 10) / 10 : Math.round(barRaw * 1000) / 1000;
  const angle = Math.round(seeded() * 895) / 10;
  const spec = { mode: 'set', unit: id, bar: String(bar), angle: String(angle) };
  const result = run(spec);

  const exact = bar * Math.sin(angle * RAD);
  const stack = Math.floor(exact / unit.step + 0.5) * unit.step;
  const realised = Math.asin(stack / bar) / RAD;
  const error = (realised - angle) * 3600;
  const errorShown = Math.abs(error) < 0.005 ? 0 : error;
  const sensitivity = unit.step / (bar * Math.cos(angle * RAD)) * RAD_ARCSEC;
  assert.ok(Math.abs(result.stackValue - stack) < 1e-12, 'stack matches at trial ' + trial);
  assert.ok(Math.abs(result.stackValue - exact) <= unit.step / 2 + 1e-12, 'stack is the nearest block');
  assert.equal(result.big, fixed(stack, unit.decimals) + ' ' + unit.label);
  assert.equal(result.exactText, fixed(exact, unit.decimals + 1) + ' ' + unit.label);
  assert.equal(result.errorText, (errorShown >= 0 ? '+' : '') + fixed(errorShown, 2) + ' arcsec');
  assert.equal(result.sensitivityText, C.show(sensitivity, 2) + ' arcsec');
  {
    const comp = 90 - angle;
    const compStack = Math.floor(bar * Math.sin(comp * RAD) / unit.step + 0.5) * unit.step;
    assert.equal(result.complementText, C.dms(comp) + ', stack ' + fixed(compStack, unit.decimals) + ' ' + unit.label);
  }
  assert.ok(result.stackValue >= 0 && result.stackValue < bar, 'the stack stays inside the bar');
  checkedSet += 1;
}
assert.equal(checkedSet, 300);

// ---- Seeded measure-mode trials.
let checkedMeasure = 0;
for (let trial = 0; trial < 200; trial += 1) {
  const id = seeded() < 0.6 ? 'mm' : 'in';
  const unit = C.UNITS[id];
  const bar = id === 'mm' ? 100 + Math.round(seeded() * 9000) / 10 : 0.5 + Math.round(seeded() * 395) / 10;
  const stack = Math.round(seeded() * bar / unit.step) * unit.step;
  if (stack >= bar) continue;
  const result = run({ mode: 'measure', unit: id, bar: String(bar), stack: String(stack) });
  const angle = Math.asin(stack / bar) / RAD;
  assert.equal(result.angleText, C.show(angle, 5) + ' deg');
  assert.equal(result.big, C.dms(angle));
  assert.equal(result.errorText, null);
  assert.ok(Math.abs(result.stackValue - stack) < 1e-12);
  const sensitivity = unit.step / (bar * Math.cos(angle * RAD)) * RAD_ARCSEC;
  assert.equal(result.sensitivityText, C.show(sensitivity, 2) + ' arcsec');
  checkedMeasure += 1;
}
assert.ok(checkedMeasure >= 190, 'the measure sweep ran: ' + checkedMeasure);

// ---- The complement is the other way to set the same bar.
for (const angle of [10, 30, 50, 70, 89.5]) {
  const result = run({ mode: 'set', unit: 'mm', bar: '100', angle: String(angle) });
  const comp = Number(result.complementText.split(', stack ')[1].split(' ')[0]);
  const expected = 100 * Math.sin((90 - angle) * RAD);
  assert.ok(Math.abs(comp - expected) <= 0.0005 + 1e-12, 'complement stack is the nearest block at ' + angle);
}

// ---- Unit conversion keeps the physical length.
assert.equal(C.convertLength('100', 'mm', 'in'), '3.937');
assert.equal(C.convertLength('5', 'in', 'mm'), '127');
assert.equal(C.convertLength('25.882', 'mm', 'in'), '1.019');
assert.equal(C.convertLength('1.7101', 'in', 'mm'), '43.437');
assert.equal(C.convertLength('', 'mm', 'in'), null);
assert.equal(C.convertLength('-2', 'mm', 'in'), null);

// ---- Validation messages.
assert.equal(failure({ mode: 'set', unit: 'mm', bar: '100', angle: '90' }), 'Enter an angle of 0 to 89.5 degrees.');
assert.equal(failure({ mode: 'set', unit: 'mm', bar: '100', angle: '89.6' }), 'Enter an angle of 0 to 89.5 degrees.');
assert.equal(failure({ mode: 'set', unit: 'mm', bar: '100', angle: '-1' }), 'Enter an angle of 0 to 89.5 degrees.');
assert.equal(failure({ mode: 'set', unit: 'mm', bar: '5', angle: '10' }), 'The roll centre distance must be between 10 and 1000 mm.');
assert.equal(failure({ mode: 'set', unit: 'mm', bar: '1001', angle: '10' }), 'The roll centre distance must be between 10 and 1000 mm.');
assert.equal(failure({ mode: 'set', unit: 'in', bar: '0.3', angle: '10' }), 'The roll centre distance must be between 0.4 and 40 in.');
assert.equal(failure({ mode: 'set', unit: 'mm', bar: '100', angle: '' }), 'Enter a number for the angle.');
assert.equal(failure({ mode: 'set', unit: 'mm', bar: '100', angle: 'abc' }), 'Enter a number for the angle.');
assert.equal(failure({ mode: 'set', unit: 'mm', bar: '', angle: '10' }), 'Enter a number for the roll centre distance.');
assert.equal(failure({ mode: 'measure', unit: 'mm', bar: '100', stack: '100' }), 'The block stack must be at least 0 and below the 100 mm bar.');
assert.equal(failure({ mode: 'measure', unit: 'mm', bar: '100', stack: '-1' }), 'The block stack must be at least 0 and below the 100 mm bar.');
assert.equal(failure({ mode: 'measure', unit: 'in', bar: '5', stack: '5.1' }), 'The block stack must be at least 0 and below the 5 in bar.');
assert.equal(failure({ mode: 'set', unit: 'ft', bar: '100', angle: '10' }), 'Choose millimetres or inches.');
assert.equal(failure({ mode: 'nope', unit: 'mm', bar: '100', angle: '10' }), 'Choose whether to set the angle or read a stack.');
assert.equal(failure({ mode: 'measure', unit: 'mm', bar: '100', stack: '50' }), null, 'a valid stack is accepted');
assert.equal(failure({ mode: 'set', unit: 'mm', bar: '100', angle: '12,5' }), null, 'a decimal comma is accepted');

const fieldOf = (spec) => {
  try { C.calculate(spec); } catch (error) { return error.field; }
  return null;
};
assert.equal(fieldOf({ mode: 'set', unit: 'mm', bar: '100', angle: '90' }), 'angle', 'the angle field is named');
assert.equal(fieldOf({ mode: 'set', unit: 'mm', bar: '', angle: '10' }), 'bar', 'the bar field is named');
assert.equal(fieldOf({ mode: 'set', unit: 'mm', bar: '5', angle: '10' }), 'bar', 'the bar range names the bar field');
assert.equal(fieldOf({ mode: 'measure', unit: 'mm', bar: '100', stack: '100' }), 'stack', 'the stack field is named');
assert.equal(fieldOf({ mode: 'set', unit: 'ft', bar: '100', angle: '10' }), 'unit', 'the unit field is named');

// ---- The catalog record.
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record exists');
assert.equal(record.name, 'Sine Bar Angle Calculator');
assert.equal(record.category, 'Mechanical & Structural Engineering');
assert.equal(record.subcategory, 'Estimation & calculation');
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.equal(record.reviewedAt, null);
assert.equal(record.listed, true);
assert.ok(record.method.length > 700, 'method paragraph describes the model');
assert.equal(record.sources.length, 2);
for (const source of record.sources) {
  assert.ok(/^https:\/\//.test(source.url), 'source URL is https');
  assert.ok(source.title.length > 60, 'source title is specific');
}
assert.ok(record.sources.some((source) => /sine bar/i.test(source.title)));
assert.ok(record.sources.some((source) => /gauge block/i.test(source.title)));
assert.equal(record.testCases.length, 20);
assert.equal(record.testCases.filter((test) => test.kind === 'golden').length, 8);
assert.equal(record.testCases.filter((test) => test.kind === 'boundary').length, 6);
assert.equal(record.testCases.filter((test) => test.kind === 'validation').length, 6);
assert.equal(new Set(record.tags).size, record.tags.length, 'tags are unique');
assert.equal(new Set(record.aliases).size, record.aliases.length, 'aliases are unique');
for (const tag of record.tags) assert.equal(tag, tag.toLowerCase(), 'tags are lowercase');
for (const tag of ['metrology', 'sine-bar', 'gauge-blocks', 'machining']) {
  assert.ok(record.tags.includes(tag), 'tag present: ' + tag);
}

// ---- Catalog-wide uniqueness and the growth pins.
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
assert.equal(catalog.tools.length, 2910, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2648, 'public total');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Mechanical & Structural Engineering').length, 73,
  'Mechanical count');

// ---- Replay every catalog case.
const pick = (result, key) => {
  switch (key) {
    case 'big': return result.big;
    case 'stackText': return result.stackText;
    case 'exactText': return result.exactText;
    case 'realisedText': return result.realisedText;
    case 'errorText': return result.errorText;
    case 'sensitivityText': return result.sensitivityText;
    case 'angleText': return result.angleText;
    case 'angleDms': return result.angleDms;
    case 'complementText': return result.complementText;
    case 'sub': return result.sub;
    case 'summaryText': return result.summaryText;
    default: throw new Error('unknown expected key: ' + key);
  }
};
let replayed = 0;
for (const testCase of record.testCases) {
  if ('expectedError' in testCase.expected) {
    assert.equal(failure(testCase.input), testCase.expected.expectedError, testCase.name);
    replayed += 1;
    continue;
  }
  const result = C.calculate(testCase.input);
  for (const [key, want] of Object.entries(testCase.expected)) {
    assert.equal(pick(result, key), want, testCase.name + ': ' + key);
  }
  replayed += 1;
}
assert.equal(replayed, record.testCases.length);

// ---- Page contract: shared assets, labelled controls, no storage or network.
const markupIds = new Set([...html.matchAll(/\sid="([^"]+)"/g)].map((match) => match[1]));
const requestedIds = [...html.matchAll(/getElementById\("([^"]+)"\)/g)].map((match) => match[1]);
assert.ok(requestedIds.length >= 10, 'the page looks up its controls');
for (const id of requestedIds) assert.ok(markupIds.has(id), 'script looks up a missing element id: ' + id);
for (const id of ['mode', 'unit', 'bar', 'angle', 'stack']) {
  assert.ok(new RegExp('<label for="' + id + '"').test(html), 'control has a visible label: ' + id);
}
assert.ok(/<div class="field" id="stack-field" hidden>/.test(html), 'the stack field starts hidden');
assert.ok(/\.field\[hidden\]\{display:none\}/.test(html), 'a hidden field is really removed');
assert.ok(/aria-describedby="sb-help"/.test(html), 'the inputs explain their ranges');
assert.ok(/aria-live="polite"/.test(html), 'results are announced');
assert.ok(/role="alert"/.test(html), 'errors are announced');
assert.ok(/role="status"/.test(html), 'copy feedback is announced');
assert.ok(/\/assets\/style\.css/.test(html), 'shared stylesheet');
assert.ok(/\/assets\/theme-init\.js/.test(html) && /\/assets\/app\.js/.test(html), 'shared scripts');
assert.ok(/<main>/.test(html) && /<h1>/.test(html), 'landmark and heading');
assert.ok(/min-height:44px|min-height:46px/.test(html), 'controls keep a touch-sized target');
assert.ok(/focus-visible/.test(html), 'keyboard focus is visible');
assert.ok(/<option value="set" selected>/.test(html) && /<option value="measure">/.test(html), 'the default mode is marked selected');
assert.ok(/<option value="mm" selected>/.test(html) && /<option value="in">/.test(html), 'the default unit is marked selected');
assert.ok(/setAttribute\("aria-invalid", "true"\)/.test(html), 'invalid input is marked');
assert.ok(/addEventListener\("change"/.test(html), 'changing the mode or unit re-renders');
assert.ok(/function showMode\(\)/.test(html) && /els\.angleField\.hidden = measure/.test(html), 'the mode swaps the input');
assert.ok(!/fetch\s*\(|XMLHttpRequest|localStorage|sessionStorage|indexedDB|sendBeacon|new Function|eval\s*\(/.test(html),
  'no network, storage or dynamic evaluation');
assert.ok(!/https?:\/\//.test(html), 'no external URLs');
assert.ok(!/<img\b|<iframe\b|@import/.test(html), 'no foreign assets');
assert.ok(!/class="back"|&larr;/.test(html), 'the shell owns the back link');
assert.ok(!/[^\x00-\x7F]/.test(html), 'the page source stays ASCII');

console.log('sine bar angle: 300 set trials, 200 measure trials, 20 catalog cases and the page contract pass');
