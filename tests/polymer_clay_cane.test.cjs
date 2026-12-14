/* Regression checks for the polymer clay cane reduction calculator: the shipped catalog
   cases, an independent volume model, the stage plan, unit invariance across millimetres
   and inches, the refusals, the formatting helpers and the page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'polymer-clay-cane-calculator';
const pagePath = path.join(root, 'frontend/tools', slug, 'index.html');
const html = fs.readFileSync(pagePath, 'utf8');
const startMark = '/* cane-core:start */';
const endMark = '/* cane-core:end */';
const start = html.indexOf(startMark);
const end = html.indexOf(endMark);
assert.ok(start > -1 && end > start, 'core markers missing');
const coreSource = html.slice(start, end + endMark.length);
assert.ok(!/document\.|window\.|localStorage|sessionStorage|fetch\(|XMLHttpRequest/.test(coreSource),
  'the core stays free of DOM, storage and network access');
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(coreSource + '\nmodule.exports = CaneCore;', sandbox);
const C = sandbox.module.exports;

const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record missing');
assert.equal(record.listed, true);
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.equal(record.category, 'Crafts & Hobbies');
assert.equal(record.subcategory, 'Polymer Clay');
assert.deepEqual(record.sources, [], 'bespoke geometry carries no citation');
assert.ok(record.method.length > 400 && record.method.length < 2200, 'method is a full explanation');
assert.ok(record.guidance.length > 80 && record.guidance.length < 500, 'guidance fits the banner');
assert.ok(record.testCases.filter((one) => one.kind === 'golden').length >= 5);
assert.ok(record.testCases.filter((one) => one.kind === 'boundary').length >= 3);
assert.ok(record.testCases.filter((one) => one.kind === 'validation').length >= 4);

// No other record claims the slug, the name or a distinctive tag.
for (const other of catalog.tools) {
  if (other.slug === slug) continue;
  assert.notEqual(other.name.toLowerCase(), record.name.toLowerCase(), 'name is unique: ' + other.slug);
  for (const alias of record.aliases) {
    assert.ok(!other.aliases.map((value) => value.toLowerCase()).includes(alias.toLowerCase()),
      'alias is unique: ' + alias + ' in ' + other.slug);
  }
  for (const tag of ['polymer-clay', 'clay-cane', 'millefiori', 'cane-reduction']) {
    assert.ok(!other.tags.includes(tag), tag + ' tag is unique: ' + other.slug);
  }
}

const failure = (input) => {
  try {
    C.compute(input);
  } catch (error) {
    return error.message;
  }
  return null;
};

// ---- Library surface.
assert.deepEqual(Array.from(C.FIELDS), ['d0', 'l0', 'd1', 'slice', 'unit']);
assert.equal(C.MM_PER_IN, 25.4);
assert.equal(C.MAX_STAGE, 3);
assert.equal(C.MAX_RATIO, 50);
assert.deepEqual(Array.from(C.BOUNDS.d0), [3, 100]);
assert.deepEqual(Array.from(C.BOUNDS.l0), [3, 500]);
assert.deepEqual(Array.from(C.BOUNDS.d1), [0.5, 100]);
assert.deepEqual(Array.from(C.BOUNDS.slice), [0.5, 50]);

// ---- Catalog cases replay through the core.
for (const testCase of record.testCases) {
  if (testCase.expectedError !== undefined) {
    assert.equal(failure(testCase.input), testCase.expectedError, testCase.name);
    continue;
  }
  const result = JSON.parse(JSON.stringify(C.compute(testCase.input)));
  for (const [key, value] of Object.entries(testCase.expected)) {
    assert.equal(result[key], value, testCase.name + ': ' + key);
  }
}

// ---- Independent volume model: area times length is constant.
const close = (actual, expected, tolerance, label) => {
  assert.ok(Math.abs(actual - expected) <= tolerance, label + ': ' + actual + ' vs ' + expected);
};
const lengthFromArea = (input) => {
  const d0 = Number(input.d0), d1 = Number(input.d1), l0 = Number(input.l0);
  const area0 = Math.PI * (d0 / 2) * (d0 / 2);
  const area1 = Math.PI * (d1 / 2) * (d1 / 2);
  return { length: l0 * area0 / area1, area1 };
};
for (const input of [
  { d0: '10', l0: '10', d1: '5', slice: '2', unit: 'mm' },
  { d0: '10', l0: '10', d1: '10', slice: '2', unit: 'mm' },
  { d0: '37.5', l0: '61.25', d1: '7.5', slice: '1.5', unit: 'mm' },
  { d0: '2', l0: '4', d1: '0.5', slice: '0.25', unit: 'in' }
]) {
  if (input.d1 === input.d0) continue;
  const model = lengthFromArea(input);
  const result = C.compute(input);
  const tolerance = input.unit === 'in' ? 0.005 : 0.05;
  close(result.length, model.length, tolerance, 'length follows from equal volume');
  const areaRatio = result.areaBefore / result.areaAfter;
  const expectedRatio = (Number(input.d0) / Number(input.d1)) ** 2;
  close(areaRatio, expectedRatio, expectedRatio * 0.005 + 0.02, 'area ratio is the square of the diameter ratio');
  const volume = result.l0 * result.areaBefore;
  close(result.length * result.areaAfter, volume, volume * 0.01, 'volume after equals volume before');
}

// ---- The arithmetic scales exactly with the squared ratio.
for (const [from, to, factor] of [['10', '5', 4], ['10', '10', 1], ['30', '10', 9], ['50', '5', 100]]) {
  if (from === to) continue;
  const result = C.compute({ d0: from, l0: '12.5', d1: to, slice: '1', unit: 'mm' });
  close(result.length, 12.5 * factor, 0.05, from + ' to ' + to);
  close(result.patternWidth, 100 / Math.sqrt(factor), 0.1, 'pattern width');
  close(result.patternArea, 100 / factor, 0.1, 'pattern area');
  close(result.gained, result.length - 12.5, 0.11, 'gained is the difference');
}

// ---- Slices floor the reduced length.
for (const [length, slice, expected] of [[1388.8, 3, 462], [320, 3, 106], [45, 45, 1], [108, 0.5, 216]]) {
  const result = C.compute({ d0: '25', l0: String(length * 4 / 16), d1: '12.5', slice: String(slice), unit: 'mm' });
  close(result.slices, expected, 1, 'slice count near the expected value');
}
const exactSlice = C.compute({ d0: '30', l0: '20', d1: '20', slice: '45', unit: 'mm' });
assert.equal(exactSlice.slices, 1, 'one whole slice exactly');
const justUnder = C.compute({ d0: '30', l0: '19.9', d1: '20', slice: '45', unit: 'mm' });
assert.equal(justUnder.slices, 0, 'a slice longer than the cane yields none');

// ---- Stage plan: equal geometric steps, no step beyond 3:1.
const staged = C.compute({ d0: '50', l0: '100', d1: '5', slice: '2', unit: 'mm' });
assert.equal(staged.stageCount, 3);
assert.equal(staged.stages.length, 3);
close(staged.stages[0].diameter, 50 * (5 / 50) ** (1 / 3), 0.01, 'first stage diameter');
close(staged.stages[2].diameter, 5, 0.01, 'the last stage reaches the target');
close(staged.stages[2].length, staged.length, 0.05, 'the last stage length is the result');
let previous = 50;
for (const step of staged.stages) {
  assert.ok(step.diameter < previous + 1e-9, 'diameters fall stage by stage');
  assert.ok(previous / step.diameter <= 3 + 1e-6, 'no stage exceeds 3:1');
  assert.ok(step.length > 0, 'a stage has a positive length');
  previous = step.diameter;
}
close(staged.stages[0].length, 100 * (50 / staged.stages[0].diameter) ** 2, 5, 'stage length follows the diameter');
const single = C.compute({ d0: '10', l0: '200', d1: '8', slice: '5', unit: 'mm' });
assert.equal(single.stageCount, 1, 'a 1.25:1 reduction needs one stage');
assert.equal(C.compute({ d0: '50', l0: '10', d1: '1', slice: '5', unit: 'mm' }).stageCount, 4,
  'a 50:1 reduction takes four stages');

// ---- The same physical cane reads the same in either unit.
const inMm = C.compute({ d0: '25.4', l0: '101.6', d1: '6.35', slice: '3.175', unit: 'mm' });
const inIn = C.compute({ d0: '1', l0: '4', d1: '0.25', slice: '0.125', unit: 'in' });
close(inMm.length, inIn.length * 25.4, 0.2, 'unit invariance of the length');
assert.equal(inMm.slices, inIn.slices, 'unit invariance of the slice count');
assert.equal(inMm.ratio, inIn.ratio, 'unit invariance of the ratio');
close(inMm.areaBefore / (25.4 * 25.4), inIn.areaBefore, 0.002, 'unit invariance of the area');

// ---- Random sweep against the closed form and the stage invariants.
let seed = 20261214;
const rnd = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
let swept = 0;
while (swept < 150) {
  const unit = swept % 2 ? 'in' : 'mm';
  const f = unit === 'in' ? 25.4 : 1;
  const d0 = (3 + rnd() * 97) / f;
  const d1 = d0 / (1.05 + rnd() * 45);
  if (d1 * f < 0.5) continue;
  const l0 = (3 + rnd() * 497) / f;
  const slice = (0.5 + rnd() * 40) / f;
  const input = { d0: d0.toFixed(3), l0: l0.toFixed(3), d1: d1.toFixed(3), slice: slice.toFixed(3), unit };
  const ratio = Number(input.d0) / Number(input.d1);
  if (ratio > 50) continue;
  const result = C.compute(input);
  const lengthMm = Number(input.l0) * (unit === 'in' ? 25.4 : 1) * ratio * ratio;
  const length = lengthMm / (unit === 'in' ? 25.4 : 1);
  close(result.length, length, unit === 'in' ? 0.005 : 0.05, 'swept length ' + JSON.stringify(input));
  assert.equal(result.slices, Math.floor(length / Number(input.slice) + 1e-9), 'swept slices');
  assert.equal(result.stageCount, Math.min(6, Math.max(1, Math.ceil(Math.log(ratio) / Math.log(3) - 1e-9))),
    'swept stage count');
  assert.ok(result.stageCount <= 6, 'the bounds keep the stage plan to six steps');
  swept += 1;
}

// ---- Refusals.
assert.equal(failure({ d0: '25', l0: '80', d1: '', slice: '3', unit: 'mm' }),
  'Enter the target diameter in millimetres.');
assert.equal(failure({ d0: '1', l0: '4', d1: '   ', slice: '0.125', unit: 'in' }),
  'Enter the target diameter in inches.');
assert.equal(failure({ d0: '-5', l0: '80', d1: '6', slice: '3', unit: 'mm' }),
  'The starting diameter must be a positive number, such as 25 or 0.75.');
assert.equal(failure({ d0: '1.2.3', l0: '80', d1: '6', slice: '3', unit: 'mm' }),
  'The starting diameter must be a positive number, such as 25 or 0.75.');
assert.equal(failure({ d0: '0', l0: '80', d1: '6', slice: '3', unit: 'mm' }),
  'The starting diameter must be between 3 and 100 millimetres.');
assert.equal(failure({ d0: '101', l0: '80', d1: '6', slice: '3', unit: 'mm' }),
  'The starting diameter must be between 3 and 100 millimetres.');
assert.equal(failure({ d0: '25', l0: '80', d1: '6', slice: '60', unit: 'mm' }),
  'The slice thickness must be between 0.5 and 50 millimetres.');
assert.equal(failure({ d0: '60', l0: '80', d1: '1', slice: '3', unit: 'mm' }),
  'That is more than a 50:1 reduction, further than a single cane can be taken. Check the two diameters, or reduce in stages from a larger cane.');
assert.ok(failure({ d0: '1', l0: '4', d1: '0.25', slice: '0.125', unit: 'in' }) === null,
  'the inch bounds accept the inch sample');

// ---- Formatting helpers.
assert.equal(C.lengthText(1388.9, 'mm'), '1,388.9 mm');
assert.equal(C.lengthText(50.4, 'in'), '50.40 in');
assert.equal(C.areaText(490.9, 'mm'), '490.9 mm\u00b2');
assert.equal(C.areaText(0.785, 'in'), '0.785 in\u00b2');
assert.equal(C.sliceText(1), '1 slice');
assert.equal(C.sliceText(2500000), '2,500,000 slices');
assert.equal(C.ratioText(4.167), '4.17 : 1');
assert.equal(C.ratioText(1.004), '1.004 : 1');
assert.equal(C.percentText(24), '24.0%');
assert.equal(C.percentText(0), '<0.1%');
assert.equal(C.plain(25, 'mm'), '25 mm');
assert.equal(C.plain(6.35, 'mm'), '6.35 mm');

// ---- Page contract.
assert.ok(/<main>/.test(html), 'the page keeps the shared main element');
assert.ok(html.includes('[hidden]{display:none!important}'), 'hidden sections stay hidden under the shared table rules');
const inline = html.match(/<script(?![^>]*\bsrc=)[^>]*>/g) || [];
assert.equal(inline.length, 1, 'exactly one inline script');
const markup = html.replace(/<script[\s\S]*?<\/script>/g, '');
assert.ok(!/<\w+[^>]*\son[a-z]+\s*=/i.test(markup), 'no inline event handlers');
assert.ok(!/\b(?:fetch|XMLHttpRequest|localStorage|sessionStorage)\b/.test(markup), 'no network or storage calls');
assert.ok(!/https?:\/\//.test(markup), 'the page loads nothing off-site');
for (const id of ['unit', 'd0', 'l0', 'd1', 'slice', 'cane-form', 'out', 'facts', 'err', 'stage-body']) {
  assert.ok(html.includes('id="' + id + '"'), 'control ' + id + ' is present');
}
for (const id of ['unit', 'd0', 'l0', 'd1', 'slice']) {
  assert.ok(new RegExp('<label[^>]*\\bfor="' + id + '"').test(html), 'label for ' + id);
}
const ids = (html.match(/\bid="[^"]+"/g) || []).map((value) => value.slice(4, -1));
assert.equal(new Set(ids).size, ids.length, 'every id is unique');
assert.ok(html.includes('aria-live="polite"'), 'the result region announces changes');
assert.ok(/incompressible/.test(html), 'the page states the model it uses');

// The shipped defaults match the core's own table and the markup's selected options.
const defaults = C.DEFAULTS;
for (const key of ['d0', 'l0', 'd1', 'slice']) {
  assert.ok(new RegExp('id="' + key + '"[^>]*value="' + defaults[key].replace('.', '\\.') + '"').test(html),
    'the markup prefills ' + key + ' with the core default');
}
assert.equal((html.match(/<option[^>]*\bselected\b/g) || []).length, 1, 'exactly one option is selected');
assert.ok(/<option value="mm" selected>/.test(html), 'millimetres is the default unit');

// The suite's own catalog record stays the one this page ships.
assert.equal(catalog.tools.filter((tool) => tool.slug === slug).length, 1, 'one record for the slug');
assert.equal(catalog.tools.filter((tool) => tool.name === record.name).length, 1, 'one record for the name');
assert.ok(fs.existsSync(path.join(root, 'frontend/assets/tool-meta', slug + '.json')), 'generated meta exists');

console.log('polymer-clay-cane: ' + record.testCases.length + ' catalog cases, 150 swept cases, ' +
  'volume, stage, unit and refusal checks passed');
