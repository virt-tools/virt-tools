/* Defensible space planner: the band geometry, the property-line clipping,
   the page markup and the catalog record's thirty cases. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'defensible-space-planner';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* defensible-space-core:start */';
const endMarker = '/* defensible-space-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(core), 'the core stays free of DOM access');
const sandbox = { Math, Number, String, Object, JSON, RegExp, Error, module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = DefensibleSpaceCore;', sandbox);
const C = sandbox.module.exports;

const failure = (payload) => {
  try { C.build(payload); } catch (error) { return error.message; }
  return null;
};
const near = (a, b, tolerance, label) =>
  assert.ok(Math.abs(a - b) <= tolerance, label + ': ' + a + ' vs ' + b);

// ---- Constants and the zone table.
assert.equal(C.FT, 0.3048);
assert.equal(C.MIN_LENGTH_FT, 10);
assert.equal(C.MAX_LENGTH_FT, 500);
assert.equal(C.MAX_CLEAR_FT, 2000);
assert.equal(C.MAX_DECIMALS, 3);
assert.equal(JSON.stringify(C.ZONES.map((zone) => zone.toFt)), JSON.stringify([5, 30, 100]));
assert.equal(C.SIDES.length, 4);

// ---- Formatting and parsing.
assert.equal(C.fmtInt(45416), '45,416');
assert.equal(C.fmtInt(0), '0');
assert.equal(C.fmtNum(1035.8, 1), '1,035.8');
assert.equal(C.fmtNum(72.3, 1), '72.3');
assert.equal(C.fmtNum(30, 0), '30');
assert.equal(C.fmtNum(0.5, 2), '0.5');
assert.equal(C.fmtLength(100, 'ft'), '100 ft');
assert.equal(C.fmtLength(100, 'm'), '30.48 m');
assert.equal(C.fmtArea(1200, 111.5, 'ft'), '1,200 ft²');
assert.equal(C.fmtArea(1200, 111.5, 'm'), '111.5 m²');
assert.equal(C.parseEntry('40', 'length', 'ft'), 40);
assert.equal(C.parseEntry('12.192', 'length', 'm'), 40);
assert.equal(C.parseEntry(0, 'front', 'ft'), 0);
assert.equal(failure({ length: ' ' }), 'Enter the house length as a number from 10 to 500 ft.');
assert.equal(failure({ length: '9.5' }),
  'Enter the house length as a number from 10 to 500 ft; 9.5 ft is below that range.');
assert.equal(failure({ width: '501' }),
  'Enter the house width as a number from 10 to 500 ft; 501 ft is above that range.');
assert.equal(failure({ front: '1.2345' }),
  'Enter the front clearance with at most three decimals.');
assert.equal(failure({ back: 'many' }),
  'Enter the back clearance as a number from 0 to 2,000 ft; "many" is not a number.');

// ---- Geometry: the open-ground formula, the clipped-to-lot rectangle and
// additive bands, checked without the page's own rounded figures.
const FT = C.FT, SQFT = C.SQM_PER_SQFT;
const L = 40 * FT, W = 30 * FT, CF = 20 * FT, CB = 45 * FT, CL = 60 * FT, CR = 30 * FT;
near(C.cornerArea(5 * FT, 1e9, 1e9), Math.PI * 25 * SQFT / 4, 1e-9, 'a free corner is a quarter circle');
near(C.cornerArea(5 * FT, 2 * FT, 2 * FT), 4 * SQFT, 1e-9, 'a corner inside the lines is a square');
near(C.cornerArea(5 * FT, 0, 10), 0, 1e-12, 'a corner on the line has no ground');
for (const d of [0, 1, 5, 19.99]) {
  const free = C.areaWithin(d * FT, L, W, 1e9, 1e9, 1e9, 1e9);
  near(free, L * W + 2 * d * FT * (L + W) + Math.PI * (d * FT) ** 2, 1e-9,
    'open ground at ' + d + ' ft');
}
near(C.areaWithin(1e6, L, W, CF, CB, CL, CR), (L + CL + CR) * (W + CF + CB), 1e-6,
  'beyond every line the band is the expanded lot rectangle');
let previous = 0;
for (const d of [0, 2, 5, 14, 30, 64, 100, 400]) {
  const area = C.areaWithin(d * FT, L, W, CF, CB, CL, CR);
  assert.ok(area >= previous - 1e-9, 'the band grows with distance at ' + d + ' ft');
  previous = area;
}

// ---- The default worked case.
const base = C.build({});
assert.equal(base.unit, 'ft');
assert.equal(base.footprintFt2, 1200);
assert.equal(base.footprintM2, 111.5);
assert.equal(JSON.stringify(base.zones.map((zone) => zone.areaFt2)), JSON.stringify([779, 5539, 4832]));
assert.equal(JSON.stringify(base.zones.map((zone) => zone.areaM2)), JSON.stringify([72.3, 514.6, 448.9]));
assert.equal(base.totalFt2, 11150);
assert.equal(base.totalM2, 1035.8);
assert.equal(base.fullFt2, 45416);
assert.equal(base.sharePct, 24.6);
assert.equal(base.totalFt2, base.zones.reduce((sum, zone) => sum + zone.areaFt2, 0), 'rows add up');
assert.equal(base.totalM2, Math.round(base.zones.reduce((sum, zone) => sum + zone.areaM2, 0) * 10) / 10,
  'the metre rows add up');
near(C.areaWithin(100 * FT, L, W, CF, CB, CL, CR) / SQFT,
  base.footprintFt2 + base.totalFt2, 1.5, 'bands plus footprint are the 100 ft band');
assert.equal(JSON.stringify(base.zones.map((zone) => zone.cutText)),
  JSON.stringify(['none', 'front', 'all four sides']));
assert.equal(JSON.stringify(base.sides.map((side) => side.statusText)), JSON.stringify([
  'Zone 1 stops 10 ft short',
  'Zone 2 stops 55 ft short',
  'Zone 2 stops 40 ft short',
  'Zone 2 stops 70 ft short'
]));
assert.equal(base.tightest.label, 'Front');
assert.equal(base.shortfallFt, 80);
assert.equal(base.warnings.length, 1);
assert.match(base.warnings[0], /^The front property line is 20 ft from the wall/);
assert.match(base.summary, /^A 40 × 30 ft house holds 11,150 ft² of the 100 ft home ignition zone, 24\.6% of the 45,416 ft² full band\./);
assert.ok(base.explanation.length >= 5);
assert.ok(base.explanation.every((line) => typeof line === 'string' && line.length > 40));

// ---- An open lot holds the whole band, and one line at 30 ft just fits Zone 1.
const open = C.build({ front: '150', back: '150', left: '150', right: '150' });
assert.equal(open.sharePct, 100);
assert.equal(open.shortfallFt, 0);
assert.equal(open.warnings.length, 0);
assert.match(open.summary, /every side has at least 100 ft to the property line|holds the whole/);
assert.equal(open.totalFt2, open.fullFt2);
const exactly = C.build({ front: '30' });
assert.equal(exactly.zones[1].full, true, 'a line exactly 30 ft out keeps Zone 1 whole');
assert.equal(exactly.zones[2].cutText, 'all four sides');
assert.equal(exactly.sides[0].statusText, 'Zone 2 stops 70 ft short');

// ---- A house on the line, and the metric mode.
const onLine = C.build({ left: '0' });
assert.equal(onLine.zones[0].cutText, 'left');
assert.equal(onLine.sides[2].statusText, 'the house is on the line');
assert.match(onLine.warnings[1], /sits on the property line at the left/);
const metric = C.build({ unit: 'm', length: '12.2', width: '9.1', front: '6', back: '14', left: '20', right: '9' });
assert.equal(metric.unit, 'm');
assert.equal(metric.footprintFt2, 1195);
assert.equal(metric.footprintM2, 111);
assert.equal(metric.totalM2, 1087.9);
assert.equal(metric.fullM2, 4217.1);
assert.equal(metric.sharePct, 25.8);
assert.equal(metric.zones[0].areaText, '72.2 m²');
assert.equal(metric.sides[0].clearanceText, '6 m');
assert.match(metric.summary, /^A 12\.2 × 9\.1 m house holds 1,087\.9 m²/);
assert.equal(metric.zones[0].bandText, '0–1.5 m');
assert.equal(base.zones[0].bandText, '0–5 ft');

// ---- Refusals, boundary and determinism.
assert.equal(failure({ unit: 'm', length: '3' }),
  'Enter the house length as a number from 3.05 to 152.4 m; 3 m is below that range.');
assert.equal(failure({ unit: 'm', front: '610' }),
  'Enter the front clearance as a number from 0 to 609.6 m; 610 m is above that range.');
assert.equal(failure({ length: '1e3' }),
  'Enter the house length as a number from 10 to 500 ft; "1e3" is not a number.');
assert.equal(failure({ right: '' }), 'Enter the right clearance as a number from 0 to 2,000 ft.');
assert.equal(failure({ length: '10', width: '10', front: '2001' }),
  'Enter the front clearance as a number from 0 to 2,000 ft; 2,001 ft is above that range.');
const maxHouse = C.build({ length: '500', width: '500', front: '2000', back: '2000', left: '2000', right: '2000' });
assert.equal(maxHouse.totalFt2, 231416);
assert.equal(maxHouse.sharePct, 100);
const pristine = { length: '40', width: '30', front: '20', back: '45', left: '60', right: '30' };
const snapshot = JSON.stringify(pristine);
C.build(pristine);
assert.equal(JSON.stringify(pristine), snapshot, 'input is not mutated');
assert.equal(C.build({}).totalFt2, C.build(Object.assign({}, C.DEFAULTS)).totalFt2, 'deterministic');

// ---- The catalog record and every case in it.
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record missing');
assert.equal(record.name, 'Defensible Space Planner');
assert.equal(record.category, 'Safety & Emergency');
assert.equal(record.subcategory, 'Planning');
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.equal(record.listed, true);
assert.equal(record.reviewedAt, null);
assert.equal(record.legacyCategory, null);
assert.equal(record.icon, '🌲');
assert.ok(record.description.length >= 80 && record.description.length <= 300, 'description length');
assert.equal(record.testCases.length, 30, 'catalog case count');
assert.equal(record.sources.length, 2, 'two sources');
for (const source of record.sources) {
  assert.ok(source.title.length > 30, 'citation title');
  assert.match(source.url, /^https:\/\//);
}
assert.ok(record.method.length > 400, 'method explains the arithmetic');
for (const tag of ['wildfire', 'defensible-space', 'home-ignition-zone', 'property-line']) {
  assert.ok(record.tags.includes(tag), 'tag ' + tag);
}

const others = catalog.tools.filter((tool) => tool.slug !== slug);
assert.ok(!others.some((tool) => tool.slug === slug), 'slug appears once');
assert.ok(!others.some((tool) => tool.name.toLowerCase() === record.name.toLowerCase()), 'name collides');
const takenAliases = new Set();
for (const tool of others) for (const alias of tool.aliases || []) takenAliases.add(alias.toLowerCase());
for (const alias of record.aliases) {
  assert.ok(!takenAliases.has(alias.toLowerCase()), 'alias collides: ' + alias);
}
assert.ok(record.aliases.includes(record.name), 'the page title is an alias');
assert.equal(new Set(record.aliases).size, record.aliases.length, 'alias duplicates');

const keys = ['footprintFt2', 'footprintM2', 'totalFt2', 'totalM2', 'fullFt2', 'sharePct'];
let goldens = 0;
let refusals = 0;
for (const testCase of record.testCases) {
  assert.ok(testCase.name && testCase.input, 'malformed case');
  if (testCase.kind === 'golden') {
    assert.ok(testCase.expected, 'golden case without expectations');
    const result = C.build(testCase.input);
    for (const key of keys) assert.equal(result[key], testCase.expected[key], testCase.name + ': ' + key);
    result.zones.forEach((zone, index) => {
      assert.equal(zone.areaFt2, testCase.expected['zone' + index + 'Ft2'], testCase.name + ': zone ' + index);
      assert.equal(zone.areaM2, testCase.expected['zone' + index + 'M2'], testCase.name + ': zone m2 ' + index);
    });
    goldens += 1;
  } else {
    assert.equal(testCase.kind, 'error');
    assert.equal(failure(testCase.input), testCase.expectedError, testCase.name);
    refusals += 1;
  }
}
assert.equal(goldens, 15, 'golden cases');
assert.equal(refusals, 15, 'refusal cases');

// ---- Page contract.
assert.match(html, /<title>Defensible Space Planner/);
assert.match(html, /<meta name="description" content="Measure the ground in each home ignition zone/);
assert.match(html, /<html lang="en">/);
assert.match(html, /name="viewport"/);
assert.ok(html.includes('/assets/style.css'));
assert.ok(html.includes('/assets/theme-init.js'));
assert.ok(html.includes('/assets/tools.js'));
assert.ok(html.includes('/assets/app.js'));
for (const id of ['in-length', 'in-width', 'in-front', 'in-back', 'in-left', 'in-right', 'in-unit']) {
  assert.ok(html.includes('id="' + id + '"'), 'input ' + id);
  assert.ok(html.includes('for="' + id + '"'), 'label for ' + id);
}
const ids = [...html.matchAll(/\bid="([^"]+)"/g)].map((match) => match[1]);
assert.equal(new Set(ids).size, ids.length, 'duplicate ids');
assert.ok(html.includes('role="status" aria-live="polite"'), 'live status');
assert.ok(html.includes('role="alert"'), 'error alert');
assert.ok((html.match(/<button\b[^>]*>/g) || []).every((tag) => /type="(button|submit)"/.test(tag)), 'button types');
assert.ok(!/\son[a-z]+\s*=/i.test(html), 'no inline handlers');
assert.ok(!/eval\(|new Function\(/.test(html), 'no eval');
assert.ok(!/fetch\(|XMLHttpRequest|localStorage|sessionStorage|indexedDB/.test(html), 'no network or storage');
assert.ok(!/https?:\/\//.test(html.replace(/<script\b[\s\S]*?<\/script>/gi, '')), 'no off-site references in markup');
assert.equal((html.match(/<script(?![^>]*\bsrc=)/g) || []).length, 1, 'one inline script');
assert.ok(html.includes('<h1>Defensible Space Planner</h1>'));
assert.ok(html.includes('<h3>How this is computed</h3>'));
assert.ok(html.includes('Nothing is saved'), 'storage disclosure');
assert.ok(html.includes('does not predict how a fire would behave'), 'limits disclosure');

console.log('defensible space planner: ' + goldens + ' goldens, ' + refusals +
  ' refusals, geometry, page and catalog contract ok');
