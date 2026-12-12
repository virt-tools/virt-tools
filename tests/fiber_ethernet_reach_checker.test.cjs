/* Fiber Ethernet reach checker: the published reach table restated from the
   sources, the fastest-standard selection and its tie-break, the length
   formatting, boundary and refusal cases, a monotonic sweep over every grade,
   the catalog replay and the page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'fiber-ethernet-reach-checker';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* fiber-reach-core:start */';
const endMarker = '/* fiber-reach-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(core), 'the core stays free of DOM access');
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = FiberReach;', sandbox);
const C = sandbox.module.exports;

const plain = (value) => JSON.parse(JSON.stringify(value));
const run = (input) => plain(C.build(input));
const failure = (input) => {
  try { run(input); } catch (error) { return error.message; }
  return null;
};

// ---- The reach table, restated from the three cited PHY tables.
const PUBLISHED = [
  ['10GBASE-SR', 10, 850, 2, 'LC duplex', { OM1: 33, OM2: 82, OM3: 300, OM4: 400 }],
  ['25GBASE-SR', 25, 850, 2, 'LC duplex', { OM3: 70, OM4: 100 }],
  ['40GBASE-SR4', 40, 850, 8, 'MPO-12', { OM3: 100, OM4: 150 }],
  ['100GBASE-SR4', 100, 850, 8, 'MPO-12', { OM3: 70, OM4: 100 }],
  ['100GBASE-DR', 100, 1310, 2, 'LC duplex', { OS2: 500 }],
  ['10GBASE-LR', 10, 1310, 2, 'LC duplex', { OS2: 10000 }],
  ['10GBASE-ER', 10, 1550, 2, 'LC duplex', { OS2: 40000 }],
  ['25GBASE-LR', 25, 1310, 2, 'LC duplex', { OS2: 10000 }],
  ['25GBASE-ER', 25, 1310, 2, 'LC duplex', { OS2: 40000 }],
  ['40GBASE-LR4', 40, 1310, 2, 'LC duplex', { OS2: 10000 }],
  ['40GBASE-ER4', 40, 1550, 2, 'LC duplex', { OS2: 40000 }],
  ['100GBASE-LR4', 100, 1310, 2, 'LC duplex', { OS2: 10000 }],
  ['100GBASE-ER4', 100, 1550, 2, 'LC duplex', { OS2: 40000 }],
];
assert.deepEqual(plain(C.GRADES), ['OM1', 'OM2', 'OM3', 'OM4', 'OS2']);
assert.equal(C.STANDARDS.length, PUBLISHED.length, 'thirteen standards');
for (const [id, speed, wavelength, fibers, connector, reach] of PUBLISHED) {
  const row = C.STANDARDS.find((std) => std.id === id);
  assert.ok(row, 'missing ' + id);
  assert.equal(row.speed, speed, id + ' speed');
  assert.equal(row.wavelength, wavelength, id + ' wavelength');
  assert.equal(row.fibers, fibers, id + ' fibres');
  assert.equal(row.connector, connector, id + ' connector');
  assert.deepEqual(plain(row.reach), reach, id + ' reach');
}
// No grade carries a standard it was not published for.
for (const std of C.STANDARDS) {
  for (const grade of Object.keys(std.reach)) assert.ok(C.GRADES.includes(grade), grade);
}

// ---- Length formatting: metres below a kilometre, kilometres above it.
assert.equal(C.lengthText(0), '0 m');
assert.equal(C.lengthText(33), '33 m');
assert.equal(C.lengthText(120.5), '120.5 m');
assert.equal(C.lengthText(500), '500 m');
assert.equal(C.lengthText(999), '999 m');
assert.equal(C.lengthText(1000), '1 km');
assert.equal(C.lengthText(9499), '9.5 km');
assert.equal(C.lengthText(10000), '10 km');
assert.equal(C.lengthText(40000), '40 km');

// ---- The default sample: 120 m of OM4 is a 40GBASE-SR4 span, not a 100GBASE-SR4 one.
const sample = run({});
assert.equal(sample.grade, 'OM4');
assert.equal(sample.span, 120);
assert.equal(sample.spanText, '120 m');
assert.equal(sample.fastestText, '40GBASE-SR4', 'the fastest standard the span reaches');
assert.equal(sample.fastestReachText, '150 m');
assert.equal(sample.fastestFibersText, '8');
assert.equal(sample.fastestConnectorText, 'MPO-12');
assert.equal(sample.headroomText, '+30 m');
assert.equal(sample.longestText, '400 m');
assert.equal(sample.fitCount, 2, '40GBASE-SR4 and 10GBASE-SR reach 120 m of OM4');
assert.equal(sample.rowCount, 4, 'four multimode standards on OM4');
assert.equal(sample.warningCount, 0);
const ids = sample.rows.map((row) => row.id);
assert.deepEqual(ids, ['100GBASE-SR4', '40GBASE-SR4', '25GBASE-SR', '10GBASE-SR'], 'fastest first');
assert.deepEqual(sample.rows.map((row) => row.fits), [false, true, false, true]);
assert.equal(sample.rows[0].statusText, '20 m short');
assert.equal(sample.rows[1].statusText, '30 m spare');

// ---- Speed wins over reach, and among equal speeds the least over-specified module wins.
const hundred = run({ grade: 'OM4', span: '100' });
assert.equal(hundred.fastestText, '100GBASE-SR4', '100 m is exactly the 100GBASE-SR4 objective');
assert.equal(hundred.headroomText, '+0 m');
assert.equal(hundred.fitCount, 4);
assert.equal(hundred.warningCount, 2, 'an exact fit plus the eight-fibre note');
const fiveKm = run({ grade: 'OS2', span: '5000' });
assert.equal(fiveKm.fastestText, '100GBASE-LR4', '100G wins, and LR4 is preferred to the 40 km ER4');
assert.equal(fiveKm.fastestReachText, '10 km');
assert.equal(fiveKm.rowCount, 9);
assert.equal(fiveKm.fitCount, 8, 'every single-mode row but 100GBASE-DR reaches 5 km');

// ---- A span exactly on an objective fits; one metre past it does not.
const exact = run({ grade: 'OM4', span: '150' });
assert.equal(exact.fastestText, '40GBASE-SR4');
assert.equal(exact.headroomText, '+0 m');
assert.equal(exact.warningCount, 1, 'an exact fit carries the no-headroom note');
const past = run({ grade: 'OM4', span: '151' });
assert.equal(past.fastestText, '10GBASE-SR');
assert.equal(past.headroomText, '+249 m');
assert.equal(past.fitCount, 1);
const none = run({ grade: 'OM3', span: '301' });
assert.equal(none.fastestText, 'none');
assert.equal(none.fastestReachText, '\u2014');
assert.equal(none.headroomText, '\u2212' + '1 m');
assert.equal(none.longestText, '300 m');
assert.equal(none.fitCount, 0);
assert.equal(none.warningCount, 1, 'nothing reaches carries the no-fit note');
assert.equal(none.fibers, undefined);

// ---- Single-mode: 500 m is DR, 501 m drops to LR4, past 10 km only ER4 remains.
assert.equal(run({ grade: 'OS2', span: '500' }).fastestText, '100GBASE-DR');
assert.equal(run({ grade: 'OS2', span: '501' }).fastestText, '100GBASE-LR4');
assert.equal(run({ grade: 'OS2', span: '10000' }).headroomText, '+0 m');
const er = run({ grade: 'OS2', span: '10001' });
assert.equal(er.fastestText, '100GBASE-ER4');
assert.equal(er.headroomText, '+30 km');
assert.equal(er.fitCount, 4, 'the four extended-reach rows');
assert.equal(run({ grade: 'OS2', span: '40000' }).headroomText, '+0 m');

// ---- Refusals name the failing field.
assert.equal(failure({ grade: 'OM4', span: '' }), 'Enter the fiber span in metres.');
assert.equal(failure({ grade: 'OM4', span: '   ' }), 'Enter the fiber span in metres.');
assert.equal(failure({ grade: 'OM4', span: 'abc' }), 'The fiber span must be a number in metres.');
assert.equal(failure({ grade: 'OM4', span: '1e2x' }), 'The fiber span must be a number in metres.');
assert.equal(failure({ grade: 'OM4', span: '0' }), 'The fiber span must be between 1 m and 40,000 m.');
assert.equal(failure({ grade: 'OM4', span: '-5' }), 'The fiber span must be between 1 m and 40,000 m.');
assert.equal(failure({ grade: 'OS2', span: '40001' }), 'The fiber span must be between 1 m and 40,000 m.');
assert.equal(failure({ grade: 'OM5', span: '60' }), 'Choose one of the listed fiber grades.');
assert.equal(failure({ grade: '', span: '60' }), 'Choose a fiber grade.');
assert.equal(failure({ grade: 'OM4', span: '9'.repeat(25) }).startsWith('The fiber span is too long'), true,
  'an over-long paste is refused before the number parse');

// ---- Grades are case-insensitive on the way in.
assert.equal(run({ grade: 'om3', span: '60' }).grade, 'OM3');
assert.equal(run({ grade: 'om3', span: '60' }).fastestText, '100GBASE-SR4');

// ---- A monotonic sweep over every grade: more span never buys more speed or more fits.
for (const grade of C.GRADES) {
  const reaches = C.STANDARDS.filter((std) => std.reach[grade] !== undefined).map((std) => std.reach[grade]);
  const longest = Math.max(...reaches);
  let previous = null;
  for (let span = 1; span <= Math.min(longest + 50, 40000); span = span < 1000 ? span + 7 : span + 137) {
    const result = run({ grade, span: String(span) });
    assert.equal(result.rowCount, reaches.length, grade + ' row count is the grade table');
    assert.equal(result.fitCount, reaches.filter((reach) => reach >= span).length, grade + ' fit count at ' + span);
    if (result.fastestText === 'none') {
      assert.ok(span > longest, 'nothing fits only past the longest reach');
      assert.equal(result.fitCount, 0);
    } else {
      const best = result.rows.filter((row) => row.fits)[0];
      assert.ok(best && best.reach >= span, 'the headline row fits');
      assert.equal(result.fastestText, best.id, 'the headline is the first fitting row');
      for (const row of result.rows) {
        if (row.speed > best.speed) assert.equal(row.fits, false, 'no faster row fits when it does not');
        assert.equal(row.fits, row.reach >= span, 'row verdict follows its own reach');
        assert.equal(row.statusText.includes('spare'), row.fits, 'spare is only shown for a fit');
      }
      if (previous) {
        assert.ok(best.speed <= previous.speed, 'speed never rises with the span on ' + grade);
      }
      previous = best;
    }
  }
}

// ---- Catalog: totals, the record and a replay of every declared case.
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record missing');
assert.equal(catalog.tools.length, 2901, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2639, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'IT & Networking').length, 73, 'IT & Networking count');
assert.equal(record.name, 'Fiber Ethernet Reach Checker');
assert.equal(record.category, 'IT & Networking');
assert.equal(record.subcategory, 'Estimation & calculation');
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.equal(record.reviewedAt, null);
assert.equal(record.listed, true);
for (const tag of ['fiber', 'fiber-optic', 'ethernet', 'reach', 'transceiver']) {
  assert.ok(record.tags.includes(tag), 'tag ' + tag);
}
assert.ok(record.aliases.length >= 8, 'aliases cover the search spellings');
assert.ok(record.method.length > 1200, 'method records the arithmetic');
assert.ok(typeof record.guidance === 'string' && record.guidance.length > 60 && record.guidance.length < 500,
  'guidance states the limits and stays a banner');
assert.equal(record.sources.length, 3, 'three sources');
for (const source of record.sources) {
  assert.ok(source.url.startsWith('https://'), 'sources are https');
  assert.ok(source.title.length > 80, 'a source title says what it supports');
}
assert.ok(record.testCases.length >= 20, 'the record carries a full case set');
for (const testCase of record.testCases) {
  if (testCase.kind === 'refusal') {
    assert.equal(failure(testCase.input), testCase.expectedError, testCase.name);
  } else {
    const result = run(testCase.input);
    for (const key of Object.keys(testCase.expected)) {
      assert.deepEqual(result[key], testCase.expected[key], testCase.name + ' ' + key);
    }
  }
}

// ---- Page contract: one form, two controls, the result and the table hooks.
assert.ok(html.includes('id="fr-form"'), 'form');
assert.ok(html.includes('id="grade"') && html.includes('id="span"'), 'the two controls');
assert.ok(html.includes('aria-live="polite"'), 'the result is announced');
assert.ok(html.includes('id="grade-body"'), 'the table body');
assert.ok(html.includes('id="reset"'), 'reset');
assert.ok(!/type="(?:number|range)"/.test(html), 'text inputs keep the dot-decimal contract');

console.log('fiber ethernet reach checker: ' + record.testCases.length + ' catalog cases, '
  + C.STANDARDS.length + ' standards, sweep across ' + C.GRADES.length + ' grades');
