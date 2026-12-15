/* Control valve flow coefficient: the liquid Cv and Kv sizing equation, solved for the Cv, the
   flow or the pressure drop, a seeded sweep against an SI-based oracle, and the catalog replay. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'control-valve-cv-calculator';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* control-valve-cv-core:start */';
const endMarker = '/* control-valve-cv-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(core), 'the core stays free of DOM access');
const C = vm.runInThisContext('(function(){\n' + core + '\nreturn ControlValve;\n})', { filename: 'control-valve-core.js' })();
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record exists');

// ---- Independent oracle. The page converts through its own US-unit constants; this one works
// in SI (cubic metres per second and pascals) and derives every coefficient from the SI
// definitions of the gallon, the litre, the psi and the bar, then converts to Cv and Kv.
const M3S_PER_GPM = 3.785411784e-3 / 60;
const M3S_PER_M3H = 1 / 3600;
const M3S_PER_LPM = 1e-3 / 60;
const PA_PER_PSI = 4.4482216152605 / 0.00064516;
const PA_PER_BAR = 1e5;
const PA_PER_KPA = 1e3;
const FLOW_TO_M3S = { gpm: M3S_PER_GPM, m3h: M3S_PER_M3H, lmin: M3S_PER_LPM };
const DROP_TO_PA = { psi: PA_PER_PSI, bar: PA_PER_BAR, kpa: PA_PER_KPA };

const oracle = (input) => {
  const mode = input.mode;
  const sg = Number(input.sg);
  const flowM3s = input.flow === '' ? null : Number(input.flow) * FLOW_TO_M3S[input.flowUnit];
  const dropPa = input.drop === '' ? null : Number(input.drop) * DROP_TO_PA[input.dropUnit];
  const rated = input.ratedCv === '' ? null : Number(input.ratedCv);
  const cvGiven = input.cv === '' ? null : Number(input.cv);
  let cv;
  let flow;
  let drop;
  if (mode === 'size') {
    cv = flowM3s * 15850.323141489 / Math.sqrt(dropPa * (1 / PA_PER_PSI) / sg);
    flow = flowM3s;
    drop = dropPa;
  } else if (mode === 'flow') {
    cv = cvGiven;
    drop = dropPa;
    flow = cv * Math.sqrt((dropPa / PA_PER_PSI) / sg) * M3S_PER_GPM;
  } else {
    cv = cvGiven;
    flow = flowM3s;
    drop = sg * Math.pow((flow / M3S_PER_GPM) / cv, 2) * PA_PER_PSI;
  }
  const flowM3h = flow * 3600;
  const kv = flowM3h * Math.sqrt(sg / (drop / PA_PER_BAR));
  const percent = mode === 'size' && rated !== null ? (cv / rated) * 100 : null;
  return {
    mode,
    flowUnit: input.flowUnit,
    dropUnit: input.dropUnit,
    cv,
    kv,
    flowGpm: flow / M3S_PER_GPM,
    flowM3h,
    flowLpm: flow / M3S_PER_LPM,
    dropPsi: drop / PA_PER_PSI,
    dropBar: drop / PA_PER_BAR,
    dropKpa: drop / PA_PER_KPA,
    sg,
    ratedCv: mode === 'size' && rated !== null ? rated : null,
    percentOfRated: percent,
    rating: percent === null ? null : (percent <= 100.0000001 ? 'covers' : 'short')
  };
};

const close = (got, want, label) => {
  if (typeof want === 'number') {
    const scale = Math.max(Math.abs(want), 1e-12);
    assert.ok(Math.abs(got - want) <= scale * 1e-5, label + ': ' + got + ' vs ' + want);
  } else {
    assert.deepStrictEqual(got, want, label);
  }
};

const base = { mode: 'size', flow: '150', flowUnit: 'gpm', drop: '15', dropUnit: 'psi', sg: '1', cv: '', ratedCv: '' };
const run = (over) => C.compute({ ...base, ...over });

// ---- Published anchors, checked before the sweep.
assert.equal(run({ flow: '1', drop: '1' }).cv, 1, 'Cv 1 passes 1 gpm of water at a 1 psi drop');
assert.ok(Math.abs(run({ flow: '1', drop: '1' }).kv - 0.864978) < 1e-6, 'Kv 1 is 1 m3/h at 1 bar, so Cv 1 is about 0.865 Kv-wise');
assert.equal(run({ flow: '10', flowUnit: 'm3h', drop: '0.25', dropUnit: 'bar' }).kv, 20, '10 m3/h at 0.25 bar is Kv 20');
assert.ok(Math.abs(run({ flow: '50', flowUnit: 'm3h', drop: '2', dropUnit: 'bar' }).kv - 35.3553) < 1e-4, '50 m3/h at 2 bar is Kv 35.36');
const ratio = run({ flow: '1', drop: '1' }).kv / run({ flow: '1', drop: '1' }).cv;
assert.ok(Math.abs(ratio - 0.865) < 5e-4, 'the Kv to Cv ratio is the published 0.865, not a free parameter');
assert.equal(run({ ratedCv: '40' }).percentOfRated, 96.8246, 'a Cv of 38.73 against a rated 40 is 96.8 per cent');
assert.equal(run({ ratedCv: '40' }).rating, 'covers');
assert.equal(run({ ratedCv: '30' }).rating, 'short', 'a duty above the rated Cv is flagged');
assert.equal(run({ ratedCv: '' }).rating, null, 'no rated Cv means no rating');
assert.equal(run({ ratedCv: '' }).percentOfRated, null);
assert.equal(run({ flow: '150', drop: '15' }).flowM3h, 34.0687, '150 gpm is 34.07 m3/h');
assert.equal(run({ flow: '150', drop: '15' }).dropBar, 1.03421, '15 psi is 1.034 bar');
assert.equal(run({ drop: '100', dropUnit: 'kpa' }).dropKpa, 100, 'the pressure unit round-trips');
assert.equal(run({ flow: '100', flowUnit: 'lmin' }).flowLpm, 100, 'the flow unit round-trips');

// The three modes are one equation: each reproduces the other's input.
const sized = run({});
assert.ok(Math.abs(run({ mode: 'flow', flow: '', cv: String(sized.cv) }).flowGpm - 150) < 1e-4, 'the flow mode inverts the sizing');
assert.ok(Math.abs(run({ mode: 'drop', drop: '', cv: String(sized.cv) }).dropPsi - 15) < 1e-4, 'the drop mode inverts the sizing');
assert.equal(run({ mode: 'flow', flow: '', cv: '20', drop: '50', flowUnit: 'm3h' }).mode, 'flow');
assert.equal(run({ mode: 'flow', flow: '', cv: '20' }).ratedCv, null, 'a rated Cv is ignored outside the sizing mode');

// ---- 300 seeded batches against the SI oracle.
let seed = 0x71c5e2f9;
const random = () => {
  seed ^= seed << 13; seed >>>= 0;
  seed ^= seed >>> 17;
  seed ^= seed << 5; seed >>>= 0;
  return seed / 4294967296;
};
const pick = (list) => list[Math.floor(random() * list.length)];
const MODES = ['size', 'flow', 'drop'];
const FLOWS = ['gpm', 'm3h', 'lmin'];
const DROPS = ['psi', 'bar', 'kpa'];
const FIELDS = ['mode', 'flowUnit', 'dropUnit', 'cv', 'kv', 'flowGpm', 'flowM3h', 'flowLpm',
  'dropPsi', 'dropBar', 'dropKpa', 'sg', 'ratedCv', 'percentOfRated', 'rating'];
let batches = 0;
for (let n = 0; n < 300; n += 1) {
  const mode = pick(MODES);
  const input = {
    mode,
    flow: mode === 'flow' ? '' : String(Math.round((0.5 + random() * 4000) * 1000) / 1000),
    flowUnit: pick(FLOWS),
    drop: mode === 'drop' ? '' : String(Math.round((0.2 + random() * 200) * 1000) / 1000),
    dropUnit: pick(DROPS),
    sg: String(Math.round((0.6 + random() * 1.0) * 1000) / 1000),
    cv: mode === 'size' ? '' : String(Math.round((0.5 + random() * 600) * 1000) / 1000),
    ratedCv: mode === 'size' && n % 3 === 0 ? String(Math.round((1 + random() * 800) * 1000) / 1000) : ''
  };
  const got = C.compute(input);
  const want = oracle(input);
  for (const field of FIELDS) close(got[field], want[field], 'batch ' + n + ' ' + field + ' ' + JSON.stringify(input));
  // The definition holds whatever the units: Cv passes its own gpm at a 1 psi drop.
  assert.ok(Math.abs(got.flowGpm * Math.sqrt(got.sg / got.dropPsi) - got.cv) < Math.abs(got.cv) * 2e-5,
    'batch ' + n + ': Cv = Q sqrt(G / dP) in US units');
  assert.ok(Math.abs(got.flowM3h * Math.sqrt(got.sg / got.dropBar) - got.kv) < Math.abs(got.kv) * 2e-5,
    'batch ' + n + ': Kv = Q sqrt(G / dP) in metric units');
  assert.ok(Math.abs((got.kv / got.cv) - 0.864978) < 2e-5, 'batch ' + n + ': the Kv to Cv ratio');
  assert.ok(got.flowGpm > 0 && got.dropPsi > 0, 'batch ' + n + ': a physical duty stays positive');
  batches += 1;
}

// ---- Catalog replay: every field of every case, including the refusals.
let cases = 0;
let replayed = 0;
for (const testCase of record.testCases) {
  cases += 1;
  if (testCase.kind === 'validation') {
    assert.throws(() => C.compute(testCase.input), (error) => error.message === testCase.expectedError,
      testCase.name);
    replayed += 1;
    continue;
  }
  const result = C.compute(testCase.input);
  for (const [field, expected] of Object.entries(testCase.expected)) {
    assert.deepStrictEqual(result[field], expected, testCase.name + ' ' + field);
    replayed += 1;
  }
}
assert.ok(cases >= 20, 'the catalog carries at least twenty cases');

// ---- Refusals the page must keep.
for (const [input, pattern] of [
  [{ ...base, mode: 'sizing' }, /Choose a mode/],
  [{ ...base, mode: '' }, /Choose a mode/],
  [{ ...base, flow: 'abc' }, /Enter the flow rate as a number above zero/],
  [{ ...base, flow: '-5' }, /Enter the flow rate as a number above zero/],
  [{ ...base, flow: '2000000000' }, /no higher than 1,000,000,000/],
  [{ ...base, drop: '' }, /Enter the pressure drop as a number above zero/],
  [{ ...base, drop: '100000000' }, /no higher than 10,000,000/],
  [{ ...base, sg: '0.05' }, /between 0.1 and 20/],
  [{ ...base, sg: '21' }, /between 0.1 and 20/],
  [{ ...base, sg: '' }, /Enter the specific gravity as a number above zero/],
  [{ ...base, flowUnit: 'cfs' }, /Choose a flow unit/],
  [{ ...base, dropUnit: 'mmhg' }, /Choose a pressure unit/],
  [{ ...base, mode: 'flow', flow: '', cv: '' }, /Enter the valve Cv as a number above zero/],
  [{ ...base, ratedCv: '-2' }, /Enter the rated Cv as a number above zero/]
]) {
  assert.throws(() => C.compute(input), pattern, JSON.stringify(input));
}
// A flow that is only an output is not validated in the flow mode, and the reverse for the drop.
assert.ok(C.compute({ ...base, mode: 'flow', flow: 'not a number', cv: '10' }).flowGpm > 0);
assert.ok(C.compute({ ...base, mode: 'drop', drop: 'not a number', cv: '10' }).dropPsi > 0);

// ---- Page contract: shared assets, labelled controls, modes in step, no network.
const markupIds = [...html.matchAll(/\sid="([^"]+)"/g)].map((match) => match[1]);
assert.equal(new Set(markupIds).size, markupIds.length, 'no duplicate element ids');
const requestedIds = [...html.matchAll(/getElementById\("([^"]+)"\)/g)].map((match) => match[1]);
assert.ok(requestedIds.length >= 18, 'the page looks up its controls');
for (const id of requestedIds) assert.ok(markupIds.includes(id), 'script looks up a missing element id: ' + id);
for (const id of ['mode', 'flow', 'flow-unit', 'drop', 'drop-unit', 'sg', 'rated-cv', 'cv']) {
  assert.ok(html.includes('<label for="' + id + '"'), 'control is labelled: ' + id);
  assert.ok(html.includes('aria-describedby="' + id + '-hint"'), 'control has a hint: ' + id);
}
const defaults = C.DEFAULTS;
const modeValue = html.match(/<option value="([a-z]+)" selected>/);
assert.ok(modeValue, 'the default mode is the selected option');
assert.equal(modeValue[1], defaults.mode, 'the default mode matches the core');
for (const [attribute, id, key] of [
  ['<input type="text" inputmode="decimal" id="flow"', 'flow', 'flow'],
  ['<input type="text" inputmode="decimal" id="drop"', 'drop', 'drop'],
  ['<input type="text" inputmode="decimal" id="sg"', 'sg', 'sg'],
  ['<input type="text" inputmode="decimal" id="cv"', 'cv', 'cv']
]) {
  const match = html.match(new RegExp(attribute.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + ' value="([^"]*)"'));
  assert.ok(match, 'control carries a default: ' + id);
  assert.equal(match[1], defaults[key], 'markup default matches the core: ' + id);
}
assert.ok(/id="rated-cv" value=""/.test(html), 'the rated Cv starts blank, so the first render sizes only');
assert.ok(/\[hidden\]\{display:none!important\}/.test(html), 'the mode panels hide against the grid rules');
assert.ok(/flowWrap\.hidden = mode === "flow"/.test(html), 'the computed flow field hides in the flow mode');
assert.ok(/ratedWrap\.hidden = mode !== "size"/.test(html), 'the rated Cv field only shows when sizing');
assert.ok(/repeat\(2,minmax\(0,1fr\)\)/.test(html), 'the fields sit in two columns at desktop width');
assert.ok(/role="alert"/.test(html), 'errors are announced');
assert.ok(/aria-live="polite"/.test(html), 'results are announced');
assert.ok(/\/assets\/style\.css/.test(html), 'shared stylesheet');
assert.ok(/\/assets\/theme-init\.js/.test(html) && /\/assets\/app\.js/.test(html), 'shared scripts');
assert.ok(/<main>/.test(html) && /<h1>/.test(html), 'landmark and heading');
assert.ok(/min-height:44px/.test(html), 'controls keep a touch-sized target');
assert.ok(/focus-visible/.test(html), 'keyboard focus is visible');
assert.ok(/@media \(max-width:460px\)/.test(html), 'the layout collapses on narrow screens');
assert.ok(/overflow-wrap:anywhere/.test(html), 'long values wrap');
assert.ok(/name="vt:guidance"/.test(html), 'the page carries its own guidance');
assert.ok(/novalidate/.test(html), 'the form validates on its own terms');
assert.ok(/cavitation/.test(html) && /choked flow/.test(html), 'the method names what it does not model');
assert.ok(/compressible-flow/.test(html), 'the page says gas needs another method');
assert.ok(!/fetch\s*\(|XMLHttpRequest|localStorage|sessionStorage|indexedDB|sendBeacon|new Function|eval\s*\(/.test(html),
  'no network, storage or dynamic evaluation');
assert.ok(!/https?:\/\//.test(html), 'no external URLs');
assert.ok(!/<img\b|<iframe\b|@import|<link[^>]+href="(?!\/assets\/style\.css)/.test(html), 'no foreign assets');
assert.ok(!/[^\x00-\x7F]/.test(html), 'the page source stays ASCII');
assert.ok(!/\son[a-z]+="/i.test(html), 'no inline event handlers');
assert.equal(record.sources.length, 3, 'the record cites the three fetched references');
assert.ok(record.sources.every((source) => /^https:\/\//.test(source.url) && source.title.length > 40),
  'every source carries a specific title and an https URL');
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');

console.log('control valve Cv: ' + batches + ' seeded batches against the SI oracle, the Cv 1 and Kv 1 '
  + 'definitions, the 0.865 conversion, the sizing/flow/drop inversions, ' + replayed + ' catalog fields across '
  + cases + ' cases replayed; page contract passes');
