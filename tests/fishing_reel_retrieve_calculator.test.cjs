/* Fishing reel retrieve rate: the gearing geometry, formatting, golden cases
   from an independent Decimal oracle, random identities, validation messages,
   catalog replay and the page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'fishing-reel-retrieve-calculator';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* reel-retrieve-core:start */';
const endMarker = '/* reel-retrieve-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(core), 'the core stays free of DOM access');
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = FishingReelRetrieveCore;', sandbox);
const C = sandbox.module.exports;

const plain = (value) => JSON.parse(JSON.stringify(value));
const run = (ratio, diameter, turns) => plain(C.compute({ ratio, diameter, turns }));
const failure = (ratio, diameter, turns) => {
  try { run(ratio, diameter, turns); } catch (error) { return error.message; }
  return null;
};
const close = (a, b, label, tolerance = 1e-9) => {
  assert.ok(Math.abs(a - b) <= Math.abs(b) * tolerance + 1e-12, label + ' (' + a + ' vs ' + b + ')');
};

// ---- Constants and the accepted ranges.
assert.equal(C.MM_PER_INCH, 25.4);
assert.equal(C.MM_PER_FOOT, 304.8);
assert.deepEqual(plain(C.DEFAULTS), { ratio: '6.2', diameter: '35', turns: '10' });
assert.deepEqual(plain(C.LIMITS.ratio), [1, 20, 'Gear ratio must be from 1 to 20.']);
assert.deepEqual(plain(C.LIMITS.diameter), [10, 150, 'Spool diameter must be from 10 to 150 mm.']);
assert.deepEqual(plain(C.LIMITS.turns), [0.01, 20000, 'Handle turns must be from 0.01 to 20,000.']);

// ---- One handle turn is the gear ratio times the spool circumference.
const base = run('6.2', '35', '10');
close(base.spoolCircumferenceMm, Math.PI * 35, 'spool circumference');
close(base.perTurnMm, 6.2 * Math.PI * 35, 'line per handle turn');
close(base.ipt, 6.2 * Math.PI * 35 / 25.4, 'inches per turn');
close(base.ipt * 25.4, base.perTurnMm, 'IPT and millimetres agree');
close(base.perTurnMm / 10, 68.1725605828985, 'centimetres per turn');
close(base.retrievedM, base.perTurnMm * 10 / 1000, 'ten turns recover ten times one turn');
close(base.retrievedFt, base.perTurnMm * 10 / 304.8, 'feet recovered');
close(base.turnsFor10m * base.perTurnMm, 10000, 'turns for ten metres');
close(base.turnsFor100ft * base.perTurnMm, 30480, 'turns for one hundred feet');
close(base.turnsFor100ft / base.turnsFor10m, 3.048, 'the two turn counts are in the ratio of the lengths');

// ---- Formatting: grouped thousands, fixed digits, trimmed whole numbers.
assert.equal(C.formatFixed(26.839590780669, 2), '26.84');
assert.equal(C.formatFixed(1.236847501413, 2), '1.24');
assert.equal(C.formatFixed(188495.5592153876, 0), '188,496');
assert.equal(C.formatFixed(44.71, 1), '44.7');
assert.equal(C.formatFixed(0, 2), '0.00');
assert.equal(C.formatFixed(-0.0001, 2), '0.00');
assert.equal(C.formatTrim(6.2), '6.2');
assert.equal(C.formatTrim(35), '35');
assert.equal(C.formatTrim(6.25), '6.25');
assert.equal(C.formatTrim(20), '20');

// ---- Golden and boundary values, computed twice: a 50-digit Decimal oracle
// with pi to 50 places, and the page core here.
const ORACLE = [
  ['6.2', '35', '10', 26.839590780669, 681.725605828985, 6.81725605829],
  ['5.3', '40', '10', 26.221167029962, 666.017642561036, 6.66017642561],
  ['8.1', '30', '1', 30.055394284343, 763.40701482232, 0.763407014822],
  ['7.5', '50', '25', 46.381781302999, 1178.097245096172, 29.452431127404],
  ['6.8', '32', '100', 26.913801630754, 683.610561421139, 68.361056142114],
  ['4.9', '45', '50', 27.272487406163, 692.721180116549, 34.636059005827],
  ['1', '10', '1', 1.236847501413, 31.415926535898, 0.031415926536],
  ['20', '150', '20000', 371.054250423991, 9424.77796076938, 188495.5592153876],
  ['6.2', '35', '0.5', 26.839590780669, 681.725605828985, 0.340862802914],
  ['6.2', '35', '20000', 26.839590780669, 681.725605828985, 13634.512116579703],
  ['1.5', '150', '0.25', 27.829068781799, 706.858347057703, 0.176714586764]
];
for (const [ratio, diameter, turns, ipt, perTurnMm, retrievedM] of ORACLE) {
  const result = run(ratio, diameter, turns);
  close(result.ipt, ipt, ratio + ':1 / ' + diameter + ' mm IPT');
  close(result.perTurnMm, perTurnMm, ratio + ':1 / ' + diameter + ' mm per turn');
  close(result.retrievedM, retrievedM, ratio + ':1 / ' + diameter + ' mm / ' + turns + ' turns');
}

// ---- A hundred turns at the same rate is ten times ten turns, and half a turn is half.
close(run('6.2', '35', '100').retrievedM, 10 * run('6.2', '35', '10').retrievedM, 'hundred turns');
close(run('6.2', '35', '0.5').retrievedM * 2, run('6.2', '35', '1').retrievedM, 'half turn');
close(run('12.4', '35', '10').ipt, 2 * run('6.2', '35', '10').ipt, 'double the gearing doubles the rate');
close(run('6.2', '70', '10').ipt, 2 * run('6.2', '35', '10').ipt, 'double the diameter doubles the rate');

// ---- Random settings: the definition holds everywhere in range.
let seed = 20261205;
const random = () => {
  seed = (seed * 1103515245 + 12345) % 2147483648;
  return seed / 2147483648;
};
for (let iteration = 0; iteration < 240; iteration += 1) {
  const ratio = (1 + random() * 19).toFixed(2);
  const diameter = (10 + random() * 140).toFixed(2);
  const turns = (0.01 + random() * 300).toFixed(2);
  const label = 'random ' + ratio + ':1 / ' + diameter + ' mm / ' + turns + ' turns';
  const result = run(ratio, diameter, turns);
  close(result.perTurnMm, Number(ratio) * Math.PI * Number(diameter), label + ' per turn', 1e-12);
  close(result.ipt * 25.4, result.perTurnMm, label + ' IPT', 1e-12);
  close(result.retrievedM * 1000 / Number(turns), result.perTurnMm, label + ' recovery', 1e-9);
  close(result.retrievedFt * 304.8, result.retrievedMm, label + ' feet', 1e-12);
  close(result.turnsFor10m * result.perTurnMm, 10000, label + ' turns for 10 m', 1e-12);
  close(result.turnsFor100ft * result.perTurnMm, 30480, label + ' turns for 100 ft', 1e-12);
  assert.deepEqual(run(ratio, diameter, turns), result, label + ' deterministic');
}

// ---- Validation messages are the page's own wording.
assert.equal(failure('', '35', '10'), 'Enter a gear ratio to calculate the retrieve rate.');
assert.equal(failure('   ', '35', '10'), 'Enter a gear ratio to calculate the retrieve rate.');
assert.equal(failure(null, '35', '10'), 'Enter a gear ratio to calculate the retrieve rate.');
assert.equal(failure('fast', '35', '10'), 'Enter the gear ratio as a number, such as 6.2.');
assert.equal(failure('6.2:1', '35', '10'), 'Enter the gear ratio as a number, such as 6.2.');
assert.equal(failure('0', '35', '10'), 'Gear ratio must be from 1 to 20.');
assert.equal(failure('-2', '35', '10'), 'Gear ratio must be from 1 to 20.');
assert.equal(failure('25', '35', '10'), 'Gear ratio must be from 1 to 20.');
assert.equal(failure('6.2', '', '10'), 'Enter the full spool diameter in millimetres.');
assert.equal(failure('6.2', 'wide', '10'), 'Enter the spool diameter as a number, such as 35.');
assert.equal(failure('6.2', '200', '10'), 'Spool diameter must be from 10 to 150 mm.');
assert.equal(failure('6.2', '5', '10'), 'Spool diameter must be from 10 to 150 mm.');
assert.equal(failure('6.2', '35', ''), 'Enter the number of handle turns.');
assert.equal(failure('6.2', '35', '0'), 'Handle turns must be from 0.01 to 20,000.');
assert.equal(failure('6.2', '35', '20001'), 'Handle turns must be from 0.01 to 20,000.');
assert.equal(failure('6.2', '35', 'many'), 'Enter the handle turns as a number, such as 10.');
assert.equal(failure('1', '10', '1'), null, 'the minimum corner is accepted');
assert.equal(failure('20', '150', '20000'), null, 'the maximum corner is accepted');
assert.equal(failure(' 6.2 ', ' 35 ', ' 10 '), null, 'surrounding space is trimmed');
assert.equal(failure('6.2', '35', '.5'), null, 'a leading point is accepted');

// ---- Catalog record and its cases must agree with the core.
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const pageDirs = fs.readdirSync(path.join(root, 'frontend', 'tools'), { withFileTypes: true })
  .filter((entry) => entry.isDirectory()).length;
assert.equal(catalog.tools.filter((tool) => tool.listed !== false).length, pageDirs,
  'every listed tool record has a page');
assert.equal(catalog.tools.filter((tool) => tool.listed !== false).length, 2523, 'public tools');
assert.equal(catalog.tools.length, 2784, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Sports & Outdoors').length, 68,
  'Sports & Outdoors count');
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record missing');
assert.equal(record.name, 'Fishing Reel Retrieve Rate Calculator');
assert.equal(record.category, 'Sports & Outdoors');
assert.equal(record.subcategory, 'Estimation & calculation');
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.equal(record.listed, true);
assert.equal(record.reviewedAt, null);
assert.equal(record.legacyCategory, null);
assert.ok(record.description.length > 80, 'description is descriptive');
assert.ok(record.guidance.includes('full spool'), 'guidance names the full-spool basis');
assert.ok(record.guidance.includes('drag'), 'guidance separates the gearing rate from drag');
assert.ok(record.method.includes('pi times the diameter'), 'method derives the circumference');
assert.ok(record.method.includes('browser'), 'method documents local execution');
assert.equal(record.sources.length, 0, 'bespoke gearing arithmetic carries no invented citation');
const kinds = (kind) => record.testCases.filter((testCase) => testCase.kind === kind).length;
assert.equal(record.testCases.length, 16, 'catalog case count');
assert.equal(kinds('golden'), 6, 'six golden cases');
assert.equal(kinds('boundary'), 5, 'five boundary cases');
assert.equal(kinds('validation'), 5, 'five validation cases');
for (const testCase of record.testCases) {
  const { ratio, diameter, turns } = testCase.input;
  if (testCase.expectedError) {
    assert.equal(failure(ratio, diameter, turns), testCase.expectedError, testCase.name);
    continue;
  }
  const result = run(ratio, diameter, turns);
  close(result.ipt, testCase.expected.ipt, testCase.name + ' IPT');
  close(result.perTurnMm, testCase.expected.perTurnMm, testCase.name + ' per turn');
  close(result.retrievedM, testCase.expected.retrievedM, testCase.name + ' metres');
}

// The new record's slug, name and aliases must not collide with any other record.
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
assert.equal(new Set(record.aliases).size, record.aliases.length, 'aliases are internally unique');
assert.equal(new Set(record.tags).size, record.tags.length, 'tags are internally unique');
for (const tag of ['fishing', 'reel', 'retrieve-rate', 'ipt']) {
  assert.ok(record.tags.includes(tag), 'new tag present: ' + tag);
}

// ---- Page contract: shared assets, labelled controls, no storage or network.
const markupIds = new Set([...html.matchAll(/\sid="([^"]+)"/g)].map((match) => match[1]));
const requestedIds = [...html.matchAll(/getElementById\("([^"]+)"\)/g)].map((match) => match[1]);
assert.ok(requestedIds.length >= 6, 'the page looks up its controls');
for (const id of requestedIds) assert.ok(markupIds.has(id), 'script looks up a missing element id: ' + id);
assert.ok(/<label for="ratio">/.test(html), 'the ratio field has a visible label');
assert.ok(/<label for="diameter">/.test(html), 'the diameter field has a visible label');
assert.ok(/<label for="turns">/.test(html), 'the turns field has a visible label');
assert.ok(/aria-live="polite"/.test(html), 'results are announced');
assert.ok(/role="alert"/.test(html), 'errors are announced');
assert.ok(/\/assets\/style\.css/.test(html), 'shared stylesheet');
assert.ok(/\/assets\/theme-init\.js/.test(html) && /\/assets\/app\.js/.test(html), 'shared scripts');
assert.ok(/<main>/.test(html) && /<h1>/.test(html), 'landmark and heading');
assert.ok(/min-height:44px/.test(html), 'controls keep a touch-sized target');
assert.ok(/focus-visible/.test(html), 'keyboard focus is visible');
assert.ok(/inputmode="decimal"/.test(html), 'a numeric keyboard is offered on touch');
assert.ok(/<form id="retrieve-form" novalidate>/.test(html), 'the form is a real form and does not native-validate');
assert.ok(/<dl class="all" id="details"><\/dl>/.test(html), 'the detail list is present');
assert.ok(/\.all-row\{[^}]*display:flex/.test(html), 'detail rows are flex rows that wrap on narrow screens');
assert.equal((html.match(/<input\b/g) || []).length, 3, 'three inputs: ratio, diameter and turns');
assert.ok(!/fetch\s*\(|XMLHttpRequest|localStorage|sessionStorage|indexedDB|sendBeacon|new Function|eval\s*\(/.test(html),
  'no network, storage or dynamic evaluation');
assert.ok(!/https?:\/\//.test(html), 'no external URLs');
assert.ok(!/<img\b|<iframe\b|@import/.test(html), 'no foreign assets');
assert.ok(!/[^\x00-\x7F]/.test(html), 'the page source stays ASCII');

console.log('fishing reel retrieve rate: gearing geometry, 240 random settings, 16 catalog cases and the page contract pass');
