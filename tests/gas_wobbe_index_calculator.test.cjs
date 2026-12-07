/* Regression checks for the Gas Wobbe Index Calculator.
 *
 * Expected numbers come from an independent implementation of the relation in
 * this file (WI = HV / sqrt(G_S), solved each way), including its own unit
 * factors, not from the page's helpers. The published definitions and the
 * worked ranges come from ISO 6976:2016, the National Gas gas-quality guide and
 * the Wobbe index reference cited in the catalog record.
 */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'gas-wobbe-index-calculator';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* wobbe-core:start */';
const endMarker = '/* wobbe-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const coreSource = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\.|localStorage|fetch\(|XMLHttpRequest/.test(coreSource),
  'the core stays free of DOM, storage and network access');
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(coreSource + '\nmodule.exports = WOBBECore;', sandbox);
const C = sandbox.module.exports;

// ---- Independent oracle: the relation in SI, with the conversion factors derived here.
const BTU_TO_JOULE = 1055.05585262;
const CUBIC_FOOT_TO_CUBIC_METRE = 0.028316846592;
const MJ_PER_BTU_FT3 = (BTU_TO_JOULE / CUBIC_FOOT_TO_CUBIC_METRE) / 1e6;
const MJ_PER_KWH = 3600000 / 1e6;
const toMj = (value, unit) => {
  if (unit === 'mj') return value;
  if (unit === 'kwh') return value * MJ_PER_KWH;
  if (unit === 'btu') return value * MJ_PER_BTU_FT3;
  throw new Error(`unknown unit ${unit}`);
};
const fromMj = (value, unit) => {
  if (unit === 'mj') return value;
  if (unit === 'kwh') return value / MJ_PER_KWH;
  if (unit === 'btu') return value / MJ_PER_BTU_FT3;
  throw new Error(`unknown unit ${unit}`);
};
const oracleWobbe = (hv, sg) => hv / Math.sqrt(sg);
const oracleHv = (wobbe, sg) => wobbe * Math.sqrt(sg);
const oracleSg = (hv, wobbe) => (hv / wobbe) ** 2;

const compare = (actual, expected, label, tolerance) => {
  if (expected && typeof expected === 'object' && !Array.isArray(expected)) {
    assert.ok(actual && typeof actual === 'object', `${label}: expected an object`);
    for (const key of Object.keys(expected)) compare(actual[key], expected[key], `${label}.${key}`, tolerance);
    return;
  }
  if (typeof expected === 'number') {
    assert.ok(typeof actual === 'number' && Number.isFinite(actual), `${label}: not a finite number (${actual})`);
    assert.ok(Math.abs(actual - expected) <= (tolerance === undefined ? 1e-6 : tolerance),
      `${label}: ${actual} is not ${expected}`);
    return;
  }
  assert.equal(actual, expected, label);
};
const run = (input) => C.build(input);

// ---- Catalog record.
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record missing');
assert.equal(record.name, 'Gas Wobbe Index Calculator');
assert.equal(record.category, 'Oil, Gas & Marine Engineering');
assert.equal(record.subcategory, 'Estimation & calculation');
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.equal(record.reviewedAt, null);
assert.equal(record.listed, true);
assert.ok(record.tags.includes('wobbe-index') && record.tags.includes('wobbe-number'),
  'both spellings of the index are tags');
assert.ok(record.tags.includes('relative-density') && record.tags.includes('heating-value'),
  'the two input quantities are tags');
assert.ok(record.aliases.includes('Wobbe Index Calculator') && record.aliases.includes('Wobbe Number Calculator'),
  'aliases cover both search spellings');
assert.ok(record.aliases.length >= 8, 'aliases cover the search spellings');
assert.ok(record.method.length > 1000, 'method records the relation and the limits');
assert.ok(record.method.includes('WI = HV'), 'method states the relation');
assert.ok(record.method.includes('28.96'), 'method states the air molar mass it uses');
assert.ok(record.method.includes('0.0372589'), 'method states the BTU/ft³ factor');
assert.ok(typeof record.guidance === 'string' && record.guidance.length > 60, 'guidance states the limits');
assert.equal(record.sources.length, 3, 'three sources');
for (const source of record.sources) {
  assert.match(source.url, /^https:\/\//, 'source has an https URL');
  assert.ok(source.title.length > 80, 'source title is specific');
}
assert.ok(record.sources.some((source) => source.url.includes('iso.org')), 'ISO 6976 is cited');
assert.ok(record.sources.some((source) => source.url.includes('nationalgas.com')), 'the UK gas-quality guide is cited');

assert.equal(catalog.tools.length, 2801, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2540, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Oil, Gas & Marine Engineering').length, 69,
  'Oil, Gas & Marine Engineering count');

// ---- Every catalog case replays through the same core the page uses.
for (const item of record.testCases) {
  if (item.expectedError) {
    assert.throws(() => run(item.input), (error) => error.message === item.expectedError,
      `[${item.name}] expected the error "${item.expectedError}"`);
  } else {
    compare(run(item.input), item.expected, `[${item.name}]`);
  }
}
assert.ok(record.testCases.length >= 18, 'the catalog carries the golden, boundary and validation cases');

// ---- The three directions are inverses of one another, in every unit.
for (const unit of ['mj', 'kwh', 'btu']) {
  for (const hvMj of [12.75, 39, 55, 93.6, 120]) {
    for (const sg of [0.0696, 0.45, 0.6, 0.75, 1.55]) {
      const hv = fromMj(hvMj, unit);
      const wobbe = run({ mode: 'wobbe', unit, hv: String(hv), sg: String(sg) });
      assert.ok(Math.abs(wobbe.wobbeMj - oracleWobbe(hvMj, sg)) <= 1e-9, `wobbe ${unit} ${hvMj} ${sg}`);
      const back = run({ mode: 'hv', unit, wobbe: String(fromMj(wobbe.wobbeMj, unit)), sg: String(sg) });
      assert.ok(Math.abs(back.hvMj - hvMj) <= 1e-6 * hvMj, `hv round trip ${unit} ${hvMj} ${sg}`);
      assert.ok(Math.abs(back.hvMj - oracleHv(wobbe.wobbeMj, sg)) <= 1e-9, `oracle hv ${unit} ${hvMj} ${sg}`);
      const implied = run({ mode: 'sg', unit, hv: String(hv), wobbe: String(fromMj(wobbe.wobbeMj, unit)) });
      assert.ok(Math.abs(implied.sg - sg) <= 1e-9, `sg round trip ${unit} ${hvMj} ${sg}`);
      assert.ok(Math.abs(implied.sg - oracleSg(hvMj, oracleWobbe(hvMj, sg))) <= 1e-12, `oracle sg ${hvMj} ${sg}`);
    }
  }
}

// ---- Unit handling matches factors derived from the definitions of the BTU and the foot.
assert.ok(Math.abs(MJ_PER_BTU_FT3 - 0.0372589) <= 5e-8, 'the BTU/ft³ factor is 0.0372589 MJ/m³');
const mj = run({ mode: 'wobbe', unit: 'mj', hv: '39', sg: '0.6' });
const kwh = run({ mode: 'wobbe', unit: 'kwh', hv: String(fromMj(39, 'kwh')), sg: '0.6' });
const btu = run({ mode: 'wobbe', unit: 'btu', hv: String(fromMj(39, 'btu')), sg: '0.6' });
assert.ok(Math.abs(kwh.wobbeMj - mj.wobbeMj) <= 1e-9, 'kWh/m³ input gives the same index in MJ/m³');
assert.ok(Math.abs(btu.wobbeMj - mj.wobbeMj) <= 1e-9, 'BTU/ft³ input gives the same index in MJ/m³');
assert.ok(Math.abs(mj.wobbeMj - 39 / Math.sqrt(0.6)) <= 1e-12, 'the index of 39 MJ/m³ at 0.6 is 39 / sqrt(0.6)');

// ---- The derived rows follow the definition.
const derived = run({ mode: 'wobbe', unit: 'mj', hv: '39', sg: '0.6' });
assert.ok(Math.abs(derived.root - Math.sqrt(0.6)) <= 1e-12, 'the reported root is sqrt(relative density)');
assert.ok(Math.abs(derived.molarMass - 28.96 * 0.6) <= 1e-12, 'the molar mass is 28.96 x relative density');
assert.equal(derived.rootText, '0.7746');
assert.equal(derived.molarMassText, '17.38');
assert.match(derived.wobbeOthers, /kWh\/m³/);
assert.match(derived.wobbeOthers, /BTU\/ft³/);

// ---- Formatting keeps the display short but the numbers intact.
assert.equal(mj.wobbeText, '50.349');
assert.equal(mj.hvText, '39');
assert.equal(mj.sgText, '0.6');
const btuOnly = run({ mode: 'wobbe', unit: 'btu', hv: '1030', sg: '0.6' });
assert.equal(btuOnly.wobbeText, '1329.7', 'BTU/ft³ is shown to one decimal');
assert.equal(btuOnly.hvText, '1030');

// ---- Validation refuses rather than clamps.
assert.throws(() => run({ mode: 'wobbe', unit: 'mj', hv: '-5', sg: '0.6' }),
  /must be a number/, 'a signed value is not a plain magnitude');
assert.throws(() => run({ mode: 'wobbe', unit: 'watts', hv: '39', sg: '0.6' }),
  /Choose MJ\/m³/, 'an unknown heating value unit is refused');
assert.throws(() => run({ mode: 'sideways', unit: 'mj', hv: '39', sg: '0.6' }),
  /Choose one of the three directions/, 'an unknown direction is refused');
assert.throws(() => run({ mode: 'wobbe', unit: 'btu', hv: '5368', sg: '0.6' }),
  /between 2.7 and 5367.8 BTU\/ft³/, 'the BTU limit is quoted in BTU/ft³');
const exponent = run({ mode: 'wobbe', unit: 'mj', hv: '3.9e1', sg: '0.6' });
assert.ok(Math.abs(exponent.wobbeMj - 39 / Math.sqrt(0.6)) <= 1e-12, 'an exponent is read as a plain magnitude');

// ---- Page contract.
assert.match(html, /<h1>Gas Wobbe Index Calculator<\/h1>/, 'page heading');
assert.match(html, /role="status" aria-live="polite"/, 'live status region');
assert.match(html, /role="alert"/, 'error region');
for (const id of ['in-mode', 'in-unit', 'in-hv', 'in-sg', 'in-wobbe']) {
  assert.ok(html.includes(`for="${id}"`), `label for ${id}`);
}
assert.match(html, /<meta name="description"/, 'page description');
assert.match(html, /src="\/assets\/tools\.js"/, 'shared tool chrome');

console.log(`gas-wobbe-index-calculator: ${record.testCases.length} catalog cases and the Wobbe oracle passed`);
