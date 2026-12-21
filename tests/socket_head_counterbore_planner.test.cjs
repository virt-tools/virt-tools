/* Socket head counterbore planner: the ISO 4762 and ISO 273 tables as
   transcribed, the bore and depth arithmetic in tenths of a millimetre, an
   independent integer oracle over a swept set of sizes and allowances, the
   length and engagement rules, the refusals, the catalog cases and the page
   contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'socket-head-counterbore-planner';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* counterbore-core:start */';
const endMarker = '/* counterbore-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(core), 'the core stays free of DOM access');
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = CounterboreCore;', sandbox);
const C = sandbox.module.exports;

const plain = (value) => JSON.parse(JSON.stringify(value));
const solve = (input) => plain(C.describe(input));
const failure = (input) => {
  try { C.describe(input); } catch (error) { return error.message; }
  return null;
};
const tenths = (value) => Math.round(Number(value) * 10);

// ---- The exported surface.
assert.equal(C.MAX_ALLOWANCE, 5);
assert.deepEqual(plain(Object.keys(C)).sort(), [
  'MAX_ALLOWANCE', 'MESSAGES', 'SIZES', 'describe', 'isNumber', 'round', 'sizeFor'
]);
assert.equal(C.SIZES.length, 10);

// ---- The transcribed tables: ISO 4762 head data and the ISO 273 medium holes.
const expected = [
  // id, label, nominal, pitch, headDiaMax, headDiaMin, headHeightMax, headHeightMin, hexKey, socketDepth, clearanceHole
  ['m3', 'M3', 3, 0.5, 5.5, 5.2, 3, 2.86, 2.5, 1.3, 3.4],
  ['m4', 'M4', 4, 0.7, 7, 6.64, 4, 3.82, 3, 2, 4.5],
  ['m5', 'M5', 5, 0.8, 8.5, 8.14, 5, 4.82, 4, 2.7, 5.5],
  ['m6', 'M6', 6, 1, 10, 9.64, 6, 5.82, 5, 3.3, 6.6],
  ['m8', 'M8', 8, 1.25, 13, 12.57, 8, 7.78, 6, 4.3, 9],
  ['m10', 'M10', 10, 1.5, 16, 15.57, 10, 9.78, 8, 5.5, 11],
  ['m12', 'M12', 12, 1.75, 18, 17.57, 12, 11.73, 10, 6.6, 13.5],
  ['m16', 'M16', 16, 2, 24, 23.48, 16, 15.73, 14, 8.8, 17.5],
  ['m20', 'M20', 20, 2.5, 30, 29.48, 20, 19.67, 17, 10.7, 22],
  ['m24', 'M24', 24, 3, 36, 35.38, 24, 23.67, 19, 12.9, 26]
];
const fields = ['id', 'label', 'nominal', 'pitch', 'headDiaMax', 'headDiaMin', 'headHeightMax',
  'headHeightMin', 'hexKey', 'socketDepth', 'clearanceHole'];
expected.forEach((row, index) => {
  const size = C.SIZES[index];
  fields.forEach((field, position) => {
    assert.equal(size[field], row[position], row[1] + ' ' + field);
  });
  assert.ok(size.headDiaMin < size.headDiaMax, row[1] + ' head diameter limits');
  assert.ok(size.headHeightMin < size.headHeightMax, row[1] + ' head height limits');
});
assert.equal(C.sizeFor('m6').label, 'M6');
assert.equal(C.sizeFor(' M8 ').label, 'M8');
assert.equal(failure({ size: 'm30', allowance: '0.3', depthAllowance: '0.2' }),
  'Choose a socket head size from M3 to M24.');

// ---- The shipped defaults, worked by hand.
const shipped = solve({ size: 'm6', allowance: '0.3', depthAllowance: '0.2', stack: '12', engagement: '10' });
assert.equal(shipped.label, 'M6');
assert.equal(shipped.boreDia, 10.3, '10.0 head plus 0.3 allowance');
assert.equal(shipped.boreDepth, 6.2, '6.0 head plus 0.2 depth allowance');
assert.equal(shipped.radialClearance, 0.15);
assert.equal(shipped.clearanceHole, 6.6);
assert.equal(shipped.hexKey, 5);
assert.equal(shipped.socketDepth, 3.3);
assert.equal(shipped.lengthMin, 22);
assert.equal(shipped.lengthMm, 22, 'a whole length gains nothing');
assert.equal(shipped.engagementRatio, 1.67, '10 mm on a 6 mm thread');
assert.equal(shipped.plateUnderHead, 5.8, '12 mm stack less the 6.2 mm bore');
assert.deepEqual(shipped.warnings, []);
assert.equal(shipped.rows.length, 10);
assert.equal(shipped.rows.filter((row) => row.selected).length, 1);
assert.equal(shipped.rows.find((row) => row.selected).label, 'M6');

// ---- A flush head has no depth allowance, and a tight bore still clears.
const flush = solve({ size: 'm3', allowance: '0.1', depthAllowance: '0', stack: '8', engagement: '6' });
assert.equal(flush.boreDia, 5.6);
assert.equal(flush.boreDepth, 3, 'zero depth allowance leaves the maximum head height');
assert.equal(flush.plateUnderHead, 5);
assert.equal(flush.engagementRatio, 2);

// ---- No stack and no engagement leaves the length fields empty.
const bare = solve({ size: 'm12', allowance: '2.5', depthAllowance: '0.9' });
assert.equal(bare.boreDia, 20.5);
assert.equal(bare.boreDepth, 12.9);
assert.equal(bare.lengthMin, null);
assert.equal(bare.lengthMm, null);
assert.equal(bare.engagementRatio, null);
assert.equal(bare.plateUnderHead, null);
assert.deepEqual(bare.warnings, []);

// ---- An independent integer model in tenths of a millimetre.
const oracle = (input) => {
  const size = C.SIZES.find((item) => item.id === String(input.size).toLowerCase());
  const allowance = tenths(input.allowance);
  const depthAllowance = tenths(input.depthAllowance);
  const head = tenths(size.headDiaMax);
  const height = tenths(size.headHeightMax);
  const boreDepth = height + depthAllowance;
  const out = {
    boreDia: (head + allowance) / 10,
    boreDepth: boreDepth / 10,
    clearanceHole: size.clearanceHole
  };
  const stack = input.stack === undefined || input.stack === null || String(input.stack) === ''
    ? null : Number(input.stack);
  const engagement = input.engagement === undefined || input.engagement === null || String(input.engagement) === ''
    ? null : Number(input.engagement);
  if (stack !== null && engagement !== null) {
    out.lengthMm = Math.ceil((stack + engagement) / 10);
    out.plateUnderHead = (stack - boreDepth) / 10;
    out.engagementRatio = Math.round((engagement * 10) / size.nominal) / 100;
    out.warns = out.engagementRatio < 1 || out.plateUnderHead <= 0;
  }
  return out;
};
let seed = 20261216;
const next = () => {
  seed = (seed * 1103515245 + 12345) % 2147483648;
  return seed / 2147483648;
};
let swept = 0;
for (let index = 0; index < 240; index += 1) {
  const size = C.SIZES[Math.floor(next() * 10)];
  const allowance = 1 + Math.floor(next() * 50);
  const depthAllowance = Math.floor(next() * 51);
  const withLength = next() < 0.7;
  const stack = withLength ? 21 + Math.floor(next() * 300) : null;
  const engagement = withLength ? 1 + Math.floor(next() * 240) : null;
  const input = {
    size: size.id,
    allowance: (allowance / 10).toFixed(1),
    depthAllowance: (depthAllowance / 10).toFixed(1),
    stack: stack === null ? '' : (stack / 10).toFixed(1),
    engagement: engagement === null ? '' : (engagement / 10).toFixed(1)
  };
  const actual = solve(input);
  const model = oracle({ ...input, stack, engagement });
  assert.equal(actual.boreDia, model.boreDia, 'bore ' + JSON.stringify(input));
  assert.equal(actual.boreDepth, model.boreDepth, 'depth ' + JSON.stringify(input));
  assert.equal(actual.clearanceHole, model.clearanceHole, 'clearance ' + JSON.stringify(input));
  if (withLength) {
    assert.equal(actual.lengthMm, model.lengthMm, 'length ' + JSON.stringify(input));
    assert.equal(actual.plateUnderHead, model.plateUnderHead, 'plate ' + JSON.stringify(input));
    assert.equal(actual.engagementRatio, model.engagementRatio, 'ratio ' + JSON.stringify(input));
    assert.equal(actual.warnings.length > 0, model.warns, 'warning ' + JSON.stringify(input));
  } else {
    assert.equal(actual.lengthMm, null, 'no length ' + JSON.stringify(input));
    assert.deepEqual(actual.warnings, []);
  }
  assert.ok(actual.boreDia > size.headDiaMax, 'the bore always clears the head');
  assert.ok(actual.boreDepth >= size.headHeightMax, 'the bore always hides the head');
  assert.equal(actual.rows.length, 10);
  swept += 1;
}
assert.equal(swept, 240);

// ---- The two warnings.
const shallow = solve({ size: 'm5', allowance: '0.3', depthAllowance: '1.4', stack: '5.5', engagement: '5' });
assert.equal(shallow.boreDepth, 6.4);
assert.equal(shallow.plateUnderHead, -0.9);
assert.equal(shallow.warnings.length, 1);
assert.match(shallow.warnings[0], /nothing is left under the head/);
const light = solve({ size: 'm8', allowance: '0.3', depthAllowance: '0.2', stack: '10', engagement: '4' });
assert.equal(light.engagementRatio, 0.5);
assert.equal(light.warnings.length, 1);
assert.match(light.warnings[0], /at least 1 x d/);

// ---- The refusals.
assert.equal(failure({ size: 'm6', allowance: '', depthAllowance: '0.2' }),
  'Enter the counterbore diameter allowance.');
assert.equal(failure({ size: 'm6', allowance: 'wide', depthAllowance: '0.2' }),
  'Write the diameter allowance as a number, for example 0.3.');
assert.equal(failure({ size: 'm6', allowance: '0', depthAllowance: '0.2' }),
  'The diameter allowance must be above zero and no more than 5 mm, so the bore clears the head.');
assert.equal(failure({ size: 'm6', allowance: '6', depthAllowance: '0.2' }),
  'The diameter allowance must be above zero and no more than 5 mm, so the bore clears the head.');
assert.equal(failure({ size: 'm6', allowance: '0.3', depthAllowance: '' }),
  'Enter the depth allowance, or zero for a head that sits flush.');
assert.equal(failure({ size: 'm6', allowance: '0.3', depthAllowance: '-0.1' }),
  'Write the depth allowance as a number, for example 0.2.');
assert.equal(failure({ size: 'm6', allowance: '0.3', depthAllowance: '5.5' }),
  'The depth allowance must be between 0 and 5 mm.');
assert.equal(failure({ size: 'm6', allowance: '0.3', depthAllowance: '0.2', stack: '12' }),
  'Enter both the stack thickness and the engagement, or leave both empty.');
assert.equal(failure({ size: 'm6', allowance: '0.3', depthAllowance: '0.2', engagement: '10' }),
  'Enter both the stack thickness and the engagement, or leave both empty.');
assert.equal(failure({ size: 'm6', allowance: '0.3', depthAllowance: '0.2', stack: 'thick', engagement: '10' }),
  'Write the stack thickness as a number, for example 12.');
assert.equal(failure({ size: 'm6', allowance: '0.3', depthAllowance: '0.2', stack: '0', engagement: '10' }),
  'The stack thickness must be above zero.');
assert.equal(failure({ size: 'm6', allowance: '0.3', depthAllowance: '0.2', stack: '12', engagement: 'deep' }),
  'Write the engagement as a number, for example 10.');
assert.equal(failure({ size: 'm6', allowance: '0.3', depthAllowance: '0.2', stack: '12', engagement: '0' }),
  'The engagement must be above zero.');
assert.equal(failure({ size: 'm6', allowance: -1, depthAllowance: '0.2' }),
  'The diameter allowance must be above zero and no more than 5 mm, so the bore clears the head.');
// Both optional fields empty is accepted, not refused.
assert.equal(solve({ size: 'm6', allowance: '0.3', depthAllowance: '0.2', stack: '', engagement: '' }).lengthMm, null);

// ---- The catalog record and its cases.
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const matches = catalog.tools.filter((tool) => tool.slug === slug);
assert.equal(matches.length, 1, 'slug must exist exactly once');
const entry = matches[0];
assert.equal(entry.name, 'Socket Head Counterbore Planner');
assert.equal(entry.category, 'Mechanical & Structural Engineering');
assert.equal(entry.subcategory, 'Estimation & calculation');
assert.equal(entry.risk, 'low');
assert.equal(entry.maturity, 'draft');
assert.equal(entry.reviewedAt, null);
assert.equal(entry.listed, true);
assert.equal(entry.legacyCategory, null);
assert.equal(new Set(entry.tags).size, entry.tags.length, 'duplicate tags');
assert.equal(new Set(entry.aliases).size, entry.aliases.length, 'duplicate aliases');
assert.ok(entry.guidance.length > 200 && entry.guidance.length < 520, 'guidance stays a banner');
assert.ok(entry.method.length > 900, 'method must document the model and its limits');
assert.match(entry.method, /ISO 4762/);
assert.match(entry.method, /ISO 273/);
assert.match(entry.method, /does not check strength/);
assert.equal(entry.sources.length, 2);
assert.ok(entry.sources.every((source) => /^https:\/\//.test(source.url)), 'https sources');
assert.ok(entry.sources.some((source) => /cap_screws\.htm$/.test(source.url)), 'the ISO 4762 table is cited');
assert.ok(entry.sources.some((source) => /Head_Clearances\.html$/.test(source.url)), 'the clearance table is cited');
assert.equal(entry.testCases.filter((testCase) => testCase.kind === 'golden').length, 8);
assert.equal(entry.testCases.filter((testCase) => testCase.kind === 'validation').length, 13);

for (const testCase of entry.testCases) {
  if (testCase.kind === 'validation') {
    assert.equal(failure(testCase.input), testCase.expectedError, testCase.name);
    continue;
  }
  const answer = solve(testCase.input);
  for (const [field, value] of Object.entries(testCase.expected)) {
    assert.equal(answer[field], value, testCase.name + ' ' + field);
  }
}

// ---- Catalog totals and the Mechanical & Structural Engineering count.
assert.equal(catalog.tools.length, 3138, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2876, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Mechanical & Structural Engineering').length, 80,
  'Mechanical & Structural Engineering count');

// ---- The new name and aliases belong to no other tool.
const others = new Map();
for (const tool of catalog.tools) {
  if (tool.slug === slug) continue;
  for (const value of [tool.name, ...(tool.aliases || [])]) {
    others.set(value.toLowerCase(), tool.slug);
  }
}
for (const value of [entry.name, ...entry.aliases]) {
  assert.ok(!others.has(value.toLowerCase()), 'name or alias already used: ' + value);
}

// ---- The page contract.
assert.match(html, /<html lang="en">/, 'language');
assert.match(html, /name="viewport"/, 'viewport');
assert.match(html, /\/assets\/style\.css/, 'shared stylesheet');
assert.match(html, /<main>/, 'main landmark');
assert.match(html, /<h1>Socket Head Counterbore Planner<\/h1>/, 'page heading');
assert.match(html, /id="err" role="alert" aria-live="polite"/, 'live error region');
assert.match(html, /id="out" hidden aria-live="polite"/, 'live result region');
assert.ok(!/https?:\/\//.test(html), 'no third-party reference on the page');
assert.ok(!/eval\(|new Function/.test(html), 'no eval');
assert.ok(!/\son(?:click|change|input|submit|load|error|focus|blur|reset)\s*=/i.test(html),
  'no inline event handlers');
assert.match(html, /@media \(max-width:560px\)/, 'the layout stacks on a phone');
assert.match(html, /min-height:44px/, 'touch targets');
for (const id of ['cb-form', 'size', 'bore', 'depth', 'stack', 'engagement', 'run', 'reset',
  'err', 'out', 'headline', 'sub', 'fact-head', 'fact-height', 'fact-bore', 'fact-depth',
  'fact-clearance', 'fact-key', 'fact-socket', 'fact-pitch', 'fact-length', 'fact-engagement',
  'fact-plate', 'warn', 'tab', 'tab-body', 'tab-title', 'method']) {
  assert.match(html, new RegExp('id="' + id + '"'), 'missing control ' + id);
}
assert.match(html, /<button type="submit" id="run">Calculate counterbore<\/button>/, 'submit button');
assert.match(html, /<button type="reset" id="reset"/, 'reset button');
assert.match(html, /<table class="ctab" id="tab" aria-labelledby="tab-title">/, 'size table');
assert.match(html, /<label class="f" for="size">Socket head size<\/label>/, 'labelled size select');
assert.match(html, /var DEFAULTS = \{/, 'the sample ships with the page');
assert.match(html, /id="tab-body"/, 'the table body is built from the table');
assert.match(html, /4762/, 'the head standard is named on the page');
assert.match(html, /273/, 'the clearance standard is named on the page');
assert.match(html, /class="legend"/, 'the form explains itself');

console.log('socket head counterbore planner: ok');
