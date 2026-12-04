/* Regression checks for the rock quality designation calculator: every catalog
   case is replayed against the page core, RQD and recovery are recomputed from
   the parsed pieces without reading the page's own totals, hand-worked core runs
   are pinned, the class boundaries and monotonicity are asserted, and the page's
   offline and accessible contract is checked. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'rock-quality-designation-calculator';
const file = path.join(root, 'frontend/tools', slug, 'index.html');
const html = fs.readFileSync(file, 'utf8');
const start = html.indexOf('/* rqd-core:start */');
const end = html.indexOf('/* rqd-core:end */');
assert.ok(start > -1 && end > start, 'RQD core markers missing');
const core = html.slice(start, html.indexOf('*/', end) + 2);
const sandbox = { module: {}, String, Math, RegExp, Number, Error, isFinite, Object };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = RqdCore;', sandbox);
const R = sandbox.module.exports;

const solve = (input) => R.solve(input);
const failure = (input) => {
  try {
    solve(input);
  } catch (error) {
    return error.message;
  }
  return null;
};

const catalog = JSON.parse(
  fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8')
);
const entry = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(entry, 'catalog entry missing');
assert.equal(entry.listed, true);
assert.equal(entry.category, 'Civil & Geotechnical Engineering');
assert.equal(entry.subcategory, 'Analysis & validation');
assert.equal(entry.risk, 'low');
assert.equal(entry.maturity, 'draft');
assert.ok(entry.tags.includes('rqd'));
assert.ok(entry.tags.includes('core-recovery'));
assert.ok(entry.sources.length >= 3, 'three rock-core references are expected');
for (const source of entry.sources) {
  assert.ok(/^https:\/\//.test(source.url), 'source needs an https url');
  assert.ok(source.title.length > 20, 'source needs a descriptive title');
}

// --- every catalog case, replayed against the page core --------------------
const seen = new Set();
const kinds = { golden: 0, boundary: 0, validation: 0 };
for (const testCase of entry.testCases) {
  assert.ok(!seen.has(testCase.name), 'duplicate case name ' + testCase.name);
  seen.add(testCase.name);
  kinds[testCase.kind] += 1;
  if (testCase.expectedError) {
    assert.equal(failure(testCase.input), testCase.expectedError, testCase.name);
  } else {
    const result = solve(testCase.input);
    for (const key of Object.keys(testCase.expected)) {
      assert.deepEqual(result[key], testCase.expected[key],
        testCase.name + ': ' + key);
    }
  }
}
assert.ok(entry.testCases.length >= 40, 'catalog case count dropped');
assert.ok(kinds.golden >= 15 && kinds.boundary >= 10 && kinds.validation >= 14,
  'case mix drifted');

// --- second route: parse the run and pieces again, then recompute ----------
const close = (actual, expected, message) => assert.ok(
  Math.abs(actual - expected) <= 1e-6,
  message + ' (got ' + actual + ', want ' + expected + ')'
);

function parseRun(raw) {
  return Number(String(raw).trim().replace(/\s*m$/i, ''));
}

function parsePieces(raw) {
  return String(raw).split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line !== '' && line.charAt(0) !== '#')
    .map((line) => Number(line.replace(/\s*mm$/i, '')));
}

const round1 = (value) => Math.round(value * 10) / 10;

for (const testCase of entry.testCases) {
  if (testCase.expectedError) continue;
  const runmm = parseRun(testCase.input.run) * 1000;
  const pieces = parsePieces(testCase.input.pieces);
  const recovered = pieces.reduce((sum, value) => sum + value, 0);
  const intact = pieces.filter((value) => value >= 100).reduce((sum, value) => sum + value, 0);
  const result = solve(testCase.input);
  close(result.rqd, round1(intact / runmm * 100), testCase.name + ': rqd');
  close(result.recovery, round1(recovered / runmm * 100), testCase.name + ': recovery');
  close(result.intactLength, intact, testCase.name + ': intact length');
  close(result.fragmentLength, recovered - intact, testCase.name + ': fragment length');
  close(result.lostLength, runmm - recovered, testCase.name + ': lost length');
  assert.equal(result.counted, pieces.filter((value) => value >= 100).length,
    testCase.name + ': counted pieces');
  assert.equal(result.fragments, pieces.filter((value) => value < 100).length,
    testCase.name + ': fragment count');
  assert.equal(result.pieces, pieces.length, testCase.name + ': piece count');
  assert.ok(result.rqd <= result.recovery + 1e-9, testCase.name + ': RQD cannot exceed recovery');
  assert.ok(result.intactLength + result.fragmentLength <= result.runLength + 1e-6,
    testCase.name + ': segments cannot exceed the run');
}

// --- hand-worked core runs, written down before the code was trusted -------
const base = solve({ run: '1.5', pieces: ['250', '80', '350', '40', '120', '300'].join('\n') });
assert.equal(base.recoveredLength, 1140);
assert.equal(base.intactLength, 1020);   // 250 + 350 + 120 + 300
assert.equal(base.rqd, 68);              // 1020 / 1500
assert.equal(base.recovery, 76);         // 1140 / 1500
assert.equal(base.counted, 4);
assert.equal(base.fragments, 2);
assert.equal(base.lostLength, 360);
assert.equal(base.quality, 'Fair');
assert.equal(base.headline, 'RQD 68% \u00b7 Fair');

const exact = solve({ run: '1', pieces: ['100', '100', '100'].join('\n') });
assert.equal(exact.rqd, 30);             // exactly 100 mm still counts
assert.equal(exact.counted, 3);

const under = solve({ run: '1', pieces: ['99', '99', '99'].join('\n') });
assert.equal(under.rqd, 0);              // 99 mm does not
assert.equal(under.counted, 0);

const full = solve({ run: '3', pieces: ['1500', '1500'].join('\n') });
assert.equal(full.rqd, 100);
assert.equal(full.recovery, 100);
assert.equal(full.quality, 'Excellent');

const lostRun = solve({ run: '2', pieces: ['750', '250'].join('\n') });
assert.equal(lostRun.rqd, 50);           // the lost metre stays in the denominator
assert.equal(lostRun.recovery, 50);
assert.equal(lostRun.lostLength, 1000);

const third = solve({ run: '0.3', pieces: '100' });
assert.equal(third.rqd, 33.3);
assert.equal(third.headline, 'RQD 33.3% \u00b7 Poor');

// --- class boundaries and monotonicity ------------------------------------
// A one-metre run with the rest of the core broken into sub-100 mm pieces, so
// RQD is exactly the intact length over 1000 mm and the class can be read.
const qualityAt = (intact) => {
  const pieces = [];
  if (intact > 0) pieces.push(String(intact));
  let left = 1000 - intact;
  while (left > 0) {
    const take = Math.min(50, left);
    pieces.push(String(take));
    left -= take;
  }
  return solve({ run: '1', pieces: pieces.join('\n') }).quality;
};
assert.equal(qualityAt(900), 'Excellent');
assert.equal(qualityAt(899), 'Good');
assert.equal(qualityAt(750), 'Good');
assert.equal(qualityAt(749), 'Fair');
assert.equal(qualityAt(500), 'Fair');
assert.equal(qualityAt(499), 'Poor');
assert.equal(qualityAt(250), 'Poor');
assert.equal(qualityAt(249), 'Very poor');
assert.equal(qualityAt(1000), 'Excellent');
assert.equal(qualityAt(0), 'Very poor');

for (const [run, pieces] of [['1.5', ['250', '80', '350', '40', '120', '300']],
  ['4', ['3000', '250', '250', '250']], ['2', ['750', '250']]]) {
  const before = solve({ run, pieces: pieces.join('\n') });
  const added = solve({ run, pieces: pieces.concat('150').join('\n') });
  assert.ok(added.rqd >= before.rqd, 'adding an intact piece lowered the RQD');
  const crumb = solve({ run, pieces: pieces.concat('40').join('\n') });
  assert.ok(crumb.rqd <= before.rqd, 'adding a fragment raised the RQD');
}

// --- validation and input handling ----------------------------------------
assert.equal(failure({ run: '1', pieces: '1e2' }), 'Line 1 is not a length in millimetres.');
assert.equal(failure({ run: '1', pieces: '50cm' }), 'Line 1 is not a length in millimetres.');
assert.equal(failure({ run: '1', pieces: '1,5' }), 'Line 1 is not a length in millimetres.');
assert.equal(failure({ run: '1', pieces: '250 80' }), 'Line 1 is not a length in millimetres.');
assert.equal(failure({ run: '1', pieces: '0.9' }), 'Line 1: piece length must be from 1 to 12000 mm.');
assert.equal(failure({ run: '0', pieces: '250' }), 'Core run length must be from 0.1 to 12 m.');
assert.equal(failure({ run: '1', pieces: '600\n600' }),
  'The pieces add up to 1200 mm, more than the 1000 mm core run.');
assert.equal(failure({ run: '1', pieces: '1200\n0' }), 'Line 2: piece length must be from 1 to 12000 mm.');
assert.equal(solve({ run: ' 1 ', pieces: ' 1000 mm ' }).rqd, 100,
  'padded values with a unit suffix should be accepted');
assert.equal(solve({ run: '1', pieces: '# run 4\n\n1000' }).rqd, 100,
  'comments and blank lines should be ignored');

// --- page contract --------------------------------------------------------
assert.ok(html.includes('<form id="rqd-form"'), 'form missing');
assert.ok(html.includes('novalidate'), 'form should validate in script');
assert.ok(/aria-live="polite"/.test(html), 'results need a live region');
assert.ok(/role="alert"/.test(html), 'error needs an alert role');
assert.ok(/role="img"/.test(html), 'the run bar needs an image role');
assert.ok(/inputmode="decimal"/.test(html), 'numeric input needs a decimal keyboard');
assert.ok(html.includes('/assets/app.js'), 'shared app script missing');
assert.ok(html.includes('/assets/theme-init.js'), 'theme init missing');
assert.deepEqual(html.match(/https?:\/\/[^"'\s)<]+/g) || [],
  [], 'the page may not name an external URL');
assert.ok(!/(?:src|href)\s*=\s*["']https?:/i.test(html), 'page must not fetch from an external origin');
assert.ok(!/url\(\s*["']?https?:/i.test(html), 'no external stylesheet urls');
assert.ok(!/\son\w+=/i.test(html), 'inline event handlers are blocked by the CSP');
assert.ok(!/\beval\s*\(/.test(html), 'eval is blocked by the CSP');
assert.equal((html.match(/<label for="/g) || []).length, 2, 'every field needs a label');
assert.equal((html.match(/aria-describedby="/g) || []).length, 2, 'every field needs a hint');
assert.ok(/<svg[^>]*id="bar"/.test(html), 'the run bar svg is missing');
assert.ok(html.includes('id="reset"'), 'reset button missing');
assert.ok(html.includes('min-height:44px'), 'controls should keep a 44 px target');

console.log('rock quality designation calculator: ' + entry.testCases.length
  + ' catalog cases, independent recomputation, hand checks, class boundaries, monotonicity and page contract pass');
