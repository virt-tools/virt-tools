/* dataset split planner: largest-remainder integer targets, the deterministic
   FNV-1a group order, whole-group placement, the limits, every catalog case
   and the page contract. The helpers below re-implement the spec independently
   of the page core so the random sweep is not a self-comparison. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'dataset-split-planner';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* dataset-split-core:start */';
const endMarker = '/* dataset-split-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(core), 'the core stays free of DOM access');
const C = vm.runInThisContext('(function(){\n' + core + '\nreturn DatasetSplitCore;\n})')();

const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record exists');

const plain = (value) => JSON.parse(JSON.stringify(value));
const plan = (input) => plain(C.plan(input));
const failure = (input) => {
  try { plan(input); } catch (error) { return error.message; }
  return null;
};
const input = (over) => Object.assign({
  mode: 'counts', count: '', records: '', train: '70', validation: '15', test: '15', seed: '1'
}, over);

// ---------- Independent model of the spec.
const MASK64 = (1n << 64n) - 1n;
function independentHash(text) {
  let h = 0xcbf29ce484222325n;
  for (const unit of text.split('').flatMap((ch) => {
    const code = ch.charCodeAt(0);
    return code <= 0xffff ? [code] : [0xd800 + ((code - 0x10000) >> 10), 0xdc00 + ((code - 0x10000) & 0x3ff)];
  })) {
    h = ((h ^ BigInt(unit)) * 0x100000001b3n) & MASK64;
  }
  return h;
}
function independentTargets(n, shares) {
  const quotas = shares.map((p) => p * n);
  const result = quotas.map((q) => Math.floor(q / 10000));
  let seats = n - result.reduce((a, b) => a + b, 0);
  const remainders = quotas.map((q) => q % 10000);
  const chosen = [];
  while (seats > 0) {
    let best = -1;
    for (let i = 0; i < 3; i += 1) {
      if (chosen.includes(i)) continue;
      if (best === -1
        || remainders[i] > remainders[best]
        || (remainders[i] === remainders[best] && shares[i] > shares[best])
        || (remainders[i] === remainders[best] && shares[i] === shares[best] && i < best)) {
        best = i;
      }
    }
    chosen.push(best);
    result[best] += 1;
    seats -= 1;
  }
  return result;
}
function independentPlan(n, shares, seed, records) {
  const targets = independentTargets(n, shares);
  const groups = new Map();
  for (const [id, group] of records) {
    if (!groups.has(group)) groups.set(group, []);
    groups.get(group).push(id);
  }
  const order = [...groups.keys()].sort((a, b) => {
    const ha = independentHash(seed + ':' + a);
    const hb = independentHash(seed + ':' + b);
    if (ha !== hb) return ha < hb ? -1 : 1;
    if (a === b) return 0;
    return a < b ? -1 : 1;
  });
  const active = [0, 1, 2].filter((i) => targets[i] > 0);
  const ids = [[], [], []];
  let at = 0;
  for (const group of order) {
    while (at < active.length - 1 && ids[active[at]].length >= targets[active[at]]) at += 1;
    ids[active[at]].push(...groups.get(group));
  }
  return { targets, ids };
}
const shareTexts = (train, validation, test) => [train, validation, test].map((text) => {
  const [whole, frac = ''] = text.split('.');
  return parseInt(whole, 10) * 100 + parseInt((frac + '00').slice(0, 2), 10);
});
const makeRecords = (groups) => {
  const records = [];
  let n = 0;
  groups.forEach((size, groupIndex) => {
    for (let i = 0; i < size; i += 1) {
      n += 1;
      records.push(['r' + n + '_' + groupIndex, 'g' + groupIndex]);
    }
  });
  return records;
};

// ---------- Published FNV-1a 64-bit vectors.
assert.equal(C.fnv1a64(''), 0xcbf29ce484222325n, 'FNV-1a of the empty string is the offset basis');
assert.equal(C.fnv1a64('a'), 0xaf63dc4c8601ec8cn, 'FNV-1a of a');
assert.equal(C.fnv1a64('foobar'), 0x85944171f73967e8n, 'FNV-1a of foobar');

// ---------- Anchors that do not depend on the hash.
assert.deepEqual(plan(input({ count: '1000' })).counts, [700, 150, 150], 'a thousand records at 70/15/15');
assert.deepEqual(plan(input({ count: '10' })).counts, [7, 2, 1], 'ten records: the tie goes to validation');
assert.deepEqual(plan(input({ count: '2', train: '25', validation: '25', test: '50' })).counts, [1, 0, 1], 'a tie goes to the earlier split');
assert.deepEqual(plan(input({ count: '100', train: '0', validation: '20', test: '80' })).counts, [0, 20, 80], 'a zero train share');
assert.deepEqual(plan(input({ count: '100', train: '0.01', validation: '0.01', test: '99.98' })).counts, [0, 0, 100], 'hundredths of a percent');
assert.deepEqual(plan(input({ count: '1,000' })).counts, [700, 150, 150], 'comma-grouped count');
assert.deepEqual(plan(input({ count: '1 000' })).counts, [700, 150, 150], 'space-grouped count');
assert.equal(plan(input({ count: '1' })).achieved[0], 100, 'one record is one hundred percent');
assert.equal(plan(input({ count: '3', train: '33.33', validation: '33.33', test: '33.34' })).achieved[2], 33.33, 'achieved share rounds to two decimals');
assert.equal(plan(input({ count: '3', train: '33.33', validation: '33.33', test: '33.34' })).splits[1].shareText, '33.33%', 'share text keeps the typed decimals');

// ---------- Determinism and seed sensitivity.
const seeded = { mode: 'list', records: 'r1\nr2\nr3\nr4\nr5', train: '60', validation: '20', test: '20' };
const first = plan(input(Object.assign({ seed: '1' }, seeded)));
const again = plan(input(Object.assign({ seed: '1' }, seeded)));
assert.deepEqual(again, first, 'the same seed and list give the same plan');
const second = plan(input(Object.assign({ seed: '2' }, seeded)));
assert.notDeepEqual(second.trainIds, first.trainIds, 'a different seed reorders the records');
assert.equal(JSON.stringify(plan(input(Object.assign({ seed: '4294967295' }, seeded))).counts), JSON.stringify([3, 1, 1]), 'the largest seed is accepted');
assert.equal(plan(input(Object.assign({ seed: '' }, seeded))).seed, 1, 'a blank seed is 1');

// ---------- Whole groups never span splits.
const grouped = plan(input({
  mode: 'list', seed: '7', train: '60', validation: '20', test: '20',
  records: 'a1,g1\na2,g1\nb1,g2\nc1,g3\nc2,g3\nc3,g3\nd1,g4'
}));
assert.equal(grouped.groupCount, 4, 'four groups');
assert.deepEqual(grouped.counts, [5, 2, 0], 'whole groups moved the counts');
assert.ok(grouped.warnings.length >= 1, 'a deviation is reported');
const seenIds = new Set();
for (const split of grouped.splits) {
  for (const id of split.ids) {
    assert.ok(!seenIds.has(id), 'each record is placed once: ' + id);
    seenIds.add(id);
  }
}
assert.equal(seenIds.size, 7, 'every record is placed');
for (const groupIds of [['a1', 'a2'], ['b1'], ['c1', 'c2', 'c3'], ['d1']]) {
  const homes = grouped.splits.filter((split) => groupIds.some((id) => split.ids.includes(id))).length;
  assert.equal(homes, 1, 'group ' + groupIds[0] + ' stays in one split');
}
assert.deepEqual(grouped.splits.map((s) => s.count), grouped.counts, 'counts match the placed ids');
assert.equal(grouped.splits.reduce((sum, s) => sum + s.ids.length, 0), 7, 'ids total the record count');

// ---------- Line-ending and whitespace handling.
const lf = plan(input({
  mode: 'list', seed: '3', train: '50', validation: '25', test: '25',
  records: ' a , g1 \nb,g1\nc,g2'
}));
const crlf = plan(input({
  mode: 'list', seed: '3', train: '50', validation: '25', test: '25',
  records: 'a,g1\r\nb,g1\r\nc,g2\r\n'
}));
assert.deepEqual(crlf.counts, lf.counts, 'CRLF and trailing newline match LF');
assert.deepEqual(crlf.splits.map((s) => s.ids), lf.splits.map((s) => s.ids), 'ids match LF');
assert.ok(!lf.splits.some((split) => split.ids.some((id) => /\s/.test(id))), 'ids are trimmed');
assert.ok(plan(input({ mode: 'list', records: 'order 17,week 1\norder 18,week 1' })).trainIds.length, 'a space inside an id survives');

// ---------- Limits.
const maxLines = [];
for (let i = 0; i < 5000; i += 1) maxLines.push('id' + i);
const fiveThousand = plan(input({ mode: 'list', records: maxLines.join('\n'), seed: '4' }));
assert.equal(fiveThousand.recordCount, 5000, '5,000 records are accepted');
assert.deepEqual(fiveThousand.counts, [3500, 750, 750], '5,000 records split 70/15/15');
assert.equal(fiveThousand.groupCount, 5000, 'singletons count as one group each');
assert.equal(failure(input({ mode: 'list', records: maxLines.concat('id5000').join('\n') })), 'Paste at most 5,000 records at a time.', '5,001 records are refused');
const padLine = 'z'.repeat(80) + ',' + ' '.repeat(39) + 'g'.repeat(80);
assert.equal(padLine.length, 200, 'the boundary line is 200 characters');
const atLineLimit = plan(input({ mode: 'list', records: padLine + '\nb', seed: '2' }));
assert.equal(atLineLimit.recordCount, 2, 'a 200-character line is accepted');
assert.equal(atLineLimit.groupCount, 2, 'the trimmed 80-character group is kept');
const longLine = 'y'.repeat(199) + ',g';
assert.equal(failure(input({ mode: 'list', records: longLine })), 'A line is longer than 200 characters; keep each record to an id and an optional group.', '201 characters refused');
assert.equal(plan(input({ count: '10000000' })).counts[0], 7000000, 'the largest count is accepted');
assert.equal(failure(input({ count: '10000001' })), 'The record count must be between 1 and 10,000,000.', 'one over the count cap');
assert.equal(plan(input({ count: '10' })).recordCount, 10, 'count parsing returns a number');

// ---------- Duplicate ids, including prototype keys.
assert.equal(failure(input({ mode: 'list', records: '__proto__\n__proto__' })), 'The id "__proto__" appears more than once; list each record once.', 'duplicate ids are detected for any string');
assert.equal(failure(input({ mode: 'list', records: 'toString\ntoString' })), 'The id "toString" appears more than once; list each record once.', 'duplicate ids are detected for built-in names');
assert.equal(plan(input({ mode: 'list', records: '__proto__\ntoString\nconstructor' })).recordCount, 3, 'groups named like built-ins still work');
const protoGroup = plan(input({ mode: 'list', records: 'a,__proto__\nb,__proto__\nc,constructor', seed: '1' }));
assert.equal(protoGroup.groupCount, 2, 'built-in group names are ordinary groups');
assert.equal(protoGroup.counts.reduce((sum, n) => sum + n, 0), 3, 'built-in group names place every record');

// ---------- Share and seed parsing edges.
assert.equal(failure(input({ count: '10', train: '70.' })), 'Enter each share as a percentage with up to two decimals, for example 70, 15 and 15.', 'trailing decimal point refused');
assert.equal(failure(input({ count: '10', train: '+70' })), 'Enter each share as a percentage with up to two decimals, for example 70, 15 and 15.', 'plus sign refused');
assert.equal(failure(input({ count: '10', train: '1e2' })), 'Enter each share as a percentage with up to two decimals, for example 70, 15 and 15.', 'exponent refused');
assert.deepEqual(plan(input({ count: '10', train: ' 70 ', validation: '15.00', test: '15' })).counts, [7, 2, 1], 'spaces and trailing zeros accepted');
assert.equal(failure(input({ count: '10', seed: '1e3' })), 'Enter the seed as a whole number from 0 to 4294967295.', 'seed exponent refused');
assert.equal(plan(input({ count: '10', seed: '007' })).seed, 7, 'leading zeros in a seed');
assert.equal(plan(input({ count: '10', seed: '' })).seed, 1, 'blank seed');

// ---------- Random sweep against the independent model.
let seedState = 20261222;
const rnd = () => {
  seedState = (seedState * 1103515245 + 12345) & 0x7fffffff;
  return seedState / 0x80000000;
};
const rint = (n) => Math.floor(rnd() * n);
let randomCases = 0;
for (let round = 0; round < 240; round += 1) {
  const shares = rint(4) === 0
    ? [7000, 1500, 1500]
    : (() => {
        const a = 1 + rint(98);
        const b = 1 + rint(100 - a);
        const c = 100 - a - b;
        return [a * 100, b * 100, c * 100];
      })();
  const n = 1 + rint(60);
  if (round % 2 === 0) {
    const report = plan(input({ count: String(n), train: String(shares[0] / 100), validation: String(shares[1] / 100), test: String(shares[2] / 100), seed: String(rint(50)) }));
    const targets = independentTargets(n, shares);
    assert.deepEqual(report.counts, targets, 'random ' + round + ': counts');
    assert.deepEqual(report.targets, targets, 'random ' + round + ': targets');
    assert.equal(report.counts.reduce((sum, c) => sum + c, 0), n, 'random ' + round + ': sum to N');
    assert.ok(report.counts.every((c) => c >= 0), 'random ' + round + ': no negative counts');
  } else {
    const groups = [];
    const groupCount = 1 + rint(8);
    for (let g = 0; g < groupCount; g += 1) groups.push(1 + rint(5));
    const records = makeRecords(groups);
    const seed = rint(100000);
    const report = plan(input({
      mode: 'list', seed: String(seed),
      records: records.map(([id, group]) => id + ',' + group).join('\n'),
      train: String(shares[0] / 100), validation: String(shares[1] / 100), test: String(shares[2] / 100)
    }));
    const model = independentPlan(records.length, shares, seed, records);
    assert.deepEqual(report.targets, model.targets, 'random group ' + round + ': targets');
    assert.deepEqual(report.splits.map((s) => s.ids), model.ids, 'random group ' + round + ': placement');
    assert.deepEqual(report.counts, model.ids.map((ids) => ids.length), 'random group ' + round + ': counts');
    assert.equal(report.counts.reduce((sum, c) => sum + c, 0), records.length, 'random group ' + round + ': sum to N');
    // every group whole
    const home = new Map();
    report.splits.forEach((split, index) => split.ids.forEach((id) => home.set(id, index)));
    for (const group of new Set(records.map(([, g]) => g))) {
      const homes = new Set(records.filter(([, g]) => g === group).map(([id]) => home.get(id)));
      assert.equal(homes.size, 1, 'random group ' + round + ': group ' + group + ' stays whole');
    }
    // a singleton list hits the targets exactly
    if (groups.every((size) => size === 1)) {
      assert.deepEqual(report.counts, model.targets, 'random group ' + round + ': singleton counts equal targets');
    }
    // warnings only where an active split differs
    for (let i = 0; i < 3; i += 1) {
      const differs = model.targets[i] > 0 && report.counts[i] !== model.targets[i];
      const named = report.warnings.some((w) => w.startsWith(['Train', 'Validation', 'Test'][i] + ' holds'));
      assert.equal(named, differs, 'random group ' + round + ': warning matches deviation for split ' + i);
    }
  }
  randomCases += 1;
}
assert.equal(randomCases, 240, 'random sweep ran');

// ---------- Catalog replay.
const lookup = (report, key) => {
  if (key === 'trainIds') return report.splits[0].ids;
  if (key === 'validationIds') return report.splits[1].ids;
  if (key === 'testIds') return report.splits[2].ids;
  return report[key];
};
const counts = { golden: 0, boundary: 0, validation: 0 };
let replayedFields = 0;
for (const testCase of record.testCases) {
  counts[testCase.kind] += 1;
  if (testCase.kind === 'validation' && testCase.expectedError !== undefined) {
    assert.equal(failure(testCase.input), testCase.expectedError, testCase.name + ': refusal text');
    replayedFields += 1;
    continue;
  }
  const report = plan(testCase.input);
  assert.ok(testCase.expected, testCase.name + ': expected values present');
  for (const [key, expected] of Object.entries(testCase.expected)) {
    const actual = lookup(report, key);
    if (Array.isArray(expected)) assert.deepEqual(actual, expected, testCase.name + ': ' + key);
    else assert.equal(actual, expected, testCase.name + ': ' + key);
    replayedFields += 1;
  }
}
assert.ok(counts.golden >= 8, 'at least eight golden cases');
assert.ok(counts.boundary >= 8, 'at least eight boundary cases');
assert.ok(counts.validation >= 12, 'at least twelve validation cases');
assert.equal(record.testCases.length, counts.golden + counts.boundary + counts.validation, 'case kinds cover every case');
assert.ok(record.testCases.length >= 50, 'a broad case set');

// ---------- Page contract and catalog metadata.
assert.equal(record.category, 'Data', 'category');
assert.equal(record.subcategory, 'Planning', 'subcategory');
assert.equal(record.listed, true, 'listed');
assert.equal(record.risk, 'low', 'risk');
assert.equal(record.maturity, 'draft', 'maturity');
assert.equal(record.reviewedAt, null, 'unreviewed');
assert.equal(record.added, '2026-12-22T01:05:00Z', 'added date');
assert.equal(record.sources.length, 5, 'five citations');
assert.deepEqual(record.sources.map((source) => source.url), [
  'https://developers.google.com/machine-learning/crash-course/overfitting/dividing-datasets',
  'https://scikit-learn.org/stable/modules/generated/sklearn.model_selection.train_test_split.html',
  'https://scikit-learn.org/stable/modules/generated/sklearn.model_selection.GroupShuffleSplit.html',
  'https://en.wikipedia.org/wiki/Largest_remainder_method',
  'https://en.wikipedia.org/wiki/Fowler%E2%80%93Noll%E2%80%93Vo_hash_function'
], 'source URLs');
for (const source of record.sources) assert.ok(source.title.length > 20, 'source title is specific');
assert.ok(record.method.length > 900, 'method text');
assert.ok(record.description.length > 150, 'description');
assert.ok(record.guidance.length < 520, 'guidance stays short');
assert.equal(record.aliases.length, new Set(record.aliases.map((alias) => alias.toLowerCase())).size, 'aliases are distinct');
for (const tag of ['data', 'dataset-split', 'train-validation-test', 'holdout', 'grouped-data', 'machine-learning']) {
  assert.ok(record.tags.includes(tag), 'tag: ' + tag);
}
assert.equal(html.includes('id="split-form"'), true, 'the form has an id');
assert.equal(/<button(?![^>]*\btype=)/.test(html), false, 'every button carries a type');
const ids = [...html.matchAll(/\sid="([^"]+)"/g)].map((match) => match[1]);
assert.equal(new Set(ids).size, ids.length, 'ids are unique');
assert.ok(!/https?:\/\/(?!www\.w3\.org\/2000\/svg)/.test(html), 'no off-site URLs in the page');
assert.ok(html.includes('novalidate'), 'the form is novalidate');
for (const field of ['count', 'records', 'train', 'validation', 'test', 'seed']) {
  assert.ok(new RegExp('<label[^>]*for="' + field + '"').test(html), 'the ' + field + ' field is labelled');
}
assert.ok(/type="radio"/.test(html), 'the mode radios exist');
assert.ok(html.includes('aria-live="polite"'), 'results are announced');
assert.ok(html.includes('role="alert"'), 'errors are announced');
assert.ok(html.includes('min-height:44px'), 'the buttons keep a 44 px target');
assert.ok(/Ctrl\+Enter/.test(html), 'the shortcut is documented');
assert.ok(/event\.ctrlKey \|\| event\.metaKey/.test(html), 'the shortcut is wired');
assert.ok(html.includes('id="example"'), 'the example button exists');
assert.ok(html.includes('id="clear"'), 'the clear button exists');
assert.ok(html.includes('tool-sources li,.tool-sources a{overflow-wrap:anywhere}'), 'source titles wrap');
assert.ok(!/form\.action|fetch\(|XMLHttpRequest/.test(html), 'the page never sends anything');
assert.ok(!/innerHTML|outerHTML|document\.write/.test(html), 'the page builds no HTML strings');

// Growth pins for this cycle.
assert.equal(catalog.tools.length, 3163, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2901, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Data').length, 83, 'Data count');

console.log(`${slug}: ${record.testCases.length} catalog cases (${replayedFields} fields), ` +
  'independent model over 240 random cases, anchors, limits and page contract ok');
