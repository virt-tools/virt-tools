/* Tape replay equalization calculator: the IASA time-constant table, the
   published decibel form of the curve against an independent complex-magnitude
   implementation, corner and slope identities, the catalog replay and the page
   contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'tape-replay-equalization-calculator';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* tape-core:start */';
const endMarker = '/* tape-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(core), 'the core stays free of DOM access');
const sandbox = { Math, Number, String, Object, JSON, RegExp, module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = TapeCore;', sandbox);
const C = sandbox.module.exports;

const plain = (value) => JSON.parse(JSON.stringify(value));
const round = (value, digits) => Number(value.toFixed(digits));
const failure = (payload) => {
  try { plain(C.build(payload)); } catch (error) { return error.message; }
  return null;
};

// ---- The published time-constant table (IASA TC-04 section 5.4.10).
assert.equal(C.REFERENCE_HZ, 1000);
assert.equal(C.MIN_HZ, 1);
assert.equal(C.MAX_HZ, 100000);
assert.equal(C.CURVES.length, 9, 'nine standards are listed');
const ids = C.CURVES.map((curve) => curve.id);
assert.equal(new Set(ids).size, ids.length, 'standard ids are unique');
const byId = (id) => C.CURVES.find((curve) => curve.id === id);
const constants = {
  '30-aes': [null, 17.5], '30-iec1': [null, 35], '15-iec1': [null, 35],
  '15-nab': [3180, 50], '7.5-iec1': [null, 70], '7.5-nab': [3180, 50],
  '3.75-nab': [3180, 90], '1.875-iec': [3180, 120], '1.875-type2': [3180, 70]
};
for (const [id, [t1, t2]] of Object.entries(constants)) {
  assert.equal(byId(id).t1, t1, id + ' bass time constant');
  assert.equal(byId(id).t2, t2, id + ' treble time constant');
}
assert.ok(!ids.includes('15-nab-historical'), 'the 15 ips NAB curve has one id');

// ---- An independent implementation: the complex magnitude of the reproducing
//      filter, |R| = w t1 sqrt(1 + (w t2)^2) / sqrt(1 + (w t1)^2), from the
//      same paper's equation (5). The page uses the decibel form of equation
//      (1), which is -20 log10 |R|, so the two must agree to floating noise.
const magnitude = (t1, t2, hz) => {
  const w = 2 * Math.PI * hz;
  const treble = Math.sqrt(1 + Math.pow(w * t2 * 1e-6, 2));
  if (t1 === null) return treble;
  const scaled = w * t1 * 1e-6;
  return scaled * treble / Math.sqrt(1 + scaled * scaled);
};
const referencePlayback = (curve, hz) =>
  -20 * Math.log10(magnitude(curve.t1, curve.t2, hz) / magnitude(curve.t1, curve.t2, 1000));

let worst = 0;
for (const curve of C.CURVES) {
  for (let decade = 0; decade <= 5; decade += 1) {
    for (let step = 1; step < 10; step += 1) {
      const hz = Math.pow(10, decade) * step;
      if (hz < C.MIN_HZ || hz > C.MAX_HZ) continue;
      worst = Math.max(worst, Math.abs(C.playbackDb(curve, hz) - referencePlayback(curve, hz)));
    }
  }
}
assert.ok(worst < 1e-9, 'the two published forms agree: ' + worst);

// ---- Every curve is 0 dB at 1 kHz and the record side is its inverse.
for (const curve of C.CURVES) {
  assert.ok(Math.abs(C.playbackDb(curve, 1000)) < 1e-12, curve.id + ' reference');
  assert.equal(round(C.ratio(curve, 1000), 6), 1, curve.id + ' unit ratio');
  for (const hz of [20, 100, 1000, 3180, 15000]) {
    assert.ok(Math.abs(C.playbackDb(curve, hz) + C.recordDb(curve, hz)) < 1e-12, 'inverse ' + curve.id);
    assert.ok(Math.abs(C.ratio(curve, hz) - Math.pow(10, C.playbackDb(curve, hz) / 20)) < 1e-12,
      'ratio ' + curve.id);
  }
}

// ---- Corners: 1/(2 pi t) and the 3.01 dB first-order shelf crossing.
assert.equal(round(C.bassCorner(byId('15-nab')), 2), 50.05, '3180 us is 50.05 Hz');
assert.equal(C.bassCorner(byId('15-iec1')), null, 'IEC1 has no bass shelf');
assert.equal(round(C.trebleCorner(byId('15-nab')), 2), 3183.1, '50 us is 3183.1 Hz');
assert.equal(round(C.trebleCorner(byId('30-aes')), 2), 9094.57, '17.5 us is 9.09 kHz');
assert.equal(round(C.trebleCorner(byId('1.875-type2')), 2), 2273.64, '70 us is 2.27 kHz');
assert.equal(round(C.trebleCorner(byId('1.875-iec')), 2), 1326.29, '120 us is 1.33 kHz');
for (const id of ['15-nab', '3.75-nab', '1.875-iec']){
  const curve = byId(id);
  // Above the treble corner the response is 3.01 dB below the plateau.
  assert.ok(Math.abs(C.levelDb(curve, C.trebleCorner(curve)) + 3.0103) < 0.03, id + ' treble crossing');
  assert.ok(Math.abs(C.levelDb(curve, C.bassCorner(curve)) - 3.0103) < 0.03, id + ' bass crossing');
}

// ---- The published mismatch: a 15 ips NAB tape replayed with IEC1 is about
//      8 dB bass-light at 20 Hz, and about 2.5 dB bright at 10 kHz.
const mismatch = (a, b, hz) => C.playbackDb(byId(a), hz) - C.playbackDb(byId(b), hz);
const lowMismatch = mismatch('15-nab', '15-iec1', 20);
assert.ok(lowMismatch > 8 && lowMismatch < 9.2, 'about 8 dB at 20 Hz: ' + lowMismatch.toFixed(3));
assert.equal(round(lowMismatch, 2), 8.8, 'the 20 Hz correction reads 8.80 dB');
const highMismatch = mismatch('15-nab', '15-iec1', 10000);
assert.ok(highMismatch > -2.7 && highMismatch < -2.3, 'about -2.5 dB at 10 kHz: ' + highMismatch.toFixed(3));
assert.equal(round(mismatch('7.5-nab', '7.5-iec1', 4000), 2), 1.64, 'the 7.5 ips mismatch at 4 kHz');
assert.equal(round(mismatch('1.875-type2', '1.875-iec', 10000), 2), 3.35, 'a Type II tape on a Type I curve');
// The same comparison reversed must negate the correction exactly.
for (const hz of [20, 250, 10000]) {
  assert.ok(Math.abs(mismatch('15-nab', '15-iec1', hz) + mismatch('15-iec1', '15-nab', hz)) < 1e-12,
    'the reverse comparison is the negative');
}

// ---- Slopes: one 6.02 dB per octave shelf at each end, approached from below.
const slope = (curve, a, b) => (C.playbackDb(curve, a) - C.playbackDb(curve, b)) / Math.log2(b / a);
const nab = byId('15-nab');
assert.ok(slope(nab, 2, 8) > slope(nab, 8, 16) && slope(nab, 8, 16) > 5.5, 'the bass slope steepens');
assert.ok(slope(nab, 2, 8) < 6.0206 && slope(nab, 2, 8) > 5.9, 'six dB per octave below the bass corner');
assert.ok(slope(nab, 40000, 80000) > slope(nab, 10000, 20000), 'the treble slope steepens');
assert.ok(slope(nab, 40000, 80000) < 6.0206 && slope(nab, 40000, 80000) > 5.9,
  'six dB per octave above the treble corner');
// Between the corners the response is flat within half a decibel.
for (const hz of [300, 500, 800, 1200]) {
  assert.ok(Math.abs(C.playbackDb(nab, hz)) < 0.5, 'flat at ' + hz + ' Hz');
}
// A slower tape turns over lower, so the same 10 kHz cut is deeper.
assert.ok(C.playbackDb(byId('1.875-iec'), 10000) < C.playbackDb(byId('15-iec1'), 10000),
  'a cassette cuts more at 10 kHz than a 15 ips IEC1 tape');

// ---- Formatting helpers.
assert.equal(C.fmtDb(0), '0.00 dB');
assert.equal(C.fmtDb(-0.001), '0.00 dB', 'a rounded zero carries no sign');
assert.equal(C.fmtDb(8.8), '+8.80 dB');
assert.equal(C.fmtDb(-9.96), '-9.96 dB');
assert.equal(C.fmtRatio(2.8211), '2.821x');
assert.equal(C.fmtHz(20), '20 Hz');
assert.equal(C.fmtHz(1000), '1 kHz');
assert.equal(C.fmtHz(3183.1), '3.18 kHz');
assert.equal(C.fmtHz(9094.57), '9.09 kHz');
assert.equal(C.fmtHz(1500), '1.50 kHz');
assert.equal(C.curveLabel(byId('15-nab')), '15 ips - 3180/50 us');
assert.equal(C.curveLabel(byId('30-aes')), '30 ips - no shelf/17.5 us');

// ---- The build contract and its defaults.
const base = plain(C.build({}));
assert.equal(base.curve, '15-nab');
assert.equal(base.compare, null);
assert.equal(base.frequency, 1000);
assert.equal(base.gainText, '0.00 dB');
assert.equal(base.ratioText, '1.000x');
assert.equal(base.recordText, '0.00 dB');
assert.equal(base.correctionText, 'not compared');
assert.equal(base.bassText, '50.05 Hz');
assert.equal(base.trebleText, '3.18 kHz');
assert.equal(base.rows.length, 13);
assert.equal(base.rows.filter((row) => row.active).length, 1);
assert.equal(base.rows[6].label, '1 kHz');
assert.equal(base.rows[6].active, true);
assert.equal(base.chartCurve.length, 61, 'the chart carries sixty-one points');
assert.equal(base.chartCompare, null);
assert.equal(base.warningCount, 0);
assert.ok(base.summary.includes('0.00 dB'));
assert.ok(base.explanation.length >= 6, 'the method is explained');
assert.ok(base.explanation[0].includes('10 log10'), 'the formula is spelled out');
assert.ok(base.explanation[1].includes('50.05 Hz'), 'the bass corner is explained');
assert.ok(base.explanation[1].includes('3.18 kHz'), 'the treble corner is explained');

// A comparison adds the correction column, the second chart series and a row.
const compared = plain(C.build({ curve: '15-nab', compare: '15-iec1', frequency: '20' }));
assert.equal(compared.compare, '15-iec1');
assert.equal(compared.correctionText, '+8.80 dB');
assert.equal(compared.warningCount, 1, 'the mismatch is large enough to flag');
assert.ok(compared.warnings[0].includes('8.80 dB'));
assert.ok(compared.summary.includes('+8.80 dB'));
assert.equal(compared.chartCompare.length, 61);

// ---- Warnings.
const outside = plain(C.build({ frequency: '100000' }));
assert.equal(outside.warningCount, 1);
assert.ok(outside.warnings[0].includes('extrapolates'));
assert.equal(plain(C.build({ frequency: '20' })).warningCount, 0, '20 Hz is inside the band');
assert.equal(plain(C.build({ frequency: '20000' })).warningCount, 0, '20 kHz is inside the band');
const same = plain(C.build({ curve: '15-nab', compare: '15-nab' }));
assert.equal(same.warningCount, 1);
assert.ok(same.warnings[0].includes('same as the selected one'));
assert.equal(same.correctionText, '0.00 dB');
const near = plain(C.build({ curve: '15-nab', compare: '15-iec1', frequency: '1000' }));
assert.equal(near.warningCount, 1, 'the worst mismatch in the table decides the flag, not the read frequency');
assert.equal(near.correctionText, '0.00 dB', 'at 1 kHz the two curves cross');

// ---- Validation messages, exactly as the page words them.
assert.equal(failure({ frequency: '' }), 'Frequency is required.');
assert.equal(failure({ frequency: '   ' }), 'Frequency is required.');
assert.equal(failure({ frequency: '1k' }), 'Frequency must be a number in Hz, such as 1000.');
assert.equal(failure({ frequency: '-5' }), 'Frequency must be a number in Hz, such as 1000.');
assert.equal(failure({ frequency: '1,000' }), 'Frequency must be a number in Hz, such as 1000.');
assert.equal(failure({ frequency: '1e3' }), 'Frequency must be a number in Hz, such as 1000.');
assert.equal(failure({ frequency: '0.5' }), 'Frequency must be from 1 to 100000 Hz.');
assert.equal(failure({ frequency: '0' }), 'Frequency must be from 1 to 100000 Hz.');
assert.equal(failure({ frequency: '100001' }), 'Frequency must be from 1 to 100000 Hz.');
assert.equal(failure({ curve: '' }), 'Tape speed and standard is required.');
assert.equal(failure({ curve: '19-nab' }), 'The tape standard "19-nab" is not in the list.');
assert.equal(failure({ curve: 'NAB-15' }), 'The tape standard "NAB-15" is not in the list.');
assert.equal(failure({ compare: 'foo' }), 'The comparison standard "foo" is not in the list.');
assert.equal(failure({ compare: ' ' }) === null, true, 'a blank comparison means one curve');

// ---- A seeded sweep over random standards and frequencies.
let seed = 20261208;
const random = () => {
  seed = (seed * 1103515245 + 12345) % 2147483648;
  return seed / 2147483648;
};
let swept = 0;
for (let iteration = 0; iteration < 300; iteration += 1){
  const curve = C.CURVES[Math.floor(random() * C.CURVES.length)];
  const other = C.CURVES[Math.floor(random() * C.CURVES.length)];
  const hz = Math.pow(10, random() * 5);           // 1 Hz to 100 kHz
  const payload = { curve: curve.id, compare: iteration % 3 === 0 ? other.id : '', frequency: String(hz) };
  const built = plain(C.build(payload));
  assert.ok(Math.abs(built.gain - referencePlayback(curve, hz)) < 1e-9, 'sweep gain ' + iteration);
  assert.equal(built.gainText, C.fmtDb(built.gain), 'sweep gain text ' + iteration);
  assert.equal(built.rows.length, 13, 'sweep rows ' + iteration);
  const row = built.rows.find((entry) => entry.active);
  assert.ok(row ? Math.abs(row.hz - hz) < 1e-9 : true, 'sweep marks its own row ' + iteration);
  for (const entry of built.rows) {
    assert.ok(Math.abs(entry.playback - referencePlayback(curve, entry.hz)) < 1e-9, 'sweep row ' + iteration);
    assert.equal(entry.gainText, C.fmtDb(entry.playback), 'sweep row text ' + iteration);
    if (payload.compare) {
      assert.ok(Math.abs(entry.correction - (referencePlayback(curve, entry.hz) - referencePlayback(other, entry.hz))) < 1e-9,
        'sweep correction ' + iteration);
    } else {
      assert.equal(entry.correctionText, '-', 'sweep has no correction column ' + iteration);
    }
  }
  if (payload.compare && other.id !== curve.id) {
    assert.ok(Math.abs(built.correction - (referencePlayback(curve, hz) - referencePlayback(other, hz))) < 1e-9,
      'sweep headline correction ' + iteration);
  }
  assert.ok(built.explanation.every((line) => typeof line === 'string' && line.length > 30),
    'sweep explanation ' + iteration);
  swept += 1;
}
assert.equal(swept, 300);

// ---- The catalog record and its cases agree with the core.
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const pageDirs = fs.readdirSync(path.join(root, 'frontend', 'tools'), { withFileTypes: true })
  .filter((entry) => entry.isDirectory()).length;
assert.equal(catalog.tools.filter((tool) => tool.listed !== false).length, pageDirs,
  'every listed tool record has a page');
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record missing');
assert.equal(record.name, 'Tape Replay Equalization Calculator');
assert.equal(record.category, 'Audio');
assert.equal(record.subcategory, 'Reference');
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.equal(record.listed, true);
assert.equal(record.reviewedAt, null);
assert.equal(record.added, '2026-12-08T06:55:00Z');
assert.equal(record.icon, '\u{1f4fc}');
assert.ok(record.description.length > 120, 'description is descriptive');
assert.ok(record.method.includes('3190') === false, 'no stray time constant');
assert.ok(record.method.includes('3180'), 'method names the bass time constant');
assert.ok(record.method.includes('McKnight'), 'method names the calibration-tape paper');
assert.ok(record.method.includes('browser'), 'method documents local execution');
assert.ok(record.guidance.length > 200, 'guidance covers the limits');
assert.ok(record.guidance.length < 600, 'guidance stays short enough for the banner');
assert.equal(record.sources.length, 3, 'three sources are cited');
assert.ok(record.sources.every((source) => /^https:\/\//.test(source.url)), 'sources carry fetched URLs');
const kinds = (kind) => record.testCases.filter((testCase) => testCase.kind === kind).length;
assert.equal(record.testCases.length, 27, 'catalog case count');
assert.equal(kinds('golden'), 8, 'eight golden cases');
assert.equal(kinds('boundary'), 7, 'seven boundary cases');
assert.equal(kinds('validation'), 12, 'twelve validation cases');

let checked = 0;
for (const testCase of record.testCases){
  if (testCase.kind === 'validation'){
    assert.equal(failure(testCase.input), testCase.expectedError, testCase.name);
    continue;
  }
  const actual = plain(C.build(testCase.input));
  for (const [key, expected] of Object.entries(testCase.expected)){
    assert.equal(actual[key], expected, testCase.name + ' ' + key);
    checked += 1;
  }
}

// The new record's slug, name and aliases must not collide with any other record.
const keyOwners = new Map();
for (const tool of catalog.tools){
  for (const key of [tool.slug, tool.name].concat(tool.aliases || [])){
    const folded = String(key).toLowerCase();
    if (!keyOwners.has(folded)) keyOwners.set(folded, new Set());
    keyOwners.get(folded).add(tool.slug);
  }
}
for (const key of [record.slug, record.name].concat(record.aliases)){
  assert.deepEqual(Array.from(keyOwners.get(String(key).toLowerCase())), [slug], 'catalog key is unique: ' + key);
}
assert.equal(new Set(record.aliases).size, record.aliases.length, 'aliases are internally unique');
assert.equal(new Set(record.tags).size, record.tags.length, 'tags are internally unique');
for (const tag of ['audio', 'tape', 'equalization', 'nab', 'iec']){
  assert.ok(record.tags.includes(tag), 'new tag present: ' + tag);
}
assert.equal(catalog.tools.length, 2822, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2561, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Audio').length, 70, 'Audio count');

// ---- Page contract: shared assets, labelled controls, no storage or network.
const markupIds = [...html.matchAll(/\sid="([^"]+)"/g)].map((match) => match[1]);
assert.equal(new Set(markupIds).size, markupIds.length, 'no duplicate element ids');
const requestedIds = [...html.matchAll(/(?:\$\('([A-Za-z][\w-]*)'\)|setText\('([A-Za-z][\w-]*)')/g)]
  .map((match) => match[1] || match[2]);
assert.ok(requestedIds.length >= 8, 'the page looks up its controls');
for (const id of requestedIds) assert.ok(markupIds.includes(id), 'script looks up a missing element id: ' + id);
assert.ok(/<label for="in-curve">/.test(html), 'the standard select has a label');
assert.ok(/<label for="in-compare">/.test(html), 'the comparison select has a label');
assert.ok(/<label for="in-frequency">/.test(html), 'the frequency field has a label');
for (const id of ids){
  assert.ok(html.includes('<option value="' + id + '"'), 'every standard has an option: ' + id);
}
assert.equal((html.match(/<option value="/g) || []).length, 1 + ids.length * 2,
  'one empty comparison option plus one option per standard in each select');
assert.ok(/aria-live="polite"/.test(html), 'results are announced');
assert.ok(/role="alert"/.test(html), 'errors are announced');
assert.ok(/role="img"/.test(html) && /aria-label="[^"]+"/.test(html), 'the chart is described');
assert.ok(/\/assets\/style\.css/.test(html), 'shared stylesheet');
assert.ok(/\/assets\/theme-init\.js/.test(html) && /\/assets\/app\.js/.test(html), 'shared scripts');
assert.ok(/<main class="tool-container">/.test(html) && /<h1>/.test(html), 'landmark and heading');
assert.ok(/min-height:44px/.test(html), 'controls keep a touch-sized target');
assert.ok(/focus-visible/.test(html), 'keyboard focus is visible');
assert.ok(/overflow-x:auto/.test(html) && /min-width:520px/.test(html), 'the table scrolls instead of clipping');
assert.ok(/var\(--on-accent,#fff\)/.test(html), 'the primary button uses the theme on-accent token');
assert.ok(!/fetch\s*\(|XMLHttpRequest|localStorage|sessionStorage|indexedDB|sendBeacon|new Function|eval\s*\(|innerHTML/.test(html),
  'no network, storage, dynamic evaluation or raw HTML sinks');
const withoutSvgNamespace = html.split('http://www.w3.org/2000/svg').join('');
assert.ok(!/https?:\/\//.test(withoutSvgNamespace), 'no external URLs apart from the SVG namespace');
assert.ok(!/<img\b|<iframe\b|@import/.test(html), 'no foreign assets');
assert.ok(!/[^\x00-\x7F]/.test(html), 'the page source stays ASCII');
assert.ok(html.includes('3180'), 'the page names the bass time constant');
assert.ok(checked > 60, 'the catalog replays more than sixty field expectations');

console.log('tape replay equalization: two published forms agree, 9 standards, corner and slope identities, '
  + swept + ' sweep cases, ' + checked + ' catalog fields and the page contract pass');
