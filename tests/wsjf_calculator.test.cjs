/* WSJF prioritization: cost of delay sums, exact ratio ordering, half-up WSJF
   scores, an independent BigInt oracle over seeded backlogs, catalog replay
   and the page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'wsjf-calculator';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* wsjf-core:start */';
const endMarker = '/* wsjf-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\.|fetch\s*\(/.test(core), 'the core stays free of DOM and network access');
const C = vm.runInThisContext('(function () {\n' + core + '\nreturn WsjfCore;\n})()');

const plain = (value) => JSON.parse(JSON.stringify(value));
const run = (items) => plain(C.compute({ items }));
const failure = (items) => {
  try { run(items); } catch (error) { return error.message; }
  return null;
};
const close = (actual, expected, label) => {
  assert.ok(Math.abs(actual - expected) <= Math.abs(expected) * 1e-9 + 1e-12, label + ': ' + actual + ' vs ' + expected);
};
const item = (label, value, criticality, risk, size) => ({ label, value, criticality, risk, size });

// ---- Constants, defaults and helpers.
assert.equal(C.MAX_ITEMS, 30);
assert.equal(C.MAX_LABEL, 60);
assert.equal(C.MAX_UNITS, 100000);
assert.equal(C.MAX_TEXT, '1,000');
assert.equal(C.DEFAULTS.items.length, 4);
assert.equal(C.DEFAULTS.items[0].label, 'Checkout redesign');
assert.equal(C.DEFAULTS.items[0].size, '8');
assert.equal(C.formatUnits(0), '0');
assert.equal(C.formatUnits(1), '0.01');
assert.equal(C.formatUnits(50), '0.5');
assert.equal(C.formatUnits(100), '1');
assert.equal(C.formatUnits(1250), '12.5');
assert.equal(C.formatUnits(100000), '1,000');
assert.equal(C.formatUnits(300000), '3,000');
assert.equal(C.formatWsjf(0), '0.00');
assert.equal(C.formatWsjf(5), '0.05');
assert.equal(C.formatWsjf(680), '6.80');
assert.equal(C.formatWsjf(700), '7.00');
assert.equal(C.formatWsjf(30000000), '300,000.00');
assert.equal(C.readLabel('', 0), 'Item 1');
assert.equal(C.readLabel('   ', 4), 'Item 5');
assert.equal(C.readLabel('  Fraud alerts  ', 0), 'Fraud alerts');
assert.equal(C.readLabel('x'.repeat(60), 0), 'x'.repeat(60));
assert.throws(() => C.readLabel('x'.repeat(61), 0), /at most 60 characters/);
assert.equal(C.parseUnits('8', 'A', 'user-business value'), 800);
assert.equal(C.parseUnits(' 007 ', 'A', 'user-business value'), 700);
assert.equal(C.parseUnits('12.5', 'A', 'user-business value'), 1250);
assert.equal(C.parseUnits('12.50', 'A', 'user-business value'), 1250);
assert.equal(C.parseUnits('0', 'A', 'user-business value'), 0);
assert.equal(C.parseUnits('0.01', 'A', 'user-business value'), 1);
assert.equal(C.parseUnits('0.5', 'A', 'user-business value'), 50);
assert.equal(C.parseUnits('1000', 'A', 'user-business value'), 100000);

// ---- The default example: Rate-limit API leads, then Fraud alerts.
const byDefault = run(C.DEFAULTS.items);
assert.equal(byDefault.itemCount, 4);
assert.equal(byDefault.totalCod, 86);
assert.equal(byDefault.totalCodText, '86');
assert.equal(byDefault.topLabel, 'Rate-limit API');
assert.equal(byDefault.topWsjf, 7);
assert.equal(byDefault.topWsjfText, '7.00');
assert.equal(byDefault.topCodText, '21');
assert.equal(byDefault.topJobSizeText, '3');
assert.equal(byDefault.summary, 'Rate-limit API ranks first at 7.00, ahead of Fraud alerts at 6.80.');
assert.deepEqual(byDefault.rows.map((row) => row.label),
  ['Rate-limit API', 'Fraud alerts', 'Checkout redesign', 'Reporting export']);
assert.deepEqual(byDefault.rows.map((row) => row.rank), [1, 2, 3, 4]);
assert.deepEqual(byDefault.rows.map((row) => row.codText), ['21', '34', '21', '10']);
assert.deepEqual(byDefault.rows.map((row) => row.jobSizeText), ['3', '5', '8', '8']);
assert.deepEqual(byDefault.rows.map((row) => row.wsjfText), ['7.00', '6.80', '2.63', '1.25']);
assert.deepEqual(byDefault.rows.map((row) => row.wsjf), [7, 6.8, 2.63,1.25]);
assert.equal(byDefault.rows[0].value, 8);
assert.equal(byDefault.rows[0].criticality, 5);
assert.equal(byDefault.rows[0].risk, 8);
assert.equal(byDefault.rows[0].jobSize, 3);

// ---- Single item, ties, blank labels and fractional estimates.
const single = run([item('Support backlog', '3', '4', '5', '4')]);
assert.equal(single.itemCount, 1);
assert.equal(single.totalCod, 12);
assert.equal(single.topLabel, 'Support backlog');
assert.equal(single.topWsjfText, '3.00');
assert.equal(single.summary, 'Support backlog has a WSJF score of 3.00 (cost of delay 12, job size 4).');
assert.equal(single.rows[0].codText, '12');
assert.equal(single.rows[0].wsjfText, '3.00');

const ties = run([item('A', '2', '4', '4', '5'), item('B', '5', '5', '10', '10'), item('C', '3', '3', '0', '4')]);
assert.deepEqual(ties.rows.map((row) => row.label), ['A', 'B', 'C'], 'equal scores keep the order entered');
assert.deepEqual(ties.rows.map((row) => row.wsjfText), ['2.00', '2.00', '1.50']);
assert.equal(ties.summary, 'A ranks first at 2.00, ahead of B at 2.00.');
assert.equal(ties.totalCod, 36);

const blank = run([item('', '8', '5', '8', '3'), item('   ', '5', '3', '2', '8')]);
assert.deepEqual(blank.rows.map((row) => row.label), ['Item 1', 'Item 2']);
assert.equal(blank.topLabel, 'Item 1');
assert.equal(blank.rows[0].wsjfText, '7.00');
assert.equal(blank.rows[1].wsjfText, '1.25');

const decimals = run([item('Item one', '2.5', '1.25', '0.75', '1.5'), item('Item two', '1', '1', '1', '2')]);
assert.equal(decimals.totalCod, 7.5);
assert.equal(decimals.totalCodText, '7.5');
assert.deepEqual(decimals.rows.map((row) => row.codText), ['4.5', '3']);
assert.deepEqual(decimals.rows.map((row) => row.jobSizeText), ['1.5', '2']);
assert.deepEqual(decimals.rows.map((row) => row.wsjfText), ['3.00', '1.50']);

const anchor = run([item('Feature A', '4', '3', '2', '1'), item('Feature B', '4', '3', '2', '3')]);
assert.deepEqual(anchor.rows.map((row) => row.codText), ['9', '9']);
assert.deepEqual(anchor.rows.map((row) => row.wsjfText), ['9.00', '3.00']);

const urgency = run([item('Large later', '8', '2', '2', '13'), item('Small urgent', '5', '8', '2', '3')]);
assert.deepEqual(urgency.rows.map((row) => row.label), ['Small urgent', 'Large later']);
assert.equal(urgency.rows[1].wsjfText, '0.92');
assert.equal(urgency.rows[1].wsjf, 0.92);

const sum = run([item('Release', '12.5', '7.25', '5.25', '2')]);
assert.equal(sum.totalCod, 25);
assert.equal(sum.totalCodText, '25');
assert.equal(sum.topWsjfText, '12.50');

// ---- Boundaries and limits.
const zero = run([item('Nothing yet', '0', '0', '0', '5')]);
assert.equal(zero.totalCod, 0);
assert.equal(zero.totalCodText, '0');
assert.equal(zero.rows[0].wsjfText, '0.00');

const tiny = run([item('Tiny fix', '1', '0', '0', '0.01')]);
assert.equal(tiny.rows[0].jobSizeText, '0.01');
assert.equal(tiny.rows[0].wsjfText, '100.00');

const ceiling = run([item('Ceiling', '1000', '1000', '1000', '1000')]);
assert.equal(ceiling.totalCod, 3000);
assert.equal(ceiling.totalCodText, '3,000');
assert.equal(ceiling.rows[0].codText, '3,000');
assert.equal(ceiling.rows[0].jobSizeText, '1,000');
assert.equal(ceiling.rows[0].wsjfText, '3.00');

const halfUp = run([item('Half up', '0.5', '0.5', '0', '8')]);
assert.equal(halfUp.rows[0].jobSize, 8);
assert.equal(halfUp.rows[0].wsjfText, '0.13');

const thirty = [];
for (let i = 1; i <= 30; i += 1) thirty.push(item('Item ' + i, '1', '1', '1', '1'));
const many = run(thirty);
assert.equal(many.itemCount, 30);
assert.equal(many.totalCod, 90);
assert.equal(many.rows.length, 30);
assert.equal(many.rows[0].label, 'Item 1');
assert.equal(many.rows[29].label, 'Item 30');
assert.equal(many.rows[29].rank, 30);
assert.equal(many.summary, 'Item 1 ranks first at 3.00, ahead of Item 2 at 3.00.');

// ---- Independent exact oracle over seeded backlogs in whole hundredths.
const inputText = (units) => {
  const whole = Math.floor(units / 100);
  const frac = units % 100;
  if (frac === 0) return String(whole);
  if (frac % 10 === 0) return whole + '.' + (frac / 10);
  return whole + '.' + (frac < 10 ? '0' : '') + frac;
};
const groupedText = (units) => {
  const whole = String(Math.floor(units / 100)).replace(/\B(?=(?:\d{3})+(?!\d))/g, ',');
  const frac = units % 100;
  if (frac === 0) return whole;
  if (frac % 10 === 0) return whole + '.' + (frac / 10);
  return whole + '.' + (frac < 10 ? '0' : '') + frac;
};
const wsjfTextOf = (h) => {
  const whole = String(Math.floor(h / 100)).replace(/\B(?=(?:\d{3})+(?!\d))/g, ',');
  const frac = h % 100;
  return whole + '.' + (frac < 10 ? '0' : '') + frac;
};
let seed = 20261221n;
const next = () => {
  seed = (seed * 1103515245n + 12345n) % 2147483648n;
  return Number(seed) / 2147483648;
};
for (let round = 0; round < 400; round += 1) {
  const count = 1 + Math.floor(next() * 30);
  const raw = [];
  const items = [];
  for (let i = 0; i < count; i += 1) {
    const v = Math.floor(next() * 100001);
    const tc = Math.floor(next() * 100001);
    const rr = Math.floor(next() * 100001);
    const sz = 1 + Math.floor(next() * 100000);
    const label = next() < 0.2 ? '' : 'Row ' + (i + 1);
    raw.push({ label, v, tc, rr, sz, index: i });
    items.push(item(label, inputText(v), inputText(tc), inputText(rr), inputText(sz)));
  }
  const label = 'sweep ' + round;
  const result = run(items);
  const parsed = raw.map((row) => ({
    label: row.label.trim() ? row.label.trim() : 'Item ' + (row.index + 1),
    cod: row.v + row.tc + row.rr,
    size: row.sz,
    index: row.index
  }));
  const totalCod = parsed.reduce((sum, row) => sum + row.cod, 0);
  const sorted = parsed.slice().sort((a, b) => {
    const left = BigInt(a.cod) * BigInt(b.size);
    const right = BigInt(b.cod) * BigInt(a.size);
    if (left !== right) return left > right ? -1 : 1;
    return a.index - b.index;
  });
  assert.equal(result.itemCount, count, label + ' item count');
  close(result.totalCod, totalCod / 100, label + ' total');
  assert.equal(result.totalCodText, groupedText(totalCod), label + ' total text');
  for (let i = 0; i < sorted.length; i += 1) {
    const row = result.rows[i];
    const expectedH = Number((200n * BigInt(sorted[i].cod) + BigInt(sorted[i].size)) /
      (2n * BigInt(sorted[i].size)));
    assert.equal(row.rank, i + 1, label + ' rank ' + i);
    assert.equal(row.label, sorted[i].label, label + ' label ' + i);
    close(row.cod, sorted[i].cod / 100, label + ' cod ' + i);
    assert.equal(row.codText, groupedText(sorted[i].cod), label + ' cod text ' + i);
    close(row.jobSize, sorted[i].size / 100, label + ' size ' + i);
    assert.equal(row.jobSizeText, groupedText(sorted[i].size), label + ' size text ' + i);
    close(row.wsjf, expectedH / 100, label + ' wsjf ' + i);
    assert.equal(row.wsjfText, wsjfTextOf(expectedH), label + ' wsjf text ' + i);
  }
  assert.equal(result.topLabel, result.rows[0].label, label + ' top label');
  assert.equal(result.topWsjfText, result.rows[0].wsjfText, label + ' top score');
  assert.ok(result.summary.startsWith(result.rows[0].label), label + ' summary names the top item');
  assert.deepEqual(run(items), result, label + ' deterministic');
}

// ---- Refusals name the item and field.
const thirtyOne = thirty.concat([item('Extra', '1', '1', '1', '1')]);
const refusals = [
  [[], 'Add at least one item to rank.'],
  [thirtyOne, 'Up to 30 items can be ranked at once.'],
  [[item('Email', '', '1', '1', '1')], 'Email: user-business value is required.'],
  [[item('', '', '1', '1', '1')], 'Item 1: user-business value is required.'],
  [[item('Email', 'many', '1', '1', '1')], 'Email: user-business value must be a number from 0 to 1,000 with at most two decimals.'],
  [[item('Email', '-3', '1', '1', '1')], 'Email: user-business value must be a number from 0 to 1,000 with at most two decimals.'],
  [[item('Email', '1,5', '1', '1', '1')], 'Email: user-business value must be a number from 0 to 1,000 with at most two decimals.'],
  [[item('Email', '1.234', '1', '1', '1')], 'Email: user-business value must be a number from 0 to 1,000 with at most two decimals.'],
  [[item('Email', '1e3', '1', '1', '1')], 'Email: user-business value must be a number from 0 to 1,000 with at most two decimals.'],
  [[item('Email', '1000.01', '1', '1', '1')], 'Email: user-business value is above the maximum of 1,000.'],
  [[item('Email', '10000', '1', '1', '1')], 'Email: user-business value is above the maximum of 1,000.'],
  [[item('Email', '1', '1', '1', '')], 'Email: job size is required.'],
  [[item('Email', '1', '1', '1', '0')], 'Email: job size must be greater than zero.'],
  [[item('Email', '1', '1', '1', '0.00')], 'Email: job size must be greater than zero.'],
  [[item('Email', '1', '1', '1', '1000.1')], 'Email: job size is above the maximum of 1,000.'],
  [[item('Email', '1', 'abc', '1', '1')], 'Email: time criticality must be a number from 0 to 1,000 with at most two decimals.'],
  [[item('Email', '1', '1', 'abc', '1')], 'Email: risk reduction or opportunity enablement must be a number from 0 to 1,000 with at most two decimals.'],
  [[item('x'.repeat(61), '1', '1', '1', '1')], 'Item labels can be at most 60 characters.']
];
for (const [items, message] of refusals) {
  assert.equal(failure(items), message, 'refusal for ' + JSON.stringify(items).slice(0, 90));
}

// ---- Catalog record and replay.
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const pageDirs = fs.readdirSync(path.join(root, 'frontend', 'tools'), { withFileTypes: true })
  .filter((entry) => entry.isDirectory()).length;
assert.equal(catalog.tools.length, 3130, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed !== false).length, 2868, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.listed !== false).length, pageDirs,
  'one page per listed tool');
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record missing');
assert.equal(record.name, 'WSJF Prioritization Calculator');
assert.equal(record.category, 'Personal Productivity');
assert.equal(record.subcategory, 'Estimation & calculation');
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.equal(record.listed, true);
assert.equal(record.reviewedAt, null);
assert.equal(record.icon, '\u{1F3AF}');
assert.ok(record.description.length > 120, 'description is descriptive');
assert.ok(record.guidance.length > 200 && record.guidance.length < 520, 'guidance stays compact');
assert.ok(record.method.length > 1200, 'method documented');
for (const token of ['0 to 1,000', 'two decimals', 'half up', '30', 'greater than zero']) {
  assert.ok(record.method.includes(token), 'method states ' + token);
}
assert.equal(record.sources.length, 3, 'three references');
assert.ok(record.sources.every((source) => /^https:\/\//.test(source.url)), 'sources carry https URLs');
assert.ok(record.sources.some((source) => /scaledagileframework\.com\/wsjf/.test(source.url)), 'SAFe WSJF cited');
assert.ok(record.sources.some((source) => /productplan\.com\/glossary\/weighted-shortest-job-first/.test(source.url)), 'ProductPlan glossary cited');
assert.ok(record.sources.some((source) => /en\.wikipedia\.org\/wiki\/Cost_of_delay/.test(source.url)), 'Cost of delay cited');
assert.equal(record.testCases.length, 28, 'catalog case count');
assert.equal(record.testCases.filter((testCase) => testCase.kind === 'golden').length, 8, 'golden cases');
assert.equal(record.testCases.filter((testCase) => testCase.kind === 'boundary').length, 5, 'boundary cases');
assert.equal(record.testCases.filter((testCase) => testCase.kind === 'validation').length, 15, 'validation cases');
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
for (const tag of ['personal-productivity', 'wsjf', 'weighted-shortest-job-first', 'cost-of-delay', 'prioritization']) {
  assert.ok(record.tags.includes(tag), 'new tag present: ' + tag);
}
for (const tool of catalog.tools) {
  if (tool.slug === slug) continue;
  const blob = [tool.slug, tool.name].concat(tool.aliases || []).join(' | ');
  assert.ok(!/wsjf|weighted shortest job first|cost of delay|cd3\b/i.test(blob), 'no other tool claims WSJF: ' + tool.slug);
}
assert.equal(catalog.tools.filter((tool) => tool.category === 'Personal Productivity').length, 83, 'Personal Productivity count');

// ---- Page contract: shared assets, labelled controls, no storage or network.
const markup = html.replace(/<script(?![^>]*\bsrc=)[^>]*>[\s\S]*?<\/script>/gi, '');
const markupIds = new Set([...markup.matchAll(/\sid="([^"]+)"/g)].map((match) => match[1]));
const scriptIds = [...html.matchAll(/getElementById\("([^"]+)"\)/g)].map((match) => match[1]);
assert.ok(scriptIds.length >= 8, 'the page looks up its controls');
for (const id of scriptIds) assert.ok(markupIds.has(id), 'script looks up a missing element id: ' + id);
assert.equal(scriptIds.length, new Set(scriptIds).size, 'no duplicate element lookups');
assert.ok(/<meta name="description" content="([^"]+)">/.exec(html)[1] === record.description, 'meta description matches the catalog');
assert.ok(/<meta name="vt:guidance" content="([^"]+)">/.exec(html)[1] === record.guidance, 'meta guidance matches the catalog');
assert.ok(/aria-live="polite"/.test(html), 'results are announced');
assert.ok(/role="alert"/.test(html), 'errors are announced');
assert.ok(/aria-labelledby="items-title"/.test(html), 'the table is labelled by its own title');
assert.ok(/<thead>[\s\S]*<th scope="col">Rank<\/th>[\s\S]*<th scope="col">WSJF<\/th>/.test(html), 'table headers exist');
assert.ok(/setAttribute\("aria-label"/.test(html), 'dynamic inputs are labelled');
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

console.log('wsjf calculator: cost of delay sums, exact ratio ordering, half-up WSJF scores, BigInt oracle over 400 seeded backlogs, 28 catalog cases and the page contract pass');
