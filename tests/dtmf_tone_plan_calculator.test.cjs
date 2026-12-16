/* DTMF tone plan: an independent keypad matrix rebuilt from the row and column
   groups, the sequence arithmetic summed step by step, the tolerance window of
   the reverse lookup, the refusals, the catalog cases, the uniqueness guards and
   the page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'dtmf-tone-plan-calculator';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record exists');

const startMarker = '/* dtmf-core:start */';
const endMarker = '/* dtmf-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(core), 'the core stays free of DOM access');
const sandbox = { Math, Number, String, Object, JSON, RegExp, Array, Error, isFinite, module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = DtmfCore;', sandbox);
const C = sandbox.module.exports;

const plain = (value) => JSON.parse(JSON.stringify(value));
const plan = (input) => plain(C.plan(input));
const lookup = (input) => plain(C.lookup(input));
const failure = (fn, input) => {
  try { fn(input); } catch (error) { return error.message; }
  return null;
};
const pick = (object, dotted) => dotted.split('.').reduce((value, key) => (value == null ? value : value[key]), object);
const near = (actual, expected, tolerance, label) =>
  assert.ok(Math.abs(actual - expected) <= tolerance * Math.max(1, Math.abs(expected)),
    `${label}: ${actual} vs ${expected}`);
const digits = (value, tone, gap) => ({ digits: value, tone: String(tone), gap: String(gap) });

// ---- Exported contract.
assert.deepEqual(Object.keys(C).sort(),
  ['COLS', 'DEFAULTS', 'ERRORS', 'KEYS', 'LIMITS', 'ROWS', 'formatDeviation', 'formatFixed',
    'formatHz', 'formatMs', 'formatNumber', 'formatSeconds', 'frequencyFor', 'lookup',
    'parseDial', 'plan', 'round']);
assert.deepEqual(plain(C.DEFAULTS), { digits: '18005550199', tone: '70', gap: '60' });
assert.deepEqual(plain(C.ROWS), [697, 770, 852, 941]);
assert.deepEqual(plain(C.COLS), [1209, 1336, 1477, 1633]);
assert.equal(C.LIMITS.maxKeys, 24);
assert.equal(C.LIMITS.tolerance, 0.015);
assert.equal(C.LIMITS.minToneStandard, 40);

// ---- An independent keypad built from the four row and four column tones and
// the layout string of a telephone keypad, not from the page's own table.
const LAYOUT = ['123A', '456B', '789C', '*0#D'];
const MATRIX = {};
LAYOUT.forEach((row, rowIndex) => {
  [...row].forEach((key, columnIndex) => {
    MATRIX[key] = [C.ROWS[rowIndex], C.COLS[columnIndex]];
  });
});
assert.equal(Object.keys(MATRIX).length, 16, 'sixteen keys');
assert.deepEqual(Object.keys(plain(C.KEYS)).sort(), Object.keys(MATRIX).sort(), 'the same keys');
for (const [key, pair] of Object.entries(MATRIX)) {
  assert.deepEqual(plain(C.KEYS[key]), pair, 'frequency pair for key ' + key);
  assert.deepEqual(plain(C.frequencyFor(key)), pair, 'frequencyFor ' + key);
  assert.ok(C.ROWS.includes(pair[0]) && C.COLS.includes(pair[1]), 'pair is one row and one column');
}
// Every row and column is used exactly four times, and no pair repeats.
const pairKeys = new Set(Object.values(MATRIX).map((pair) => pair.join('/')));
assert.equal(pairKeys.size, 16, 'every row-column combination is one key');

// ---- The plan replays the matrix and sums its own durations.
let sweep = 0;
const strings = ['1', '0', '18005550199', '911', '*#', '123A456B789C*0#D', '0123456789', '999999'];
for (const value of strings) {
  for (const tone of [20, 40, 70, 100, 255]) {
    for (const gap of [0, 40, 60, 120]) {
      const result = plan(digits(value, tone, gap));
      const keys = value.toUpperCase().split('');
      const where = `${value} at ${tone}/${gap}`;
      assert.equal(result.count, keys.length, 'key count ' + where);
      assert.equal(result.toneMs, tone, 'tone duration ' + where);
      assert.equal(result.gapMs, gap, 'gap duration ' + where);
      let total = 0;
      keys.forEach((key, index) => {
        const step = result.steps[index];
        assert.equal(step.key, key, 'step key ' + where);
        assert.deepEqual([step.low, step.high], MATRIX[key], 'step pair ' + where);
        total += tone;
        if (index < keys.length - 1) total += gap;
      });
      assert.equal(result.steps.length, keys.length, 'one step per key ' + where);
      assert.equal(result.totalMs, total, 'sequence length ' + where);
      near(result.totalSeconds, total / 1000, 1e-12, 'seconds ' + where);
      assert.equal(result.belowStandardTone, tone < 40, 'tone flag ' + where);
      assert.equal(result.belowStandardGap, keys.length > 1 && gap < 40, 'gap flag ' + where);
      sweep += 1;
    }
  }
}
assert.equal(sweep, 160, 'the sweep is broad: ' + sweep);
// A single key never carries a trailing gap, however long the gap is.
const single = plan(digits('7', 70, 1000));
assert.equal(single.totalMs, 70, 'a lone key is just its tone');
assert.equal(single.belowStandardGap, false, 'a lone key has no pause to judge');

// ---- The reverse lookup names the key from its two tones, and accepts only
// readings inside 1.5 percent.
for (const [key, pair] of Object.entries(MATRIX)) {
  const result = lookup({ low: String(pair[0]), high: String(pair[1]) });
  assert.equal(result.key, key, 'lookup of key ' + key);
  assert.equal(result.lowHz, pair[0], 'row tone ' + key);
  assert.equal(result.highHz, pair[1], 'column tone ' + key);
  assert.equal(result.lowDeviationPercent, 0, 'no deviation ' + key);
}
for (const [key, pair] of Object.entries(MATRIX)) {
  for (const offset of [-0.014, 0.014]) {
    const low = pair[0] * (1 + offset);
    const high = pair[1] * (1 - offset);
    const result = lookup({ low: String(low), high: String(high) });
    assert.equal(result.key, key, 'lookup inside tolerance for ' + key);
    near(result.lowDeviationPercent, offset * 100, 1e-9, 'low deviation ' + key);
    near(result.highDeviationPercent, -offset * 100, 1e-9, 'high deviation ' + key);
  }
}
// Just outside the window the reading falls into no group and is refused.
assert.equal(failure(lookup, { low: String(697 * 1.02), high: '1209' }), C.ERRORS.row);
assert.equal(failure(lookup, { low: '697', high: String(1209 * 1.02) }), C.ERRORS.column);
assert.equal(failure(lookup, { low: '770', high: '697' }), C.ERRORS.order);
// A half-way frequency is closer to one row than the other but outside both windows.
assert.equal(failure(lookup, { low: '730', high: '1209' }), C.ERRORS.row);
assert.equal(failure(lookup, { low: '697', high: '1250' }), C.ERRORS.column);

// ---- Parsing the dial string.
assert.deepEqual(plain(C.parseDial('1a2B')), ['1', 'A', '2', 'B']);
assert.deepEqual(plain(C.parseDial('*#')), ['*', '#']);
assert.equal(failure(C.parseDial, ''), C.ERRORS.digitsMissing);
assert.equal(failure(C.parseDial, '12-3'), C.ERRORS.digitsCharacter);
assert.equal(failure(C.parseDial, '12 3'), C.ERRORS.digitsCharacter);
assert.equal(failure(C.parseDial, '12E3'), C.ERRORS.digitsCharacter);
assert.equal(failure(C.parseDial, '9'.repeat(25)), C.ERRORS.digitsLength);
assert.equal(plan(digits('9'.repeat(24), 70, 60)).count, 24, 'twenty-four keys are accepted');
assert.equal(plan(digits('  911  ', 70, 60)).count, 3, 'surrounding spaces are trimmed');

// ---- Refusals are the page's user-facing messages.
assert.equal(failure(C.plan, digits('911', '', 60)), C.ERRORS.toneMissing);
assert.equal(failure(C.plan, digits('911', 70, '')), C.ERRORS.gapMissing);
for (const bad of ['19', '1001', '70.5', '-70', '7e1', '70ms']) {
  assert.equal(failure(C.plan, digits('911', bad, 60)), C.ERRORS.tone, 'refused tone ' + bad);
}
for (const bad of ['1001', '60.5', '-1', '6e1']) {
  assert.equal(failure(C.plan, digits('911', 70, bad)), C.ERRORS.gap, 'refused gap ' + bad);
}
assert.equal(failure(lookup, { low: '', high: '1209' }), C.ERRORS.lowMissing);
assert.equal(failure(lookup, { low: '697', high: '' }), C.ERRORS.highMissing);
for (const bad of ['abc', '0', '-697', '4001', '6e2']) {
  assert.equal(failure(lookup, { low: bad, high: '1209' }), C.ERRORS.low, 'refused low ' + bad);
}
for (const bad of ['abc', '0', '-1209', '4001']) {
  assert.equal(failure(lookup, { low: '697', high: bad }), C.ERRORS.high, 'refused high ' + bad);
}
assert.equal(failure(lookup, { low: '941', high: '941' }), C.ERRORS.order);
// Decimal commas are accepted in the lookup fields.
assert.equal(lookup({ low: '697,4', high: '1209' }).key, '1');

// ---- Number formatting.
assert.equal(C.formatHz(697), '697 Hz');
assert.equal(C.formatHz(1633), '1,633 Hz');
assert.equal(C.formatMs(1370), '1,370 ms');
assert.equal(C.formatSeconds(1.37), '1.37 s');
assert.equal(C.formatDeviation(1.43472022956), '+1.43%');
assert.equal(C.formatDeviation(-1.32340777502), '-1.32%');
assert.equal(C.formatDeviation(0), '0.00%');
assert.equal(C.formatDeviation(0.001), '0.00%');
assert.equal(C.formatFixed(24, 0), '24');
assert.equal(C.formatNumber(1234.5, 6), '1,234.5');

// ---- Catalog cases.
assert.equal(record.testCases.length, 20, 'the record ships twenty cases');
let counts = { golden: 0, boundary: 0, validation: 0 };
let checked = 0;
for (const testCase of record.testCases) {
  counts[testCase.kind] += 1;
  const isLookup = 'low' in testCase.input;
  const fn = isLookup ? lookup : plan;
  const message = failure(fn, testCase.input);
  if (testCase.expectedError) {
    assert.equal(message, testCase.expectedError, testCase.name);
    continue;
  }
  assert.equal(message, null, testCase.name + ' should compute: ' + message);
  const result = fn(testCase.input);
  for (const [target, expected] of Object.entries(testCase.expected)) {
    const actual = pick(result, target);
    if (typeof expected === 'number' && typeof actual === 'number') {
      assert.ok(Math.abs(actual - expected) <= 1e-9 * Math.max(1, Math.abs(expected)),
        `${testCase.name}: ${target} ${actual} vs ${expected}`);
    } else {
      assert.equal(actual, expected, `${testCase.name}: ${target}`);
    }
    checked += 1;
  }
}
assert.deepEqual(counts, { golden: 6, boundary: 7, validation: 7 }, 'case mix');
assert.ok(checked >= 60, 'the cases replay many fields: ' + checked);

// ---- Counts the release ships.
assert.equal(catalog.tools.length, 3019, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2757, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Communications Engineering').length, 78,
  'Communications Engineering count');

// ---- Uniqueness: no other record shares the slug, name, alias or tag set.
const others = catalog.tools.filter((tool) => tool.slug !== slug);
assert.ok(!others.some((tool) => tool.slug === slug));
assert.ok(!others.some((tool) => tool.name.toLowerCase() === record.name.toLowerCase()));
const aliases = new Set(others.flatMap((tool) => (tool.aliases || []).map((alias) => alias.toLowerCase())));
for (const alias of record.aliases) assert.ok(!aliases.has(alias.toLowerCase()), 'alias reused: ' + alias);
const tagSets = new Set(others.map((tool) => (tool.tags || []).slice().sort().join('|')));
assert.ok(!tagSets.has(record.tags.slice().sort().join('|')), 'the tag set is reused');
const conversions = JSON.parse(fs.readFileSync(path.join(root, 'data/generated-conversion-tools.json'), 'utf8'));
assert.ok(JSON.stringify(conversions).indexOf(slug) === -1, 'not a conversion redirect');
const workbenches = JSON.parse(fs.readFileSync(path.join(root, 'data/formula-workbenches.json'), 'utf8'));
assert.ok(JSON.stringify(workbenches).indexOf(slug) === -1, 'not a formula workbench');
for (const concept of ['dtmf', 'touch-tone', 'touchtone', 'dial string', 'tone plan', 'keypad tone']) {
  const clash = others.filter((tool) => (tool.slug + ' ' + tool.name + ' ' + (tool.aliases || []).join(' '))
    .toLowerCase().indexOf(concept) > -1);
  assert.ok(clash.length === 0, 'concept already present: ' + concept + ' -> ' + clash.map((t) => t.slug));
}

// ---- The record is complete and conservative.
assert.equal(record.category, 'Communications Engineering');
assert.equal(record.subcategory, 'Planning');
assert.equal(record.listed, true);
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.ok(record.method && record.method.length > 900, 'the method is documented');
assert.ok(record.method.indexOf('Q.24') > -1, 'the method states the receiver timing');
assert.ok(record.sources.length >= 2 && record.sources.every((source) => /^https:\/\//.test(source.url)),
  'the sources are cited with absolute https URLs');
assert.ok(!('testCaseCount' in record), 'testCaseCount belongs to tool-meta');

// ---- Page contract: shared assets, labelled controls, no storage or network.
const markupIds = [...html.matchAll(/\sid="([^"]+)"/g)].map((match) => match[1]);
assert.equal(new Set(markupIds).size, markupIds.length, 'no duplicate element ids');
const requestedIds = [...html.matchAll(/getElementById\(['"]([^'"]+)['"]\)/g)].map((match) => match[1]);
assert.ok(requestedIds.length >= 5, 'the page looks up its controls');
for (const id of requestedIds) assert.ok(markupIds.includes(id), 'script looks up a missing element id: ' + id);
for (const field of ['in-digits', 'in-tone', 'in-gap', 'in-low', 'in-high']) {
  assert.ok(new RegExp(`<label[^>]*for="${field}"`).test(html), 'labelled control: ' + field);
  assert.ok(new RegExp(`id="${field}"`).test(html), 'present control: ' + field);
}
assert.ok(/aria-live="polite"/.test(html), 'results are announced');
assert.ok(/role="alert"/.test(html), 'errors are announced');
assert.ok(/\/assets\/style\.css/.test(html), 'shared stylesheet');
assert.ok(/\/assets\/theme-init\.js/.test(html) && /\/assets\/app\.js/.test(html), 'shared scripts');
assert.ok(/<main\b/.test(html) && /<h1>/.test(html), 'landmark and heading');
assert.ok(/min-height:44px/.test(html), 'controls keep a touch-sized target');
assert.ok(/focus-visible/.test(html), 'keyboard focus is visible');
assert.ok(/overflow-wrap:anywhere/.test(html), 'long values wrap instead of clipping');
assert.ok(/max-width:none/.test(html), 'the shared 720 px input cap is lifted');
assert.ok(!/class="back"/.test(html), 'the shell injects the breadcrumb, so no page back link');
assert.ok(/aria-pressed/.test(html), 'the play control reports its state');
assert.ok(!/fetch\s*\(|XMLHttpRequest|localStorage|sessionStorage|indexedDB|sendBeacon|new Function|eval\s*\(/.test(html),
  'no network, storage or dynamic evaluation');
assert.ok(!/https?:\/\//.test(html), 'no external URLs');
assert.ok(!/<img\b|<iframe\b|@import/.test(html), 'no foreign assets');
assert.ok(!/[^\x00-\x7F]/.test(html), 'the page source stays ASCII');

console.log('dtmf tone plan: ' + record.testCases.length + ' catalog cases (' + checked + ' fields), '
  + sweep + ' sweep points, ' + catalog.tools.length + ' records');
