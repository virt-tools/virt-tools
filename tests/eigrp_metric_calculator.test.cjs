/* EIGRP metric calculator: an independent path model of RFC 7868 section
   5.6.1, a grid sweep with the formula's invariants, the refusals, the
   catalog cases, the uniqueness guards and the page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'eigrp-metric-calculator';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record exists');

const startMarker = '/* eigrp-metric-core:start */';
const endMarker = '/* eigrp-metric-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(core), 'the core stays free of DOM access');
const sandbox = { Math, Number, String, Object, JSON, RegExp, Array, Error, module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = EigrpMetricCore;', sandbox);
const C = sandbox.module.exports;

const plain = (value) => JSON.parse(JSON.stringify(value));
const run = (input) => plain(C.analyze(input));
const failure = (input) => {
  try { run(input); } catch (error) { return error.message; }
  return null;
};
const pick = (object, dotted) => dotted.split('.').reduce((value, key) => (value == null ? value : value[key]), object);
const input = (bw, delayUs, load = 1, rel = 255, k = [1, 0, 1, 0, 0]) => ({
  bwKbps: String(bw), delayUs: String(delayUs), load: String(load), reliability: String(rel),
  k1: String(k[0]), k2: String(k[1]), k3: String(k[2]), k4: String(k[3]), k5: String(k[4]),
});

// ---- Exported contract.
assert.deepEqual(Object.keys(C).sort(),
  ['DEFAULTS', 'LIMITS', 'MESSAGES', 'SAMPLE', 'analyze', 'formatFactor', 'formatInt',
    'parseBandwidth', 'parseDelay', 'parseK', 'parseLoad', 'parseReliability']);
assert.equal(C.DEFAULTS.bwKbps, 10000);
assert.equal(C.DEFAULTS.delayUs, 1000);
assert.deepEqual([C.DEFAULTS.k1, C.DEFAULTS.k2, C.DEFAULTS.k3, C.DEFAULTS.k4, C.DEFAULTS.k5],
  [1, 0, 1, 0, 0]);
assert.equal(C.LIMITS.base, 10000000);
assert.equal(C.LIMITS.scale, 256);

// ---- An independent model written from the RFC prose rather than the page.
// A path is a list of links, each with a bandwidth and a delay. The vector
// metric keeps the minimum bandwidth and the sum of the delays; the classic
// composite is 256 times the weighted sum of that bandwidth term (10^7 over
// the kbps, truncated) and the delay term (tens of microseconds), with the
// K2 load quotient and the K5 reliability quotient applied afterwards.
function model(links, load = 1, rel = 255, k = [1, 0, 1, 0, 0]) {
  const bandwidth = Math.min(...links.map((link) => link[0]));
  const delayTens = links.reduce((total, link) => total + link[1], 0);
  const bwTerm = Math.trunc(10000000 / bandwidth);
  const loadTerm = k[1] === 0 ? 0 : Math.trunc((k[1] * bwTerm) / (256 - load));
  const scaled = 256 * (k[0] * bwTerm + loadTerm + k[2] * delayTens);
  return {
    bandwidthTerm: bwTerm,
    delayTerm: delayTens,
    loadTerm,
    metric: k[4] === 0 ? scaled : Math.trunc((scaled * k[4]) / (rel + k[3])),
  };
}

// ---- Grid sweep: paths of one to four links, several weights, load and
// reliability values, and the terms RFC 7868 publishes.
const BANDWIDTHS = [1, 56, 64, 1544, 10000, 100000, 1000000, 40000000];
const DELAYS = [0, 10, 1000, 20000, 1005];
const WEIGHTS = [[1, 0, 1, 0, 0], [1, 1, 1, 0, 0], [1, 0, 1, 0, 1], [2, 0, 3, 1, 2], [0, 0, 1, 0, 0]];
let sweep = 0;
for (const bw of BANDWIDTHS) {
  for (const delayUs of DELAYS) {
    for (const k of WEIGHTS) {
      for (const load of [1, 128, 255]) {
        for (const rel of [1, 229, 255]) {
          const links = [[bw, 0], [bw * 4, Math.floor(delayUs / 10)], [bw * 100, 0]];
          const expected = model(links, load, rel, k);
          const actual = run(input(bw, delayUs, load, rel, k));
          const where = `bw=${bw} delay=${delayUs} load=${load} rel=${rel} k=${k.join(',')}`;
          assert.equal(actual.bandwidthTerm, expected.bandwidthTerm, 'bandwidth term ' + where);
          assert.equal(actual.delayTerm, expected.delayTerm, 'delay term ' + where);
          assert.equal(actual.loadTerm, expected.loadTerm, 'load term ' + where);
          assert.equal(actual.metric, expected.metric, 'metric ' + where);
          assert.equal(actual.fitsField, expected.metric < 4294967295, 'field check ' + where);
          // Invariants the formula implies, stated on the result itself.
          assert.ok(actual.metric >= 0, 'metric is non-negative ' + where);
          if (k[1] === 0) assert.equal(actual.loadTerm, 0, 'load only enters through K2 ' + where);
          if (k[4] === 0) {
            const other = run(input(bw, delayUs, load, 1, k));
            assert.equal(actual.metric, other.metric, 'a K5 of 0 ignores reliability ' + where);
          }
          sweep += 1;
        }
      }
    }
  }
}
assert.ok(sweep >= 600, 'the sweep is broad: ' + sweep);

// ---- Monotonicity: a slower link never lowers the metric, extra delay
// never lowers it, and a K5 of 0 ignores both reliability and K4.
let previous = -1;
for (const bw of [40000000, 1000000, 100000, 1544, 64, 1]) {
  const value = run(input(bw, 1000)).metric;
  assert.ok(value >= previous, 'the metric rises as the link slows at ' + bw);
  previous = value;
}
previous = -1;
for (const delayUs of [0, 10, 1000, 1005, 20000, 4294967295]) {
  const value = run(input(10000, delayUs)).metric;
  assert.ok(value >= previous, 'the metric rises with delay at ' + delayUs);
  previous = value;
}
for (const rel of [1, 128, 229, 255]) {
  assert.equal(run(input(10000, 1000, 1, rel)).metric, 281600, 'K5 0 ignores reliability ' + rel);
}

// ---- Published anchors from RFC 7868 section 5.6.1.
const ethernet = run(input(10000, 1000));
assert.equal(ethernet.bandwidthTerm, 1000, '10 Mbps gives 10^7/10000');
assert.equal(ethernet.delayTerm, 100, '1 ms is 100 tens of microseconds');
assert.equal(ethernet.metric, 281600, 'the RFC Ethernet metric');
assert.equal(C.formatInt(281600), '281,600');
assert.equal(C.formatInt(0), '0');
assert.equal(C.formatInt(112511162624), '112,511,162,624');
assert.equal(C.formatFactor(1, 256), '0.0039');
assert.equal(C.formatFactor(1, 2), '0.5');
assert.equal(C.formatFactor(1, 1), '1');

// ---- The default metric is 256 times the two terms; a non-default K1
// weights the bandwidth term alone, and K3 the delay term alone.
for (const [bw, delayUs] of [[10000, 1000], [1544, 20000], [100000000, 0]]) {
  const data = run(input(bw, delayUs));
  assert.equal(data.metric, 256 * (data.bandwidthTerm + data.delayTerm), 'default weights at ' + bw);
  const bwOnly = run(input(bw, delayUs, 1, 255, [3, 0, 0, 0, 0]));
  assert.equal(bwOnly.metric, 256 * 3 * data.bandwidthTerm, 'K1 weights bandwidth at ' + bw);
  const delayOnly = run(input(bw, delayUs, 1, 255, [0, 0, 2, 0, 0]));
  assert.equal(delayOnly.metric, 256 * 2 * data.delayTerm, 'K3 weights delay at ' + bw);
}

// ---- Notes: truncation, the zero bandwidth term, K2 and K5, the field.
const truncated = run(input(10000, 1005));
assert.equal(truncated.delayTerm, 100);
assert.ok(truncated.notes.some((note) => note.level === 'warn' && /truncated to whole tens/.test(note.text)));
const fast = run(input(40000000, 1000));
assert.equal(fast.bandwidthTerm, 0);
assert.ok(fast.notes.some((note) => /10 Gbps the bandwidth term truncates to zero/.test(note.text)));
const loaded = run(input(10000, 1000, 128, 255, [1, 1, 1, 0, 0]));
assert.ok(loaded.notes.some((note) => /K2 puts load in the metric/.test(note.text)));
assert.ok(loaded.notes.some((note) => /not the default weights/.test(note.text)));
const reliable = run(input(10000, 1000, 1, 229, [1, 0, 1, 0, 1]));
assert.ok(reliable.notes.some((note) => /non-zero K5 scales every path/.test(note.text)));
const overflow = run(input(1, 4294967295));
assert.equal(overflow.fitsField, false);
assert.ok(overflow.notes.some((note) => /no longer fits the 32-bit metric field/.test(note.text)));
assert.equal(run(input(10000, 1000)).notes.filter((note) => note.level === 'warn').length, 0,
  'the defaults are clean');
assert.ok(ethernet.notes.some((note) => /MTU travels in the metric vector/.test(note.text)));

// ---- Refusals.
assert.equal(failure(input('', 1000)), C.MESSAGES.empty);
assert.equal(failure(input(0, 1000)), C.MESSAGES.badBandwidth);
assert.equal(failure(input('10,000', 1000)), C.MESSAGES.badInteger);
assert.equal(failure(input(10000, 4294967296)), C.MESSAGES.badDelay);
assert.equal(failure(input(10000, -10)), C.MESSAGES.badInteger);
assert.equal(failure(input(10000, 1000, 0)), C.MESSAGES.badLoad);
assert.equal(failure(input(10000, 1000, 256)), C.MESSAGES.badLoad);
assert.equal(failure(input(10000, 1000, 1, 0)), C.MESSAGES.badReliability);
assert.equal(failure(input(10000, 1000, 1, 256)), C.MESSAGES.badReliability);
assert.equal(failure(input(10000, 1000, 1, 255, [1, 0, 1, 0, 256])), C.MESSAGES.badK);
assert.equal(failure(input(10000, 1000, 1, 255, [0, 0, 0, 0, 0])), C.MESSAGES.zeroK);

// ---- Catalog cases.
assert.equal(record.testCases.length, 20, 'the record ships twenty cases');
let counts = { golden: 0, boundary: 0, validation: 0 };
let checked = 0;
for (const testCase of record.testCases) {
  counts[testCase.kind] += 1;
  const message = failure(testCase.input);
  if (testCase.expectedError) {
    assert.equal(message, testCase.expectedError, testCase.name);
    continue;
  }
  assert.equal(message, null, testCase.name + ' should compute: ' + message);
  const result = run(testCase.input);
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

// ---- Counts the release ships.
assert.equal(catalog.tools.length, 2912, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2650, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'IT & Networking').length, 74,
  'IT & Networking count');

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
for (const concept of ['eigrp', 'igrp', 'composite metric']) {
  const clash = others.filter((tool) => (tool.slug + ' ' + tool.name + ' ' + (tool.aliases || []).join(' '))
    .toLowerCase().indexOf(concept) > -1);
  assert.ok(clash.length === 0, 'concept already present: ' + concept + ' -> ' + clash.map((t) => t.slug));
}

// ---- The record is complete and conservative.
assert.equal(record.category, 'IT & Networking');
assert.equal(record.subcategory, 'Estimation & calculation');
assert.equal(record.listed, true);
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.ok(record.guidance && /wide metric/.test(record.guidance), 'the guidance names the limit');
assert.ok(record.method && record.method.length > 400, 'the method is documented');
assert.ok(!('testCaseCount' in record), 'testCaseCount belongs to tool-meta');
assert.ok(record.sources.length >= 1 && record.sources.every((source) => /^https:\/\//.test(source.url)),
  'the source is cited with an absolute https URL');

// ---- Page contract: shared assets, labelled controls, no storage or network.
const markupIds = [...html.matchAll(/\sid="([^"]+)"/g)].map((match) => match[1]);
assert.equal(new Set(markupIds).size, markupIds.length, 'no duplicate element ids');
const requestedIds = [...html.matchAll(/getElementById\(['"]([^'"]+)['"]\)/g)].map((match) => match[1]);
assert.ok(requestedIds.length >= 10, 'the page looks up its controls');
for (const id of requestedIds) assert.ok(markupIds.includes(id), 'script looks up a missing element id: ' + id);
for (const field of ['in-bw', 'in-delay', 'in-load', 'in-reliability', 'in-k1', 'in-k2', 'in-k3', 'in-k4', 'in-k5']) {
  assert.ok(new RegExp(`<label for="${field}"`).test(html), 'labelled control: ' + field);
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
assert.ok(!/fetch\s*\(|XMLHttpRequest|localStorage|sessionStorage|indexedDB|sendBeacon|new Function|eval\s*\(/.test(html),
  'no network, storage or dynamic evaluation');
assert.ok(!/https?:\/\//.test(html), 'no external URLs');
assert.ok(!/<img\b|<iframe\b|@import/.test(html), 'no foreign assets');
assert.ok(!/[^\x00-\x7F]/.test(html), 'the page source stays ASCII');

console.log('eigrp metric calculator: ' + record.testCases.length + ' catalog cases ('
  + counts.golden + ' golden, ' + counts.boundary + ' boundary, ' + counts.validation + ' validation), '
  + checked + ' replayed fields, ' + sweep + ' grid points and the RFC anchors pass');
