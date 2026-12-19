/* Regression checks for the stream-order calculator core: the published order
   rules against an independent peeling implementation over generated trees,
   catalog case replay, the size and validation limits, and the page's offline
   contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'strahler-stream-order-calculator';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const start = html.indexOf('/* sso-core:start */');
const end = html.indexOf('/* sso-core:end */');
assert.ok(start > -1 && end > start, 'sso core markers missing');
const core = html.slice(start, end + '/* sso-core:end */'.length);
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = StrahlerOrderCore;', sandbox);
const C = sandbox.module.exports;

const plain = (value) => JSON.parse(JSON.stringify(value));
const build = (links) => plain(C.compute({ links }));
const failure = (links) => {
  try {
    build(links);
  } catch (error) {
    return error.message;
  }
  return null;
};

// ---- Library surface.
assert.equal(C.MAX_SEGMENTS, 500);
assert.equal(typeof C.compute, 'function');
assert.equal(typeof C.parseLinks, 'function');

// ---- The shipped default example orders as documented.
const shipped = html.slice(html.indexOf('<textarea id="links"'), html.indexOf('</textarea>'));
const defaultLinks = shipped.slice(shipped.indexOf('>') + 1);
const defaultResult = build(defaultLinks);
assert.equal(defaultResult.outlet, 'J3');
assert.equal(defaultResult.order, 3);
assert.equal(defaultResult.magnitude, 5);
assert.equal(defaultResult.firstOrder, 5);
assert.equal(defaultResult.junctions, 3);
assert.equal(defaultResult.longestChain, 3);
assert.equal(defaultResult.meanBifurcation, 2.25);
assert.deepEqual(defaultResult.counts.map((row) => [row.order, row.streams, row.ratio]),
  [[1, 5, 2.5], [2, 2, 2], [3, 1, null]]);
assert.deepEqual(defaultResult.warnings, []);

// ---- Second implementation: assign orders by peeling resolved nodes.
const peel = (links) => {
  const rows = [];
  const parent = new Map();
  for (const raw of links.split('\n')) {
    const line = raw.trim();
    if (!line) continue;
    const parts = line.split(/\s+/);
    rows.push(parts[0]);
    parent.set(parts[0], parts.length === 2 ? parts[1] : null);
  }
  const kids = new Map(rows.map((name) => [name, []]));
  const outlets = [];
  for (const name of rows) {
    const upstream = parent.get(name);
    if (upstream === null) outlets.push(name);
    else kids.get(upstream).push(name);
  }
  assert.equal(outlets.length, 1, 'single outlet');
  const order = new Map();
  const magnitude = new Map();
  let pending = rows.slice();
  while (pending.length) {
    const ready = pending.filter((name) => kids.get(name).every((child) => order.has(child)));
    assert.ok(ready.length, 'cycle in generated tree');
    for (const name of ready) {
      const children = kids.get(name);
      if (!children.length) {
        order.set(name, 1);
        magnitude.set(name, 1);
        continue;
      }
      const top = Math.max(...children.map((child) => order.get(child)));
      const ties = children.filter((child) => order.get(child) === top).length;
      order.set(name, top + (ties >= 2 ? 1 : 0));
      magnitude.set(name, children.reduce((sum, child) => sum + magnitude.get(child), 0));
    }
    pending = pending.filter((name) => !order.has(name));
  }
  return { rows, kids, outlets, order, magnitude };
};

const firstUpstream = (name, kids, memo = new Map()) => {
  if (memo.has(name)) return memo.get(name);
  const children = kids.get(name);
  const total = children.length ? children.reduce((sum, child) => sum + firstUpstream(child, kids, memo), 0) : 1;
  memo.set(name, total);
  return total;
};

// ---- Generated trees: names, orders and magnitudes agree with the peel.
let seed = 20261214;
const random = () => {
  seed = (seed * 1103515245 + 12345) % 2147483648;
  return seed / 2147483648;
};
let checkedTrees = 0;
for (let trial = 0; trial < 120; trial += 1) {
  const size = 2 + Math.floor(random() * 40);
  const names = ['n0'];
  const parentOf = new Map([['n0', null]]);
  for (let index = 1; index < size; index += 1) {
    const upstream = names[Math.floor(random() * names.length)];
    names.push('n' + index);
    parentOf.set('n' + index, upstream);
  }
  const links = names.map((name) => (parentOf.get(name) === null ? name : name + ' ' + parentOf.get(name))).join('\n');
  const expected = peel(links);
  const result = build(links);
  assert.equal(result.outlet, expected.outlets[0], 'outlet');
  assert.equal(result.order, expected.order.get(expected.outlets[0]), 'network order');
  assert.equal(result.magnitude, expected.magnitude.get(expected.outlets[0]), 'network magnitude');
  assert.equal(result.segments.length, size, 'segment count');
  result.segments.forEach((row, index) => {
    assert.equal(row.name, names[index], 'segment order preserved');
    assert.equal(row.order, expected.order.get(names[index]), 'order of ' + names[index]);
    assert.equal(row.magnitude, expected.magnitude.get(names[index]), 'magnitude of ' + names[index]);
  });
  const leaves = names.filter((name) => !expected.kids.get(name).length).length;
  assert.equal(result.magnitude, leaves, 'outlet magnitude is the headwater count');
  assert.equal(result.firstOrder, names.filter((name) => expected.order.get(name) === 1).length, 'order-1 count');
  assert.equal(result.junctions, names.filter((name) => expected.kids.get(name).length >= 2).length, 'junction count');
  let sum = 0;
  let pairs = 0;
  for (let order = 1; order < result.order; order += 1) {
    const lower = result.counts[order - 1].streams;
    const upper = result.counts[order].streams;
    assert.equal(result.counts[order - 1].ratio, Math.round((lower / upper) * 100) / 100, 'ratio at order ' + order);
    sum += lower / upper;
    pairs += 1;
  }
  assert.equal(result.counts[result.counts.length - 1].ratio, null, 'last order has no ratio');
  assert.equal(result.meanBifurcation, pairs ? Math.round((sum / pairs) * 100) / 100 : null, 'mean ratio');
  // Definition invariants: an order-i reach carries at least 2^(i-1) - 1 headwaters.
  for (const name of names) {
    const up = firstUpstream(name, expected.kids);
    assert.ok(up >= 2 ** (expected.order.get(name) - 1) - 1, 'tributary floor at ' + name);
    assert.ok(expected.order.get(name) <= Math.floor(Math.log2(up)) + 1, 'magnitude ceiling at ' + name);
  }
  checkedTrees += 1;
}
assert.equal(checkedTrees, 120);

// ---- Chains: every reach of a single-channel network stays order 1.
for (let length = 1; length <= 40; length += 1) {
  const links = Array.from({ length }, (_, index) => 'c' + index + (index === length - 1 ? '' : ' c' + (index + 1))).join('\n');
  const result = build(links);
  assert.equal(result.order, 1, 'chain of ' + length);
  assert.equal(result.magnitude, 1, 'chain magnitude of ' + length);
  assert.equal(result.firstOrder, length, 'chain order-1 count of ' + length);
  assert.equal(result.junctions, 0, 'chain junctions of ' + length);
  assert.equal(result.longestChain, length, 'chain length of ' + length);
  assert.equal(result.meanBifurcation, null, 'chain has no ratio');
  assert.equal(result.counts.length, 1, 'chain has one order');
  assert.deepEqual(result.warnings.map((warning) => warning.code), length === 1 ? ['single'] : []);
}

// ---- Complete binary trees: order equals depth and every ratio is two.
for (let depth = 1; depth <= 8; depth += 1) {
  const nodes = [];
  const links = [];
  for (let level = 0; level < depth; level += 1) {
    const count = 2 ** level;
    const names = Array.from({ length: count }, (_, index) => 'd' + level + 'x' + index);
    nodes.push(names);
    if (level === 0) continue;
    names.forEach((name, index) => links.push(name + ' ' + nodes[level - 1][Math.floor(index / 2)]));
  }
  links.push(nodes[0][0]);
  const result = build(links.join('\n'));
  assert.equal(result.order, depth, 'binary order at depth ' + depth);
  assert.equal(result.magnitude, 2 ** (depth - 1), 'binary magnitude at depth ' + depth);
  assert.equal(result.longestChain, depth, 'binary longest chain at depth ' + depth);
  assert.equal(result.segments.length, 2 ** depth - 1, 'binary segment count at depth ' + depth);
  assert.equal(result.meanBifurcation, depth === 1 ? null : 2, 'binary ratio at depth ' + depth);
  result.counts.forEach((row, index) => {
    assert.equal(row.order, index + 1, 'counts are ordered');
    assert.equal(row.streams, 2 ** (depth - index - 1), 'streams at order ' + (index + 1));
  });
  assert.deepEqual(result.warnings.map((warning) => warning.code), depth === 1 ? ['single'] : []);
}

// ---- The size limit is exact.
const chainOf = (prefix, count) => Array.from({ length: count },
  (_, index) => prefix + index + (index === count - 1 ? '' : ' ' + prefix + (index + 1))).join('\n');
const big = build(chainOf('s', 500));
assert.equal(big.segments.length, 500);
assert.equal(big.longestChain, 500);
assert.equal(failure(chainOf('t', 501)), 'A network is limited to 500 segments; this one lists more.');
assert.equal(failure('x'.repeat(60001)), 'The link list is too long; a network is limited to 500 segments.');

// ---- Validation surface.
assert.equal(failure('   \n\n'), 'Paste at least one segment link, one per line.');
assert.equal(failure('A B\nC D E'), 'Line 2 has more than two names: write one segment per line as "segment parent".');
assert.equal(failure('A B\nA C\nB\nC'), 'Segment "A" is listed more than once; name each segment once.');
assert.equal(failure('A B\nC'), 'Segment "A" flows into "B", which is not in the list.');
assert.equal(failure('A\nB'), 'More than one segment has no parent (A, B); write links that reach a single outlet.');
assert.equal(failure('A\nB\nC\nD\nE'),
  'More than one segment has no parent (A, B, C and 2 more); write links that reach a single outlet.');
assert.equal(failure('A A'), 'The links form a loop through "A"; every segment must eventually reach the outlet.');
assert.equal(failure('A B\nB A'), 'The links form a loop through "A"; every segment must eventually reach the outlet.');
assert.equal(failure('A O\nB C\nC B\nO'),
  'The links form a loop through "B"; every segment must eventually reach the outlet.');
assert.equal(failure('A/B C\nC'),
  'Segment "A/B" is not a valid name; use 1 to 32 characters of letters, digits, dot, underscore or hyphen.');
assert.equal(failure('a'.repeat(33) + ' X\nX'),
  'Segment "' + 'a'.repeat(33) + '" is not a valid name; use 1 to 32 characters of letters, digits, dot, underscore or hyphen.');
assert.equal(build('a'.repeat(32) + ' X\nX').segments.length, 2, '32-character name accepted');

// ---- The size cap decides the deepest order: order 8 fits, its order-9 parent does not.
const complete = (depth) => {
  const nodes = [];
  const links = [];
  for (let level = 0; level < depth; level += 1) {
    const names = Array.from({ length: 2 ** level }, (_, index) => 'e' + level + 'x' + index);
    nodes.push(names);
    if (level === 0) continue;
    names.forEach((name, index) => links.push(name + ' ' + nodes[level - 1][Math.floor(index / 2)]));
  }
  links.push(nodes[0][0]);
  return links.join('\n');
};
const deepest = build(complete(8));
assert.equal(deepest.order, 8);
assert.equal(deepest.segments.length, 255);
assert.deepEqual(deepest.warnings, []);
assert.equal(failure(complete(9)), 'A network is limited to 500 segments; this one lists more.');

// ---- Catalog cases replay exactly.
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record present');
assert.equal(record.listed, true);
assert.equal(record.category, 'Geography');
assert.equal(record.subcategory, 'Estimation & calculation');
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.equal(record.reviewedAt, null);
assert.equal(record.sources.length, 1);
assert.equal(record.sources[0].url, 'https://en.wikipedia.org/wiki/Strahler_number');
const subset = (actual, expected, where) => {
  if (Array.isArray(expected)) {
    assert.ok(Array.isArray(actual), where + ': array');
    assert.equal(actual.length, expected.length, where + ': length');
    expected.forEach((item, index) => subset(actual[index], item, where + '[' + index + ']'));
    return;
  }
  if (expected && typeof expected === 'object') {
    assert.ok(actual && typeof actual === 'object', where + ': object');
    for (const key of Object.keys(expected)) subset(actual[key], expected[key], where + '.' + key);
    return;
  }
  assert.deepEqual(actual, expected, where);
};
const counts = { golden: 0, boundary: 0, validation: 0 };
for (const testCase of record.testCases) {
  counts[testCase.kind] += 1;
  if (testCase.expectedError) {
    assert.equal(failure(testCase.input.links), testCase.expectedError, testCase.name);
    continue;
  }
  subset(build(testCase.input.links), testCase.expected, testCase.name);
}
assert.deepEqual(counts, { golden: 6, boundary: 5, validation: 10 });
assert.equal(record.testCases.length, 21);

// ---- Catalog totals and uniqueness.
assert.equal(catalog.tools.length, 3071, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2809, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Geography').length, 79, 'Geography count');
assert.equal(catalog.tools.filter((tool) => tool.slug === slug).length, 1, 'slug appears once');
assert.equal(catalog.tools.filter((tool) => tool.name === record.name).length, 1, 'name appears once');
assert.ok(!catalog.tools.some((tool) => tool.slug !== slug
  && (tool.aliases || []).some((alias) => alias.toLowerCase() === record.name.toLowerCase())), 'no alias carries the new name');

// ---- Page contract: one form, one inline script, live regions, no storage or network.
assert.match(html, /<title>[^<]*Stream Order Calculator[^<]*<\/title>/);
assert.match(html, /<form id="sso-form" novalidate>/);
assert.match(html, /<textarea id="links"[^>]*>/);
assert.match(html, /id="out"[^>]*aria-live="polite"/);
assert.match(html, /id="err" role="alert" aria-live="polite"/);
assert.match(html, /min-height:46px/);
assert.equal((html.match(/<script(?![^>]*\bsrc=)/g) || []).length, 1, 'exactly one inline script');
assert.equal((html.match(/<h1>/g) || []).length, 1, 'one heading');
assert.ok(!/\bfetch\s*\(/.test(html), 'page must not fetch');
assert.ok(!/XMLHttpRequest|WebSocket|EventSource/.test(html), 'page must not open a connection');
assert.ok(!/localStorage|sessionStorage|indexedDB/.test(html), 'page must not use storage');
assert.ok(!/eval\s*\(|new Function/.test(html), 'page must not evaluate strings');
assert.ok(!/https?:\/\//.test(html), 'page must not reference remote URLs');
assert.ok(!/class="[^"]*\bback\b/.test(html), 'no page-level back link');
assert.match(html, /\[hidden\]\{display:none!important\}/);
assert.match(html, /setAttribute\("aria-invalid", "true"\)/, 'the refused field is marked invalid');
assert.match(html, /removeAttribute\("aria-invalid"\)/, 'the mark clears on a good run');

console.log('strahler stream order calculator: all checks passed');
