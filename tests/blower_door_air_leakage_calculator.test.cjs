/* Blower door leakage: replay every catalog case through the page's own parser and
   core, recompute the ACH50 indices and programme limits independently from the
   definitions, and pin the page and catalog contracts. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'blower-door-air-leakage-calculator';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* blowerdoor-core:start */';
const endMarker = '/* blowerdoor-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const coreSource = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\.|localStorage|sessionStorage|fetch\(|XMLHttpRequest/.test(coreSource),
  'the core stays free of DOM, storage and network access');
assert.ok(!/https?:\/\//.test(html), 'the page loads no external resource');
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(coreSource + '\nmodule.exports = BlowerDoorCore;', sandbox);
const C = sandbox.module.exports;

const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record missing');
assert.equal(record.name, 'Blower Door Air Leakage Calculator');
assert.equal(record.category, 'Home Systems');
assert.equal(record.subcategory, 'Estimation & calculation');
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.equal(record.reviewedAt, null);
assert.equal(record.listed, true);
assert.ok(record.tags.includes('blower-door') && record.tags.includes('ach50'), 'tags name the method');
assert.ok(record.aliases.length >= 12, 'aliases cover the search spellings');
assert.ok(record.method.length > 1200, 'method records the arithmetic');
assert.ok(typeof record.guidance === 'string' && record.guidance.length > 80, 'guidance states the limits');
assert.equal(record.sources.length, 3, 'three references are cited');
assert.equal(record.sources[0].url, 'https://basc.pnnl.gov/resource-guides/enclosure-leakage-test');
assert.equal(record.sources[1].url,
  'https://www.energystar.gov/sites/default/files/2025-04/National%20Rater%20Field%20Checklist_Rev%2014.pdf');
assert.equal(record.sources[2].url,
  'https://floridabuilding.org/fbc/commission/FBC_1018/Energy_TAC/BLDG-75-DRAFT-Info-Guide-w-Comment-Changes-Final.pdf');
for (const source of record.sources) assert.match(source.url, /^https:\/\//, 'every source is an https URL');

assert.equal(catalog.tools.length, 2912, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2650, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Home Systems').length, 74, 'Home Systems count');

// The slug, name and aliases must not be shared with another record.
for (const tool of catalog.tools) {
  if (tool.slug === slug) continue;
  const others = [tool.slug, tool.name, ...(tool.aliases || [])].map((value) => value.toLowerCase());
  for (const value of [record.slug, record.name, ...record.aliases]) {
    assert.ok(!others.includes(value.toLowerCase()), `"${value}" collides with ${tool.slug}`);
  }
}

const failure = (input) => {
  try { C.analyze(input); } catch (error) { return error.message; }
  return null;
};

// ---- Catalog cases: expected display values, boundaries and refusals.
const kinds = { golden: 0, boundary: 0, validation: 0 };
const NUMERIC = new Set(['ach50', 'cfm', 'holeIn2', 'cfmPerFloorArea', 'cfmPerEnclosureArea', 'allowedCfm',
  'excessCfm', 'reductionShare', 'altLimitCfm']);
for (const testCase of record.testCases) {
  kinds[testCase.kind] = (kinds[testCase.kind] || 0) + 1;
  if (testCase.kind === 'validation') {
    const message = failure(testCase.input);
    assert.ok(message, `${testCase.name}: expected a refusal`);
    assert.equal(message, testCase.expectedError, `${testCase.name}: refusal message`);
    continue;
  }
  const result = C.analyze(testCase.input);
  for (const [key, expected] of Object.entries(testCase.expected)) {
    if (expected === null) {
      assert.equal(result[key], null, `${testCase.name}: ${key} stays empty`);
    } else if (NUMERIC.has(key)) {
      assert.equal(C.round(result[key], 4), expected, `${testCase.name}: ${key}`);
    } else {
      assert.equal(result[key], expected, `${testCase.name}: ${key}`);
    }
  }
}
assert.equal(kinds.golden, 8, 'eight golden cases');
assert.equal(kinds.boundary, 8, 'eight boundary cases');
assert.equal(kinds.validation, 12, 'twelve validation cases');
assert.equal(record.testCases.length, 28, 'twenty-eight catalog cases');

// ---- The arithmetic, written out independently of the page.
const M3H_PER_CFM = 1.69901079552;
const FT3_PER_M3 = 35.314666721487;
const FT2_PER_M2 = 10.763910416710;
const LIMITS = { 'es-33': 3.5, 'es-33-pre2027': 4.0, 'es-ca-pre2027': 4.5, 'es-32': 4.0, 'es-older': 4.5, none: null };
const round = (value, places) => Math.round(value * 10 ** places) / 10 ** places;

function independent(input) {
  const metric = input.units === 'metric';
  const cfm = metric ? Number(input.flow) / M3H_PER_CFM : Number(input.flow);
  const ft3 = metric ? Number(input.volume) * FT3_PER_M3 : Number(input.volume);
  const floor = String(input.floorArea || '').trim() === '' ? null
    : (metric ? Number(input.floorArea) * FT2_PER_M2 : Number(input.floorArea));
  const enclosure = String(input.enclosure || '').trim() === '' ? null
    : (metric ? Number(input.enclosure) * FT2_PER_M2 : Number(input.enclosure));
  const ach50 = (cfm * 60) / ft3;
  const limit = LIMITS[input.limit || 'es-33'];
  const allowed = limit === null ? null : (limit * ft3) / 60;
  const pass = allowed === null ? null : cfm <= allowed + 1e-9;
  const excess = pass === null ? null : Math.max(0, cfm - allowed);
  return {
    ach50, cfm, ft3, floor, enclosure, allowed, pass, excess,
    share: pass === null || excess === 0 ? (pass === null ? null : 0) : (excess / cfm) * 100,
    hole: cfm * 0.13,
    altLimit: enclosure === null ? null : 0.3 * enclosure
  };
}

for (const testCase of record.testCases) {
  if (testCase.kind === 'validation') continue;
  const input = testCase.input;
  const result = C.analyze(input);
  const ref = independent(input);
  assert.equal(round(result.ach50, 4), round(ref.ach50, 4), `${testCase.name}: ACH50`);
  assert.equal(round(result.holeIn2, 4), round(ref.hole, 4), `${testCase.name}: equivalent hole`);
  assert.equal(result.pass, ref.pass, `${testCase.name}: verdict`);
  if (ref.allowed !== null) {
    assert.equal(round(result.allowedCfm, 4), round(ref.allowed, 4), `${testCase.name}: compliant flow`);
    assert.equal(round(result.excessCfm, 4), round(ref.excess, 4), `${testCase.name}: excess`);
    assert.equal(round(result.reductionShare, 4), round(ref.share, 4), `${testCase.name}: reduction share`);
  } else {
    assert.equal(result.allowedCfm, null, `${testCase.name}: no limit`);
  }
  if (ref.floor === null) {
    assert.equal(result.cfmPerFloorArea, null, `${testCase.name}: no per-floor row`);
  } else {
    assert.equal(round(result.cfmPerFloorArea, 4), round(ref.cfm / ref.floor, 4), `${testCase.name}: per floor area`);
  }
  if (ref.enclosure === null) {
    assert.equal(result.cfmPerEnclosureArea, null, `${testCase.name}: no per-enclosure row`);
  } else {
    assert.equal(round(result.cfmPerEnclosureArea, 4), round(ref.cfm / ref.enclosure, 4), `${testCase.name}: per enclosure area`);
    assert.equal(round(result.altLimitCfm, 4), round(ref.altLimit, 4), `${testCase.name}: boundary-area limit`);
  }
}

// ---- Metric entry equals the US entry for the same physical test.
const us = C.analyze({ flow: '1600', volume: '16000', floorArea: '2000', enclosure: '4100', units: 'us', limit: 'es-33' });
const metric = C.analyze({
  flow: String(1600 * M3H_PER_CFM), volume: String(16000 / FT3_PER_M3),
  floorArea: String(2000 / FT2_PER_M2), enclosure: String(4100 / FT2_PER_M2),
  units: 'metric', limit: 'es-33'
});
assert.equal(round(metric.ach50, 9), round(us.ach50, 9), 'ACH50 is unit invariant');
assert.equal(round(metric.allowedCfm, 6), round(us.allowedCfm, 6), 'the limit is unit invariant');
assert.equal(round(metric.holeCm2, 4), round(us.holeCm2, 4), 'the hole size is unit invariant');
assert.ok(Math.abs(metric.holeCm2 - metric.holeIn2 * 6.4516) < 1e-9, 'the hole conversion uses 6.4516 cm2 per in2');

// ---- Doubling the leakage doubles the index and leaves the limit alone.
const single = C.analyze({ flow: '800', volume: '16000', limit: 'es-33' });
const doubled = C.analyze({ flow: '1600', volume: '16000', limit: 'es-33' });
assert.equal(round(doubled.ach50, 6), round(single.ach50 * 2, 6), 'ACH50 doubles');
assert.equal(round(doubled.allowedCfm, 6), round(single.allowedCfm, 6), 'the limit does not move');
assert.equal(round(doubled.holeIn2, 6), round(single.holeIn2 * 2, 6), 'the hole size doubles');

// ---- Equality at the limit counts as within; a real excess does not.
const atLimit = C.analyze({ flow: String(3.5 * 16000 / 60), volume: '16000', limit: 'es-33' });
assert.equal(atLimit.pass, true, 'a tie is within');
assert.equal(atLimit.excessCfm, 0, 'a tie has no excess');
const noise = C.analyze({ flow: String(3.5 * 16000 / 60 + 1e-10), volume: '16000', limit: 'es-33' });
assert.equal(noise.pass, true, 'floating-point noise stays within');
const over = C.analyze({ flow: String(3.5 * 16000 / 60 + 1e-6), volume: '16000', limit: 'es-33' });
assert.equal(over.pass, false, 'a real excess is above');

// ---- The equivalent hole factor and the boundary-area limit are the published ones.
assert.equal(C.HOLE_IN2_PER_CFM, 0.13, '0.13 sq in per CFM50');
assert.equal(C.ALT_CFM_PER_FT2, 0.3, '0.30 CFM50 per sq ft');
assert.equal(C.analyze({ flow: '1940', volume: '18600', limit: 'none' }).holeIn2, 1940 * 0.13);

// ---- The unit switch round-trips to the same numbers.
const converted = C.convertFields({ flow: '1600', volume: '16000', floorArea: '2000', enclosure: '4100' }, 'us', 'metric');
assert.equal(converted.flow, '2718.417273');
assert.equal(converted.volume, '453.069545');
const back = C.convertFields(converted, 'metric', 'us');
assert.equal(back.flow, '1600');
assert.equal(back.volume, '16000');
assert.equal(back.floorArea, '2000');
assert.equal(back.enclosure, '4100');
assert.equal(C.convertFields({ flow: '1600', volume: '16000', floorArea: '', enclosure: '' }, 'us', 'metric').floorArea, '');

// ---- Grouping commas and scientific notation are accepted.
const grouped = C.analyze({ flow: '1,600', volume: '1.6e4', floorArea: '2 000' });
assert.equal(grouped.ach50, 6);
assert.equal(grouped.cfmPerFloorArea, 0.8);

// ---- A reading above 20 ACH50 carries the setup warning flag.
assert.equal(C.analyze({ flow: '5000', volume: '12000' }).tooLeaky, true);
assert.equal(C.analyze({ flow: '4000', volume: '12000' }).tooLeaky, false);

// ---- Page contract: labels, live regions, one action, no inline handlers.
for (const id of ['bd-form', 'flow', 'volume', 'floor-area', 'enclosure', 'units', 'limit', 'alt',
  'error', 'results', 'summary', 'summary-sub', 'rows', 'verdict-block', 'verdict-title',
  'verdict-text', 'alt-block', 'alt-title', 'alt-text', 'warn', 'reset']) {
  assert.ok(html.includes(`id="${id}"`), `missing #${id}`);
}
for (const id of ['flow', 'volume', 'floor-area', 'enclosure', 'units', 'limit', 'alt']) {
  assert.ok(new RegExp(`<label[^>]*for="${id}"`).test(html), `missing label for ${id}`);
}
assert.match(html, /role="alert"/);
assert.match(html, /aria-live="polite"/);
assert.match(html, /min-height:44px/);
assert.ok(!/on(click|input|change)=/.test(html), 'no inline event handlers');
assert.ok(html.includes('<script src="/assets/app.js"></script>'), 'shared header script is loaded');
assert.ok(html.includes('<div id="site-header"></div>'), 'shared header mount is present');

console.log('blower door air leakage calculator: all checks passed');
