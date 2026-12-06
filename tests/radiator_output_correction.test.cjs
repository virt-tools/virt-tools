/* Radiator output correction: the EN 442 power law, parse refusals, catalog
   replay and the page contract. The oracle shares no page code. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'radiator-output-correction';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* radiator-core:start */';
const endMarker = '/* radiator-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(core), 'the core stays free of DOM access');
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = RadiatorCore;', sandbox);
const C = sandbox.module.exports;

const plain = (value) => JSON.parse(JSON.stringify(value));
const run = (r, f, t, room, n) => plain(C.calculate(r, f, t, room, n));
const failure = (r, f, t, room, n) => {
  try { run(r, f, t, room, n); } catch (error) { return error.message; }
  return null;
};
const close = (actual, expected, tolerance, label) => {
  assert.ok(Math.abs(actual - expected) <= tolerance, label + ': ' + actual + ' vs ' + expected);
};

// ---- Independent oracle: the power law written directly, with the output
// formed from the factor rather than from any page helper.
function oracle(rated, flow, ret, room, exponent) {
  const mean = (flow + ret) / 2;
  const delta = mean - room;
  const factor = Math.pow(delta / 50, exponent);
  return {
    mean,
    drop: flow - ret,
    delta,
    factor,
    output: rated * factor,
    percent: factor * 100
  };
}

// ---- Constants and defaults.
assert.equal(C.MIN_RATED, 50);
assert.equal(C.MAX_RATED, 50000);
assert.equal(C.MIN_FLOW, 20);
assert.equal(C.MAX_FLOW, 120);
assert.equal(C.MIN_RETURN, 10);
assert.equal(C.MAX_RETURN, 120);
assert.equal(C.MIN_ROOM, -10);
assert.equal(C.MAX_ROOM, 40);
assert.equal(C.MIN_EXPONENT, 1);
assert.equal(C.MAX_EXPONENT, 1.6);
assert.equal(C.MIN_DELTA, 5);
assert.equal(C.REFERENCE_DELTA, 50);
assert.equal(C.DEFAULT_RATED, '1000');
assert.equal(C.DEFAULT_FLOW, '45');
assert.equal(C.DEFAULT_RETURN, '40');
assert.equal(C.DEFAULT_ROOM, '20');
assert.equal(C.DEFAULT_EXPONENT, '1.3');

// ---- The defaults: 1,000 W at 45/40 C in a 20 C room.
const defaults = run('1000', '45', '40', '20', '1.3');
close(defaults.mean, 42.5, 1e-12, 'default mean');
close(defaults.drop, 5, 1e-12, 'default drop');
close(defaults.delta, 22.5, 1e-12, 'default delta');
close(defaults.factor, Math.pow(0.45, 1.3), 1e-12, 'default factor');
close(defaults.output, 1000 * Math.pow(0.45, 1.3), 1e-9, 'default output');
assert.equal(defaults.factorText, '0.354');
assert.equal(defaults.meanText, '42.5 \u00b0C');
assert.equal(defaults.deltaText, '22.5 K');
assert.equal(defaults.dropText, '5.0 K');
assert.equal(defaults.headline, '354 W');
assert.equal(defaults.percentText, '35%');
assert.ok(defaults.summary.includes('35%'), 'summary states the share');

// ---- The reference condition keeps the rating unchanged.
const reference = run('1000', '75', '65', '20', '1.3');
close(reference.delta, 50, 1e-12, 'reference delta');
close(reference.factor, 1, 1e-12, 'reference factor');
close(reference.output, 1000, 1e-9, 'reference output');
assert.equal(reference.factorText, '1.000');
assert.equal(reference.headline, '1,000 W');
assert.equal(reference.percentText, '100%');

// ---- Sweep: factor and output rise with flow, fall with n below the reference,
// and every result matches the independent oracle.
let sweeps = 0;
for (let flow = 35; flow <= 90; flow += 5) {
  for (const exponent of [1.2, 1.3, 1.4]) {
    for (const [rated, room] of [['800', '20'], ['2500', '18'], ['500', '-5']]) {
      const ret = flow - 10;
      const args = [rated, String(flow), String(ret), room, String(exponent)];
      const result = run(...args);
      const expected = oracle(Number(rated), flow, ret, Number(room), exponent);
      close(result.mean, expected.mean, 1e-12, 'mean ' + flow);
      close(result.drop, expected.drop, 1e-12, 'drop ' + flow);
      close(result.delta, expected.delta, 1e-12, 'delta ' + flow);
      close(result.factor, expected.factor, 1e-6 * Math.max(1, expected.factor), 'factor ' + flow);
      close(result.output, expected.output, 1e-6 * Math.max(1, expected.output), 'output ' + flow);
      close(result.percent, expected.percent, 1e-6 * Math.max(1, expected.percent), 'percent ' + flow);
      close(result.output, result.rated * result.factor, 1e-9 * Math.max(1, result.output), 'output is rated times factor');
      sweeps += 1;
    }
  }
}
assert.ok(sweeps >= 100, 'the sweep covered enough operating points');

let previous = -1;
for (let flow = 35; flow <= 90; flow += 5) {
  const result = run('1000', String(flow), String(flow - 10), '20', '1.3');
  assert.ok(result.factor > previous, 'a higher flow temperature raises the factor');
  previous = result.factor;
}
const below = run('1000', '55', '45', '20', '1.3');
const above = run('1000', '95', '85', '20', '1.3');
assert.ok(run('1000', '55', '45', '20', '1.4').factor < below.factor,
  'a higher exponent lowers output below the reference difference');
assert.ok(run('1000', '95', '85', '20', '1.4').factor > above.factor,
  'a higher exponent raises output above the reference difference');

// ---- Parse contract and refusal messages.
assert.equal(C.parseRated(' 1000 '), 1000);
assert.equal(C.parseFlow('45.5'), 45.5);
assert.equal(C.parseReturn('40'), 40);
assert.equal(C.parseRoom('-10'), -10);
assert.equal(C.parseExponent('1.3'), 1.3);
assert.equal(failure('', '45', '40', '20', '1.3'), 'Enter the rated output.');
assert.equal(failure('1,000', '45', '40', '20', '1.3'),
  'Enter the rated output as a number, without units.');
assert.equal(failure('49', '45', '40', '20', '1.3'),
  'The rated output must be between 50 and 50000.');
assert.equal(failure('1000', '45', '40', '20', '0.9'),
  'The radiator exponent must be between 1 and 1.6.');
assert.equal(failure('1000', '60', '60', '20', '1.3'),
  'The return temperature must be below the flow temperature.');
assert.equal(failure('1000', '60', '19', '20', '1.3'),
  'The return temperature must be above the room temperature.');
assert.equal(failure('1000', '25', '23', '20', '1.3'),
  'The mean water temperature must be at least 5 K above the room temperature.');

// ---- Catalog record and replay.
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record exists');
assert.equal(record.category, 'Home Systems');
assert.equal(record.subcategory, 'Estimation & calculation');
assert.equal(record.risk, 'moderate');
assert.equal(record.maturity, 'draft');
assert.equal(record.listed, true);
assert.ok(record.description.length > 80, 'description is descriptive');
assert.ok(record.method.includes('EN 442'), 'method names the standard');
assert.ok(record.method.includes('(dT / 50)^n'), 'method states the power law');
assert.ok(record.method.includes('browser'), 'method documents local execution');
assert.equal(record.sources.length, 2, 'two published references are cited');
for (const source of record.sources) {
  assert.ok(source.title.length > 10, 'source title is specific');
  assert.ok(/^https:\/\//.test(source.url), 'source URL is https');
}
const kinds = (kind) => record.testCases.filter((testCase) => testCase.kind === kind).length;
assert.equal(record.testCases.length, 31, 'catalog case count');
assert.equal(kinds('golden'), 9, 'nine golden cases');
assert.equal(kinds('boundary'), 7, 'seven boundary cases');
assert.equal(kinds('validation'), 15, 'fifteen validation cases');

let checked = 0;
for (const testCase of record.testCases) {
  const input = testCase.input;
  const args = [input.rated, input.flow, input['return'], input.room, input.exponent];
  if (testCase.kind === 'validation') {
    assert.equal(failure(...args), testCase.expectedError, testCase.name);
    continue;
  }
  const actual = run(...args);
  for (const [key, expected] of Object.entries(testCase.expected)) {
    close(actual[key], expected, 1e-6 * Math.max(1, Math.abs(expected)), testCase.name + ' ' + key);
    checked += 1;
  }
  assert.equal(actual.headline, actual.outputText, testCase.name + ' headline');
  assert.equal(actual.percentText, Math.round(actual.percent) + '%', testCase.name + ' percent text');
  assert.ok(actual.summary.includes(actual.percentText), testCase.name + ' summary share');
}
assert.ok(checked >= 90, 'the replay checked the numeric fields');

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
for (const tag of ['home-systems', 'radiator', 'hydronic-heating', 'heat-pump', 'delta-t', 'planning']) {
  assert.ok(record.tags.includes(tag), 'new tag present: ' + tag);
}
assert.equal(catalog.tools.length, 2764, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2503, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Home Systems').length, 68, 'Home Systems records');

// ---- Page contract: shared assets, labelled controls, no storage or network.
assert.ok(/<html lang="en">/.test(html), 'the page declares its language');
assert.ok(/name="viewport"/.test(html), 'the page is mobile-sized');
assert.ok(/\/assets\/style\.css/.test(html), 'the shared stylesheet is used');
assert.ok(/\/assets\/app\.js/.test(html), 'the shared header script is used');
assert.equal((html.match(/<h1/g) || []).length, 1, 'one page heading');
const markupIds = new Set([...html.matchAll(/\sid="([^"]+)"/g)].map((match) => match[1]));
const requestedIds = [...html.matchAll(/getElementById\("([^"]+)"\)/g)].map((match) => match[1]);
assert.ok(requestedIds.length >= 12, 'the page looks up its controls');
for (const id of requestedIds) assert.ok(markupIds.has(id), 'script looks up a missing element id: ' + id);
for (const field of ['rated', 'flow', 'ret', 'room', 'exponent']) {
  assert.ok(new RegExp('<label for="' + field + '">').test(html), 'the ' + field + ' field has a label');
}
assert.ok(/value="1000"/.test(html) && /value="45"/.test(html) && /value="40"/.test(html), 'defaults are in the markup');
assert.ok(/aria-live="polite"/.test(html), 'results are announced');
assert.ok(/role="alert"/.test(html), 'errors are announced');
assert.ok(/<caption>/.test(html) && /<th scope="col">/.test(html), 'the table is described');
assert.ok(/<th scope="row">/.test(html), 'the detail rows are headed');
assert.ok(/role="img"/.test(html), 'the bar chart is described as an image');
assert.ok(!/fetch\(|XMLHttpRequest|localStorage|sessionStorage|https?:\/\//.test(html.replace(/http:\/\/www\.w3\.org\/2000\/svg/g, '')),
  'no network, storage or external URL');
assert.ok(!/<script[^>]+src="(?!\/assets\/)/.test(html), 'scripts are local');
assert.ok(!/on(click|input|change|submit)=/.test(html), 'no inline event handlers');

console.log('radiator output correction: ' + checked + ' numeric fields, ' + sweeps + ' sweep points');
