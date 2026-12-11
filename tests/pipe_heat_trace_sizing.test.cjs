/* Pipe heat trace sizing: the radial heat-loss estimate, the insulation and
   safety factors, the cable and circuit arithmetic, the catalog replay and the
   page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'pipe-heat-trace-sizing';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* heat-trace-core:start */';
const endMarker = '/* heat-trace-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\.|localStorage|sessionStorage|fetch\(|XMLHttpRequest/.test(core),
  'the core stays free of DOM, storage and network access');
const H = vm.runInThisContext('(function(){\n' + core + '\nreturn HeatTrace;\n})', { filename: 'heat-trace-core.js' })();
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record exists');

const sizing = (input) => H.evaluate(input);
const refuses = (input, message) => assert.throws(() => sizing(input),
  (error) => error.message === message, 'refuses ' + JSON.stringify(input));

// ---- The default run: 1-1/8 in copper, 1 in fiberglass, 40 F against -20 F.
// R = ln(0.0396875/0.0142875)/0.04471065 + 1/(10 x 0.0396875) = 25.370 m K/W,
// q = 2 pi x 33.3333 / 25.370 = 8.255 W/m = 2.516 W/ft, and 20% margin gives
// 3.019 W/ft; 50 ft plus 10% is 55 ft and 3.019 x 55 = 166 W at 120 V.
const base = sizing({
  diameter: '1.125', insulation: '1', conductivity: '0.31', maintain: '40',
  ambient: '-20', length: '50', safety: '20', allowance: '10', voltage: '120'
});
assert.equal(base.riseF, 60, 'temperature difference in F');
assert.equal(base.riseK, 33.3, 'temperature difference in K');
assert.equal(base.lossWft, 2.516, 'heat loss per foot');
assert.equal(base.lossWm, 8.255, 'heat loss per metre');
assert.equal(base.lossBtu, 8.59, 'heat loss in BTU per hour per foot');
assert.equal(base.requiredWft, 3.019, 'required cable output');
assert.equal(base.requiredWm, 9.906, 'required output per metre is not rounded up');
assert.equal(base.cableFeet, 55, 'cable includes the allowance');
assert.equal(base.heatW, 166, 'heat for the run');
assert.equal(base.heatBtu, 567, 'heat for the run in BTU per hour');
assert.equal(base.amps, 1.38, 'current at 120 V');
assert.equal(base.highLoss, false, 'default is within a single cable');
assert.match(base.working, /^Resistance = ln\(0\.03969 \/ 0\.01429\) \/ 0\.04471 \+ 1 \/ \(10 x 0\.03969\)/,
  'the working shows the resistance substitution');
assert.match(base.working, /Required output = 2\.516 x 1\.20 = 3\.019 W\/ft\./, 'the working shows the safety factor');
assert.match(base.working, /Cable = 50\.0 x \(1 \+ 10%\) = 55\.0 ft; heat = 3\.019 x 55\.0 = 166 W\.$/,
  'the working shows the cable and heat');

// ---- Cross-check against the published design-guide table for 1 in fiberglass
// at 80 F difference: 1/2 in = 2.8, 3/4 in = 3.2 and 1 in = 3.7 W/ft.
const table = [
  ['0.84', 2.8], ['1.05', 3.2], ['1.315', 3.7]
];
for (const [diameter, published] of table) {
  const row = sizing({
    diameter, insulation: '1', conductivity: '0.31', maintain: '40', ambient: '-40',
    length: '100', safety: '0', allowance: '0', voltage: '120'
  });
  assert.ok(Math.abs(row.lossWft - published) <= 0.06,
    `diameter ${diameter} matches the published ${published} W/ft, got ${row.lossWft}`);
}

// ---- Monotonic and invariant behaviour.
const thick = sizing({
  diameter: '1.125', insulation: '2', conductivity: '0.31', maintain: '40',
  ambient: '-20', length: '50', safety: '20', allowance: '10', voltage: '120'
});
assert.ok(thick.lossWft < base.lossWft, 'more insulation loses less heat');
assert.equal(thick.cableFeet, 55, 'the cable length does not depend on insulation');
const margin = sizing({
  diameter: '1.125', insulation: '1', conductivity: '0.31', maintain: '40',
  ambient: '-20', length: '50', safety: '50', allowance: '10', voltage: '120'
});
assert.ok(Math.abs(margin.requiredWft - base.lossWft * 1.5) <= 0.002, 'the safety margin multiplies the loss');
const highVolt = sizing({
  diameter: '1.125', insulation: '1', conductivity: '0.31', maintain: '40',
  ambient: '-20', length: '50', safety: '20', allowance: '10', voltage: '240'
});
assert.ok(Math.abs(highVolt.amps - base.amps / 2) <= 0.01, '240 V halves the current');
const warm = sizing({
  diameter: '1.125', insulation: '1', conductivity: '0.31', maintain: '50',
  ambient: '-10', length: '50', safety: '20', allowance: '10', voltage: '120'
});
assert.equal(warm.lossWft, base.lossWft, 'the same temperature difference loses the same heat');
const highLoss = sizing({
  diameter: '4.5', insulation: '0.5', conductivity: '0.31', maintain: '40',
  ambient: '-20', length: '20', safety: '20', allowance: '10', voltage: '120'
});
assert.equal(highLoss.highLoss, true, 'a poorly insulated large pipe exceeds a single common cable');
assert.ok(highLoss.requiredWft > 12, 'the high-loss note uses 12 W/ft');

// ---- Refusals name the rule that failed.
refuses({ diameter: '', insulation: '1', conductivity: '0.31', maintain: '40', ambient: '-20', length: '50', safety: '20', allowance: '10', voltage: '120' }, H.messages.diameterBlank);
refuses({ diameter: '1.125', insulation: '', conductivity: '0.31', maintain: '40', ambient: '-20', length: '50', safety: '20', allowance: '10', voltage: '120' }, H.messages.insulationBlank);
refuses({ diameter: '1.125', insulation: '1', conductivity: '', maintain: '40', ambient: '-20', length: '50', safety: '20', allowance: '10', voltage: '120' }, H.messages.conductivityBlank);
refuses({ diameter: '1.125', insulation: '1', conductivity: '0.31', maintain: '', ambient: '-20', length: '50', safety: '20', allowance: '10', voltage: '120' }, H.messages.maintainBlank);
refuses({ diameter: '1.125', insulation: '1', conductivity: '0.31', maintain: '40', ambient: '', length: '50', safety: '20', allowance: '10', voltage: '120' }, H.messages.ambientBlank);
refuses({ diameter: '1.125', insulation: '1', conductivity: '0.31', maintain: '40', ambient: '-20', length: '', safety: '20', allowance: '10', voltage: '120' }, H.messages.lengthBlank);
refuses({ diameter: '1.125', insulation: '1', conductivity: '0.31', maintain: '40', ambient: '-20', length: '50', safety: '', allowance: '10', voltage: '120' }, H.messages.safetyBlank);
refuses({ diameter: '1.125', insulation: '1', conductivity: '0.31', maintain: '40', ambient: '-20', length: '50', safety: '20', allowance: '', voltage: '120' }, H.messages.allowanceBlank);
refuses({ diameter: '1,125', insulation: '1', conductivity: '0.31', maintain: '40', ambient: '-20', length: '50', safety: '20', allowance: '10', voltage: '120' }, H.messages.number);
refuses({ diameter: '0', insulation: '1', conductivity: '0.31', maintain: '40', ambient: '-20', length: '50', safety: '20', allowance: '10', voltage: '120' }, H.messages.diameterRange);
refuses({ diameter: '1.125', insulation: '0.1', conductivity: '0.31', maintain: '40', ambient: '-20', length: '50', safety: '20', allowance: '10', voltage: '120' }, H.messages.insulationRange);
refuses({ diameter: '1.125', insulation: '1', conductivity: '1.5', maintain: '40', ambient: '-20', length: '50', safety: '20', allowance: '10', voltage: '120' }, H.messages.conductivityRange);
refuses({ diameter: '1.125', insulation: '1', conductivity: '0.31', maintain: '32', ambient: '-20', length: '50', safety: '20', allowance: '10', voltage: '120' }, H.messages.maintainRange);
refuses({ diameter: '1.125', insulation: '1', conductivity: '0.31', maintain: '60', ambient: '50', length: '50', safety: '20', allowance: '10', voltage: '120' }, H.messages.ambientRange);
refuses({ diameter: '1.125', insulation: '1', conductivity: '0.31', maintain: '40', ambient: '35', length: '50', safety: '20', allowance: '10', voltage: '120' }, H.messages.rise);
refuses({ diameter: '1.125', insulation: '1', conductivity: '0.31', maintain: '40', ambient: '-20', length: '0', safety: '20', allowance: '10', voltage: '120' }, H.messages.lengthRange);
refuses({ diameter: '1.125', insulation: '1', conductivity: '0.31', maintain: '40', ambient: '-20', length: '50', safety: '150', allowance: '10', voltage: '120' }, H.messages.safetyRange);
refuses({ diameter: '1.125', insulation: '1', conductivity: '0.31', maintain: '40', ambient: '-20', length: '50', safety: '20', allowance: '-5', voltage: '120' }, H.messages.allowanceRange);
refuses({ diameter: '1.125', insulation: '1', conductivity: '0.31', maintain: '40', ambient: '-20', length: '50', safety: '20', allowance: '10', voltage: '230' }, H.messages.voltageRange);

// ---- Every catalog case replays at its published precision.
const decimalsOf = (value) => (String(value).split('.')[1] || '').length;
for (const testCase of record.testCases) {
  if ('expectedError' in testCase) {
    refuses(testCase.input, testCase.expectedError);
    continue;
  }
  const out = sizing(testCase.input);
  for (const [key, expected] of Object.entries(testCase.expected)) {
    if (typeof expected === 'number') {
      const tolerance = 0.5 * Math.pow(10, -decimalsOf(expected)) + 1e-9;
      assert.ok(Math.abs(out[key] - expected) <= tolerance,
        `${testCase.name}: ${key} ${out[key]} != ${expected}`);
    } else {
      assert.equal(out[key], expected, `${testCase.name}: ${key}`);
    }
  }
}

// ---- Catalog metadata.
assert.equal(record.name, 'Pipe Heat Trace Sizing Calculator', 'name');
assert.equal(record.category, 'Home Systems', 'Home Systems category');
assert.equal(record.subcategory, 'Estimation & calculation', 'estimation subcategory');
assert.equal(record.risk, 'low', 'risk is low: a planning estimate with no consequential output');
assert.equal(record.maturity, 'draft', 'maturity is draft like the other new pages');
assert.equal(record.reviewedAt, null, 'not yet reviewed');
assert.equal(record.listed, true, 'listed');
assert.equal(record.icon, '\u2744\ufe0f', 'snowflake icon');
assert.ok(record.guidance && record.guidance.length > 200, 'guidance explains the limits');
assert.match(record.description, /heating-cable output/, 'description names the cable output');
assert.match(record.description, /above freezing/, 'description names the purpose');
assert.match(record.description, /browser/, 'description says it is client-side');
assert.equal(record.sources.length, 3, 'three sources');
for (const source of record.sources) {
  assert.match(source.url, /^https:\/\//, 'source has an https URL');
  assert.ok(source.title.length > 80, 'source title is specific');
}
assert.ok(record.sources.some((source) => source.url.toLowerCase().includes('chromalox')),
  'the heat-loss table is cited');
assert.ok(record.sources.some((source) => source.url.includes('morelectricheating.com')),
  'the residential freeze-protection guide is cited');
assert.ok(record.sources.some((source) => source.url.includes('traceheatingprojects.co.uk')),
  'the design-table assumptions are cited');
assert.match(record.method, /radial resistance/, 'method states the resistance model');
assert.match(record.method, /0\.1442279/, 'method states the conductivity conversion');
assert.match(record.method, /10 W per square metre per kelvin/, 'method states the film coefficient');
assert.match(record.method, /does not look up a manufacturer's cable table/, 'method states the limits');
assert.ok(record.method.length > 1400, 'the method explains the model and its limits');
assert.ok(record.testCases.length >= 20, 'enough catalog cases');

// ---- Page contract.
assert.match(html, /<div id="site-header"><\/div>/, 'shared header placeholder');
assert.match(html, /<script src="\/assets\/app.js"><\/script>/, 'shared app script');
assert.match(html, /<script src="\/assets\/theme-init.js"><\/script>/, 'theme init');
assert.ok(!/on(click|change|input|submit)\s*=/.test(html), 'no inline event handlers');
assert.ok(!/(?:src|href)="https?:\/\//.test(html), 'no external resources');
assert.ok(!/fetch\(|XMLHttpRequest|localStorage|sessionStorage/.test(html), 'no network or storage');
assert.match(html, /aria-live="polite"/, 'results are announced');
assert.match(html, /role="alert"/, 'errors are announced');
console.log('pipe-heat-trace-sizing: all checks passed');
