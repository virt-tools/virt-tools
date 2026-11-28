/* Smoke alarm audibility calculator: the spreading and barrier arithmetic,
   the requirement and the inverse distance, the page markup and the catalog
   record's thirty cases. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'smoke-alarm-audibility-calculator';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* smoke-audibility-core:start */';
const endMarker = '/* smoke-audibility-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(core), 'the core stays free of DOM access');
const sandbox = { Math, Number, String, Object, JSON, RegExp, Error, module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = SmokeAudibilityCore;', sandbox);
const C = sandbox.module.exports;

const failure = (payload) => {
  try { C.build(payload); } catch (error) { return error.message; }
  return null;
};
const near = (a, b, tolerance, label) =>
  assert.ok(Math.abs(a - b) <= tolerance, label + ': ' + a + ' vs ' + b);

// ---- Constants, the barrier table and formatting.
assert.equal(C.FT, 0.3048);
assert.equal(C.REF_FT, 10);
assert.equal(C.FLOOR_DBA, 75);
assert.equal(C.AMBIENT_MARGIN, 15);
assert.equal(C.MAX_DISTANCE_FT, 200);
assert.equal(C.MIN_RATING_DBA, 60);
assert.equal(C.MAX_RATING_DBA, 120);
assert.equal(C.MIN_DISTANCE_FT, 1);
assert.equal(C.MIN_AMBIENT_DBA, 20);
assert.equal(C.MAX_AMBIENT_DBA, 100);
assert.equal(JSON.stringify(C.DISTANCE_ROWS_FT), JSON.stringify([10, 15, 20, 25, 30]));
assert.equal(C.BARRIERS.length, 5);
assert.equal(JSON.stringify(C.BARRIERS.map((barrier) => barrier.loss)), JSON.stringify([0, 20, 30, 40, 50]));
assert.equal(JSON.stringify(C.BARRIERS.map((barrier) => barrier.key)),
  JSON.stringify(['none', 'door', 'wall', 'two-doors', 'wall-door']));
assert.equal(C.fmtDb(59), '59.0');
assert.equal(C.fmtDb(59.04), '59.0');
assert.equal(C.fmtDb(58.95), '59.0');
assert.equal(C.fmtDb(-16), '-16.0');
assert.equal(C.fmtSignedDb(4), '+4.0');
assert.equal(C.fmtSignedDb(0), '0.0');
assert.equal(C.fmtSignedDb(-9.5), '-9.5');
assert.equal(C.fmtNum(31.62, 1), '31.6');
assert.equal(C.fmtNum(20, 2), '20');
assert.equal(C.fmtLength(20, 'ft'), '20 ft');
assert.equal(C.fmtLength(19.685, 'm'), '6 m');
assert.equal(C.fmtLength(31.6, 'm'), '9.63 m');
assert.equal(C.roundTo(-0.04, 1), 0);
assert.ok(Object.is(C.roundTo(-0.04, 1), 0), 'no negative zero');

// ---- Spreading: 6 dB per doubling, the rating at 10 ft and a floor inside it.
assert.equal(C.levelAt(85, 10, 0), 85);
near(C.levelAt(85, 20, 0), 85 - 20 * Math.log10(2), 1e-12, 'doubling');
near(C.levelAt(85, 20, 0), C.levelAt(85, 10, 0) - 6.0206, 1e-4, 'six decibels per doubling');
near(C.levelAt(85, 40, 30), C.levelAt(85, 20, 30) - 20 * Math.log10(2), 1e-12, 'barrier is additive');
assert.equal(C.levelAt(85, 5, 0), 85, 'inside 10 ft the rating stands');
assert.equal(C.levelAt(85, 1, 20), 65);
assert.equal(C.levelAt(85, 200, 50), 85 - 20 * Math.log10(20) - 50);
for (const barrier of C.BARRIERS) {
  let previous = Infinity;
  for (const feet of [1, 10, 11, 20, 40, 80, 200]) {
    const value = C.levelAt(85, feet, barrier.loss);
    assert.ok(value <= previous + 1e-12, 'level never rises with distance: ' + barrier.key + ' at ' + feet);
    previous = value;
  }
}

// ---- Parsing.
assert.equal(C.parseLevel('85', 'x', 60, 120, 1), 85);
assert.equal(C.parseLevel('85.5', 'x', 60, 120, 1), 85.5);
assert.equal(C.parseDistance('20', 'ft'), 20);
assert.equal(C.parseDistance('12.192', 'm'), 40);
assert.equal(C.parseDistance('200', 'ft'), 200);
assert.equal(C.findBarrier('door').loss, 20);
assert.equal(failure({ rating: ' ' }), "Enter the alarm's rated sound level as a number from 60 to 120 dBA.");
assert.equal(failure({ rating: '84.25' }), "Enter the alarm's rated sound level with at most one decimal.");
assert.equal(failure({ distance: '12.3456' }), 'Enter the distance to the pillow with at most three decimals.');
assert.equal(failure({ distance: '12.3', unit: 'm' }), null);
assert.equal(failure({ barrier: 'attic' }), 'Choose one of the barrier options from the list.');

// ---- The default worked case, and the requirement it is measured against.
const base = C.build({});
assert.equal(base.unit, 'ft');
assert.equal(base.rating, 85);
assert.equal(base.distanceFt, 20);
assert.equal(base.barrier.key, 'door');
assert.equal(base.barrierLoss, 20);
assert.equal(base.ambient, 30);
assert.equal(base.spread, 6);
assert.equal(base.level, 59);
assert.equal(base.required, 75);
assert.equal(base.ambientRequirement, 45);
assert.equal(base.margin, -16);
assert.equal(base.pass, false);
assert.equal(base.headroom, -10);
assert.equal(base.maxDistanceFt, null);
assert.equal(base.levelText, '59.0 dBA');
assert.equal(base.requiredText, '75 dBA');
assert.equal(base.marginText, '-16.0 dB');
assert.equal(JSON.stringify(base.rows.map((row) => row.level)), JSON.stringify([65, 61.5, 59, 57, 55.5]));
assert.equal(JSON.stringify(base.rows.map((row) => row.margin)), JSON.stringify([-10, -13.5, -16, -18, -19.5]));
assert.equal(base.rows[2].entered, true, 'the entered distance is marked');
assert.equal(base.rows.filter((row) => row.entered).length, 1);
assert.match(base.requiredNote, /^the 75 dBA floor; the background rule asks for 45 dBA here$/);
assert.match(base.statusText, /^Checked: 59\.0 dBA at the pillow against 75 dBA required\.$/);
assert.match(base.summary, /61 dB below|16\.0 dB below the 75 dBA/);
assert.equal(base.warnings.length, 1);
assert.match(base.warnings[0], /^This path is 16\.0 dB short at the pillow\./);
assert.equal(base.explanation.length, 5);
assert.ok(base.explanation.every((line) => typeof line === 'string' && line.length > 40));

// ---- A passing path, the furthest distance and the rounding of the verdict.
const open = C.build({ barrier: 'none' });
assert.equal(open.pass, true);
assert.equal(open.margin, 4);
assert.equal(open.maxDistanceFt, 31.6);
assert.equal(open.maxDistanceText, '31.6 ft from the alarm');
assert.equal(open.warnings.length, 0);
near(C.levelAt(85, open.maxDistanceFt, 0), 75, 0.05, 'the passing distance lands on the requirement');
assert.ok(C.levelAt(85, open.maxDistanceFt * 1.05, 0) < 75, 'one step further fails');
const capped = C.build({ rating: '120', distance: '10', barrier: 'none', ambient: '20' });
assert.equal(capped.capped, true);
assert.equal(capped.maxDistanceFt, 200);
assert.match(capped.maxDistanceText, /^more than 200 ft/);
assert.ok(capped.warnings.some((line) => /past 200 ft/.test(line)));
const exactly = C.build({ rating: '95', distance: '10' });
assert.equal(exactly.level, 75);
assert.equal(exactly.margin, 0);
assert.equal(exactly.pass, true, 'a zero margin passes');
assert.equal(exactly.maxDistanceFt, 10);
const ambientTie = C.build({ distance: '10', barrier: 'none', ambient: '60' });
assert.equal(ambientTie.ambientRequirement, 75);
assert.equal(ambientTie.required, 75);
assert.match(ambientTie.requiredNote, /the 75 dBA floor and the background rule agree/);
const loud = C.build({ distance: '20', barrier: 'none', ambient: '70' });
assert.equal(loud.required, 85);
assert.equal(loud.margin, -6);
assert.match(loud.requiredNote, /^the background of 70 dBA plus 15 dB, above the 75 dBA floor$/);
assert.ok(loud.warnings.some((line) => /^The background level of 70 dBA sets the requirement at 85 dBA/.test(line)));
const tiny = C.build({ rating: '70', distance: '10', barrier: 'wall-door' });
assert.equal(tiny.level, 20);
assert.equal(tiny.margin, -55);
assert.ok(tiny.warnings.some((line) => /^A rating of 70\.0 dBA at 10 ft is below the 75 dBA floor/.test(line)));
const close = C.build({ distance: '5', barrier: 'none' });
assert.equal(close.level, 85);
assert.ok(close.warnings.some((line) => /inside 10 ft/.test(line)));

// ---- Metres and the unit round trip.
const metric = C.build({ unit: 'm', distance: '6' });
assert.equal(metric.unit, 'm');
near(metric.distanceFt, 19.685, 1e-9, 'six metres in feet');
assert.equal(metric.level, 59.1);
assert.equal(metric.margin, -15.9);
assert.equal(metric.distanceText, '6 m');
assert.equal(metric.maxDistanceFt, null);
const metricOpen = C.build({ unit: 'm', distance: '3', barrier: 'none' });
assert.equal(metricOpen.level, 85, 'inside the rating distance the level is the rating');
assert.equal(metricOpen.maxDistanceText, '9.63 m from the alarm');

// ---- Determinism and no mutation.
const pristine = { rating: '85', distance: '20', unit: 'ft', barrier: 'door', ambient: '30' };
const snapshot = JSON.stringify(pristine);
C.build(pristine);
assert.equal(JSON.stringify(pristine), snapshot, 'input is not mutated');
assert.equal(C.build({}).level, C.build(Object.assign({}, C.DEFAULTS)).level, 'deterministic');

// ---- The catalog record and every case in it.
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record missing');
assert.equal(record.name, 'Smoke Alarm Audibility Calculator');
assert.equal(record.category, 'Safety & Emergency');
assert.equal(record.subcategory, 'Planning');
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.equal(record.listed, true);
assert.equal(record.reviewedAt, null);
assert.equal(record.legacyCategory, null);
assert.equal(record.icon, '🔔');
assert.ok(record.description.length >= 80 && record.description.length <= 300, 'description length');
assert.equal(record.testCases.length, 30, 'catalog case count');
assert.equal(record.sources.length, 2, 'two sources');
for (const source of record.sources) {
  assert.ok(source.title.length > 30, 'citation title');
  assert.match(source.url, /^https:\/\//);
}
assert.ok(record.method.length > 400, 'method explains the arithmetic');
for (const tag of ['smoke-alarm', 'audibility', 'sleeping-area', 'fire-safety']) {
  assert.ok(record.tags.includes(tag), 'tag ' + tag);
}

const others = catalog.tools.filter((tool) => tool.slug !== slug);
assert.ok(!others.some((tool) => tool.name.toLowerCase() === record.name.toLowerCase()), 'name collides');
const taken = new Set();
for (const tool of others) {
  taken.add(tool.slug.toLowerCase());
  for (const alias of tool.aliases || []) taken.add(alias.toLowerCase());
}
for (const alias of record.aliases) {
  assert.ok(!taken.has(alias.toLowerCase()), 'alias collides: ' + alias);
}
assert.ok(record.aliases.includes(record.name), 'the page title is an alias');
assert.equal(new Set(record.aliases).size, record.aliases.length, 'alias duplicates');
assert.equal(new Set(record.tags).size, record.tags.length, 'tag duplicates');

const keys = ['level', 'required', 'margin', 'pass', 'headroom', 'maxDistanceFt', 'capped'];
let goldens = 0;
let refusals = 0;
for (const testCase of record.testCases) {
  assert.ok(testCase.name && testCase.input, 'malformed case');
  if (testCase.kind === 'golden') {
    const result = C.build(testCase.input);
    for (const key of keys) assert.equal(result[key], testCase.expected[key], testCase.name + ': ' + key);
    result.rows.forEach((row, index) => {
      assert.equal(row.level, testCase.expected['row' + index + 'Level'], testCase.name + ': row level ' + index);
      assert.equal(row.margin, testCase.expected['row' + index + 'Margin'], testCase.name + ': row margin ' + index);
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
assert.match(html, /<title>Smoke Alarm Audibility Calculator/);
assert.match(html, /<meta name="description" content="Check whether a smoke alarm is loud enough to wake you/);
assert.match(html, /<html lang="en">/);
assert.match(html, /name="viewport"/);
assert.ok(html.includes('/assets/style.css'));
assert.ok(html.includes('/assets/theme-init.js'));
assert.ok(html.includes('/assets/tools.js'));
assert.ok(html.includes('/assets/app.js'));
for (const id of ['in-rating', 'in-distance', 'in-unit', 'in-barrier', 'in-ambient']) {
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
assert.ok(html.includes('<h1>Smoke Alarm Audibility Calculator</h1>'));
assert.ok(html.includes('<h3>How this is computed</h3>'));
assert.ok(html.includes('Nothing is saved'), 'storage disclosure');
assert.ok(html.includes('not a measurement'), 'measurement disclosure');
assert.ok(html.includes('NFPA 72'), 'standard named');

console.log('smoke alarm audibility: ' + goldens + ' goldens, ' + refusals +
  ' refusals, spreading, barrier, page and catalog contract ok');
