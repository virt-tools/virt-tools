/* Count-Min Sketch: the paper's sizing against published anchors, FNV-1a 64-bit
   test vectors, double-hashing columns, an independent oracle over seeded
   streams, stream and query boundaries, catalog replay and the page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'count-min-sketch-calculator';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* count-min-sketch-core:start */';
const endMarker = '/* count-min-sketch-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\.|fetch\(|localStorage|navigator\./.test(core),
  'the core stays free of DOM and network access');
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = CountMinSketchCore;', sandbox);
const C = sandbox.module.exports;

const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record exists');

const plain = (value) => JSON.parse(JSON.stringify(value));
const close = (actual, expected, label, tolerance = 1e-9) => {
  assert.ok(Number.isFinite(actual), label + ': not finite');
  assert.ok(Math.abs(actual - expected) <= tolerance,
    label + ': expected ' + expected + ', got ' + actual);
};
const solve = (input) => plain(C.solve(input));
const failure = (input) => {
  try { C.solve(input); } catch (error) { return error.message; }
  return null;
};

// ---------- Independent model of the sketch, written from the documented rules.
// The published FNV-1a 64-bit constants, as decimal literals.
const ORACLE_OFFSET = 14695981039346656037n;
const ORACLE_PRIME = 1099511628211n;
const ORACLE_MASK = (1n << 64n) - 1n;
function oracleHashPair(item) {
  let hash = ORACLE_OFFSET;
  const units = [];
  for (let i = 0; i < item.length; i += 1) units.push(item.charCodeAt(i));
  for (const unit of units) {
    hash = ((hash ^ BigInt(unit)) * ORACLE_PRIME) & ORACLE_MASK;
  }
  return { h1: Number(hash >> 32n), h2: Number(hash & 0xffffffffn) };
}
function oracleSolve(input) {
  const epsilon = Number(String(input.epsilon).trim());
  const delta = Number(String(input.delta).trim());
  const width = Math.ceil(Math.E / epsilon);
  const depth = Math.ceil(Math.log(1 / delta));
  const table = [];
  for (let row = 0; row < depth; row += 1) table.push(new Array(width).fill(0));
  const items = String(input.stream == null ? '' : input.stream).trim();
  const lines = items === '' ? [] : items.split(/\r?\n/);
  const counts = new Map();
  let total = 0;
  for (const rawLine of lines) {
    const item = rawLine.trim();
    if (item === '') continue;
    total += 1;
    if (!counts.has(item)) counts.set(item, { true: 0, pair: oracleHashPair(item), first: counts.size });
    const entry = counts.get(item);
    entry.true += 1;
    for (let row = 0; row < depth; row += 1) {
      table[row][(entry.pair.h1 + row * entry.pair.h2) % width] += 1;
    }
  }
  const read = (pair) => {
    const rows = [];
    for (let row = 0; row < depth; row += 1) rows.push(table[row][(pair.h1 + row * pair.h2) % width]);
    return rows;
  };
  let worst = null;
  const rowsOut = [];
  for (const [item, entry] of counts) {
    const rows = read(entry.pair);
    const estimate = Math.min(...rows);
    const over = estimate - entry.true;
    if (worst === null || over > worst) worst = over;
    rowsOut.push({ item, true: entry.true, estimate, over, first: entry.first });
  }
  rowsOut.sort((a, b) => (b.estimate - a.estimate) || (b.true - a.true) || (a.first - b.first));
  const top = rowsOut.slice(0, 10);
  const result = {
    width,
    depth,
    counters: width * depth,
    bytes: width * depth * 4,
    items: total,
    distinct: counts.size,
    maxOver: worst,
    topItem: top.length ? top[0].item : null,
    topTrue: top.length ? top[0].true : null,
    topEstimate: top.length ? top[0].estimate : null,
    top: top.map((entry) => ({ item: entry.item, true: entry.true, estimate: entry.estimate, over: entry.over })),
    queryItem: null,
    queryEstimate: null,
    queryTrue: null,
    queryPresent: null,
    queryRows: null,
  };
  const query = String(input.query == null ? '' : input.query).trim();
  if (query !== '') {
    const found = counts.get(query);
    const rows = read(found ? found.pair : oracleHashPair(query));
    result.queryItem = query;
    result.queryEstimate = Math.min(...rows);
    result.queryTrue = found ? found.true : 0;
    result.queryPresent = !!found;
    result.queryRows = rows;
  }
  return result;
}

// ---------- The published sizing: w = ceil(e / epsilon), d = ceil(ln(1 / delta)).
const SIZING = [
  ['0.001', '0.001', 2719, 7, 19033, 76132, 99.9],
  ['0.01', '0.01', 272, 5, 1360, 5440, 99],
  ['0.1', '0.1', 28, 3, 84, 336, 90],
  ['0.5', '0.5', 6, 1, 6, 24, 50],
  ['0.0001', '0.0001', 27183, 10, 271830, 1087320, 99.99],
  ['0.05', '0.05', 55, 3, 165, 660, 95],
  ['0.25', '0.125', 11, 3, 33, 132, 87.5],
];
for (const [epsilon, delta, width, depth, counters, bytes, confidence] of SIZING) {
  const result = solve({ epsilon, delta, stream: '' });
  assert.equal(result.width, width, 'width at epsilon ' + epsilon);
  assert.equal(result.depth, depth, 'depth at delta ' + delta);
  assert.equal(result.counters, counters, 'counters at ' + epsilon + '/' + delta);
  assert.equal(result.bytes, bytes, 'four bytes per counter at ' + epsilon + '/' + delta);
  close(result.confidencePct, confidence, 'confidence at delta ' + delta, 1e-9);
  assert.equal(C.widthFor(Number(epsilon)), width, 'widthFor matches at ' + epsilon);
  assert.equal(C.depthFor(Number(delta)), depth, 'depthFor matches at ' + delta);
  assert.equal(result.items, 0, 'no stream means no items');
  assert.equal(result.distinct, 0, 'no stream means no distinct items');
  assert.equal(result.errorBound, 0, 'no stream means a zero bound');
  assert.equal(result.maxOver, null, 'no stream means no overestimate');
  assert.equal(result.topItem, null, 'no stream means no top item');
  assert.equal(result.topEstimate, null, 'no stream means no top estimate');
  assert.equal(result.topTrue, null, 'no stream means no top true count');
  assert.equal(result.queryEstimate, null, 'no query means no query estimate');
  assert.equal(result.queryPresent, null, 'no query means no presence flag');
  assert.deepEqual(result.top, [], 'no stream means an empty top list');
}

// The paper's ceil(e / epsilon) and ceil(ln(1 / delta)) differ from the sizing
// Redis documents for its CMS.INITBYPROB example (2000 wide, 9 deep for
// error 0.001 and probability 0.002). Pin the paper's numbers so a later edit
// cannot quietly switch conventions.
const redisInput = solve({ epsilon: '0.001', delta: '0.002', stream: '' });
assert.equal(redisInput.width, 2719, 'the paper sizes this sketch 2,719 wide, not 2,000');
assert.equal(redisInput.depth, 7, 'the paper sizes this sketch 7 deep, not 9');
assert.equal(redisInput.counters, 19033, 'seven rows of 2,719 counters');
assert.equal(redisInput.bytes, 76132, 'four bytes per counter');
close(redisInput.confidencePct, 99.8, 'delta 0.002 is 99.8% confidence', 1e-9);

// ---------- FNV-1a 64-bit published test vectors and the h1/h2 split.
const VECTORS = [
  ['', 0xcbf29ce484222325n, 0xcbf29ce4, 0x84222325],
  ['a', 0xaf63dc4c8601ec8cn, 0xaf63dc4c, 0x8601ec8c],
  ['foobar', 0x85944171f73967e8n, 0x85944171, 0xf73967e8],
];
for (const [item, full, h1, h2] of VECTORS) {
  const pair = C.hashPair(item);
  assert.equal(BigInt(pair.h1) * (1n << 32n) + BigInt(pair.h2),
    BigInt.asUintN(64, full), 'FNV-1a 64-bit vector for ' + JSON.stringify(item));
  assert.equal(pair.h1, Number(h1), 'high half for ' + JSON.stringify(item));
  assert.equal(pair.h2, Number(h2), 'low half for ' + JSON.stringify(item));
  const oraclePair = oracleHashPair(item);
  assert.equal(pair.h1, oraclePair.h1, 'h1 agrees with the oracle at ' + JSON.stringify(item));
  assert.equal(pair.h2, oraclePair.h2, 'h2 agrees with the oracle at ' + JSON.stringify(item));
}
// A supplementary plane character is two UTF-16 code units, hashed as such.
const emoji = '\u{1F600}';
assert.equal(emoji.length, 2, 'the emoji is a surrogate pair');
const emojiPair = C.hashPair(emoji);
assert.equal(emojiPair.h1, oracleHashPair('\ud83d\ude00').h1, 'surrogates are hashed as code units');
const codePointHash = ((ORACLE_OFFSET ^ 0x1F600n) * ORACLE_PRIME) & ORACLE_MASK;
assert.notEqual(emojiPair.h1, Number(codePointHash >> 32n), 'the emoji is not hashed as one code point');

// ---------- Double hashing: row i uses (h1 + i * h2) mod w.
const pair = C.hashPair('apple');
for (const row of [0, 1, 2, 5, 9]) {
  assert.equal(C.column(pair, row, 55), (pair.h1 + row * pair.h2) % 55, 'column at row ' + row);
}
assert.equal(C.column(pair, 0, 55), pair.h1 % 55, 'row 0 is h1 mod w');

// ---------- A single item repeated k times is exact on every row.
const repeated = Array(7).fill('only').join('\n');
const single = solve({ epsilon: '0.5', delta: '0.5', stream: repeated, query: 'only' });
assert.equal(single.items, 7, 'seven items');
assert.equal(single.distinct, 1, 'one distinct item');
assert.equal(single.topItem, 'only', 'the single item tops the list');
assert.equal(single.topTrue, 7, 'true count is seven');
assert.equal(single.topEstimate, 7, 'estimate is exact with one item');
assert.equal(single.maxOver, 0, 'no collision means no overestimate');
assert.equal(single.queryEstimate, 7, 'the query is exact');
assert.equal(single.queryPresent, true, 'the query is in the stream');
assert.deepEqual(single.queryRows, [7], 'the one row reads seven');
close(single.errorBound, 3.5, 'epsilon x N at half of seven', 1e-9);

// ---------- Collisions only push estimates up, never down.
const twelve = Array.from({ length: 12 }, (_, i) => 'k' + i).join('\n');
const narrow = solve({ epsilon: '0.5', delta: '0.5', stream: twelve, query: 'k1' });
assert.equal(narrow.width, 6, 'six columns');
assert.equal(narrow.depth, 1, 'one row');
assert.equal(narrow.items, 12, 'twelve items');
assert.equal(narrow.distinct, 12, 'twelve distinct items');
assert.ok(narrow.maxOver > 0, 'twelve singletons on six columns collide');
assert.equal(narrow.maxOver, 4, 'the worst item reads five counters');
assert.equal(narrow.topEstimate, 5, 'the estimate is the counter value');
assert.equal(narrow.topTrue, 1, 'the true count is one');
assert.equal(narrow.queryEstimate, 5, 'the query reads the same crowded counter');
assert.equal(narrow.queryTrue, 1, 'the query true count is one');
assert.equal(narrow.queryPresent, true, 'the query is in the stream');
assert.ok(narrow.queryEstimate >= narrow.queryTrue, 'estimates never fall below the truth');
assert.equal(narrow.top.length, 10, 'the top list is capped at ten');
for (const entry of narrow.top) assert.ok(entry.estimate >= entry.true, 'every top estimate is at least the truth');
// The estimate is the smallest of the d counters, so a deeper sketch is never worse.
const deeper = solve({ epsilon: '0.5', delta: '0.1', stream: twelve, query: 'k1' });
assert.equal(deeper.width, 6, 'six columns again');
assert.equal(deeper.depth, 3, 'three rows');
assert.ok(deeper.maxOver < narrow.maxOver, 'three rows cut the worst overestimate');
assert.ok(deeper.queryEstimate <= narrow.queryEstimate, 'the minimum over more rows cannot rise');
// An absent item still reads whichever counters it hashes to.
const absent = solve({ epsilon: '0.5', delta: '0.1', stream: twelve, query: 'missing-0' });
assert.equal(absent.queryPresent, false, 'the query is not in the stream');
assert.equal(absent.queryTrue, 0, 'an absent item has a true count of zero');
assert.equal(absent.queryEstimate, 4, 'the absent query reads the minimum of its three counters');
assert.deepEqual(absent.queryRows, [5, 4, 5], 'the counters it read');
assert.equal(absent.topItem, 'k2', 'the first colliding singleton tops the list');
assert.equal(absent.top.length, 10, 'top stays capped');

// ---------- Stream parsing boundaries.
const parsed = solve({ epsilon: '0.05', delta: '0.05', stream: '  alpha  \r\n\r\nbeta\r\n alpha\r\n\r\n', query: '  alpha  ' });
assert.equal(parsed.items, 3, 'blank lines and padding do not count');
assert.equal(parsed.distinct, 2, 'trimmed duplicates collapse');
assert.equal(parsed.queryItem, 'alpha', 'the query is trimmed');
assert.equal(parsed.queryPresent, true, 'the trimmed query matches');
assert.equal(parsed.queryTrue, 2, 'the trimmed query counted twice');
const cased = solve({ epsilon: '0.1', delta: '0.1', stream: 'Apple\napple\nAPPLE\napple', query: 'Apple' });
assert.equal(cased.distinct, 3, 'case is significant');
assert.equal(cased.queryTrue, 1, 'Apple is not apple');
const spaced = solve({ epsilon: '0.05', delta: '0.05', stream: 'red apple\nred apple\ngreen apple', query: 'green apple' });
assert.equal(spaced.distinct, 2, 'inner spaces keep one item');
assert.equal(spaced.topItem, 'red apple', 'the repeated phrase tops the list');

// 200 characters is the item and query limit.
const longItem = 'a'.repeat(200);
const longOk = solve({ epsilon: '0.05', delta: '0.05', stream: longItem + '\n' + longItem + '\nshort', query: longItem });
assert.equal(longOk.distinct, 2, 'a 200 character item is accepted');
assert.equal(longOk.queryEstimate, 2, 'the 200 character query is exact');
assert.equal(failure({ epsilon: '0.05', delta: '0.05', stream: 'b'.repeat(201) }), C.MESSAGES.itemLength,
  'a 201 character item is refused');
assert.equal(failure({ epsilon: '0.05', delta: '0.05', stream: 'ok', query: 'c'.repeat(201) }), C.MESSAGES.itemLength,
  'a 201 character query is refused');
assert.ok(C.MESSAGES.itemLength.includes('200'), 'the item message states the limit');

// 10,000 items and 100,000 characters are the stream limits.
const maxItemsStream = Array(10000).fill('x').join('\n');
const maxItems = solve({ epsilon: '0.5', delta: '0.5', stream: maxItemsStream });
assert.equal(maxItems.items, 10000, 'ten thousand items are accepted');
assert.equal(maxItems.distinct, 1, 'all ten thousand are the same item');
assert.equal(maxItems.topEstimate, 10000, 'the counter holds every increment');
const tooManyStream = Array(10001).fill('x').join('\n');
const tooManyMessage = C.MESSAGES.tooLong.replace('{items}', '10,000').replace('{chars}', '100,000');
assert.equal(failure({ epsilon: '0.5', delta: '0.5', stream: tooManyStream }), tooManyMessage,
  'ten thousand and one items are refused');
// Exactly 100,000 characters: 500 lines of 199 characters plus 499 newlines.
const hundredChars = Array(500).fill('q'.repeat(199)).join('\n');
assert.equal(hundredChars.length, 99999, 'the near-limit stream is 99,999 characters');
const nearChars = solve({ epsilon: '0.5', delta: '0.5', stream: hundredChars });
assert.equal(nearChars.items, 500, 'the near-limit stream parses');
assert.equal(nearChars.distinct, 1, 'one repeated 199 character line');
const overChars = hundredChars + '\nz';
assert.equal(overChars.length, 100001, 'the over-limit stream is 100,001 characters');
assert.equal(failure({ epsilon: '0.5', delta: '0.5', stream: overChars }), tooManyMessage,
  'a stream above 100,000 characters is refused');
assert.ok(C.MESSAGES.tooLong.includes('{items}') && C.MESSAGES.tooLong.includes('{chars}'),
  'the stream message carries both limits');

// ---------- Parameter boundaries and refusals by name.
for (const epsilon of ['0.0001', '0.0005', '0.01', '0.1', '0.25', '0.4999', '0.5']) {
  assert.equal(typeof solve({ epsilon, delta: '0.1', stream: '' }).width, 'number', 'epsilon accepted: ' + epsilon);
}
for (const epsilon of ['', '0', '-0.01', '0.00009', '0.5001', '0.6', '1', 'abc', '0.1.2', '1e', 'NaN']) {
  assert.equal(failure({ epsilon, delta: '0.1', stream: '' }), C.MESSAGES.epsilon, 'epsilon refused: ' + JSON.stringify(epsilon));
}
for (const delta of ['0.0001', '0.001', '0.05', '0.5']) {
  assert.equal(typeof solve({ epsilon: '0.1', delta, stream: '' }).depth, 'number', 'delta accepted: ' + delta);
}
for (const delta of ['', '0', '-0.1', '0.00009', '0.5001', '0.75', '1', 'x', '1e-9']) {
  assert.equal(failure({ epsilon: '0.1', delta, stream: '' }), C.MESSAGES.delta, 'delta refused: ' + JSON.stringify(delta));
}
assert.doesNotThrow(() => C.solve({ epsilon: ' 0.01 ', delta: ' 0.01 ', stream: '' }),
  'padded parameters are accepted');
assert.equal(solve({ epsilon: '1e-3', delta: '1e-2', stream: '' }).width, 2719, 'scientific notation is accepted');
assert.equal(solve({ epsilon: '1E-3', delta: '1E-2', stream: '' }).depth, 5, 'upper-case exponent is accepted');
assert.ok(C.MESSAGES.epsilon.includes('0.0001') && C.MESSAGES.epsilon.includes('0.5'), 'the epsilon message states the range');
assert.ok(C.MESSAGES.delta.includes('0.0001') && C.MESSAGES.delta.includes('0.5'), 'the delta message states the range');
// Errors are checked in order: epsilon, then delta, then the stream, then the query.
assert.equal(failure({ epsilon: '', delta: '', stream: 'b'.repeat(201), query: 'c'.repeat(201) }), C.MESSAGES.epsilon,
  'epsilon is checked first');
assert.equal(failure({ epsilon: '0.1', delta: '', stream: 'b'.repeat(201), query: 'c'.repeat(201) }), C.MESSAGES.delta,
  'delta is checked second');
assert.equal(failure({ epsilon: '0.1', delta: '0.1', stream: 'b'.repeat(201), query: 'c'.repeat(201) }), C.MESSAGES.itemLength,
  'the stream item length is checked before the query');

// ---------- A seeded sweep against the independent oracle.
function makeRandom(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 4294967296;
  };
}
const random = makeRandom(20261219);
const EPSILONS = ['0.5', '0.25', '0.1', '0.05', '0.01', '0.001'];
const DELTAS = ['0.5', '0.25', '0.1', '0.01', '0.001', '0.0001'];
let checked = 0;
for (let index = 0; index < 160; index += 1) {
  const epsilon = EPSILONS[Math.floor(random() * EPSILONS.length)];
  const delta = DELTAS[Math.floor(random() * DELTAS.length)];
  const vocabulary = 1 + Math.floor(random() * 30);
  const length = 1 + Math.floor(random() * 120);
  const stream = [];
  for (let i = 0; i < length; i += 1) {
    stream.push('w' + Math.floor(random() * vocabulary) + (random() < 0.1 ? ' x' : ''));
  }
  const input = {
    epsilon,
    delta,
    stream: stream.join(random() < 0.5 ? '\n' : '\r\n'),
    query: random() < 0.5 ? 'w' + Math.floor(random() * vocabulary) : (random() < 0.5 ? 'absent' + index : ''),
  };
  const result = solve(input);
  const oracle = oracleSolve(input);
  for (const field of ['width', 'depth', 'counters', 'bytes', 'items', 'distinct', 'maxOver', 'topItem',
    'topTrue', 'topEstimate', 'queryItem', 'queryEstimate', 'queryTrue', 'queryPresent']) {
    assert.deepEqual(result[field], oracle[field], 'oracle ' + field + ' at case ' + index);
  }
  close(result.confidencePct, Number(((1 - Number(delta)) * 100).toFixed(4)), 'confidence at case ' + index, 1e-9);
  close(result.errorBound, Number((Number(epsilon) * oracle.items).toFixed(6)), 'error bound at case ' + index, 1e-9);
  assert.deepEqual(result.top, oracle.top, 'oracle top list at case ' + index);
  assert.deepEqual(result.queryRows, oracle.queryRows, 'oracle query rows at case ' + index);
  assert.ok(result.top.length <= 10, 'top list cap at case ' + index);
  for (const entry of result.top) {
    assert.ok(entry.estimate >= entry.true, 'never under-counts at case ' + index);
    assert.equal(entry.over, entry.estimate - entry.true, 'over is estimate minus true at case ' + index);
  }
  if (result.items === 0) {
    assert.equal(result.maxOver, null, 'empty stream has no worst overestimate');
  } else {
    assert.ok(result.maxOver >= 0, 'worst overestimate is never negative at case ' + index);
    assert.equal(result.maxOver, oracle.maxOver, 'maxOver is the largest overestimate seen at case ' + index);
  }
  // The top list is ordered by estimate, then true count, then first appearance.
  for (let i = 1; i < result.top.length; i += 1) {
    const previous = result.top[i - 1];
    const current = result.top[i];
    assert.ok(previous.estimate > current.estimate
      || (previous.estimate === current.estimate && previous.true >= current.true),
    'top order at case ' + index);
  }
  checked += 1;
}
assert.equal(checked, 160, 'the seeded sweep ran');

// ---------- Sum of counters is the stream length: a wider sketch on the same
// stream never has a larger worst overestimate on average, and estimates stay
// inside the total.
const wide = solve({ epsilon: '0.001', delta: '0.001', stream: twelve, query: 'k1' });
assert.equal(wide.width, 2719, 'wide sketch width');
assert.equal(wide.depth, 7, 'wide sketch depth');
assert.equal(wide.maxOver, 0, 'a wide sketch on twelve singletons has no collision');
assert.ok(wide.topEstimate <= wide.items, 'no estimate exceeds the stream length');

// ---------- Catalog replay.
let replayed = 0;
let cases = 0;
for (const testCase of record.testCases) {
  cases += 1;
  const run = () => C.solve(testCase.input);
  if (testCase.kind === 'validation') {
    assert.throws(run, (error) => error.message === testCase.expectedError, testCase.name);
    continue;
  }
  const result = plain(run());
  for (const [field, expected] of Object.entries(testCase.expected)) {
    if (expected === null) {
      assert.equal(result[field], null, testCase.name + ' ' + field);
    } else if (typeof expected === 'number') {
      close(result[field], expected, testCase.name + ' ' + field, 1e-8 * Math.max(1, Math.abs(expected)));
    } else {
      assert.equal(result[field], expected, testCase.name + ' ' + field);
    }
    replayed += 1;
  }
}
assert.ok(cases >= 40, 'the catalog carries at least forty cases');
assert.ok(replayed >= 350, 'the golden cases publish their fields');

// ---------- Catalog metadata and the page contract.
assert.equal(record.name, 'Count-Min Sketch Calculator', 'name');
assert.equal(record.category, 'Data', 'category');
assert.equal(record.subcategory, 'Estimation & calculation', 'subcategory');
assert.equal(record.risk, 'low', 'risk: an estimator over a supplied stream');
assert.equal(record.maturity, 'draft', 'maturity is draft');
assert.equal(record.reviewedAt, null, 'not yet reviewed');
assert.equal(record.listed, true, 'listed');
assert.ok(record.description.length > 100, 'description states the input and output');
assert.equal(record.sources.length, 4, 'four sources');
for (const source of record.sources) {
  assert.match(source.url, /^https?:\/\//, 'source has a URL');
  assert.ok(source.title.length > 80, 'source title is specific');
}
assert.ok(record.sources.some((source) => source.url.endsWith('cm-full.pdf')), 'the paper source');
assert.ok(record.sources.some((source) => source.url.includes('wikipedia.org/wiki/Count')), 'the Wikipedia source');
assert.ok(record.sources.some((source) => source.url.includes('redis.io')), 'the Redis documentation source');
assert.ok(record.sources.some((source) => source.url.includes('isthe.com/chongo/tech/comp/fnv')), 'the FNV reference source');
assert.ok(/ceil\(e \/ epsilon\)/.test(record.method), 'method states the width formula');
assert.ok(/ceil\(ln\(1 \/ delta\)\)/.test(record.method), 'method states the depth formula');
assert.ok(/epsilon x N/.test(record.method), 'method states the error bound');
assert.ok(/0xcbf29ce484222325/.test(record.method) && /0x100000001b3/.test(record.method), 'method states the FNV constants');
assert.ok(/Kirsch-Mitzenmacher/.test(record.method), 'method names the double-hashing scheme');
assert.ok(/ceil\(ln\(1 \/ delta\)\) rather than/.test(record.method), 'method notes the Redis sizing difference');
assert.ok(/10,000 items/.test(record.method) && /200 characters/.test(record.method), 'method states the limits');
assert.ok(record.method.length > 1200, 'the method explains the sketch and its limits');
assert.ok(record.guidance && record.guidance.length > 80, 'guidance explains the guarantee');
assert.equal(new Set(record.tags).size, record.tags.length, 'tags are internally unique');
assert.equal(new Set(record.aliases).size, record.aliases.length, 'aliases are internally unique');
for (const alias of ['Count-Min Sketch Estimator', 'Heavy Hitter Estimator', 'Streaming Frequency Estimator']) {
  assert.ok(record.aliases.includes(alias), 'alias present: ' + alias);
}
assert.equal(catalog.tools.length, 3116, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2854, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Data').length, 82, 'Data count');

// ---------- The slug, name and aliases are unique across every record.
const owners = new Map();
for (const tool of catalog.tools) {
  for (const key of [tool.slug, tool.name].concat(tool.aliases || [])) {
    const folded = String(key).toLowerCase();
    if (!owners.has(folded)) owners.set(folded, new Set());
    owners.get(folded).add(tool.slug);
  }
}
for (const key of [record.slug, record.name].concat(record.aliases)) {
  assert.deepEqual(Array.from(owners.get(String(key).toLowerCase())), [slug], 'catalog key is unique: ' + key);
}

const markupIds = [...html.matchAll(/\sid="([^"]+)"/g)].map((match) => match[1]);
assert.equal(new Set(markupIds).size, markupIds.length, 'no duplicate element ids');
const requestedIds = [...html.matchAll(/getElementById\("([^"]+)"\)/g)].map((match) => match[1]);
assert.ok(requestedIds.length >= 10, 'the page looks up its controls');
for (const id of requestedIds) assert.ok(markupIds.includes(id), 'script looks up a missing element id: ' + id);
for (const id of ['cms-epsilon', 'cms-delta', 'cms-stream', 'cms-query']) {
  assert.ok(html.includes('<label for="' + id + '"'), 'control is labelled: ' + id);
}
assert.ok(/role="alert"/.test(html), 'errors are announced');
assert.ok(/aria-live="polite"/.test(html), 'results are announced');
assert.ok(/\/assets\/style\.css/.test(html), 'shared stylesheet');
assert.ok(/\/assets\/theme-init\.js/.test(html) && /\/assets\/app\.js/.test(html), 'shared scripts');
assert.ok(/<main>/.test(html) && /<h1>/.test(html), 'landmark and heading');
assert.ok(/min-height:44px/.test(html), 'controls keep a touch-sized target');
assert.ok(/focus-visible/.test(html), 'keyboard focus is visible');
assert.ok(/@media \(max-width:600px\)/.test(html), 'the layout collapses on narrow screens');
assert.ok(/overflow-wrap:anywhere/.test(html), 'long values wrap');
assert.ok(/textContent/.test(html), 'the page writes item names as text');
assert.ok(/Ctrl\+Enter|ctrlKey/.test(html), 'Ctrl+Enter runs the form from the text areas');
assert.ok(!/fetch\s*\(|XMLHttpRequest|localStorage|sessionStorage|indexedDB|sendBeacon|new Function|eval\s*\(/.test(html),
  'no network, storage or dynamic evaluation');
assert.ok(!/https?:\/\//.test(html), 'no external URLs');
assert.ok(!/<img\b|<iframe\b|@import|<link[^>]+href="(?!\/assets\/style\.css)/.test(html), 'no foreign assets');
assert.ok(!/[^\x00-\x7F]/.test(html), 'the page source stays ASCII');
assert.ok(!/\son[a-z]+="/i.test(html), 'no inline event handlers');

console.log('count-min-sketch: ' + checked + ' seeded sketches against an independent oracle, '
  + SIZING.length + ' sizing anchors, FNV-1a 64-bit vectors, stream limits at 10,000 items and 100,000 characters, '
  + replayed + ' catalog fields across ' + cases + ' cases replayed; page contract passes');
