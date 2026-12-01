/* Gradation coefficients: an independent curve-reading model, a seeded sweep,
   catalog replay, and the page's offline contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'gradation-coefficients-calculator';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* gradation-coefficients-core:start */';
const endMarker = '/* gradation-coefficients-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\.|fetch\(|localStorage|navigator\./.test(core), 'the core stays free of DOM and network access');
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = GradationCoefficientsCore;', sandbox);
const C = sandbox.module.exports;

const plain = (value) => JSON.parse(JSON.stringify(value));
const run = (input) => plain(C.solve(input));
const failure = (input) => {
  try { C.solve(input); } catch (error) { return error.message; }
  return null;
};

// ---- An independent model: reads the same curve with base-10 logs and a
// power law, written from the page's stated rules and never calling its core.
function oracle(points) {
  const sorted = points.slice().sort((left, right) => left.size - right.size);
  const at = (target) => {
    for (const point of sorted) {
      if (point.percent === target) return { value: point.size, exact: true };
    }
    for (let index = 0; index < sorted.length - 1; index += 1) {
      const lower = sorted[index];
      const upper = sorted[index + 1];
      if (lower.percent < target && target < upper.percent) {
        const share = (target - lower.percent) / (upper.percent - lower.percent);
        const low = Math.log10(lower.size);
        const high = Math.log10(upper.size);
        return { value: Math.pow(10, low + share * (high - low)), exact: false };
      }
    }
    return { value: null, exact: false };
  };
  const ten = at(10);
  const thirty = at(30);
  const sixty = at(60);
  const cu = ten.value !== null && sixty.value !== null ? sixty.value / ten.value : null;
  const cc = ten.value !== null && thirty.value !== null && sixty.value !== null
    ? (thirty.value * thirty.value) / (ten.value * sixty.value)
    : null;
  return { d10: ten, d30: thirty, d60: sixty, cu, cc };
}

function lines(points) {
  return points.map((point) => point.size + ', ' + point.percent).join('\n');
}

// ---- The default example, pinned.
const EXAMPLE = [
  '25, 100', '19, 96', '12.5, 88', '9.5, 80', '4.75, 62', '2.36, 44',
  '1.18, 30', '0.6, 21', '0.3, 12', '0.15, 5', '0.075, 2'
].join('\n');
const sample = run({ points: EXAMPLE });
assert.equal(sample.headline, 'Cu 17.9 \u00b7 Cc 1.29', 'the default headline');
assert.equal(sample.subline, '11 rows from 0.075 to 25 mm', 'the default subline');
assert.equal(sample.d10, 0.246, 'D10 of the default curve');
assert.equal(sample.d30, 1.18, 'D30 is the 1.18 mm row that passes 30%');
assert.equal(sample.d60, 4.39, 'D60 between the 2.36 and 4.75 mm rows');
assert.equal(sample.cu, 17.9, 'Cu of the default curve');
assert.equal(sample.cc, 1.29, 'Cc of the default curve');
assert.deepEqual(sample.missing, [], 'no coefficient is missing');
assert.equal(sample.gravel, 'met', 'the default curve meets the gravel limits');
assert.equal(sample.sand, 'met', 'the default curve meets the sand limits');
assert.equal(sample.pointCount, 11, 'eleven rows');
assert.deepEqual(sample.notes, [
  'D30 is read straight from the 1.18 mm row at 30%.',
  'Well-graded gravel thresholds (Cu \u2265 4, 1 \u2264 Cc \u2264 3): met.',
  'Well-graded sand thresholds (Cu \u2265 6, 1 \u2264 Cc \u2264 3): met.'
], 'the default notes');

// ---- Rules worth pinning before the sweep.
const exactRows = run({ points: '4.75, 100\n2, 60\n0.85, 30\n0.25, 10' });
assert.equal(exactRows.d60, 2, 'a row at 60% is used as it stands');
assert.equal(exactRows.d30, 0.85, 'a row at 30% is used as it stands');
assert.equal(exactRows.d10, 0.25, 'a row at 10% is used as it stands');
assert.equal(exactRows.cu, 8, 'Cu from three exact rows');
assert.equal(exactRows.cc, 1.44, 'Cc from three exact rows');
assert.equal(run({ points: '4.75, 100\n2, 60\n0.85, 30\n0.25, 10' }).cu, run({ points: '2, 60\n4.75, 100\n0.25, 10\n0.85, 30' }).cu, 'row order does not matter');
assert.equal(run({ points: '9.5 mm | 100%\n4.75 | 90\n2.36 | 70\n1.18 | 45' }).pointCount, 4, 'pipes and unit suffixes parse');
assert.equal(run({ points: '# note\n\n25, 100\n12.5, 84\n4.75, 55\n1.18, 26\n0.3, 8\n\n' }).pointCount, 5, 'comments and blank lines are skipped');
assert.equal(run({ points: '4.75 62\n2.36 44\n1.18 30' }).pointCount, 3, 'whitespace separators parse');
const plateau = run({ points: '2, 40\n1, 30\n0.5, 30\n0.25, 10' });
assert.equal(plateau.d30, 0.5, 'a plateau at 30% takes the smallest size');
assert.equal(run({ points: '2, 0.5\n1, 0.2\n0.5, 0.1' }).headline, 'Coefficients not available', 'a fine curve without a 60% crossing has no coefficients');
assert.deepEqual(run({ points: '2, 50\n1, 20' }).missing, ['D10', 'D60'], 'a short curve keeps only the coefficient it brackets');
assert.deepEqual(run({ points: '20, 100\n10, 50\n5, 20' }).missing, ['D10'], 'only the coefficient below the finest sieve is missing');
assert.equal(run({ points: '20, 100\n10, 50\n5, 20' }).notes[0],
  'D10 is not available: the finest sieve (5 mm) already passes 20%.',
  'a missing coefficient names the sieve that stops it');

// ---- Seeded sweep: the page and the independent model must agree.
let seed = 20261201;
function random() {
  seed = (seed * 1103515245 + 12345) % 2147483648;
  return seed / 2147483648;
}
let compared = 0;
for (let trial = 0; trial < 400; trial += 1) {
  const count = 2 + Math.floor(random() * 39);
  const firstLog = -3 + random() * 1.5;
  const spanLog = 0.3 + random() * 2.2;
  const sizes = [];
  for (let index = 0; index < count; index += 1) {
    const share = count === 1 ? 0 : index / (count - 1);
    sizes.push(Number(Math.pow(10, firstLog + share * spanLog).toFixed(4)));
  }
  const unique = [];
  for (const size of sizes) if (!unique.includes(size)) unique.push(size);
  if (unique.length < 2) continue;
  const percents = [];
  let previous = -1;
  for (let index = 0; index < unique.length; index += 1) {
    const share = index / (unique.length - 1);
    let percent = Number((share * 100 + (random() - 0.5) * 6).toFixed(2));
    percent = Math.min(100, Math.max(0, percent));
    if (percent <= previous) percent = Math.min(100, previous + 0.5);
    if (percent <= previous) continue;
    percents.push(percent);
    previous = percent;
  }
  if (percents.length < 2) continue;
  const points = unique.slice(0, percents.length).map((size, index) => ({ size, percent: percents[index] }));
  const shuffled = points.slice();
  for (let index = shuffled.length - 1; index > 0; index -= 1) {
    const swap = Math.floor(random() * (index + 1));
    const hold = shuffled[index];
    shuffled[index] = shuffled[swap];
    shuffled[swap] = hold;
  }
  const input = { points: lines(shuffled) };
  const result = run(input);
  const model = oracle(points);
  for (const [key, read] of [['d10', model.d10], ['d30', model.d30], ['d60', model.d60]]) {
    if (read.value === null) {
      assert.equal(result[key], null, key + ' should be missing in trial ' + trial);
    } else {
      assert.equal(result[key], C.sig(read.value, 3), key + ' in trial ' + trial + ' ' + JSON.stringify(input));
    }
  }
  if (model.cu === null) {
    assert.equal(result.cu, null, 'Cu should be missing');
  } else {
    assert.equal(result.cu, C.sig(model.cu, 3), 'Cu in trial ' + trial + ' ' + JSON.stringify(input));
  }
  if (model.cc === null) {
    assert.equal(result.cc, null, 'Cc should be missing');
  } else {
    assert.equal(result.cc, C.sig(model.cc, 3), 'Cc in trial ' + trial + ' ' + JSON.stringify(input));
  }
  assert.deepEqual(result.missing,
    [['D10', model.d10], ['D30', model.d30], ['D60', model.d60]].filter((pair) => pair[1].value === null).map((pair) => pair[0]),
    'missing list in trial ' + trial);
  if (result.d10 !== null && result.d30 !== null && result.d60 !== null) {
    assert.ok(result.d10 <= result.d30 && result.d30 <= result.d60, 'sizes are ordered in trial ' + trial);
    assert.ok(result.cu >= 1, 'Cu is never below 1 on a rising curve in trial ' + trial);
    assert.ok(result.cc > 0, 'Cc is positive in trial ' + trial);
  }
  assert.equal(result.pointCount, points.length, 'every row is counted in trial ' + trial);
  compared += 1;
}
assert.ok(compared > 350, 'the sweep compared enough curves');

// ---- Boundaries, pinned by exact values.
const forty = [];
for (let index = 0; index < 40; index += 1) {
  forty.push((0.5 + index * 0.75).toFixed(2) + ', ' + (1 + index * (99 / 39)).toFixed(2));
}
const full = run({ points: forty.join('\n') });
assert.equal(full.pointCount, 40, 'forty rows are accepted');
assert.equal(full.missing.length, 0, 'forty rows across the whole range give every coefficient');
assert.equal(run({ points: '200, 100\n0.001, 0' }).pointCount, 2, 'the largest and smallest sieve are accepted');
assert.equal(run({ points: '100, 100\n0.001, 0' }).cu, 316, 'five decades give a Cu of 316 (10 to the 2.5)');
assert.equal(run({ points: '1, 100\n0.1, 0' }).cu, 3.16, 'one decade gives a Cu of 3.16');
const twoRows = run({ points: '1, 100\n0.1, 0' });
assert.equal(twoRows.cc, 0.794, 'Cc of a single straight decade');
assert.equal(run({ points: '2, 100\n1, 60\n0.5, 10' }).d60, 1, 'a 60% row on the coarsest sieve is used as it stands');

// ---- Refusals, pinned by exact message.
const refusals = [
  [{ points: '' }, C.MESSAGES.empty],
  [{ points: '4.75, 62' }, C.MESSAGES.empty],
  [{ points: '4.75' }, C.MESSAGES.shape.replace('{n}', '1')],
  [{ points: '0, 50\n5, 80' }, C.MESSAGES.badSize.replace('{n}', '1')],
  [{ points: 'abc, 50\n5, 80' }, C.MESSAGES.badSize.replace('{n}', '1')],
  [{ points: '201, 100\n5, 80' }, C.MESSAGES.badSize.replace('{n}', '1')],
  [{ points: '5, 120\n1, 40' }, C.MESSAGES.badPercent.replace('{n}', '1')],
  [{ points: '5, -1\n1, 40' }, C.MESSAGES.badPercent.replace('{n}', '1')],
  [{ points: '5, 40\n5, 60' }, C.MESSAGES.duplicate.replace('{n}', '2').replace('{size}', '5')],
  [{ points: '2, 60\n5, 50' }, C.MESSAGES.order.replace('{n}', '2').replace('{size}', '5').replace('{pct}', '50').replace('{m}', '1').replace('{other}', '2').replace('{otherPct}', '60')],
  [{ points: forty.concat(['31.5, 0.5']).join('\n') }, C.MESSAGES.tooMany.replace('{n}', '41')],
  [{ points: ', 50\n5, 80' }, C.MESSAGES.shape.replace('{n}', '1')],
  [{ points: '5,\n5, 80' }, C.MESSAGES.shape.replace('{n}', '1')]
];
for (const [input, message] of refusals) {
  assert.equal(failure(input), message, JSON.stringify(input));
}
assert.equal(failure({ points: '2, 60\n5, 50' }),
  'Line 2 (5 mm) passes 50%, less than line 1 (2 mm) at 60%: a larger sieve cannot retain more.',
  'the ordering refusal reads as written');

// ---- Catalog replay: every case in the shipped record.
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const entry = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(entry, 'catalog record missing');
assert.equal(entry.category, 'Civil & Geotechnical Engineering', 'category');
assert.equal(entry.subcategory, 'Analysis & validation', 'subcategory');
assert.equal(entry.risk, 'low', 'risk');
assert.equal(entry.maturity, 'draft', 'maturity');
assert.equal(entry.listed, true, 'listed');
assert.ok(entry.method.length > 900, 'the method explains how the curve is read');
assert.equal(entry.sources.length, 3, 'three sources');
assert.deepEqual(entry.sources.map((source) => source.url), [
  'https://en.wikipedia.org/wiki/Soil_gradation',
  'https://en.wikipedia.org/wiki/Unified_Soil_Classification_System',
  'https://en.wikipedia.org/wiki/Sieve_analysis'
], 'the sources are the formulas, the thresholds and the chart axis');
assert.equal(entry.testCases.length, 26, 'all catalog cases shipped');
const kinds = (kind) => entry.testCases.filter((testCase) => testCase.kind === kind).length;
assert.equal(kinds('golden'), 10, 'golden cases');
assert.equal(kinds('boundary'), 7, 'boundary cases');
assert.equal(kinds('validation'), 9, 'validation cases');
for (const testCase of entry.testCases) {
  if (testCase.expected.expectedError) {
    assert.equal(failure(testCase.input), testCase.expected.expectedError, testCase.name);
    continue;
  }
  const result = run(testCase.input);
  for (const [key, value] of Object.entries(testCase.expected)) {
    assert.deepEqual(result[key], value, testCase.name + ' ' + key);
  }
}

// ---- Uniqueness: no other record claims this slug, name, alias or capability.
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
for (const tag of ['civil-&-geotechnical-engineering', 'analysis-validation', 'gradation', 'cu-cc']) {
  assert.ok(entry.tags.includes(tag), 'new tag present: ' + tag);
}
for (const tool of catalog.tools) {
  if (tool.slug === slug) continue;
  const haystack = [tool.slug, tool.name, tool.description, (tool.aliases || []).join(' ')]
    .join(' ').toLowerCase();
  assert.ok(!/gradation coefficient|coefficient of uniformity|coefficient of curvature|gradation curve|cu cc calculator/.test(haystack),
    'no duplicate capability: ' + tool.slug);
}

// ---- The page stays self-contained, offline and keyboard accessible.
assert.ok(!/fetch\(|XMLHttpRequest|localStorage|sessionStorage|indexedDB/.test(html), 'page must not use the network or storage');
assert.ok(!/<script[^>]+src="https?:/i.test(html), 'page must not load remote scripts');
assert.ok(!/<link[^>]+href="https?:/i.test(html), 'page must not load remote styles');
assert.ok(!/https?:\/\/(?!www\.w3\.org\/)/.test(html.replace(new RegExp(entry.sources[0].url, 'g'), '')), 'page must not link off-site');
assert.ok(html.includes('<form id="curve-form"'), 'form missing');
assert.ok(html.includes('<div id="site-header"></div>'), 'shared header hook missing');
assert.ok(html.includes('aria-live="polite"'), 'result region must be announced');
assert.ok(html.includes('role="alert"'), 'error region must be announced');
assert.ok(html.includes('aria-labelledby="chart-title"'), 'the chart names itself for assistive technology');
assert.ok(/<title id="chart-title">/.test(html), 'the chart title element is built with the drawing');
assert.ok(!/stroke="var\(--accent/.test(html), 'the drawing resolves the accent colour instead of passing a CSS variable to SVG');
for (const id of ['points']) {
  assert.ok(html.includes('id="' + id + '"'), 'control ' + id + ' missing');
  assert.ok(new RegExp('<label[^>]+for="' + id + '"').test(html), 'label for ' + id + ' missing');
}
assert.ok(!/\son[a-z]+\s*=/i.test(html), 'page must not use inline event handlers');
assert.ok(!/type="hidden"/i.test(html), 'no hidden inputs');
assert.equal((html.match(/<button /g) || []).length, 2, 'one action and one copy button');
assert.ok(!/autocomplete="on"/.test(html), 'inputs are not autocompleted');
const ids = Array.from(html.matchAll(/\sid="([^"]+)"/g), (match) => match[1]);
assert.equal(new Set(ids).size, ids.length, 'no duplicate ids');

console.log('gradation coefficients: ' + entry.testCases.length + ' catalog cases, '
  + compared + ' curves compared with an independent model, '
  + refusals.length + ' refusals and the offline contract pass');
