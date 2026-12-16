/* Differential levelling level book: the height-of-instrument reduction, the two arithmetic
   checks, the FGCS tolerance, a seeded sweep against a rise-and-fall oracle, and the catalog. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'differential-leveling-level-book';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* level-book-core:start */';
const endMarker = '/* level-book-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(core), 'the core stays free of DOM access');
const C = vm.runInThisContext('(function(){\n' + core + '\nreturn LevelBook;\n})', { filename: 'level-book-core.js' })();
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record exists');

const M_PER_FT = 0.3048;
const KM_PER_MI = 1.609344;
const LOOP = { '1-1': 4, '1-2': 5, '2-1': 6, '2-2': 8, '3': 12 };
const SECTION = { '1-1': 3, '1-2': 4, '2-1': 6, '2-2': 8, '3': 12 };

const zeroish = (value) => (Math.abs(value) < 1e-9 ? 0 : value);

const round6 = (value) => {
  const out = Number(value.toPrecision(6));
  return out === 0 ? 0 : out;
};

/* The oracle chains each reduced level from the difference between successive staff readings
   (the rise and fall method) and never subtracts from a height of instrument, so a mistake in the
   page's HI bookkeeping cannot hide in both. */
const oracle = (input) => {
  const scale = input.units === 'us' ? M_PER_FT : 1;
  const startM = Number(input.start) * scale;
  const closeM = String(input.close ?? '').trim() === '' ? null : Number(input.close) * scale;
  const runIn = String(input.run ?? '').trim() === '' ? null : Number(input.run);
  const runKm = runIn === null ? null : (input.units === 'us' ? runIn * KM_PER_MI : runIn);
  let chain = startM;
  let carry = null;
  let rises = 0;
  let falls = 0;
  let sumBs = 0;
  let sumFs = 0;
  let sumIs = 0;
  let setups = 0;
  let points = 0;
  let sights = 0;
  const heights = [];
  const levels = [];
  for (let index = 0; index < input.rows.length; index += 1) {
    const row = input.rows[index];
    const bs = String(row.bs ?? '').trim() === '' ? null : Number(row.bs) * scale;
    const is = String(row.is ?? '').trim() === '' ? null : Number(row.is) * scale;
    const fs = String(row.fs ?? '').trim() === '' ? null : Number(row.fs) * scale;
    const sight = fs !== null ? fs : is;
    if (sight !== null) {
      sights += 1;
      heights[heights.length - 1].count += 1;
      if (fs !== null) sumFs += fs; else sumIs += is;
      if (carry !== null) {
        const step = carry - sight;
        if (step > 0) rises += step; else falls -= step;
        chain += step;
      }
      carry = sight;
    }
    if (bs !== null) {
      if (index === 0) chain = startM;
      setups += 1;
      heights.push({ hi: chain + bs, count: 0 });
      sumBs += bs;
      carry = bs;
    }
    if (bs !== null && fs !== null) points += 1;
    levels.push(chain);
  }
  const last = levels[levels.length - 1];
  const check = (sumBs - sumFs) - (last - startM);
  let fullLeft = 0;
  for (const height of heights) fullLeft += height.hi * height.count;
  const full = fullLeft - (sumIs + sumFs) - levels.slice(1).reduce((total, value) => total + value, 0);
  const closure = closeM === null ? null : last - closeM;
  const allow = runKm === null ? null : (input.basis === 'loop' ? LOOP : SECTION)[input.order] * Math.sqrt(runKm);
  const ratio = closure === null || allow === null ? null : Math.abs(closure) * 1000 / allow;
  return {
    units: input.units,
    order: input.order,
    basis: input.basis,
    start: round6(startM / scale),
    setups,
    changePoints: points,
    sights,
    sumBs: round6(sumBs / scale),
    sumFs: round6(sumFs / scale),
    bsMinusFs: round6((sumBs - sumFs) / scale),
    lastRl: round6(last / scale),
    lastMinusFirst: round6((last - startM) / scale),
    checkResidual: round6(Math.abs(check) < 1e-9 ? 0 : check / scale),
    checkPass: Math.abs(check) <= 1e-6,
    fullResidual: round6(Math.abs(full) < 1e-9 ? 0 : full / scale),
    fullPass: Math.abs(full) <= 1e-6,
    riseTotal: round6(rises / scale),
    fallTotal: round6(falls / scale),
    riseMinusFall: round6(zeroish((rises - falls) / scale)),
    closure: closure === null ? null : round6(zeroish(closure / scale)),
    closureMm: closure === null ? null : round6(zeroish(closure * 1000)),
    allowMm: allow === null ? null : round6(allow),
    ratio: ratio === null ? null : round6(ratio),
    verdict: ratio === null ? 'unknown' : (ratio <= 1 ? 'pass' : 'fail'),
    correction: closure === null || setups === 0 ? null : round6(-closure / setups / scale),
    rls: levels.map((value) => round6(value / scale))
  };
};

const close = (got, want, label) => {
  if (want === null) {
    assert.equal(got, null, label);
    return;
  }
  if (typeof want === 'number') {
    const scale = Math.max(Math.abs(want), 1e-6);
    assert.ok(Math.abs(got - want) <= scale * 2e-5, label + ': ' + got + ' vs ' + want);
    return;
  }
  assert.equal(got, want, label);
};

const book = (rows) => rows.map((row) => ({ point: row[0], bs: row[1], is: row[2], fs: row[3] }));

/* ---- Published anchors. The reduced levels come from three worked examples in the sources. */
const engineeringCivil = C.compute({
  units: 'metric', order: '3', basis: 'loop', start: '100.000', close: '', run: '',
  rows: book([['BM', '1.285', '', ''], ['A', '', '0.422', ''], ['B', '', '0.982', ''], ['C', '', '0.650', ''],
    ['D', '0.884', '', '0.325'], ['E', '', '1.793', ''], ['F', '', '1.700', ''], ['G', '', '', '0.500']])
});
assert.deepStrictEqual(engineeringCivil.rows.map((row) => row.rl),
  [100, 100.863, 100.303, 100.635, 100.96, 100.051, 100.144, 101.344], 'the printed book reduces point by point');
assert.equal(engineeringCivil.sumBs, 2.169, 'sum of backsights');
assert.equal(engineeringCivil.sumFs, 0.825, 'sum of foresights');
assert.equal(engineeringCivil.bsMinusFs, 1.344, 'the booking check is the printed 1.344');
assert.equal(engineeringCivil.setups, 2, 'one change of instrument');
assert.equal(engineeringCivil.changePoints, 1, 'one change point');
assert.equal(engineeringCivil.sights, 7, 'seven sights');
assert.ok(engineeringCivil.checkPass && engineeringCivil.fullPass, 'both checks pass on the printed book');
assert.equal(engineeringCivil.rows[0].note, 'Starting benchmark');
assert.equal(engineeringCivil.rows[4].note, 'Change point');
assert.equal(engineeringCivil.rows[1].note, 'Intermediate sight');
assert.equal(engineeringCivil.rows[7].note, 'Foresight');

const civilToday = C.compute({
  units: 'metric', order: '3', basis: 'loop', start: '100.000', close: '99.215', run: '0.5',
  rows: book([['BM', '1.525', '', ''], ['A', '', '1.835', ''], ['B', '', '2.105', ''],
    ['TP1', '1.380', '', '2.450'], ['C', '', '0.985', ''], ['D', '', '', '1.240']])
});
assert.deepStrictEqual(civilToday.rows.map((row) => row.rl),
  [100, 99.69, 99.42, 99.075, 99.47, 99.215], 'the second printed book reduces to 99.215 m');
assert.equal(civilToday.closureMm, 0, 'and it closes exactly on its benchmark');
assert.equal(civilToday.verdict, 'pass', 'an exact close is inside any tolerance');
assert.equal(civilToday.ratio, 0);

const thirteen = C.compute({
  units: 'metric', order: '2-1', basis: 'loop', start: '150.000', close: '148.925', run: '1.2',
  rows: book([['BM', '1.525', '', ''], ['12+000', '', '1.840', ''], ['', '', '1.655', ''], ['', '', '1.520', ''],
    ['', '', '1.705', ''], ['', '', '1.950', ''], ['12+025', '', '2.410', ''], ['', '', '2.215', ''],
    ['TP', '0.985', '', '2.080'], ['', '', '1.170', ''], ['', '', '1.390', ''], ['12+050', '', '1.620', ''],
    ['', '', '1.445', ''], ['', '', '', '1.505']])
});
assert.equal(thirteen.rows[13].rl, 148.925, 'the thirteen-row book lands on 148.925 m');
assert.equal(thirteen.rows[7].rl, 149.31, 'the intermediate sight after 2.215 reads 149.310');
assert.equal(thirteen.setups, 2);
assert.equal(thirteen.changePoints, 1);
assert.ok(thirteen.checkPass && thirteen.fullPass);

/* ---- The tolerance table: FGCS constants times the square root of the length. */
const thirdOrder = C.compute({
  units: 'metric', order: '3', basis: 'loop', start: '10.000', close: '10.000', run: '1',
  rows: book([['BM', '1.500', '', ''], ['A', '', '', '1.500']])
});
assert.ok(Math.abs(thirdOrder.allowMm - 12) < 1e-9, 'third order allows 12 mm over one kilometre');
const firstOrder = C.compute({
  units: 'metric', order: '1-1', basis: 'loop', start: '10.000', close: '10.000', run: '4',
  rows: book([['BM', '1.500', '', ''], ['A', '', '', '1.500']])
});
assert.ok(Math.abs(firstOrder.allowMm - 8) < 1e-9, 'first order class I allows 4 mm per root kilometre');
const sectionThird = C.compute({
  units: 'metric', order: '3', basis: 'section', start: '10.000', close: '10.000', run: '2.25',
  rows: book([['BM', '1.500', '', ''], ['A', '', '', '1.500']])
});
assert.ok(Math.abs(sectionThird.allowMm - 18) < 1e-9, 'a third-order section allows 12 mm per root kilometre');
const usMile = C.compute({
  units: 'us', order: '3', basis: 'loop', start: '10.000', close: '10.000', run: '1',
  rows: book([['BM', '5.000', '', ''], ['A', '', '', '5.000']])
});
assert.ok(Math.abs(usMile.allowMm - 12 * Math.sqrt(KM_PER_MI)) < 1e-4, 'one mile is 1.609344 km of run');
assert.ok(Math.abs(usMile.allowDisplay - usMile.allowMm / 304.8) < 1e-6, 'the feet allowance converts from millimetres');
assert.ok(Math.abs(usMile.allowDisplay - 0.05) < 1e-3, 'a third-order mile is the customary 0.05 ft');

/* A misclosure at, just inside and just outside the allowance. */
const boundaryBook = (closureM) => C.compute({
  units: 'metric', order: '3', basis: 'loop', start: '10.000', close: String(11 - closureM), run: '0.25',
  rows: book([['BM', '1.500', '', ''], ['A', '', '', '0.500']])
});
assert.equal(boundaryBook(0.006).verdict, 'pass', '6 mm inside the 6 mm allowance over 0.25 km');
assert.equal(boundaryBook(0.0061).verdict, 'fail', '6.1 mm is outside it');
assert.equal(boundaryBook(0).verdict, 'pass', 'an exact close passes');
const noRun = C.compute({
  units: 'metric', order: '3', basis: 'loop', start: '10.000', close: '11.000', run: '',
  rows: book([['BM', '1.500', '', ''], ['A', '', '', '0.500']])
});
assert.equal(noRun.verdict, 'unknown', 'a closure without a run length is not judged');
assert.equal(noRun.allowMm, null);
assert.equal(noRun.ratio, null);
assert.equal(noRun.closureMm, 0, 'but the misclosure is still reported');
const noClose = C.compute({
  units: 'metric', order: '3', basis: 'loop', start: '10.000', close: '', run: '1',
  rows: book([['BM', '1.500', '', ''], ['A', '', '', '0.500']])
});
assert.equal(noClose.closure, null);
assert.equal(noClose.verdict, 'unknown');
assert.equal(noClose.correction, null);

/* ---- The correction per setup divides the misclosure equally over the setups. */
const threeSetups = C.compute({
  units: 'metric', order: '3', basis: 'loop', start: '10.000', close: '10.397', run: '1',
  rows: book([['BM', '1.500', '', ''], ['A', '', '', '1.600'], ['TP1', '1.200', '', '1.100'],
    ['B', '', '', '1.300'], ['TP2', '1.700', '', '1.400'], ['C', '', '', '1.500']])
});
assert.equal(threeSetups.setups, 3, 'three setups');
assert.equal(threeSetups.changePoints, 2, 'two change points');
assert.ok(Math.abs(threeSetups.correction + threeSetups.closure / 3) < 1e-6, 'the correction is the closure over the setups');

/* ---- 300 seeded books against the rise-and-fall oracle. */
let seed = 0x1f2e3d4c;
const random = () => {
  seed ^= seed << 13; seed >>>= 0;
  seed ^= seed >>> 17;
  seed ^= seed << 5; seed >>>= 0;
  return seed / 4294967296;
};
const pick = (list) => list[Math.floor(random() * list.length)];
const roundTo = (value, places) => String(Math.round(value * 10 ** places) / 10 ** places);
const reading = (base) => {
  const value = base + (random() - 0.5) * 1.7;
  return value > 0.05 ? value : 0.05 + random();
};
const FIELDS = ['units', 'order', 'basis', 'start', 'setups', 'changePoints', 'sights', 'sumBs', 'sumFs',
  'bsMinusFs', 'lastRl', 'lastMinusFirst', 'checkResidual', 'checkPass', 'fullResidual', 'fullPass',
  'riseTotal', 'fallTotal', 'riseMinusFall', 'closure', 'closureMm', 'allowMm', 'ratio', 'verdict', 'correction'];
let batches = 0;
for (let n = 0; n < 300; n += 1) {
  const units = pick(['metric', 'us']);
  const scale = units === 'us' ? M_PER_FT : 1;
  const setups = 1 + Math.floor(random() * 4);
  let back = 0.6 + random() * 2.6;
  const rows = [['BM', roundTo(back, 3), '', '']];
  for (let setup = 0; setup < setups; setup += 1) {
    if (setup > 0) rows[rows.length - 1][1] = roundTo(back, 3);
    const count = 1 + Math.floor(random() * 4);
    for (let sight = 0; sight < count; sight += 1) rows.push(['S' + setup + '.' + sight, '', roundTo(reading(back), 3), '']);
    if (setup < setups - 1) {
      const turn = reading(back);
      rows[rows.length - 1][2] = '';
      rows[rows.length - 1][3] = roundTo(turn, 3);
      back = turn + 0.6 + random() * 0.8;
    } else {
      rows[rows.length - 1][2] = '';
      rows[rows.length - 1][3] = roundTo(reading(back), 3);
    }
  }
  const start = roundTo(50 + random() * 850 / scale, 3);
  const probe = oracle({
    units, order: '3', basis: 'loop', start, close: '', run: '',
    rows: book(rows)
  });
  const closeLevel = roundTo(probe.lastRl + (random() - 0.5) * 0.06 / scale, 3);
  const run = random() < 0.15 ? '' : roundTo(0.05 + random() * 6 / (units === 'us' ? KM_PER_MI : 1), 2);
  const order = pick(['1-1', '1-2', '2-1', '2-2', '3']);
  const basis = pick(['loop', 'section']);
  const input = { units, order, basis, start, close: closeLevel, run, rows: book(rows) };
  const got = C.compute(input);
  const want = oracle(input);
  for (const field of FIELDS) close(got[field], want[field], 'batch ' + n + ' ' + field);
  got.rows.forEach((row, index) => close(row.rl, want.rls[index], 'batch ' + n + ' row ' + (index + 1) + ' level'));
  // The identities the field book rests on.
  assert.ok(Math.abs((got.sumBs - got.sumFs) - (got.lastRl - got.start)) < Math.max(Math.abs(got.lastRl), 1) * 4e-5,
    'batch ' + n + ': backsights less foresights equals the change in level');
  assert.ok(Math.abs(got.riseMinusFall - got.lastMinusFirst) < Math.max(Math.abs(got.lastRl), 1) * 4e-5,
    'batch ' + n + ': rises less falls equals the same change');
  assert.ok(got.checkPass && got.fullPass, 'batch ' + n + ': both arithmetic checks hold');
  if (got.closure !== null){
    const metreScale = units === 'us' ? M_PER_FT : 1;
    assert.ok(Math.abs(got.closureMm - got.closure * metreScale * 1000) < 1e-3,
      'batch ' + n + ': the millimetre figure is the misclosure in metres');
  }
  batches += 1;
}

/* ---- The same run in feet is the same run: converting the book must not change the physics. */
const metricBook = {
  units: 'metric', order: '2-2', basis: 'loop', start: '220.000', close: '221.240', run: '0.9',
  rows: book([['BM', '1.400', '', ''], ['A', '', '1.100', ''], ['TP', '1.050', '', '2.050'],
    ['B', '', '1.300', ''], ['C', '', '', '0.960']])
};
const feetBook = {
  units: 'us', order: '2-2', basis: 'loop',
  start: roundTo(220 / M_PER_FT, 3), close: roundTo(221.24 / M_PER_FT, 3), run: roundTo(0.9 / KM_PER_MI, 3),
  rows: book([['BM', roundTo(1.4 / M_PER_FT, 3), '', ''], ['A', '', roundTo(1.1 / M_PER_FT, 3), ''],
    ['TP', roundTo(1.05 / M_PER_FT, 3), '', roundTo(2.05 / M_PER_FT, 3)],
    ['B', '', roundTo(1.3 / M_PER_FT, 3), ''], ['C', '', '', roundTo(0.96 / M_PER_FT, 3)]])
};
const metricResult = C.compute(metricBook);
const feetResult = C.compute(feetBook);
assert.ok(Math.abs(metricResult.lastRl - feetResult.lastRl * M_PER_FT) < 3e-3, 'the two books reduce to the same level');
assert.ok(Math.abs(metricResult.closureMm - feetResult.closureMm) < 1.5, 'and to the same misclosure in millimetres');
assert.ok(Math.abs(metricResult.allowMm - feetResult.allowMm) < 0.02, 'the allowance is the same run length');
assert.equal(feetResult.units, 'us');
assert.ok(Math.abs(feetResult.allowDisplay - feetResult.allowMm / 304.8) < 1e-5, 'the feet allowance is its own conversion');

/* ---- Catalog replay: every field of every case, including the refusals. */
let cases = 0;
let replayed = 0;
for (const testCase of record.testCases) {
  cases += 1;
  if (testCase.kind === 'validation') {
    assert.throws(() => C.compute(testCase.input), (error) => error.message === testCase.expectedError,
      testCase.name + ': ' + testCase.expectedError);
    replayed += 1;
    continue;
  }
  const result = C.compute(testCase.input);
  for (const [field, expected] of Object.entries(testCase.expected)) {
    if (field === 'rows'){
      assert.equal(result.rows.length, expected.length, testCase.name + ' row count');
      expected.forEach((row, index) => {
        for (const key of Object.keys(row)) {
          assert.deepStrictEqual(result.rows[index][key], row[key], testCase.name + ' row ' + (index + 1) + ' ' + key);
          replayed += 1;
        }
      });
      continue;
    }
    assert.deepStrictEqual(result[field], expected, testCase.name + ' ' + field);
    replayed += 1;
  }
}
assert.ok(cases >= 45, 'the catalog carries at least forty-five cases');

/* ---- Refusals the page must keep. */
const base = {
  units: 'metric', order: '3', basis: 'loop', start: '100.000', close: '99.700', run: '0.5',
  rows: book([['BM', '1.500', '', ''], ['A', '', '1.200', ''], ['D', '', '', '1.800']])
};
for (const [input, pattern] of [
  [{ ...base, units: 'imperial' }, /Choose metres or feet/],
  [{ ...base, order: '4' }, /Choose the FGCS order and class/],
  [{ ...base, basis: 'spur' }, /closed loop or a one-way section/],
  [{ ...base, start: 'one hundred' }, /Enter the starting benchmark level as a number/],
  [{ ...base, start: '1200000' }, /within 1,000 km of zero/],
  [{ ...base, close: 'BM 9' }, /Enter the closing benchmark level as a number/],
  [{ ...base, run: 'half a mile' }, /Enter the run length as a number/],
  [{ ...base, run: '0' }, /run length must be above zero/],
  [{ ...base, run: '11000' }, /10,000 km/],
  [{ ...base, rows: [] }, /Add at least one row/],
  [{ ...base, rows: book([['BM', '1.5o0', '', '']]) }, /Row 1: Enter a staff reading as a number/],
  [{ ...base, rows: book([['BM', '0', '', '']]) }, /Row 1: A staff reading must be above zero/],
  [{ ...base, rows: book([['BM', '1.500', '', ''], ['A', '', '1.100', '1.200']]) }, /Row 2 carries both/],
  [{ ...base, rows: book([['BM', '1.500', '', ''], ['A', '1.100', '1.200', '']]) }, /Row 2 pairs a backsight/],
  [{ ...base, rows: book([['BM', '', '1.500', '']]) }, /first row needs the backsight/],
  [{ ...base, rows: book([['BM', '1.500', '', '0.900']]) }, /Row 1 carries only the backsight/],
  [{ ...base, rows: book([['BM', '1.500', '', ''], ['A', '1.400', '', '']]) }, /no sight from that setup/],
  [{ ...base, rows: book([['BM', '1.500', '', ''], ['A', '', '', '']]) }, /Row 2 has no reading/]
]) {
  assert.throws(() => C.compute(input), pattern, JSON.stringify(pattern));
}
// A blank closing level or run length is not an error, and a label of forty characters is accepted.
assert.equal(C.compute({ ...base, close: '   ', run: '  ' }).closure, null);
assert.equal(C.compute({ ...base, rows: book([['x'.repeat(40), '1.500', '', '']]) }).rows[0].point, 'x'.repeat(40));

/* ---- Page contract: shared assets, labelled controls, no network. */
const markupIds = [...html.matchAll(/\sid="([^"]+)"/g)].map((match) => match[1]);
assert.equal(new Set(markupIds).size, markupIds.length, 'no duplicate element ids');
const requestedIds = [...html.matchAll(/getElementById\("([^"]+)"\)/g)].map((match) => match[1]);
assert.ok(requestedIds.length >= 15, 'the page looks up its controls');
for (const id of requestedIds) assert.ok(markupIds.includes(id), 'script looks up a missing element id: ' + id);
for (const id of ['units', 'start', 'close', 'run', 'order', 'basis']) {
  assert.ok(html.includes('<label for="' + id + '"'), 'control is labelled: ' + id);
  assert.ok(html.includes('aria-describedby="' + id + '-hint"'), 'control has a hint: ' + id);
}
assert.ok(html.includes('id="start" type="text" inputmode="decimal" value="150.000"'), 'the start level carries the default');
assert.ok(html.includes('id="close" type="text" inputmode="decimal" value="148.920"'), 'the closing level carries the default');
assert.ok(html.includes('id="run" type="text" inputmode="decimal" value="0.8"'), 'the run length carries the default');
assert.ok(/<option value="3" selected>/.test(html), 'third order is selected');
assert.ok(/<option value="loop" selected>/.test(html), 'the loop basis is selected');
assert.ok(/<tbody id="rows"><\/tbody>/.test(html), 'the book is rendered from the core defaults');
assert.equal(C.DEFAULTS.rows.length, 7, 'the default book has seven rows');
assert.ok(C.EXAMPLE.rows.length >= 6, 'the example book is a full run');
assert.ok(/\[hidden\]\{display:none!important\}/.test(html), 'the result panel hides against the panel rules');
assert.ok(/role="alert"/.test(html), 'errors are announced');
assert.ok(/aria-live="polite"/.test(html), 'results are announced');
assert.ok(/\/assets\/style\.css/.test(html), 'shared stylesheet');
assert.ok(/\/assets\/theme-init\.js/.test(html) && /\/assets\/app\.js/.test(html), 'shared scripts');
assert.ok(/<main>/.test(html) && /<h1>/.test(html), 'landmark and heading');
assert.ok(/min-height:44px/.test(html), 'controls keep a touch-sized target');
assert.ok(/min-height:40px/.test(html), 'the in-table controls keep a touch-sized target');
assert.ok(/focus-visible/.test(html), 'keyboard focus is visible');
assert.ok(/@media \(max-width:460px\)/.test(html), 'the layout collapses on narrow screens');
assert.ok(/overflow-wrap:anywhere/.test(html), 'long values wrap');
assert.ok(/name="vt:guidance"/.test(html), 'the page carries its own guidance');
assert.ok(/novalidate/.test(html), 'the form validates on its own terms');
assert.ok(/height of instrument/.test(html) && /change point/.test(html), 'the page names the method');
assert.ok(/sum of backsights/.test(html) && /rise and fall/.test(html), 'and its checks');
assert.ok(/FGCS/.test(html) && /square root/.test(html), 'and where the tolerance comes from');
assert.ok(/curvature and refraction/.test(html) && /least-squares/.test(html), 'the note names what it does not model');
assert.ok(!/fetch\s*\(|XMLHttpRequest|localStorage|sessionStorage|indexedDB|sendBeacon|new Function|eval\s*\(/.test(html),
  'no network, storage or dynamic evaluation');
assert.ok(!/https?:\/\//.test(html), 'no external URLs');
assert.ok(!/<img\b|<iframe\b|@import|<link[^>]+href="(?!\/assets\/style\.css)/.test(html), 'no foreign assets');
assert.ok(!/[^\x00-\x7F]/.test(html), 'the page source stays ASCII');
assert.ok(!/\son[a-z]+="/i.test(html), 'no inline event handlers');
assert.equal(record.sources.length, 3, 'the record cites the three fetched references');
assert.ok(record.sources.every((source) => /^https:\/\//.test(source.url) && source.title.length > 40),
  'every source carries a specific title and an https URL');
assert.equal(record.category, 'Civil & Geotechnical Engineering');
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.equal(record.listed, true);
assert.equal(record.reviewedAt, null);

console.log('level book: ' + batches + ' seeded books against the rise-and-fall oracle, three published worked books, '
  + 'the FGCS tolerance table and its 0.05 ft per root mile anchor, the metric and feet twins, '
  + replayed + ' catalog fields across ' + cases + ' cases replayed; page contract passes');
