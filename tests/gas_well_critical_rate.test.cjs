/* Regression checks for the gas well critical rate calculator: the shipped catalog cases,
   an independent reconstruction of the velocity and rate from first principles, the
   identities the two coefficients must satisfy, monotonicity across tubing sizes, the
   refusals, the formatters and the page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'gas-well-critical-rate-calculator';
const pagePath = path.join(root, 'frontend/tools', slug, 'index.html');
const html = fs.readFileSync(pagePath, 'utf8');
const startMark = '/* gas-critical-rate-core:start */';
const endMark = '/* gas-critical-rate-core:end */';
const start = html.indexOf(startMark);
const end = html.indexOf(endMark);
assert.ok(start > -1 && end > start, 'core markers missing');
const coreSource = html.slice(start, end + endMark.length);
assert.ok(!/document\.|window\.|localStorage|sessionStorage|fetch\(|XMLHttpRequest/.test(coreSource),
  'the core stays free of DOM, storage and network access');
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(coreSource + '\nmodule.exports = GasCriticalRateCore;', sandbox);
const C = sandbox.module.exports;

const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record missing');
assert.equal(record.listed, true);
assert.equal(record.risk, 'moderate');
assert.equal(record.maturity, 'draft');
assert.equal(record.category, 'Oil, Gas & Marine Engineering');
assert.equal(record.subcategory, 'Estimation & calculation');
assert.equal(catalog.tools.length, 3061, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2799, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Oil, Gas & Marine Engineering').length, 78,
  'Oil, Gas & Marine Engineering count');
assert.equal(record.sources.length, 2, 'both the velocity model and the rate conversion are cited');
for (const source of record.sources) {
  assert.ok(/^https:\/\//.test(source.url), 'source url is absolute https: ' + source.url);
  assert.ok(source.title.length > 60, 'source title says what the page supports');
}
assert.ok(record.method.length > 800 && record.method.length < 2600, 'method is a full explanation');
assert.ok(record.guidance.length > 80 && record.guidance.length < 400, 'guidance fits the notice');
assert.ok(record.testCases.filter((one) => one.kind === 'golden').length >= 6);
assert.ok(record.testCases.filter((one) => one.kind === 'boundary').length >= 3);
assert.ok(record.testCases.filter((one) => one.kind === 'validation').length >= 9);
assert.equal(catalog.tools.filter((tool) => tool.slug === slug).length, 1, 'one record for the slug');
assert.equal(catalog.tools.filter((tool) => tool.name === record.name).length, 1, 'one record for the name');

// No other record claims the name, an alias or this tool's new tags.
for (const other of catalog.tools) {
  if (other.slug === slug) continue;
  assert.notEqual(other.name.toLowerCase(), record.name.toLowerCase(), 'name is unique: ' + other.slug);
  const aliases = (other.aliases || []).map((value) => value.toLowerCase());
  for (const alias of record.aliases) {
    assert.ok(!aliases.includes(alias.toLowerCase()), 'alias is unique: ' + alias + ' in ' + other.slug);
  }
  for (const tag of ['gas-well', 'liquid-loading', 'critical-rate', 'critical-velocity', 'turner', 'coleman', 'deliquification']) {
    assert.ok(!(other.tags || []).includes(tag), tag + ' tag is unique: ' + other.slug);
  }
}

// ---- The shipped catalog cases, replayed against the core.
let replayed = 0;
for (const testCase of record.testCases) {
  const input = testCase.input;
  if (testCase.kind === 'validation') {
    assert.throws(() => C.compute(input), (error) => {
      assert.equal(error.message, testCase.expectedError, testCase.name);
      return true;
    }, 'case should be refused: ' + testCase.name);
  } else {
    const result = C.compute(input);
    for (const [key, value] of Object.entries(testCase.expected)) {
      assert.equal(result[key], value, testCase.name + ': ' + key);
    }
    replayed += 1;
  }
}
assert.ok(replayed >= 9, 'the numeric cases replay');

// ---- Independent reconstruction: gas density from the ideal-gas law, the velocity from
// an exp/log formulation and the rate from standard cubic feet per second.
function reference(input) {
  const gravity = Number(input.gravity);
  const pressure = Number(input.pressure);
  const temperature = Number(input.temperature) + 459.67;
  const z = Number(input.z);
  const diameter = Number(input.diameter);
  const liquid = input.liquid === 'condensate' ? { sigma: 20, density: 45 } : { sigma: 60, density: 67 };
  const rhoG = (28.97 * gravity * pressure) / (z * 10.73 * temperature);
  const term = (liquid.sigma * (liquid.density - rhoG)) / (rhoG * rhoG);
  const root = Math.exp(0.25 * Math.log(term));
  const area = (Math.PI * (diameter / 12) * (diameter / 12)) / 4;
  const standard = (pressure / 14.7) * (520 / temperature) / z;
  const toMmscfd = area * standard * 86400 / 1e6;
  return {
    rhoG,
    coleman: 1.593 * root,
    turner: 1.912 * root,
    colemanRate: 1.593 * root * toMmscfd,
    turnerRate: 1.912 * root * toMmscfd,
    area
  };
}

let checked = 0;
for (const gravity of [0.55, 0.65, 0.8, 1.05, 1.2]) {
  for (const pressure of [14.7, 100, 450, 1200, 3000, 6000]) {
    for (const temperature of [32, 110, 250, 350]) {
      for (const z of [0.5, 0.8, 1.0, 1.15]) {
        for (const diameter of [0.5, 1.995, 2.441, 3.958, 12]) {
          for (const liquid of ['water', 'condensate']) {
            const input = {
              gravity: String(gravity), pressure: String(pressure), temperature: String(temperature),
              z: String(z), diameter: String(diameter), liquid, rate: '0'
            };
            const ref = reference(input);
            if (!(ref.rhoG < (liquid === 'condensate' ? 45 : 67))) {
              assert.throws(() => C.compute(input), 'a gas as dense as the liquid is refused');
              continue;
            }
            const out = C.compute(input);
            const tolerance = (value) => Math.max(0.006, Math.abs(value) * 2e-4);
            assert.ok(Math.abs(out.gasDensity - ref.rhoG) < tolerance(ref.rhoG), 'density matches: ' + JSON.stringify(input));
            assert.ok(Math.abs(out.colemanVelocity - ref.coleman) < tolerance(ref.coleman), 'Coleman velocity matches: ' + JSON.stringify(input));
            assert.ok(Math.abs(out.turnerVelocity - ref.turner) < tolerance(ref.turner), 'Turner velocity matches: ' + JSON.stringify(input));
            assert.ok(Math.abs(out.colemanRate - ref.colemanRate) < Math.max(0.0015, ref.colemanRate * 3e-3),
              'Coleman rate matches: ' + JSON.stringify(input));
            assert.ok(Math.abs(out.turnerRate - ref.turnerRate) < Math.max(0.0015, ref.turnerRate * 3e-3),
              'Turner rate matches: ' + JSON.stringify(input));
            // The published rate constant is the rounded standard-cubic-foot conversion.
            assert.ok(Math.abs(C.RATE_DERIVATION - 3.0563) < 0.0015, 'the 3.06 constant derives from 86,400 x 520 / 14.7 / 10^6');
            assert.ok(Math.abs(C.RATE_CONSTANT - C.RATE_DERIVATION) / C.RATE_DERIVATION < 0.002, 'the page uses the published constant');
            checked += 1;
          }
        }
      }
    }
  }
}
assert.ok(checked > 1000, 'the grid covers the envelope: ' + checked);

// ---- Identities that must hold regardless of the conditions.
const sample = {
  gravity: '0.65', pressure: '450', temperature: '110', z: '0.9', diameter: '2.441', liquid: 'water', rate: '0'
};
const base = C.compute(sample);
assert.ok(Math.abs(base.turnerVelocity - base.colemanVelocity * (C.TURNER_K / C.COLEMAN_K)) < 0.02,
  'Turner is the Coleman velocity scaled by 1.912 / 1.593');
for (const row of base.rows) {
  assert.equal(row.velocity, base.colemanVelocity, 'velocity is independent of tubing size');
  const expected = C.round(base.colemanRate * Math.pow(row.inches / 2.441, 2), 3);
  assert.ok(Math.abs(row.colemanRate - expected) <= 0.001, 'the rate follows the flow area: ' + row.label);
}
const ids = base.rows.map((row) => row.inches);
assert.equal(ids.join(','), [...ids].sort((a, b) => a - b).join(','), 'the table is ordered by tubing size');
assert.equal(base.rows.filter((row) => row.current).length, 1, 'exactly one row is the current tubing');

// A wider string needs a proportionally larger rate, and the velocity column never moves.
const wide = C.compute(Object.assign({}, sample, { diameter: '3.958' }));
const narrow = C.compute(Object.assign({}, sample, { diameter: '1.995' }));
assert.equal(wide.colemanVelocity, narrow.colemanVelocity, 'same velocity in both strings');
assert.ok(wide.colemanRate > narrow.colemanRate, 'the wider string needs the larger rate');
assert.ok(Math.abs(wide.colemanRate / narrow.colemanRate - Math.pow(3.958 / 1.995, 2)) < 0.006,
  'the rate ratio is the area ratio');

// The entered rate converts back to a velocity through the same relation.
const flowing = C.compute(Object.assign({}, sample, { rate: '0.5' }));
const back = 0.5 * (Number(sample.temperature) + 459.67) * Number(sample.z) / (3.06 * Number(sample.pressure) * base.areaFt2);
assert.ok(Math.abs(flowing.actualVelocity - back) < 0.01, 'the current velocity inverts the rate relation');
assert.equal(flowing.ratio, C.round(0.5 / base.colemanRate, 2), 'the ratio is rate over critical rate');

// Denser gas lowers the critical velocity and raises the density.
const dense = C.compute(Object.assign({}, sample, { pressure: '2000' }));
assert.ok(dense.gasDensity > base.gasDensity, 'pressure raises the gas density');
assert.ok(dense.colemanVelocity < base.colemanVelocity, 'denser gas carries droplets at lower velocity');
const hot = C.compute(Object.assign({}, sample, { temperature: '250' }));
assert.ok(hot.gasDensity < base.gasDensity, 'heat thins the gas');

// ---- Formatters and refusals outside the catalog cases.
assert.equal(C.velocityText(10.16), '10.16 ft/s');
assert.equal(C.rateText(0.887), '0.887 MMscf/d');
assert.equal(C.ratioText(1.69), '1.69×');
assert.equal(C.round(1.005, 2), 1.01);
assert.throws(() => C.compute(Object.assign({}, sample, { liquid: 'oil' })), /Choose water or condensate/);
assert.throws(() => C.compute(Object.assign({}, sample, { gravity: '  ' })), /Enter the gas specific gravity/);
assert.throws(() => C.compute({}), /Enter the gas specific gravity/);
assert.throws(() => C.compute(), /Enter the gas specific gravity/);

// ---- The page contract.
assert.ok(html.includes('<html lang="en">'), 'language');
assert.ok(html.includes('name="viewport"'), 'viewport');
assert.ok(html.includes('/assets/style.css'), 'shared stylesheet');
assert.ok(html.includes('/assets/app.js'), 'shared scripts');
assert.ok(!/https?:\/\/(?!www\.w3\.org)/.test(html), 'the page fetches nothing external');
assert.equal((html.match(/<h1/g) || []).length, 1, 'one page heading');
assert.ok(html.includes('<title>Gas Well Critical Rate Calculator'), 'title names the tool');
for (const id of ['gravity', 'pressure', 'temperature', 'z', 'diameter', 'liquid', 'rate']) {
  assert.ok(html.includes('id="' + id + '"'), 'field is present: ' + id);
}
assert.ok(html.includes('<select id="liquid"'), 'the liquid is chosen from a select');
assert.ok((html.match(/<option value="(water|condensate)"/g) || []).length === 2, 'two liquid presets');
assert.ok(html.includes('<button type="submit"'), 'submit button');
assert.ok(html.includes('type="button" class="secondary" id="reset"'), 'reset button');
assert.ok(html.includes('aria-live="polite"'), 'the result is announced');
assert.ok(html.includes('<table class="sweep"'), 'the tubing table is present');
assert.ok(html.includes('overflow-wrap'), 'long values wrap on narrow screens');
assert.ok(html.includes('VT_GAS_CRITICAL_RATE_TEST'), 'a browser probe handle is exposed');
assert.ok(!/localStorage|sessionStorage|document\.cookie/.test(html), 'the page stores nothing');

console.log('gas well critical rate calculator: all checks passed (' + replayed + ' catalog cases, ' + checked + ' grid cases)');
