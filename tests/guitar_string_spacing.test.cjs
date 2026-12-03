/* Guitar nut string spacing: the two layout rules, band boundaries,
   refusal wording, catalog replay and the page's offline contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'guitar-string-spacing-calculator';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* spacing-core:start */';
const endMarker = '/* spacing-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(core), 'the core stays free of DOM access');
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = SpacingCore;', sandbox);
const C = sandbox.module.exports;
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const entry = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(entry, 'catalog record missing');
const plain = (value) => JSON.parse(JSON.stringify(value));
const run = (input) => plain(C.build(input));
const fail = (input) => {
  try { C.build(input); } catch (error) { return error.message; }
  return null;
};
const near = (actual, expected) => Math.abs(actual - expected) <= 0.0050001;
const base = C.DEFAULTS;
const TWELVE = '0.25, 0.25, 0.33, 0.33, 0.43, 0.43, 0.66, 0.66, 0.86, 0.86, 1.17, 1.17';

// ---- The shipped default: a 10-46 set on a 43 mm nut, 3 mm edges, equal gaps.
const def = run(base);
assert.deepEqual(def.centres, [3.13, 10.08, 17.12, 24.32, 31.74, 39.42]);
assert.deepEqual(def.gaps, [6.66, 6.66, 6.66, 6.66, 6.66]);
assert.deepEqual(def.spacings, [6.95, 7.04, 7.21, 7.42, 7.68]);
assert.equal(def.firstCentre, 3.13);
assert.equal(def.lastCentre, 39.42);
assert.equal(def.spread, 36.29);
assert.equal(def.avgSpacing, 7.26);
assert.equal(def.gapMin, 6.66);
assert.equal(def.gapMax, 6.66);
assert.equal(def.spacingMin, 6.95);
assert.equal(def.spacingMax, 7.68);
assert.equal(def.bassEdge, 3);
assert.equal(def.farEdge, 3);
assert.equal(def.warnings.length, 0);
assert.equal(def.statusKind, 'ok');
assert.equal(def.slots.length, 6);
assert.equal(def.slots[0].gauge, 0.25);
assert.equal(def.slots[5].gap, null);
assert.ok(def.summary.includes('6 strings on a 43 mm nut'), 'summary carries the count and width');
assert.ok(def.summary.includes('6.66 mm clear between slots'), 'summary carries the gap');
assert.ok(def.summary.includes('from the treble edge'), 'summary names the measuring edge');
assert.ok(def.explanation.some((line) => line.includes('37.00 mm') && line.includes('3.70 mm') && line.includes('6.66 mm')), 'explanation shows the gap division');
assert.ok(def.explanation.some((line) => line.includes('40.00 mm')), 'explanation closes on the far edge');

// ---- Independent geometry: centres are edge + half gauge + cumulative pitch,
// built from a prefix sum rather than the page's running total.
const centresFrom = (gauges, edge, pitch) => {
  const prefix = [0];
  for (let i = 1; i < gauges.length; i += 1) prefix.push(prefix[i - 1] + (gauges[i - 1] + gauges[i]) / 2);
  return gauges.map((gauge, i) => edge + gauges[0] / 2 + i * pitch + prefix[i]);
};
const parsed = (text) => text.split(',').map((token) => Number(token.trim()));

// ---- Seeded sweep: 300 layouts recomputed from the raw inputs.
let seed = 20261202;
const rand = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
let checked = 0;
let refused = 0;
while (checked < 300) {
  const count = 4 + Math.floor(rand() * 9);
  const nut = Math.round((25 + rand() * 65) * 10) / 10;
  const edge = Math.round((0.5 + rand() * 5.5) * 10) / 10;
  const mode = rand() < 0.5 ? 'gaps' : 'centres';
  const gauges = [];
  for (let i = 0; i < count; i += 1) gauges.push(Math.round((0.10 + rand() * 1.90) * 100) / 100);
  const input = { strings: String(count), nut: String(nut), edge: String(edge), gauges: gauges.join(', '), mode };
  const usable = nut - 2 * edge;
  const sum = gauges.reduce((total, gauge) => total + gauge, 0);
  let expectedCentres = null;
  if (mode === 'gaps') {
    const room = usable - sum;
    if (room <= 0) {
      assert.ok(fail(input), 'a layout that cannot fit is refused: ' + JSON.stringify(input));
      refused += 1;
      checked += 1;
      continue;
    }
    expectedCentres = centresFrom(gauges, edge, room / (count - 1));
  } else {
    const first = edge + gauges[0] / 2;
    const last = nut - edge - gauges[count - 1] / 2;
    if (last <= first) {
      assert.ok(fail(input), 'a layout with no span is refused: ' + JSON.stringify(input));
      refused += 1;
      checked += 1;
      continue;
    }
    const pitch = (last - first) / (count - 1);
    expectedCentres = gauges.map((gauge, i) => first + i * pitch);
    for (let i = 1; i < count; i += 1) {
      if (expectedCentres[i] - expectedCentres[i - 1] - (gauges[i - 1] + gauges[i]) / 2 < 0) {
        assert.ok(fail(input), 'overlapping centres are refused: ' + JSON.stringify(input));
        refused += 1;
        checked += 1;
        expectedCentres = null;
        break;
      }
    }
    if (expectedCentres === null) continue;
  }
  const result = run(input);
  assert.equal(result.count, count, 'string count: ' + JSON.stringify(input));
  assert.equal(result.centres.length, count, 'one centre per string');
  for (let i = 0; i < count; i += 1) {
    assert.ok(near(result.centres[i], expectedCentres[i]), 'centre ' + i + ' follows the geometry: ' + JSON.stringify(input));
    if (i > 0) assert.ok(result.centres[i] > result.centres[i - 1], 'centres run in order');
  }
  assert.ok(near(result.centres[0] - gauges[0] / 2, edge), 'first edge clearance is honoured: ' + JSON.stringify(input));
  assert.ok(near(result.centres[count - 1] + gauges[count - 1] / 2, nut - edge), 'last edge clearance is honoured: ' + JSON.stringify(input));
  const totalUsed = result.gaps.reduce((total, gap) => total + gap, 0) + sum;
  assert.ok(Math.abs(totalUsed + 2 * edge - nut) <= 0.05, 'the widths add back to the nut: ' + JSON.stringify(input));
  if (mode === 'gaps') {
    for (const gap of result.gaps) assert.equal(gap, result.gaps[0], 'equal gaps stay equal');
  } else {
    for (const spacing of result.spacings) assert.ok(Math.abs(spacing - result.spacings[0]) <= 0.01, 'equal centres stay equal');
  }
  assert.equal(result.warnings.length, result.gapMin < 2 || result.gapMin > 10 ? 1 : 0, 'warnings follow the bands');
  assert.equal(result.statusKind, result.warnings.length ? 'warning' : 'ok', 'status follows the warnings');
  checked += 1;
}
assert.ok(refused >= 1, 'the sweep exercises refusals too: ' + refused);

// ---- A deliberately impossible block: a thick ten-to-twelve string set can
// never fit the narrowest nuts with a 6 mm edge clearance.
let impossible = 0;
for (let count = 10; count <= 12; count += 1) {
  for (let width = 25; width <= 27; width += 1) {
    for (const mode of ['gaps', 'centres']) {
      const input = {
        strings: String(count), nut: String(width), edge: '6',
        gauges: new Array(count).fill('2').join(', '), mode,
      };
      assert.ok(fail(input), 'thick strings on a narrow nut are refused: ' + JSON.stringify(input));
      impossible += 1;
    }
  }
}
assert.equal(impossible, 18, 'the impossible block ran every combination');

// ---- The example button's seven-string layout on a 48 mm nut.
const example = run(C.EXAMPLE);
assert.equal(example.count, 7);
assert.equal(example.gapMin, 6.25);
assert.equal(example.lastCentre, 44.38);
assert.equal(example.spread, 41.26);
assert.equal(example.warnings.length, 0);
assert.ok(example.summary.includes('7 strings on a 48 mm nut'), 'example summary');
assert.equal(example.slots[6].gap, null);

// ---- Equal centre spacing: one constant pitch, gaps tapering with the gauges.
const centresMode = run(Object.assign({}, base, { mode: 'centres' }));
assert.deepEqual(centresMode.spacings, [7.26, 7.26, 7.26, 7.26, 7.26]);
assert.deepEqual(centresMode.gaps, [6.97, 6.88, 6.71, 6.5, 6.24]);
assert.equal(centresMode.spacingMin, 7.26);
assert.equal(centresMode.spacingMax, 7.26);
assert.equal(centresMode.gapMin, 6.24);
assert.equal(centresMode.gapMax, 6.97);
assert.ok(centresMode.explanation.some((line) => line.includes('36.29 mm') && line.includes('7.26 mm')), 'centres explanation shows the pitch');

// ---- Band boundaries.
const atTwo = run({ strings: '12', nut: '41.4', edge: '6', gauges: TWELVE, mode: 'gaps' });
assert.equal(atTwo.gapMin, 2);
assert.equal(atTwo.warnings.length, 0, 'a 2 mm gap does not warn');
const underTwo = run({ strings: '12', nut: '41.3', edge: '6', gauges: TWELVE, mode: 'gaps' });
assert.equal(underTwo.gapMin, 1.99);
assert.equal(underTwo.warnings.length, 1, 'a 1.99 mm gap warns');
assert.ok(underTwo.warnings[0].includes('below the 2 mm'));
const atTen = run({ strings: '4', nut: '31.4', edge: '0.5', gauges: '0.10, 0.10, 0.10, 0.10', mode: 'gaps' });
assert.equal(atTen.gapMin, 10);
assert.equal(atTen.warnings.length, 0, 'a 10 mm gap does not warn');
const overTen = run({ strings: '4', nut: '31.5', edge: '0.5', gauges: '0.10, 0.10, 0.10, 0.10', mode: 'gaps' });
assert.equal(overTen.gapMin, 10.03);
assert.equal(overTen.warnings.length, 1, 'a 10.03 mm gap warns');
assert.ok(overTen.warnings[0].includes('unusually wide'));

// ---- Edge clearances and the outer centre spread at both ends of the range.
const tiny = run({ strings: '4', nut: '25', edge: '0.5', gauges: '0.10, 0.10, 0.10, 0.10', mode: 'gaps' });
assert.equal(tiny.firstCentre, 0.55);
assert.equal(tiny.lastCentre, 24.45);
assert.equal(tiny.gapMin, 7.87);
const huge = run({ strings: '12', nut: '90', edge: '6', gauges: '2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2', mode: 'gaps' });
assert.equal(huge.firstCentre, 7);
assert.equal(huge.lastCentre, 83);
assert.equal(huge.gapMin, 4.91);
assert.equal(huge.bassEdge, 6);
assert.equal(huge.farEdge, 6);

// ---- Refusals, pinned by their exact wording.
assert.equal(fail(Object.assign({}, base, { strings: '' })), 'Enter the number of strings.');
assert.equal(fail(Object.assign({}, base, { strings: 'six' })),
  'Enter the string count as a whole number; "six" is not a whole number.');
assert.equal(fail(Object.assign({}, base, { strings: '3' })),
  'The string count must be from 4 to 12; 3 is outside that range.');
assert.equal(fail(Object.assign({}, base, { nut: '' })), 'Enter the nut width in millimetres.');
assert.equal(fail(Object.assign({}, base, { nut: '43mm' })),
  'Enter the nut width as a number of millimetres; "43mm" is not a number.');
assert.equal(fail(Object.assign({}, base, { nut: '20' })),
  'The nut width must be from 25 to 90 mm; 20 is outside that range.');
assert.equal(fail(Object.assign({}, base, { edge: '' })), 'Enter the edge clearance in millimetres.');
assert.equal(fail(Object.assign({}, base, { edge: '0.2' })),
  'The edge clearance must be from 0.5 to 6 mm; 0.2 is outside that range.');
assert.equal(fail(Object.assign({}, base, { gauges: '' })), 'Enter one gauge in millimetres for each string.');
assert.equal(fail(Object.assign({}, base, { gauges: '0.25, 0.33, 0.43, 0.66, 0.86' })),
  'You entered 5 gauges for 6 strings; enter one gauge per string.');
assert.equal(fail(Object.assign({}, base, { gauges: '0.25, 0.33, 0.43, 0.66, 0.86, 5' })),
  'The gauge must be from 0.10 to 2.00 mm; 5 is outside that range.');
assert.equal(fail(Object.assign({}, base, { mode: 'centers' })), 'Choose equal gaps or equal centres.');
assert.equal(fail({ strings: '12', nut: '25', edge: '6', gauges: '2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2', mode: 'gaps' }),
  'A 25 mm nut with 6 mm edge clearance leaves 13.00 mm for 12 strings, but their gauges add up to 24.00 mm; widen the nut, reduce the clearance or use lighter strings.');
assert.equal(fail({ strings: '12', nut: '25', edge: '6', gauges: '2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2', mode: 'centres' }),
  'Equal centre spacing overlaps or touches adjacent strings at this nut width; use equal gaps, widen the nut or fit lighter strings.');
assert.equal(fail(Object.assign({}, base, { gauges: '0.25, , 0.43, 0.66, 0.86, 1.17' })),
  'Enter every gauge as a number of millimetres; one entry is blank.');

// ---- Numbers are accepted directly, not only as strings.
const numeric = run({ strings: 6, nut: 43, edge: 3, gauges: '0.25, 0.33, 0.43, 0.66, 0.86, 1.17', mode: 'gaps' });
assert.deepEqual(numeric.centres, def.centres, 'numeric inputs match the default');
assert.equal(fail({ strings: 6.5, nut: 43, edge: 3, gauges: C.DEFAULTS.gauges, mode: 'gaps' }),
  'Enter the string count as a whole number; 6.5 is not a whole number.');
assert.equal(fail({ strings: '6', nut: 120, edge: 3, gauges: C.DEFAULTS.gauges, mode: 'gaps' }),
  'The nut width must be from 25 to 90 mm; 120 is outside that range.');

// ---- Catalog replay: every recorded case, within the recorded precision.
const kinds = (kind) => entry.testCases.filter((testCase) => testCase.kind === kind).length;
assert.equal(entry.testCases.length, 20, 'the record carries the full case table');
assert.equal(kinds('golden'), 6);
assert.equal(kinds('boundary'), 6);
assert.equal(kinds('validation'), 8);
for (const testCase of entry.testCases) {
  if (testCase.expected.error) {
    assert.equal(fail(testCase.input), testCase.expected.error, testCase.name);
    continue;
  }
  const result = run(testCase.input);
  for (const [key, value] of Object.entries(testCase.expected)) {
    if (key === 'warnings') {
      assert.equal(result.warnings.length, value, testCase.name + ' warnings');
    } else {
      assert.equal(result[key], value, testCase.name + ' ' + key);
    }
  }
}

// ---- Uniqueness: no other record claims this slug, name or alias, and no
// other tool lays out a nut.
const keyOwners = new Map();
for (const tool of catalog.tools) {
  for (const key of [tool.slug, tool.name].concat(tool.aliases || [])) {
    const folded = String(key).toLowerCase();
    if (!keyOwners.has(folded)) keyOwners.set(folded, new Set());
    keyOwners.get(folded).add(tool.slug);
  }
}
for (const key of [entry.slug, entry.name].concat(entry.aliases)) {
  assert.deepEqual(Array.from(keyOwners.get(String(key).toLowerCase())), [slug], 'catalog key is unique: ' + key);
}
assert.equal(new Set(entry.aliases).size, entry.aliases.length, 'aliases are internally unique');
assert.equal(new Set(entry.tags).size, entry.tags.length, 'tags are internally unique');
for (const tag of ['music', 'guitar', 'luthier', 'nut', 'string-spacing']) {
  assert.ok(entry.tags.includes(tag), 'new tag present: ' + tag);
}
for (const tool of catalog.tools) {
  if (tool.slug === slug) continue;
  const haystack = [tool.slug, tool.name, (tool.aliases || []).join(' ')].join(' ').toLowerCase();
  assert.ok(!/nut string|string spacing|proportional spacing|string spread/.test(haystack), 'no duplicate tool: ' + tool.slug);
}
assert.equal(entry.category, 'Music');
assert.equal(entry.subcategory, 'Estimation & calculation');
assert.equal(entry.risk, 'low');
assert.equal(entry.maturity, 'draft');
assert.equal(entry.listed, true);
assert.equal(entry.sources.length, 2, 'the two fetched references are cited');
for (const source of entry.sources) {
  assert.ok(source.title && source.title.length > 10, 'source title present');
  assert.match(source.url, /^https:\/\/[^ ]+$/, 'source URL is absolute');
}
assert.ok(entry.sources.some((source) => source.url.includes('stewmac.com')), 'StewMac reference present');
assert.ok(entry.sources.some((source) => source.url.includes('theartoflutherie.com')), 'Art of Lutherie reference present');
assert.ok(typeof entry.method === 'string' && entry.method.length > 400, 'method explains the arithmetic');

// ---- Page contract: self-contained, offline, keyboard accessible.
assert.ok(!/fetch\(|XMLHttpRequest|localStorage|sessionStorage|indexedDB/.test(html), 'page must not use the network or storage');
assert.ok(!/<script[^>]+src="https?:/i.test(html), 'page must not load remote scripts');
assert.ok(!/<link[^>]+href="https?:/i.test(html), 'page must not load remote styles');
assert.ok(!/<[a-z][^>]*\son[a-z]+\s*=/i.test(html), 'page must not use inline event handlers');
assert.ok(html.includes('<div id="site-header"></div>'), 'shared header hook missing');
assert.ok(html.includes('<form id="spacing-form"'), 'layout form missing');
assert.ok(html.includes('aria-live="polite"'), 'result region must be announced');
assert.ok(html.includes('role="alert"'), 'error region must be announced');
for (const id of ['in-strings', 'in-nut', 'in-edge', 'in-gauges', 'in-mode']) {
  assert.ok(html.includes('id="' + id + '"'), 'control ' + id + ' missing');
  assert.ok(html.includes('for="' + id + '"'), 'label for ' + id + ' missing');
}
assert.equal((html.match(/<button /g) || []).length, 3, 'one submit and two actions');
assert.ok(!/autocomplete="on"/.test(html), 'inputs are not autocompleted');
const scripts = [...html.matchAll(/<script(?![^>]*\bsrc=)[^>]*>/g)];
assert.equal(scripts.length, 1, 'one inline script');
assert.equal(html.lastIndexOf('<script'), html.lastIndexOf('<script>'), 'the inline core is the last script, as the CSP hash expects');
assert.ok(!html.includes('http://') && !html.includes('https://'), 'no absolute URLs in the page source');
assert.ok(!/unsafe-eval/.test(html), 'no eval permission requested');
assert.match(html, /min-height:44px/, 'touch targets keep a 44 px floor');

assert.equal(catalog.tools.length, 2690, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2429, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Music').length, 64, 'Music count');

console.log('guitar string spacing: ' + entry.testCases.length + ' catalog cases, ' + checked + ' seeded layouts (' + refused + ' refused), refusals and page contract pass');
