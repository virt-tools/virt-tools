/* Trolling depth calculator: the right-triangle depth and setback against an
   independent oracle, the line out and angle a target needs, the parse contract,
   the catalog replay and the page contract. The oracle shares no page code. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'trolling-depth-calculator';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* trolling-depth-core:start */';
const endMarker = '/* trolling-depth-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(core), 'the core stays free of DOM access');
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = TrollingDepthCore;', sandbox);
const C = sandbox.module.exports;

const plain = (value) => JSON.parse(JSON.stringify(value));
const run = (input) => plain(C.calculate(input));
const failure = (input) => {
  try { run(input); } catch (error) { return error.message; }
  return null;
};
const close = (actual, expected, tolerance, label) => {
  assert.ok(Math.abs(actual - expected) <= tolerance, label + ': ' + actual + ' vs ' + expected);
};
const relative = (expected) => 1e-9 * Math.max(1, Math.abs(expected));

// ---- Independent oracle: read the setback from the cosine, then recover the
// depth from the hypotenuse (L^2 - setback^2), and the target angle from atan2
// over the horizontal leg, so no sine or arcsine is shared with the page.
function oracle(input) {
  const units = String(input.units || 'ft').toLowerCase() === 'm' ? 'm' : 'ft';
  const line = Number(input.lineOut);
  const angle = Number(input.angle);
  const radians = angle * Math.PI / 180;
  const setback = line * Math.cos(radians);
  const depth = Math.sqrt(Math.max(0, line * line - setback * setback));
  const target = String(input.target || '').trim() === '' ? null : Number(input.target);
  const requiredAngle = target === null || target > line
    ? null
    : Math.atan2(target, Math.sqrt(Math.max(0, line * line - target * target))) * 180 / Math.PI;
  return {
    units,
    lineOut: line,
    angle,
    depth,
    setback,
    perDegree: line * Math.cos(radians) * Math.PI / 180,
    linePerDepth: line / depth,
    target,
    requiredLine: target === null ? null : line * target / depth,
    requiredAngle,
    reachable: target === null ? null : target <= line
  };
}

const SHIPPED = { units: 'ft', lineOut: '50', angle: '40', target: '30' };
const mix = (patch) => Object.assign({}, SHIPPED, patch);

// ---- The shipped example.
const shipped = run(SHIPPED);
close(shipped.depth, 32.13938048432696, 1e-9, 'shipped depth');
close(shipped.setback, 38.302222155948904, 1e-9, 'shipped setback');
close(shipped.perDegree, 0.6684998874516294, 1e-9, 'shipped per-degree');
close(shipped.linePerDepth, 1.5557238268604126, 1e-9, 'shipped line per depth');
close(shipped.requiredLine, 46.67171480581238, 1e-9, 'shipped line for the target');
close(shipped.requiredAngle, 36.86989764584402, 1e-9, 'shipped angle for the target');
assert.equal(shipped.headline, '32.1 ft deep');
assert.ok(shipped.summary.includes('50 ft of line at 40\u00b0 below horizontal runs the lure 32.1 ft down and 38.3 ft behind the rod tip'),
  'the summary states the depth and setback');
assert.ok(shipped.summary.includes('A 30 ft target takes 46.7 ft of line at this angle, or 36.9\u00b0 on the 50 ft already out'),
  'the summary states what the target needs');
assert.equal(shipped.sweep.length, 8, 'the sweep spans eight angles');
assert.equal(shipped.sweep[0].angle, 10);
assert.equal(shipped.sweep[7].angle, 80);
for (const row of shipped.sweep) {
  close(row.depth, 50 * Math.sin(row.angle * Math.PI / 180), 1e-9, 'sweep depth at ' + row.angle);
  close(row.setback, 50 * Math.cos(row.angle * Math.PI / 180), 1e-9, 'sweep setback at ' + row.angle);
}
assert.equal(shipped.unitLabel, 'ft');
assert.equal(shipped.advisories.length, 0, 'the shipped example raises no advisory');

// ---- A sweep of line outs and angles against the oracle.
let swept = 0;
for (const line of [1, 2.5, 7, 12.5, 30, 50, 120, 400, 1500, 5000]) {
  for (const angle of [0.5, 1, 5, 10, 22.5, 30, 45, 60, 75, 85, 89.5]) {
    const input = { units: line >= 1000 ? 'm' : 'ft', lineOut: String(line), angle: String(angle), target: '' };
    const actual = run(input);
    const expected = oracle(input);
    close(actual.depth, expected.depth, relative(expected.depth), 'sweep depth ' + line + '@' + angle);
    close(actual.setback, expected.setback, relative(expected.setback), 'sweep setback ' + line + '@' + angle);
    close(actual.perDegree, expected.perDegree, relative(expected.perDegree) * 1e3, 'sweep per-degree');
    close(actual.linePerDepth, expected.linePerDepth, relative(expected.linePerDepth), 'sweep line per depth');
    assert.ok(Math.abs(actual.depth * actual.depth + actual.setback * actual.setback - line * line) < 1e-6,
      'depth and setback close the triangle at ' + line + '@' + angle);
    assert.ok(actual.depth >= 0 && actual.setback >= 0, 'both legs stay non-negative');
    assert.equal(actual.target, null, 'no target when the field is empty');
    assert.equal(actual.requiredLine, null);
    assert.equal(actual.requiredAngle, null);
    swept += 1;
  }
}

// ---- Depth rises and setback falls with the angle at a fixed line out.
let previousDepth = -1;
let previousSetback = Infinity;
for (const angle of [1, 5, 10, 20, 30, 40, 50, 60, 70, 80, 89]) {
  const row = run({ units: 'ft', lineOut: '80', angle: String(angle), target: '' });
  assert.ok(row.depth > previousDepth, 'depth rises with the angle at ' + angle);
  assert.ok(row.setback < previousSetback, 'setback falls with the angle at ' + angle);
  previousDepth = row.depth;
  previousSetback = row.setback;
}

// ---- Targets, reachable and not.
const reachable = run({ units: 'ft', lineOut: '80', angle: '75', target: '60' });
close(reachable.requiredLine, 62.116570824604985, 1e-9, 'line for a 60 ft target at 75 degrees');
close(reachable.requiredAngle, 48.590377890729144, 1e-9, 'angle for a 60 ft target on 80 ft');
assert.equal(reachable.reachable, true);
assert.ok(reachable.summary.includes('or 48.6\u00b0 on the 80 ft already out'));

const unreachable = run({ units: 'ft', lineOut: '40', angle: '60', target: '80' });
assert.equal(unreachable.reachable, false);
assert.equal(unreachable.requiredAngle, null, 'no angle holds a target deeper than the line out');
close(unreachable.requiredLine, 92.37604307034013, 1e-9, 'the line the target would still need');
assert.ok(unreachable.summary.includes('is deeper than the line out, so no angle reaches it'));
assert.ok(unreachable.advisories.some((note) => note.includes('deeper than the whole line out')));

const exact = run({ units: 'm', lineOut: '100', angle: '45', target: '70.71067811865476' });
close(exact.requiredAngle, 45, 1e-9, 'a target equal to the depth sits on the entered angle');

// ---- Advisories.
assert.ok(run({ units: 'ft', lineOut: '300', angle: '4', target: '' })
  .advisories.some((note) => note.includes('almost flat')), 'a flat line warns about angle error');
assert.ok(run({ units: 'ft', lineOut: '20', angle: '82', target: '' })
  .advisories.some((note) => note.includes('close to vertical')), 'a steep line warns that setback is short');
assert.ok(run({ units: 'ft', lineOut: '600', angle: '30', target: '' })
  .advisories.some((note) => note.includes('bow at trolling speed')), 'a long line out warns about bow');
assert.ok(run({ units: 'ft', lineOut: '50', angle: '40', target: '45' })
  .advisories.some((note) => note.includes('steeper than most lines hold')), 'a steep target angle is flagged');

// ---- Units are labels only.
const metric = run({ units: 'm', lineOut: '50', angle: '40', target: '30' });
assert.equal(metric.units, 'm');
assert.equal(metric.unitLabel, 'm');
assert.equal(metric.depth, shipped.depth, 'the same numbers in metres give the same geometry');
assert.ok(metric.headline.endsWith(' m deep'));
assert.ok(metric.summary.includes('50 m of line at 40\u00b0'));
assert.equal(C.parseUnits('METRES').code, 'm');
assert.equal(C.parseUnits('').code, 'ft');
assert.equal(C.parseUnits('feet').word, 'feet');

// ---- Formatting helpers.
assert.equal(C.fixed1(36.869), '36.9');
assert.equal(C.fixed2(1.5), '1.5');
assert.equal(C.formatLength(32.139), '32.1');
assert.equal(C.formatLength(9.04), '9.04');
assert.equal(C.formatLength(1234.5), '1235');
assert.equal(C.formatAngle(0.5), '0.5');
assert.equal(C.formatAngle(89.5), '89.5');
assert.equal(C.MIN_LINE, 1);
assert.equal(C.MAX_LINE, 5000);
assert.equal(C.MIN_ANGLE, 0.5);
assert.equal(C.MAX_ANGLE, 89.5);

// ---- Refusals, each by name.
assert.equal(failure(mix({ lineOut: '' })), 'Enter the line out.');
assert.equal(failure(mix({ lineOut: 'fifty' })), 'The line out must be a number, in feet.');
assert.equal(failure(mix({ lineOut: '0.5' })), 'The line out must be between 1 and 5000 ft.');
assert.equal(failure(mix({ lineOut: '6000' })), 'The line out must be between 1 and 5000 ft.');
assert.equal(failure(mix({ units: 'm', lineOut: 'long' })), 'The line out must be a number, in metres.');
assert.equal(failure(mix({ units: 'm', lineOut: '0.5' })), 'The line out must be between 1 and 5000 m.');
assert.equal(failure(mix({ angle: '' })), 'Enter the line angle.');
assert.equal(failure(mix({ angle: 'flat' })), 'The line angle must be a number, in degrees.');
assert.equal(failure(mix({ angle: '0.2' })), 'The line angle must be between 0.5 and 89.5 degrees.');
assert.equal(failure(mix({ angle: '89.9' })), 'The line angle must be between 0.5 and 89.5 degrees.');
assert.equal(failure(mix({ target: 'deep' })), 'The target depth must be a number, in feet.');
assert.equal(failure(mix({ target: '0.5' })), 'The target depth must be between 1 and 5000 ft.');
assert.equal(failure(mix({ units: 'yds' })), 'Choose feet or metres.');

// ---- Catalog record and replay.
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record exists');
assert.equal(record.name, 'Trolling Depth Calculator');
assert.equal(record.category, 'Sports & Outdoors');
assert.equal(record.subcategory, 'Estimation & calculation');
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.equal(record.reviewedAt, null);
assert.equal(record.listed, true);
assert.equal(record.icon, '\u{1F3A3}');
assert.ok(record.description.length > 120, 'the description says what the tool does');
assert.ok(record.guidance.length > 80 && record.guidance.length < 500, 'guidance stays a banner');
assert.ok(record.method.length > 900, 'the method explains the arithmetic and its limits');
for (const phrase of ['sine', 'cosine', 'arcsine', 'pi over 180', 'no network']) {
  assert.ok(record.method.includes(phrase), 'the method states: ' + phrase);
}
assert.equal(record.sources.length, 0, 'bespoke arithmetic carries no invented citation');
const kinds = (kind) => record.testCases.filter((testCase) => testCase.kind === kind).length;
assert.equal(record.testCases.length, 25, 'catalog case count');
assert.equal(kinds('golden'), 6, 'six golden cases');
assert.equal(kinds('boundary'), 6, 'six boundary cases');
assert.equal(kinds('validation'), 13, 'thirteen validation cases');

let replayed = 0;
for (const testCase of record.testCases) {
  if (testCase.kind === 'validation') {
    assert.equal(failure(testCase.input), testCase.expectedError, testCase.name);
    continue;
  }
  const actual = run(testCase.input);
  const expectedOracle = oracle(testCase.input);
  for (const [key, expected] of Object.entries(testCase.expected)) {
    if (typeof expected === 'string') {
      assert.equal(actual[key], expected, testCase.name + ' ' + key);
      continue;
    }
    if (expected === null) {
      assert.equal(actual[key], null, testCase.name + ' ' + key);
      continue;
    }
    close(actual[key], expected, relative(expected), testCase.name + ' ' + key);
    replayed += 1;
  }
  close(actual.depth, expectedOracle.depth, relative(expectedOracle.depth), testCase.name + ' oracle depth');
  close(actual.setback, expectedOracle.setback, relative(expectedOracle.setback), testCase.name + ' oracle setback');
}
assert.ok(replayed >= 30, 'the replay checked the numeric fields');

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
for (const tag of ['sports-&-outdoors', 'fishing', 'trolling', 'lure-depth', 'line-angle']) {
  assert.ok(record.tags.includes(tag), 'new tag present: ' + tag);
}
assert.equal(catalog.tools.length, 3079, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2817, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Sports & Outdoors').length, 80,
  'Sports & Outdoors records');

// ---- Page contract: shared assets, labelled controls, no storage or network.
assert.ok(/<html lang="en">/.test(html), 'the page declares its language');
assert.ok(/name="viewport"/.test(html), 'the page is mobile-sized');
assert.ok(/name="description"/.test(html), 'the page has a description');
assert.ok(/\/assets\/style\.css/.test(html), 'the shared stylesheet is used');
assert.ok(/\/assets\/app\.js/.test(html), 'the shared header script is used');
assert.equal((html.match(/<h1/g) || []).length, 1, 'one page heading');
const markupIds = new Set([...html.matchAll(/\sid="([^"]+)"/g)].map((match) => match[1]));
const requestedIds = [...html.matchAll(/getElementById\("([^"]+)"\)/g)].map((match) => match[1]);
assert.ok(requestedIds.length >= 4, 'the page looks up its controls');
for (const id of requestedIds) assert.ok(markupIds.has(id), 'script looks up a missing element id: ' + id);
for (const field of ['units', 'line', 'angle', 'target']) {
  assert.ok(new RegExp('<label for="' + field + '">').test(html), 'the ' + field + ' field has a label');
}
assert.ok(/value="50"/.test(html), 'the shipped line out is in the markup');
assert.ok(/value="40"/.test(html), 'the shipped angle is in the markup');
assert.ok(/aria-live="polite"/.test(html), 'results are announced');
assert.ok(/role="alert"/.test(html), 'errors are announced');
assert.ok(/<caption>/.test(html) && /<th scope="col">/.test(html), 'the table is described');
assert.ok(/\.scope = "row"/.test(html), 'the rows are headed');
assert.ok(/dataset\.label/.test(html), 'the stacked mobile table labels its cells');
assert.ok(!/fetch\(|XMLHttpRequest|localStorage|sessionStorage|https?:\/\//.test(html), 'no network, storage or external URL');
assert.ok(!/<script[^>]+src="(?!\/assets\/)/.test(html), 'scripts are local');
assert.ok(!/on(click|input|change|submit)=/.test(html), 'no inline event handlers');
assert.ok(!/innerHTML|outerHTML|document\.write|eval\(|new Function/.test(html), 'no HTML sinks or eval');

console.log('trolling depth: ' + replayed + ' catalog fields, ' + swept + ' swept lines, '
  + record.testCases.length + ' cases');
