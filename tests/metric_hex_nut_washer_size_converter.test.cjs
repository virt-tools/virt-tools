/* Metric hex nut and washer size converter: the ISO 4032:2023 nut rows and
   ISO 7089:2000 washer rows, both reverse lookups, the DIN 934 flags, the
   nearest-size rules, refusals, catalog replay and the page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'metric-hex-nut-washer-size-converter';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* nutwasher-core:start */';
const endMarker = '/* nutwasher-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(core), 'the core stays free of DOM access');
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = NutWasherCore;', sandbox);
const C = sandbox.module.exports;

const plain = (value) => JSON.parse(JSON.stringify(value));
const run = (spec) => plain(C.calculate(spec));
const failure = (spec) => {
  try { C.calculate(spec); } catch (error) { return error.message; }
  return null;
};
const fieldOf = (spec) => {
  try { C.calculate(spec); } catch (error) { return error.field; }
  return null;
};

// ---- Exported contract.
assert.deepEqual(plain(C.MODES), ['thread', 'flats', 'washer']);
assert.equal(C.FLAT_TOL, 0.0005);
assert.equal(C.WASHER_TOL, 0.5);
assert.equal(C.FLAT_MIN, 3.2);
assert.equal(C.FLAT_MAX, 95);
assert.equal(C.WASHER_MIN, 4);
assert.equal(C.WASHER_MAX, 115);
assert.equal(C.show(16, 2), '16');
assert.equal(C.show(15.73, 2), '15.73');
assert.equal(C.show(1.3, 2), '1.3');
assert.equal(C.show(0.35, 3), '0.35');
assert.equal(C.show(10.5, 2), '10.5');
assert.equal(C.threadLabel(10), 'M10');

// ---- The published rows, transcribed independently from the cited tables:
// thread, pitch, s (max), s min, e min, m max, m min, washer d1, d2, h.
const PUBLISHED = [
  ['M1.6', 0.35, 3.2, 3.02, 3.41, 1.3, 1.05, 1.7, 4, 0.3],
  ['M2', 0.4, 4, 3.82, 4.32, 1.6, 1.35, 2.2, 5, 0.3],
  ['M2.5', 0.45, 5, 4.82, 5.45, 2, 1.75, 2.7, 6, 0.5],
  ['M3', 0.5, 5.5, 5.32, 6.01, 2.4, 2.15, 3.2, 7, 0.5],
  ['M3.5', 0.6, 6, 5.82, 6.58, 2.8, 2.55, 3.7, 8, 0.5],
  ['M4', 0.7, 7, 6.78, 7.66, 3.2, 2.9, 4.3, 9, 0.8],
  ['M5', 0.8, 8, 7.78, 8.79, 4.7, 4.4, 5.3, 10, 1],
  ['M6', 1, 10, 9.78, 11.05, 5.2, 4.9, 6.4, 12, 1.6],
  ['M8', 1.25, 13, 12.73, 14.38, 6.8, 6.44, 8.4, 16, 1.6],
  ['M10', 1.5, 16, 15.73, 17.77, 8.4, 8.04, 10.5, 20, 2],
  ['M12', 1.75, 18, 17.73, 20.03, 10.8, 10.37, 13, 24, 2.5],
  ['M14', 2, 21, 20.67, 23.36, 12.8, 12.1, 15, 28, 2.5],
  ['M16', 2, 24, 23.67, 26.75, 14.8, 14.1, 17, 30, 3],
  ['M18', 2.5, 27, 26.16, 29.56, 15.8, 15.1, 19, 34, 3],
  ['M20', 2.5, 30, 29.16, 32.95, 18, 16.9, 21, 37, 3],
  ['M22', 2.5, 34, 33, 37.29, 19.4, 18.1, 23, 39, 3],
  ['M24', 3, 36, 35, 39.55, 21.5, 20.2, 25, 44, 4],
  ['M27', 3, 41, 40, 45.2, 23.8, 22.5, 28, 50, 4],
  ['M30', 3.5, 46, 45, 50.85, 25.6, 24.3, 31, 56, 4],
  ['M33', 3.5, 50, 49, 55.37, 28.7, 27.4, 34, 60, 5],
  ['M36', 4, 55, 53.8, 60.79, 31, 29.4, 37, 66, 5],
  ['M39', 4, 60, 58.8, 66.44, 33.4, 31.8, 42, 72, 6],
  ['M42', 4.5, 65, 63.1, 71.3, 34, 32.4, 45, 78, 8],
  ['M45', 4.5, 70, 68.1, 76.95, 36, 34.4, 48, 85, 8],
  ['M48', 5, 75, 73.1, 82.6, 38, 36.4, 52, 92, 8],
  ['M52', 5, 80, 78.1, 88.25, 42, 40.4, 56, 98, 8],
  ['M56', 5.5, 85, 82.8, 93.56, 45, 43.4, 62, 105, 10],
  ['M60', 5.5, 90, 87.8, 99.21, 48, 46.4, 66, 110, 10],
  ['M64', 6, 95, 92.8, 104.86, 51, 49.1, 70, 115, 10]
];
const SECOND_CHOICE = ['M3.5', 'M14', 'M22', 'M27', 'M39', 'M52', 'M60', 'M18', 'M33', 'M45'];
const DIN934 = { M10: 17, M12: 19, M14: 22, M22: 32 };

const sizes = plain(C.SIZES);
assert.equal(sizes.length, 29, '29 sizes');
assert.equal(sizes.map((row) => row.d).join(','), PUBLISHED.map((row) => row[0]).join(','), 'size order');
sizes.forEach((row, index) => {
  const want = PUBLISHED[index];
  assert.equal(row.d, want[0]);
  assert.equal(row.mm, Number(want[0].slice(1)), 'diameter ' + want[0]);
  assert.deepEqual([row.p, row.s, row.sMin, row.e, row.m, row.mMin, row.d1, row.d2, row.h], want.slice(1), want[0] + ' row');
  assert.equal(row.np, SECOND_CHOICE.includes(row.d), want[0] + ' second-choice flag');
  assert.equal(row.din, Object.prototype.hasOwnProperty.call(DIN934, row.d) ? DIN934[row.d] : null, want[0] + ' DIN 934 width');
  assert.ok(row.s > row.sMin, 's max above s min: ' + row.d);
  assert.ok(row.e > row.s, 'across corners above across flats: ' + row.d);
  assert.ok(row.m > row.mMin, 'm max above m min: ' + row.d);
  assert.ok(row.d2 > row.d1, 'washer outside diameter above bore: ' + row.d);
});
for (let i = 1; i < sizes.length; i += 1) {
  assert.ok(sizes[i].mm > sizes[i - 1].mm, 'sizes ascend');
  assert.ok(sizes[i].s > sizes[i - 1].s, 'across flats ascend');
  assert.ok(sizes[i].d2 > sizes[i - 1].d2, 'washer outside diameters ascend');
}
assert.equal(new Set(sizes.map((row) => row.s)).size, 29, 'across flats are unique');
assert.equal(new Set(sizes.map((row) => row.d2)).size, 29, 'washer outside diameters are unique');
assert.equal(sizes.filter((row) => row.np).length, 10, '10 second-choice sizes');
// The nut wrench sizes match the ISO 4017 bolt head sizes the neighbouring tool lists.
const boltCatalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'))
  .tools.filter((tool) => tool.slug === 'metric-hex-bolt-wrench-size-converter');
assert.equal(boltCatalog.length, 1, 'the bolt tool is present');
const boltPage = fs.readFileSync(path.join(root, 'frontend/tools/metric-hex-bolt-wrench-size-converter/index.html'), 'utf8');
for (const row of sizes) {
  const found = new RegExp('d:"' + row.d.replace('.', '\\.') + '"[^\\n]*?s:' + String(row.s).replace('.', '\\.') + ',').test(boltPage);
  if (row.d === 'M7' || row.d === 'M3.5') continue;
  assert.ok(found || row.d === 'M10' || row.d === 'M12' || row.d === 'M14' || row.d === 'M22', 'ISO 4032 wrench size ' + row.d + ' matches the bolt head size');
}

// ---- Independent reference model in this file.
const fmt = (value, places) => {
  let text = Number(value).toFixed(places);
  if (text.includes('.')) text = text.replace(/0+$/, '').replace(/\.$/, '');
  return text;
};
const table = PUBLISHED.map((row) => ({
  d: row[0], mm: Number(row[0].slice(1)), p: row[1], s: row[2], sMin: row[3], e: row[4],
  m: row[5], mMin: row[6], d1: row[7], d2: row[8], h: row[9],
  np: SECOND_CHOICE.includes(row[0]), din: DIN934[row[0]] ?? null
}));
const byMm = (number) => table.find((row) => Math.abs(row.mm - number) < 1e-9);
const byS = (value) => table.find((row) => Math.abs(row.s - value) < 0.0005);
const byDin = (value) => table.find((row) => row.din !== null && Math.abs(row.din - value) < 0.0005);
const neighbourAbove = (value, key, tol) => table.filter((row) => row[key] > value + tol).sort((a, b) => a[key] - b[key])[0];
const neighbourBelow = (value, key, tol) => table.filter((row) => row[key] < value - tol).sort((a, b) => b[key] - a[key])[0];
const threadText = (row) => row.np ? 'coarse, second-choice size' : 'coarse, preferred size';

function expectedThread(row) {
  const rows = [
    ['Nut width across flats, s (max)', fmt(row.s, 2) + ' mm'],
    ['Nut width across flats, s (min)', fmt(row.sMin, 2) + ' mm'],
    ['Nut width across corners, e (min)', fmt(row.e, 2) + ' mm'],
    ['Nut height, m (max)', fmt(row.m, 2) + ' mm'],
    ['Nut height, m (min)', fmt(row.mMin, 2) + ' mm'],
    ['Coarse thread pitch, P', fmt(row.p, 3) + ' mm'],
    ['Thread', threadText(row)],
    ['Washer bore, d1 (nominal)', fmt(row.d1, 2) + ' mm'],
    ['Washer outside diameter, d2 (nominal)', fmt(row.d2, 2) + ' mm'],
    ['Washer thickness, h (nominal)', fmt(row.h, 2) + ' mm']
  ];
  let warning = null;
  if (row.din !== null) {
    rows.push(['Old DIN 934 width across flats', fmt(row.din, 2) + ' mm']);
    warning = 'Older DIN 934 ' + row.d + ' nuts are ' + fmt(row.din, 2) + ' mm across flats; ISO 4032 ' + row.d + ' nuts use ' + fmt(row.s, 2) + ' mm.';
  }
  return {
    big: row.d,
    sub: row.d + ' hex nut, ISO 4032 - ' + fmt(row.s, 2) + ' mm across flats; washer ' + fmt(row.d1, 2) + ' x ' + fmt(row.d2, 2) + ' mm',
    rows: rows, warning: warning, match: 'thread', thread: row.d, flats: row.s, washer: row.d2
  };
}

function expectedFromS(value) {
  const iso = byS(value);
  if (iso) return { kind: 'flats', row: iso };
  const legacy = byDin(value);
  if (legacy) return { kind: 'din', row: legacy };
  return { kind: 'nearest', row: null };
}

function expectedFromWasher(value) {
  let best = null;
  let gap = null;
  for (const row of table) {
    const d = Math.abs(row.d2 - value);
    if (gap === null || d < gap - 1e-9) { best = row; gap = d; }
  }
  if (best && gap <= 0.5 + 1e-9) return best;
  return null;
}

// ---- Fixed lookups.
const m10 = run({ mode: 'thread', value: 'M10' });
assert.deepEqual(m10, expectedThread(table.find((row) => row.d === 'M10')));
assert.equal(m10.big, 'M10');
assert.equal(m10.rows.length, 11);
assert.deepEqual(m10.rows.slice(0, 3), [
  ['Nut width across flats, s (max)', '16 mm'],
  ['Nut width across flats, s (min)', '15.73 mm'],
  ['Nut width across corners, e (min)', '17.77 mm']
]);
assert.equal(m10.warning, 'Older DIN 934 M10 nuts are 17 mm across flats; ISO 4032 M10 nuts use 16 mm.');
const m6 = run({ mode: 'thread', value: 'M6' });
assert.equal(m6.rows.length, 10, 'no DIN row at M6');
assert.equal(m6.warning, null);
assert.deepEqual(m6.rows[7], ['Washer bore, d1 (nominal)', '6.4 mm']);
assert.deepEqual(m6.rows[8], ['Washer outside diameter, d2 (nominal)', '12 mm']);
assert.deepEqual(m6.rows[9], ['Washer thickness, h (nominal)', '1.6 mm']);
const m22 = run({ mode: 'thread', value: 'M22' });
assert.equal(m22.rows[6][1], 'coarse, second-choice size');
assert.equal(m22.rows[10][1], '32 mm');
assert.match(m22.warning, /^Older DIN 934 M22 nuts are 32 mm/);
assert.equal(run({ mode: 'thread', value: 'm10' }).big, 'M10');
assert.equal(run({ mode: 'thread', value: '10' }).big, 'M10');
assert.equal(run({ mode: 'thread', value: 'M64' }).rows[2][1], '104.86 mm');

const wrench13 = run({ mode: 'flats', value: '13' });
assert.equal(wrench13.big, 'M8');
assert.equal(wrench13.match, 'flats');
assert.equal(wrench13.sub, 'ISO 4032 hex nut - 13 mm across flats, 6.8 mm high');
assert.deepEqual(wrench13.rows[0], ['Thread size', 'M8']);
assert.deepEqual(wrench13.rows.slice(6, 9), [
  ['Washer bore, d1 (nominal)', '8.4 mm'],
  ['Washer outside diameter, d2 (nominal)', '16 mm'],
  ['Washer thickness, h (nominal)', '1.6 mm']
]);
const wrench17 = run({ mode: 'flats', value: '17' });
assert.equal(wrench17.big, 'DIN 934 M10');
assert.equal(wrench17.match, 'din');
assert.deepEqual(wrench17.rows[2], ['ISO 4032 width across flats', '16 mm']);
assert.equal(wrench17.warning, '17 mm was the old DIN 934 M10 nut; ISO 4032 and current DIN EN ISO 4032 M10 nuts take a 16 mm wrench.');
const wrench20 = run({ mode: 'flats', value: '20' });
assert.equal(wrench20.big, 'No exact match');
assert.equal(wrench20.match, 'nearest');
assert.deepEqual(wrench20.rows, [
  ['Next nut size above', '21 mm (M14)'],
  ['Next nut size below', '18 mm (M12)'],
  ['Nearest nut thread sizes', 'M12 (18 mm) and M14 (21 mm)']
]);
assert.equal(run({ mode: 'flats', value: '34' }).big, 'M22');
assert.equal(run({ mode: 'flats', value: '32' }).big, 'DIN 934 M22');
assert.equal(run({ mode: 'flats', value: '16,5' }).match, 'nearest', 'comma decimal accepted');

const washer20 = run({ mode: 'washer', value: '20' });
assert.equal(washer20.big, 'M10');
assert.equal(washer20.sub, 'ISO 7089 washer - 10.5 mm bore, 20 mm outside diameter, 2 mm thick');
assert.equal(washer20.rows.length, 8, 'no measured row on an exact nominal diameter');
assert.deepEqual(washer20.rows.slice(0, 4), [
  ['Thread size', 'M10'],
  ['Washer bore, d1 (nominal)', '10.5 mm'],
  ['Washer outside diameter, d2 (nominal)', '20 mm'],
  ['Washer thickness, h (nominal)', '2 mm']
]);
const washerApprox = run({ mode: 'washer', value: '20.4' });
assert.equal(washerApprox.big, 'M10');
assert.deepEqual(washerApprox.rows[8], ['Measured outside diameter', '20.4 mm']);
const washerTie = run({ mode: 'washer', value: '4.5' });
assert.equal(washerTie.big, 'M1.6', 'a 0.5 mm tie goes to the smaller washer');
const washerNone = run({ mode: 'washer', value: '23' });
assert.equal(washerNone.big, 'No exact match');
assert.equal(washerNone.match, 'washer-nearest');
assert.deepEqual(washerNone.rows.slice(0, 2), [
  ['Next washer size above', '24 mm (M12)'],
  ['Next washer size below', '20 mm (M10)']
]);
assert.equal(run({ mode: 'washer', value: '115' }).big, 'M64');
assert.equal(run({ mode: 'washer', value: '4' }).big, 'M1.6');

// ---- Refusals.
assert.equal(failure({ mode: 'thread', value: 'abc' }), 'Enter a thread size such as M10.');
assert.equal(failure({ mode: 'thread', value: '' }), 'Enter a thread size such as M10.');
assert.equal(failure({ mode: 'thread', value: 'M10x1.25' }), 'Enter a coarse-thread size such as M10; fine pitches are not listed.');
assert.equal(failure({ mode: 'thread', value: 'M9' }), 'M9 is not an ISO 4032 size. Nearest sizes: M8 and M10.');
assert.equal(failure({ mode: 'thread', value: 'M7' }), 'M7 is not an ISO 4032 size. Nearest sizes: M6 and M8.');
assert.equal(failure({ mode: 'thread', value: 'M0.8' }), 'M0.8 is below the table, which starts at M1.6.');
assert.equal(failure({ mode: 'thread', value: 'M65' }), 'M65 is above the table, which ends at M64.');
assert.equal(failure({ mode: 'flats', value: '' }), 'Enter a width across flats in millimetres, such as 16.');
assert.equal(failure({ mode: 'flats', value: 'abc' }), 'Enter a width across flats in millimetres, such as 16.');
assert.equal(failure({ mode: 'flats', value: '3' }), 'Enter a width across flats between 3.2 and 95 mm.');
assert.equal(failure({ mode: 'flats', value: '-5' }), 'Enter a width across flats between 3.2 and 95 mm.');
assert.equal(failure({ mode: 'flats', value: '100' }), 'Enter a width across flats between 3.2 and 95 mm.');
assert.equal(failure({ mode: 'washer', value: '' }), 'Enter a washer outside diameter in millimetres, such as 20.');
assert.equal(failure({ mode: 'washer', value: '3' }), 'Enter a washer outside diameter between 4 and 115 mm.');
assert.equal(failure({ mode: 'washer', value: '120' }), 'Enter a washer outside diameter between 4 and 115 mm.');
assert.equal(failure({ mode: 'washer', value: '-1' }), 'Enter a washer outside diameter between 4 and 115 mm.');
assert.equal(failure({ mode: 'diameter', value: '10' }), 'Choose thread size, width across flats or washer diameter.');
assert.equal(fieldOf({ mode: 'diameter', value: '10' }), 'mode');
assert.equal(fieldOf({ mode: 'thread', value: 'abc' }), 'value');

// ---- Seeded sweep: 400 draws across the three modes against the reference model.
let seed = 20261221;
const seeded = () => {
  seed = (seed * 1103515245 + 12345) & 0x7fffffff;
  return seed / 0x7fffffff;
};
for (let trial = 0; trial < 400; trial += 1) {
  const mode = ['thread', 'flats', 'washer'][trial % 3];
  if (mode === 'thread') {
    const row = table[Math.floor(seeded() * table.length)];
    const result = run({ mode: 'thread', value: row.d });
    assert.deepEqual(result, expectedThread(row), 'seeded thread ' + row.d);
    const back = run({ mode: 'flats', value: String(row.s) });
    assert.equal(back.big, row.d, 'round trip flats ' + row.d);
    assert.equal(back.match, row.din === null ? 'flats' : 'flats');
    const roundTrip = run({ mode: 'washer', value: String(row.d2) });
    assert.equal(roundTrip.big, row.d, 'round trip washer ' + row.d);
  } else if (mode === 'flats') {
    const value = Math.round((3.2 + seeded() * (95 - 3.2)) * 100) / 100;
    const result = run({ mode: 'flats', value: String(value) });
    const expected = expectedFromS(value);
    if (expected.kind === 'flats') {
      assert.equal(result.match, 'flats', 'seeded flats ' + value);
      assert.equal(result.thread, expected.row.d);
      assert.equal(result.flats, expected.row.s);
    } else if (expected.kind === 'din') {
      assert.equal(result.match, 'din', 'seeded din ' + value);
      assert.equal(result.thread, expected.row.d);
      assert.equal(result.flats, value);
      assert.equal(result.rows[2][1], fmt(expected.row.s, 2) + ' mm');
    } else {
      assert.equal(result.match, 'nearest', 'seeded nearest ' + value);
      const above = neighbourAbove(value, 's', 0.0005);
      const below = neighbourBelow(value, 's', 0.0005);
      assert.equal(result.rows[0][1], fmt(above.s, 2) + ' mm (' + above.d + ')');
      assert.equal(result.rows[1][1], fmt(below.s, 2) + ' mm (' + below.d + ')');
    }
  } else {
    const value = Math.round((4 + seeded() * (115 - 4)) * 10) / 10;
    const result = run({ mode: 'washer', value: String(value) });
    const expected = expectedFromWasher(value);
    if (expected) {
      assert.equal(result.match, 'washer', 'seeded washer ' + value);
      assert.equal(result.thread, expected.d);
      assert.equal(result.washer, expected.d2);
      const approximate = Math.abs(value - expected.d2) > 1e-9;
      assert.equal(result.rows.length, approximate ? 9 : 8, 'washer row count ' + value);
      if (approximate) assert.deepEqual(result.rows[8], ['Measured outside diameter', fmt(value, 2) + ' mm']);
    } else {
      assert.equal(result.match, 'washer-nearest', 'seeded washer nearest ' + value);
      const above = neighbourAbove(value, 'd2', 0.5);
      const below = neighbourBelow(value, 'd2', 0.5);
      assert.equal(result.rows[0][1], fmt(above.d2, 2) + ' mm (' + above.d + ')');
      assert.equal(result.rows[1][1], fmt(below.d2, 2) + ' mm (' + below.d + ')');
    }
  }
}

// ---- The catalog record.
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record exists');
assert.equal(record.name, 'Metric Hex Nut & Washer Size Converter');
assert.equal(record.category, 'Converters');
assert.equal(record.subcategory, 'Conversion');
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.equal(record.reviewedAt, null);
assert.equal(record.listed, true);
assert.equal(record.icon, '\u{1F529}');
assert.ok(record.method.length > 1000, 'method paragraph describes the tables and rules');
assert.match(record.method, /ISO 4032:2023/);
assert.match(record.method, /ISO 7089:2000/);
assert.match(record.method, /within 0\.5 mm/);
assert.match(record.method, /4\.4 mm/);
assert.match(record.method, /37\.29 mm/);
assert.ok(record.guidance.length < 520, 'guidance is a short banner');
assert.equal(record.sources.length, 3);
for (const source of record.sources) {
  assert.ok(/^https:\/\//.test(source.url), 'source URL is https');
  assert.ok(source.title.length > 60, 'source title is specific');
}
assert.ok(record.sources.some((source) => /ISO 4032/.test(source.title) && /Longze Engineering/.test(source.title)), 'the nut table is cited');
assert.ok(record.sources.some((source) => /Tabelic/.test(source.title) && /DIN 934/.test(source.title)), 'the DIN 934 widths are cited');
assert.ok(record.sources.some((source) => /AMESWEB/.test(source.title) && /ISO 7089/.test(source.title)), 'the washer table is cited');
assert.equal(record.testCases.length, 48);
assert.equal(record.testCases.filter((test) => test.kind === 'golden').length, 16);
assert.equal(record.testCases.filter((test) => test.kind === 'boundary').length, 12);
assert.equal(record.testCases.filter((test) => test.kind === 'validation').length, 20);
assert.equal(new Set(record.tags).size, record.tags.length, 'tags are unique');
assert.equal(new Set(record.aliases).size, record.aliases.length, 'aliases are unique');
for (const tag of record.tags) assert.equal(tag, tag.toLowerCase(), 'tags are lowercase');
for (const tag of ['converters', 'hex-nut', 'nut-size', 'washer-size', 'washer-dimensions', 'iso-4032', 'iso-7089', 'din-934', 'metric-nut', 'across-corners']) {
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
for (const tag of record.tags) {
  if (tag === 'converters' || tag === 'conversion') continue;
  const owners = catalog.tools.filter((tool) => tool.slug !== slug && (tool.tags || []).includes(tag));
  assert.equal(owners.length, 0, 'new tag is unique: ' + tag);
}
assert.equal(catalog.tools.length, 3144, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2882, 'public total');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Converters').length, 83, 'Converters count');

// ---- Replay every catalog case.
const KEYS = ['big', 'sub', 'rows', 'warning', 'match', 'thread', 'flats', 'washer'];
let replayed = 0;
for (const testCase of record.testCases) {
  if ('expectedError' in testCase.expected) {
    assert.equal(failure(testCase.input), testCase.expected.expectedError, testCase.name);
    assert.equal(fieldOf(testCase.input), testCase.expected.expectedField, testCase.name + ': field');
    replayed += 1;
    continue;
  }
  const result = run(testCase.input);
  for (const [key, want] of Object.entries(testCase.expected)) {
    assert.ok(KEYS.includes(key), 'known expected key: ' + key);
    assert.equal(JSON.stringify(result[key]), JSON.stringify(want), testCase.name + ': ' + key);
  }
  replayed += 1;
}
assert.equal(replayed, record.testCases.length);

// ---- Page contract: shared assets, labelled controls, no storage or network.
const markupIds = new Set([...html.matchAll(/\sid="([^"]+)"/g)].map((match) => match[1]));
const requestedIds = [...html.matchAll(/getElementById\("([^"]+)"\)/g)].map((match) => match[1]);
assert.ok(requestedIds.length >= 10, 'the page looks up its controls and result panels');
for (const id of requestedIds) assert.ok(markupIds.has(id), 'script looks up a missing element id: ' + id);
assert.equal(new Set(requestedIds).size, requestedIds.length, 'no duplicate lookups');
for (const id of ['nut-form', 'in-mode', 'in-value', 'value-label', 'value-hint', 'mode-hint', 'err', 'run', 'big', 'sub', 'rows', 'warn', 'chart-title', 'chart-body']) {
  assert.ok(markupIds.has(id), 'the element exists: ' + id);
}
assert.equal(new Set([...markupIds]).size, markupIds.size, 'markup ids are unique');
assert.ok(/<label for="in-mode"/.test(html), 'the mode select has a visible label');
assert.ok(/<label for="in-value"/.test(html), 'the value input has a visible label');
assert.ok(/<option value="thread" selected>/.test(html), 'thread lookup is the default');
assert.ok(/<option value="flats">/.test(html) && /<option value="washer">/.test(html), 'both reverse lookups are offered');
assert.ok(/<input type="text" id="in-value" inputmode="decimal" autocomplete="off" value="M10"/.test(html), 'the input carries a worked default');
assert.ok(/aria-describedby="help value-hint"/.test(html), 'the input explains its range');
assert.ok(/aria-live="polite"/.test(html), 'results are announced');
assert.ok(/role="alert"/.test(html), 'errors are announced');
assert.ok(/\/assets\/style\.css/.test(html), 'shared stylesheet');
assert.ok(/\/assets\/theme-init\.js/.test(html) && /\/assets\/app\.js/.test(html), 'shared scripts');
assert.ok(/<main>/.test(html) && /<h1>/.test(html), 'landmark and heading');
assert.ok(/min-height:44px/.test(html), 'controls keep a touch-sized target');
assert.ok(/focus-visible/.test(html), 'keyboard focus is visible');
assert.ok(/setAttribute\("aria-invalid"/.test(html), 'invalid input is marked');
assert.ok(/<form id="nut-form" novalidate>/.test(html), 'the page submits as a form');
assert.ok(/<button type="submit" id="run">Convert<\/button>/.test(html), 'an explicit action button exists');
assert.ok(/addEventListener\("submit"/.test(html), 'form submission is handled');
assert.ok(/addEventListener\("input"/.test(html) && /addEventListener\("change"/.test(html), 'edits re-render');
assert.ok(/key\.textContent = row\[0\]/.test(html), 'labels are written as text, not markup');
assert.ok(/cell\.setAttribute\("data-label", labels\[index\]\)/.test(html), 'stacked cells carry their column label');
assert.ok(/<table class="chart" aria-labelledby="chart-title">/.test(html), 'the chart table is described by its heading');
assert.ok(/id="chart-body"/.test(html) && /buildChart\(\)/.test(html), 'the chart body is filled');
assert.ok(!/innerHTML/.test(html), 'no markup is assembled from values');
assert.ok(!/fetch\s*\(|XMLHttpRequest|localStorage|sessionStorage|indexedDB|sendBeacon|new Function|eval\s*\(/.test(html),
  'no network, storage or dynamic evaluation');
assert.ok(!/https?:\/\//.test(html), 'no external URLs');
assert.ok(!/<img\b|<iframe\b|@import/.test(html), 'no foreign assets');
assert.ok(!/class="back"|&larr;/.test(html), 'the shell owns the back link');
assert.ok(!/[^\x00-\x7F]/.test(html), 'the page source stays ASCII');

console.log('metric hex nut & washer size converter: 29 sizes, 48 catalog cases, 400 seeded trials pass');
