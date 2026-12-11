/* Listen backlog: the Little's-law queue estimate, the somaxconn cap, the
   exact-slot boundary, parsing, the catalog replay and the page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'listen-backlog-planner';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* listen-backlog-core:start */';
const endMarker = '/* listen-backlog-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\.|localStorage|sessionStorage|fetch\(|XMLHttpRequest/.test(core),
  'the core stays free of DOM, storage and network access');
const M = vm.runInThisContext('(function(){\n' + core + '\nreturn ListenBacklog;\n})', { filename: 'listen-backlog-core.js' })();
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record exists');

const close = (actual, expected, label, tolerance = 1e-9) => {
  assert.ok(Number.isFinite(actual), label + ': not finite');
  const allowed = Math.max(tolerance, Math.abs(expected) * 1e-9);
  assert.ok(Math.abs(actual - expected) <= allowed,
    label + ': expected ' + expected + ', got ' + actual);
};

// ---- The queue estimate, written out independently of the page core: the
// connections that arrive during one stall, rate x stall / 1000, plus the
// headroom, rounded up and never below one slot.
const rate = 800, stall = 150, headroom = 25, somax = 4096;
const out = M.compute(rate, stall, headroom, somax);
const queuedExact = rate * stall / 1000;
const wantedExact = rate * stall * (100 + headroom) / 100000;
close(out.queued, queuedExact, 'queued during one stall');
assert.equal(out.recommended, Math.max(1, Math.ceil(wantedExact)), 'recommended backlog rounds up');
assert.equal(out.effective, Math.min(out.recommended, somax), 'the kernel uses the capped value');
close(out.coveredSeconds, somax / rate, 'stall the current limit absorbs');
assert.equal(out.fits, out.recommended <= somax, 'fit flag follows the cap');
assert.equal(out.deficit, Math.max(0, out.recommended - somax), 'deficit is what somaxconn lacks');

// ---- The cap: a plan above somaxconn is reduced to somaxconn, not refused.
const capped = M.compute(10000, 500, 50, 4096);
assert.equal(capped.recommended, 7500, 'uncapped plan');
assert.equal(capped.effective, 4096, 'kernel value is somaxconn');
assert.equal(capped.fits, false, 'does not fit');
assert.equal(capped.deficit, 3404, 'shortfall');
const comfortable = M.compute(10, 10, 0, 4096);
assert.equal(comfortable.fits, true, 'small plan fits');
assert.equal(comfortable.deficit, 0, 'no deficit when it fits');

// ---- An exact whole slot must not be rounded up by floating point drift.
for (const [r, s, h] of [[1000, 100, 0], [500, 100, 50], [2000, 250, 25], [100, 1000, 0]]) {
  const exact = M.compute(r, s, h, 16777216);
  const expected = r * s * (100 + h) / 100000;
  assert.equal(exact.recommended, expected, 'exact slot for ' + r + '/' + s + '/' + h);
}

// ---- Monotonicity: more arrivals, a longer stall or more headroom never
// shrinks the plan; a larger somaxconn never shrinks the kernel value.
let previous = 0;
for (let step = 0; step <= 20; step += 1) {
  const sweptPlan = M.compute(10 + step * 500, 100, 50, 16777216);
  assert.ok(sweptPlan.recommended >= previous, 'the plan grows with the rate');
  previous = sweptPlan.recommended;
}
for (let step = 1; step <= 20; step += 1) {
  const sweptStall = M.compute(500, 10 + step * 40, 50, 16777216);
  const previousStall = M.compute(500, 10 + (step - 1) * 40, 50, 16777216);
  assert.ok(sweptStall.recommended >= previousStall.recommended, 'the plan grows with the stall');
  const sweptHeadroom = M.compute(500, 200, step * 20, 16777216);
  const previousHeadroom = M.compute(500, 200, (step - 1) * 20, 16777216);
  assert.ok(sweptHeadroom.recommended >= previousHeadroom.recommended, 'the plan grows with the headroom');
}
assert.ok(M.compute(500, 200, 50, 8192).effective >= M.compute(500, 200, 50, 4096).effective,
  'a larger somaxconn never lowers the kernel value');

// ---- Seeded sweep: finite, positive, internally consistent outputs across
// the accepted ranges.
function makeRandom(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 4294967296;
  };
}
const random = makeRandom(20261211);
let swept = 0;
for (let index = 0; index < 400; index += 1) {
  const sweptRate = 1 + Math.round(random() * 99999);
  const sweptStall = 1 + random() * 9999;
  const sweptHeadroom = random() * 400;
  const sweptSomax = 1 + Math.round(random() * 16777215);
  const result = M.compute(sweptRate, sweptStall, sweptHeadroom, sweptSomax);
  assert.ok(Number.isFinite(result.queued) && result.queued > 0, 'sweep queued is finite and positive');
  assert.ok(Number.isInteger(result.recommended) && result.recommended >= 1, 'sweep plan is a whole count');
  assert.ok(result.recommended >= result.queued, 'sweep plan covers the queue');
  assert.equal(result.effective, Math.min(result.recommended, sweptSomax), 'sweep kernel value');
  assert.equal(result.fits, result.recommended <= sweptSomax, 'sweep fit flag');
  assert.equal(result.deficit, Math.max(0, result.recommended - sweptSomax), 'sweep deficit');
  close(result.coveredSeconds, sweptSomax / sweptRate, 'sweep coverage');
  swept += 1;
}

// ---- Parsing: numbers and plain decimal strings are accepted, blanks, words,
// signed values, commas and exponent notation are refused.
assert.equal(M.parseNumber(12.5, 'bad'), 12.5, 'a number is accepted');
assert.equal(M.parseNumber(' 12.5 ', 'bad'), 12.5, 'whitespace is trimmed');
assert.equal(M.parseNumber('0.001', 'bad'), 0.001, 'a small decimal string is accepted');
const refuses = (value) => assert.throws(() => M.parseNumber(value, 'bad'),
  (error) => error.message === 'bad', 'refuses ' + JSON.stringify(value));
refuses('');
refuses('half');
refuses('-2');
refuses('1e3');
refuses('1,000');
refuses(NaN);
refuses(Infinity);

// ---- Catalog metadata.
assert.equal(record.name, 'TCP Listen Backlog Planner', 'name');
assert.equal(record.category, 'System', 'System category');
assert.equal(record.subcategory, 'Planning', 'planning subcategory');
assert.equal(record.risk, 'low', 'risk is low: planning arithmetic with no safety output');
assert.equal(record.maturity, 'draft', 'maturity is draft like the other new pages');
assert.equal(record.reviewedAt, null, 'not yet reviewed');
assert.equal(record.listed, true, 'listed');
assert.ok(/listen\(\) backlog/.test(record.description) && /somaxconn/.test(record.description),
  'description names the backlog and the kernel limit');
assert.equal(record.sources.length, 2, 'two sources');
for (const source of record.sources) {
  assert.match(source.url, /^https:\/\//, 'source has an https URL');
  assert.ok(source.title.length > 80, 'source title is specific');
}
assert.ok(record.sources.some((source) => source.url === 'https://man7.org/linux/man-pages/man2/listen.2.html'),
  'the listen(2) manual page is cited');
assert.ok(record.sources.some((source) => source.url === 'https://docs.kernel.org/networking/ip-sysctl.html'),
  'the kernel ip-sysctl documentation is cited');
assert.ok(record.method.includes('queued = rate x stall / 1000'), 'method states the queue estimate');
assert.ok(record.method.includes('B = ceil(rate x stall / 1000 x (1 + headroom / 100))'), 'method states the plan');
assert.ok(/\/proc\/sys\/net\/core\/somaxconn/.test(record.method), 'method names the somaxconn cap');
assert.ok(/tcp_max_syn_backlog/.test(record.method), 'method names the excluded SYN queue');
assert.ok(/4096/.test(record.method) && /128/.test(record.method), 'method states both somaxconn defaults');
assert.ok(/100,000/.test(record.method) && /16,777,216/.test(record.method), 'method states the ranges');
assert.ok(record.method.length > 1200, 'the method explains the formulas and limits');
assert.equal(new Set(record.tags).size, record.tags.length, 'tags are internally unique');
assert.equal(new Set(record.aliases).size, record.aliases.length, 'aliases are internally unique');
for (const alias of ['Listen Backlog Planner', 'SOMAXCONN Calculator']) {
  assert.ok(record.aliases.includes(alias), 'alias present: ' + alias);
}
assert.equal(catalog.tools.length, 2897, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2636, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'System').length, 73, 'System count');

// ---- Slug, name and aliases are unique across every record.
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

// ---- Replay every catalog test case.
const kinds = (kind) => record.testCases.filter((testCase) => testCase.kind === kind).length;
assert.equal(kinds('golden'), 5, 'five golden cases');
assert.equal(kinds('boundary'), 3, 'three boundary cases');
assert.equal(kinds('validation'), 6, 'six validation cases');
let replayed = 0;
for (const testCase of record.testCases) {
  if (testCase.kind === 'validation') {
    let thrown = null;
    try {
      M.evaluate(testCase.input);
    } catch (error) {
      thrown = error.message;
    }
    assert.equal(thrown, testCase.expectedError, testCase.name + ' refusal message');
    replayed += 1;
    continue;
  }
  const result = M.evaluate(testCase.input);
  for (const key of ['rate', 'stallMs', 'headroomPct', 'somaxconn', 'queued', 'recommended',
    'effective', 'coveredSeconds', 'fits', 'deficit']) {
    if (typeof testCase.expected[key] === 'boolean') {
      assert.equal(result[key], testCase.expected[key], testCase.name + ' ' + key);
    } else {
      close(result[key], testCase.expected[key], testCase.name + ' ' + key, 1e-9);
    }
  }
  replayed += 1;
}

// ---- Page contract: shared assets, labelled controls, no storage or network.
const markupIds = [...html.matchAll(/\sid="([^"]+)"/g)].map((match) => match[1]);
assert.equal(new Set(markupIds).size, markupIds.length, 'no duplicate element ids');
const requestedIds = [...html.matchAll(/getElementById\("([^"]+)"\)/g)].map((match) => match[1]);
assert.ok(requestedIds.length >= 8, 'the page looks up its controls');
for (const id of requestedIds) assert.ok(markupIds.includes(id), 'script looks up a missing element id: ' + id);
for (const id of ['rate', 'stall', 'headroom', 'somaxconn']) {
  assert.ok(new RegExp('<label for="' + id + '">').test(html), 'input has a label: ' + id);
}
assert.ok(/aria-live="polite"/.test(html), 'the plan is announced');
assert.ok(/role="alert"/.test(html), 'errors are announced');
assert.ok(/\/assets\/style\.css/.test(html), 'shared stylesheet');
assert.ok(/\/assets\/theme-init\.js/.test(html) && /\/assets\/app\.js/.test(html), 'shared scripts');
assert.ok(/<main>/.test(html) && /<h1>/.test(html), 'landmark and heading');
assert.ok(/min-height: 44px/.test(html), 'controls keep a touch-sized target');
assert.ok(/focus-visible/.test(html), 'keyboard focus is visible');
assert.ok(/@media \(max-width: 460px\)/.test(html), 'the layout collapses on narrow screens');
assert.ok(/overflow-wrap: anywhere/.test(html), 'long values wrap');
assert.ok(!/fetch\s*\(|XMLHttpRequest|localStorage|sessionStorage|indexedDB|sendBeacon|new Function|eval\s*\(/.test(html),
  'no network, storage or dynamic evaluation');
assert.ok(!/https?:\/\//.test(html), 'no external URLs');
assert.ok(!/<img\b|<iframe\b|@import|<link[^>]+href="(?!\/assets\/style\.css)/.test(html), 'no foreign assets');
assert.ok(!/[^\x00-\x7F]/.test(html), 'the page source stays ASCII');
assert.ok(!/\son[a-z]+="/i.test(html), 'no inline event handlers');

console.log('listen backlog planner: ' + swept + ' seeded plans, exact-slot boundary, somaxconn cap, '
  + 'monotonicity and ' + replayed + ' catalog cases replayed, page contract passes');
