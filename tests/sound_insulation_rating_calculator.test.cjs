/* Sound insulation ratings: an independent contour-fit model, the published
   booth curve as an external anchor, the ASTM E413 single-band rule, ISO
   717-1 band handling, rounding, refusals, catalog replay and the page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'sound-insulation-rating-calculator';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* rating-core:start */';
const endMarker = '/* rating-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\.|fetch\s*\(/.test(core), 'the core stays free of DOM and network access');
const C = vm.runInThisContext('(function () {\n' + core + '\nreturn RatingCore;\n})')();

const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record exists');

const failure = (fn) => {
  try { fn(); } catch (error) { return error.message; }
  return null;
};
const close = (actual, expected, label, tolerance = 1e-9) => {
  assert.ok(Math.abs(actual - expected) <= tolerance, label + ': ' + actual + ' vs ' + expected);
};

// ---- Exported tables and defaults.
const BANDS = [100, 125, 160, 200, 250, 315, 400, 500, 630, 800, 1000, 1250, 1600, 2000, 2500, 3150, 4000];
const OFFS = [-19, -16, -13, -10, -7, -4, -1, 0, 1, 2, 3, 4, 4, 4, 4, 4, 4];
assert.deepEqual(Array.from(C.BANDS), BANDS);
assert.deepEqual(Array.from(C.OFFSETS), OFFS);
assert.equal(C.MIN_LEVEL, 0);
assert.equal(C.MAX_LEVEL, 150);
assert.equal(C.DEFAULTS.levels.length, 17);
assert.equal(C.LABELS.length, 17);
assert.deepEqual(Array.from(C.OFFSETS).slice(1), [-16, -13, -10, -7, -4, -1, 0, 1, 2, 3, 4, 4, 4, 4, 4, 4],
  'the E413 125-4000 Hz contour matches Table 1');
assert.deepEqual(Array.from(C.OFFSETS).slice(0, 16), [-19, -16, -13, -10, -7, -4, -1, 0, 1, 2, 3, 4, 4, 4, 4, 4],
  'the ISO 717-1 100-3150 Hz reference curve');

// ---- Independent model: highest valid contour, scanned from the top down.
function model(levels) {
  const numeric = levels.map(Number);
  const stcData = [];
  for (let i = 1; i <= 16; i += 1) stcData.push(Math.floor(numeric[i] + 0.5 + 1e-9));
  const rwData = [];
  for (let i = 0; i <= 15; i += 1) rwData.push(Math.floor(numeric[i] * 10 + 0.5 + 1e-9));
  function fit(data, offsetStart, stc) {
    let rating = null;
    let bestDevs = null;
    for (let s = 200; s >= -50; s -= 1) {
      const scale = stc ? 1 : 10;
      const devs = data.map((value, j) => {
        const contour = (s + OFFS[offsetStart + j]) * scale;
        return Math.max(0, contour - value);
      });
      const total = devs.reduce((sum, value) => sum + value, 0);
      const max = Math.max(...devs);
      const ok = total <= 32 * scale && (!stc || max <= 8 * scale);
      if (ok) { rating = s; bestDevs = devs; break; }
    }
    assert.ok(rating !== null, 'a rating exists for every non-negative curve');
    const scale = stc ? 1 : 10;
    const devs = bestDevs;
    const total = devs.reduce((sum, value) => sum + value, 0);
    const max = Math.max(...devs);
    let worst = null;
    if (max > 0) {
      const index = devs.indexOf(max);
      worst = BANDS[offsetStart + index];
    }
    let single = false;
    if (stc) {
      const next = data.map((value, j) => Math.max(0, ((rating + 1) + OFFS[offsetStart + j]) - value));
      single = Math.max(...next) > 8 && next.reduce((sum, value) => sum + value, 0) <= 32;
    }
    return { rating, total: total / scale, max: max / scale, worst, single };
  }
  const stc = fit(stcData, 1, true);
  const rw = fit(rwData, 0, false);
  return {
    stc: stc.rating,
    rw: rw.rating,
    stcTotal: Math.round(stc.total * 10) / 10,
    stcMax: Math.round(stc.max * 10) / 10,
    stcWorstBand: stc.worst,
    stcSingle: stc.single,
    stcRuleBand: stc.single ? stc.worst : null,
    rwTotal: Math.round(rw.total * 10) / 10,
    rwMax: Math.round(rw.max * 10) / 10,
    rwWorstBand: rw.worst,
    ok: true
  };
}

// ---- The published external anchor: a double-wall booth curve, reported as
// ASTM E413 NIC 29 and EN ISO 717-1 Rw 28 with 25 dB of unfavourable deviation.
const booth = ['5', '12', '12', '15', '16', '21', '23', '26', '28', '32', '41', '47', '54', '61', '73', '79', '81'];
const boothResult = C.rate({ levels: booth });
assert.equal(boothResult.stc, 29, 'published NIC/STC rating');
assert.equal(boothResult.rw, 28, 'published Rw rating');
assert.equal(boothResult.stcTotal, 29);
assert.equal(boothResult.stcMax, 6);
assert.equal(boothResult.stcWorstBand, 250);
assert.equal(boothResult.rwTotal, 25);
assert.equal(boothResult.rwMax, 5);
assert.equal(boothResult.rwWorstBand, 250);
assert.equal(boothResult.stcSingle, false);
assert.equal(boothResult.rows.length, 17);
assert.deepEqual(JSON.parse(JSON.stringify(boothResult.rows[0])),
  { band: 100, level: 5, stcContour: null, stcDeficit: null, rwContour: 9, rwDeficit: 4 });
assert.deepEqual(JSON.parse(JSON.stringify(boothResult.rows[16])),
  { band: 4000, level: 81, stcContour: 33, stcDeficit: 0, rwContour: null, rwDeficit: null });
assert.equal(boothResult.rows[15].band, 3150);
assert.equal(boothResult.rows[15].rwContour, 32);
assert.equal(boothResult.rows[15].stcContour, 33);

// ---- The 8 dB rule and the 32 dB allowance behave as the two standards say.
const base = OFFS.map((offset) => offset + 40);
function shape(changes) {
  const values = base.slice();
  for (const [band, value] of Object.entries(changes)) values[BANDS.indexOf(Number(band))] = value;
  return values;
}
const matched = C.rate({ levels: base });
assert.equal(matched.stc, 42, 'a curve exactly on the 40 dB contour is lifted two points by the 32 dB allowance');
assert.equal(matched.rw, 42);
assert.equal(matched.stcTotal, 32);
assert.equal(matched.stcMax, 2);

const dip = shape({ 2500: base[BANDS.indexOf(2500)] - 12 });
const dipped = C.rate({ levels: dip });
assert.equal(dipped.stc, 36);
assert.equal(dipped.stcSingle, true);
assert.equal(dipped.stcRuleBand, 2500);
assert.equal(dipped.stcMax, 8);
assert.equal(dipped.stcTotal, 8);
assert.equal(dipped.rw, 41, 'ISO 717-1 has no single-band limit, so the same dip leaves Rw at 41');
assert.equal(dipped.rwMax, 13);

const edge = C.rate({ levels: shape({ 2500: base[BANDS.indexOf(2500)] - 8 }) });
assert.equal(edge.stc, 40, 'a maximum deficiency of exactly 8 dB is allowed');
assert.equal(edge.stcSingle, true);
assert.equal(edge.stcRuleBand, 2500);
assert.equal(edge.stcTotal, 8);

const lowEnd = C.rate({ levels: shape({ 125: 0 }) });
assert.equal(lowEnd.stc, 24);
assert.equal(lowEnd.stcSingle, true);
assert.equal(lowEnd.stcRuleBand, 125);
assert.equal(lowEnd.rw, 40);

// ---- Band coverage: STC ignores 100 Hz, Rw ignores 4,000 Hz.
const no100 = C.rate({ levels: shape({ 100: 0 }) });
assert.equal(no100.stc, matched.stc, '100 Hz does not enter the E413 fit');
assert.equal(no100.rw, 40, '100 Hz enters the ISO 717-1 fit');
assert.equal(no100.rwWorstBand, 100);
assert.equal(no100.rwMax, 21);

const no4000 = C.rate({ levels: shape({ 4000: 20 }) });
assert.equal(no4000.rw, matched.rw, '4,000 Hz does not enter the ISO 717-1 fit');
assert.equal(no4000.stc, 24, '4,000 Hz enters the E413 fit');
assert.equal(no4000.stcWorstBand, 4000);
assert.equal(no4000.stcSingle, true);

// ---- Rounding: E413 takes whole decibels, ISO 717-1 keeps one decimal.
const down = C.rate({ levels: OFFS.map((offset) => offset + 40.4) });
const up = C.rate({ levels: OFFS.map((offset) => offset + 40.6) });
assert.equal(down.stc, 42, '0.4 dB rounds down for E413');
assert.equal(up.stc, 43, '0.6 dB rounds up for E413');
assert.equal(down.stcTotal, 32);
assert.equal(up.stcTotal, 32);
const fractional = ['21.4', '24.8', '28.1', '31.3', '34.6', '37.2', '40.4', '42.1', '44.3', '46.2', '48.4', '50.1', '51.2', '52.4', '53.3', '54.2', '55.1'];
const frac = C.rate({ levels: fractional });
assert.equal(frac.stc, 45);
assert.equal(frac.rw, 44);
assert.equal(frac.rwTotal, 22.8, 'Rw keeps the tenth of a decibel');
assert.equal(frac.rwMax, 3.6);

// ---- Range ends accepted, non-numbers and out-of-range refused by band name.
assert.equal(C.readLevel('0', 0), 0);
assert.equal(C.readLevel('150', 16), 150);
assert.equal(C.readLevel(' +4.5 ', 3), 4.5);
assert.equal(C.readLevel('.5', 2), 0.5);
for (const bad of ['', ' ', 'abc', '1e3', '5,6', '-1', '151', 'NaN']) {
  assert.equal(failure(() => C.readLevel(bad, 4)), 'The 250 Hz band must be a number from 0 to 150 dB.');
  assert.equal(failure(() => C.readLevel(bad, 10)), 'The 1,000 Hz band must be a number from 0 to 150 dB.');
}
assert.equal(failure(() => C.rate({ levels: base.slice(0, 16) })),
  'Provide all 17 one-third-octave band levels, from 100 Hz to 4,000 Hz.');
assert.equal(failure(() => C.rate({ levels: base.concat([40]) })),
  'Provide all 17 one-third-octave band levels, from 100 Hz to 4,000 Hz.');
assert.equal(failure(() => C.rate({})), 'Provide all 17 one-third-octave band levels, from 100 Hz to 4,000 Hz.');
assert.equal(failure(() => C.rate(null)), 'Provide all 17 one-third-octave band levels, from 100 Hz to 4,000 Hz.');
assert.equal(failure(() => C.rate({ levels: 'missing' })), 'Provide all 17 one-third-octave band levels, from 100 Hz to 4,000 Hz.');

// ---- A seeded sweep against the independent model and the row invariants.
let seed = 20261220;
const random = () => {
  seed = (seed * 1103515245 + 12345) % 2147483648;
  return seed / 2147483648;
};
let checked = 0;
for (let trial = 0; trial < 300; trial += 1) {
  const levels = BANDS.map((band, index) => {
    const roll = random();
    if (trial % 7 === 0) return (Math.round((10 + roll * 70) * 10) / 10).toString();
    if (trial % 11 === 0) return String(Math.round(roll * 150));
    const contourLevel = 30 + OFFS[index] + Math.floor(roll * 30 - 10);
    return String(Math.max(0, contourLevel));
  });
  const actual = C.rate({ levels });
  const expected = model(levels);
  for (const key of ['stc', 'rw', 'stcTotal', 'stcMax', 'stcWorstBand', 'stcSingle', 'stcRuleBand', 'rwTotal', 'rwMax', 'rwWorstBand']) {
    assert.equal(actual[key], expected[key], 'trial ' + trial + ' ' + key + ': ' + JSON.stringify(levels));
  }
  assert.equal(actual.rows.length, 17);
  let stcSum = 0;
  let rwSum = 0;
  for (let i = 0; i < 17; i += 1) {
    const row = actual.rows[i];
    assert.equal(row.band, BANDS[i]);
    const entered = Math.round(Number(levels[i]) * 10) / 10;
    assert.equal(row.level, entered);
    if (i === 0) assert.equal(row.stcContour, null);
    else {
      assert.equal(row.stcContour, actual.stc + OFFS[i]);
      assert.equal(row.stcDeficit, Math.max(0, row.stcContour - Math.round(Number(levels[i]))));
      stcSum += row.stcDeficit;
    }
    if (i === 16) assert.equal(row.rwContour, null);
    else {
      assert.equal(row.rwContour, actual.rw + OFFS[i]);
      close(row.rwDeficit, Math.max(0, row.rwContour - Math.floor(Number(levels[i]) * 10 + 0.5 + 1e-9) / 10), 'rw deficit', 1e-9);
      rwSum += row.rwDeficit * 10;
    }
  }
  assert.equal(stcSum, Math.round(actual.stcTotal * 10) / 10, 'trial ' + trial + ' STC deficiencies sum');
  close(rwSum, actual.rwTotal * 10, 'trial ' + trial + ' Rw deviations sum', 1e-6);
  assert.ok(actual.stcTotal <= 32, 'trial ' + trial + ' STC stays inside 32 dB');
  assert.ok(actual.rwTotal <= 32, 'trial ' + trial + ' Rw stays inside 32 dB');
  assert.ok(actual.stcMax <= 8, 'trial ' + trial + ' STC stays inside 8 dB');
  assert.ok(Number.isInteger(actual.stc) && Number.isInteger(actual.rw), 'ratings are whole numbers');
  checked += 1;
}

// ---- Boundary curves at both ends of the input range.
for (const [value, label] of [[0, 'zero'], [15, 'fifteen'], [150, 'maximum']]) {
  const flat = C.rate({ levels: BANDS.map(() => String(value)) });
  assert.equal(flat.stc, value, label + ' curve STC');
  assert.equal(flat.rw, value, label + ' curve Rw');
  assert.equal(flat.stcTotal, 30);
  assert.equal(flat.rwTotal, 26);
}
assert.deepEqual(C.rate({ levels: ['+40', '+40', '+40', '+40', '+40', '+40', '+40', '+40', '+40', '+40', '+40', '+40', '+40', '+40', '+40', '+40', '+40'] }),
  { stc: 40, rw: 40, stcTotal: 30, stcMax: 4, stcWorstBand: 1250, stcSingle: false, stcRuleBand: null, rwTotal: 26, rwMax: 4, rwWorstBand: 1250, rows: C.rate({ levels: BANDS.map(() => '40') }).rows });

// ---- Catalog replay.
let replayed = 0;
for (const testCase of record.testCases) {
  const input = testCase.input;
  const expected = testCase.expected;
  if (expected.ok === false) {
    assert.equal(failure(() => C.rate(input)), expected.error, testCase.name);
  } else {
    const actual = JSON.parse(JSON.stringify(C.rate(input)));
    for (const [key, value] of Object.entries(expected)) {
      if (key === 'ok') continue;
      assert.deepEqual(actual[key], value, testCase.name + ': ' + key);
    }
  }
  replayed += 1;
}
assert.equal(replayed, record.testCases.length);
assert.ok(record.testCases.some((item) => item.kind === 'boundary'), 'the record carries boundary cases');
assert.ok(record.testCases.some((item) => item.kind === 'validation'), 'the record carries refusal cases');
assert.ok(record.testCases.some((item) => item.kind === 'golden'), 'the record carries golden cases');
assert.equal(new Set(record.testCases.map((item) => item.name)).size, record.testCases.length, 'case names are unique');
assert.deepEqual(C.rate(record.testCases[0].input).stc, record.testCases[0].expected.stc);
assert.equal(record.testCases[0].input.levels.join(','), booth.join(','), 'the published curve is the first case');

// ---- Page contract: controls, labels, defaults, layout and offline behaviour.
const markupIds = [...html.matchAll(/\sid="([^"]+)"/g)].map((match) => match[1]);
assert.equal(new Set(markupIds).size, markupIds.length, 'no duplicate element ids');
const requestedIds = [...html.matchAll(/getElementById\("([^"]+)"\)/g)].map((match) => match[1]);
assert.ok(requestedIds.length >= 8, 'the page looks up its controls');
for (const id of requestedIds) assert.ok(markupIds.includes(id), 'script looks up a missing id: ' + id);
for (let i = 0; i < BANDS.length; i += 1) {
  const id = 'b' + BANDS[i];
  assert.ok(new RegExp('<label[^>]*\\bfor="' + id + '"[^>]*>' + C.LABELS[i].replace(',', ',') + ' Hz</label>').test(html), 'band has a label: ' + id);
  const match = html.match(new RegExp('id="' + id + '"[^>]*value="([^"]+)"'));
  assert.ok(match, 'band input present: ' + id);
  assert.equal(match[1], C.DEFAULTS.levels[i], 'markup default matches DEFAULTS: ' + id);
}
assert.ok(/\sid="b100"[^>]*inputmode="decimal"/.test(html), 'numeric keyboard on decimal input');
assert.ok(/<form id="rating-form" novalidate/.test(html), 'the form validates itself');
assert.ok(/type="submit"/.test(html) && /addEventListener\("submit"/.test(html), 'the form submits by button or Enter');
assert.ok(/getElementById\("reset"\)/.test(html), 'a reset restores the example');
assert.ok(/inputs\.forEach\(function \(input\)/.test(html) && /input\.addEventListener\("input"/.test(html), 'inputs re-render as they are typed');
assert.ok(/id="status"[^>]*role="status"[^>]*aria-live="polite"/.test(html), 'the status line is a live region');
assert.ok(/data-label/.test(html) && /setAttribute\("data-label"/.test(html), 'table cells carry mobile labels');
assert.ok(/aria-labelledby="table-title"/.test(html), 'the table is named');
assert.ok(/\/assets\/style\.css/.test(html), 'shared stylesheet');
assert.ok(/\/assets\/theme-init\.js/.test(html) && /\/assets\/app\.js/.test(html), 'shared scripts');
assert.ok(/<main>/.test(html) && /<h1>/.test(html), 'landmark and heading');
assert.ok(/min-height:44px/.test(html), 'controls keep a touch-sized target');
assert.ok(/focus-visible/.test(html), 'keyboard focus is visible');
assert.ok(/max-width:720px/.test(html) && /max-width:600px/.test(html) && /max-width:420px/.test(html), 'the layout collapses on narrow screens');
assert.ok(/\.tool-sources li,\.tool-sources a\{overflow-wrap:anywhere\}/.test(html), 'citation titles can wrap');
assert.ok(/\.out\[hidden\]\{display:none!important\}/.test(html) && /\.out\[hidden\]/.test(html), 'the result panel hides cleanly');
assert.ok(!/fetch\s*\(|XMLHttpRequest|localStorage|sessionStorage|indexedDB|sendBeacon|new Function|eval\s*\(/.test(html),
  'no network, storage or dynamic evaluation');
assert.ok(!/https?:\/\//.test(html), 'no external URLs');
assert.ok(!/[^\x00-\x7F]/.test(html), 'the page source stays ASCII');

// ---- Catalog record contract and uniqueness.
assert.equal(record.category, 'Audio');
assert.equal(record.listed, true);
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.ok(record.sources.length >= 4, 'the record cites both standards');
assert.ok(record.sources.some((item) => item.url === 'https://www.astm.org/e0413-22.html'), 'ASTM E413 is cited');
assert.ok(record.sources.some((item) => item.url === 'https://iso.org/standard/77435.html'), 'ISO 717-1 is cited');
assert.ok(record.sources.some((item) => item.url === 'https://en.wikipedia.org/wiki/Sound_reduction_index'), 'the Rw method is cited');
assert.ok(/E413/.test(record.method) && /717-1/.test(record.method) && /32/.test(record.method) && /8 dB/.test(record.method),
  'the method names the standard rules');
assert.ok(record.guidance.length <= 500, 'guidance stays banner-sized');
assert.equal(new Set(record.tags).size, record.tags.length, 'tags are internally unique');
assert.equal(new Set(record.aliases).size, record.aliases.length, 'aliases are internally unique');
for (const tag of record.tags) assert.equal(tag, tag.toLowerCase(), 'tags are lowercase');
for (const source of record.sources) {
  assert.ok(/^https:\/\//.test(source.url), 'source URL is https');
  assert.ok(source.title.length > 40, 'source title is specific');
}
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

console.log('sound insulation ratings: ' + checked + ' seeded curves, ' + replayed +
  ' catalog cases, the published NIC/Rw anchor and the page contract pass');
