/* Regression checks for the outdoor sound propagation calculator core. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'outdoor-sound-propagation-calculator';
const html = fs.readFileSync(path.join(root, 'frontend/tools/' + slug + '/index.html'), 'utf8');
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'the catalog carries the tool');

const startMarker = '/* ospcore:start */';
const endMarker = '/* ospcore:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'outdoor sound core markers missing');
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(html.slice(start, end + endMarker.length) + '\nmodule.exports = OutdoorSoundCore;', sandbox);
const C = sandbox.module.exports;

const run = (input) => C.calculate(input);
const failure = (input) => {
  try { run(input); } catch (error) { return error.message; }
  return null;
};
const AW = [-26.2, -16.1, -8.6, -3.2, 0, 1.2, 1.0, -1.1];
const ALL_BANDS = ['band63', 'band125', 'band250', 'band500', 'band1000', 'band2000', 'band4000', 'band8000'];
const defaults = (overrides) => {
  const base = { ...C.DEFAULTS, ...(overrides || {}) };
  const out = {};
  for (const key of Object.keys(base)) out[key] = String(base[key]);
  return out;
};
const flat = (value, overrides) => {
  const bands = {};
  for (const key of ALL_BANDS) bands[key] = String(value);
  return defaults({ ...bands, ...(overrides || {}) });
};

// ---- Independent reference model: the ISO 9613-1 equations written in dB/m and the
// Table 3 ground functions built as a table, so the two implementations share no helper.
const reference = (input) => {
  const lw = ALL_BANDS.map((key) => Number(input[key]));
  const dp = Number(input.distance), hs = Number(input.sourceHeight), hr = Number(input.receiverHeight);
  const G = Number(input.ground), t = Number(input.temp), rh = Number(input.rh), p = Number(input.pressure);
  const d = Math.hypot(dp, hs - hr);
  const adiv = 20 * Math.log10(d) + 11;
  const T = t + 273.15;
  const ratio = p / 101.325;
  const psat = Math.pow(10, 4.6151 - 6.8346 * Math.pow(273.16 / T, 1.261));
  const hw = rh * psat / ratio;
  const frO = ratio * (24 + 4.04e4 * hw * (hw + 0.02) / (0.391 + hw));
  const tr = T / 293.15;
  const frN = ratio / Math.sqrt(tr) * (9 + 280 * hw * Math.exp(-4.17 * (Math.pow(tr, -1 / 3) - 1)));
  const q = dp <= 30 * (hs + hr) ? 0 : 1 - 30 * (hs + hr) / dp;
  const shapes = [
    (h) => 1.5 + 3.0 * Math.exp(-0.12 * (h - 5) ** 2) * (1 - Math.exp(-dp / 50)) + 5.7 * Math.exp(-0.09 * h ** 2) * (1 - Math.exp(-2.8e-6 * dp ** 2)),
    (h) => 1.5 + 8.6 * Math.exp(-0.09 * h ** 2) * (1 - Math.exp(-dp / 50)),
    (h) => 1.5 + 14.0 * Math.exp(-0.46 * h ** 2) * (1 - Math.exp(-dp / 50)),
    (h) => 1.5 + 5.0 * Math.exp(-0.9 * h ** 2) * (1 - Math.exp(-dp / 50)),
  ];
  const bands = [];
  for (let i = 0; i < 8; i++) {
    const f = 1000 * Math.pow(10, 0.3 * (i - 4));
    const alpha = 8.686 * f * f * (
      1.84e-11 / ratio * Math.sqrt(tr) +
      Math.pow(tr, -2.5) * (0.01275 * Math.exp(-2239.1 / T) / (frO + f * f / frO) + 0.1068 * Math.exp(-3352 / T) / (frN + f * f / frN))
    ) * 1000;
    let agr;
    if (i === 0) agr = -3 - 3 * q;
    else if (i >= 5) agr = -3 * (1 - G) - 3 * q * (1 - G);
    else agr = -3 + G * (shapes[i - 1](hs) + shapes[i - 1](hr)) - 3 * q * (1 - G);
    const aatm = alpha * d / 1000;
    const total = adiv + aatm + agr;
    const lp = lw[i] - total;
    bands.push({ alpha, aatm, agr, total, lp, aw: lp + AW[i] });
  }
  const combine = (values) => {
    const max = Math.max(...values);
    return max + 10 * Math.log10(values.reduce((sum, value) => sum + Math.pow(10, (value - max) / 10), 0));
  };
  return {
    adiv,
    d,
    bands,
    lwa: combine(lw.map((value, index) => value + AW[index])),
    lat: combine(bands.map((band) => band.aw)),
  };
};

// ---- Catalog cases: golden values, boundaries and refusals.
assert.equal(record.testCases.length, 25, 'catalog case count');
const kinds = new Set(record.testCases.map((entry) => entry.kind));
for (const kind of ['golden', 'boundary', 'validation']) assert.ok(kinds.has(kind), 'has ' + kind + ' cases');
let goldenCount = 0;
let boundaryCount = 0;
let validationCount = 0;
for (const testCase of record.testCases) {
  const label = testCase.name;
  if (testCase.kind === 'validation') {
    validationCount++;
    const message = failure(testCase.input);
    assert.ok(message, label + ' is refused');
    assert.ok(message.includes(testCase.expectedError), label + ': got "' + message + '"');
    continue;
  }
  if (testCase.kind === 'golden') goldenCount++; else boundaryCount++;
  const result = run(testCase.input);
  const expected = testCase.expected;
  for (const field of ['lat', 'lwa', 'aDiv', 'noteCount']) {
    assert.equal(result[field], expected[field], label + ' ' + field);
  }
  const ref = reference(testCase.input);
  assert.ok(Math.abs(result.latRaw - ref.lat) <= 1e-6, label + ' receiver level matches the reference');
  assert.ok(Math.abs(result.lwaRaw - ref.lwa) <= 1e-6, label + ' sound power level matches the reference');
  assert.ok(Math.abs(result.aDivRaw - ref.adiv) <= 1e-9, label + ' divergence matches the reference');
  assert.equal(result.bands.length, 8, label + ' eight octave bands');
  for (let i = 0; i < 8; i++) {
    const band = result.bands[i];
    const rb = ref.bands[i];
    assert.equal(band.hz, C.BANDS[i], label + ' band order');
    for (const field of ['alpha', 'aatm', 'agr', 'total', 'lp', 'aw']) {
      assert.ok(Math.abs(band[field] - rb[field]) <= 1e-6, label + ' ' + band.hz + ' Hz ' + field + ': ' + band[field] + ' vs ' + rb[field]);
    }
  }
  assert.equal(result.notes.length, result.noteCount, label + ' notes length');
  assert.equal(result.rows.length, 6, label + ' six summary rows');
  assert.equal(result.bandCards.length, 8, label + ' eight band cards');
  const regime = Number(testCase.input.distance) > 1000 || Number(testCase.input.sourceHeight) > 30 || Number(testCase.input.receiverHeight) > 30;
  assert.equal(result.noteCount, regime ? 1 : 0, label + ' regime note rule');
}
assert.equal(goldenCount, 10, 'ten golden cases');
assert.equal(boundaryCount, 4, 'four boundary cases');
assert.equal(validationCount, 11, 'eleven validation cases');

// ---- Published anchors: ISO 9613-1 atmospheric absorption tables in dB/km.
// The tables are printed for the exact octave-band midband frequencies, so the
// tolerances allow the last-digit convention (under 1.5 %, inside the stated 10 %).
const alphaTables = [
  { temp: 20, rh: 50, values: [0.122, 0.44, 1.31, 2.728, 4.665, 9.887, 29.665, 105.29] },
  { temp: 10, rh: 70, values: [0.121, 0.406, 1.038, 1.924, 3.658, 9.701, 33.058, 118.38] },
  { temp: 0, rh: 80, values: [0.138, 0.376, 0.756, 1.503, 4.061, 13.883, 49.184, 148.155] },
];
for (const table of alphaTables) {
  for (let i = 0; i < 8; i++) {
    const alpha = C.alphaDbPerKm(C.MIDBAND[i], table.temp, table.rh, 101.325);
    const printed = table.values[i];
    assert.ok(Math.abs(alpha - printed) <= printed * 0.015, table.temp + ' C ' + table.rh + ' % ' + C.BANDS[i] + ' Hz: ' + alpha + ' vs ' + printed);
  }
}

// ---- Published worked example: 95 dB in every band, 1.5 m, 200 m, porous ground G = 1,
// 20 C and 70 % RH at standard pressure, from the phonometry QA page. Printed per-band
// receiver levels and total attenuations (rounding to 0.1 dB) are reproduced to 0.06 dB.
const worked = run(flat(95, { distance: '200', sourceHeight: '1.5', receiverHeight: '1.5', ground: '1', temp: '20', rh: '70', pressure: '101.325' }));
const workedLp = [42.6, 35.6, 24.0, 27.7, 35.7, 36.2, 33.4, 22.7];
const workedTotal = [52.4, 59.4, 71.0, 67.3, 59.3, 58.8, 61.6, 72.3];
for (let i = 0; i < 8; i++) {
  assert.ok(Math.abs(worked.bands[i].lp - workedLp[i]) <= 0.06, 'worked example Lp ' + C.BANDS[i] + ': ' + worked.bands[i].lp + ' vs ' + workedLp[i]);
  assert.ok(Math.abs(worked.bands[i].total - workedTotal[i]) <= 0.06, 'worked example A ' + C.BANDS[i] + ': ' + worked.bands[i].total + ' vs ' + workedTotal[i]);
}
assert.equal(worked.lat, 41.0, 'worked example A-weighted level');
assert.equal(worked.lwa, 102.0, '95 dB in every band is 102.0 dB(A)');

// ---- Table 3 ground anchors.
for (let i = 0; i < 8; i++) {
  assert.ok(Math.abs(C.groundAttenuation(i, 0, 0, 0, 500) + 6) < 1e-9, 'hard ground at ground level gives -6 dB in every band: ' + C.BANDS[i]);
}
assert.ok(Math.abs(C.groundAttenuation(5, 1, 0, 0, 500)) < 1e-9, 'porous ground at ground level gives 0 dB at 2 kHz');
assert.ok(Math.abs(C.groundAttenuation(7, 1, 0, 0, 500)) < 1e-9, 'porous ground at ground level gives 0 dB at 8 kHz');
const porousAnchors = [-6, 6.03764, 17.19922, 27.99873, 9.99955, 0, 0, 0];
for (let i = 0; i < 8; i++) {
  assert.ok(Math.abs(C.groundAttenuation(i, 1, 0, 0, 500) - porousAnchors[i]) < 0.001, 'porous ground at ground level anchor ' + C.BANDS[i] + ': ' + C.groundAttenuation(i, 1, 0, 0, 500));
}
const overlap = run(flat(95, { distance: '150', sourceHeight: '3', receiverHeight: '2', ground: '1' }));
assert.ok(Math.abs(overlap.bands[0].agr + 3) < 1e-9, 'at the 30(hs + hr) edge q is 0, so 63 Hz ground attenuation is -3 dB');
const hardLong = run(flat(95, { distance: '500', sourceHeight: '0', receiverHeight: '0', ground: '0' }));
for (let i = 0; i < 8; i++) assert.equal(hardLong.bands[i].agr, -6, 'hard ground at ground level anchor ' + C.BANDS[i]);

// ---- Seeded sweep against the independent reference model.
let seed = 20261220;
const next = () => {
  seed = (seed * 1103515245 + 12345) & 0x7fffffff;
  return seed / 0x80000000;
};
for (let trial = 0; trial < 60; trial++) {
  const input = {
    band63: String(Math.round(next() * 2000) / 10),
    band125: String(Math.round(next() * 2000) / 10),
    band250: String(Math.round(next() * 2000) / 10),
    band500: String(Math.round(next() * 2000) / 10),
    band1000: String(Math.round(next() * 2000) / 10),
    band2000: String(Math.round(next() * 2000) / 10),
    band4000: String(Math.round(next() * 2000) / 10),
    band8000: String(Math.round(next() * 2000) / 10),
    distance: String(1 + Math.round(next() * 19999)),
    sourceHeight: String(Math.round(next() * 2000) / 10),
    receiverHeight: String(Math.round(next() * 1000) / 10),
    ground: String(Math.round(next() * 100) / 100),
    temp: String(-20 + Math.round(next() * 700) / 10),
    rh: String(10 + Math.round(next() * 900) / 10),
    pressure: String(80 + Math.round(next() * 300) / 10),
  };
  const result = run(input);
  const ref = reference(input);
  assert.ok(Math.abs(result.latRaw - ref.lat) <= 1e-6, 'trial ' + trial + ' lat');
  assert.ok(Math.abs(result.lwaRaw - ref.lwa) <= 1e-6, 'trial ' + trial + ' lwa');
  for (let i = 0; i < 8; i++) {
    for (const field of ['aatm', 'agr', 'total', 'lp', 'aw', 'alpha']) {
      assert.ok(Math.abs(result.bands[i][field] - ref.bands[i][field]) <= 1e-6, 'trial ' + trial + ' band ' + C.BANDS[i] + ' ' + field);
    }
  }
  assert.equal(result.noteCount, (Number(input.distance) > 1000 || Number(input.sourceHeight) > 30 || Number(input.receiverHeight) > 30) ? 1 : 0, 'trial ' + trial + ' note count');
}

// ---- Helpers, rounding and validation.
assert.equal(C.roundTo(0.125, 2), 0.13, 'half rounds up');
assert.equal(C.roundTo(-0.125, 2), -0.13, 'negative half rounds away from zero');
assert.equal(C.roundTo(-0.0049, 2), 0, 'rounded zero is positive zero');
assert.ok(Object.is(C.roundTo(-0.0049, 2), 0), 'no negative zero escapes the rounding helper');
assert.equal(C.roundTo(27.75, 1), 27.8, 'levels round to one decimal');
assert.ok(Math.abs(C.MIDBAND[0] - 63.09573) < 1e-4, 'the 63 Hz band uses the exact midband frequency');
assert.ok(Math.abs(C.MIDBAND[7] - 7943.2823) < 1e-3, 'the 8 kHz band uses the exact midband frequency');
assert.ok(Math.abs(C.MIDBAND[4] - 1000) < 1e-9, '1 kHz is the reference frequency');
assert.deepEqual(Array.from(C.A_WEIGHT), AW, 'IEC 61672-1 octave-band A-weighting');
assert.deepEqual(Array.from(C.BANDS), [63, 125, 250, 500, 1000, 2000, 4000, 8000], 'eight nominal octave bands');
assert.equal(C.T0, 293.15);
assert.equal(C.T01, 273.16);
assert.equal(C.PR, 101.325);
assert.equal(C.parseNumber(' 12,5 ', 'distance'), 12.5, 'a comma decimal is accepted');
assert.equal(C.parseNumber('2e2', 'distance'), 200, 'exponent notation is accepted');
assert.equal(failure(defaults({ band63: '' })), 'Enter a number for the 63 Hz sound power level.');
assert.equal(failure(defaults({ band500: 'loud' })), 'Enter a number for the 500 Hz sound power level.');
assert.equal(failure(defaults({ pressure: 'abc' })), 'Enter a number for the atmospheric pressure.');
assert.equal(failure(defaults({ distance: '0' })), 'The ground distance must be between 1 and 20,000 m.');
assert.equal(failure(defaults({ distance: '20001' })), 'The ground distance must be between 1 and 20,000 m.');
assert.equal(failure(defaults({ sourceHeight: '-1' })), 'The source height must be between 0 and 200 m.');
assert.equal(failure(defaults({ receiverHeight: '101' })), 'The receiver height must be between 0 and 100 m.');
assert.equal(failure(defaults({ ground: '1.5' })), 'The ground factor must be between 0 and 1 (0 hard ground, 1 porous ground).');
assert.equal(failure(defaults({ temp: '-25' })), 'The air temperature must be between -20 and 50 °C.');
assert.equal(failure(defaults({ rh: '9' })), 'The relative humidity must be between 10 and 100 %.');
assert.equal(failure(defaults({ pressure: '120' })), 'The atmospheric pressure must be between 80 and 110 kPa.');
assert.equal(failure(defaults({ band8000: '201' })), 'The 8 kHz sound power level must be between 0 and 200 dB.');
assert.equal(failure(defaults({ band63: '-1' })), 'The 63 Hz sound power level must be between 0 and 200 dB.');
assert.ok(/sound power level/.test(failure(defaults({ band1000: '-0.1' }))), 'a band refusal names the band');
assert.ok(/20,000 m/.test(failure(defaults({ distance: '0' }))), 'the distance limit shows a thousands separator');

const defaultCase = run(C.DEFAULTS);
assert.equal(defaultCase.lat, 27.8, 'the default page case lands at 27.8 dB');
assert.equal(defaultCase.latText, '27.8', 'the headline text is one decimal');
assert.equal(defaultCase.lwa, 93.7, 'default sound power level');
assert.equal(defaultCase.aDiv, 65.0, 'default divergence');
assert.equal(defaultCase.attenuation, 65.9, 'default total attenuation');
assert.equal(defaultCase.noteCount, 0, 'the defaults stay inside the clause 9 regime');
assert.equal(defaultCase.rows[0][1], '93.7 dB', 'the sound power row');
assert.equal(defaultCase.rows[1][1], '65.0 dB', 'the divergence row');
assert.equal(defaultCase.rows[2][1], '0.1 to 58.4 dB', 'the atmospheric absorption range row');
assert.equal(defaultCase.rows[3][1], '-4.8 to 1.5 dB', 'the ground effect range row');
assert.equal(defaultCase.rows[4][1], '500.0 m', 'the straight-line path row');
assert.equal(defaultCase.rows[5][1], '65.9 dB', 'the attenuation row');
assert.equal(defaultCase.bandCards[0].lpText, '39.8 dB', 'the 63 Hz receiver level');
assert.equal(defaultCase.bandCards[0].awText, '13.6 dB', 'the 63 Hz A-weighted band level');
assert.equal(defaultCase.bandCards[0].totalText, '60.2 dB', 'the 63 Hz total attenuation');
assert.equal(defaultCase.bandCards[7].awText, '-52.1 dB', 'the 8 kHz band is absorbed at 500 m');
assert.ok(/500\.0 m path/.test(defaultCase.sub), 'the summary names the path length');
assert.ok(/93\.7 dB sound power minus 65\.9 dB attenuation/.test(defaultCase.sub), 'the summary states power and attenuation');
const far = run(flat(95, { distance: '1500' }));
assert.equal(far.noteCount, 1, 'a path beyond 1,000 m carries the clause 9 note');
assert.ok(/clause 9/.test(far.notes[0]), 'the note cites clause 9');
const tall = run(flat(95, { sourceHeight: '31' }));
assert.equal(tall.noteCount, 1, 'a source above 30 m carries the regime note');
const highReceiver = run(flat(95, { receiverHeight: '31' }));
assert.equal(highReceiver.noteCount, 1, 'a receiver above 30 m carries the regime note');
const edgeRegime = run(flat(95, { distance: '1000', sourceHeight: '30', receiverHeight: '30' }));
assert.equal(edgeRegime.noteCount, 0, 'the 1,000 m and 30 m limits themselves do not note');
const quiet = run(flat(45, { distance: '5000' }));
assert.ok(quiet.lat < 0, 'a quiet source at 5 km gives a negative level');

// ---- Page contracts.
const ids = ['osp-form', 'in-band63', 'in-band125', 'in-band250', 'in-band500', 'in-band1000', 'in-band2000', 'in-band4000', 'in-band8000',
  'in-distance', 'in-sourceHeight', 'in-receiverHeight', 'in-ground', 'in-temp', 'in-rh', 'in-pressure',
  'err', 'out', 'lat-value', 'lat-sub', 'rows', 'bands', 'notes', 'help'];
for (const id of ids) assert.ok(html.includes('id="' + id + '"'), 'element ' + id);
assert.ok(/<form id="osp-form" novalidate>/.test(html), 'the form is present');
assert.equal((html.match(/<script\b/g) || []).length, 3, 'theme-init, app.js and the tool script');
assert.ok(html.includes('role="alert"'), 'the error box announces itself');
assert.ok(html.includes('id="out" aria-live="polite"'), 'the result panel is a live region');
assert.ok(/<button type="submit">Calculate level<\/button>/.test(html), 'submit button');
assert.ok(!/https?:\/\//.test(html.slice(html.indexOf('<body>'))), 'no network references in the body');
assert.ok(!/localStorage|sessionStorage|fetch\(|XMLHttpRequest/.test(html), 'no storage or network calls');
assert.ok(!/onclick\s*=/.test(html), 'no inline event handlers');
assert.ok(!/<table\b/.test(html), 'no table needs an overflow wrapper');
assert.ok(/min-height:44px/.test(html), 'controls keep a 44 px target');
assert.ok(/@media\(max-width:760px\)/.test(html) && /@media\(max-width:360px\)/.test(html), 'the grids stack on narrow screens');
assert.ok(/Math\.exp\(-2239\.1/.test(html) && /Math\.exp\(-3352/.test(html), 'the core carries the ISO 9613-1 relaxation terms');
assert.ok(/Math\.pow\(10, 0\.3 \* \(index - 4\)\)/.test(html), 'the core uses the exact midband frequencies');
assert.ok(html.includes('ISO 9613-2:1996'), 'the page names the standard and edition');
assert.ok(html.includes('ISO 9613-1'), 'the page names the absorption standard');
assert.ok(html.includes('IEC 61672-1'), 'the page names the weighting standard');
assert.ok(html.includes('Clause 9'), 'the page states the accuracy regime');
assert.ok(/not included/.test(html) && /Barriers/.test(html), 'the page lists the excluded terms');
const wiring = html.slice(end + endMarker.length);
assert.ok(!/function calculate|function alphaDbPerKm|function groundAttenuation/.test(wiring), 'the wiring calls helpers through the core');
assert.ok(/OutdoorSoundCore\.calculate\(collect\(\)\)/.test(wiring), 'the wiring computes through the core');
assert.ok(/aria-invalid/.test(wiring), 'the wiring marks the offending field');

// ---- Catalog record.
assert.equal(record.name, 'Outdoor Sound Propagation Calculator');
assert.equal(record.category, 'Environment');
assert.equal(record.subcategory, 'Estimation & calculation');
assert.equal(record.listed, true);
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.equal(record.reviewedAt, null);
assert.ok(record.icon.length >= 1 && !/\s/.test(record.icon), 'the icon is a single glyph');
assert.ok(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/.test(record.added), 'added is UTC');
assert.ok(record.added <= '2026-12-21', 'added is not in the future');
assert.equal(record.sources.length, 4, 'four primary citations');
assert.ok(/ISO 9613-2:1996/.test(record.sources[0].title) && /Table 3/.test(record.sources[0].title), 'the ISO 9613-2 source names Table 3');
assert.ok(/KMExhibit9\.pdf$/.test(record.sources[0].url), 'the ISO 9613-2 citation is the fetched full text');
assert.ok(/ISO 9613-1:1993/.test(record.sources[1].title) && /equations \(3\) to \(5\)/.test(record.sources[1].title), 'the ISO 9613-1 source names the equations');
assert.ok(/ISO-9613-1-1993\.pdf$/.test(record.sources[1].url), 'the ISO 9613-1 citation is the fetched preview');
assert.ok(/WindPRO/.test(record.sources[2].title) && /Appendix A/.test(record.sources[2].title), 'the WindPRO appendix source');
assert.ok(/Appendix_A_DECIBEL\.pdf$/.test(record.sources[2].url), 'the WindPRO citation is the fetched appendix');
assert.ok(/Strutt/.test(record.sources[3].title) && /Ground Attenuation/.test(record.sources[3].title), 'the Strutt ground attenuation source');
assert.ok(/EnviroGroundAtten\.htm$/.test(record.sources[3].url), 'the Strutt citation is the fetched help page');
for (const source of record.sources) assert.ok(/^https:\/\/\S+$/.test(source.url), 'every source URL is absolute https: ' + source.url);
assert.ok(/ISO 9613-2:1996/.test(record.method) && /Table 3/.test(record.method), 'the method names the standard and table');
assert.ok(/f = 1000 x 10\^\(0\.3 k\)/.test(record.method), 'the method states the exact midband frequencies');
assert.ok(/101\.325 kPa/.test(record.method), 'the method states the reference pressure');
assert.ok(/round(ed)? half away from zero/.test(record.method), 'the method states the rounding');
assert.ok(/2024 revision/.test(record.method), 'the method notes the 2024 revision');
assert.ok(/clause 9/.test(record.method), 'the method states the clause 9 accuracy regime');
assert.ok(record.method.length > 2000, 'the method explains the model and its limits');
assert.equal(new Set(record.tags).size, record.tags.length, 'tags are internally unique');
for (const tag of record.tags) assert.equal(tag, tag.toLowerCase(), 'tags are lowercase');
assert.equal(new Set(record.aliases).size, record.aliases.length, 'aliases are internally unique');
const others = new Set();
for (const tool of catalog.tools) {
  if (tool.slug === slug) continue;
  for (const value of [tool.slug, tool.name.toLowerCase(), ...(tool.aliases || []).map((a) => a.toLowerCase())]) others.add(value);
}
for (const alias of record.aliases) {
  assert.ok(!others.has(alias.toLowerCase()), 'alias does not collide: ' + alias);
}
assert.equal(catalog.tools.length, 3156, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2894, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Environment').length, 83, 'Environment count');
assert.equal(catalog.tools.filter((tool) => tool.slug === slug).length, 1, 'the slug appears once');

console.log('outdoor sound propagation calculator: ' + record.testCases.length + ' catalog cases, 60 seeded trials, the independent reference, published absorption and worked-example anchors and page contracts passed');
