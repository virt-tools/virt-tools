/* Regression checks for the PSI Stall Decoder: the /proc/pressure line format,
   the some/full semantics, the 10/60/300-second averages, the microsecond
   totals, the since-boot share and per-day figures, the refusals and the page
   contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'psi-stall-decoder';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* psi-stall-core:start */';
const endMarker = '/* psi-stall-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const coreSource = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\.|localStorage|sessionStorage|fetch\(|XMLHttpRequest/.test(coreSource),
  'the core stays free of DOM, storage and network access');
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(coreSource + '\nmodule.exports = PSIStallCore;', sandbox);
const C = sandbox.module.exports;

const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record missing');
assert.equal(record.name, 'PSI Stall Decoder');
assert.equal(record.category, 'System');
assert.equal(record.subcategory, 'Reference');
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.equal(record.reviewedAt, null);
assert.equal(record.listed, true);
for (const tag of ['system', 'linux', 'pressure', 'psi', 'stall', 'procfs', 'monitoring', 'latency', 'troubleshooting', 'reference']) {
  assert.ok(record.tags.includes(tag), `tag ${tag}`);
}
assert.ok(record.aliases.length >= 8, 'aliases cover the search spellings');
assert.ok(record.method.length > 700, 'method records the format and the derived figures');
assert.equal(record.sources.length, 1, 'one kernel documentation source');
assert.match(record.sources[0].url, /^https:\/\/docs\.kernel\.org\/accounting\/psi\.html$/, 'source URL');

assert.equal(catalog.tools.length, 2826, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2565, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'System').length, 70, 'System count');
assert.equal(catalog.tools.filter((tool) => tool.slug === slug).length, 1, 'the slug appears once');

// The slug, name and aliases must not be shared with another record.
for (const tool of catalog.tools) {
  if (tool.slug === slug) continue;
  const others = [tool.slug, tool.name, ...(tool.aliases || [])].map((value) => value.toLowerCase());
  for (const value of [record.slug, record.name, ...record.aliases]) {
    assert.ok(!others.includes(value.toLowerCase()), `"${value}" collides with ${tool.slug}`);
  }
}

// ---- Every published catalog case replays through the shipped core.
const kinds = { golden: 0, boundary: 0, validation: 0 };
const buildFailure = (input) => {
  try {
    C.decode(input);
  } catch (error) {
    return error.message;
  }
  return null;
};
const near = (got, want) => Math.abs(got - want) <= 1e-9 * Math.max(1, Math.abs(want));
for (const testCase of record.testCases) {
  kinds[testCase.kind] += 1;
  if (testCase.kind === 'validation') {
    assert.equal(buildFailure(testCase.input), testCase.expectedError, `${testCase.name}: refusal text`);
    continue;
  }
  const result = C.decode(testCase.input);
  for (const [key, expected] of Object.entries(testCase.expected)) {
    if (typeof expected === 'number') {
      assert.ok(near(result[key], expected), `${testCase.name}: ${key} was ${result[key]}, wanted ${expected}`);
    } else {
      assert.equal(result[key], expected, `${testCase.name}: ${key}`);
    }
  }
}
assert.equal(kinds.golden, 8, 'eight golden cases');
assert.equal(kinds.boundary, 7, 'seven boundary cases');
assert.equal(kinds.validation, 9, 'nine validation cases');
assert.equal(record.testCases.length, 24, 'twenty-four catalog cases');

// ---- The default sample's derived figures.
const def = C.decode({ psi: C.DEFAULT_PSI, uptime: '3600', resource: 'memory' });
assert.equal(def.headline, '3.40 % stalled');
assert.equal(def.someMean, 3.3);
assert.equal(def.somePerDay, 2851.2);
assert.equal(def.fullShare, 33.3);
assert.equal(def.someTotalText, '1 min 59 s');
assert.deepEqual(Array.from(def.rows, (row) => row.kind), ['some', 'full'], 'the some line is shown first');

// ---- Duration formatting across every unit boundary.
assert.equal(C.formatDuration(1), '1 µs');
assert.equal(C.formatDuration(999), '999 µs');
assert.equal(C.formatDuration(1000), '1.00 ms');
assert.equal(C.formatDuration(999999), '1000.00 ms');
assert.equal(C.formatDuration(1000000), '1.00 s');
assert.equal(C.formatDuration(60000000), '1 min');
assert.equal(C.formatDuration(3600000000), '1 h');
assert.equal(C.formatDuration(86400000000), '1 d');

// ---- Reordered input still lists some before full.
const shuffled = C.decode({
  psi: 'full total=2000000 avg300=0.30 avg10=0.00 avg60=0.10\nsome avg10=1.00 avg60=1.00 avg300=1.00 total=10000000',
  uptime: '3600',
  resource: 'io'
});
assert.equal(shuffled.rows[0].kind, 'some');
assert.equal(shuffled.rows[1].kind, 'full');
assert.equal(shuffled.fullShare, 20);
assert.equal(shuffled.headlineKind, 'some');

// ---- Without uptime the derived share is omitted but the full share survives.
const noUptime = C.decode({
  psi: 'some avg10=1.00 avg60=1.00 avg300=1.00 total=1000000\nfull avg10=0.50 avg60=0.50 avg300=0.50 total=500000',
  uptime: '',
  resource: 'memory'
});
assert.equal(noUptime.someMean, null);
assert.equal(noUptime.somePerDay, null);
assert.equal(noUptime.fullShare, 50);
assert.ok(noUptime.notes.some((note) => note.includes('uptime')), 'the page mentions the uptime');

// ---- The page contract: labelled controls, no external assets and no network.
assert.match(html, /<form id="psi-form" novalidate>/, 'form');
assert.match(html, /<label class="f" for="psi-input">/, 'textarea label');
assert.match(html, /<label class="f" for="uptime">/, 'uptime label');
assert.match(html, /<select id="resource"/, 'resource select');
assert.match(html, /<option value="memory" selected>Memory<\/option>/, 'memory is the default resource');
assert.match(html, /<button type="submit" class="primary" id="submit">/, 'submit button');
assert.match(html, /aria-live="polite"/, 'live result region');
assert.ok(!/\bsrc="https?:/.test(html), 'no external script');
assert.ok(!/\bhref="https?:/.test(html), 'no external link');
assert.ok(!/fetch\(|XMLHttpRequest|WebSocket/.test(html), 'no network calls');

// ---- Every element id the page script reads exists in the markup.
const ids = new Set(Array.from(html.matchAll(/id="([^"]+)"/g), (match) => match[1]));
for (const match of html.matchAll(/getElementById\("([^"]+)"\)/g)) {
  assert.ok(ids.has(match[1]), `missing element #${match[1]}`);
}
