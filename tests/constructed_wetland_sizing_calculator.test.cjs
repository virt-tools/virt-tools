/* Constructed wetland sizing: the k-C* areal model, parse refusals, catalog
   replay and the page contract. The oracle shares no page code. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'constructed-wetland-sizing-calculator';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* wetland-core:start */';
const endMarker = '/* wetland-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(core), 'the core stays free of DOM access');
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = WetlandCore;', sandbox);
const C = sandbox.module.exports;

const plain = (value) => JSON.parse(JSON.stringify(value));
const run = (f, i, o, b, k, d, p) => plain(C.calculate(f, i, o, b, k, d, p));
const failure = (f, i, o, b, k, d, p) => {
  try { run(f, i, o, b, k, d, p); } catch (error) { return error.message; }
  return null;
};
const close = (actual, expected, tolerance, label) => {
  assert.ok(Math.abs(actual - expected) <= tolerance, label + ': ' + actual + ' vs ' + expected);
};

// ---- Independent oracle: the k-C* equation written directly, with the area
// formed from the log ratio rather than from any page helper.
function oracle(flow, inlet, outlet, background, rate, depth, porosity) {
  const ratio = (inlet - background) / (outlet - background);
  const area = (flow / rate) * Math.log(ratio);
  const hlr = flow / area;
  return {
    ratio,
    area,
    hectares: area / 10000,
    hlr,
    hlrCm: hlr * 100,
    removal: ((inlet - outlet) / inlet) * 100,
    retention: (area * depth * porosity) / flow,
    mass: (flow * (inlet - outlet) * 365) / 1000
  };
}

// ---- Constants and defaults.
assert.equal(C.MIN_FLOW, 0.1);
assert.equal(C.MAX_FLOW, 100000);
assert.equal(C.MIN_INLET, 1);
assert.equal(C.MAX_INLET, 1000);
assert.equal(C.MIN_OUTLET, 0.05);
assert.equal(C.MAX_OUTLET, 1000);
assert.equal(C.MIN_BACKGROUND, 0);
assert.equal(C.MAX_BACKGROUND, 500);
assert.equal(C.MIN_RATE, 0.005);
assert.equal(C.MAX_RATE, 5);
assert.equal(C.MIN_DEPTH, 0.1);
assert.equal(C.MAX_DEPTH, 2);
assert.equal(C.MIN_POROSITY, 0.05);
assert.equal(C.MAX_POROSITY, 0.95);
assert.equal(C.DEFAULT_FLOW, '200');
assert.equal(C.DEFAULT_INLET, '150');
assert.equal(C.DEFAULT_OUTLET, '20');
assert.equal(C.DEFAULT_BACKGROUND, '5');
assert.equal(C.DEFAULT_RATE, '0.10');
assert.equal(C.DEFAULT_DEPTH, '0.6');
assert.equal(C.DEFAULT_POROSITY, '0.65');

// ---- The defaults: 200 m3/d from 150 to 20 mg/L over a 5 mg/L background.
const defaults = run('200', '150', '20', '5', '0.10', '0.6', '0.65');
close(defaults.ratio, 145 / 15, 1e-12, 'default ratio');
close(defaults.area, (200 / 0.10) * Math.log(145 / 15), 1e-9, 'default area');
close(defaults.hlr, 200 / defaults.area, 1e-12, 'default hlr');
close(defaults.removal, 130 / 150 * 100, 1e-12, 'default removal');
close(defaults.retention, defaults.area * 0.6 * 0.65 / 200, 1e-12, 'default retention');
close(defaults.mass, 9490, 1e-9, 'default mass');
assert.equal(defaults.ratioText, '9.667');
assert.equal(defaults.areaText, '4,537 m\u00b2');
assert.equal(defaults.hectaresText, '0.454 ha');
assert.equal(defaults.hlrText, '4.41 cm/d');
assert.equal(defaults.removalText, '86.7%');
assert.equal(defaults.retentionText, '8.8 d');
assert.equal(defaults.massText, '9,490 kg/yr');
assert.equal(defaults.headline, '4,537 m\u00b2');
assert.ok(defaults.summary.includes('4,537 m\u00b2'), 'summary repeats the area');
assert.ok(defaults.summary.includes('4.41 cm/d'), 'summary repeats the loading rate');

// ---- A cleaner effluent needs more area than a looser one.
const tight = run('200', '150', '10', '5', '0.10', '0.6', '0.65');
const loose = run('200', '150', '40', '5', '0.10', '0.6', '0.65');
assert.ok(tight.area > loose.area, 'a lower target concentration needs more area');
// ---- A faster rate constant needs less area, and more flow needs more.
assert.ok(run('200', '150', '20', '5', '0.20', '0.6', '0.65').area < defaults.area,
  'a larger rate constant needs less area');
assert.ok(run('400', '150', '20', '5', '0.10', '0.6', '0.65').area > defaults.area,
  'a larger flow needs more area');
// ---- Retention time rises with depth and porosity, loading does not.
const shallow = run('200', '150', '20', '5', '0.10', '0.3', '0.65');
close(shallow.area, defaults.area, 1e-9, 'depth does not change the area');
close(shallow.hlr, defaults.hlr, 1e-12, 'depth does not change the loading rate');
assert.ok(shallow.retention < defaults.retention, 'a shallower bed holds less water');

// ---- Sweep: every operating point matches the independent oracle.
let sweeps = 0;
for (const flow of [5, 50, 200, 1000, 5000]) {
  for (const rate of [0.02, 0.10, 0.4]) {
    for (const outlet of ['5', '10', '20', '50']) {
      for (const background of ['0', '2', '5']) {
        if (Number(background) >= Number(outlet)) continue;
        const args = [String(flow), '150', outlet, background, String(rate), '0.6', '0.65'];
        const result = run(...args);
        const expected = oracle(flow, 150, Number(outlet), Number(background), rate, 0.6, 0.65);
        for (const key of ['ratio', 'area', 'hectares', 'hlr', 'hlrCm', 'removal', 'retention', 'mass']) {
          close(result[key], expected[key], 1e-6 * Math.max(1, Math.abs(expected[key])), key + ' at ' + args.join('/'));
        }
        close(result.area, (flow / rate) * Math.log((150 - Number(background)) / (Number(outlet) - Number(background))),
          1e-9 * Math.max(1, result.area), 'area identity');
        sweeps += 1;
      }
    }
  }
}
assert.ok(sweeps >= 100, 'the sweep covered enough operating points');

// ---- Parse contract and refusal messages.
assert.equal(C.parseFlow(' 200 '), 200);
assert.equal(C.parseInlet('150'), 150);
assert.equal(C.parseOutlet('0.05'), 0.05);
assert.equal(C.parseBackground('0'), 0);
assert.equal(C.parseRate('0.1'), 0.1);
assert.equal(C.parseDepth('0.6'), 0.6);
assert.equal(C.parsePorosity('0.65'), 0.65);
assert.equal(failure('', '150', '20', '5', '0.10', '0.6', '0.65'), 'Enter the design flow.');
assert.equal(failure('1,000', '150', '20', '5', '0.10', '0.6', '0.65'),
  'Enter the design flow as a number, without units.');
assert.equal(failure('200', '150', '20', '5', '0.10', '0.6', '1'),
  'The porosity must be between 0.05 and 0.95.');
assert.equal(failure('200', '150', '150', '5', '0.10', '0.6', '0.65'),
  'The target outlet concentration must be below the inlet concentration.');
assert.equal(failure('200', '150', '20', '25', '0.10', '0.6', '0.65'),
  'The background concentration must be below the target outlet concentration.');

// ---- Formatting helpers.
assert.equal(C.formatArea(0.5), '0.50 m\u00b2');
assert.equal(C.formatArea(10), '10 m\u00b2');
assert.equal(C.formatArea(4537.367), '4,537 m\u00b2');
assert.equal(C.formatHectares(0.453737), '0.454 ha');
assert.equal(C.formatHectares(2.5), '2.50 ha');
assert.equal(C.formatHectares(0.00005), '0.0001 ha');
assert.equal(C.formatHlr(4.4078), '4.41 cm/d');
assert.equal(C.formatHlr(0.0736), '0.074 cm/d');
assert.equal(C.formatHlr(44.08), '44.1 cm/d');
assert.equal(C.formatRetention(8.847866), '8.8 d');
assert.equal(C.formatRetention(123.4), '123 d');
assert.equal(C.formatMass(9490), '9,490 kg/yr');
assert.equal(C.formatMass(3650), '3,650 kg/yr');

// ---- Catalog record and replay.
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record exists');
assert.equal(record.category, 'Environment');
assert.equal(record.subcategory, 'Estimation & calculation');
assert.equal(record.risk, 'moderate');
assert.equal(record.maturity, 'draft');
assert.equal(record.listed, true);
assert.ok(record.description.length > 80, 'description is descriptive');
assert.ok(record.method.includes('k-C*'), 'method names the model');
assert.ok(record.method.includes('A = (Q / k)'), 'method states the area equation');
assert.ok(record.method.includes('browser'), 'method documents local execution');
assert.equal(record.sources.length, 2, 'two published references are cited');
for (const source of record.sources) {
  assert.ok(source.title.length > 10, 'source title is specific');
  assert.ok(/^https:\/\//.test(source.url), 'source URL is https');
}
const kinds = (kind) => record.testCases.filter((testCase) => testCase.kind === kind).length;
assert.equal(record.testCases.length, 36, 'catalog case count');
assert.equal(kinds('golden'), 8, 'eight golden cases');
assert.equal(kinds('boundary'), 9, 'nine boundary cases');
assert.equal(kinds('validation'), 19, 'nineteen validation cases');

let checked = 0;
for (const testCase of record.testCases) {
  const input = testCase.input;
  const args = [input.flow, input.inlet, input.outlet, input.background, input.rate, input.depth, input.porosity];
  if (testCase.kind === 'validation') {
    assert.equal(failure(...args), testCase.expectedError, testCase.name);
    continue;
  }
  const actual = run(...args);
  for (const [key, expected] of Object.entries(testCase.expected)) {
    close(actual[key], expected, 1e-6 * Math.max(1, Math.abs(expected)), testCase.name + ' ' + key);
    checked += 1;
  }
  assert.equal(actual.headline, actual.areaText, testCase.name + ' headline');
  assert.ok(actual.summary.includes(actual.areaText), testCase.name + ' summary area');
}
assert.ok(checked >= 130, 'the replay checked the numeric fields');

// ---- Keys and totals.
const keyOwners = new Map();
for (const tool of catalog.tools) {
  for (const key of [tool.slug, tool.name].concat(tool.aliases || [])) {
    const folded = String(key).toLowerCase();
    if (!keyOwners.has(folded)) keyOwners.set(folded, new Set());
    keyOwners.get(folded).add(tool.slug);
  }
}
for (const key of [record.slug, record.name].concat(record.aliases)) {
  assert.deepEqual(Array.from(keyOwners.get(String(key).toLowerCase())), [slug], 'catalog key is unique: ' + key);
}
assert.equal(new Set(record.aliases).size, record.aliases.length, 'aliases are internally unique');
assert.equal(new Set(record.tags).size, record.tags.length, 'tags are internally unique');
for (const tag of ['wetland', 'constructed-wetland', 'treatment-wetland', 'wastewater', 'k-c-star']) {
  assert.ok(record.tags.includes(tag), 'new tag present: ' + tag);
}
assert.equal(catalog.tools.length, 2847, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2586, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Environment').length, 71, 'Environment count');

// ---- Page contract: shared assets, labelled controls, no storage or network.
assert.ok(/<html lang="en">/.test(html), 'the page declares its language');
assert.ok(/name="viewport"/.test(html), 'the page is mobile-sized');
assert.ok(/\/assets\/style\.css/.test(html), 'the shared stylesheet is used');
assert.ok(/\/assets\/app\.js/.test(html), 'the shared header script is used');
assert.equal((html.match(/<h1/g) || []).length, 1, 'one page heading');
const markupIds = new Set([...html.matchAll(/\sid="([^"]+)"/g)].map((match) => match[1]));
const requestedIds = [...html.matchAll(/getElementById\("([^"]+)"\)/g)].map((match) => match[1]);
assert.ok(requestedIds.length >= 15, 'the page looks up its controls');
for (const id of requestedIds) assert.ok(markupIds.has(id), 'script looks up a missing element id: ' + id);
for (const field of ['flow', 'inlet', 'outlet', 'background', 'rate', 'depth', 'porosity']) {
  assert.ok(new RegExp('<label for="' + field + '">').test(html), 'the ' + field + ' field has a label');
}
assert.ok(/value="200"/.test(html) && /value="150"/.test(html) && /value="20"/.test(html), 'defaults are in the markup');
assert.ok(/aria-live="polite"/.test(html), 'results are announced');
assert.ok(/role="alert"/.test(html), 'errors are announced');
assert.ok(/<caption>/.test(html) && /<th scope="col">/.test(html), 'the table is described');
assert.ok(/<th scope="row">/.test(html), 'the detail rows are headed');
assert.ok(/role="img"/.test(html), 'the bar chart is described as an image');
assert.ok(!/fetch\(|XMLHttpRequest|localStorage|sessionStorage|https?:\/\//.test(html.replace(/http:\/\/www\.w3\.org\/2000\/svg/g, '')),
  'no network, storage or external URL');
assert.ok(!/<script[^>]+src="(?!\/assets\/)/.test(html), 'scripts are local');
assert.ok(!/on(click|input|change|submit)=/.test(html), 'no inline event handlers');

console.log('constructed wetland sizing: ' + checked + ' numeric fields, ' + sweeps + ' sweep points');
