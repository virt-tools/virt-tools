/* Exponential horn: replay the catalog cases, recompute the flare, length and
   mouth geometry independently, check the loading rule and the section table,
   exercise the refusals, and pin the page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'exponential-horn-calculator';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const start = html.indexOf('/* horn-core:start */');
const end = html.indexOf('/* horn-core:end */');
assert.ok(start > -1 && end > start, 'core markers missing');
const coreText = html.slice(start, html.indexOf('*/', end) + 2);
vm.runInThisContext(coreText + '\n;globalThis.__hornCore = HornCore;');
const C = globalThis.__hornCore;

const base = {
  mode: 'size', unit: 'mm', space: 'free',
  cutoff: '500', throat: '25.4', mouth: '218.4', length: '234.9'
};
const input = (over) => Object.assign({}, base, over || {});
const run = (over) => C.compute(input(over));
const failure = (over) => {
  try { run(over); return null; } catch (error) { return error.message; }
};
const near = (actual, expected, label, tolerance) => {
  const slack = (tolerance || 1e-9) * Math.abs(expected) + 1e-9;
  assert.ok(Math.abs(actual - expected) <= slack, `${label}: ${actual} != ${expected}`);
};

// ---- Constants, defaults and the ranges the page accepts.
assert.equal(C.SPEED, 343, 'speed of sound');
assert.equal(C.MM_PER_IN, 25.4, 'millimetres per inch');
assert.deepEqual(C.POSITIONS, [0, 25, 50, 75, 100], 'section grid');
assert.equal(C.SPACES.length, 4, 'four radiation spaces');
assert.deepEqual(C.SPACES.map((space) => space.factor), [1, 2, 4, 8], 'space factors');
assert.deepEqual(C.SPACES.map((space) => space.id), ['free', 'floor', 'wall', 'corner']);
assert.deepEqual(C.CUTOFF, [20, 5000], 'cutoff range');
assert.deepEqual(C.LIMITS.mm.throat, [2, 200]);
assert.deepEqual(C.LIMITS.mm.mouth, [5, 3000]);
assert.deepEqual(C.LIMITS.mm.length, [10, 5000]);
assert.deepEqual(C.LIMITS.in.throat, [0.08, 7.87]);
assert.deepEqual(C.DEFAULTS, { mode: 'size', unit: 'mm', space: 'free',
  cutoff: '500', throat: '25.4', mouth: '218.4', length: '234.9' });

// ---- The shipped default by hand: 500 Hz from a 25.4 mm throat in free space.
const f = 500;
const c = 343;
const dT = 0.0254;
const dm = c / (Math.PI * f);
const m = 4 * Math.PI * f / c;
const L = 2 * Math.log(dm / dT) / m;
const shipped = run({});
near(shipped.flare, m, 'flare by hand', 1e-3);
assert.equal(Number((L * 1000).toFixed(1)), shipped.length, 'length by hand');
near(shipped.cutoff, f, 'cutoff by hand');
assert.equal(Number((Math.PI * dm * dm / 4 * 1e4).toFixed(2)), shipped.mouthArea, 'mouth area by hand');
assert.equal(Number((Math.PI * dT * dT / 4 * 1e4).toFixed(2)), shipped.throatArea, 'throat area by hand');
assert.equal(Number(Math.pow(dm / dT, 2).toFixed(1)), shipped.areaRatio, 'area ratio by hand');
near(shipped.loading, 1, 'the sized mouth sits on the loading rule', 1e-9);
assert.equal(shipped.flare, 18.32);
assert.equal(shipped.length, 234.9);
assert.equal(shipped.areaRatio, 73.9);
assert.equal(shipped.throatArea, 5.07);
assert.equal(shipped.mouthArea, 374.49);
assert.equal(shipped.doubling, 37.8);
assert.equal(shipped.loading, 1);
assert.equal(shipped.mouthText, '218.4 mm');
assert.equal(shipped.lengthText, '234.9 mm');
assert.equal(shipped.throatAreaText, '5.07 cm²');
assert.equal(shipped.mouthAreaText, '374.49 cm²');
assert.equal(shipped.doublingText, '37.8 mm');
assert.equal(shipped.headline, 'A 218.4 mm mouth at the end of a 234.9 mm horn loads down to 500 Hz');
assert.equal(shipped.verdict,
  'The mouth is one wavelength around at the cutoff, the usual minimum for a horn in free space.');
assert.equal(shipped.table.length, 5, 'five sections');
assert.equal(shipped.warnings.length, 0, 'the default needs no warning');

// ---- King's published 100 Hz design (Horn Physics, section 5) uses 344 m/s and
// gives m = 3.653 m^-1 and a 0.942 m^2 mouth; the page's constant sits inside 0.4 %.
assert.equal(Number((4 * Math.PI * 100 / 344).toFixed(3)), 3.653, 'King flare constant');
assert.equal(Number((Math.pow(344 / 200, 2) / Math.PI).toFixed(3)), 0.942, 'King mouth area');
const hundred = run({ cutoff: '100', throat: '50.8' });
near(hundred.flare, 4 * Math.PI * 100 / 343, 'page flare at 100 Hz', 5e-3);
assert.ok(Math.abs(hundred.flare - 3.653) / 3.653 < 0.004, 'within 0.4 % of the paper');
near(hundred.mouthArea / 10000, Math.pow(343 / 200, 2) / Math.PI, 'mouth area at 100 Hz', 1e-3);

// ---- Each halving of the solid angle shrinks the mouth by sqrt(2) in diameter.
const onFloor = run({ space: 'floor' });
const onWall = run({ space: 'wall' });
const corner = run({ space: 'corner' });
near(onFloor.mouthArea, shipped.mouthArea / 2, 'a floor halves the mouth area', 1e-3);
near(onWall.mouthArea, shipped.mouthArea / 4, 'a wall quarters it', 1e-3);
near(corner.mouthArea, shipped.mouthArea / 8, 'a corner eighthss it', 1e-3);
const floorLength = 2 * Math.log(dm / Math.SQRT2 / dT) / m;
near(onFloor.length, floorLength * 1000, 'the floor shortens the horn', 5e-3);
assert.equal(corner.loading, 1, 'a corner mouth is still on the rule');
assert.match(onFloor.verdict, /the floor mirrors the mouth/);
assert.match(onWall.verdict, /floor and the wall both mirror/);
assert.match(corner.verdict, /corner mirrors the mouth on three sides/);

// ---- Inches and millimetres describe the same horn.
const inches = run({ unit: 'in', throat: '1' });
assert.equal(inches.mouthArea, shipped.mouthArea, 'inch and metric mouths agree');
assert.equal(inches.length, Number((234.9 / 25.4).toFixed(1)), 'inch and metric lengths agree');
assert.equal(inches.mouthText, '8.597 in');
assert.equal(inches.lengthText, '9.25 in');

// ---- Check mode inverts the same equations.
const checked = run({ mode: 'check' });
near(checked.cutoff, 500, 'check mode recovers the cutoff', 1e-3);
near(checked.flare, shipped.flare, 'check mode recovers the flare', 1e-4);
near(checked.loading, 1, 'the default mouth loads as the flare asks', 1e-6);
near(checked.effective, checked.cutoff / checked.loading, 'the held frequency is cutoff over loading', 1e-3);
const undersized = run({ mode: 'check', mouth: '150' });
assert.equal(undersized.cutoff, 412.7);
assert.equal(undersized.loading, 0.57);
assert.equal(undersized.effective, 727.9);
assert.equal(undersized.length, 234.9);
assert.match(undersized.verdict, /loads only above 727.9 Hz/);
assert.equal(undersized.warnings.length, 1);
assert.match(undersized.warnings[0], /stops loading at 727.9 Hz/);
assert.match(undersized.warnings[0], /264.5 mm mouth would hold/);
const oversized = run({ mode: 'check', mouth: '400', length: '200' });
assert.equal(oversized.cutoff, 752.4);
assert.equal(oversized.loading, 2.76);
assert.match(oversized.verdict, /larger than the loading rule needs/);
assert.equal(oversized.warnings.length, 0);
const thin = run({ mode: 'check', mouth: '400', length: '2000' });
assert.ok(thin.cutoff < 100, 'a long gentle flare cuts off low');

// ---- The section table: five rows, throat to mouth, monotonic, areas follow the diameter.
const table = shipped.table;
assert.deepEqual(table.map((row) => row.position), [0, 25, 50, 75, 100]);
assert.deepEqual(table.map((row) => row.positionText), ['0%', '25%', '50%', '75%', '100%']);
assert.equal(table.filter((row) => row.end).length, 1, 'one row marks the mouth');
assert.equal(table[4].end, true);
assert.equal(table[0].diameterText, '25.4 mm', 'the first section is the throat');
assert.equal(table[4].diameterText, '218.4 mm', 'the last section is the mouth');
assert.equal(table[0].areaText, '5.07 cm²');
assert.equal(table[4].areaText, '374.49 cm²');
const areas = table.map((row) => parseFloat(row.areaText));
assert.deepEqual(areas, areas.slice().sort((a, b) => a - b), 'the sections grow');
const diameters = table.map((row) => parseFloat(row.diameterText));
for (let index = 0; index < table.length; index += 1) {
  const fromDiameter = Math.PI * diameters[index] * diameters[index] / 4 / 100;
  near(areas[index], fromDiameter, `section ${index} area from its diameter`, 1e-2);
  const expectedDiameter = dT * 1000 * Math.exp(m * (L * table[index].position / 100) / 2);
  near(diameters[index], expectedDiameter, `section ${index} diameter`, 1e-3);
}
assert.equal(table[3].distanceText, '176.2 mm');
assert.equal(run({ cutoff: '20', throat: '50.8' }).table[4].areaText, '23.41 m²',
  'a huge mouth is reported in square metres');
assert.match(run({ cutoff: '20', throat: '50.8' }).warnings.join(' '), /room-sized/);

// ---- Formatting boundaries.
assert.equal(C.areaText(0), '0.00 cm²');
assert.equal(C.areaText(9999.996), '1.00 m²');
assert.equal(C.areaText(1234.5), '1234.50 cm²');
assert.equal(C.diameterText(0.218361, 'mm'), '218.4 mm');
assert.equal(C.diameterText(0.0254, 'in'), '1.000 in');
assert.equal(C.lengthText(0.999, 'mm'), '999.0 mm');
assert.equal(C.lengthText(1, 'mm'), '1.00 m');
assert.equal(C.lengthText(2.5, 'in'), '2.50 m');

// ---- Refusals, one per failure path.
assert.equal(failure({ mode: '' }),
  'Choose whether to size the mouth or to check a horn you already have.');
assert.equal(failure({ unit: 'cm' }), 'Choose millimetres or inches for the diameters.');
assert.equal(failure({ space: 'roof' }), 'Choose the space the mouth radiates into.');
assert.equal(failure({ cutoff: '' }), 'Enter the cutoff frequency.');
assert.equal(failure({ cutoff: 'abc' }), 'Enter the cutoff frequency as a number, such as 500.');
assert.equal(failure({ cutoff: '10' }), 'Enter a cutoff between 20 and 5,000 Hz.');
assert.equal(failure({ cutoff: '6000' }), 'Enter a cutoff between 20 and 5,000 Hz.');
assert.equal(failure({ throat: '' }), 'Enter the throat diameter.');
assert.equal(failure({ throat: 'x' }), 'Enter the throat diameter as a number, such as 25.4.');
assert.equal(failure({ throat: '1' }), 'Enter a throat diameter between 2 and 200 mm.');
assert.equal(failure({ throat: '300' }), 'Enter a throat diameter between 2 and 200 mm.');
assert.equal(failure({ cutoff: '5000', throat: '200' }),
  'At that cutoff the mouth would have to be narrower than the throat. Lower the cutoff or use a smaller throat.');
assert.equal(failure({ mode: 'check', mouth: '' }), 'Enter the mouth diameter.');
assert.equal(failure({ mode: 'check', mouth: 'wide' }),
  'Enter the mouth diameter as a number, such as 218.4.');
assert.equal(failure({ mode: 'check', mouth: '20' }), 'The mouth must be wider than the throat.');
assert.equal(failure({ mode: 'check', length: '' }), 'Enter the horn length along the axis.');
assert.equal(failure({ mode: 'check', length: 'long' }),
  'Enter the horn length as a number, such as 234.9.');
assert.equal(failure({ mode: 'check', length: '5' }),
  'Enter a horn length between 10 and 5,000 mm.');
assert.equal(failure({ mode: 'check', mouth: '3000', length: '10' }),
  'That geometry has a cutoff outside 20 to 5,000 Hz. Check the throat, the mouth and the length.');
assert.equal(failure({ unit: 'in', throat: '9' }),
  'Enter a throat diameter between 0.08 and 7.87 in.');

// ---- Boundaries are accepted, and a comma decimal separator works.
assert.equal(run({ cutoff: '20', throat: '200' }).cutoff, 20);
assert.equal(run({ cutoff: '5000', throat: '2' }).cutoff, 5000);
assert.equal(run({ unit: 'in', throat: '7.87' }).throatText, '7.870 in');
assert.equal(run({ mode: 'check', mouth: '3000', length: '5000' }).cutoff, 52.1);
assert.equal(run({ mode: 'check', mouth: '218,4', length: '234,9', throat: '25,4' }).cutoff, 500);
assert.equal(run({ cutoff: '500', throat: '2.54' }).areaRatio, 7390.6);

// ---- Catalog: one public low-risk record with sources and documented cases.
const rawCatalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = rawCatalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record');
assert.equal(record.name, 'Exponential Horn Calculator');
assert.equal(record.category, 'Audio');
assert.equal(record.subcategory, 'Estimation & calculation');
assert.equal(record.listed, true);
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.equal(record.reviewedAt, null);
assert.ok(record.description.length > 120, 'a descriptive summary');
assert.ok(typeof record.method === 'string' && record.method.length > 600, 'a method note');
assert.ok(record.sources.length >= 2, 'at least two sources');
for (const source of record.sources) {
  assert.ok(source.title.length > 20, 'source title');
  assert.match(source.url, /^https:\/\//);
}
assert.ok(record.sources.some((source) => /Dinsdale/.test(source.title)), 'the flare and mouth source');
assert.ok(record.sources.some((source) => /Horn loudspeaker/.test(source.title)), 'the mouth-rule source');
assert.equal(record.testCases.length, 30, 'documented cases');
assert.equal(record.testCases.filter((testCase) => testCase.expectedError).length, 15, 'fifteen refusals');
assert.equal(rawCatalog.tools.filter((tool) => tool.slug === slug).length, 1, 'slug unique');
assert.ok(!record.tags.includes('audio') === false, 'filed under the audio tag');

const aliases = record.aliases.map((alias) => alias.toLowerCase());
assert.equal(new Set(aliases).size, 3, 'three searchable alias phrases');
for (const tool of rawCatalog.tools) {
  if (tool.slug === slug) continue;
  assert.notEqual(tool.name.toLowerCase(), record.name.toLowerCase(), `name clash with ${tool.slug}`);
  const otherAliases = (tool.aliases || []).map((alias) => alias.toLowerCase());
  for (const alias of aliases) {
    assert.ok(!otherAliases.includes(alias), `alias ${alias} clashes with ${tool.slug}`);
  }
}

let replayed = 0;
for (const testCase of record.testCases) {
  if (testCase.expectedError) {
    assert.equal(failure(testCase.input), testCase.expectedError, testCase.name);
    replayed += 1;
    continue;
  }
  const result = C.compute(testCase.input);
  for (const [key, expected] of Object.entries(testCase.expected)) {
    near(result[key], expected, `${testCase.name}: ${key}`);
  }
  replayed += 1;
}
assert.equal(replayed, record.testCases.length, 'every catalog case replayed');

// ---- Page contract: shared assets, labelled controls, explicit button types,
// no network references and no markup sinks.
assert.equal((html.match(/<h1\b/g) || []).length, 1, 'one page heading');
assert.ok(html.includes('/assets/style.css'), 'shared stylesheet');
assert.ok(html.includes('/assets/app.js'), 'shared shell');
assert.ok(html.includes('<div id="site-header"></div>'), 'shared header mount');
assert.ok(!/https?:\/\//.test(html), 'no network references on the page');
assert.ok(!/innerHTML|outerHTML|document\.write/.test(html), 'no markup sinks');
assert.ok(!/fetch\(|XMLHttpRequest|localStorage|sessionStorage/.test(html), 'offline and stateless');
for (const id of ['in-mode', 'in-unit', 'in-space', 'in-cutoff', 'in-throat', 'in-mouth',
  'in-length', 'out', 'err', 'rows', 'reset']) {
  assert.ok(html.includes(`id="${id}"`), `control ${id}`);
}
for (const element of html.match(/<(?:input|select)\b[^>]*>/g) || []) {
  const id = (element.match(/id="([^"]+)"/) || [])[1];
  assert.ok(id && html.includes(`for="${id}"`), `label for ${id}`);
}
for (const element of html.match(/<button\b[^>]*>/g) || []) {
  assert.ok(/type="(?:button|submit|reset)"/.test(element), `button type: ${element}`);
}
for (const id of ['in-cutoff', 'in-throat', 'in-mouth', 'in-length']) {
  assert.ok(new RegExp(`id="${id}"[^>]*inputmode="decimal"`).test(html), `numeric keyboard on ${id}`);
}
assert.ok(html.includes('els.form.addEventListener("submit"'), 'the form submits to a recalculation');
assert.ok(html.includes('els.unit.addEventListener("change"'), 'the unit switch converts the entered diameters');
assert.ok(html.includes('aria-live="polite"'), 'results announce themselves');
assert.ok(html.includes('textContent'), 'results are written as text, not markup');
assert.ok(html.includes('syncFields'), 'the mode hides the fields it does not use');
assert.ok(html.includes('caption id="sections-caption"'), 'the section table is captioned');
assert.equal((html.match(/id="/g) || []).length, new Set(html.match(/id="[^"]+"/g)).size, 'no duplicate ids');

console.log(slug + ': constants, default, King 100 Hz cross-check, space factors, inches, ' +
  'check mode, ' + table.length + ' sections, ' + replayed + ' catalog cases, refusals and page contract OK');
