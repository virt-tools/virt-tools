/* Aggregate specific gravity and absorption: an independent exact-rational model,
   the three published AASHTO T 85 sample rows, catalog replay and the page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'aggregate-specific-gravity-calculator';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* aggregate-specific-gravity-core:start */';
const endMarker = '/* aggregate-specific-gravity-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\.|fetch\(|localStorage|navigator\./.test(core), 'the core stays free of DOM and network access');
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = AggregateSpecificGravityCore;', sandbox);
const C = sandbox.module.exports;

const plain = (value) => JSON.parse(JSON.stringify(value));
const run = (input) => plain(C.solve(input));
const failure = (input) => {
  try { C.solve(input); } catch (error) { return error.message; }
  return null;
};

// ---- An independent model: exact hundredths as BigInt, half-up rounding, never
// calling the shipped core.
function hundredths(text) {
  const match = /^(\d+)(?:\.(\d{1,2}))?$/.exec(String(text).trim());
  if (!match) return null;
  const frac = (match[2] || '').padEnd(2, '0');
  return BigInt(match[1]) * 100n + BigInt(frac);
}
function rounded(num, den, places) {
  const scale = 10n ** BigInt(places);
  const scaled = num * scale;
  return (scaled * 2n + den) / (2n * den);
}
function show(value, places) {
  const digits = value.toString().padStart(places + 1, '0');
  return places === 0 ? digits : digits.slice(0, -places) + '.' + digits.slice(-places);
}
function oracle(input) {
  const A = hundredths(input.dry);
  const B = hundredths(input.ssd);
  const C = hundredths(input.wet);
  const displaced = B - C;
  const solid = A - C;
  const absorbed = B - A;
  return {
    gsb: Number(show(rounded(A, displaced, 3), 3)),
    gsbSsd: Number(show(rounded(B, displaced, 3), 3)),
    gsa: Number(show(rounded(A, solid, 3), 3)),
    absorption: Number(show(rounded(absorbed * 100n, A, 2), 2)),
    absorptionReported: Number(show(rounded(absorbed * 100n, A, 1), 1)),
    displaced: Number(show(displaced, 2)),
    solid: Number(show(solid, 2)),
    absorbed: Number(show(absorbed, 2))
  };
}

// ---- The published worked rows, pinned to the reported figures.
const PUBLISHED = [
  [{ dry: '2030.9', ssd: '2044.9', wet: '1304.3' }, { gsb: 2.742, gsbSsd: 2.761, gsa: 2.795, absorption: 0.7 }],
  [{ dry: '1820.0', ssd: '1832.5', wet: '1168.1' }, { gsb: 2.739, gsbSsd: 2.758, gsa: 2.792, absorption: 0.7 }],
  [{ dry: '2035.2', ssd: '2049.4', wet: '1303.9' }, { gsb: 2.730, gsbSsd: 2.749, gsa: 2.783, absorption: 0.7 }]
];
for (const [input, expected] of PUBLISHED) {
  const result = run(input);
  assert.equal(result.gsb, expected.gsb, 'printed bulk specific gravity: ' + JSON.stringify(input));
  assert.equal(result.gsbSsd, expected.gsbSsd, 'printed SSD specific gravity: ' + JSON.stringify(input));
  assert.equal(result.gsa, expected.gsa, 'printed apparent specific gravity: ' + JSON.stringify(input));
  assert.equal(result.absorptionReported, expected.absorption, 'printed absorption: ' + JSON.stringify(input));
}

// ---- The default page example is the first published row.
const sample = run({ dry: '2030.9', ssd: '2044.9', wet: '1304.3' });
assert.equal(sample.head, 'Gsb 2.742 \u00b7 absorption 0.69%', 'the default headline');
assert.equal(sample.sub, 'Oven-dry 2030.9 g \u00b7 SSD 2044.9 g \u00b7 immersed 1304.3 g', 'the default subline');
assert.equal(sample.displaced, 740.6, 'the displaced-water mass');
assert.equal(sample.solid, 726.6, 'the impermeable volume as a water mass');
assert.equal(sample.absorbed, 14, 'the absorbed-water mass');
assert.deepEqual(sample.notes, [
  'Bulk specific gravity 2.742 is inside the 2.30 to 2.90 range ACI E1-07 gives for normal-weight aggregate.',
  'Absorption 0.69 percent is inside the 0.5 to 4 percent range ACI E1-07 gives for normal-weight aggregate.',
  'Reported the AASHTO T 85 way: specific gravity to 0.001 and absorption to 0.1 percent.'
], 'the default notes');

// ---- Identities that hold on every accepted sample.
function identities(input, label) {
  const result = run(input);
  assert.ok(result.gsb <= result.gsbSsd + 1e-9, 'bulk <= SSD: ' + label);
  assert.ok(result.gsbSsd <= result.gsa + 1e-9, 'SSD <= apparent: ' + label);
  assert.ok(Math.abs(result.gsa - (result.gsb * result.displaced) / result.solid) < 0.003,
    'Gsa = Gsb x (B-C)/(A-C): ' + label);
  assert.ok(Math.abs(result.absorption - (result.absorbed / result.dry) * 100) < 0.006,
    'absorption uses the oven-dry mass: ' + label);
  assert.ok(Math.abs(result.gsbSsd - result.gsb - result.absorbed / result.displaced) < 0.003,
    'SSD minus bulk is the permeable-void fraction: ' + label);
  assert.equal(result.notes[result.notes.length - 1],
    'Reported the AASHTO T 85 way: specific gravity to 0.001 and absorption to 0.1 percent.',
    'the reporting note always closes the list: ' + label);
}
for (const [input] of PUBLISHED) identities(input, JSON.stringify(input));
identities({ dry: '2000', ssd: '2020', wet: '1250' }, 'round masses');
identities({ dry: '1000', ssd: '1100', wet: '600' }, 'high absorption');
identities({ dry: '0.2', ssd: '0.2', wet: '0.1' }, 'smallest mass');

// ---- Seeded sweep: the page and the exact model must agree.
let seed = 20261213;
function random() {
  seed = (seed * 1103515245 + 12345) % 2147483648;
  return seed / 2147483648;
}
const masses = (value) => (Math.round(value * 10) / 10).toFixed(1);
let compared = 0;
for (let trial = 0; trial < 400; trial += 1) {
  const dry = Number(masses(200 + random() * 4800));
  const absorptionChance = random() * 12;
  let ssd = Number(masses(dry * (1 + absorptionChance / 100)));
  if (ssd < dry) ssd = dry;
  let wet = Number(masses(dry * (0.35 + random() * 0.4)));
  if (wet >= dry) wet = Number(masses(dry - 0.2));
  const input = { dry: masses(dry), ssd: masses(ssd), wet: masses(wet) };
  if (Number(input.ssd) - Number(input.wet) < 0.1) continue;
  const result = run(input);
  const model = oracle(input);
  assert.ok(Math.abs(result.gsb - model.gsb) < 0.0009, 'Gsb in trial ' + trial + ' ' + JSON.stringify(input));
  assert.ok(Math.abs(result.gsbSsd - model.gsbSsd) < 0.0009, 'Gsb SSD in trial ' + trial + ' ' + JSON.stringify(input));
  assert.ok(Math.abs(result.gsa - model.gsa) < 0.0009, 'Gsa in trial ' + trial + ' ' + JSON.stringify(input));
  assert.ok(Math.abs(result.absorption - model.absorption) < 0.009, 'absorption in trial ' + trial + ' ' + JSON.stringify(input));
  assert.ok(Math.abs(result.absorptionReported - model.absorptionReported) < 0.009,
    'reported absorption in trial ' + trial + ' ' + JSON.stringify(input));
  assert.ok(Math.abs(result.displaced - model.displaced) < 0.011, 'displaced mass in trial ' + trial);
  assert.ok(result.gsb > 0 && Number.isFinite(result.gsa), 'every accepted sample has a finite answer in trial ' + trial);
  compared += 1;
}
assert.ok(compared > 350, 'the sweep compared enough samples');

// ---- Refusals, pinned by exact message.
const refusals = [
  [{ dry: '', ssd: '2044.9', wet: '1304.3' }, 'Enter the oven-dry mass in grams.'],
  [{ dry: '2030.9', ssd: '', wet: '1304.3' }, 'Enter the SSD mass in grams.'],
  [{ dry: '2030.9', ssd: '2044.9', wet: ' ' }, 'Enter the immersed mass in grams.'],
  [{ dry: 'abc', ssd: '2044.9', wet: '1304.3' }, 'The oven-dry mass must be a plain number in grams, like 2030.9.'],
  [{ dry: '-5', ssd: '2044.9', wet: '1304.3' }, 'The oven-dry mass must be a plain number in grams, like 2030.9.'],
  [{ dry: '1e3', ssd: '2044.9', wet: '1304.3' }, 'The oven-dry mass must be a plain number in grams, like 2030.9.'],
  [{ dry: '2 030', ssd: '2044.9', wet: '1304.3' }, 'The oven-dry mass must be a plain number in grams, like 2030.9.'],
  [{ dry: '0', ssd: '2044.9', wet: '1304.3' }, 'The oven-dry mass must be from 0.1 to 100000 g.'],
  [{ dry: '100001', ssd: '2044.9', wet: '1304.3' }, 'The oven-dry mass must be from 0.1 to 100000 g.'],
  [{ dry: '2000', ssd: '1990', wet: '1200' },
    'The SSD mass (1990 g) is below the oven-dry mass (2000 g): soaking cannot make aggregate lighter, so absorption would be negative.'],
  [{ dry: '2000', ssd: '2010', wet: '2000' },
    'The immersed mass (2000 g) is not below the oven-dry mass (2000 g): a sample suspended in water weighs less than it does in air.'],
  [{ dry: '2000', ssd: '2010', wet: '2100' },
    'The immersed mass (2100 g) is not below the oven-dry mass (2000 g): a sample suspended in water weighs less than it does in air.'],
  [{ dry: '1000', ssd: '1000.05', wet: '999.98' },
    'The SSD and immersed masses differ by only 0.07 g; the displaced-water mass has to be at least 0.1 g to divide by.']
];
for (const [input, message] of refusals) {
  assert.equal(failure(input), message, JSON.stringify(input));
}

// ---- Catalog replay: every case in the shipped record.
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const entry = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(entry, 'catalog record missing');
assert.equal(entry.category, 'Civil & Geotechnical Engineering', 'category');
assert.equal(entry.subcategory, 'Analysis & validation', 'subcategory');
assert.equal(entry.risk, 'low', 'risk');
assert.equal(entry.maturity, 'draft', 'maturity');
assert.equal(entry.listed, true, 'listed');
assert.ok(entry.method.length > 900, 'the method explains the reduction');
assert.equal(entry.sources.length, 2, 'two sources');
assert.deepEqual(entry.sources.map((source) => source.url), [
  'https://wsdot.wa.gov/publications/manuals/fulltext/M46-01/t85.pdf',
  'https://concrete.org/portals/0/files/pdf/e1_07.pdf'
], 'the sources are the formulas and the ranges');
assert.equal(entry.testCases.length, 22, 'all catalog cases shipped');
const kinds = (kind) => entry.testCases.filter((testCase) => testCase.kind === kind).length;
assert.equal(kinds('golden'), 5, 'golden cases');
assert.equal(kinds('boundary'), 5, 'boundary cases');
assert.equal(kinds('validation'), 12, 'validation cases');
for (const testCase of entry.testCases) {
  if (testCase.expected.expectedError) {
    assert.equal(failure(testCase.input), testCase.expected.expectedError, testCase.name);
    continue;
  }
  const result = run(testCase.input);
  for (const [key, value] of Object.entries(testCase.expected)) {
    assert.deepEqual(result[key], value, testCase.name + ' ' + key);
  }
}

// ---- Uniqueness: no other record claims this slug, name, alias or capability.
const keyOwners = new Map();
for (const tool of catalog.tools) {
  for (const key of [tool.slug, tool.name].concat(tool.aliases || [])) {
    const folded = String(key).toLowerCase();
    if (!keyOwners.has(folded)) keyOwners.set(folded, new Set());
    keyOwners.get(folded).add(tool.slug);
  }
}
for (const key of [entry.slug, entry.name].concat(entry.aliases)) {
  assert.deepEqual(Array.from(keyOwners.get(String(key).toLowerCase())), [slug], 'catalog key is unique: ' + key);
}
assert.equal(new Set(entry.aliases).size, entry.aliases.length, 'aliases are internally unique');
assert.equal(new Set(entry.tags).size, entry.tags.length, 'tags are internally unique');
for (const tag of ['civil-&-geotechnical-engineering', 'analysis-validation', 'aggregate', 'aashto-t85']) {
  assert.ok(entry.tags.includes(tag), 'new tag present: ' + tag);
}
for (const tool of catalog.tools) {
  if (tool.slug === slug) continue;
  const haystack = [tool.slug, tool.name, tool.description, (tool.aliases || []).join(' ')]
    .join(' ').toLowerCase();
  assert.ok(!/aashto t ?85|aggregate absorption|aggregate specific gravity|bulk specific gravity/.test(haystack),
    'no duplicate capability: ' + tool.slug);
}

// ---- The page stays self-contained, offline and keyboard accessible.
assert.ok(!/fetch\(|XMLHttpRequest|localStorage|sessionStorage|indexedDB/.test(html), 'page must not use the network or storage');
assert.ok(!/<script[^>]+src="https?:/i.test(html), 'page must not load remote scripts');
assert.ok(!/<link[^>]+href="https?:/i.test(html), 'page must not load remote styles');
assert.ok(!/https?:\/\//.test(html), 'page must not link off-site');
assert.ok(html.includes('<form id="sg-form"'), 'form missing');
assert.ok(html.includes('<div id="site-header"></div>'), 'shared header hook missing');
assert.ok(html.includes('aria-live="polite"'), 'result region must be announced');
assert.ok(html.includes('role="alert"'), 'error region must be announced');
assert.ok(!/\son[a-z]+\s*=/i.test(html), 'page must not use inline event handlers');
assert.ok(!/type="hidden"/i.test(html), 'no hidden inputs');
assert.ok(!/autocomplete="on"/.test(html), 'inputs are not autocompleted');
assert.equal((html.match(/<h1/g) || []).length, 1, 'one page heading');
assert.equal((html.match(/<button /g) || []).length, 2, 'one action and one copy button');
for (const id of ['in-dry', 'in-ssd', 'in-wet']) {
  assert.ok(html.includes('id="' + id + '"'), 'control ' + id + ' missing');
  assert.ok(new RegExp('<label[^>]+for="' + id + '"').test(html), 'label for ' + id + ' missing');
  assert.ok(new RegExp('id="' + id + '"[^>]*inputmode="decimal"').test(html), 'numeric keyboard for ' + id);
}
assert.ok(/min-height:44px/.test(html), 'controls are at least 44 px tall');
const ids = Array.from(html.matchAll(/\sid="([^"]+)"/g), (match) => match[1]);
assert.equal(new Set(ids).size, ids.length, 'no duplicate ids');

console.log('aggregate specific gravity: ' + entry.testCases.length + ' catalog cases, '
  + compared + ' samples compared with an exact model, '
  + refusals.length + ' refusals and the offline contract pass');
