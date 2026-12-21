/* Nail penny size converter: the NDS Table L4 common, box and sinker rows,
   both lookup directions, millimetre and fraction parsing, the nearest-size
   rules, refusals, catalog replay and the page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'nail-penny-size-converter';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* nailcore:start */';
const endMarker = '/* nailcore:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(core), 'the core stays free of DOM access');
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = NailPennyCore;', sandbox);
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
assert.deepEqual(plain(C.TYPES), ['common', 'box', 'sinker']);
assert.deepEqual(plain(C.LABELS), { common: 'Common', box: 'Box', sinker: 'Sinker' });
assert.deepEqual(plain(C.MODES), ['penny', 'length']);
assert.deepEqual(plain(C.UNITS), ['in', 'mm']);
assert.equal(C.MATCH_TOL, 0.5);
assert.equal(C.MM_MATCH_TOL, 0.06);
assert.equal(C.MIN_MIL, 1500);
assert.equal(C.MAX_MIL, 6500);
assert.equal(C.show(16, 2), '16');
assert.equal(C.show(3.3, 1), '3.3');
assert.equal(C.show(127, 1), '127');
assert.equal(C.frac(2000), '2');
assert.equal(C.frac(2250), '2-1/4');
assert.equal(C.frac(2500), '2-1/2');
assert.equal(C.frac(1875), '1-7/8');
assert.equal(C.frac(2125), '2-1/8');
assert.equal(C.frac(3125), '3-1/8');
assert.equal(C.frac(4750), '4-3/4');
assert.equal(C.frac(5750), '5-3/4');
assert.equal(C.inText(2500), '2-1/2 in');
assert.equal(C.inText(1875), '1-7/8 in');

// ---- The published NDS Table L4 rows, transcribed independently from the
// source tables as decimals of an inch.
const PUBLISHED = {
  common: [
    [6, '2', '0.113', '0.266'], [7, '2.25', '0.113', '0.266'],
    [8, '2.5', '0.131', '0.281'], [10, '3', '0.148', '0.312'],
    [12, '3.25', '0.148', '0.312'], [16, '3.5', '0.162', '0.344'],
    [20, '4', '0.192', '0.406'], [30, '4.5', '0.207', '0.438'],
    [40, '5', '0.225', '0.469'], [50, '5.5', '0.244', '0.5'],
    [60, '6', '0.263', '0.531']
  ],
  box: [
    [6, '2', '0.099', '0.266'], [7, '2.25', '0.099', '0.266'],
    [8, '2.5', '0.113', '0.297'], [10, '3', '0.128', '0.312'],
    [12, '3.25', '0.128', '0.312'], [16, '3.5', '0.135', '0.344'],
    [20, '4', '0.148', '0.375'], [30, '4.5', '0.148', '0.375'],
    [40, '5', '0.162', '0.406']
  ],
  sinker: [
    [6, '1.875', '0.092', '0.234'], [7, '2.125', '0.099', '0.25'],
    [8, '2.375', '0.113', '0.266'], [10, '2.875', '0.12', '0.281'],
    [12, '3.125', '0.135', '0.312'], [16, '3.25', '0.148', '0.344'],
    [20, '3.75', '0.177', '0.375'], [30, '4.25', '0.192', '0.406'],
    [40, '4.75', '0.207', '0.438'], [60, '5.75', '0.244', '0.5']
  ]
};
// Millimetres computed from the inches at 25.4 and rounded half up to 0.1,
// hand-checked for every row (the printed metric columns truncate some rows).
const MM = {
  common: { 6: '50.8', 7: '57.2', 8: '63.5', 10: '76.2', 12: '82.6', 16: '88.9', 20: '101.6', 30: '114.3', 40: '127', 50: '139.7', 60: '152.4' },
  box: { 6: '50.8', 7: '57.2', 8: '63.5', 10: '76.2', 12: '82.6', 16: '88.9', 20: '101.6', 30: '114.3', 40: '127' },
  sinker: { 6: '47.6', 7: '54', 8: '60.3', 10: '73', 12: '79.4', 16: '82.6', 20: '95.3', 30: '108', 40: '120.7', 60: '146.1' }
};
const sizes = plain(C.SIZES);
assert.equal(sizes.common.length, 11, '11 common sizes');
assert.equal(sizes.box.length, 9, '9 box sizes');
assert.equal(sizes.sinker.length, 10, '10 sinker sizes, no 50d');
for (const type of ['common', 'box', 'sinker']) {
  assert.equal(JSON.stringify(sizes[type].map((row) => row.d)), JSON.stringify(PUBLISHED[type].map((row) => row[0])), type + ' penny column');
  assert.equal(new Set(sizes[type].map((row) => row.d)).size, sizes[type].length, type + ' penny sizes unique');
  const toMil = (text) => Math.round(Number(text) * 1000);
  PUBLISHED[type].forEach((row, index) => {
    const got = sizes[type][index];
    assert.deepEqual([got.d, got.len, got.dia, got.head], [row[0], toMil(row[1]), toMil(row[2]), toMil(row[3])], type + ' ' + row[0] + 'd row');
    assert.equal(C.show(C.mmOf(got.len), 1), MM[type][row[0]], type + ' ' + row[0] + 'd length mm');
  });
  for (let i = 1; i < sizes[type].length; i += 1) {
    assert.ok(sizes[type][i].d > sizes[type][i - 1].d, type + ' penny sizes ascend');
    assert.ok(sizes[type][i].len > sizes[type][i - 1].len, type + ' lengths ascend');
  }
}
assert.equal(sizes.sinker.some((row) => row.d === 50), false, 'no 50d sinker');
for (const row of sizes.common) {
  assert.ok(row.head > row.dia, 'head wider than shank: ' + row.d + 'd');
}
assert.equal(C.mmOf(131), 3.3);
assert.equal(C.mmOf(92), 2.3);
assert.equal(C.mmOf(120), 3);
assert.equal(C.mmOf(531), 13.5);
assert.equal(C.mmOf(4750), 120.7);
assert.equal(C.mmOf(1875), 47.6);
assert.equal(C.mmOf(2250), 57.2);
assert.equal(C.diameterCell(99), '0.099 in (2.5 mm)');
assert.equal(C.diameterCell(120), '0.120 in (3 mm)');
assert.equal(C.lengthCell(2500), '2-1/2 in (63.5 mm)');

// ---- Penny size -> dimensions.
const eightCommon = run({ mode: 'penny', type: 'common', value: '8d' });
assert.equal(eightCommon.big, '2-1/2 in');
assert.equal(eightCommon.sub, '8d Common nail - 63.5 mm long, 0.131 in (3.3 mm) shank');
assert.equal(eightCommon.match, 'size');
assert.equal(eightCommon.type, 'common');
assert.equal(eightCommon.penny, 8);
assert.equal(eightCommon.lengthMil, 2500);
assert.deepEqual(eightCommon.rows, [
  ['Penny size', '8d'],
  ['Nail type', 'Common'],
  ['Length', '2-1/2 in (63.5 mm)'],
  ['Shank diameter', '0.131 in (3.3 mm)'],
  ['Head diameter', '0.281 in (7.1 mm)']
]);
const sixteenSinker = run({ mode: 'penny', type: 'sinker', value: '16d' });
assert.equal(sixteenSinker.big, '3-1/4 in');
assert.deepEqual(sixteenSinker.rows[5], ['Length vs common', '1/4 in shorter than a common 16d']);
const sixSinker = run({ mode: 'penny', type: 'sinker', value: '6d' });
assert.equal(sixSinker.big, '1-7/8 in');
assert.deepEqual(sixSinker.rows[5], ['Length vs common', '1/8 in shorter than a common 6d']);
const tenBox = run({ mode: 'penny', type: 'box', value: '10d' });
assert.equal(tenBox.big, '3 in');
assert.deepEqual(tenBox.rows[5], ['Length vs common', 'same length as a common 10d']);
assert.equal(tenBox.rows.length, 6);
assert.equal(eightCommon.rows.length, 5, 'common nails carry no vs-common row');
assert.equal(run({ mode: 'penny', type: 'common', value: '60d' }).big, '6 in');
assert.equal(run({ mode: 'penny', type: 'common', value: '50d' }).big, '5-1/2 in');

// ---- Length -> penny size, exact and nearest.
const exactInch = run({ mode: 'length', type: 'common', value: '2-1/2', unit: 'in' });
assert.equal(exactInch.big, '8d Common');
assert.equal(exactInch.match, 'exact');
assert.equal(exactInch.penny, 8);
assert.equal(exactInch.sub, '2-1/2 in (63.5 mm) - 0.131 in (3.3 mm) shank, 0.281 in (7.1 mm) head');
assert.deepEqual(exactInch.rows[5], ['Same length in other types', '8d Box']);
const exactBox = run({ mode: 'length', type: 'box', value: '3.25', unit: 'in' });
assert.equal(exactBox.big, '12d Box');
assert.deepEqual(exactBox.rows[5], ['Same length in other types', '12d Common, 16d Sinker']);
assert.deepEqual(exactBox.rows[6], ['Length vs common', 'same length as a common 12d']);
const exactMm = run({ mode: 'length', type: 'common', value: '63.5', unit: 'mm' });
assert.equal(exactMm.big, '8d Common');
assert.equal(exactMm.sub, '2-1/2 in (63.5 mm) - 0.131 in (3.3 mm) shank, 0.281 in (7.1 mm) head');
const roundedMm = run({ mode: 'length', type: 'common', value: '57.2', unit: 'mm' });
assert.equal(roundedMm.match, 'exact', 'the printed 57.2 mm finds the 7d');
assert.equal(roundedMm.penny, 7);
assert.equal(roundedMm.sub, '2-1/4 in (57.2 mm) - 0.113 in (2.9 mm) shank, 0.266 in (6.8 mm) head');
assert.equal(run({ mode: 'length', type: 'sinker', value: '47.6', unit: 'mm' }).penny, 6);
const offMm = run({ mode: 'length', type: 'common', value: '63.6', unit: 'mm' });
assert.equal(offMm.match, 'nearest', '0.1 mm off 63.5 mm is not an exact match');
const nearest = run({ mode: 'length', type: 'common', value: '5.75', unit: 'in' });
assert.equal(nearest.big, 'No exact match');
assert.equal(nearest.sub, 'no Common nail is 5-3/4 in (146.1 mm) long');
assert.equal(nearest.match, 'nearest');
assert.equal(nearest.penny, null);
assert.deepEqual(nearest.rows, [
  ['Next Common size above', '60d - 6 in (152.4 mm)'],
  ['Next Common size below', '50d - 5-1/2 in (139.7 mm)'],
  ['Same length in other types', '60d Sinker']
]);
const between = run({ mode: 'length', type: 'common', value: '2-3/8', unit: 'in' });
assert.deepEqual(between.rows, [
  ['Next Common size above', '8d - 2-1/2 in (63.5 mm)'],
  ['Next Common size below', '7d - 2-1/4 in (57.2 mm)'],
  ['Same length in other types', '8d Sinker']
]);
const sinkerExact = run({ mode: 'length', type: 'sinker', value: '1.875', unit: 'in' });
assert.equal(sinkerExact.big, '6d Sinker');
assert.deepEqual(sinkerExact.rows[5], ['Same length in other types', 'none']);
assert.deepEqual(sinkerExact.rows[6], ['Length vs common', '1/8 in shorter than a common 6d']);

// ---- Boundaries: table ends, gaps and the accepted length band.
assert.equal(run({ mode: 'penny', type: 'box', value: '6d' }).big, '2 in');
assert.equal(run({ mode: 'penny', type: 'box', value: '40d' }).big, '5 in');
assert.equal(run({ mode: 'length', type: 'sinker', value: '5-3/4', unit: 'in' }).big, '60d Sinker');
assert.deepEqual(run({ mode: 'length', type: 'common', value: '1.875', unit: 'in' }).rows, [
  ['Next Common size above', '6d - 2 in (50.8 mm)'],
  ['Next Common size below', 'none'],
  ['Same length in other types', '6d Sinker']
]);
assert.deepEqual(run({ mode: 'length', type: 'common', value: '6.5', unit: 'in' }).rows, [
  ['Next Common size above', 'none'],
  ['Next Common size below', '60d - 6 in (152.4 mm)'],
  ['Same length in other types', 'none']
]);
assert.equal(run({ mode: 'length', type: 'common', value: '1.5', unit: 'in' }).match, 'nearest');
assert.equal(run({ mode: 'length', type: 'sinker', value: '165.1', unit: 'mm' }).match, 'nearest');
assert.equal(run({ mode: 'length', type: 'common', value: '152.4', unit: 'mm' }).penny, 60);
assert.equal(run({ mode: 'length', type: 'common', value: '38.1', unit: 'mm' }).match, 'nearest');
const halfSinker = run({ mode: 'length', type: 'sinker', value: '3.5', unit: 'in' });
assert.deepEqual(halfSinker.rows, [
  ['Next Sinker size above', '20d - 3-3/4 in (95.3 mm)'],
  ['Next Sinker size below', '16d - 3-1/4 in (82.6 mm)'],
  ['Same length in other types', '16d Common, 16d Box']
]);

// ---- Every row round-trips in every direction and unit, including the
// printed one-decimal millimetre figure.
for (const type of ['common', 'box', 'sinker']) {
  for (const row of sizes[type]) {
    const forward = run({ mode: 'penny', type: type, value: String(row.d) });
    assert.equal(forward.penny, row.d, 'penny round trip: ' + type + ' ' + row.d);
    assert.equal(forward.lengthMil, row.len);
    assert.equal(forward.big, C.inText(row.len));
    assert.equal(forward.sub.indexOf(C.show(C.mmOf(row.len), 1) + ' mm long') > -1, true, 'sub names the length in mm: ' + type + ' ' + row.d);
    const inches = C.inText(row.len).replace(/ in$/, '');
    const backIn = run({ mode: 'length', type: type, value: inches, unit: 'in' });
    assert.equal(backIn.match, 'exact', 'inch round trip: ' + type + ' ' + row.d);
    assert.equal(backIn.penny, row.d, 'inch round trip penny: ' + type + ' ' + row.d);
    const backMm = run({ mode: 'length', type: type, value: C.show(C.mmOf(row.len), 1), unit: 'mm' });
    assert.equal(backMm.match, 'exact', 'printed mm round trip: ' + type + ' ' + row.d + ' at ' + C.show(C.mmOf(row.len), 1) + ' mm');
    assert.equal(backMm.penny, row.d, 'mm round trip penny: ' + type + ' ' + row.d);
  }
}

// ---- Parsing accepts the spellings people type.
for (const spelling of ['8', '8d', '8D', ' 8 d ', '8penny']) {
  assert.equal(run({ mode: 'penny', type: 'common', value: spelling }).penny, 8, 'accepts: ' + JSON.stringify(spelling));
}
for (const spelling of ['2-1/2', '2 1/2', '2.5', '2.50', '5/2', '2-1/2 in', '2-1/2"', '2,5', ' 2.5 ']) {
  assert.equal(run({ mode: 'length', type: 'common', value: spelling, unit: 'in' }).penny, 8, 'accepts: ' + JSON.stringify(spelling));
}
for (const spelling of ['63.5', '63,5', '63.5 mm', '63.5mm', ' 63.5 ']) {
  assert.equal(run({ mode: 'length', type: 'common', value: spelling, unit: 'mm' }).penny, 8, 'accepts mm: ' + JSON.stringify(spelling));
}
assert.equal(run({ mode: 'length', type: 'common', value: '1-1/2', unit: 'in' }).match, 'nearest');
assert.equal(run({ mode: 'length', type: 'common', value: '6', unit: 'in' }).penny, 60);

// ---- Refusals name the field and the table ends, gaps or nearest sizes.
assert.equal(failure({ mode: 'penny', type: 'common', value: '' }), 'Enter a penny size such as 8d.');
assert.equal(failure({ mode: 'penny', type: 'common', value: 'abc' }), 'Enter a penny size such as 8d.');
assert.equal(failure({ mode: 'penny', type: 'common', value: '8x' }), 'Enter a penny size such as 8d.');
assert.equal(fieldOf({ mode: 'penny', type: 'common', value: 'abc' }), 'value');
assert.equal(failure({ mode: 'penny', type: 'common', value: '2d' }), '2d is below the Common nail table, which starts at 6d.');
assert.equal(failure({ mode: 'penny', type: 'common', value: '70d' }), '70d is above the Common nail table, which ends at 60d.');
assert.equal(failure({ mode: 'penny', type: 'box', value: '2d' }), '2d is below the Box nail table, which starts at 6d.');
assert.equal(failure({ mode: 'penny', type: 'box', value: '45d' }), '45d is above the Box nail table, which ends at 40d.');
assert.equal(failure({ mode: 'penny', type: 'sinker', value: '50d' }), '50d is not a Sinker nail size. Nearest sizes: 40d and 60d.');
assert.equal(failure({ mode: 'penny', type: 'common', value: '15d' }), '15d is not a Common nail size. Nearest sizes: 12d and 16d.');
assert.equal(failure({ mode: 'length', type: 'common', value: '', unit: 'in' }), 'Enter a length in inches, such as 2-1/2 or 2.5.');
assert.equal(failure({ mode: 'length', type: 'common', value: 'wide', unit: 'in' }), 'Enter a length in inches, such as 2-1/2 or 2.5.');
assert.equal(failure({ mode: 'length', type: 'common', value: '2/0', unit: 'in' }), 'Enter a length in inches, such as 2-1/2 or 2.5.');
assert.equal(fieldOf({ mode: 'length', type: 'common', value: 'wide', unit: 'in' }), 'value');
assert.equal(failure({ mode: 'length', type: 'common', value: '', unit: 'mm' }), 'Enter a length in millimetres, such as 63.5.');
assert.equal(failure({ mode: 'length', type: 'common', value: 'wide', unit: 'mm' }), 'Enter a length in millimetres, such as 63.5.');
for (const outside of [['1.49', 'in'], ['6.51', 'in'], ['37', 'mm'], ['166', 'mm'], ['0', 'in']]) {
  assert.equal(failure({ mode: 'length', type: 'common', value: outside[0], unit: outside[1] }),
    'Enter a length between 1.5 and 6.5 in (38.1 to 165.1 mm).', 'refuses ' + outside[0] + ' ' + outside[1]);
}
assert.equal(failure({ mode: 'length', type: 'common', value: '-2', unit: 'in' }), 'Enter a length in inches, such as 2-1/2 or 2.5.');
assert.equal(failure({ mode: 'size', type: 'common', value: '8' }), 'Choose penny size or length.');
assert.equal(fieldOf({ mode: 'size', type: 'common', value: '8' }), 'mode');
assert.equal(failure({ mode: 'penny', type: 'finish', value: '8' }), 'Choose a nail type.');
assert.equal(fieldOf({ mode: 'penny', type: 'finish', value: '8' }), 'type');
assert.equal(failure({ mode: 'length', type: 'common', value: '2.5', unit: 'cm' }), 'Choose inches or millimetres.');
assert.equal(fieldOf({ mode: 'length', type: 'common', value: '2.5', unit: 'cm' }), 'unit');
assert.equal(failure({}), 'Choose penny size or length.');

// ---- Seeded trials: an exact match or a nearest pair that really brackets
// the input, and the other-type list recomputed independently.
const seeded = (() => {
  let state = 202612211155;
  return () => {
    state = (state * 1664525 + 1013904223) % 4294967296;
    return state / 4294967296;
  };
})();
const othersAt = (mil, exceptType, tol) => {
  const hits = [];
  for (const type of ['common', 'box', 'sinker']) {
    if (type === exceptType) continue;
    for (const row of sizes[type]) {
      if (Math.abs(row.len - mil) <= tol) hits.push(row.d + 'd ' + C.LABELS[type]);
    }
  }
  return hits.length ? hits.join(', ') : 'none';
};
for (let trial = 0; trial < 400; trial += 1) {
  const type = ['common', 'box', 'sinker'][trial % 3];
  const mil = Math.round((1500 + seeded() * 5000) * 1000) / 1000;
  const result = run({ mode: 'length', type: type, value: String(mil / 1000), unit: 'in' });
  const exact = sizes[type].find((row) => Math.abs(row.len - mil) <= 0.5);
  if (exact) {
    assert.equal(result.match, 'exact');
    assert.equal(result.penny, exact.d);
    assert.equal(result.lengthMil, exact.len);
    assert.equal(result.rows[5][1], othersAt(exact.len, type, 0.5));
  } else {
    const below = sizes[type].filter((row) => row.len < mil - 0.5).sort((a, b) => b.len - a.len)[0];
    const above = sizes[type].filter((row) => row.len > mil + 0.5).sort((a, b) => a.len - b.len)[0];
    assert.equal(result.match, 'nearest');
    assert.equal(result.penny, null);
    assert.equal(result.rows[0][1], above ? above.d + 'd - ' + C.lengthCell(above.len) : 'none');
    assert.equal(result.rows[1][1], below ? below.d + 'd - ' + C.lengthCell(below.len) : 'none');
    assert.equal(result.rows[2][1], othersAt(mil, type, 0.5));
    if (below) assert.ok(below.len < mil - 0.5);
    if (above) assert.ok(above.len > mil + 0.5);
  }
}
const mmTol = 0.06 * 1000 / 25.4;
for (let trial = 0; trial < 300; trial += 1) {
  const type = ['common', 'box', 'sinker'][trial % 3];
  const mm = Math.round((40 + seeded() * 120) * 100) / 100;
  const mil = mm * 1000 / 25.4;
  if (mil < 1500 - 1e-9 || mil > 6500 + 1e-9) continue;
  const result = run({ mode: 'length', type: type, value: String(mm), unit: 'mm' });
  const exact = sizes[type].find((row) => Math.abs(row.len - mil) <= mmTol);
  const below = sizes[type].filter((row) => row.len < mil - mmTol).sort((a, b) => b.len - a.len)[0];
  const above = sizes[type].filter((row) => row.len > mil + mmTol).sort((a, b) => a.len - b.len)[0];
  if (exact) {
    assert.equal(result.match, 'exact', 'seeded mm exact: ' + mm);
    assert.equal(result.penny, exact.d, 'seeded mm penny: ' + mm);
  } else {
    assert.equal(result.match, 'nearest', 'seeded mm nearest: ' + mm);
    assert.equal(result.rows[0][1], above ? above.d + 'd - ' + C.lengthCell(above.len) : 'none', 'seeded mm above: ' + mm);
    assert.equal(result.rows[1][1], below ? below.d + 'd - ' + C.lengthCell(below.len) : 'none', 'seeded mm below: ' + mm);
  }
}

// ---- The catalog record.
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record exists');
assert.equal(record.name, 'Nail Penny Size Converter');
assert.equal(record.category, 'Converters');
assert.equal(record.subcategory, 'Conversion');
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.equal(record.reviewedAt, null);
assert.equal(record.listed, true);
assert.equal(record.icon, '\u{1F528}');
assert.ok(record.method.length > 1000, 'method paragraph describes the table and rules');
assert.match(record.method, /NDS Table L4/);
assert.match(record.method, /no 50d size/);
assert.match(record.method, /25\.4 mm per inch/);
assert.match(record.method, /within 0\.06 mm for millimetre input/);
assert.match(record.method, /0\.262 in where NDS Table L4 and Simpson print 0\.263 in/);
assert.ok(record.guidance.length < 520, 'guidance is a short banner');
assert.equal(record.sources.length, 3);
for (const source of record.sources) {
  assert.ok(/^https:\/\//.test(source.url), 'source URL is https');
  assert.ok(source.title.length > 60, 'source title is specific');
}
assert.ok(record.sources.some((source) => /Simpson Strong-Tie/.test(source.title) && /Table L4/.test(source.title)), 'the NDS Table L4 chart is cited');
assert.ok(record.sources.some((source) => /Wood Handbook/.test(source.title) && /Table 8-1/.test(source.title)), 'the Wood Handbook tables are cited');
assert.ok(record.sources.some((source) => /Engineer Underground/.test(source.title) && /quarter-inch-per-penny/.test(source.title)), 'the penny rule is cited');
assert.equal(record.testCases.length, 48);
assert.equal(record.testCases.filter((test) => test.kind === 'golden').length, 16);
assert.equal(record.testCases.filter((test) => test.kind === 'boundary').length, 12);
assert.equal(record.testCases.filter((test) => test.kind === 'validation').length, 20);
assert.equal(new Set(record.tags).size, record.tags.length, 'tags are unique');
assert.equal(new Set(record.aliases).size, record.aliases.length, 'aliases are unique');
for (const tag of record.tags) assert.equal(tag, tag.toLowerCase(), 'tags are lowercase');
for (const tag of ['converters', 'nail-size', 'penny-size', 'nail-length', 'common-nail', 'box-nail', 'sinker-nail', 'trade-size']) {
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
assert.equal(catalog.tools.length, 3133, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2871, 'public total');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Converters').length, 82, 'Converters count');

// ---- Replay every catalog case.
const KEYS = ['big', 'sub', 'rows', 'match', 'type', 'penny', 'lengthMil'];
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
for (const id of ['nail-form', 'in-mode', 'in-type', 'in-penny', 'in-length', 'in-unit', 'penny-field', 'length-field', 'unit-field', 'err', 'big', 'sub', 'rows', 'chart-title', 'chart-body']) {
  assert.ok(markupIds.has(id), 'the element exists: ' + id);
}
assert.equal(new Set([...markupIds]).size, markupIds.size, 'markup ids are unique');
assert.ok(/<label for="in-mode"/.test(html), 'the mode select has a visible label');
assert.ok(/<label for="in-type"/.test(html), 'the type select has a visible label');
assert.ok(/<label for="in-penny"/.test(html), 'the penny select has a visible label');
assert.ok(/<label for="in-length"/.test(html), 'the length input has a visible label');
assert.ok(/<label for="in-unit"/.test(html), 'the unit select has a visible label');
assert.ok(/<option value="penny" selected>/.test(html), 'penny lookup is the default');
assert.ok(/<option value="length">/.test(html), 'length lookup is offered');
assert.ok(/<option value="common" selected>Common<\/option>/.test(html), 'common is the default type');
assert.ok(/<option value="box">Box<\/option>/.test(html) && /<option value="sinker">Sinker<\/option>/.test(html), 'box and sinker are offered');
assert.ok(/<option value="in" selected>Inches<\/option>/.test(html) && /<option value="mm">Millimetres<\/option>/.test(html), 'both units are offered');
assert.ok(/<input type="text" id="in-length" inputmode="decimal" autocomplete="off" value="2-1\/2"/.test(html), 'the length input carries a worked default');
assert.ok(/aria-describedby="help length-hint"/.test(html), 'the length input explains its range');
assert.ok(/aria-live="polite"/.test(html), 'results are announced');
assert.ok(/role="alert"/.test(html), 'errors are announced');
assert.ok(/\/assets\/style\.css/.test(html), 'shared stylesheet');
assert.ok(/\/assets\/theme-init\.js/.test(html) && /\/assets\/app\.js/.test(html), 'shared scripts');
assert.ok(/<main>/.test(html) && /<h1>/.test(html), 'landmark and heading');
assert.ok(/min-height:44px/.test(html), 'controls keep a touch-sized target');
assert.ok(/focus-visible/.test(html), 'keyboard focus is visible');
assert.ok(/setAttribute\("aria-invalid"/.test(html), 'invalid input is marked');
assert.ok(/\.field\[hidden\]\{display:none\}/.test(html), 'a hidden field is really removed');
assert.ok(/<form id="nail-form" novalidate>/.test(html), 'the page submits as a form');
assert.ok(/<button type="submit" id="run">Convert<\/button>/.test(html), 'an explicit action button exists');
assert.ok(/addEventListener\("submit"/.test(html), 'form submission is handled');
assert.ok(/addEventListener\("input"/.test(html) && /addEventListener\("change"/.test(html), 'edits re-render');
assert.ok(/key\.textContent = row\[0\]/.test(html), 'labels are written as text, not markup');
assert.ok(/td\.setAttribute\("data-label", labels\[index\]\)/.test(html), 'stacked cells carry their column label');
assert.ok(/<table class="chart" aria-labelledby="chart-title">/.test(html), 'the chart table is described by its heading');
assert.ok(!/innerHTML/.test(html), 'no markup is assembled from values');
assert.ok(!/fetch\s*\(|XMLHttpRequest|localStorage|sessionStorage|indexedDB|sendBeacon|new Function|eval\s*\(/.test(html),
  'no network, storage or dynamic evaluation');
assert.ok(!/https?:\/\//.test(html), 'no external URLs');
assert.ok(!/<img\b|<iframe\b|@import/.test(html), 'no foreign assets');
assert.ok(!/class="back"|&larr;/.test(html), 'the shell owns the back link');
assert.ok(!/[^\x00-\x7F]/.test(html), 'the page source stays ASCII');

console.log('nail penny size converter: 30 table rows, 48 catalog cases, 400 inch and 300 mm trials pass');
