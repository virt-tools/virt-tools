/* VU and PPM meter levels: an independent decibel/voltage model, the published
   alignment and scale anchors, unit round trips, a seeded consistency sweep,
   refusals, catalog replay and the page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'vu-ppm-meter-converter';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* meter-core:start */';
const endMarker = '/* meter-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\.|fetch\s*\(/.test(core), 'the core stays free of DOM and network access');
const C = vm.runInThisContext('(function () {\n' + core + '\nreturn MeterCore;\n})')();

const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record exists');

const failure = (fn) => {
  try { fn(); } catch (error) { return error.message; }
  return null;
};
const close = (actual, expected, label, relative = 1e-9) => {
  const span = Math.max(1e-12, Math.abs(expected));
  assert.ok(Math.abs(actual - expected) <= relative * span, label + ': ' + actual + ' vs ' + expected);
};
const near = (actual, expected, label, tolerance = 5.1e-4) => {
  assert.ok(Math.abs(actual - expected) <= tolerance, label + ': ' + actual + ' vs ' + expected);
};

// ---- The independent model, written from voltages instead of decibel offsets.
const U0 = 0.775;
const DBV_GAP = 20 * Math.log10(1 / U0);
const voltsOf = (dbu) => U0 * Math.pow(10, dbu / 20);
const dbuOf = (volts) => 20 * Math.log10(volts / U0);
function model(input) {
  const align = {
    ebu: { fs: -18, dbu: 0 },
    smpte: { fs: -20, dbu: 4 },
    ard: { fs: -9, dbu: 6 }
  }[input.preset] || { fs: Number(input.alFs), dbu: Number(input.alDbu) };
  const level = Number(input.level);
  let dbu;
  if (input.unit === 'dbfs') dbu = level + (align.dbu - align.fs);
  else if (input.unit === 'dbu') dbu = level;
  else if (input.unit === 'dbv') dbu = dbuOf(Math.pow(10, level / 20));
  else if (input.unit === 'v') dbu = dbuOf(level);
  else dbu = level + 4;
  const dbfs = dbu - (align.dbu - align.fs);
  return {
    dbfs,
    dbu,
    dbv: dbu - DBV_GAP,
    volts: voltsOf(dbu),
    vu: dbu - 4,
    bbc: 4 + dbu / 4,
    ebu: dbu,
    din: dbu - 6,
    headroomDb: -dbfs,
    reAlignmentDb: dbu - align.dbu
  };
}
const convert = (input) => C.convert(input);
const dB = ['dbfs', 'dbu', 'dbv', 'vu', 'bbc', 'ebu', 'din', 'headroomDb', 'reAlignmentDb'];

// ---- Exported contract.
assert.equal(C.DBU_ZERO_V, 0.775);
assert.equal(C.VU_ZERO_DBU, 4);
assert.equal(C.DIN_PML_DBU, 6);
assert.deepEqual(Array.from(C.UNITS), ['dbfs', 'dbu', 'dbv', 'v', 'vu']);
assert.deepEqual(
  Object.keys(C.PRESETS).map((key) => [key, C.PRESETS[key].alFs, C.PRESETS[key].alDbu]),
  [['ebu', -18, 0], ['smpte', -20, 4], ['ard', -9, 6], ['custom', null, null]]
);
close(C.DBV_OFFSET, 2.213966, 'dBV sits 2.214 dB below dBu', 1e-6);
assert.equal(C.DEFAULTS.unit, 'dbfs');
assert.equal(C.DEFAULTS.level, '-18', 'the page opens on the EBU alignment tone');
assert.equal(C.DEFAULTS.preset, 'ebu');

// ---- Published anchors: 0 VU = +4 dBu = 1.228 V, the BBC marks and the DIN scale.
close(convert({ level: '0', unit: 'dbu', preset: 'ebu' }).volts, 0.775, '0 dBu is 0.775 V');
close(convert({ level: '4', unit: 'dbu', preset: 'ebu' }).volts, 1.228, '+4 dBu is 1.228 V RMS', 1e-3);
close(convert({ level: '8', unit: 'dbu', preset: 'ebu' }).volts, 1.9467, '+8 dBu is 1.947 V', 1e-3);
close(convert({ level: '6', unit: 'dbu', preset: 'ard' }).volts, 1.55, 'ARD permitted maximum is the published 1.55 V', 3e-3);
close(convert({ level: '0', unit: 'dbv', preset: 'ebu' }).volts, 1, '0 dBV is 1 V exactly');
close(convert({ level: '1', unit: 'v', preset: 'ebu' }).dbv, 0, '1 V reads 0 dBV');
assert.equal(convert({ level: '0', unit: 'vu', preset: 'ebu' }).dbu, 4, '0 VU is +4 dBu');
assert.equal(convert({ level: '0', unit: 'dbu', preset: 'ebu' }).vu, -4, '0 dBu reads -4 VU');
assert.equal(convert({ level: '8', unit: 'dbu', preset: 'ebu' }).bbc, 6, 'BBC mark 6 is +8 dBu');
assert.equal(convert({ level: '-12', unit: 'dbu', preset: 'ebu' }).bbc, 1, 'BBC mark 1 is -12 dBu');
assert.equal(convert({ level: '12', unit: 'dbu', preset: 'ebu' }).bbc, 7, 'BBC mark 7 is +12 dBu');
assert.equal(convert({ level: '0', unit: 'dbu', preset: 'ebu' }).bbc, 4, 'BBC mark 4 is 0 dBu');
assert.equal(convert({ level: '6', unit: 'dbu', preset: 'ebu' }).din, 0, 'DIN 0 is +6 dBu');
assert.equal(convert({ level: '-3', unit: 'dbu', preset: 'ebu' }).din, -9, 'the DIN alignment level sits at -9');
assert.equal(convert({ level: '0', unit: 'dbu', preset: 'ebu' }).ebu, 0, 'the EBU scale reads dB re TEST');

// ---- The alignment conventions, at both ends of the digital scale.
for (const [preset, fullScale] of [['ebu', 18], ['smpte', 24], ['ard', 15]]) {
  const atZero = convert({ level: '0', unit: 'dbfs', preset });
  assert.equal(atZero.dbu, fullScale, preset + ': 0 dBFS is +' + fullScale + ' dBu');
  assert.equal(atZero.headroomDb, 0, preset + ': no headroom left at full scale');
  const tone = convert({ level: String(atZero.alignmentFs), unit: 'dbfs', preset });
  assert.equal(tone.dbu, atZero.alignmentDbu, preset + ': the alignment tone reads its analogue level');
  assert.equal(tone.reAlignmentDb, 0, preset + ': the alignment tone sits on its own reference');
}
const smpteTone = convert({ level: '-20', unit: 'dbfs', preset: 'smpte' });
assert.equal(smpteTone.vu, 0, 'SMPTE alignment puts 0 VU at its alignment tone');
const ebuTone = convert({ level: '-18', unit: 'dbfs', preset: 'ebu' });
assert.equal(ebuTone.vu, -4, 'EBU alignment leaves the tone at -4 VU');
assert.equal(ebuTone.bbc, 4, 'EBU alignment leaves the tone on BBC mark 4');

// ---- Every unit round-trips through the same level.
for (const dbu of [-60, -40, -20, -10, -3, 0, 4, 6, 8, 12, 18, 24]) {
  const base = convert({ level: String(dbu), unit: 'dbu', preset: 'ebu' });
  const forms = [
    ['dbfs', String(base.dbfs)],
    ['dbv', String(base.dbv)],
    ['v', String(base.volts)],
    ['vu', String(base.vu)]
  ];
  for (const [unit, value] of forms) {
    const spec = C.FIELDS[unit];
    const numeric = Number(value);
    if (!(numeric >= spec.low && numeric <= spec.high)) continue;
    close(convert({ level: value, unit, preset: 'ebu' }).dbu, dbu, dbu + ' dBu entered as ' + unit, 2e-3);
  }
  close(model({ level: String(dbu), unit: 'dbu', preset: 'ebu' }).volts, base.volts, 'volts model', 1e-9);
}

// ---- A seeded sweep over levels, units and alignments.
let seed = 20261219;
const random = () => {
  seed = (seed * 1103515245 + 12345) % 2147483648;
  return seed / 2147483648;
};
const presets = ['ebu', 'smpte', 'ard'];
let checked = 0;
for (let trial = 0; trial < 500; trial += 1) {
  const preset = presets[trial % 3];
  const dbu = -40 + random() * 40;
  const base = convert({ level: String(dbu), unit: 'dbu', preset });
  const expected = model({ level: String(dbu), unit: 'dbu', preset });
  for (const key of dB) near(base[key], expected[key], 'trial ' + trial + ' ' + key);
  close(base.volts, expected.volts, 'trial ' + trial + ' volts', 1e-12);
  // The invariants the scales claim, independent of the level.
  near(base.dbu - base.dbfs, base.offset, 'trial ' + trial + ' digital offset');
  near(base.bbc, 4 + base.dbu / 4, 'trial ' + trial + ' BBC mark');
  near(base.din, base.dbu - 6, 'trial ' + trial + ' DIN reading');
  near(base.ebu, base.dbu, 'trial ' + trial + ' EBU reading');
  near(base.vu, base.dbu - 4, 'trial ' + trial + ' VU deflection');
  // The same level entered in a different unit is the same level.
  const viaVolts = convert({ level: String(base.volts), unit: 'v', preset });
  near(viaVolts.dbu, base.dbu, 'trial ' + trial + ' volts round trip');
  if (base.dbfs <= 0) assert.equal(base.clipped, false, 'trial ' + trial + ' sits below full scale');
  checked += 1;
}

// ---- Clipping is reported, not refused, and the off-scale flags follow the meters.
const clipped = convert({ level: '3', unit: 'dbfs', preset: 'ebu' });
assert.equal(clipped.clipped, true);
assert.equal(clipped.headroomDb, -3);
assert.equal(convert({ level: '0', unit: 'dbfs', preset: 'ebu' }).clipped, false);
assert.equal(convert({ level: '0', unit: 'dbfs', preset: 'ebu' }).bbcOff, true, 'mark 8.5 is off the BBC scale');
assert.equal(convert({ level: '0', unit: 'dbu', preset: 'ebu' }).bbcOff, false);
assert.equal(convert({ level: '-12', unit: 'dbu', preset: 'ebu' }).bbcOff, false, 'mark 1 is the bottom of the scale');
assert.equal(convert({ level: '-13', unit: 'dbu', preset: 'ebu' }).bbcOff, true);
assert.equal(convert({ level: '0', unit: 'vu', preset: 'ebu' }).vuOff, false);
assert.equal(convert({ level: '3', unit: 'vu', preset: 'ebu' }).vuOff, false, '+3 VU is the top of the scale');
assert.equal(convert({ level: '4', unit: 'vu', preset: 'ebu' }).vuOff, true);
assert.equal(convert({ level: '-20', unit: 'vu', preset: 'ebu' }).vuOff, false);
assert.equal(convert({ level: '-21', unit: 'vu', preset: 'ebu' }).vuOff, true);

// ---- Parsing: both range ends accepted, malformed and out-of-range refused by name.
for (const [key, limits] of Object.entries(C.FIELDS)) {
  const spec = C.FIELDS[key];
  const lowText = String(limits.low).includes('e') ? '0.0000001' : String(limits.low);
  assert.equal(C.readNumber(lowText, spec), limits.low, key + ' low end');
  assert.equal(C.readNumber(String(limits.high), spec), limits.high, key + ' high end');
  for (const bad of ['', ' ', 'abc', '0x10', '1e3', '-1.2.3', '5,6', '--4']) {
    assert.equal(failure(() => C.readNumber(bad, spec)), spec.message, key + ' refuses ' + JSON.stringify(bad));
  }
}
assert.equal(C.readNumber(' +4 ', C.FIELDS.dbu), 4, 'a signed value with spaces is accepted');
assert.equal(C.readNumber('-18', C.FIELDS.dbfs), -18);
assert.equal(C.readNumber('.5', C.FIELDS.vu), 0.5, 'a leading dot is accepted');
assert.equal(C.chooseUnit(' DBFS '), 'dbfs');
assert.equal(failure(() => C.chooseUnit('dbspl')), 'Choose dBFS, dBu, dBV, volts RMS or VU as the unit.');
assert.equal(C.alignment('custom', '-20', '4').dbu, 4);
assert.equal(failure(() => C.alignment('aes', '', '')), 'Choose the alignment: EBU R 68, SMPTE, ARD or Custom.');
assert.equal(failure(() => C.alignment('custom', '5', '0')),
  'The digital alignment level must be a number from -40 to 0 dBFS.');
assert.equal(failure(() => C.alignment('custom', '-18', '99')),
  'The analogue alignment level must be a number from -20 to +40 dBu.');
assert.equal(failure(() => convert({ level: '', unit: 'dbfs', preset: 'ebu' })),
  'The level must be a number from -200 to +6 dBFS.');
assert.equal(failure(() => convert({ level: '0', unit: 'v', preset: 'ebu' })),
  'The voltage must be a number from 0.1 uV to 1000 V.');
assert.equal(failure(() => convert({ level: '31', unit: 'vu', preset: 'ebu' })),
  'The reading must be a number from -60 to +30 VU.');

// ---- Catalog replay.
let replayed = 0;
for (const testCase of record.testCases) {
  const input = testCase.input;
  const expected = testCase.expected;
  if (expected.ok === false) {
    assert.equal(failure(() => convert(input)), expected.error, testCase.name);
  } else {
    const actual = convert(input);
    for (const key of dB) {
      assert.ok(Math.abs(actual[key] - expected[key]) <= 0.002,
        testCase.name + ': ' + key + ' ' + actual[key] + ' vs ' + expected[key]);
    }
    if (expected.volts > 0) {
      close(actual.volts, expected.volts, testCase.name + ': volts', 1e-5);
    } else {
      assert.ok(actual.volts < 1e-6, testCase.name + ': volts stays below a microvolt');
    }
    assert.equal(actual.alignment, input.preset === 'custom' ? 'custom' : input.preset);
  }
  replayed += 1;
}
assert.equal(replayed, record.testCases.length);
assert.ok(record.testCases.some((item) => item.kind === 'boundary'), 'the record carries boundary cases');
assert.ok(record.testCases.some((item) => item.kind === 'validation'), 'the record carries refusal cases');

// ---- Page contract: controls, labels, live region, layout and offline behaviour.
const markupIds = [...html.matchAll(/\sid="([^"]+)"/g)].map((match) => match[1]);
assert.equal(new Set(markupIds).size, markupIds.length, 'no duplicate element ids');
const requestedIds = [...html.matchAll(/getElementById\("([^"]+)"\)/g)].map((match) => match[1]);
assert.ok(requestedIds.length >= 8, 'the page looks up its controls');
for (const id of requestedIds) assert.ok(markupIds.includes(id), 'script looks up a missing id: ' + id);
for (const id of ['level', 'unit', 'preset', 'alfs', 'aldbu']) {
  assert.ok(new RegExp('<label[^>]*\\bfor="' + id + '"').test(html), 'control has a label: ' + id);
}
for (const [id, value] of [['level', '-18'], ['alfs', '-18'], ['aldbu', '0']]) {
  assert.ok(new RegExp('id="' + id + '"[^>]*value="' + value + '"').test(html), 'markup default matches DEFAULTS: ' + id);
}
assert.ok(/<option value="dbfs" selected>/.test(html), 'the page opens in dBFS');
assert.ok(/<option value="ebu" selected>/.test(html), 'the page opens on EBU R 68');
for (const value of ['dbfs', 'dbu', 'dbv', 'v', 'vu']) {
  assert.ok(new RegExp('<option value="' + value + '"[ >]').test(html), 'unit option present: ' + value);
}
for (const value of ['ebu', 'smpte', 'ard', 'custom']) {
  assert.ok(new RegExp('<option value="' + value + '"[ >]').test(html), 'alignment option present: ' + value);
}
assert.ok(/id="status"[^>]*role="status"[^>]*aria-live="polite"/.test(html), 'the status line is a live region');
assert.ok(/<form id="meter-form" novalidate/.test(html), 'the form validates itself');
assert.ok(/type="submit"/.test(html) && /addEventListener\("submit"/.test(html), 'the form submits by button or Enter');
assert.ok(/unitEl\.addEventListener\("change"/.test(html), 'the unit select re-renders on change');
assert.ok(/presetEl\.addEventListener\("change"/.test(html), 'the alignment select re-renders on change');
assert.ok(/levelEl\.addEventListener\("input"/.test(html), 'the level re-renders as it is typed');
assert.ok(/getElementById\("reset"\)/.test(html), 'a reset restores the example');
assert.ok(/\.field\[hidden\]\{display:none!important\}/.test(html), 'the custom fields really hide');
assert.ok(/alFsField\.hidden = !custom/.test(html) && /alDbuField\.hidden = !custom/.test(html),
  'the custom pair is toggled with the alignment');
assert.ok(/\/assets\/style\.css/.test(html), 'shared stylesheet');
assert.ok(/\/assets\/theme-init\.js/.test(html) && /\/assets\/app\.js/.test(html), 'shared scripts');
assert.ok(/<main>/.test(html) && /<h1>/.test(html), 'landmark and heading');
assert.ok(/min-height:44px/.test(html), 'controls keep a touch-sized target');
assert.ok(/focus-visible/.test(html), 'keyboard focus is visible');
assert.ok(/max-width:560px/.test(html) && /max-width:420px/.test(html), 'the layout collapses on narrow screens');
assert.ok(/\.tool-sources li,\.tool-sources a\{overflow-wrap:anywhere\}/.test(html), 'citation titles can wrap');
assert.ok(!/fetch\s*\(|XMLHttpRequest|localStorage|sessionStorage|indexedDB|sendBeacon|new Function|eval\s*\(/.test(html),
  'no network, storage or dynamic evaluation');
assert.ok(!/https?:\/\//.test(html), 'no external URLs');
assert.ok(!/[^\x00-\x7F]/.test(html), 'the page source stays ASCII');

assert.equal(record.category, 'Audio');
assert.equal(record.listed, true);
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.ok(record.sources.length >= 3, 'the record cites the meter standards');
assert.ok(record.sources.some((item) => item.url === 'https://en.wikipedia.org/wiki/Peak_programme_meter'),
  'the PPM reference is cited');
assert.ok(record.sources.some((item) => item.url === 'https://tech.ebu.ch/docs/r/r068.pdf'),
  'EBU R 68 is cited');
assert.ok(/VU/.test(record.method) && /PPM/.test(record.method) && /alignment/.test(record.method),
  'the method names the meters and the alignment');

console.log('vu/ppm meter converter: ' + checked + ' seeded levels, ' + replayed +
  ' catalog cases, the published anchors and the page contract pass');
