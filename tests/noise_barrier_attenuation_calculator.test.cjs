/* Noise barrier attenuation calculator: the ISO 9613-2 single-diffraction
   barrier term with the Table 3 ground term, the sign convention for a sight
   line above the barrier, the 20 dB cap, every catalog case and the page
   contract. The reference model below is written from the standard text so
   the random sweep is not a comparison of the page with itself. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'noise-barrier-attenuation-calculator';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* barrier-core:start */';
const endMarker = '/* barrier-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(core), 'the core stays free of DOM access');
const C = vm.runInThisContext('(function(){\n' + core + '\nreturn NoiseBarrierCore;\n})')();

const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record exists');

const plain = (value) => JSON.parse(JSON.stringify(value));
const plan = (input) => plain(C.calculate(input));
const failure = (input) => {
  try { C.calculate(input); } catch (error) { return error.message; }
  return null;
};
const defaults = (over) => Object.assign({}, C.DEFAULTS, over || {});

// ---------- Independent reference model (ISO 9613-2:1996 clauses 7.3.1 and 7.4).
const BANDS = [63, 125, 250, 500, 1000, 2000, 4000, 8000];
const WEIGHTS = [-26.2, -16.1, -8.6, -3.2, 0, 1.2, 1.0, -1.1];
const roundHalf = (value, places) => {
  const f = 10 ** places;
  const s = value < 0 ? -1 : 1;
  const n = Math.floor(Math.abs(value) * f + 0.5 + 1e-12) / f;
  return n === 0 ? 0 : s * n;
};
function refGround(freq, G, hs, hr, dp) {
  const q = dp <= 30 * (hs + hr) ? 0 : 1 - 30 * (hs + hr) / dp;
  if (freq === 63) return -3 - 3 * q;
  if (freq >= 2000) return -3 * (1 - G) - 3 * q * (1 - G);
  const one = 1 - Math.exp(-dp / 50);
  const shapes = {
    125: (h) => 1.5 + 3.0 * Math.exp(-0.12 * (h - 5) ** 2) * one + 5.7 * Math.exp(-0.09 * h ** 2) * (1 - Math.exp(-2.8e-6 * dp ** 2)),
    250: (h) => 1.5 + 8.6 * Math.exp(-0.09 * h ** 2) * one,
    500: (h) => 1.5 + 14.0 * Math.exp(-0.46 * h ** 2) * one,
    1000: (h) => 1.5 + 5.0 * Math.exp(-0.9 * h ** 2) * one
  };
  const shape = shapes[freq];
  return (-1.5 + G * shape(hs)) + (-1.5 + G * shape(hr)) - 3 * q * (1 - G);
}
function reference(input) {
  const num = (value) => Number(String(value).trim().replace(',', '.'));
  const hs = num(input.sourceHeight), hr = num(input.receiverHeight), hb = num(input.barrierHeight);
  const d1 = num(input.sourceDistance), d2 = num(input.receiverDistance), G = num(input.ground);
  const dp = d1 + d2;
  const d = Math.hypot(dp, hs - hr);
  const dss = Math.hypot(d1, hb - hs);
  const dsr = Math.hypot(d2, hb - hr);
  const los = hs + (hr - hs) * d1 / dp;
  const clearance = hb - los;
  const zAbs = dss + dsr - d;
  const z = clearance < 0 ? -zAbs : zAbs;
  const kmet = z > 0 ? Math.exp(-Math.sqrt(dss * dsr * d / (2 * z)) / 2000) : 1;
  const bands = BANDS.map((freq, i) => {
    const lambda = 340 / freq;
    const arg = 3 + (20 / lambda) * z * kmet;
    const raw = arg > 0 ? 10 * Math.log10(arg) : 0;
    const capped = raw > 20;
    const dz = raw < 0 ? 0 : (capped ? 20 : raw);
    const agr = refGround(freq, G, hs, hr, dp);
    const abar = Math.max(0, dz - agr);
    return { freq, dz, agr, abar, capped };
  });
  const abarBands = bands.map((b) => b.abar);
  const sum = (values) => {
    const max = Math.max(...values);
    let t = 0;
    for (const v of values) t += 10 ** ((v - max) / 10);
    return max + 10 * Math.log10(t);
  };
  const ilA = sum(WEIGHTS) - sum(abarBands.map((v, i) => WEIGHTS[i] - v));
  let noteCount = 0;
  if (z < 0) noteCount += 1;
  if (bands.some((b) => b.capped)) noteCount += 1;
  if (d > 1000 || hs > 30 || hr > 30 || hb > 30) noteCount += 1;
  const head = bands[3];
  return {
    d: roundHalf(d, 2),
    z: roundHalf(z, 3),
    clearance: roundHalf(clearance, 3),
    kmet: roundHalf(kmet, 4),
    dz500: roundHalf(head.dz, 1),
    agr500: roundHalf(head.agr, 1),
    abar500: roundHalf(head.abar, 1),
    abar: abarBands.map((v) => roundHalf(v, 1)),
    ilA: roundHalf(ilA, 1),
    noteCount
  };
}

// ---------- Published anchors: the DAAAM 2015 chapter's equation (7) at 500 Hz.
const daaamDz = (z, dss, dsr, d, lambda) => {
  const kmet = Math.exp(-Math.sqrt(dss * dsr * d / (2 * z)) / 2000);
  return 10 * Math.log10(3 + (20 / lambda) * z * kmet);
};
assert.ok(Math.abs(daaamDz(0.86, 4.71, 5.2, 9.05, 0.68) - 14.5) < 0.01, 'the published 14.5 dB case');
assert.ok(Math.abs(daaamDz(2.35, 5.6, 5.8, 9.05, 0.68) - 18.5) <= 0.1, 'the published 18.5 dB case holds to 0.1 dB');
assert.equal(C.SPEED_OF_SOUND, 340, 'wavelength uses the standard 340 m/s');
assert.ok(Math.abs(C.SPEED_OF_SOUND / C.BANDS[3] - 0.68) < 1e-12, '500 Hz is the paper 0.68 m wavelength');

// ---------- Defaults and the headline band.
const d0 = plan(defaults());
assert.equal(d0.z, 0.606, 'default path difference');
assert.equal(d0.clearance, 3.5, 'default clearance above the sight line');
assert.equal(d0.d, 45, 'default direct path');
assert.equal(d0.kmet, 0.9364, 'default K_met');
assert.equal(d0.dz500, 12.9, 'default D_z at 500 Hz');
assert.equal(d0.agr500, 1.5, 'default A_gr at 500 Hz');
assert.equal(d0.abar500, 11.5, 'default insertion loss at 500 Hz');
assert.deepEqual(d0.abar, [10.1, 9.6, 7.9, 11.5, 16.7, 19.9, 21.5, 21.5], 'default band insertion loss');
assert.equal(d0.ilA, 16.6, 'default flat-spectrum A-weighted insertion loss');
assert.equal(d0.abarText, '11.5', 'the headline text');
assert.equal(d0.sub, 'Path difference 0.606 m over a 45.00 m direct path; 3.500 m above the line of sight; D_z 12.9 dB minus A_gr 1.5 dB.', 'the sub line');
assert.equal(d0.noteCount, 1, 'one note at the defaults');
assert.equal(d0.notes[0], 'D_z reaches the 20 dB single-diffraction cap in the 4 kHz and 8 kHz bands.', 'the cap note names both bands');
assert.equal(d0.rows.length, 10, 'ten summary rows');
assert.equal(d0.rows[7][1], '12.9 dB', 'the 500 Hz D_z row');
assert.equal(d0.rows[9][1], '16.6 dB', 'the A-weighted row');
assert.equal(d0.bandCards.length, 8, 'eight octave-band cards');

// ---------- The sign convention: a barrier top below the sight line has z < 0.
const sight = plan(defaults({ sourceHeight: '6', barrierHeight: '4', sourceDistance: '10', receiverDistance: '20' }));
assert.ok(sight.z < 0, 'z is negative when the barrier top is below the line of sight');
assert.equal(sight.z, -0.018, 'the signed path difference');
assert.ok(sight.clearance < 0, 'the clearance is negative');
assert.equal(sight.kmet, 1, 'K_met is one for z <= 0');
assert.equal(sight.notes[0], C.SIGHT_NOTE, 'the sight-line note comes first');
assert.ok(sight.sub.includes('0.500 m below the line of sight'), 'the sub line says below the sight line');
const atZero = plan(defaults({ sourceHeight: '1.5', receiverHeight: '1.5', barrierHeight: '1.5', sourceDistance: '10', receiverDistance: '20' }));
assert.equal(atZero.z, 0, 'a barrier top on the sight line has z = 0');
assert.equal(atZero.kmet, 1, 'K_met is one at z = 0');
assert.equal(atZero.dz500, 4.8, '10 log10(3) at the sight line');
assert.equal(atZero.noteCount, 0, 'z = 0 is not a sight-line note');

// ---------- Cap, regime and rounded values.
const high = plan(defaults({ barrierHeight: '35', sourceDistance: '30', receiverDistance: '60', ground: '0' }));
assert.equal(high.dz500, 20, 'D_z is capped at 20 dB');
assert.equal(high.noteCount, 2, 'cap and regime notes');
assert.ok(high.notes.some((n) => n === C.REGIME_NOTE), 'the regime note');
const longPath = plan(defaults({ barrierHeight: '10', sourceHeight: '2', receiverHeight: '2', sourceDistance: '500', receiverDistance: '1500' }));
assert.ok(longPath.notes.some((n) => n === C.REGIME_NOTE), 'distance over 1 km adds the regime note');
assert.equal(C.roundTo(0.05, 1), 0.1, 'half away from zero');
assert.equal(C.roundTo(-0.05, 1), -0.1, 'half away from zero on negatives');
assert.equal(C.roundTo(-0.0001, 3), 0, 'a negative that rounds to zero becomes 0');
assert.equal(C.fixed(-0, 1), '0.0', 'no negative zero text');

// ---------- Table 3 ground anchors.
for (let i = 0; i < 8; i += 1) {
  assert.ok(Math.abs(C.groundAttenuation(i, 0, 0, 0, 500) + 6) < 1e-9, 'hard ground at ground level is -6 dB: ' + BANDS[i]);
}
const porousAnchors = [-6, 6.03764, 17.19922, 27.99873, 9.99955, 0, 0, 0];
for (let i = 0; i < 8; i += 1) {
  assert.ok(Math.abs(C.groundAttenuation(i, 1, 0, 0, 500) - porousAnchors[i]) < 0.001, 'porous ground anchor ' + BANDS[i]);
}
assert.ok(Math.abs(C.groundAttenuation(0, 1, 3, 2, 150) + 3) < 1e-9, 'q is 0 at 30 (h_s + h_r), so 63 Hz is -3 dB');

// ---------- Seeded random sweep against the independent model.
let seed = 20261222;
const next = () => {
  seed = (seed * 1103515245 + 12345) & 0x7fffffff;
  return seed / 0x80000000;
};
const r2 = (v) => String(Math.round(v * 100) / 100);
let randomCases = 0;
for (let trial = 0; trial < 240; trial += 1) {
  const mode = trial % 4;
  let hs, hr, hb, d1, d2, G;
  if (mode === 0) {
    hs = next() * 10; hr = next() * 10; hb = 0.1 + next() * 8;
    d1 = 0.1 + next() * 100; d2 = 0.1 + next() * 100; G = next();
  } else if (mode === 1) {
    hs = next() * 100; hr = next() * 100; hb = 0.1 + next() * 99.9;
    d1 = 0.1 + next() * 4999.9; d2 = 0.1 + next() * 4999.9; G = next();
  } else if (mode === 2) {
    hs = next() * 40; hr = next() * 5; hb = 0.1 + next() * 6;
    d1 = 0.1 + next() * 60; d2 = 0.1 + next() * 60; G = [0, 0.3, 0.5, 0.7, 1][Math.floor(next() * 5)];
  } else {
    hs = 0.5 + next() * 8; hr = 0.5 + next() * 8;
    const los = hs + (hr - hs) * (0.2 + next() * 0.6);
    hb = Math.max(0.1, los + (next() - 0.5) * 0.6);
    d1 = 0.5 + next() * 80; d2 = 0.5 + next() * 80; G = next();
  }
  const input = {
    sourceHeight: r2(hs), receiverHeight: r2(hr), barrierHeight: r2(hb),
    sourceDistance: r2(d1), receiverDistance: r2(d2), ground: r2(G)
  };
  const got = plan(input);
  const want = reference(input);
  for (const key of ['z', 'clearance', 'kmet', 'dz500', 'agr500', 'abar500', 'abar', 'ilA', 'noteCount']) {
    assert.deepEqual(got[key], want[key], 'random ' + trial + ' (' + mode + ') ' + key + ' for ' + JSON.stringify(input));
  }
  assert.equal(got.abar.length, 8, 'random ' + trial + ': eight bands');
  assert.ok(got.abar.every((v) => v >= 0), 'random ' + trial + ': no negative insertion loss');
  assert.ok(got.bands.every((b) => b.dz >= 0 && b.dz <= 20), 'random ' + trial + ': D_z stays between 0 and 20 dB');
  assert.ok(got.kmet >= 0 && got.kmet <= 1, 'random ' + trial + ': K_met in [0, 1]');
  randomCases += 1;
}
assert.equal(randomCases, 240, 'random sweep ran');

// ---------- Catalog replay.
const kinds = { golden: 0, boundary: 0, validation: 0 };
let replayedFields = 0;
for (const testCase of record.testCases) {
  kinds[testCase.kind] += 1;
  if (testCase.kind === 'validation' && testCase.expectedError !== undefined) {
    assert.equal(failure(testCase.input), testCase.expectedError, testCase.name + ': refusal text');
    replayedFields += 1;
    continue;
  }
  const report = plan(testCase.input);
  assert.ok(testCase.expected, testCase.name + ': expected values present');
  for (const [key, expected] of Object.entries(testCase.expected)) {
    if (Array.isArray(expected)) assert.deepEqual(report[key], expected, testCase.name + ': ' + key);
    else assert.equal(report[key], expected, testCase.name + ': ' + key);
    replayedFields += 1;
  }
}
assert.ok(kinds.golden >= 8, 'at least eight golden cases');
assert.ok(kinds.boundary >= 8, 'at least eight boundary cases');
assert.ok(kinds.validation >= 12, 'at least twelve validation cases');
assert.equal(record.testCases.length, kinds.golden + kinds.boundary + kinds.validation, 'case kinds cover every case');
assert.ok(record.testCases.length >= 50, 'a broad case set');

// ---------- Page contract and catalog metadata.
assert.equal(record.category, 'Environment', 'category');
assert.equal(record.subcategory, 'Estimation & calculation', 'subcategory');
assert.equal(record.listed, true, 'listed');
assert.equal(record.risk, 'low', 'risk');
assert.equal(record.maturity, 'draft', 'maturity');
assert.equal(record.reviewedAt, null, 'unreviewed');
assert.equal(record.added, '2026-12-22T02:10:00Z', 'added date');
assert.equal(record.sources.length, 4, 'four citations');
assert.deepEqual(record.sources.map((source) => source.url), [
  'https://puc.sd.gov/commission/dockets/electric/2019/el19-003/KMExhibit9.pdf',
  'https://daaam.info/Downloads/Pdfs/science_books_pdfs/2015/Sc_Book_2015-016.pdf',
  'https://strutt.arup.com/help/Environmental_Noise/EnviroBarrierAtten.htm',
  'https://strutt.arup.com/help/Environmental_Noise/EnviroGroundAtten.htm'
], 'source URLs');
for (const source of record.sources) assert.ok(source.title.length > 20, 'source title is specific');
assert.ok(/20 dB single-diffraction cap/.test(record.sources[0].title), 'the standard citation names the clause 7.4 terms');
assert.ok(/14\.5 dB/.test(record.sources[1].title), 'the paper citation names its worked example');
assert.ok(/2024/.test(record.sources[2].title), 'the barrier help cites the 2024 change');
assert.ok(record.method.length > 900, 'method text');
assert.ok(/d_ss \+ d_sr - d/.test(record.method), 'the method gives the path difference');
assert.ok(/negated whenever the clearance is negative/.test(record.method), 'the method states the sign rule');
assert.ok(record.description.length > 150, 'description');
assert.ok(record.guidance.length < 520, 'guidance stays short');
assert.equal(record.aliases.length, new Set(record.aliases.map((alias) => alias.toLowerCase())).size, 'aliases are distinct');
for (const tag of ['environment', 'noise', 'acoustics', 'barrier', 'insertion-loss', 'iso-9613', 'diffraction', 'outdoor', 'octave-band']) {
  assert.ok(record.tags.includes(tag), 'tag: ' + tag);
}
assert.equal(html.includes('id="barrier-form"'), true, 'the form has an id');
assert.equal(/<button(?![^>]*\btype=)/.test(html), false, 'every button carries a type');
const ids = [...html.matchAll(/\sid="([^"]+)"/g)].map((match) => match[1]);
assert.equal(new Set(ids).size, ids.length, 'ids are unique');
assert.ok(!/https?:\/\/(?!www\.w3\.org\/2000\/svg)/.test(html), 'no off-site URLs in the page');
assert.ok(html.includes('novalidate'), 'the form is novalidate');
for (const field of ['sourceHeight', 'receiverHeight', 'barrierHeight', 'sourceDistance', 'receiverDistance', 'ground']) {
  assert.ok(new RegExp('<label[^>]*for="in-' + field + '"').test(html), 'the ' + field + ' field is labelled');
  assert.ok(html.includes('id="in-' + field + '"'), 'the ' + field + ' input exists');
}
assert.ok(html.includes('aria-live="polite"'), 'results are announced');
assert.ok(html.includes('role="alert"'), 'errors are announced');
assert.ok(html.includes('min-height:44px'), 'the buttons keep a 44 px target');
assert.ok(html.includes('tool-sources li,.tool-sources a{overflow-wrap:anywhere}'), 'source titles wrap');
assert.ok(!/form\.action|fetch\(|XMLHttpRequest|sendBeacon/.test(html), 'the page never sends anything');
assert.ok(!/innerHTML|outerHTML|document\.write/.test(html), 'the page builds no HTML strings');
assert.ok(!/\beval\(|new Function/.test(html), 'no dynamic code');
assert.ok(/NoiseBarrierCore\.calculate\(collect\(\)\)/.test(html), 'the wiring calls the core');
assert.equal((html.match(/barrier-core:start/g) || []).length, 1, 'one core start marker');

// Growth pins for this cycle.
assert.equal(catalog.tools.length, 3168, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2906, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Environment').length, 84, 'Environment count');

console.log(`${slug}: ${record.testCases.length} catalog cases (${replayedFields} fields), ` +
  'independent model over 240 random cases, published anchors, ground anchors and page contract ok');
