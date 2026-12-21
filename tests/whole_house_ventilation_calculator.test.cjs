/* Whole-house ventilation rate calculator: parsing and validation, the ASHRAE
   62.2 rate equation, the published Table 4.1a grid, the SI equation, the
   blower-door infiltration credit and cap, catalog replay and the page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'whole-house-ventilation-calculator';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* vent-core:start */';
const endMarker = '/* vent-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(core), 'the core stays free of DOM access');
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = VentCore;', sandbox);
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
const base = { floorArea: '2000', bedrooms: '3', occupants: '4', system: 'balanced', q50: '0', wsf: '0.60', height: '20' };
const spec = (over) => Object.assign({}, base, over);

// ---- Exported contract and the published constants.
assert.equal(C.AREA_COEFFICIENT, 0.03, 'Section 4.1.1 area coefficient, cfm per sq ft');
assert.equal(C.PERSON_CFM, 7.5, 'cfm per assumed occupant');
assert.equal(C.Q50_FACTOR, 0.052, 'Equation 4-3 single-point leak factor');
assert.equal(C.HEIGHT_EXPONENT, 0.4, 'z = 0.4');
assert.equal(C.REFERENCE_HEIGHT, 8.2, 'Hr = 8.2 ft');
assert.equal(C.CREDIT_CAP, 2 / 3, 'the credit is capped at two thirds of Qtot');
assert.equal(C.UNBALANCED_EXCEPTION, 15, '15 cfm unbalanced exception');
assert.deepEqual(plain(C.SYSTEMS), ['balanced', 'unbalanced']);
assert.deepEqual(plain(C.LIMITS).floorArea, { min: 100, max: 20000, message: 'The conditioned floor area must be between 100 and 20,000 square feet.' });
assert.equal(C.parseNumber(' 12.5 ', 'value'), 12.5);
assert.equal(C.parseNumber('12,5', 'value'), 12.5);
assert.equal(C.parseCount('3', 'bedrooms', 'bedrooms'), 3);
assert.equal(C.round(0.05, 1), 0.1, 'rounding is half up');
assert.equal(C.show(47, 1), '47');
assert.equal(C.show(19.6, 1), '19.6');
assert.equal(C.commas('2000'), '2,000');

// ---- The default page state: 2,000 sq ft, three bedrooms, four occupants.
const house = run(base);
assert.equal(house.big, '90 cfm');
assert.equal(house.sub, 'continuous whole-dwelling rate for 3 bedrooms in 2,000 sq ft');
assert.equal(house.areaTermText, '60 cfm', '0.03 x 2,000');
assert.equal(house.bedroomTermText, '30 cfm', '7.5 x (3 + 1)');
assert.equal(house.qtotText, '90 cfm');
assert.equal(house.qextraText, '0 cfm');
assert.equal(house.qinfText, 'none');
assert.equal(house.creditText, '0 cfm');
assert.equal(house.qfanText, '90 cfm');
assert.equal(house.assumedOccupants, 4);
assert.equal(house.warning, null);
assert.equal(house.rows.length, 7);
assert.deepEqual(house.rows.map((row) => row[0]), [
  'Floor-area term, 0.03 x 2,000 sq ft', 'Bedroom term, 7.5 x (bedrooms + 1)',
  'Total required rate, Qtot', 'Extra for occupants', 'Infiltration credit, Qinf',
  'Credit applied, Phi x Qinf', 'Required fan rate, Qfan'
]);
assert.ok(Math.abs(house.qtot - 90) < 1e-9, 'Qtot = 0.03 A + 7.5 (Nbr + 1)');

// ---- The published Table 4.1a grid (I-P, cfm), every row and bedroom count.
const TABLE_4_1A = [
  [500, [30, 38, 45, 53, 60]],
  [1000, [45, 53, 60, 68, 75]],
  [1500, [60, 68, 75, 83, 90]],
  [2000, [75, 83, 90, 98, 105]],
  [2500, [90, 98, 105, 113, 120]],
  [3000, [105, 113, 120, 128, 135]],
  [3500, [120, 128, 135, 143, 150]],
  [4000, [135, 143, 150, 158, 165]],
  [4500, [150, 158, 165, 173, 180]],
  [5000, [165, 173, 180, 188, 195]]
];
for (const [upper, row] of TABLE_4_1A) {
  for (let bedrooms = 1; bedrooms <= 5; bedrooms += 1) {
    const result = run(spec({ floorArea: String(upper), bedrooms: String(bedrooms), occupants: String(bedrooms + 1) }));
    assert.equal(Math.ceil(result.qtot - 1e-9), row[bedrooms - 1],
      'Table 4.1a entries are the equation rounded up: ' + upper + ' sq ft, ' + bedrooms + ' bedrooms');
    assert.equal(result.qtotText, C.show(result.qtot, 1) + ' cfm', 'the page prints the unrounded equation value');
  }
}

// ---- The SI edition of the same equation (0.15 A + 3.5 (Nbr + 1) L/s).
const SQM_PER_SQFT = 0.09290304;
const LS_PER_CFM = 0.471947443;
for (const [area, bedrooms] of [[100, 1], [900, 2], [2000, 3], [4200, 5], [20000, 12]]) {
  const result = run(spec({ floorArea: String(area), bedrooms: String(bedrooms), occupants: String(bedrooms + 1) }));
  const si = 0.15 * area * SQM_PER_SQFT + 3.5 * (bedrooms + 1);
  const converted = result.qtot * LS_PER_CFM;
  assert.ok(Math.abs(si - converted) / converted < 0.025, 'the I-P and SI equations agree within 2.5 percent');
}

// ---- Higher occupant density adds 7.5 cfm per person above bedrooms + 1.
const crowded = run(spec({ occupants: '6' }));
assert.equal(crowded.extraPeople, 2);
assert.equal(crowded.qextraText, '15 cfm');
assert.equal(crowded.qfanText, '105 cfm');
assert.equal(crowded.warning, null);
const sparse = run(spec({ floorArea: '1800', occupants: '2' }));
assert.equal(sparse.extraPeople, 0, 'a lower occupant density is not credited');
assert.equal(sparse.qfan, sparse.qtot, 'the rate is unchanged below bedrooms + 1');
assert.match(sparse.warning, /authority's approval/);

// ---- Blower-door infiltration credit, the two-thirds cap and the Phi factor.
const capped = run(spec({ q50: '1500', wsf: '0.63' }));
assert.equal(capped.capped, true);
assert.equal(capped.qinfText, '60 cfm', 'capped at two thirds of 90 cfm');
assert.equal(capped.creditText, '60 cfm', 'a balanced system subtracts the full credit');
assert.equal(capped.qfanText, '30 cfm');
assert.match(capped.warning, /capped at two thirds of Qtot: 60 cfm, down from 70\.2 cfm/);
assert.ok(capped.qinfRaw > capped.qinfCap);

const reference = run(spec({ q50: '650', wsf: '0.63', height: '8.2' }));
assert.equal(reference.capped, false);
assert.ok(Math.abs(reference.qinfRaw - 0.052 * 650 * 0.63) < 1e-9, 'height 8.2 ft is the reference');
assert.equal(reference.qinfText, '21.3 cfm');
assert.equal(reference.qfanText, '68.7 cfm');
assert.equal(reference.warning, null);

const unbalanced = run(spec({ system: 'unbalanced', q50: '800', wsf: '0.60', height: '8.2' }));
const expectedInfiltration = 0.052 * 800 * 0.60;
assert.ok(Math.abs(unbalanced.qinf - expectedInfiltration) < 1e-9);
assert.ok(Math.abs(unbalanced.phi - expectedInfiltration / 90) < 1e-9, 'Phi = Qinf / Qtot when unbalanced');
assert.ok(Math.abs(unbalanced.credit - expectedInfiltration * expectedInfiltration / 90) < 1e-9);
assert.equal(unbalanced.qinfText, '25 cfm', '24.96 rounds to 25 at one decimal');
assert.equal(unbalanced.creditText, '6.9 cfm');
assert.equal(unbalanced.qfanText, '83.1 cfm');

// ---- The published 62.2-2016 worksheet example: 1,500 cfm50 at wsf 0.63 and a
// 1.06 height factor gives 52 cfm; 650 cfm50 gives 22.6 cfm.
const factorHeight = 8.2 * Math.pow(1.06, 2.5);
const worksheet = run(spec({ q50: '1500', wsf: '0.63', height: String(factorHeight) }));
assert.ok(Math.abs(worksheet.qinfRaw - 52.0884) < 0.01, 'the worksheet prints 52 cfm');
assert.equal(Math.round(worksheet.qinfRaw), 52);
const worksheetSmall = run(spec({ q50: '650', wsf: '0.63', height: String(factorHeight) }));
assert.ok(Math.abs(worksheetSmall.qinfRaw - 22.5718) < 0.01, 'the worksheet prints 22.6 cfm');
assert.equal(worksheetSmall.qinfText, '22.6 cfm');

// ---- The 15 cfm unbalanced exception and the cap warning taking precedence.
const exception = run(spec({ floorArea: '300', bedrooms: '1', occupants: '2', system: 'unbalanced', q50: '500', wsf: '0.60', height: '8.2' }));
assert.equal(exception.capped, false);
assert.ok(exception.qfan <= 15);
assert.equal(exception.qfanText, '13.9 cfm');
assert.match(exception.warning, /15 cfm or less for an unbalanced system/);
const cappedBeforeException = run(spec({ floorArea: '400', bedrooms: '1', occupants: '2', system: 'unbalanced', q50: '2000', wsf: '0.60', height: '8.2' }));
assert.equal(cappedBeforeException.qinfText, '18 cfm');
assert.equal(cappedBeforeException.qfanText, '15 cfm');
assert.match(cappedBeforeException.warning, /capped at two thirds/, 'the cap warning is reported first');

// ---- Seeded trials against an independent re-derivation in this file.
const seeded = (() => {
  let state = 202612201900;
  return () => {
    state = (state * 1664525 + 1013904223) % 4294967296;
    return state / 4294967296;
  };
})();
for (let trial = 0; trial < 250; trial += 1) {
  const area = Math.round((100 + seeded() * 19900) * 10) / 10;
  const bedrooms = 1 + Math.floor(seeded() * 12);
  const occupants = 1 + Math.floor(seeded() * 30);
  const system = seeded() < 0.5 ? 'balanced' : 'unbalanced';
  const q50 = Math.round(seeded() * 10000 * 10) / 10;
  const wsf = Math.round((0.3 + seeded() * 0.7) * 100) / 100;
  const height = Math.round((8 + seeded() * 32) * 10) / 10;
  const result = run({ floorArea: String(area), bedrooms: String(bedrooms), occupants: String(occupants),
    system, q50: String(q50), wsf: String(wsf), height: String(height) });
  const assumed = bedrooms + 1;
  const qtot = 0.03 * area + 7.5 * assumed;
  const extra = Math.max(0, occupants - assumed) * 7.5;
  const raw = q50 > 0 ? 0.052 * q50 * wsf * Math.exp(0.4 * Math.log(height / 8.2)) : 0;
  const cap = qtot * 2 / 3;
  const inf = raw > cap ? cap : raw;
  const phi = system === 'balanced' ? 1 : inf / qtot;
  const qfan = qtot + extra - phi * inf;
  assert.ok(Math.abs(result.qtot - qtot) < 1e-8, 'Qtot from the standard equation');
  assert.ok(Math.abs(result.qextra - extra) < 1e-8, 'occupant addition');
  assert.ok(Math.abs(result.qinf - inf) < 1e-8, 'credit after the two-thirds cap');
  assert.ok(Math.abs(result.phi - phi) < 1e-9, 'Phi');
  assert.ok(Math.abs(result.qfan - qfan) < 1e-7, 'Qfan = Qtot + Qextra - Phi Qinf');
  assert.ok(result.qfan > 0, 'a positive fan rate');
  assert.ok(result.credit <= cap + 1e-9, 'the credit never exceeds two thirds of Qtot');
  assert.ok(result.qinf <= cap + 1e-9);
  assert.equal(result.rows.length, 7);
  assert.ok(result.warning === null || typeof result.warning === 'string');
  assert.equal(result.qinfText, q50 > 0 ? C.show(inf, 1) + ' cfm' : 'none');
  assert.equal(result.qfanText, C.show(qfan, 1) + ' cfm');
}

// ---- Validation and the field names an operator sees marked.
assert.equal(failure(base), null);
assert.equal(failure(spec({ floorArea: '' })), 'Enter a number for the conditioned floor area.');
assert.equal(failure(spec({ floorArea: 'abc' })), 'Enter a number for the conditioned floor area.');
assert.equal(fieldOf(spec({ floorArea: '99' })), 'floorArea');
assert.equal(failure(spec({ floorArea: '99' })), 'The conditioned floor area must be between 100 and 20,000 square feet.');
assert.equal(failure(spec({ floorArea: '20001' })), 'The conditioned floor area must be between 100 and 20,000 square feet.');
assert.equal(failure(spec({ bedrooms: '2.5' })), 'Enter a whole number of bedrooms.');
assert.equal(fieldOf(spec({ bedrooms: '2.5' })), 'bedrooms');
assert.equal(failure(spec({ bedrooms: '0' })), 'The bedroom count must be between 1 and 12.');
assert.equal(failure(spec({ bedrooms: '13' })), 'The bedroom count must be between 1 and 12.');
assert.equal(failure(spec({ occupants: '0' })), 'The occupant count must be between 1 and 30.');
assert.equal(failure(spec({ occupants: '-2' })), 'The occupant count must be between 1 and 30.');
assert.equal(fieldOf(spec({ system: 'mixed' })), 'system');
assert.equal(failure(spec({ system: 'mixed' })), 'Choose a balanced or an unbalanced ventilation system.');
assert.equal(failure(spec({ q50: '-5' })), 'The blower-door result must be between 0 and 10,000 cfm50.');
assert.equal(failure(spec({ q50: '10001' })), 'The blower-door result must be between 0 and 10,000 cfm50.');
assert.equal(failure(spec({ wsf: '1.2' })), 'The weather and shielding factor must be between 0.30 and 1.00.');
assert.equal(failure(spec({ height: '7' })), 'The building height must be between 8 and 40 ft.');
assert.equal(failure(spec({ height: 'abc' })), 'Enter a number for the building height.');
assert.equal(fieldOf(spec({ height: 'abc' })), 'height');

// ---- The catalog record.
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record exists');
assert.equal(record.name, 'Whole-House Ventilation Rate Calculator');
assert.equal(record.category, 'Home Systems');
assert.equal(record.subcategory, 'Estimation & calculation');
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.equal(record.reviewedAt, null);
assert.equal(record.listed, true);
assert.ok(record.method.length > 700, 'method paragraph describes the model');
assert.match(record.method, /0\.03 x Afloor \+ 7\.5/);
assert.match(record.method, /0\.052 x Q50/);
assert.equal(record.sources.length, 4);
for (const source of record.sources) {
  assert.ok(/^https:\/\//.test(source.url), 'source URL is https');
  assert.ok(source.title.length > 60, 'source title is specific');
}
assert.ok(record.sources.some((source) => /Standard 62\.2-2013/.test(source.title)), 'the rate equation is cited');
assert.ok(record.sources.some((source) => /Addendum h/.test(source.title)), 'the Phi factor equation is cited');
assert.ok(record.sources.some((source) => /NIST Technical Note 2046/.test(source.title)), 'the credit limit is cited');
assert.ok(record.sources.some((source) => /Worksheet/.test(source.title)), 'the worked example is cited');
assert.equal(record.testCases.length, 30);
assert.equal(record.testCases.filter((test) => test.kind === 'golden').length, 11);
assert.equal(record.testCases.filter((test) => test.kind === 'boundary').length, 7);
assert.equal(record.testCases.filter((test) => test.kind === 'validation').length, 12);
assert.equal(new Set(record.tags).size, record.tags.length, 'tags are unique');
assert.equal(new Set(record.aliases).size, record.aliases.length, 'aliases are unique');
for (const tag of record.tags) assert.equal(tag, tag.toLowerCase(), 'tags are lowercase');
for (const tag of ['home-systems', 'hvac', 'ventilation', 'ashrae-62-2']) {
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
assert.equal(catalog.tools.length, 3131, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2869, 'public total');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Home Systems').length, 82, 'Home Systems count');

// ---- Replay every catalog case.
const KEYS = ['big', 'sub', 'warning', 'areaTermText', 'bedroomTermText', 'qtotText', 'qextraText',
  'qinfText', 'creditText', 'qfanText'];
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
    assert.ok(KEYS.includes(key) || key === 'rows', 'known expected key: ' + key);
    if (key === 'rows') {
      assert.equal(JSON.stringify(result.rows), JSON.stringify(want), testCase.name + ': rows');
      continue;
    }
    assert.equal(result[key], want, testCase.name + ': ' + key);
  }
  replayed += 1;
}
assert.equal(replayed, record.testCases.length);

// ---- Page contract: shared assets, labelled controls, no storage or network.
const markupIds = new Set([...html.matchAll(/\sid="([^"]+)"/g)].map((match) => match[1]));
const requestedIds = [...html.matchAll(/getElementById\("([^"]+)"\)/g)].map((match) => match[1]);
assert.ok(requestedIds.length >= 4, 'the page looks up its result panels');
for (const id of requestedIds) assert.ok(markupIds.has(id), 'script looks up a missing element id: ' + id);
assert.ok(/var ids = \["area", "bedrooms", "occupants", "system", "q50", "wsf", "height"\]/.test(html),
  'the control ids are listed once');
for (const key of ['area', 'bedrooms', 'occupants', 'system', 'q50', 'wsf', 'height']) {
  assert.ok(markupIds.has('in-' + key), 'the control exists: in-' + key);
  assert.ok(new RegExp('<label for="in-' + key + '"').test(html), 'control has a visible label: in-' + key);
}
assert.ok(/<select id="in-system"/.test(html), 'the system type is a labelled select');
assert.ok(/<option value="balanced" selected>Balanced<\/option>/.test(html), 'balanced is the default');
assert.ok(/<option value="unbalanced">Unbalanced<\/option>/.test(html), 'unbalanced is offered');
assert.ok(/aria-describedby="help"/.test(html), 'the inputs explain their ranges');
assert.ok(/aria-live="polite"/.test(html), 'results are announced');
assert.ok(/role="alert"/.test(html), 'errors are announced');
assert.ok(/\/assets\/style\.css/.test(html), 'shared stylesheet');
assert.ok(/\/assets\/theme-init\.js/.test(html) && /\/assets\/app\.js/.test(html), 'shared scripts');
assert.ok(/<main>/.test(html) && /<h1>/.test(html), 'landmark and heading');
assert.ok(/min-height:44px/.test(html), 'controls keep a touch-sized target');
assert.ok(/focus-visible/.test(html), 'keyboard focus is visible');
assert.ok(/setAttribute\("aria-invalid"/.test(html), 'invalid input is marked');
assert.ok(/<p class="warn" id="warn" hidden>/.test(html), 'the warning starts hidden');
assert.ok(/\.warn\[hidden\]\{display:none\}/.test(html), 'a hidden warning is really removed');
assert.ok(/addEventListener\("input"/.test(html) && /addEventListener\("change"/.test(html), 'edits re-render');
assert.ok(/key\.textContent = row\[0\]/.test(html), 'labels are written as text, not markup');
assert.ok(!/innerHTML/.test(html), 'no markup is assembled from values');
assert.ok(!/fetch\s*\(|XMLHttpRequest|localStorage|sessionStorage|indexedDB|sendBeacon|new Function|eval\s*\(/.test(html),
  'no network, storage or dynamic evaluation');
assert.ok(!/https?:\/\//.test(html), 'no external URLs');
assert.ok(!/<img\b|<iframe\b|@import/.test(html), 'no foreign assets');
assert.ok(!/class="back"|&larr;/.test(html), 'the shell owns the back link');
assert.ok(!/[^\x00-\x7F]/.test(html), 'the page source stays ASCII');

console.log('whole-house ventilation: 50 Table 4.1a entries, 250 seeded trials, 30 catalog cases and the page contract pass');
