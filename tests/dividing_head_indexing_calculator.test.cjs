/* Dividing head index calculator: the published 40:1 rule, the crank-turns
   fraction and plate arithmetic, exact-circle selection, a sweep of invariants,
   the refusals, the catalog cases and the page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'dividing-head-indexing-calculator';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* dividing-index-core:start */';
const endMarker = '/* dividing-index-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const coreSource = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(coreSource), 'the core stays free of DOM access');
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(coreSource + '\nmodule.exports = DividingIndexCore;', sandbox);
const C = sandbox.module.exports;

const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record exists');

const DEFAULT = '15,16,17,18,19,20,21,23,27,29,31,33,37,39,41,43,47,49';
const base = { ratio: 40, divisions: 7, circles: DEFAULT };
const run = (overrides) => C.calculate(Object.assign({}, base, overrides || {}));
const failure = (overrides) => {
  try {
    run(overrides);
  } catch (error) {
    return error.message;
  }
  return 'no error';
};

// ---- The published rule: 40 crank turns per spindle turn, 9 degrees each,
//      and the worked examples from TC 9-524 (6, 8 and 27 divisions).
assert.equal(C.calculate({ ratio: 40, divisions: 40, circles: DEFAULT }).crankDegrees, 9);
assert.equal(run({ divisions: 6 }).headline, '6 turns + 10 holes');
assert.equal(run({ divisions: 6 }).numerator, 2);
assert.equal(run({ divisions: 6 }).denominator, 3);
assert.equal(run({ divisions: 8 }).headline, '5 turns');
assert.equal(run({ divisions: 8 }).holes, 0);
assert.equal(run({ divisions: 27 }).headline, '1 turn + 13 holes');
assert.equal(run({ divisions: 27 }).circle, 27);
assert.equal(run({ divisions: 27 }).holes, 13);
assert.equal(run().headline, '5 turns + 15 holes');
assert.equal(run().circle, 21);
assert.equal(run().holes, 15);
assert.equal(run().angle, 51.428571);
assert.equal(run().angleText, '51\u00B0 25\u2032 42.86\u2033');

// ---- The default Brown and Sharpe circles make every count from 2 to 50 exact.
for (let divisions = 2; divisions <= 50; divisions += 1) {
  const result = run({ divisions });
  assert.equal(result.exact, true, 'exact for ' + divisions + ' divisions');
  assert.equal(result.numerator * result.circle % result.denominator, 0, 'whole holes for ' + divisions);
  assert.equal(result.holes, result.numerator * result.circle / result.denominator,
    'hole count for ' + divisions);
}

// ---- Exact circles: the smallest that works is chosen, and a zero part turn
//      needs no circle at all.
assert.equal(run({ divisions: 6 }).circle, 15);
assert.equal(run({ divisions: 360 }).circle, 18);
assert.equal(run({ divisions: 360 }).holes, 2);
assert.equal(run({ divisions: 100 }).circle, 15);
assert.equal(run({ divisions: 100 }).holes, 6);
assert.equal(run({ divisions: 7, circles: '49,21' }).circle, 21);
assert.equal(run({ divisions: 7, circles: '49,21' }).holes, 15);
assert.equal(run({ divisions: 5 }).numerator, 0);
assert.equal(run({ divisions: 5 }).summary, 'Whole crank turns only \u00B7 72\u00B0 per division.');

// ---- A 90:1 rotary table keeps the same division angle with more crank turns.
const table = run({ ratio: 90, divisions: 7 });
assert.equal(table.headline, '12 turns + 18 holes');
assert.equal(table.circle, 21);
assert.equal(table.holes, 18);
assert.equal(table.angle, 51.428571);
assert.equal(table.crankDegrees, 4);

// ---- When no circle fits, the nearest move is flagged with its angle error.
const nearest = run({ divisions: 127 });
assert.equal(nearest.exact, false);
assert.equal(nearest.circle, 19);
assert.equal(nearest.holes, 6);
assert.equal(nearest.errorDegrees, 0.00746);
assert.equal(nearest.warnings.length, 1);
assert.match(nearest.warnings[0], /^No supplied circle makes 40\/127 of a crank turn exactly\./);
assert.match(nearest.warnings[0], /differential indexing/);
assert.equal(run({ divisions: 7, circles: '24' }).exact, false);
assert.equal(run({ divisions: 7, circles: '24' }).warnings.length, 1);
assert.equal(run().warnings.length, 0);

// ---- Invariants across ratios, divisions and plate lists.
let checked = 0;
for (const ratio of [1, 40, 72, 90, 120, 400]) {
  for (const divisions of [2, 3, 5, 7, 9, 11, 13, 17, 23, 27, 31, 37, 40, 41, 49, 50, 63, 97, 127, 200, 360, 999, 1000]) {
    if (divisions > 1000) { continue; }
    for (const circles of [DEFAULT, '24,30,36', '18,27,54', '49']) {
      const result = C.calculate({ ratio, divisions, circles });
      const whole = Math.floor(ratio / divisions);
      assert.equal(result.wholeTurns, whole, 'whole turns ' + ratio + '/' + divisions);
      assert.ok(Math.abs(result.turns - ratio / divisions) < 0.000001, 'turns ' + ratio + '/' + divisions);
      assert.ok(Math.abs(result.angle - 360 / divisions) < 0.000001, 'angle ' + divisions);
      assert.ok(result.circle >= 3 && result.circle <= 400, 'circle in range');
      assert.ok(result.holes >= 0 && result.holes <= result.circle, 'holes in range');
      assert.ok(result.errorDegrees >= 0, 'error non-negative');
      assert.ok(result.angleText.includes('\u00B0') && result.angleText.includes('\u2032') &&
        result.angleText.includes('\u2033'), 'angle is shown in degrees, minutes and seconds');
      const listed = circles.split(',').map(Number);
      const row = result.rows.find((item) => item.circle === result.circle);
      assert.ok(row, 'the reported circle is one that was supplied');
      if (result.exact) {
        assert.equal(result.numerator * row.circle % result.denominator, 0, 'exact fraction fits the circle');
        assert.equal(result.holes, result.numerator * row.circle / result.denominator, 'exact hole count');
        assert.equal(row.errorDegrees, 0, 'exact rows carry no error');
        const smaller = result.rows.filter((item) => item.exact && item.circle < result.circle);
        assert.equal(smaller.length, 0, 'the smallest exact circle is chosen');
      } else {
        assert.ok(result.rows.every((item) => !item.exact), 'no row is exact when the fit is not');
        const bestError = Math.min(...result.rows.map((item) => item.errorDegrees));
        assert.ok(result.errorDegrees <= bestError + 1e-9, 'the smallest error wins');
        assert.ok(result.holes < row.circle || result.holes === 0 || row.circle === result.holes,
          'holes stay on the circle');
      }
      assert.ok(result.rows.length === listed.length, 'every supplied circle is shown');
      checked += 1;
    }
  }
}

// ---- Numeric strings behave like numbers.
assert.deepEqual(
  C.calculate({ ratio: '40', divisions: '7', circles: DEFAULT }),
  run());

// ---- Refusals.
assert.equal(failure({ ratio: '' }), 'The worm ratio must be a whole number of crank turns per spindle turn.');
assert.equal(failure({ ratio: 40.5 }), 'The worm ratio must be a whole number of crank turns per spindle turn.');
assert.equal(failure({ ratio: 0 }), 'The worm ratio must be between 1 and 400.');
assert.equal(failure({ ratio: 401 }), 'The worm ratio must be between 1 and 400.');
assert.equal(failure({ divisions: 1 }), 'The divisions must be between 2 and 1000.');
assert.equal(failure({ divisions: 1001 }), 'The divisions must be between 2 and 1000.');
assert.equal(failure({ divisions: 7.5 }), 'The number of divisions must be a whole number.');
assert.equal(failure({ divisions: 'seven' }), 'The number of divisions must be a whole number.');
assert.equal(failure({ circles: '' }), 'Enter at least one hole circle, separated by commas or spaces.');
assert.equal(failure({ circles: '15,abc' }), 'Hole circles must be whole numbers of holes, separated by commas or spaces.');
assert.equal(failure({ circles: '15,15' }), 'The 15-hole circle is listed more than once.');
assert.equal(failure({ circles: '2' }), 'Each hole circle must have between 3 and 400 holes.');
assert.equal(failure({ circles: '401' }), 'Each hole circle must have between 3 and 400 holes.');
assert.equal(failure({ circles: Array.from({ length: 25 }, (v, i) => i + 5).join(',') }),
  'List at most 24 hole circles.');
assert.equal(C.MIN_CIRCLE, 3);
assert.equal(C.MAX_CIRCLE, 400);
assert.equal(C.MAX_CIRCLES, 24);
assert.equal(JSON.stringify(C.parseCircles('49, 21 ')), '[21,49]');
assert.equal(JSON.stringify(C.parseCircles('49 21')), '[21,49]');

// ---- Catalog record: counts, cases and metadata.
assert.equal(catalog.tools.length, 2911, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2649, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Mechanical & Structural Engineering').length, 73,
  'Mechanical & Structural Engineering count');
assert.equal(record.category, 'Mechanical & Structural Engineering');
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.equal(record.reviewedAt, null);
assert.ok(record.method.length > 600);
assert.equal(record.sources.length, 2);
assert.equal(record.sources[0].url, 'https://en.wikipedia.org/wiki/Dividing_head');
assert.equal(record.sources[1].url, 'https://armypubs.army.mil/epubs/DR_pubs/DR_a/pdf/web/tc9_524.pdf');
assert.ok(record.tags.length === new Set(record.tags).size, 'tags are internally unique');

const kinds = record.testCases.reduce((acc, item) => {
  acc[item.kind] = (acc[item.kind] || 0) + 1;
  return acc;
}, {});
assert.deepEqual(kinds, { golden: 10, boundary: 6, validation: 12 });

for (const testCase of record.testCases) {
  if (testCase.kind === 'validation') {
    assert.equal(failure(testCase.input), testCase.expectedError, testCase.name);
    continue;
  }
  const actual = C.calculate(testCase.input);
  for (const [key, expected] of Object.entries(testCase.expected)) {
    assert.equal(JSON.stringify(actual[key]), JSON.stringify(expected), testCase.name + ': ' + key);
  }
}

// ---- Uniqueness across the catalog.
assert.equal(catalog.tools.filter((tool) => tool.name.toLowerCase() === record.name.toLowerCase()).length, 1);
for (const alias of record.aliases) {
  assert.equal(catalog.tools.filter((tool) =>
    (tool.aliases || []).some((item) => item.toLowerCase() === alias.toLowerCase())).length,
  1, 'alias is unique: ' + alias);
}

// ---- Page contract.
assert.match(html, /<html lang="en">/);
assert.match(html, /<meta name="viewport"/);
assert.match(html, /<link rel="stylesheet" href="\/assets\/style.css">/);
assert.match(html, /<script src="\/assets\/app.js"><\/script>/);
assert.match(html, /<div id="site-header"><\/div>/);
assert.match(html, /<h1>Dividing Head &amp; Rotary Table Indexing Calculator<\/h1>/);
assert.match(html, /<form id="index-form" novalidate>/);
assert.equal((html.match(/<h1/g) || []).length, 1, 'one page heading');
assert.equal((html.match(/<label for="/g) || []).length, 3, 'every control is labelled');
assert.equal((html.match(/<input/g) || []).length, 2);
assert.equal((html.match(/<textarea/g) || []).length, 1, 'the plate list uses a textarea');
assert.equal((html.match(/<button type="submit">/g) || []).length, 1);
assert.equal((html.match(/data-example="/g) || []).length, 3);
assert.ok(!/\bfetch\(|XMLHttpRequest|import\s*\(|\beval\(|new Function|localStorage|sessionStorage/.test(html),
  'no network calls, no eval, no storage');
assert.ok(!/<iframe|<img|<canvas/.test(html), 'no embedded media');
assert.ok(!/https?:\/\/(?!www\.w3\.org)/.test(html), 'no external reference in the page');
assert.match(html, /nothing is stored and nothing is sent/i, 'the privacy note stays on the page');
assert.match(html, /min-height:46px/, 'controls keep a touch-sized target');
assert.equal((html.match(/\/\* dividing-index-core:start \*\//g) || []).length, 1);
assert.equal((html.match(/\/\* dividing-index-core:end \*\//g) || []).length, 1);

// Every id the script reaches for exists in the markup.
const ids = ['index-form', 'ratio', 'divisions', 'circles', 'err', 'out'];
for (const id of ids) {
  assert.ok(html.includes('id="' + id + '"'), 'missing id ' + id);
}

console.log('dividing head indexing calculator OK: ' + checked + ' sweep cases, ' + record.testCases.length +
  ' catalog cases, the 40:1 published rule, exact-circle selection, refusals, uniqueness and page contract OK');
