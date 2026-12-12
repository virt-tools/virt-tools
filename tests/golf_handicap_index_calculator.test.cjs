/* Regression checks for the golf handicap index core and page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const slug = 'golf-handicap-index-calculator';
const root = path.resolve(__dirname, '..');
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const start = html.indexOf('/* golf-index-core:start */');
const end = html.indexOf('/* golf-index-core:end */');
assert.ok(start > -1 && end > start, 'golf index core markers missing');
const core = html.slice(start, end + '/* golf-index-core:end */'.length);

const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = GolfIndexCore;', sandbox);
const C = sandbox.module.exports;

const near = (actual, expected, label) => {
  assert.ok(Math.abs(actual - expected) <= 1e-9, `${label}: expected ${expected}, got ${actual}`);
};
const run = (rounds, low) => C.calculate({ rounds, low });
const line = (score, rating, slope) => `${score}, ${rating.toFixed(1)}, ${slope}`;
const lines = (rounds) => rounds.map((r) => line(...r)).join('\n');
const refused = (rounds, low, pattern) => {
  assert.throws(() => run(rounds, low), pattern);
};

// ---- Catalog record and its cases.
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record missing');
assert.equal(catalog.tools.length, 2908, 'catalog total');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2646, 'public total');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Sports & Outdoors').length, 74, 'Sports & Outdoors count');
assert.equal(record.name, 'Golf Handicap Index Calculator');
assert.equal(record.category, 'Sports & Outdoors');
assert.equal(record.subcategory, 'Estimation & calculation');
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.equal(record.reviewedAt, null);
assert.equal(record.listed, true);
assert.equal(record.sources.length, 1, 'one citation');
assert.ok(/^https:\/\//.test(record.sources[0].url), 'citation URL is absolute');
assert.ok(/Rules of Handicapping/.test(record.sources[0].title), 'citation names the rules');
assert.equal(record.testCases.length, 19, '19 catalog cases');
assert.equal(record.testCases.filter((entry) => entry.kind === 'golden').length, 8, '8 golden cases');
assert.equal(record.testCases.filter((entry) => entry.kind === 'boundary').length, 4, '4 boundary cases');
assert.equal(record.testCases.filter((entry) => entry.kind === 'validation').length, 7, '7 validation cases');

let replayed = 0;
for (const testCase of record.testCases) {
  if (testCase.expected.error) {
    assert.throws(() => run(testCase.input.rounds, testCase.input.low),
      (error) => error.message === testCase.expected.error, 'refusal: ' + testCase.name);
    replayed += 1;
    continue;
  }
  const result = run(testCase.input.rounds, testCase.input.low);
  for (const key of ['count', 'used', 'adjustment', 'average', 'index', 'capped', 'plus', 'lowUsed', 'ignoredLow']) {
    if (testCase.expected[key] !== undefined) {
      assert.equal(result[key], testCase.expected[key], testCase.name + ': ' + key);
    }
  }
  replayed += 1;
}
assert.equal(replayed, 19, 'every catalog case replayed');

// ---- Differentials: the textbook formula, one decimal, halves up.
const official = lines([[87, 69.0, 134], [87, 69.0, 133], [89, 69.0, 136]]);
const officialRun = run(official, '');
assert.deepEqual(Array.from(officialRun.rounds, (row) => row.differential), [15.2, 15.3, 16.6], 'three published differentials');
assert.equal(officialRun.used, 1);
assert.equal(officialRun.adjustment, -2);
near(officialRun.index, 13.2, 'official 13.2 initial index');

// 113 / 128 * 13.6 = 12.00625, so the differential is 12.0 and not 12.1.
const single = run('85, 71.4, 128\n85, 71.4, 128\n85, 71.4, 128');
assert.equal(single.rounds[0].differential, 12.0);

// An exact half rounds up toward positive infinity in both directions.
assert.equal(run('77, 69.5, 150\n90, 69.5, 150\n95, 69.5, 150').rounds[0].differential, 5.7);
assert.equal(run('62, 69.5, 150\n90, 69.5, 150\n95, 69.5, 150').rounds[0].differential, -5.6);
assert.equal(C.roundFraction(-115, 10), -11, 'negative half rounds toward zero-then-up, i.e. -11.5 -> -11');
assert.equal(C.roundFraction(115, 10), 12);
assert.equal(C.roundFraction(114, 10), 11);

// ---- The fewer-than-20 table, one row per count.
const table = {
  3: [1, -2], 4: [1, -1], 5: [1, 0], 6: [2, -1], 7: [2, 0], 8: [2, 0],
  9: [3, 0], 10: [3, 0], 11: [3, 0], 12: [4, 0], 13: [4, 0], 14: [4, 0],
  15: [5, 0], 16: [5, 0], 17: [6, 0], 18: [6, 0], 19: [7, 0], 20: [8, 0]
};
for (let n = 3; n <= 20; n += 1) {
  const rounds = lines([...Array(n)].map((_, index) => (index < 2 ? [81, 69.0, 136] : [89, 69.0, 113])));
  const result = run(rounds, '');
  assert.equal(result.count, n, `count ${n}`);
  assert.equal(result.used, table[n][0], `differentials used at ${n}`);
  assert.equal(result.adjustment, table[n][1], `table adjustment at ${n}`);
  near(result.index, result.average + result.adjustment, `index is average plus adjustment at ${n}`);
}

// The ninth-lowest differential never enters a 19-round record.
const nineteen = lines([...Array(7).fill([80, 69.0, 104]), [81, 69.0, 136], ...Array(11).fill([89, 69.0, 113])]);
const nineteenRun = run(nineteen, '');
assert.equal(nineteenRun.used, 7);
near(nineteenRun.average, 11.7, '19 rounds use seven, so 11.7 rather than 11.8');

// ---- The caps, including both boundaries.
const twenty = (differentialLine, count) => lines([...Array(count || 20)].fill(differentialLine));
const noCap = run(twenty([81, 69.0, 104]), '10.0'); // average 13.0, exactly +3.0 over the low
near(noCap.index, 13.0, 'exactly +3.0 is not capped');
assert.equal(noCap.capped, 'none');
const soft = run(twenty([85, 69.0, 113]), '10.0'); // average 16.0, +6.0 over the low
assert.equal(soft.capped, 'soft');
near(soft.index, 14.5, 'soft cap halves the increase above 3.0');
const atLimit = run(twenty([87, 69.0, 120]), '10.0'); // average 17.0, +7.0 -> soft value 15.0
assert.equal(atLimit.capped, 'soft', 'a soft result exactly 5.0 over the low is not a hard cap');
near(atLimit.index, 15.0, 'soft cap lands exactly on the hard limit');
const hard = run(twenty([87, 69.0, 113]), '10.0'); // average 18.0, +8.0 -> soft 15.5, hard 15.0
assert.equal(hard.capped, 'hard');
near(hard.index, 15.0, 'hard cap holds the index 5.0 over the low');

// A low index needs the full 20-score record.
const early = run(official, '5.0');
assert.equal(early.lowUsed, false);
assert.equal(early.ignoredLow, true);
near(early.index, 13.2, 'the table calculation is unchanged when the low is ignored');

// ---- Plus handicaps and the 54.0 maximum.
const plus = run(lines([[66, 69.0, 136], [67, 69.0, 136], [68, 69.0, 136]]), '');
assert.equal(plus.plus, true);
near(plus.index, -4.5, 'negative index');
const maximum = run(lines([[130, 70.0, 113], [132, 70.0, 113], [128, 70.0, 113]]), '');
assert.equal(maximum.capped, 'maximum');
near(maximum.index, 54.0, 'held to the maximum');

// ---- The shipped sample calculates cleanly on load.
const sampleValue = html.match(/<textarea id="in-rounds"[^>]*>([\s\S]*?)<\/textarea>/)[1].trim();
const sample = run(sampleValue, '');
assert.equal(sample.count, 8, 'the sample has eight rounds');
near(sample.index, 10.4, 'the sample index');
assert.ok(sample.rounds.every((row) => Number.isFinite(row.differential)), 'every sample differential is finite');

// ---- Rejections name the line and the field.
refused('', '', /Enter at least 3 rounds\./);
refused('87, 69.0, 134\n87, 69.0, 133', '', /Enter at least 3 rounds; a Handicap Index needs three score differentials\./);
refused(lines([...Array(21)].fill([89, 69.0, 113])), '', /Enter at most 20 rounds/);
refused('87, 69.0, 134\n87, 69.0\n89, 69.0, 136', '', /Round 2: enter the score, course rating and slope rating separated by commas\./);
refused('87, 69.0, 134\n87, 69.0, 133\n89, 69.0', '', /Round 3: enter the score/);
refused('87.5, 69.0, 134\n87, 69.0, 133\n89, 69.0, 136', '', /Round 1: score must be a whole number\./);
refused('87, 69.0, 134\n87, 69.0, 133\n89, 69.0, 136', 'nine', /Low Handicap Index must be a number with at most one decimal\./);
refused('87, 69.0, 134\n87, 69.0, 133\n89, 69.0, 136', '55', /Low Handicap Index must be from -10\.0 to 54\.0\./);
refused('87, 69.0, 134\n87, 69.0, 133\n89, 69.0, 136', '-10.1', /Low Handicap Index must be from -10\.0 to 54\.0\./);
refused('29, 69.0, 134\n87, 69.0, 133\n89, 69.0, 136', '', /Round 1: score must be from 30 to 150\./);
refused('151, 69.0, 134\n87, 69.0, 133\n89, 69.0, 136', '', /Round 1: score must be from 30 to 150\./);
refused('87, 49.9, 134\n87, 69.0, 133\n89, 69.0, 136', '', /Round 1: course rating must be from 50\.0 to 80\.0\./);
refused('87, 80.1, 134\n87, 69.0, 133\n89, 69.0, 136', '', /Round 1: course rating must be from 50\.0 to 80\.0\./);
refused('87, 69.05, 134\n87, 69.0, 133\n89, 69.0, 136', '', /Round 1: course rating must be a number with at most one decimal\./);
refused('87, 69.0, 54\n87, 69.0, 133\n89, 69.0, 136', '', /Round 1: slope rating must be from 55 to 155\./);
refused('87, 69.0, 156\n87, 69.0, 133\n89, 69.0, 136', '', /Round 1: slope rating must be from 55 to 155\./);
refused('87, 69.0, 128.5\n87, 69.0, 133\n89, 69.0, 136', '', /Round 1: slope rating must be a whole number\./);

// Blank lines are ignored, and boundary values are accepted.
assert.equal(run('\n' + official + '\n\n', '').count, 3, 'blank lines are skipped');
assert.equal(run('30, 50.0, 55\n30, 50.0, 55\n30, 50.0, 55', '').count, 3, 'minimum values accepted');
assert.equal(run('150, 80.0, 155\n150, 80.0, 155\n150, 80.0, 155', '').index, 49.0, 'maximum values accepted');
assert.equal(run(official, '-10.0').lowIndex, -10, 'a plus low index is accepted');
assert.equal(run(twenty([81, 69.0, 104]), '54').lowIndex, 54, 'the maximum low index is accepted');

// ---- The slug, name and aliases belong to one record only.
const owners = new Map();
for (const tool of catalog.tools) {
  for (const value of [tool.name, ...(tool.aliases || [])]) {
    const key = String(value).toLowerCase();
    if (!owners.has(key)) owners.set(key, new Set());
    owners.get(key).add(tool.slug);
  }
}
for (const value of [record.name, ...record.aliases]) {
  assert.equal(owners.get(String(value).toLowerCase()).size, 1, 'unique name or alias: ' + value);
}
assert.equal(new Set(record.aliases).size, record.aliases.length, 'aliases are internally unique');
assert.equal(new Set(record.tags).size, record.tags.length, 'tags are internally unique');

// ---- Page contract.
assert.ok(/<html lang="en">/.test(html), 'language attribute');
assert.ok(/name="viewport"/.test(html), 'viewport meta');
assert.ok(html.includes('/assets/style.css'), 'shared stylesheet');
assert.ok(html.includes('/assets/app.js'), 'shared shell script');
assert.ok(html.includes('/assets/theme-init.js'), 'theme bootstrap');
assert.equal((html.match(/<h1>/g) || []).length, 1, 'exactly one h1');
assert.ok(html.includes('id="site-header"'), 'shared header mount');
assert.ok(/<form id="ghi-form" novalidate>/.test(html), 'form contract');
assert.ok(/<button type="submit">Calculate Handicap Index<\/button>/.test(html), 'submit button');
for (const id of ['in-rounds', 'in-low', 'err', 'out', 'summary', 'rounds', 'rounds-title']) {
  assert.ok(html.includes(`id="${id}"`), 'missing element ' + id);
}
for (const field of ['in-rounds', 'in-low']) {
  assert.ok(new RegExp(`<label class="f" for="${field}">`).test(html), 'labelled field ' + field);
}
const ids = [...html.matchAll(/\sid="([^"]+)"/g)].map((match) => match[1]);
assert.equal(new Set(ids).size, ids.length, 'element ids are unique');
for (const match of html.matchAll(/getElementById\("([^"]+)"\)/g)) {
  assert.ok(ids.includes(match[1]), 'script looks up a missing id: ' + match[1]);
}
assert.ok(!/document\.write|innerHTML|insertAdjacentHTML/.test(html), 'no raw HTML sinks');
assert.ok(!/localStorage|sessionStorage|indexedDB/.test(html), 'no browser storage');
assert.ok(!/\bfetch\(|XMLHttpRequest/.test(html), 'no network calls');
assert.ok(!/\beval\s*\(|new Function\s*\(/.test(html), 'no runtime compilation');
assert.ok(!/\son[a-z]+\s*=/.test(html.replace(/<script[\s\S]*?<\/script>/g, '')), 'no inline handlers');
assert.ok(!html.includes('\u0000'), 'no NUL bytes');
assert.ok(!/class="back"/.test(html), 'no page-level back link');
assert.ok(!/https?:\/\//.test(html.replace(/<meta name="description"[^>]*>/, '')), 'the page itself is offline');
assert.ok(/aria-live="polite"/.test(html), 'a polite live region');
assert.ok(/aria-invalid/.test(html), 'the error path marks the field');
assert.ok(/@media \(max-width:560px\)/.test(html), 'the form stacks on a phone');

console.log(`${slug}: 19 catalog cases, 18 table rows, 4 cap boundaries, the plus handicap, the 54.0 maximum, ` +
  'the rounding ties and the page contract agreed');
