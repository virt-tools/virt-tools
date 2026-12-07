/* Secondary containment volume: the container rule, formatting, golden cases
   from an independent Decimal oracle, random identities, validation messages,
   catalog replay and the page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'secondary-containment-volume-calculator';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* containment-core:start */';
const endMarker = '/* containment-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(core), 'the core stays free of DOM access');
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = ContainmentCore;', sandbox);
const C = sandbox.module.exports;

const plain = (value) => JSON.parse(JSON.stringify(value));
const run = (largest, total, length, width, depth) =>
  plain(C.compute({ largest, total, length, width, depth }));
const failure = (largest, total, length, width, depth) => {
  try {
    run(largest, total, length, width, depth);
  } catch (error) {
    return error.message;
  }
  return null;
};
const close = (a, b, label, tolerance = 1e-9) => {
  assert.ok(Math.abs(a - b) <= Math.abs(b) * tolerance + 1e-12, label + ' (' + a + ' vs ' + b + ')');
};

// ---- Constants and the accepted ranges.
assert.equal(C.GAL_TO_L, 3.785411784);
assert.deepEqual(plain(C.DEFAULTS), { largest: '1000', total: '4000', length: '4', width: '3', depth: '0.3' });
assert.deepEqual(plain(C.LIMITS.largest), [0.1, 1000000, 'Largest container volume must be from 0.1 to 1,000,000 litres.']);
assert.deepEqual(plain(C.LIMITS.total), [0.1, 1000000, 'Total capacity must be from 0.1 to 1,000,000 litres.']);
assert.deepEqual(plain(C.LIMITS.length), [0.1, 100, 'Containment length must be from 0.1 to 100 metres.']);
assert.deepEqual(plain(C.LIMITS.width), [0.1, 100, 'Containment width must be from 0.1 to 100 metres.']);
assert.deepEqual(plain(C.LIMITS.depth), [0.01, 5, 'Containment depth must be from 0.01 to 5 metres.']);

// ---- The rule: the larger of 10% of total capacity and the largest container.
const base = run('1000', '4000', '4', '3', '0.3');
close(base.tenPercentL, 400, 'ten percent of four thousand litres');
close(base.requiredL, 1000, 'largest container governs');
assert.equal(base.governing, 'largest');
close(base.areaM2, 12, 'floor area');
close(base.providedL, 3600, 'twelve square metres at 0.3 m');
close(base.providedL, base.areaM2 * base.depth * 1000, 'volume is area times depth');
close(base.marginL, base.providedL - base.requiredL, 'margin is provided minus required');
close(base.coveragePct, base.providedL / base.requiredL * 100, 'coverage is the ratio in percent');
close(base.depthNeededM * base.areaM2 * 1000, base.requiredL, 'depth needed clears the rule');
close(base.providedGal * C.GAL_TO_L, base.providedL, 'US gallons convert back');
close(base.requiredGal * C.GAL_TO_L, base.requiredL, 'requirement in US gallons');

// Doubling the floor depth or the floor area doubles the volume held.
close(run('1000', '4000', '4', '3', '0.6').providedL, 2 * base.providedL, 'double the depth');
close(run('1000', '4000', '8', '3', '0.3').providedL, 2 * base.providedL, 'double the length');
close(run('1000', '4000', '4', '6', '0.3').providedL, 2 * base.providedL, 'double the width');

// ---- Formatting: grouped thousands, fixed digits, sign handling.
assert.equal(C.formatFixed(3600, 0), '3,600');
assert.equal(C.formatFixed(2600, 0), '2,600');
assert.equal(C.formatFixed(951.0193876, 0), '951');
assert.equal(C.formatFixed(0.1, 1), '0.1');
assert.equal(C.formatFixed(13208602.617907, 0), '13,208,603');
assert.equal(C.formatFixed(-1600, 0), '-1,600');
assert.equal(C.formatFixed(0, 2), '0.00');

// ---- Golden and boundary values, computed twice: a 50-digit Decimal oracle
// and the page core here.
const ORACLE = [
  ['1000', '4000', '4', '3', '0.3', 1000, 3600, 2600, 360, 0.083333333333, 'largest'],
  ['200', '5000', '4', '3', '0.3', 500, 3600, 3100, 720, 0.041666666667, 'tenPercent'],
  ['2000', '4000', '2', '1', '0.2', 2000, 400, -1600, 20, 1, 'largest'],
  ['1200', '12000', '3', '2', '0.2', 1200, 1200, 0, 100, 0.2, 'largest'],
  ['50000', '200000', '20', '15', '0.5', 50000, 150000, 100000, 300, 0.166666666667, 'largest'],
  ['18927.05892', '75708.23568', '10', '6', '0.6', 18927.05892, 36000, 17072.94108, 190.203877697867, 0.315450982, 'largest'],
  ['0.1', '0.1', '0.1', '0.1', '0.01', 0.1, 0.1, 0, 100, 0.01, 'largest'],
  ['1000000', '1000000', '100', '100', '5', 1000000, 50000000, 49000000, 5000, 0.1, 'largest'],
  ['100', '1000', '2', '1', '0.01', 100, 20, -80, 20, 0.05, 'largest'],
  ['500', '5000', '4', '3', '0.3', 500, 3600, 3100, 720, 0.041666666667, 'largest'],
  ['4000', '4000', '4', '3', '0.3', 4000, 3600, -400, 90, 0.333333333333, 'largest']
];
for (const [largest, total, length, width, depth, requiredL, providedL, marginL, pct, depthNeeded, governing] of ORACLE) {
  const label = largest + ' L of ' + total + ' L on ' + length + ' x ' + width + ' x ' + depth;
  const result = run(largest, total, length, width, depth);
  close(result.requiredL, requiredL, label + ' required');
  close(result.providedL, providedL, label + ' provided');
  close(result.marginL, marginL, label + ' margin');
  close(result.coveragePct, pct, label + ' coverage');
  close(result.depthNeededM, depthNeeded, label + ' depth needed');
  assert.equal(result.governing, governing, label + ' governing rule');
}

// ---- Random settings: the definition holds everywhere in range.
let seed = 20261205;
const random = () => {
  seed = (seed * 1103515245 + 12345) % 2147483648;
  return seed / 2147483648;
};
for (let iteration = 0; iteration < 240; iteration += 1) {
  const largest = (0.1 + random() * 999.9).toFixed(2);
  const total = (Number(largest) + random() * 5000).toFixed(2);
  const length = (0.1 + random() * 40).toFixed(2);
  const width = (0.1 + random() * 40).toFixed(2);
  const depth = (0.01 + random() * 2).toFixed(3);
  const label = 'random ' + largest + '/' + total + ' L on ' + length + 'x' + width + 'x' + depth;
  const result = run(largest, total, length, width, depth);
  close(result.tenPercentL, Number(total) * 0.1, label + ' ten percent', 1e-12);
  close(result.requiredL, Math.max(Number(total) * 0.1, Number(largest)), label + ' required', 1e-12);
  close(result.providedL, Number(length) * Number(width) * Number(depth) * 1000, label + ' provided', 1e-12);
  close(result.marginL, result.providedL - result.requiredL, label + ' margin', 1e-12);
  close(result.coveragePct, result.providedL / result.requiredL * 100, label + ' coverage', 1e-12);
  close(result.depthNeededM * result.areaM2 * 1000, result.requiredL, label + ' depth needed', 1e-12);
  assert.deepEqual(run(largest, total, length, width, depth), result, label + ' deterministic');
}

// ---- Validation messages are the page's own wording.
assert.equal(failure('', '4000', '4', '3', '0.3'), 'Enter the largest container volume in litres.');
assert.equal(failure('   ', '4000', '4', '3', '0.3'), 'Enter the largest container volume in litres.');
assert.equal(failure(null, '4000', '4', '3', '0.3'), 'Enter the largest container volume in litres.');
assert.equal(failure('one tonne', '4000', '4', '3', '0.3'), 'Enter the largest container volume as a number, such as 1000.');
assert.equal(failure('0', '4000', '4', '3', '0.3'), 'Largest container volume must be from 0.1 to 1,000,000 litres.');
assert.equal(failure('1000', '', '4', '3', '0.3'), 'Enter the total capacity of all containers in litres.');
assert.equal(failure('1000', 'lots', '4', '3', '0.3'), 'Enter the total capacity as a number, such as 4000.');
assert.equal(failure('1000', '500', '4', '3', '0.3'), 'Total capacity must be at least the largest container volume.');
assert.equal(failure('1000', '4000', '', '3', '0.3'), 'Enter the containment length in metres.');
assert.equal(failure('1000', '4000', '4', '', '0.3'), 'Enter the containment width in metres.');
assert.equal(failure('1000', '4000', '4', '3', ''), 'Enter the containment depth in metres.');
assert.equal(failure('1000', '4000', '4', '3', '6'), 'Containment depth must be from 0.01 to 5 metres.');
assert.equal(failure('1000', '4000', '4', '3', '0.001'), 'Containment depth must be from 0.01 to 5 metres.');
assert.equal(failure('1000', '4000', '101', '3', '0.3'), 'Containment length must be from 0.1 to 100 metres.');
assert.equal(failure('0.1', '0.1', '0.1', '0.1', '0.01'), null, 'the minimum corner is accepted');
assert.equal(failure('1000000', '1000000', '100', '100', '5'), null, 'the maximum corner is accepted');
assert.equal(failure(' 1000 ', ' 4000 ', ' 4 ', ' 3 ', ' 0.3 '), null, 'surrounding space is trimmed');
assert.equal(failure('1000', '4000', '4', '3', '.3'), null, 'a leading point is accepted');

// ---- Catalog record and its cases must agree with the core.
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const pageDirs = fs.readdirSync(path.join(root, 'frontend', 'tools'), { withFileTypes: true })
  .filter((entry) => entry.isDirectory()).length;
assert.equal(catalog.tools.filter((tool) => tool.listed !== false).length, pageDirs,
  'every listed tool record has a page');
assert.equal(catalog.tools.filter((tool) => tool.listed !== false).length, 2530, 'public tools');
assert.equal(catalog.tools.length, 2791, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Safety & Emergency').length, 57,
  'Safety & Emergency count');
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record missing');
assert.equal(record.name, 'Secondary Containment Volume Calculator');
assert.equal(record.category, 'Safety & Emergency');
assert.equal(record.subcategory, 'Estimation & calculation');
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.equal(record.listed, true);
assert.equal(record.reviewedAt, null);
assert.equal(record.legacyCategory, null);
assert.ok(record.description.length > 80, 'description is descriptive');
assert.ok(record.guidance.includes('capacity sum'), 'guidance separates the sum from a plan approval');
assert.ok(record.guidance.includes('rain'), 'guidance names what eats into the usable depth');
assert.ok(record.method.includes('larger of those two figures'), 'method derives the governing rule');
assert.ok(record.method.includes('browser'), 'method documents local execution');
assert.equal(record.sources.length, 1, 'the regulation is cited');
assert.ok(record.sources[0].url.startsWith('https://www.law.cornell.edu/cfr/text/40/264.175'),
  'the citation points at the regulation text');
assert.ok(record.sources[0].title.includes('264.175'), 'the title names the section');
const kinds = (kind) => record.testCases.filter((testCase) => testCase.kind === kind).length;
assert.equal(record.testCases.length, 16, 'catalog case count');
assert.equal(kinds('golden'), 6, 'six golden cases');
assert.equal(kinds('boundary'), 5, 'five boundary cases');
assert.equal(kinds('validation'), 5, 'five validation cases');
for (const testCase of record.testCases) {
  const { largest, total, length, width, depth } = testCase.input;
  if (testCase.expectedError) {
    assert.equal(failure(largest, total, length, width, depth), testCase.expectedError, testCase.name);
    continue;
  }
  const result = run(largest, total, length, width, depth);
  const expected = testCase.expected;
  close(result.requiredL, expected.requiredL, testCase.name + ' required');
  close(result.providedL, expected.providedL, testCase.name + ' provided');
  close(result.marginL, expected.marginL, testCase.name + ' margin');
  close(result.coveragePct, expected.coveragePct, testCase.name + ' coverage');
  close(result.depthNeededM, expected.depthNeededM, testCase.name + ' depth needed');
  close(result.providedGal, expected.providedGal, testCase.name + ' gallons');
  assert.equal(result.governing, expected.governing, testCase.name + ' governing rule');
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
for (const tag of ['containment', 'spill', 'berm', 'secondary-containment']) {
  assert.ok(record.tags.includes(tag), 'new tag present: ' + tag);
}

// ---- Page contract: shared assets, labelled controls, no storage or network.
const markupIds = new Set([...html.matchAll(/\sid="([^"]+)"/g)].map((match) => match[1]));
const requestedIds = [...html.matchAll(/getElementById\("([^"]+)"\)/g)].map((match) => match[1]);
assert.ok(requestedIds.length >= 8, 'the page looks up its controls');
for (const id of requestedIds) assert.ok(markupIds.has(id), 'script looks up a missing element id: ' + id);
for (const id of ['largest', 'total', 'length', 'width', 'depth']) {
  assert.ok(new RegExp('<label for="' + id + '">').test(html), 'the ' + id + ' field has a visible label');
}
assert.ok(/aria-live="polite"/.test(html), 'results are announced');
assert.ok(/role="alert"/.test(html), 'errors are announced');
assert.ok(/\/assets\/style\.css/.test(html), 'shared stylesheet');
assert.ok(/\/assets\/theme-init\.js/.test(html) && /\/assets\/app\.js/.test(html), 'shared scripts');
assert.ok(/<main>/.test(html) && /<h1>/.test(html), 'landmark and heading');
assert.ok(/min-height:44px/.test(html), 'controls keep a touch-sized target');
assert.ok(/focus-visible/.test(html), 'keyboard focus is visible');
assert.ok(/inputmode="decimal"/.test(html), 'a numeric keyboard is offered on touch');
assert.ok(/<form id="containment-form" novalidate>/.test(html), 'the form is a real form and does not native-validate');
assert.ok(/<dl class="all" id="details"><\/dl>/.test(html), 'the detail list is present');
assert.ok(/\.all-row\{[^}]*display:flex/.test(html), 'detail rows are flex rows that wrap on narrow screens');
assert.equal((html.match(/<input\b/g) || []).length, 5, 'five inputs: largest, total, length, width and depth');
assert.ok(!/fetch\s*\(|XMLHttpRequest|localStorage|sessionStorage|indexedDB|sendBeacon|new Function|eval\s*\(/.test(html),
  'no network, storage or dynamic evaluation');
assert.ok(!/https?:\/\//.test(html), 'no external URLs');
assert.ok(!/<img\b|<iframe\b|@import/.test(html), 'no foreign assets');
assert.ok(!/[^\x00-\x7F]/.test(html.replace(/<title>[^<]*<\/title>/, '')), 'the page source stays ASCII');

console.log('secondary containment volume: container rule, 240 random settings, 16 catalog cases and the page contract pass');
