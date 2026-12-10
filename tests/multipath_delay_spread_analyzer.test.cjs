/* Regression checks for the Multipath Delay Spread Analyzer.
 *
 * The expected moments below were computed independently from the definitions in
 * ITU-R P.1407-8 (first moment and second central moment of the power-delay
 * profile), never with the page's own helpers. On top of the catalog cases the
 * suite checks threshold boundaries, dB-offset invariance, the tap limit, the
 * symbol-rate verdict and the page contract.
 */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'multipath-delay-spread-analyzer';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* pdp-core:start */';
const endMarker = '/* pdp-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const coreSource = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\.|localStorage|fetch\(|XMLHttpRequest/.test(coreSource),
  'the core stays free of DOM, storage and network access');
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(coreSource + '\nmodule.exports = PdpCore;', sandbox);
const C = sandbox.module.exports;

function close(actual, expected, label, tolerance) {
  assert.ok(typeof actual === 'number' && Number.isFinite(actual), `${label}: not a finite number (${actual})`);
  assert.ok(Math.abs(actual - expected) <= tolerance, `${label}: ${actual} is not ${expected}`);
}
const delayField = (name) => /^(meanDelay|rmsDelay|delayInterval|offset|symbolPeriod)$/.test(name);
const run = (input) => C.analyse(input);

// ---- Catalog record.
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record missing');
assert.equal(record.name, 'Multipath Delay Spread Analyzer');
assert.equal(record.category, 'Communications Engineering');
assert.equal(record.subcategory, 'Estimation & calculation');
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.equal(record.reviewedAt, null);
assert.equal(record.listed, true);
assert.ok(record.tags.includes('delay-spread') && record.tags.includes('coherence-bandwidth'),
  'tags name the measured quantities');
assert.ok(record.aliases.length >= 6, 'aliases cover the search spellings');
assert.ok(record.method.length > 1200, 'method records the definitions and limits');
assert.ok(typeof record.guidance === 'string' && record.guidance.length > 60, 'guidance states the limits');
assert.equal(record.sources.length, 3, 'three sources');
for (const source of record.sources) {
  assert.match(source.url, /^https:\/\//, 'source has an https URL');
  assert.ok(source.title.length > 80, 'source title is specific');
}
assert.ok(record.sources.some((source) => source.url.includes('R-REC-P.1407-8')), 'ITU-R P.1407-8 is cited');
assert.ok(record.sources.some((source) => source.url.includes('book-cho.pdf')), 'the coherence-bandwidth equations are cited');

assert.equal(catalog.tools.length, 2863, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2602, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Communications Engineering').length, 71,
  'Communications Engineering count');

// The slug, name, aliases and tags must not collide with another record's identity.
for (const tool of catalog.tools) {
  if (tool.slug === slug) continue;
  const others = [tool.slug, tool.name, ...(tool.aliases || [])].map((value) => value.toLowerCase());
  for (const own of [slug, record.name, ...record.aliases]) {
    assert.ok(!others.includes(own.toLowerCase()), `identity collision on ${own} with ${tool.slug}`);
  }
}

// ---- Replay the catalog cases exactly.
assert.equal(record.testCases.length, 12, 'catalog case count');
for (const testCase of record.testCases) {
  if (testCase.kind === 'validation') {
    assert.throws(() => run(testCase.input),
      (error) => !!error && error.message === testCase.expectedError,
      testCase.name);
    continue;
  }
  const result = run(testCase.input);
  for (const [key, expected] of Object.entries(testCase.expected)) {
    if (expected === null) {
      assert.equal(result[key], null, `${testCase.name}: ${key}`);
    } else if (typeof expected === 'string') {
      assert.equal(result[key], expected, `${testCase.name}: ${key}`);
    } else {
      close(result[key], expected, `${testCase.name}: ${key}`, delayField(key) ? 1e-6 : 1e-3);
    }
  }
}

// ---- The definitions themselves, from first principles.
// Equal taps are symmetric about the midpoint: mean equals half the spacing and
// the r.m.s. spread equals the same half-spacing.
for (const spacing of [1, 40, 250, 1000, 6400]) {
  const result = run({ profile: `0, 0\n${spacing}, 0`, unit: 'ns', threshold: -15 });
  close(result.meanDelay, spacing / 2, `mean for ${spacing} ns spacing`, 1e-9);
  close(result.rmsDelay, spacing / 2, `rms for ${spacing} ns spacing`, 1e-9);
  close(result.coherence50, 1 / (5 * (spacing / 2) * 1e-9), `Bc50 for ${spacing} ns spacing`, 1e-3);
}

// A uniform dB offset cannot change a power-weighted moment.
const plain = run({ profile: '0, 0\n100, -10\n260, -18', unit: 'ns', threshold: -30 });
const shifted = run({ profile: '0, 20\n100, 10\n260, 2', unit: 'ns', threshold: -30 });
close(shifted.meanDelay, plain.meanDelay, 'dB offset leaves the mean alone', 1e-9);
close(shifted.rmsDelay, plain.rmsDelay, 'dB offset leaves the spread alone', 1e-9);
close(shifted.totalPowerDb, plain.totalPowerDb, 'dB offset leaves the total alone', 1e-9);

// The threshold is inclusive at its own value and excludes anything weaker.
const edge = run({ profile: '0, 0\n300, -15', unit: 'ns', threshold: -15 });
assert.equal(edge.tapsUsed, 2, 'a tap exactly at the threshold is kept');
assert.equal(edge.dropped, 0);
assert.equal(run({ profile: '0, 0\n300, -15', unit: 'ns', threshold: -12 }).tapsUsed, 1,
  'a tap weaker than the threshold is dropped');
assert.equal(run({ profile: '0, 0\n300, -9', unit: 'ns', threshold: -9 }).tapsUsed, 2);

// Delays are sorted on entry, so the order of the lines does not matter.
const shuffled = run({ profile: '240, -8\n0, 0\n410, -12\n110, -3.5', unit: 'ns', threshold: -15 });
const ordered = run({ profile: '0, 0\n110, -3.5\n240, -8\n410, -12', unit: 'ns', threshold: -15 });
close(shuffled.meanDelay, ordered.meanDelay, 'line order does not change the mean', 1e-9);
close(shuffled.rmsDelay, ordered.rmsDelay, 'line order does not change the spread', 1e-9);

// Comments and blank lines are ignored without shifting the line numbers.
const commented = run({ profile: '# indoor corridor\n\n0, 0\n110, -3.5\n# weak reflection\n', unit: 'ns', threshold: -15 });
assert.equal(commented.inputTaps, 2, 'comments and blank lines are not taps');
assert.equal(commented.tapsUsed, 2);
assert.equal(commented.dropped, 0);

// ---- The symbol-rate verdict.
const selective = run({ profile: '0, 0\n1000, 0', unit: 'ns', threshold: -15, symbolRate: 20 });
assert.equal(selective.verdict, 'selective');
close(selective.symbolPeriod, 50, 'symbol period at 20 Msymbol/s', 1e-9);
const flat = run({ profile: '0, 0\n10, -3', unit: 'ns', threshold: -15, symbolRate: 20 });
assert.equal(flat.verdict, 'flat', 'a 4.7 ns spread against a 50 ns symbol is flat-like');
assert.equal(run({ profile: '0, 0', unit: 'ns', threshold: -15, symbolRate: 20 }).verdict, 'flat');
assert.equal(run({ profile: '0, 0', unit: 'ns', threshold: -15 }).verdict, null, 'no symbol rate, no verdict');
assert.equal(run({ profile: '0, 0', unit: 'ns', threshold: -15, symbolRate: '' }).symbolPeriod, null,
  'a blank symbol rate is treated as absent');

// ---- Refusals beyond the catalog cases.
const sixtyFive = Array.from({ length: 65 }, (_, index) => `${index * 10}, -20`).join('\n');
assert.throws(() => run({ profile: sixtyFive, unit: 'ns', threshold: -15 }), /limited to 64 taps/);
const sixtyFour = Array.from({ length: 64 }, (_, index) => `${index * 10}, -20`).join('\n');
assert.equal(run({ profile: sixtyFour, unit: 'ns', threshold: -15 }).tapsUsed, 64, '64 taps are accepted');
assert.throws(() => run({ profile: '   ', unit: 'ns', threshold: -15 }), /at least one power-delay tap/);
assert.throws(() => run({ profile: '0, abc', unit: 'ns', threshold: -15 }), /The level on line 1 is not a number/);
assert.throws(() => run({ profile: '0, 0', unit: 'ns', threshold: -7 }), /tap threshold from the list/);
assert.throws(() => run({ profile: '0, 0', unit: 'ns', threshold: -15, symbolRate: 0 }), /greater than zero/);
assert.throws(() => run({ profile: '0, 0', unit: 'ns', threshold: -15, symbolRate: -5 }), /greater than zero/);
assert.throws(() => run({ profile: '0, 500', unit: 'ns', threshold: -15 }), /outside -200 to 200 dB/);
assert.throws(() => run({ profile: '0, 0'.repeat(1500), unit: 'ns', threshold: -15 }), /longer than 4,000 characters/);

// ---- Page contract.
for (const id of ['pdp-form', 'pdp-profile', 'pdp-unit', 'pdp-threshold', 'pdp-symbol', 'pdp-run',
  'pdp-err', 'pdp-out', 'pdp-big', 'pdp-sub', 'pdp-rows', 'pdp-warn']) {
  assert.ok(html.includes(`id="${id}"`), `page has #${id}`);
}
assert.ok(!/<link[^>]+href="(?!\/assets\/)/.test(html), 'stylesheets load only from /assets');
assert.ok(!/<script[^>]+src="(?!\/assets\/)/.test(html), 'scripts load only from /assets');
assert.ok(html.includes('aria-live="polite"'), 'the result region announces changes');
assert.ok(html.includes('novalidate'), 'the page validates in its own code');

console.log(`${slug}: ${record.testCases.length} catalog cases, the moment definitions and the page contract verified`);
