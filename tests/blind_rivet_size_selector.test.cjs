/* Blind rivet size & grip selector: the inch chart and its dash-number rules,
   an independent model for the grip lookup, sweeps over every grip, refusals,
   catalog replay and the page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'blind-rivet-size-selector';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* blindrivet-core:start */';
const endMarker = '/* blindrivet-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(core), 'the core stays free of DOM access');
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = BlindRivetCore;', sandbox);
const C = sandbox.module.exports;

const plain = (value) => JSON.parse(JSON.stringify(value));
const run = (spec) => plain(C.calculate(spec));
const runCore = (spec) => {
  const result = run(spec);
  delete result.chartTitle;
  delete result.chartNote;
  return result;
};
const failure = (spec) => {
  try { C.calculate(spec); } catch (error) { return error.message; }
  return null;
};
const fieldOf = (spec) => {
  try { C.calculate(spec); } catch (error) { return error.field; }
  return null;
};

// ---- Exported contract.
assert.deepEqual(plain(C.MODES), ['grip', 'number']);
assert.deepEqual(plain(C.UNITS), ['in', 'mm']);
assert.equal(C.GRIP_MIN, 32);
assert.equal(C.GRIP_MAX, 1000);
assert.equal(C.show(0.135, 4), '0.135');
assert.equal(C.show(3.4, 5), '3.4');
assert.equal(C.show(0.2, 4), '0.2');
assert.equal(C.rangeText(188, 250, 'in'), '0.188 - 0.250 in');
assert.equal(C.rangeText(188, 250, 'mm'), '4.8 - 6.4 mm');
assert.equal(C.holeRangeText(C.diaOfFrac('3/32'), 'mm'), '2.46 - 2.54 mm');
assert.equal(C.holeRangeText(C.diaOfFrac('1/8'), 'in'), '0.129 - 0.133 in');
assert.equal(C.lengthText(C.rivetOfNo('812'), 'in'), '0.955/0.995 in');
assert.equal(C.lengthText(C.rivetOfNo('812'), 'mm'), '24.3/25.3 mm');
assert.equal(C.lengthText(C.rivetOfNo('44'), 'in'), '0.375 in');
assert.equal(C.convertGrip('0.135', 'in', 'mm'), '3.429');
assert.equal(C.convertGrip('3.429', 'mm', 'in'), '0.135');
assert.equal(C.convertGrip('3.4', 'mm', 'in'), '0.1339');
assert.equal(C.convertGrip('abc', 'in', 'mm'), 'abc');

// ---- The published chart, transcribed from the three cited sources: hole
// size and drill per diameter, and the rivet numbers with their grip ranges.
// The rivet numbers follow the dash system: the first digit is the diameter
// in 32nds of an inch and the rest is the maximum grip in sixteenths.
const DIAS = [
  { code: 3, frac: '3/32', mm: '2.4', drill: '#40', holeMin: 97, holeMax: 100, start: 32, base: 100, codes: [2, 4, 6] },
  { code: 4, frac: '1/8', mm: '3.2', drill: '#30', holeMin: 129, holeMax: 133, start: 32, base: 125, codes: [1, 2, 3, 4, 5, 6, 8, 10] },
  { code: 5, frac: '5/32', mm: '4.0', drill: '#20', holeMin: 160, holeMax: 164, start: 63, base: 150, codes: [2, 3, 4, 6, 8] },
  { code: 6, frac: '3/16', mm: '4.8', drill: '#11', holeMin: 192, holeMax: 196, start: 63, base: 175, codes: [2, 4, 6, 8, 10, 12, 14, 16] },
  { code: 8, frac: '1/4', mm: '6.4', drill: 'F', holeMin: 257, holeMax: 261, start: 63, base: 205, codes: [4, 6, 8, 10, 12, 14, 16] }
];
const MODEL = [];
for (const dia of DIAS) {
  let previous = null;
  for (const code of dia.codes) {
    // The maximum grip is the dash code in sixteenths, printed to 3 decimals
    // (0.1875 prints 0.187, 0.3125 prints 0.312); the length is the diameter's
    // base plus 1/16 in per code, printed to 3 decimals (0.1875 prints 0.188),
    // and the 1/4 in chart prints its lengths as a 0.040 in pair.
    const max = Math.floor(code * 1000 / 16);
    const min = previous === null ? dia.start : previous + 1;
    const len = Math.floor(dia.base + code * 62.5 + 0.5);
    MODEL.push({ no: String(dia.code) + String(code), code: dia.code, len, len2: dia.code === 8 ? len + 40 : 0, min, max });
    previous = max;
  }
}
const diaByCode = (code) => DIAS.find((d) => d.code === code);
const diaByFrac = (frac) => DIAS.find((d) => d.frac === frac);
const modelByNo = (no) => MODEL.find((r) => r.no === no);

const dias = plain(C.DIAS);
assert.equal(dias.length, 5, 'five diameters');
dias.forEach((row, index) => {
  const want = DIAS[index];
  assert.deepEqual(
    [row.code, row.frac, row.mm, row.drill, row.holeMin, row.holeMax],
    [want.code, want.frac, want.mm, want.drill, want.holeMin, want.holeMax],
    'diameter row ' + want.frac
  );
  assert.ok(row.holeMax > row.holeMin, 'hole range spans: ' + want.frac);
});
const rivets = plain(C.RIVETS);
assert.equal(rivets.length, 31, '31 rivet lengths');
assert.equal(rivets.length, MODEL.length);
rivets.forEach((row, index) => {
  const want = MODEL[index];
  assert.deepEqual(row, want, 'rivet row ' + want.no);
  const text = String(row.no);
  assert.equal(Number(text[0]), row.code, 'rivet number starts with the diameter code: ' + text);
  assert.equal(Number(text.slice(1)), Math.round(row.max * 16 / 1000), 'rivet number ends with the grip in sixteenths: ' + text);
  assert.ok(row.len > 0 && (row.len2 === 0 || row.len2 > row.len), 'length present: ' + text);
  assert.ok(row.max > row.min, 'grip range spans: ' + text);
});
// Per diameter the rows are contiguous and ascend, so one rivet covers a grip.
for (const dia of DIAS) {
  const rows = rivets.filter((r) => r.code === dia.code);
  assert.equal(rows[0].min, dia.start, 'chart starts at ' + dia.start + ' for ' + dia.frac);
  for (let i = 1; i < rows.length; i += 1) {
    assert.equal(rows[i].min, rows[i - 1].max + 1, 'contiguous ' + dia.frac + ' row ' + rows[i].no);
    assert.ok(rows[i].len > rows[i - 1].len, 'lengths ascend ' + dia.frac + ' row ' + rows[i].no);
  }
}
assert.equal(new Set(rivets.map((r) => r.no)).size, 31, 'rivet numbers unique');
assert.equal(rivets.filter((r) => r.len2).length, 7, 'the 1/4 in chart prints paired lengths');
assert.equal(Math.min(...rivets.map((r) => r.min)), 32);
assert.equal(Math.max(...rivets.map((r) => r.max)), 1000);
assert.equal(Math.max(...rivets.map((r) => Number(r.no))), 816);

// ---- Independent reference model for the formatted result.
const mm1 = (mils) => (Math.floor(mils * 0.254 + 0.5) / 10).toFixed(1);
const mm2 = (mils) => (Math.floor(mils * 2.54 + 0.5) / 100).toFixed(2);
const in3 = (mils) => (mils / 1000).toFixed(3);
const mRange = (lo, hi, units) => units === 'mm' ? mm1(lo) + ' - ' + mm1(hi) + ' mm' : in3(lo) + ' - ' + in3(hi) + ' in';
const mHole = (dia, units) => units === 'mm' ? mm2(dia.holeMin) + ' - ' + mm2(dia.holeMax) + ' mm' : in3(dia.holeMin) + ' - ' + in3(dia.holeMax) + ' in';
const mLength = (r, units) => {
  if (r.len2) return units === 'mm' ? mm1(r.len) + '/' + mm1(r.len2) + ' mm' : in3(r.len) + '/' + in3(r.len2) + ' in';
  return units === 'mm' ? mm1(r.len) + ' mm' : in3(r.len) + ' in';
};
const mGrip = (value, scale, units) => {
  if (units === 'mm') {
    const text = value / 100000;
    return (Number.isInteger(text) ? String(text) : text.toFixed(5).replace(/0+$/, '').replace(/\.$/, '')) + ' mm';
  }
  const v = value / 10000;
  return v.toFixed(value % 10 === 0 ? 3 : 4) + ' in';
};
const mRows = (r, dia, gripText, units) => {
  const rows = [];
  if (gripText !== null) rows.push(['Measured grip', gripText]);
  rows.push(['Rivet number', r.no]);
  rows.push(['Rivet diameter', dia.frac + ' in (' + dia.mm + ' mm)']);
  rows.push(['Drill bit', dia.drill]);
  rows.push(['Hole size', mHole(dia, units)]);
  rows.push(['Grip range', mRange(r.min, r.max, units)]);
  rows.push(['Rivet length', mLength(r, units)]);
  return rows;
};
const mSub = (r, dia, units) => dia.frac + ' in (' + dia.mm + ' mm) blind rivet - drill ' + dia.drill + ' - grip ' + mRange(r.min, r.max, units);
const mValue = (mils, units) => units === 'mm' ? mm2(mils) + ' mm' : in3(mils) + ' in';
const mCover = (value, units, dia) => MODEL.filter((r) => {
  if (dia && r.code !== dia.code) return false;
  const low = units === 'mm' ? r.min * 2540 : r.min * 10;
  const high = units === 'mm' ? r.max * 2540 : r.max * 10;
  return value >= low && value <= high;
});
const mNeighbours = (value, units, dia) => {
  const scale = units === 'mm' ? 2540 : 10;
  let below = null;
  let above = null;
  for (const r of MODEL) {
    if (dia && r.code !== dia.code) continue;
    if (r.max * scale < value && (below === null || r.max > below.max)) below = r;
    if (r.min * scale > value && (above === null || r.min < above.min)) above = r;
  }
  return { below, above };
};
function modelResult(mode, units, value, diaFrac, gripText) {
  if (mode === 'number') {
    const r = modelByNo(value);
    const dia = diaByCode(r.code);
    return {
      big: 'Rivet ' + r.no, sub: mSub(r, dia, units), rows: mRows(r, dia, null, units), match: 'number',
      rivet: r.no, diameter: dia.frac, drill: dia.drill, count: 1, hits: [r.no], chartDia: dia.frac
    };
  }
  const dia = diaFrac === 'any' ? null : diaByFrac(diaFrac);
  const hits = mCover(value, units, dia);
  if (dia) {
    if (hits.length === 1) {
      const r = hits[0];
      return {
        big: 'Rivet ' + r.no, sub: mSub(r, dia, units), rows: mRows(r, dia, gripText, units), match: 'one',
        rivet: r.no, diameter: dia.frac, drill: dia.drill, count: 1, hits: [r.no], chartDia: dia.frac
      };
    }
    const near = mNeighbours(value, units, dia);
    if (near.below && near.above) {
      const rows = mRows(near.above, dia, gripText, units);
      rows.splice(1, 0, [
        'Between rivets',
        '#' + near.below.no + ' (up to ' + mValue(near.below.max, units) + ') and #' + near.above.no + ' (from ' + mValue(near.above.min, units) + ')'
      ]);
      return {
        big: 'Rivet ' + near.above.no,
        sub: 'grip falls between rivet ' + near.below.no + ' (up to ' + mValue(near.below.max, units) + ') and rivet ' + near.above.no + ' (from ' + mValue(near.above.min, units) + ') - use the longer rivet',
        rows, match: 'gap', rivet: near.above.no, diameter: dia.frac, drill: dia.drill, count: 1, hits: [near.above.no], chartDia: dia.frac
      };
    }
    const rows = MODEL.filter((r) => r.code === dia.code);
    const span = [rows[0].min, rows[rows.length - 1].max];
    const others = mCover(value, units, null).map((r) => diaByCode(r.code).frac + ' #' + r.no);
    return {
      big: 'No ' + dia.frac + ' rivet', sub: 'no ' + dia.frac + ' in rivet covers a ' + gripText + ' grip',
      rows: [[dia.frac + ' in rivets cover', mRange(span[0], span[1], units)], ['Rivets that do cover this grip', others.join(', ')]],
      match: 'none', rivet: null, diameter: dia.frac, drill: null, count: 0, hits: [], chartDia: dia.frac
    };
  }
  if (hits.length === 0) {
    const gapHits = [];
    for (const d of DIAS) {
      const near = mNeighbours(value, units, d);
      if (near.below && near.above) gapHits.push(near.above);
    }
    return {
      big: gapHits.length + ' rivets fit',
      sub: 'the grip falls between printed grip bands - the next longer rivet is shown for each diameter',
      rows: [], match: 'gap', rivet: null, diameter: null, drill: null, count: gapHits.length,
      hits: gapHits.map((r) => r.no), chartDia: null
    };
  }
  const first = hits[0];
  const last = hits[hits.length - 1];
  return {
    big: hits.length + ' rivets fit',
    sub: 'one per diameter, from rivet ' + first.no + ' (' + diaByCode(first.code).frac + ' in) to rivet ' + last.no + ' (' + diaByCode(last.code).frac + ' in)',
    rows: [], match: 'any', rivet: null, diameter: null, drill: null, count: hits.length,
    hits: hits.map((r) => r.no), chartDia: null
  };
}

// ---- Fixed lookups and chart notes.
const def = run({ mode: 'grip', units: 'in', value: '0.135', diameter: '1/8' });
assert.equal(def.big, 'Rivet 43');
assert.equal(def.sub, '1/8 in (3.2 mm) blind rivet - drill #30 - grip 0.126 - 0.187 in');
assert.equal(def.rows.length, 7, 'measured grip plus six rivet rows');
assert.deepEqual(def.rows[0], ['Measured grip', '0.135 in']);
assert.deepEqual(def.rows[3], ['Drill bit', '#30']);
assert.deepEqual(def.rows[4], ['Hole size', '0.129 - 0.133 in']);
assert.equal(C.calculate({ mode: 'grip', units: 'in', value: '0.135', diameter: '1/8' }).chartTitle, '1/8 in blind rivets - lengths and grip ranges');
assert.equal(C.calculate({ mode: 'grip', units: 'in', value: '0.135', diameter: '1/8' }).chartNote, 'Rivet 43 covers a 0.135 in grip.');
const anyFive = C.calculate({ mode: 'grip', units: 'in', value: '0.135', diameter: 'any' });
assert.equal(anyFive.chartTitle, 'Rivets covering a 0.135 in grip');
assert.equal(anyFive.chartNote, 'One rivet per diameter, smallest first; choose a diameter for its full chart.');
assert.deepEqual(plain(anyFive.hits), ['34', '43', '53', '64', '84']);
const noneFive = C.calculate({ mode: 'grip', units: 'in', value: '0.032', diameter: '5/32' });
assert.equal(noneFive.chartTitle, '5/32 in blind rivets - lengths and grip ranges');
assert.match(noneFive.chartNote, /^No 5\/32 in rivet covers a 0\.032 in grip/);
assert.equal(C.calculate({ mode: 'number', units: 'in', value: '44' }).chartNote, 'Rivet 44 is marked in the chart.');
assert.equal(C.calculate({ mode: 'number', units: 'in', value: '44' }).rows.length, 6, 'a rivet number has no measured grip row');
assert.equal(run({ mode: 'grip', units: 'in', value: '0,135', diameter: '1/8' }).big, 'Rivet 43', 'comma decimal accepted');
assert.equal(run({ mode: 'grip', units: 'in', value: '.135', diameter: '1/8' }).big, 'Rivet 43', 'leading dot accepted');
// Grips inside the 0.001 in print gap take the next longer rivet.
const gap = run({ mode: 'grip', units: 'in', value: '0.2505', diameter: '1/8' });
assert.equal(gap.match, 'gap');
assert.equal(gap.big, 'Rivet 45');
assert.equal(gap.rivet, '45');
assert.equal(gap.sub, 'grip falls between rivet 44 (up to 0.250 in) and rivet 45 (from 0.251 in) - use the longer rivet');
assert.equal(gap.rows.length, 8, 'measured grip, between-rivets row and six rivet rows');
assert.deepEqual(gap.rows[0], ['Measured grip', '0.2505 in']);
assert.deepEqual(gap.rows[1], ['Between rivets', '#44 (up to 0.250 in) and #45 (from 0.251 in)']);
assert.deepEqual(gap.rows[2], ['Rivet number', '45']);
assert.deepEqual(gap.hits, ['45']);
assert.equal(C.calculate({ mode: 'grip', units: 'in', value: '0.2505', diameter: '1/8' }).chartNote, 'The grip falls between the printed 44 and 45 ranges; the longer rivet is marked.');
const gapMm = run({ mode: 'grip', units: 'mm', value: '6.353', diameter: '1/8' });
assert.equal(gapMm.match, 'gap');
assert.equal(gapMm.rivet, '45');
assert.equal(gapMm.sub, 'grip falls between rivet 44 (up to 6.35 mm) and rivet 45 (from 6.38 mm) - use the longer rivet');
assert.deepEqual(gapMm.rows[0], ['Measured grip', '6.353 mm']);
assert.deepEqual(gapMm.rows[1], ['Between rivets', '#44 (up to 6.35 mm) and #45 (from 6.38 mm)']);
const gapAny = run({ mode: 'grip', units: 'in', value: '0.2505', diameter: 'any' });
assert.equal(gapAny.match, 'gap');
assert.equal(gapAny.big, '5 rivets fit');
assert.deepEqual(gapAny.hits, ['36', '45', '56', '66', '86']);
assert.equal(gapAny.rows.length, 0);
assert.equal(C.calculate({ mode: 'grip', units: 'in', value: '0.2505', diameter: 'any' }).chartTitle, 'Next longer rivets for a 0.2505 in grip');
assert.equal(run({ mode: 'grip', units: 'in', value: '0.5005', diameter: '3/16' }).rivet, '610');

// ---- Every grip in the chart, every diameter, against the model.
for (let mils = 32; mils <= 1000; mils += 1) {
  const text = (mils / 1000).toFixed(3);
  for (const frac of ['3/32', '1/8', '5/32', '3/16', '1/4', 'any']) {
    const got = runCore({ mode: 'grip', units: 'in', value: text, diameter: frac });
    const want = modelResult('grip', 'in', mils * 10, frac, text + ' in');
    assert.deepEqual(got, want, 'inch grip ' + text + ' ' + frac);
  }
}
// Metric sweeps: 0.01 mm steps across the accepted range, and every boundary
// rounded up to the next 0.001 mm, plus the exact 0.813 mm start.
const metricGrips = [];
for (let mm = 0.813; mm <= 25.4 + 1e-9; mm += 0.01) metricGrips.push(Math.round(mm * 1000));
for (const r of MODEL) {
  for (const edge of [r.min, r.max, r.min - 1, r.max + 1]) {
    if (edge < 32 || edge > 1000) continue;
    const mmStart = Math.ceil(edge * 25.4) / 1000;
    metricGrips.push(Math.round(mmStart * 1000));
    metricGrips.push(Math.round((Math.floor(edge * 25.4) / 1000) * 1000));
  }
}
const metricSeen = new Set();
for (const thousandths of metricGrips) {
  if (thousandths < 813 || thousandths > 25400) continue;
  if (metricSeen.has(thousandths)) continue;
  metricSeen.add(thousandths);
  const text = (thousandths / 1000).toFixed(3).replace(/0+$/, '').replace(/\.$/, '');
  const value5 = thousandths * 100;
  for (const frac of ['3/32', '1/8', '5/32', '3/16', '1/4', 'any']) {
    const got = runCore({ mode: 'grip', units: 'mm', value: text, diameter: frac });
    const want = modelResult('grip', 'mm', value5, frac, mGrip(value5, 2540, 'mm'));
    assert.deepEqual(got, want, 'metric grip ' + text + ' ' + frac);
  }
}
// Every rivet number, in both unit systems, and the boundary round trips.
for (const r of MODEL) {
  const dia = diaByCode(r.code);
  for (const units of ['in', 'mm']) {
    assert.deepEqual(runCore({ mode: 'number', units, value: r.no }), modelResult('number', units, r.no, null, null), 'rivet number ' + r.no + ' ' + units);
  }
  const rowSpan = MODEL.filter((m) => m.code === r.code);
  const firstOfDia = rowSpan[0];
  const lastOfDia = rowSpan[rowSpan.length - 1];
  const cases = [[r.min, r.no], [r.max, r.no], [Math.floor((r.min + r.max) / 2), r.no]];
  if (r.no !== firstOfDia.no) cases.push([r.min - 1, null]);
  if (r.no !== lastOfDia.no) cases.push([r.max + 1, null]);
  for (const [mils, no] of cases) {
    const got = run({ mode: 'grip', units: 'in', value: (mils / 1000).toFixed(3), diameter: dia.frac });
    if (no) {
      assert.equal(got.rivet, no, 'round trip ' + r.no + ' at ' + mils);
    } else {
      assert.notEqual(got.rivet, null, 'the neighbouring grip still finds a rivet for ' + dia.frac);
      assert.notEqual(got.rivet, r.no, 'the neighbouring grip moves off rivet ' + r.no);
    }
  }
}
// A grip one thousandth outside a diameter's span is not covered by it.
assert.equal(run({ mode: 'grip', units: 'in', value: '0.376', diameter: '3/32' }).rivet, null);
assert.equal(run({ mode: 'grip', units: 'in', value: '0.062', diameter: '5/32' }).rivet, null);
assert.equal(run({ mode: 'grip', units: 'in', value: '0.626', diameter: '1/8' }).rivet, null);
assert.equal(run({ mode: 'grip', units: 'in', value: '0.625', diameter: '1/8' }).rivet, '410');
// Metric boundary edges: 0.032 in = 0.8128 mm (just below 0.813 is refused by
// the parser) and 1.000 in = 25.4 mm exactly.
assert.equal(run({ mode: 'grip', units: 'mm', value: '25.4', diameter: '1/4' }).rivet, '816');
assert.equal(run({ mode: 'grip', units: 'mm', value: '0.813', diameter: '3/32' }).rivet, '32');

// ---- Refusals.
assert.equal(failure({ mode: 'grip', units: 'in', value: '', diameter: '1/8' }), 'Enter the grip thickness in inches, such as 0.135.');
assert.equal(failure({ mode: 'grip', units: 'in', value: 'abc', diameter: '1/8' }), 'Enter the grip thickness in inches, such as 0.135.');
assert.equal(failure({ mode: 'grip', units: 'in', value: '-0.5', diameter: '1/8' }), 'Enter the grip thickness in inches, such as 0.135.');
assert.equal(failure({ mode: 'grip', units: 'in', value: '0.12345', diameter: '1/8' }), 'Enter the grip to at most four decimals.');
assert.equal(failure({ mode: 'grip', units: 'in', value: '0.031', diameter: '1/8' }), 'Enter a grip between 0.032 and 1.000 in (0.813 to 25.4 mm).');
assert.equal(failure({ mode: 'grip', units: 'in', value: '1.001', diameter: '1/8' }), 'Enter a grip between 0.032 and 1.000 in (0.813 to 25.4 mm).');
assert.equal(failure({ mode: 'grip', units: 'in', value: '2', diameter: '1/8' }), 'Enter a grip between 0.032 and 1.000 in (0.813 to 25.4 mm).');
assert.equal(failure({ mode: 'grip', units: 'mm', value: '', diameter: '1/8' }), 'Enter the grip thickness in millimetres, such as 3.4.');
assert.equal(failure({ mode: 'grip', units: 'mm', value: 'abc', diameter: '1/8' }), 'Enter the grip thickness in millimetres, such as 3.4.');
assert.equal(failure({ mode: 'grip', units: 'mm', value: '3.4567', diameter: '1/8' }), 'Enter the grip to at most three decimals.');
assert.equal(failure({ mode: 'grip', units: 'mm', value: '0.812', diameter: '1/8' }), 'Enter a grip between 0.813 and 25.4 mm (0.032 to 1.000 in).');
assert.equal(failure({ mode: 'grip', units: 'mm', value: '25.5', diameter: '1/8' }), 'Enter a grip between 0.813 and 25.4 mm (0.032 to 1.000 in).');
assert.equal(failure({ mode: 'grip', units: 'in', value: '0.135', diameter: '1/2' }), 'Choose any diameter or a chart size from 3/32 to 1/4 in.');
assert.equal(failure({ mode: 'grip', units: 'in', value: '0.135', diameter: 'M10' }), 'Choose any diameter or a chart size from 3/32 to 1/4 in.');
assert.equal(failure({ mode: 'number', units: 'in', value: '47' }), '47 is not a rivet number in the chart. Nearest numbers: 46 and 48.');
assert.equal(failure({ mode: 'number', units: 'in', value: '20' }), '20 is below the chart, which starts at rivet 32.');
assert.equal(failure({ mode: 'number', units: 'in', value: '900' }), '900 is above the chart, which ends at rivet 816.');
assert.equal(failure({ mode: 'number', units: 'in', value: '4A' }), 'Enter a rivet number from the chart, such as 44.');
assert.equal(failure({ mode: 'number', units: 'in', value: '4' }), 'Enter a rivet number from the chart, such as 44.');
assert.equal(failure({ mode: 'number', units: 'in', value: '' }), 'Enter a rivet number from the chart, such as 44.');
assert.equal(failure({ mode: 'number', units: 'in', value: '044' }), '044 is not a rivet number in the chart. Nearest numbers: 43 and 45.');
assert.equal(failure({ mode: 'grip', units: 'ft', value: '0.1', diameter: '1/8' }), 'Choose inches or millimetres.');
assert.equal(failure({ mode: 'size', units: 'in', value: '0.1', diameter: '1/8' }), 'Choose grip thickness or rivet number.');
assert.equal(fieldOf({ mode: 'size', units: 'in', value: '0.1', diameter: '1/8' }), 'mode');
assert.equal(fieldOf({ mode: 'grip', units: 'ft', value: '0.1', diameter: '1/8' }), 'units');
assert.equal(fieldOf({ mode: 'grip', units: 'in', value: 'abc', diameter: '1/8' }), 'value');
assert.equal(fieldOf({ mode: 'grip', units: 'in', value: '0.135', diameter: '1/2' }), 'diameter');
assert.equal(fieldOf({ mode: 'number', units: 'in', value: '47' }), 'value');
assert.equal(failure({ mode: 'grip', units: 'in', value: '0.135', diameter: '1/8' }), null, 'the default lookup is valid');

// ---- The catalog record.
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record exists');
assert.equal(record.name, 'Blind Rivet Size & Grip Selector');
assert.equal(record.category, 'Converters');
assert.equal(record.subcategory, 'Conversion');
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.equal(record.reviewedAt, null);
assert.equal(record.listed, true);
assert.equal(record.icon, '\u{1F529}');
assert.ok(record.method.length > 1200, 'method paragraph describes the chart and rules');
assert.match(record.method, /rivet 44 is a 1\/8 in rivet/);
assert.match(record.method, /0\.001 in = 0\.0254 mm/);
assert.match(record.method, /#41 \(0\.096 in\)/);
assert.match(record.method, /0\.455\/0\.495/);
assert.match(record.method, /0\.097 - 0\.100 in/);
assert.match(record.method, /0\.2505 in between rivet 44's 0\.250 in and rivet 45's 0\.251 in/);
assert.match(record.method, /answered with the next longer rivet/);
assert.ok(record.guidance.length < 520, 'guidance is a short banner');
assert.equal(record.sources.length, 3);
for (const source of record.sources) {
  assert.ok(/^https:\/\//.test(source.url), 'source URL is https');
  assert.ok(source.title.length > 60, 'source title is specific');
}
assert.ok(record.sources.some((source) => /Fastener Mart/.test(source.title) && /grip range chart/.test(source.title)), 'the rivet chart is cited');
assert.ok(record.sources.some((source) => /Machinist Central/.test(source.title) && /#30, #20, #11 and F/.test(source.title)), 'the drill chart is cited');
assert.ok(record.sources.some((source) => /MechCodex/.test(source.title) && /#40/.test(source.title)), 'the #40 3/32 drill listing is cited');
assert.equal(record.testCases.length, 43);
assert.equal(record.testCases.filter((test) => test.kind === 'golden').length, 10);
assert.equal(record.testCases.filter((test) => test.kind === 'boundary').length, 16);
assert.equal(record.testCases.filter((test) => test.kind === 'validation').length, 17);
assert.equal(new Set(record.tags).size, record.tags.length, 'tags are unique');
assert.equal(new Set(record.aliases).size, record.aliases.length, 'aliases are unique');
for (const tag of record.tags) assert.equal(tag, tag.toLowerCase(), 'tags are lowercase');
for (const tag of ['converters', 'rivet', 'blind-rivet', 'pop-rivet', 'rivet-size', 'grip-range', 'rivet-grip', 'rivet-number', 'drill-chart', 'hole-size']) {
  assert.ok(record.tags.includes(tag), 'tag present: ' + tag);
}
assert.equal(record.testCases.filter((test) => test.kind === 'validation').every((test) => test.expected.expectedField), true, 'every refusal names its field');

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
assert.equal(catalog.tools.length, 3157, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2895, 'public total');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Converters').length, 84, 'Converters count');

// ---- Replay every catalog case.
const KEYS = ['big', 'sub', 'rows', 'match', 'rivet', 'diameter', 'drill', 'count', 'hits', 'chartDia'];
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
assert.ok(requestedIds.length >= 12, 'the page looks up its controls and result panels');
for (const id of requestedIds) assert.ok(markupIds.has(id), 'script looks up a missing element id: ' + id);
assert.equal(new Set(requestedIds).size, requestedIds.length, 'no duplicate lookups');
for (const id of ['rivet-form', 'in-mode', 'in-units', 'in-value', 'value-label', 'value-hint', 'value-field', 'dia-field', 'dia-hint', 'mode-hint', 'err', 'run', 'big', 'sub', 'rows', 'chart-title', 'chart-note', 'chart-body']) {
  assert.ok(markupIds.has(id), 'the element exists: ' + id);
}
assert.equal(new Set([...markupIds]).size, markupIds.size, 'markup ids are unique');
assert.ok(/<label for="in-mode"/.test(html), 'the mode select has a visible label');
assert.ok(/<label for="in-units"/.test(html), 'the units select has a visible label');
assert.ok(/<label for="in-value"/.test(html), 'the value input has a visible label');
assert.ok(/<label for="in-dia"/.test(html), 'the diameter select has a visible label');
assert.ok(/<option value="grip" selected>Grip thickness<\/option>/.test(html), 'the grip lookup is the default');
assert.ok(/<option value="number">Rivet number<\/option>/.test(html), 'a rivet number lookup is offered');
assert.ok(/<option value="in" selected>Inches<\/option>/.test(html) && /<option value="mm">Millimetres<\/option>/.test(html), 'both unit choices present');
assert.ok(/<option value="any">Any diameter<\/option>/.test(html) && /<option value="1\/8" selected>1\/8 in<\/option>/.test(html), 'diameters offered with 1/8 as default');
assert.ok(/<input type="text" id="in-value" inputmode="decimal" autocomplete="off" value="0\.135"/.test(html), 'the input carries a worked default');
assert.ok(/aria-describedby="help value-hint"/.test(html), 'the input explains itself');
assert.ok(/aria-live="polite"/.test(html), 'results are announced');
assert.ok(/role="alert"/.test(html), 'errors are announced');
assert.ok(/\/assets\/style\.css/.test(html), 'shared stylesheet');
assert.ok(/\/assets\/theme-init\.js/.test(html) && /\/assets\/app\.js/.test(html), 'shared scripts');
assert.ok(/<main>/.test(html) && /<h1>/.test(html), 'landmark and heading');
assert.ok(/min-height:44px/.test(html), 'controls keep a touch-sized target');
assert.ok(/focus-visible/.test(html), 'keyboard focus is visible');
assert.ok(/setAttribute\("aria-invalid"/.test(html), 'invalid input is marked');
assert.ok(/<form id="rivet-form" novalidate>/.test(html), 'the page submits as a form');
assert.ok(/<button type="submit" id="run">Find rivet<\/button>/.test(html), 'an explicit action button exists');
assert.ok(/addEventListener\("submit"/.test(html), 'form submission is handled');
assert.ok(/addEventListener\("input"/.test(html) && /addEventListener\("change"/.test(html), 'edits re-render');
assert.ok(/key\.textContent = label/.test(html), 'labels are written as text, not markup');
assert.ok(/val\.textContent = value/.test(html), 'values are written as text, not markup');
assert.ok(/td\.setAttribute\("data-label", labels\[j\]\)/.test(html), 'stacked cells carry their column label');
assert.ok(/<table class="chart" aria-labelledby="chart-title">/.test(html), 'the chart table is described by its heading');
assert.ok(/id="chart-body"/.test(html) && /buildChart\(result\)/.test(html), 'the chart body is filled');
assert.ok(/tr\.className = "hit"/.test(html), 'the matching chart row is marked');
assert.ok(/diaField\.classList\.add\("off"\)/.test(html), 'the diameter field hides for a rivet number');
assert.ok(/#40 \(0\.098 in\)/.test(html) && /#41 \(0\.096 in\)/.test(html), 'the page explains the 3/32 drill print');
assert.ok(/0\.455\/0\.495/.test(html), 'the page explains the paired 1/4 in lengths');
assert.ok(/grip between two bands[^<]*takes the next longer rivet/.test(html), 'the page explains the print gap rule');
assert.ok(!/innerHTML/.test(html), 'no markup is assembled from values');
assert.ok(!/fetch\s*\(|XMLHttpRequest|localStorage|sessionStorage|indexedDB|sendBeacon|new Function|eval\s*\(/.test(html),
  'no network, storage or dynamic evaluation');
assert.ok(!/https?:\/\//.test(html), 'no external URLs');
assert.ok(!/<img\b|<iframe\b|@import/.test(html), 'no foreign assets');
assert.ok(!/class="back"|&larr;/.test(html), 'the shell owns the back link');
assert.ok(!/[^\x00-\x7F]/.test(html), 'the page source stays ASCII');

console.log('blind rivet size selector: 31 chart rows, every grip swept, 43 catalog cases pass');
