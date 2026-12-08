/* ASC CDL grade calculator: parsing and validation, the combined slope/offset/
   power function, Rec.709 saturation, code conversion, clipping reports,
   catalog replay and the page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'asc-cdl-grade-calculator';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* asc-cdl-core:start */';
const endMarker = '/* asc-cdl-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(core), 'the core stays free of DOM access');
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = AscCdlCore;', sandbox);
const C = sandbox.module.exports;

const plain = (value) => JSON.parse(JSON.stringify(value));
const grade = (spec) => plain(C.grade(spec));
const failure = (spec) => {
  try { C.grade(spec); } catch (error) { return error.message; }
  return null;
};
const W = [0.2126, 0.7152, 0.0722];
const clamp01 = (value) => (value < 0 ? 0 : value > 1 ? 1 : value);
const halfUp = (value) => Math.floor(value + 0.5);
const round4 = (value) => Math.round(value * 10000) / 10000;

// ---- Exported contract.
assert.deepEqual(plain(Object.keys(C.FORMATS)), ['8bit', '10bit', 'unit']);
assert.equal(C.FORMATS['8bit'].max, 255);
assert.equal(C.FORMATS['10bit'].max, 1023);
assert.equal(C.FORMATS.unit.max, 1);
assert.equal(C.FORMATS['8bit'].name, '8-bit');
assert.equal(C.FORMATS.unit.name, 'Normalized');
assert.deepEqual(plain(C.LUMA), { r: 0.2126, g: 0.7152, b: 0.0722 });
assert.deepEqual(plain(C.CHANNELS), ['r', 'g', 'b']);
assert.deepEqual(plain(C.NAMES), { r: 'red', g: 'green', b: 'blue' });
assert.deepEqual(plain(C.LABELS), { r: 'R', g: 'G', b: 'B' });
assert.deepEqual(plain(C.DEFAULTS.input), [148, 96, 64]);
assert.equal(C.DEFAULTS.saturation, 1.15);
assert.equal(C.show(0.5), '0.5');
assert.equal(C.show(0), '0');
assert.equal(C.show(-0.00001), '0');
assert.equal(C.show(1), '1');
assert.equal(C.show(0.123456), '0.1235');
assert.equal(C.clamp01(-2), 0);
assert.equal(C.clamp01(0.4), 0.4);
assert.equal(C.clamp01(7), 1);
assert.equal(C.parseNumber(' +1.5 ', 'value'), 1.5);
assert.equal(C.parseNumber('2e2', 'value'), 200);

// ---- The neutral CDL leaves every input untouched, at every scale.
const formats = [['8bit', 255], ['10bit', 1023], ['unit', 1]];
for (const [fmt, max] of formats) {
  for (const value of [0, max, max / 2]) {
    const result = grade({
      format: fmt,
      input: [value, value, value],
      slope: [1, 1, 1],
      offset: [0, 0, 0],
      power: [1, 1, 1],
      saturation: 1
    });
    for (const cell of result.cells) {
      assert.ok(Math.abs(cell.saturated - cell.input) < 1e-12, 'neutral grade keeps ' + fmt + ' input');
    }
    assert.equal(result.clipped.length, 0, 'neutral grade never clips');
  }
}

// ---- Golden results.
const base = { format: '8bit', input: [148, 96, 64], slope: [1, 1, 1], offset: [0, 0, 0], power: [1, 1, 1], saturation: 1 };
const warm = grade(Object.assign({}, base, { slope: [1.1, 1, 0.95], offset: [0.01, 0, -0.005], power: [1, 0.98, 1.02], saturation: 1.15 }));
assert.equal(warm.codeText, '174 96 50');
assert.equal(warm.summaryText, 'R 174  G 96  B 50 in 8-bit values');
assert.equal(warm.lumaInText, '0.4108');
assert.equal(warm.lumaOutText, '0.4288');
assert.equal(warm.clippedText, 'No channel was clamped or clipped.');
assert.equal(warm.inputSwatch, 'rgb(148,96,64)');
assert.equal(warm.outputSwatch, 'rgb(174,96,50)');
const tsv = warm.tableText.split('\n');
assert.equal(tsv.length, 4);
assert.equal(tsv[0], 'Channel\tInput\tAfter slope/offset\tAfter power\tAfter saturation\tCode');
assert.equal(tsv[1], 'R\t0.5804\t0.6484\t0.6484\t0.6814\t174');
assert.equal(tsv[2], 'G\t0.3765\t0.3765\t0.3839\t0.3772\t96');
assert.equal(tsv[3], 'B\t0.251\t0.2334\t0.2267\t0.1964\t50');

const neutral = grade(base);
assert.equal(neutral.codeText, '148 96 64');
assert.equal(neutral.lumaInText, '0.4108');
assert.equal(neutral.lumaOutText, '0.4108');

const tens = grade(Object.assign({}, base, { format: '10bit', input: [512, 300, 700] }));
assert.equal(tens.codeText, '512 300 700');
assert.equal(tens.lumaOutText, '0.3655');

const mono = grade(Object.assign({}, base, { input: [200, 40, 90], saturation: 0 }));
assert.equal(mono.codeText, '78 78 78');
assert.equal(mono.lumaInText, '0.3044');
assert.equal(mono.cells[0].saturated, mono.cells[1].saturated, 'saturation 0 gives equal channels');
assert.equal(mono.cells[1].saturated, mono.cells[2].saturated);

const punchy = grade(Object.assign({}, base, { input: [20, 120, 200], saturation: 2 }));
assert.equal(punchy.codeText, '0 135 255');
assert.equal(punchy.clippedText, 'red clipped at 0 after saturation; blue clipped at 1 after saturation');

const lifted = grade(Object.assign({}, base, { input: [64, 64, 64], power: [0.45, 0.45, 0.45] }));
assert.equal(lifted.codeText, '137 137 137');
assert.equal(lifted.lumaOutText, '0.5368');

const sloped = grade(Object.assign({}, base, { input: [100, 100, 100], slope: [1.5, 1, 0.5] }));
assert.equal(sloped.codeText, '150 100 50');
assert.equal(sloped.lumaOutText, '0.4197');

const unit = grade({ format: 'unit', input: [0.5, 0.25, 0.75], slope: [1.2, 0.9, 1], offset: [0.02, -0.01, 0], power: [0.9, 1.1, 1], saturation: 1.3 });
assert.equal(unit.codeText, '0.7482 0.1424 0.8777');
assert.equal(unit.summaryText, 'R 0.7482  G 0.1424  B 0.8777 in normalized values');
assert.equal(unit.lumaOutText, '0.3243');

// ---- Boundaries: endpoints, zero slope, steep power, clamps.
assert.equal(grade(Object.assign({}, base, { input: [0, 255, 128] })).codeText, '0 255 128');
assert.equal(grade(Object.assign({}, base, { input: [0, 255, 128] })).lumaInText, '0.7514');
assert.equal(grade(Object.assign({}, base, { format: '10bit', input: [0, 1023, 0] })).codeText, '0 1023 0');
assert.equal(grade(Object.assign({}, base, { input: [200, 100, 50], slope: [0, 1, 1] })).codeText, '0 100 50');
assert.equal(grade(Object.assign({}, base, { input: [10, 10, 10], power: [0.1, 0.1, 0.1] })).codeText, '184 184 184');
const cut = grade(Object.assign({}, base, { input: [10, 10, 10], offset: [-0.1, -0.1, -0.1] }));
assert.equal(cut.codeText, '0 0 0');
assert.equal(cut.cells[0].cut, true);
assert.ok(Math.abs(cut.cells[0].sop - ((10 / 255) - 0.1)) < 1e-12, 'the raw slope-and-offset value is kept');
assert.equal(cut.clippedText,
  'red was clamped to 0 before the power function; green was clamped to 0 before the power function; blue was clamped to 0 before the power function');
const hot = grade(Object.assign({}, base, { input: [255, 0, 0], saturation: 5 }));
assert.equal(hot.codeText, '255 0 0');
assert.equal(hot.clippedText,
  'red clipped at 1 after saturation; green clipped at 0 after saturation; blue clipped at 0 after saturation',
  'a strong saturation pushes the opposite channels below zero');
const gain = grade(Object.assign({}, base, { input: [10, 10, 10], slope: [30, 1, 1], saturation: 1 }));
assert.equal(gain.codeText, '255 10 10');
assert.equal(gain.clippedText, 'red clipped at 1 after saturation');

// ---- Saturation preserves the Rec.709 luma of the graded values.
for (const saturation of [0, 0.25, 1, 1.8, 3]) {
  const result = grade({ format: '10bit', input: [700, 200, 900], slope: [1.2, 0.8, 1], offset: [0.02, -0.03, 0.01], power: [0.9, 1.4, 1.1], saturation });
  const luma = W[0] * result.cells[0].graded + W[1] * result.cells[1].graded + W[2] * result.cells[2].graded;
  const after = W[0] * result.cells[0].saturated + W[1] * result.cells[1].saturated + W[2] * result.cells[2].saturated;
  assert.ok(Math.abs(luma - after) < 1e-12, 'saturation ' + saturation + ' preserves luma');
  assert.equal(result.lumaOutText, C.show(luma));
}

// ---- Seeded triples recomputed along an independent path.
const seeded = (() => {
  let state = 202611302220;
  return () => {
    state = (state * 1103515245 + 12345) % 2147483648;
    return state / 2147483648;
  };
})();
let checked = 0;
for (let trial = 0; trial < 300; trial += 1) {
  const id = formats[Math.floor(seeded() * 3)][0];
  const max = id === '8bit' ? 255 : id === '10bit' ? 1023 : 1;
  const pick = () => (id === 'unit' ? round4(seeded()) : Math.floor(seeded() * (max + 1)));
  const percent = () => Math.round(seeded() * 300) / 100;
  const offset = () => Math.round((seeded() - 0.5) * 40) / 100;
  const power = () => Math.round((0.2 + seeded() * 3) * 100) / 100;
  const spec = {
    format: id,
    input: [pick(), pick(), pick()],
    slope: [percent(), percent(), percent()],
    offset: [offset(), offset(), offset()],
    power: [power(), power(), power()],
    saturation: percent()
  };
  const result = grade(spec);

  // Independent recomputation: plain floats, explicit clamps, half-up rounding.
  const norm = spec.input.map((value) => value / max);
  const sop = norm.map((value, i) => value * spec.slope[i] + spec.offset[i]);
  const graded = sop.map((value, i) => Math.pow(Math.max(0, value), spec.power[i]));
  const luma = W[0] * graded[0] + W[1] * graded[1] + W[2] * graded[2];
  const after = graded.map((value) => luma + (value - luma) * spec.saturation);
  for (let i = 0; i < 3; i += 1) {
    const cell = result.cells[i];
    assert.ok(Math.abs(cell.sop - sop[i]) < 1e-12, 'slope/offset matches at trial ' + trial);
    assert.ok(Math.abs(cell.graded - graded[i]) < 1e-12, 'power matches at trial ' + trial);
    assert.ok(Math.abs(cell.saturated - after[i]) < 1e-12, 'saturation matches at trial ' + trial);
    assert.equal(cell.code, halfUp(clamp01(after[i]) * max), 'code matches at trial ' + trial);
    assert.ok(cell.code >= 0 && cell.code <= max, 'code stays inside the scale');
    assert.equal(cell.clippedHigh, after[i] > 1);
    assert.equal(cell.clippedLow, after[i] < 0);
    assert.equal(cell.cut, sop[i] < 0);
  }
  assert.ok(Math.abs(result.lumaIn - (W[0] * norm[0] + W[1] * norm[1] + W[2] * norm[2])) < 1e-12);
  assert.ok(Math.abs(result.lumaOut - luma) < 1e-12);
  assert.equal(result.codeText.split(' ').length, 3);
  checked += 1;
}
assert.equal(checked, 300);

// ---- A steeper slope never lowers a code when offset is non-negative.
for (let trial = 0; trial < 100; trial += 1) {
  const value = Math.floor(seeded() * 256);
  const low = grade(Object.assign({}, base, { input: [value, value, value], slope: [0.4, 0.4, 0.4] }));
  const high = grade(Object.assign({}, base, { input: [value, value, value], slope: [1.6, 1.6, 1.6] }));
  assert.ok(high.codes[0] >= low.codes[0], 'slope is monotonic at ' + value);
}

// ---- Validation messages.
assert.equal(failure(Object.assign({}, base, { input: ['', 96, 64] })), 'Enter a number for red input.');
assert.equal(failure(Object.assign({}, base, { input: [148, 'green', 64] })), 'Enter a number for green input.');
assert.equal(failure(Object.assign({}, base, { input: [148, 96, null] })), 'Enter a number for blue input.');
assert.equal(failure(Object.assign({}, base, { input: [300, 96, 64] })), '8-bit input values run from 0 to 255; red input is 300.');
assert.equal(failure(Object.assign({}, base, { input: [-1, 96, 64] })), '8-bit input values run from 0 to 255; red input is -1.');
assert.equal(failure(Object.assign({}, base, { format: 'unit', input: [1.5, 0.5, 0.5] })), 'Normalized input values run from 0 to 1; red input is 1.5.');
assert.equal(failure(Object.assign({}, base, { format: '10bit', input: [1024, 0, 0] })), '10-bit input values run from 0 to 1023; red input is 1024.');
assert.equal(failure(Object.assign({}, base, { slope: [-0.5, 1, 1] })), 'Slope must be 0 or more; red slope is -0.5.');
assert.equal(failure(Object.assign({}, base, { power: [1, 0, 1] })), 'Power must be greater than 0; green power is 0.');
assert.equal(failure(Object.assign({}, base, { saturation: -1 })), 'Saturation must be 0 or more; it is -1.');
assert.equal(failure(Object.assign({}, base, { input: ['1e999', 1, 1] })), 'Enter a number for red input.');
assert.equal(failure(Object.assign({}, base, { format: 'nope' })), 'Choose 8-bit, 10-bit or normalized input values.');
assert.equal(failure(Object.assign({}, base, { input: ['1e2', 100, 100] })), null, 'exponent notation is accepted');
assert.equal(failure(Object.assign({}, base, { saturation: ' 2 ' })), null, 'surrounding space is trimmed');

// ---- The catalog record.
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record exists');
assert.equal(record.name, 'ASC CDL Grade Calculator');
assert.equal(record.category, 'Video');
assert.equal(record.subcategory, 'Estimation & calculation');
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.equal(record.reviewedAt, null);
assert.equal(record.listed, true);
assert.ok(record.method.length > 700, 'method paragraph describes the model');
assert.equal(record.sources.length, 2);
for (const source of record.sources) {
  assert.ok(/^https:\/\//.test(source.url), 'source URL is https');
  assert.ok(source.title.length > 60, 'source title is specific');
}
assert.equal(record.testCases.length, 20);
assert.equal(record.testCases.filter((test) => test.kind === 'golden').length, 8);
assert.equal(record.testCases.filter((test) => test.kind === 'boundary').length, 6);
assert.equal(record.testCases.filter((test) => test.kind === 'validation').length, 6);
assert.equal(new Set(record.tags).size, record.tags.length, 'tags are unique');
assert.equal(new Set(record.aliases).size, record.aliases.length, 'aliases are unique');
for (const tag of record.tags) assert.equal(tag, tag.toLowerCase(), 'tags are lowercase');
for (const tag of ['video', 'asc-cdl', 'color-grading', 'saturation', 'rec709']) {
  assert.ok(record.tags.includes(tag), 'tag present: ' + tag);
}

// ---- Catalog-wide uniqueness and the growth pins.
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
assert.equal(catalog.tools.length, 2820, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2559, 'public total');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Video').length, 69, 'Video count');

// ---- Replay every catalog case.
const pick = (result, key) => {
  switch (key) {
    case 'codeText': return result.codeText;
    case 'summaryText': return result.summaryText;
    case 'lumaInText': return result.lumaInText;
    case 'lumaOutText': return result.lumaOutText;
    case 'clippedText': return result.clippedText;
    default: throw new Error('unknown expected key: ' + key);
  }
};
let replayed = 0;
for (const testCase of record.testCases) {
  if ('expectedError' in testCase.expected) {
    assert.equal(failure(testCase.input), testCase.expected.expectedError, testCase.name);
    replayed += 1;
    continue;
  }
  const result = C.grade(testCase.input);
  for (const [key, want] of Object.entries(testCase.expected)) {
    assert.equal(pick(result, key), want, testCase.name + ': ' + key);
  }
  replayed += 1;
}
assert.equal(replayed, record.testCases.length);

// ---- Page contract: shared assets, labelled controls, no storage or network.
const markupIds = new Set([...html.matchAll(/\sid="([^"]+)"/g)].map((match) => match[1]));
const requestedIds = [...html.matchAll(/getElementById\("([^"]+)"\)/g)].map((match) => match[1]);
assert.ok(requestedIds.length >= 18, 'the page looks up its controls');
for (const id of requestedIds) assert.ok(markupIds.has(id), 'script looks up a missing element id: ' + id);
for (const id of ['fmt', 'sat', 'in-r', 'in-g', 'in-b', 'so-r', 'so-g', 'so-b', 'of-r', 'of-g', 'of-b', 'pw-r', 'pw-g', 'pw-b']) {
  assert.ok(new RegExp('<label for="' + id + '"').test(html), 'control has a visible label: ' + id);
}
assert.ok(/role="group" aria-labelledby="g-in"/.test(html), 'the channel inputs are grouped');
assert.ok(/aria-describedby="cdl-help"/.test(html), 'the inputs explain their ranges');
assert.ok(/aria-live="polite"/.test(html), 'results are announced');
assert.ok(/role="alert"/.test(html), 'errors are announced');
assert.ok(/role="status"/.test(html), 'copy feedback is announced');
assert.ok(/\/assets\/style\.css/.test(html), 'shared stylesheet');
assert.ok(/\/assets\/theme-init\.js/.test(html) && /\/assets\/app\.js/.test(html), 'shared scripts');
assert.ok(/<main>/.test(html) && /<h1>/.test(html), 'landmark and heading');
assert.ok(/min-height:44px|min-height:46px/.test(html), 'controls keep a touch-sized target');
assert.ok(/focus-visible/.test(html), 'keyboard focus is visible');
assert.ok(/overflow-x:auto/.test(html), 'the table can scroll inside its own box');
assert.ok(/createElement\("table"\)/.test(html), 'the per-channel values are a real table');
assert.ok(/setAttribute\("aria-label"/.test(html), 'the table is labelled');
assert.ok(/scope = "col"/.test(html) && /scope = "row"/.test(html), 'header cells are scoped');
assert.ok(/<option value="8bit" selected>/.test(html) && /<option value="10bit">/.test(html) && /<option value="unit">/.test(html),
  'the default scale is marked selected');
assert.ok(/setAttribute\("aria-invalid", "true"\)/.test(html), 'invalid input is marked');
assert.ok(/addEventListener\("change"/.test(html), 'changing the scale re-renders');
assert.ok(!/fetch\s*\(|XMLHttpRequest|localStorage|sessionStorage|indexedDB|sendBeacon|new Function|eval\s*\(/.test(html),
  'no network, storage or dynamic evaluation');
assert.ok(!/https?:\/\//.test(html), 'no external URLs');
assert.ok(!/<img\b|<iframe\b|@import/.test(html), 'no foreign assets');
assert.ok(!/[^\x00-\x7F]/.test(html), 'the page source stays ASCII');

console.log('asc-cdl grade: 300 seeded triples, 20 catalog cases and the page contract pass');
