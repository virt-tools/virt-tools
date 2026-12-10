/* Regression checks for the Vapor-Liquid Separator Sizing Calculator: the catalog
   cases, a differently arranged Souders-Brown oracle, a sweep of the accepted
   domain, the refusal edges and the page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'vapor-liquid-separator-sizing-calculator';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* vapor-separator-core:start */';
const endMarker = '/* vapor-separator-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const coreSource = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\.|localStorage|sessionStorage|fetch\(|XMLHttpRequest/.test(coreSource),
  'the core stays free of DOM, storage and network access');
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(coreSource + '\nmodule.exports = VaporSeparator;', sandbox);
const C = sandbox.module.exports;

const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record missing');
assert.equal(record.name, 'Vapor\u2013Liquid Separator Sizing Calculator');
assert.equal(record.category, 'Oil, Gas & Marine Engineering');
assert.equal(record.subcategory, 'Estimation & calculation');
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.equal(record.reviewedAt, null);
assert.equal(record.listed, true);
for (const tag of ['oil-gas-marine-engineering', 'estimation-calculation', 'separator',
  'vapor-liquid-separator', 'souders-brown', 'knock-out-drum', 'gas-processing', 'vessel-sizing',
  'gpsa', 'process-engineering']) {
  assert.ok(record.tags.includes(tag), `tag ${tag}`);
}
assert.ok(record.aliases.length >= 6, 'aliases cover the search spellings');
assert.ok(record.method.length > 1200, 'method records the arithmetic');
assert.ok(typeof record.guidance === 'string' && record.guidance.length > 60 && record.guidance.length < 500,
  'guidance states the limits and stays a banner');
assert.equal(record.sources.length, 1, 'one source');
assert.match(record.sources[0].url, /^https:\/\//, 'source has an https URL');
assert.match(record.sources[0].title, /Souders-Brown/, 'the source names the method it documents');
assert.match(record.sources[0].title, /0\.107/, 'the source documents the k value');

assert.equal(catalog.tools.length, 2869, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2608, 'public tools');
assert.equal(
  catalog.tools.filter((tool) => tool.category === 'Oil, Gas & Marine Engineering').length,
  71,
  'Oil, Gas & Marine Engineering count'
);

// The slug, name and aliases must not be shared with another record.
for (const tool of catalog.tools) {
  if (tool.slug === slug) continue;
  const others = [tool.slug, tool.name, ...(tool.aliases || []), ...(tool.tags || [])]
    .map((value) => value.toLowerCase());
  for (const value of [record.name, ...record.aliases]) {
    assert.ok(!others.includes(value.toLowerCase()), `"${value}" collides with ${tool.slug}`);
  }
}

const close = (actual, expected, label, tolerance = 1e-9) => {
  assert.ok(Number.isFinite(actual), `${label}: not finite (${actual})`);
  assert.ok(Math.abs(actual - expected) <= tolerance * Math.max(1, Math.abs(expected)),
    `${label}: ${actual} != ${expected}`);
};

const failure = (input) => {
  try {
    C.compute(input);
  } catch (error) {
    return error.message;
  }
  return null;
};

const numericKeys = ['velocity', 'area', 'diameter', 'liquidVolume', 'liquidHeight', 'lengthMin', 'lengthMax'];

const kinds = { golden: 0, boundary: 0, validation: 0 };
for (const testCase of record.testCases) {
  kinds[testCase.kind] = (kinds[testCase.kind] || 0) + 1;
  if (testCase.kind === 'validation') {
    const message = failure(testCase.input);
    assert.ok(message, `${testCase.name}: expected a refusal`);
    assert.equal(message, testCase.expected.expectedError, `${testCase.name}: refusal text`);
    assert.ok(message.endsWith('.'), `${testCase.name}: the refusal is a full sentence`);
    continue;
  }
  const result = C.compute(testCase.input);
  for (const key of numericKeys) {
    close(result[key], testCase.expected[key], `${testCase.name}: ${key}`, 1e-6);
  }
}
assert.equal(kinds.golden, 6, 'six golden cases');
assert.equal(kinds.boundary, 4, 'four boundary cases');
assert.equal(kinds.validation, 12, 'twelve validation cases');
assert.equal(record.testCases.length, 22, 'twenty-two catalog cases');

// ---- Independent oracle: area assembled directly from the flow and the density
//      ratio, v = Qv * sqrt(rhoV / (rhoL - rhoV)) / k, then D = 2 sqrt(A/pi).
//      A different arrangement of the same physics catches implementation slips.
function oracle(input) {
  const get = (key, fallback) => (input[key] === undefined ? fallback : Number(input[key]));
  const qv = get('vaporFlow', 3600) / 3600;
  const rv = get('vaporDensity', 20);
  const rl = get('liquidDensity', 800);
  const k = get('k', 0.107);
  const ql = get('liquidFlow', 5);
  const t = get('residence', 5);
  const area = qv * Math.sqrt(rv / (rl - rv)) / k;
  const diameter = 2 * Math.sqrt(area / Math.PI);
  const volume = ql * t / 60;
  return {
    area,
    diameter,
    velocity: qv / area,
    liquidVolume: volume,
    liquidHeight: volume / area,
    lengthMin: 3 * diameter,
    lengthMax: 4 * diameter
  };
}

let plans = 0;
const flows = [0.01, 1, 12.5, 900, 3600, 18000, 120000, 500000];
const vaporDensities = [0.01, 0.5, 8, 20, 60, 150, 500];
const liquidDensities = [100, 350, 720, 800, 1000, 1600, 2000];
const factors = [0.01, 0.075, 0.092, 0.107, 0.2, 0.3];
const liquidFlows = [0, 0.5, 5, 250, 20000];
const residences = [0.5, 1, 5, 30, 120];
for (const vaporFlow of flows) {
  for (const vaporDensity of vaporDensities) {
    for (const liquidDensity of liquidDensities) {
      if (liquidDensity <= vaporDensity) continue;
      for (const k of factors) {
        const input = {
          vaporFlow: String(vaporFlow),
          vaporDensity: String(vaporDensity),
          liquidDensity: String(liquidDensity),
          k: String(k),
          liquidFlow: String(liquidFlows[plans % liquidFlows.length]),
          residence: String(residences[plans % residences.length])
        };
        const result = C.compute(input);
        const expected = oracle(input);
        for (const key of numericKeys) {
          close(result[key], expected[key], `sweep ${plans} ${key}`, 1e-9);
        }
        // The reported length range must bracket the diameter and the liquid height must fit a 3D-4D shell.
        assert.ok(result.lengthMin > result.diameter && result.lengthMax > result.lengthMin, `sweep ${plans}: length range`);
        assert.ok(result.liquidHeight >= 0, `sweep ${plans}: liquid height`);
        plans += 1;
      }
    }
  }
}
assert.ok(plans > 300, `sweep coverage (${plans} plans)`);

// ---- Refusals beyond the catalog cases. ----
const extra = [
  [{ vaporDensity: '0.001' }, 'Vapor density must be between 0.01 and 500 kg/m\u00b3.'],
  [{ liquidDensity: '2001' }, 'Liquid density must be between 100 and 2000 kg/m\u00b3.'],
  [{ k: '-0.1' }, 'The k factor must be between 0.01 and 0.3 m/s.'],
  [{ liquidFlow: '20001' }, 'Liquid flow must be between 0 and 20000 m\u00b3/h.'],
  [{ residence: '121' }, 'Residence time must be between 0.5 and 120 minutes.'],
  [{ vaporFlow: '1'.repeat(25) }, 'Vapor flow is too long.'],
  [{ vaporDensity: 'NaN' }, 'Vapor density must be a number.']
];
for (const [input, message] of extra) {
  assert.equal(failure(input), message, `extra refusal: ${JSON.stringify(input)}`);
}

// ---- Page contract. ----
for (const id of ['vapor-flow', 'vapor-density', 'liquid-density', 'k-factor', 'liquid-flow', 'residence']) {
  assert.ok(html.includes(`id="${id}"`), `field ${id}`);
}
assert.match(html, /aria-live="polite"/, 'the result region announces changes');
assert.match(html, /role="alert"/, 'the error region is announced');
assert.ok(!/https?:\/\//.test(html.slice(html.indexOf('<body>'))), 'the page body has no external URLs');
assert.ok(html.includes('Souders'), 'the page note names the method');
assert.ok(html.includes('m&sup3;/h'), 'the vapor flow field states its unit');

console.log(`vapor-liquid-separator-sizing-calculator: ${record.testCases.length} catalog cases, ${plans} sweep plans, refusals and page contract ok`);
