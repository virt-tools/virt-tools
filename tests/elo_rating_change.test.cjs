/* Elo rating change calculator: the FIDE expectancy table checked band by band
   against the normal curve it rounds, integer K x (score - expected) arithmetic
   with the published rounding, the 400-point cap, golden catalog cases, a seeded
   sweep, validation messages and the page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'elo-rating-change-calculator';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* elo-rating-core:start */';
const endMarker = '/* elo-rating-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(core), 'the core stays free of DOM access');
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = EloCore;', sandbox);
const C = sandbox.module.exports;

const plain = (value) => JSON.parse(JSON.stringify(value));
const run = (input) => plain(C.formulate(input));
const failure = (input) => {
  try { C.formulate(input); } catch (error) { return error.message; }
  return null;
};
const base = (overrides) => Object.assign({ rating: '2000', opponent: '1800', k: '20', result: 'win' }, overrides || {});

// ---- Constants and defaults.
assert.equal(C.CAP, 400);
assert.equal(C.CAP_LIMIT, 2650);
assert.deepEqual(plain(C.DEFAULTS), { rating: '2000', opponent: '1800', k: '20', result: 'win' });
assert.deepEqual(plain(C.RESULTS), { win: 100, draw: 50, loss: 0 });
assert.equal(C.TABLE.length, 51, 'the FIDE table has 51 rows');

// ---- Independent structural check: FIDE 8.1.2 rounds Elo's normal-curve
// expectancy to 0.01 and bands the rating difference, so every row must sit
// within half a step (0.005) of 0.5 * (1 + erf(D / 400)) at the band midpoint.
function erf(x) {
  const sign = x < 0 ? -1 : 1;
  const ax = Math.abs(x);
  const t = 1 / (1 + 0.3275911 * ax);
  const poly = (((((1.061405429 * t - 1.453152027) * t) + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t;
  return sign * (1 - poly * Math.exp(-ax * ax));
}
const normalPd = (difference) => 0.5 * (1 + erf(difference / 400));
for (let i = 0; i < C.TABLE.length; i += 1) {
  const lower = i === 0 ? 0 : C.TABLE[i - 1][0] + 1;
  const upper = C.TABLE[i][0];
  const midpoint = upper === Infinity ? 736 : (lower + upper) / 2;
  const expected = C.TABLE[i][1] / 100;
  const curve = normalPd(midpoint);
  assert.ok(Math.abs(expected - curve) <= 0.005,
    'table row ' + i + ' (' + lower + '-' + upper + ') ' + expected + ' vs normal curve ' + curve.toFixed(6));
  if (i > 0) assert.ok(C.TABLE[i][1] > C.TABLE[i - 1][1], 'scoring probability rises with the difference');
}
assert.deepEqual(Array.from(C.TABLE[C.TABLE.length - 1]), [Infinity, 100]);
assert.equal(C.probability(0), 50);
assert.equal(C.probability(-3), 50, 'the band is symmetric around zero');
assert.equal(C.probability(4), 51);
assert.equal(C.probability(-400), 92);
assert.equal(C.probability(5000), 100);

// ---- Integer arithmetic and the published rounding: 0.5 goes away from zero.
assert.equal(C.roundHalfAway(0), 0);
assert.equal(C.roundHalfAway(49), 0);
assert.equal(C.roundHalfAway(50), 1);
assert.equal(C.roundHalfAway(149), 1);
assert.equal(C.roundHalfAway(150), 2);
assert.equal(C.roundHalfAway(-49), 0);
assert.equal(C.roundHalfAway(-50), -1);
assert.equal(C.roundHalfAway(-150), -2);
assert.equal(C.formatChange(5), '+5');
assert.equal(C.formatChange(-15), '\u221215');
assert.equal(C.formatChange(0), '0');
assert.equal(C.formatSignedHundredths(480), '+4.80');
assert.equal(C.formatSignedHundredths(-520), '\u22125.20');
assert.equal(C.formatSignedHundredths(-50), '\u22120.50');
assert.equal(C.formatSignedHundredths(0), '0.00');

// ---- Anchors from the published table.
const anchor = run(base());
assert.equal(anchor.expected, 0.76);
assert.equal(anchor.opponentExpected, 0.24);
assert.equal(anchor.usedDifference, 200);
assert.equal(anchor.capped, false);
assert.equal(anchor.rawChange, 4.8);
assert.equal(anchor.change, 5);
assert.equal(anchor.newRating, 2005);
assert.equal(run(base({ result: 'draw' })).change, -5);
assert.equal(run(base({ result: 'loss' })).change, -15);
assert.equal(run(base({ rating: '1500', opponent: '1500' })).change, 10);
assert.equal(run(base({ rating: '1800', opponent: '2000' })).expected, 0.24);
assert.equal(run(base({ rating: '1800', opponent: '2000' })).change, 15);

// ---- The 400-point cap applies below 2650 and never at or above it.
const capped = run(base({ rating: '2200', opponent: '1799' }));
assert.equal(capped.difference, 401);
assert.equal(capped.usedDifference, 400);
assert.equal(capped.capped, true);
assert.equal(capped.expected, 0.92);
assert.equal(capped.change, 2);
const exactly = run(base({ rating: '2200', opponent: '1800' }));
assert.equal(exactly.difference, 400);
assert.equal(exactly.capped, false, 'exactly 400 is not capped');
assert.equal(exactly.expected, 0.92);
const noCap = run(base({ rating: '2700', opponent: '2200', k: '10' }));
assert.equal(noCap.difference, 500);
assert.equal(noCap.capped, false, 'a 2650+ player uses the real difference');
assert.equal(noCap.expected, 0.96);
assert.equal(noCap.rawChange, 0.4);
assert.equal(noCap.change, 0);
const floor = run(base({ rating: '100', opponent: '3500', k: '40' }));
assert.equal(floor.usedDifference, -400);
assert.equal(floor.expected, 0.08);
assert.equal(floor.change, 37);

// ---- A half-point rounds away from zero in both directions.
const half = run(base({ rating: '1300', opponent: '1265', k: '10', result: 'draw' }));
assert.equal(half.expected, 0.55);
assert.equal(half.rawChange, -0.5);
assert.equal(half.change, -1);
const halfUp = run(base({ rating: '2000', opponent: '1800', k: '1', result: 'draw' }));
assert.equal(halfUp.expected, 0.76);
assert.equal(halfUp.rawChange, -0.26);
assert.equal(halfUp.change, 0);
assert.equal(run(base({ rating: '2000', opponent: '1800', k: '5', result: 'draw' })).change, -1);

// ---- The change always balances the new rating and the expected scores sum to one.
for (const result of ['win', 'draw', 'loss']) {
  const r = run(base({ result }));
  assert.equal(r.newRating - r.rating, r.change);
  assert.ok(Math.abs(r.expected + r.opponentExpected - 1) < 1e-12);
  assert.ok(Math.abs(r.rawChange - r.k * (r.score - r.expected)) < 1e-12);
}

// ---- Validation: every refusal names its own field and range.
assert.equal(failure(base({ rating: '' })), 'Enter your rating.');
assert.equal(failure(base({ rating: '   ' })), 'Enter your rating.');
assert.equal(failure(base({ rating: null })), 'Enter your rating.');
assert.equal(failure(base({ opponent: '' })), "Enter your opponent's rating.");
assert.equal(failure(base({ rating: '18x0' })), 'Enter a rating as a whole number, such as 1850.');
assert.equal(failure(base({ rating: '18.5' })), 'Enter a rating as a whole number, such as 1850.');
assert.equal(failure(base({ rating: '-100' })), 'Enter a rating as a whole number, such as 1850.');
assert.equal(failure(base({ rating: '99' })), 'Ratings must be from 100 to 3500.');
assert.equal(failure(base({ rating: '10000' })), 'Ratings must be from 100 to 3500.');
assert.equal(failure(base({ opponent: '3501' })), 'Ratings must be from 100 to 3500.');
assert.equal(failure(base({ k: '' })), 'Enter the K-factor.');
assert.equal(failure(base({ k: 'twenty' })), 'Enter the K-factor as a whole number, such as 20.');
assert.equal(failure(base({ k: '0' })), 'K-factor must be from 1 to 100.');
assert.equal(failure(base({ k: '101' })), 'K-factor must be from 1 to 100.');
assert.equal(failure(base({ result: 'tie' })), 'Choose a result: win, draw or loss.');
assert.equal(failure(base({ result: '' })), 'Choose a result: win, draw or loss.');

// ---- Numeric input, padded text and leading zeros survive.
assert.equal(run(base({ rating: 2000, opponent: 1800, k: 20 })).change, 5);
assert.equal(run(base({ rating: ' 2000 ', opponent: ' 1800 ', k: ' 20 ' })).change, 5);
assert.equal(run(base({ rating: '02000', opponent: '01800' })).change, 5);
assert.equal(run(base({ rating: '1999' })).usedDifference, 199);
assert.equal(run(base({ result: ' WIN ' })).result, 'win');

// ---- A seeded sweep against an independent re-derivation.
let seed = 20261209;
const random = () => {
  seed = (seed * 1103515245 + 12345) % 2147483648;
  return seed / 2147483648;
};
const results = ['win', 'draw', 'loss'];
const tableValues = C.TABLE.map((row) => row[1]);
for (let iteration = 0; iteration < 300; iteration += 1) {
  const rating = 100 + Math.floor(random() * 3401);
  const opponent = 100 + Math.floor(random() * 3401);
  const k = 1 + Math.floor(random() * 100);
  const result = results[Math.floor(random() * 3)];
  const label = 'sweep ' + iteration + ' ' + rating + '/' + opponent + ' K' + k + ' ' + result;
  const r = run({ rating, opponent, k, result });
  const difference = rating - opponent;
  const isCapped = rating < 2650 && Math.abs(difference) > 400;
  const used = isCapped ? (difference < 0 ? -400 : 400) : difference;
  assert.equal(r.usedDifference, used, label + ' used difference');
  assert.equal(r.capped, isCapped, label + ' cap flag');
  const pd = C.probability(used);
  const expected = used >= 0 ? pd : 100 - pd;
  assert.equal(r.expectedHundredths, expected, label + ' expected');
  assert.ok(tableValues.includes(r.expectedHundredths) || tableValues.includes(100 - r.expectedHundredths), label + ' expected comes from the table');
  assert.ok(Math.abs(r.expected - normalPd(used)) <= 0.0085, label + ' expected near the normal curve');
  const score = C.RESULTS[result];
  const raw = k * (score - expected);
  const magnitude = Math.floor((Math.abs(raw) + 50) / 100);
  const expectedChange = magnitude === 0 ? 0 : (raw < 0 ? -magnitude : magnitude);
  assert.equal(r.change, expectedChange, label + ' change');
  assert.equal(r.newRating, rating + r.change, label + ' new rating');
  assert.ok(Math.abs(r.expected + r.opponentExpected - 1) < 1e-12, label + ' probabilities sum to one');
}

// ---- The page contract.
assert.ok(html.includes('<h1>Elo Rating Change Calculator</h1>'), 'heading');
assert.ok(html.includes('id="site-header"'), 'shared header mount');
assert.ok(html.includes('/assets/app.js'), 'shared app shell');
assert.ok(html.includes('id="in-rating"') && html.includes('id="in-opponent"') && html.includes('id="in-k"') && html.includes('id="in-result"'), 'four inputs');
assert.ok(html.includes('min-height:44px'), 'touch-sized controls');
assert.ok(html.includes('2650'), 'page states the cap threshold');
assert.ok(html.includes('0.5 away from zero'), 'page states the rounding rule');
assert.ok(html.includes('30 rated games'), 'page states the K-factor bands');
assert.ok(!/fetch\(|XMLHttpRequest|localStorage|sessionStorage/.test(html), 'no network or storage');
assert.ok(!/https?:\/\/(?!www\.w3\.org)/.test(html), 'no external resources');

// ---- Catalog record and its cases must agree with the core.
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const pageDirs = fs.readdirSync(path.join(root, 'frontend', 'tools'), { withFileTypes: true })
  .filter((entry) => entry.isDirectory()).length;
assert.equal(catalog.tools.filter((tool) => tool.listed !== false).length, pageDirs,
  'every listed tool record has a page');
assert.equal(catalog.tools.length, 2898, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2636, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Sports & Outdoors').length, 73, 'Sports count');
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record missing');
assert.equal(catalog.tools.filter((tool) => tool.slug === slug).length, 1, 'slug must exist exactly once');
assert.equal(record.name, 'Elo Rating Change Calculator');
assert.equal(record.category, 'Sports & Outdoors');
assert.equal(record.subcategory, 'Scoring & match play');
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.equal(record.listed, true);
assert.equal(record.icon, '\u265f\ufe0f');
assert.equal(record.reviewedAt, null);
assert.ok(record.method.includes('exactly 400') || record.method.includes('400 points'), 'method states the cap');
assert.ok(record.method.includes('2650'), 'method states the cap threshold');
assert.ok(record.method.includes('away from zero'), 'method states the rounding');
assert.ok(record.method.includes('100 to 3500'), 'method states the rating range');
assert.ok(record.method.includes('1 to 100'), 'method states the K range');
assert.ok(record.method.length > 1200, 'method documented');
assert.ok(record.description.length > 120, 'description is descriptive');
assert.equal(record.sources.length, 2, 'two citations');
assert.ok(record.sources.every((source) => typeof source.title === 'string' && source.title.length > 20), 'citations are titled');
const fide = record.sources.find((source) => source.url && source.url.includes('handbook.fide.com'));
assert.ok(fide, 'FIDE citation present');
assert.ok(fide.url.startsWith('https://'), 'FIDE citation is https');
assert.ok(fide.title.includes('B.02') || fide.title.includes('Rating Regulations'), 'FIDE citation names the regulations');
const book = record.sources.find((source) => !source.url);
assert.ok(book && book.title.toLowerCase().includes('elo'), 'the original model is cited by title');
assert.equal(record.testCases.length, 18, 'catalog case count');
assert.equal(record.testCases.filter((testCase) => testCase.kind === 'golden').length, 6, 'six golden cases');
assert.equal(record.testCases.filter((testCase) => testCase.kind === 'boundary').length, 4, 'four boundary cases');
assert.equal(record.testCases.filter((testCase) => testCase.kind === 'validation').length, 8, 'eight validation cases');
for (const testCase of record.testCases) {
  if (testCase.kind === 'validation') {
    assert.equal(failure(testCase.input), testCase.expected.error, testCase.name);
    continue;
  }
  const result = run(testCase.input);
  for (const [key, expected] of Object.entries(testCase.expected)) {
    if (typeof expected === 'number') {
      assert.ok(Math.abs(result[key] - expected) <= Math.abs(expected) * 1e-12 + 1e-300,
        testCase.name + ' ' + key + ': ' + result[key] + ' vs ' + expected);
    } else {
      assert.deepEqual(result[key], expected, testCase.name + ' ' + key);
    }
  }
}

console.log('elo rating change calculator: all checks passed');
