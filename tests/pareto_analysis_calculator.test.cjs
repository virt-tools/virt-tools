/* Pareto analysis: sorted shares, cumulative percentages, the 80% vital-few
   cut-off, half-up rounding, an exact BigInt oracle over seeded lists,
   catalog replay and the page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'pareto-analysis-calculator';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* pareto-core:start */';
const endMarker = '/* pareto-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\.|fetch\s*\(/.test(core), 'the core stays free of DOM and network access');
const C = vm.runInThisContext('(function () {\n' + core + '\nreturn ParetoCore;\n})()');

const plain = (value) => JSON.parse(JSON.stringify(value));
const run = (items) => plain(C.compute({ items }));
const failure = (items) => {
  try { run(items); } catch (error) { return error.message; }
  return null;
};
const close = (actual, expected, label) => {
  assert.ok(Math.abs(actual - expected) <= Math.abs(expected) * 1e-9 + 1e-12, label + ': ' + actual + ' vs ' + expected);
};

// ---- Constants, defaults and helpers.
assert.equal(C.MAX_ITEMS, 50);
assert.equal(C.MAX_LABEL, 60);
assert.equal(C.MAX_VALUE_CENTS, 1000000000);
assert.equal(C.MAX_VALUE_TEXT, '10,000,000');
assert.equal(C.CUTOFF_PERCENT, 80);
assert.equal(C.DEFAULTS.items.length, 6);
assert.equal(C.DEFAULTS.items[0].label, 'Waiting for approvals');
assert.equal(C.DEFAULTS.items[0].value, '18');
assert.equal(C.shareTenths(1, 16), 63, '6.25% rounds half up to 6.3%');
assert.equal(C.shareTenths(15, 16), 938, '93.75% rounds half up to 93.8%');
assert.equal(C.shareTenths(1, 3), 333, 'one third truncates down to 33.3%');
assert.equal(C.shareTenths(2, 3), 667, 'two thirds round up to 66.7%');
assert.equal(C.shareTenths(1, 1), 1000);
assert.equal(C.formatCents(0), '0');
assert.equal(C.formatCents(5), '0.05');
assert.equal(C.formatCents(50), '0.5');
assert.equal(C.formatCents(100), '1');
assert.equal(C.formatCents(123450), '1,234.5');
assert.equal(C.formatCents(1234567), '12,345.67');
assert.equal(C.formatCents(1000000000), '10,000,000');
assert.equal(C.formatPercent(0), '0.0%');
assert.equal(C.formatPercent(804), '80.4%');
assert.equal(C.formatPercent(1000), '100.0%');
assert.equal(C.readLabel('', 0), 'Item 1');
assert.equal(C.readLabel('   ', 4), 'Item 5');
assert.equal(C.readLabel('  Email  ', 0), 'Email');
assert.equal(C.readLabel('x'.repeat(60), 0), 'x'.repeat(60));
assert.throws(() => C.readLabel('x'.repeat(61), 0), /at most 60 characters/);
assert.equal(C.parseValue('18', 'A'), 1800);
assert.equal(C.parseValue(' 007 ', 'A'), 700);
assert.equal(C.parseValue('12.5', 'A'), 1250);
assert.equal(C.parseValue('12.50', 'A'), 1250);
assert.equal(C.parseValue('0.01', 'A'), 1);
assert.equal(C.parseValue('10000000', 'A'), 1000000000);

// ---- The default example: six items, the top three reach 80.4%.
const byDefault = run(C.DEFAULTS.items);
assert.equal(byDefault.itemCount, 6);
assert.equal(byDefault.total, 46);
assert.equal(byDefault.totalText, '46');
assert.equal(byDefault.cutoff, 80);
assert.equal(byDefault.vitalCount, 3);
assert.equal(byDefault.vitalShare, 80.4);
assert.equal(byDefault.vitalShareText, '80.4%');
assert.equal(byDefault.vitalItemShare, 50);
assert.equal(byDefault.vitalItemShareText, '50.0%');
assert.equal(byDefault.tailCount, 3);
assert.equal(byDefault.tailShare, 19.6);
assert.equal(byDefault.tailShareText, '19.6%');
assert.equal(byDefault.summary,
  'The vital few make up 3 of 6 items (50.0%) and hold 80.4% of the total; the remaining 3 items hold 19.6%.');
assert.equal(byDefault.rows.length, 6);
assert.deepEqual(byDefault.rows.map((row) => row.label),
  ['Waiting for approvals', 'Rework and errors', 'Unclear requests', 'Status meetings', 'Tool problems', 'Other']);
assert.deepEqual(byDefault.rows.map((row) => row.rank), [1, 2, 3, 4, 5, 6]);
assert.deepEqual(byDefault.rows.map((row) => row.value), [18, 12, 7, 4, 3, 2]);
assert.deepEqual(byDefault.rows.map((row) => row.shareText), ['39.1%', '26.1%', '15.2%', '8.7%', '6.5%', '4.3%']);
assert.deepEqual(byDefault.rows.map((row) => row.cumulativeText), ['39.1%', '65.2%', '80.4%', '89.1%', '95.7%', '100.0%']);
assert.deepEqual(byDefault.rows.map((row) => row.vital), [true, true, true, false, false, false]);
assert.deepEqual(byDefault.rows.map((row) => row.group),
  ['Vital few', 'Vital few', 'Vital few', 'Trivial many', 'Trivial many', 'Trivial many']);
assert.equal(byDefault.rows[0].valueText, '18');
assert.equal(byDefault.rows[0].share, 39.1);
assert.equal(byDefault.rows[0].cumulative, 39.1);
assert.equal(byDefault.rows[5].cumulative, 100);

// ---- Single item, ties and label fallback.
const single = run([{ label: 'Support tickets', value: '7' }]);
assert.equal(single.vitalCount, 1);
assert.equal(single.vitalShare, 100);
assert.equal(single.vitalItemShare, 100);
assert.equal(single.tailCount, 0);
assert.equal(single.tailShare, 0);
assert.equal(single.tailShareText, '0.0%');
assert.equal(single.summary, 'The only item holds 100.0% of the total.');
assert.equal(single.rows[0].group, 'Vital few');

const ties = run([
  { label: 'A', value: '4' }, { label: 'B', value: '8' },
  { label: 'C', value: '4' }, { label: 'D', value: '8' }
]);
assert.deepEqual(ties.rows.map((row) => row.label), ['B', 'D', 'A', 'C'], 'equal values keep the order entered');
assert.deepEqual(ties.rows.map((row) => row.shareText), ['33.3%', '33.3%', '16.7%', '16.7%']);
assert.deepEqual(ties.rows.map((row) => row.cumulativeText), ['33.3%', '66.7%', '83.3%', '100.0%']);
assert.deepEqual(ties.rows.map((row) => row.vital), [true, true, true, false]);
assert.equal(ties.vitalCount, 3);
assert.equal(ties.vitalShare, 83.3);
assert.equal(ties.tailShare, 16.7);
assert.ok(ties.summary.endsWith('the remaining 1 item holds 16.7%.'), 'singular remaining item');

const blank = run([{ label: '', value: '5' }, { label: '   ', value: '10' }]);
assert.deepEqual(blank.rows.map((row) => row.label), ['Item 2', 'Item 1']);
assert.equal(blank.vitalCount, 2);
assert.equal(blank.tailCount, 0);
assert.equal(blank.summary, 'The vital few make up all 2 items and hold 100.0% of the total.');

const decimals = run([
  { label: 'Email', value: '12.5' }, { label: 'Admin', value: '7.25' }, { label: 'Meetings', value: '5.25' }
]);
assert.equal(decimals.total, 25);
assert.equal(decimals.totalText, '25');
assert.deepEqual(decimals.rows.map((row) => row.valueText), ['12.5', '7.25', '5.25']);
assert.deepEqual(decimals.rows.map((row) => row.shareText), ['50.0%', '29.0%', '21.0%']);
assert.deepEqual(decimals.rows.map((row) => row.cumulativeText), ['50.0%', '79.0%', '100.0%']);
assert.equal(decimals.vitalCount, 3, '79.0% cumulative is below the 80% cut-off');
assert.equal(decimals.tailCount, 0);

const money = run([{ label: 'Rent', value: '1234.5' }, { label: 'Utilities', value: '765.5' }]);
assert.equal(money.total, 2000);
assert.equal(money.totalText, '2,000');
assert.equal(money.rows[0].valueText, '1,234.5');
assert.equal(money.rows[1].valueText, '765.5');
assert.deepEqual(money.rows.map((row) => row.shareText), ['61.7%', '38.3%']);
assert.equal(money.vitalCount, 2);

const rounding = run([{ label: 'A', value: '15' }, { label: 'B', value: '1' }]);
assert.deepEqual(rounding.rows.map((row) => row.shareText), ['93.8%', '6.3%'], '93.75 and 6.25 round half up');
assert.equal(rounding.rows[0].share, 93.8);
assert.equal(rounding.rows[1].share, 6.3);
assert.equal(rounding.vitalShareText, '93.8%');
assert.equal(rounding.tailShareText, '6.3%');
assert.equal(rounding.summary,
  'The vital few make up 1 of 2 items (50.0%) and hold 93.8% of the total; the remaining 1 item holds 6.3%.');

// ---- Cut-off boundaries and limits.
const exact = run([{ label: 'A', value: '80' }, { label: 'B', value: '20' }]);
assert.equal(exact.vitalCount, 1, 'exactly 80.0% counts as reached');
assert.equal(exact.vitalShare, 80);
assert.equal(exact.tailCount, 1);

const justBelow = run([{ label: 'A', value: '79.9' }, { label: 'B', value: '20.1' }]);
assert.equal(justBelow.rows[0].cumulativeText, '79.9%');
assert.equal(justBelow.vitalCount, 2, '79.9% still needs the next item');
assert.equal(justBelow.tailCount, 0);

const five = run(['A', 'B', 'C', 'D', 'E'].map((label) => ({ label, value: '20' })));
assert.equal(five.vitalCount, 4);
assert.equal(five.vitalShare, 80);
assert.equal(five.vitalItemShare, 80);
assert.equal(five.tailCount, 1);

const fifty = [];
for (let i = 1; i <= 50; i += 1) fifty.push({ label: 'Item ' + i, value: '1' });
const many = run(fifty);
assert.equal(many.itemCount, 50);
assert.equal(many.totalText, '50');
assert.equal(many.vitalCount, 40);
assert.equal(many.vitalShareText, '80.0%');
assert.equal(many.tailCount, 10);
assert.equal(many.tailShareText, '20.0%');
assert.equal(many.rows[39].cumulativeText, '80.0%');
assert.equal(many.rows[40].vital, false);

const tiny = run([{ label: 'A', value: '0.01' }, { label: 'B', value: '0.99' }]);
assert.equal(tiny.total, 1);
assert.equal(tiny.totalText, '1');
assert.deepEqual(tiny.rows.map((row) => row.shareText), ['99.0%', '1.0%']);
assert.equal(tiny.vitalCount, 1);

const padded = run([{ label: '  A  ', value: ' 007 ' }, { label: 'B', value: '1' }]);
assert.deepEqual(padded.rows.map((row) => row.label), ['A', 'B']);
assert.equal(padded.rows[0].value, 7);
assert.equal(padded.vitalShareText, '87.5%');

const biggest = run([{ label: 'Big', value: '10000000' }]);
assert.equal(biggest.totalText, '10,000,000');
assert.equal(biggest.vitalCount, 1);

// ---- Independent exact oracle over seeded lists in whole cents.
const centsOf = (raw) => {
  const text = String(raw).trim();
  const parts = text.split('.');
  const frac = ((parts[1] || '') + '00').slice(0, 2);
  return Number(parts[0]) * 100 + Number(frac);
};
const inputOf = (cents) => {
  const whole = Math.floor(cents / 100);
  const frac = cents % 100;
  return frac === 0 ? String(whole) : whole + '.' + ((frac < 10 ? '0' : '') + frac).replace(/0$/, '');
};
const expectedTenths = (part, whole) => Number((BigInt(part) * 2000n + BigInt(whole)) / (2n * BigInt(whole)));
const expectedCentsText = (cents) => {
  const whole = String(Math.floor(cents / 100)).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  const frac = cents % 100;
  if (frac === 0) return whole;
  if (frac % 10 === 0) return whole + '.' + (frac / 10);
  return whole + '.' + (frac < 10 ? '0' : '') + frac;
};
let seed = 20261220;
const next = () => {
  seed = (seed * 1103515245 + 12345) % 2147483648;
  return seed / 2147483648;
};
for (let round = 0; round < 400; round += 1) {
  const count = 1 + Math.floor(next() * 50);
  const items = [];
  for (let i = 0; i < count; i += 1) {
    const cents = 1 + Math.floor(next() * 100000000);
    const label = next() < 0.2 ? '' : 'Row ' + (i + 1);
    items.push({ label, value: inputOf(cents) });
  }
  const label = 'sweep ' + round;
  const result = run(items);
  const parsed = items.map((item, index) => ({
    label: item.label.trim() ? item.label.trim() : 'Item ' + (index + 1),
    cents: centsOf(item.value),
    index
  }));
  const total = parsed.reduce((sum, item) => sum + item.cents, 0);
  const sorted = parsed.slice().sort((a, b) => b.cents - a.cents || a.index - b.index);
  assert.equal(result.itemCount, count, label + ' item count');
  close(result.total, total / 100, label + ' total');
  assert.equal(result.totalText, expectedCentsText(total), label + ' total text');
  let cumulative = 0;
  let firstCross = -1;
  for (let i = 0; i < sorted.length; i += 1) {
    cumulative += sorted[i].cents;
    if (firstCross === -1 && BigInt(cumulative) * 5n >= BigInt(total) * 4n) firstCross = i;
  }
  cumulative = 0;
  for (let i = 0; i < sorted.length; i += 1) {
    cumulative += sorted[i].cents;
    const row = result.rows[i];
    const shareTenths = expectedTenths(sorted[i].cents, total);
    const cumulativeTenths = expectedTenths(cumulative, total);
    assert.equal(row.rank, i + 1, label + ' rank ' + i);
    assert.equal(row.label, sorted[i].label, label + ' label ' + i);
    close(row.value, sorted[i].cents / 100, label + ' value ' + i);
    assert.equal(row.valueText, expectedCentsText(sorted[i].cents), label + ' value text ' + i);
    assert.equal(row.shareText, Math.floor(shareTenths / 10) + '.' + (shareTenths % 10) + '%', label + ' share ' + i);
    close(row.share, shareTenths / 10, label + ' share number ' + i);
    assert.equal(row.cumulativeText, Math.floor(cumulativeTenths / 10) + '.' + (cumulativeTenths % 10) + '%', label + ' cumulative ' + i);
    close(row.cumulative, cumulativeTenths / 10, label + ' cumulative number ' + i);
    assert.equal(row.vital, i <= firstCross, label + ' vital flag ' + i);
    assert.equal(row.group, i <= firstCross ? 'Vital few' : 'Trivial many', label + ' group ' + i);
  }
  assert.ok(firstCross >= 0, label + ' a cut-off exists');
  const vitalCount = firstCross + 1;
  const vitalCum = sorted.slice(0, vitalCount).reduce((sum, item) => sum + item.cents, 0);
  const vitalTenths = expectedTenths(vitalCum, total);
  const vitalItemTenths = expectedTenths(vitalCount, count);
  const tailTenths = expectedTenths(total - vitalCum, total);
  assert.equal(result.vitalCount, vitalCount, label + ' vital count');
  assert.equal(result.vitalShareText, Math.floor(vitalTenths / 10) + '.' + (vitalTenths % 10) + '%', label + ' vital share');
  assert.equal(result.vitalItemShareText, Math.floor(vitalItemTenths / 10) + '.' + (vitalItemTenths % 10) + '%', label + ' vital item share');
  assert.equal(result.tailCount, count - vitalCount, label + ' tail count');
  assert.equal(result.tailShareText, Math.floor(tailTenths / 10) + '.' + (tailTenths % 10) + '%', label + ' tail share');
  assert.equal(result.rows[count - 1].cumulativeText, '100.0%', label + ' final cumulative');
  assert.equal(result.rows[result.rows.length - 1].cumulative, 100, label + ' final cumulative number');
  assert.ok(typeof result.summary === 'string' && result.summary.length > 0, label + ' summary present');
  if (count > 1 && result.tailCount > 0) {
    assert.ok(result.summary.includes(result.vitalShareText) && result.summary.includes(result.tailShareText), label + ' summary states both shares');
  }
  assert.deepEqual(run(items), result, label + ' deterministic');
}

// ---- Refusals name the item.
const refusals = [
  [[], 'Add at least one item with a value.'],
  [fifty.concat([{ label: 'Extra', value: '1' }]), 'Up to 50 items can be analyzed at once.'],
  [[{ label: 'Email', value: '' }], 'Email needs a value.'],
  [[{ label: '', value: '' }], 'Item 1 needs a value.'],
  [[{ label: 'Email', value: '0' }], 'Email must be greater than zero.'],
  [[{ label: 'Email', value: '0.00' }], 'Email must be greater than zero.'],
  [[{ label: 'Email', value: '-3' }], 'Email needs a positive number, at most two decimal places.'],
  [[{ label: 'Email', value: 'many' }], 'Email needs a positive number, at most two decimal places.'],
  [[{ label: 'Email', value: '1,5' }], 'Email needs a positive number, at most two decimal places.'],
  [[{ label: 'Email', value: '1.234' }], 'Email needs a positive number, at most two decimal places.'],
  [[{ label: 'Email', value: '1e3' }], 'Email needs a positive number, at most two decimal places.'],
  [[{ label: 'Email', value: '0.001' }], 'Email needs a positive number, at most two decimal places.'],
  [[{ label: 'Email', value: '10000000.01' }], 'Email is above the maximum of 10,000,000.'],
  [[{ label: 'x'.repeat(61), value: '5' }], 'Item labels can be at most 60 characters.']
];
for (const [items, message] of refusals) {
  assert.equal(failure(items), message, 'refusal for ' + JSON.stringify(items).slice(0, 80));
}

// ---- Catalog record and replay.
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const pageDirs = fs.readdirSync(path.join(root, 'frontend', 'tools'), { withFileTypes: true })
  .filter((entry) => entry.isDirectory()).length;
assert.equal(catalog.tools.filter((tool) => tool.listed !== false).length, pageDirs,
  'every listed tool record has a page');
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record missing');
assert.equal(record.name, 'Pareto Analysis Calculator');
assert.equal(record.category, 'Personal Productivity');
assert.equal(record.subcategory, 'Estimation & calculation');
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.equal(record.listed, true);
assert.equal(record.reviewedAt, null);
assert.equal(record.icon, '\u{1F4CA}');
assert.ok(record.description.length > 120, 'description is descriptive');
assert.ok(record.guidance.length > 200 && record.guidance.length < 520, 'guidance stays compact');
assert.ok(record.method.length > 1200, 'method documented');
for (const token of ['80%', '50', '10,000,000', 'two decimal', 'half up', 'rounded']) {
  assert.ok(record.method.includes(token), 'method states ' + token);
}
assert.equal(record.sources.length, 3, 'three references');
assert.ok(record.sources.every((source) => /^https:\/\//.test(source.url)), 'sources carry https URLs');
assert.ok(record.sources.some((source) => /en\.wikipedia\.org\/wiki\/Pareto_principle/.test(source.url)), 'Pareto principle cited');
assert.ok(record.sources.some((source) => /asq\.org\/quality-resources\/pareto/.test(source.url)), 'ASQ procedure cited');
assert.ok(record.sources.some((source) => /en\.wikipedia\.org\/wiki\/Pareto_chart/.test(source.url)), 'Pareto chart cited');
assert.equal(record.testCases.length, 28, 'catalog case count');
assert.equal(record.testCases.filter((testCase) => testCase.kind === 'golden').length, 9, 'golden cases');
assert.equal(record.testCases.filter((testCase) => testCase.kind === 'boundary').length, 7, 'boundary cases');
assert.equal(record.testCases.filter((testCase) => testCase.kind === 'validation').length, 12, 'validation cases');
for (const testCase of record.testCases) {
  if (testCase.kind === 'validation') {
    assert.equal(failure(testCase.input.items), testCase.expectedError, testCase.name);
    continue;
  }
  const result = run(testCase.input.items);
  for (const [key, expected] of Object.entries(testCase.expected)) {
    if (typeof expected === 'number') {
      close(result[key], expected, testCase.name + ' ' + key);
    } else {
      assert.deepEqual(plain(result[key]), expected, testCase.name + ' ' + key);
    }
  }
}

// ---- The new record's slug, name and aliases must not collide with any other record.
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
for (const tag of ['personal-productivity', 'pareto', '80-20-rule', 'vital-few', 'prioritization']) {
  assert.ok(record.tags.includes(tag), 'new tag present: ' + tag);
}
for (const tool of catalog.tools) {
  if (tool.slug === slug) continue;
  const blob = [tool.slug, tool.name].concat(tool.aliases || []).join(' | ');
  assert.ok(!/pareto|vital few|80[-/]20|juran/i.test(blob), 'no other tool claims Pareto analysis: ' + tool.slug);
}
assert.equal(catalog.tools.filter((tool) => tool.category === 'Personal Productivity').length, 81, 'Personal Productivity count');

// ---- Page contract: shared assets, labelled controls, no storage or network.
const markup = html.replace(/<script(?![^>]*\bsrc=)[^>]*>[\s\S]*?<\/script>/gi, '');
const markupIds = new Set([...markup.matchAll(/\sid="([^"]+)"/g)].map((match) => match[1]));
const scriptIds = [...html.matchAll(/getElementById\("([^"]+)"\)/g)].map((match) => match[1]);
assert.ok(scriptIds.length >= 7, 'the page looks up its controls');
for (const id of scriptIds) assert.ok(markupIds.has(id), 'script looks up a missing element id: ' + id);
assert.equal(new Set(markupIds).size, markupIds.size, 'no duplicate ids');
assert.ok(/<meta name="description" content="([^"]+)">/.exec(html)[1] === record.description, 'meta description matches the catalog');
assert.ok(/<meta name="vt:guidance" content="([^"]+)">/.exec(html)[1] === record.guidance, 'meta guidance matches the catalog');
assert.ok(/aria-live="polite"/.test(html), 'results are announced');
assert.ok(/role="alert"/.test(html), 'errors are announced');
assert.ok(/aria-labelledby="items-title"/.test(html), 'the table is labelled by its own title');
assert.ok(/<thead>[\s\S]*<th scope="col">Item<\/th>[\s\S]*<th scope="col">Group<\/th>/.test(html), 'table headers exist');
assert.ok(/input\.setAttribute\("aria-label"/.test(html) || /setAttribute\("aria-label"/.test(html), 'dynamic inputs are labelled');
assert.ok(/inputMode = "decimal"/.test(html), 'a decimal keyboard is offered on touch');
assert.ok(/\/assets\/style\.css/.test(html), 'shared stylesheet');
assert.ok(/\/assets\/theme-init\.js/.test(html) && /\/assets\/app\.js/.test(html), 'shared scripts');
assert.ok(/<main>/.test(html) && /<h1>/.test(html), 'landmark and heading');
assert.ok(/min-height:44px/.test(html), 'controls keep a touch-sized target');
assert.ok(/focus-visible/.test(html), 'keyboard focus is visible');
assert.ok(/var\(--on-accent/.test(html), 'accent text colour comes from the theme');
assert.ok(!/fetch\s*\(|XMLHttpRequest|localStorage|sessionStorage|indexedDB|sendBeacon|new Function|eval\s*\(/.test(html),
  'no network, storage or dynamic evaluation');
assert.ok(!/https?:\/\//.test(html), 'no external URLs');
assert.ok(!/<img\b|<iframe\b|@import/.test(html), 'no foreign assets');
assert.ok(!/[^\x00-\x7F]/.test(html), 'the page source stays ASCII');
assert.ok(/\son[a-z]+\s*=/i.test(html) === false, 'no inline event handlers');
for (const tag of markup.match(/<button\b[^>]*>/gi) || []) {
  assert.ok(/\btype="(?:button|submit)"/.test(tag), 'button has an explicit type: ' + tag);
}

console.log('pareto analysis calculator: sorted shares, cumulative 80% cut-off, exact BigInt oracle over 400 seeded lists, 28 catalog cases and the page contract pass');
