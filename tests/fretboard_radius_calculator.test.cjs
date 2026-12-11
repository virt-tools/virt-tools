/* Fretboard radius: the cone taper, the arc sagitta, band boundaries,
   refusal wording, catalog replay and the page's offline contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'fretboard-radius-calculator';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* radius-core:start */';
const endMarker = '/* radius-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(core), 'the core stays free of DOM access');
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = RadiusCore;', sandbox);
const C = sandbox.module.exports;
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const entry = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(entry, 'catalog record missing');
const plain = (value) => JSON.parse(JSON.stringify(value));
const run = (input) => plain(C.build(input));
const fail = (input) => {
  try { C.build(input); } catch (error) { return error.message; }
  return null;
};
const near = (actual, expected, tolerance) => Math.abs(actual - expected) <= (tolerance === undefined ? 0.0006 : tolerance);
const base = C.DEFAULTS;

// ---- The shipped default: a 10 to 16 in board at fret 22 on a 25.5 in scale.
const def = run(base);
assert.equal(def.taper, 0.3270769965119904);
assert.ok(near(def.xEnd, 18.34430444202775));
assert.ok(near(def.radiusTwelve, 14.170231705527877));
assert.equal(def.radiusLast, 16);
assert.ok(near(def.saddleRadius, 18.340463411055755));
assert.ok(near(def.arcNut, 0.023660804182728867));
assert.ok(near(def.arcTwelve, 0.026083049715380113));
assert.ok(near(def.arcSaddle, 0.02901558272238347));
assert.equal(def.rows.length, 22);
assert.equal(def.rows[0].fret, 1);
assert.equal(def.rows[0].distance, 1.431);
assert.equal(def.rows[0].radius, 10.468);
assert.equal(def.rows[21].fret, 22);
assert.equal(def.rows[21].radius, 16);
assert.equal(def.warnings.length, 0);
assert.equal(def.statusKind, 'ok');
assert.ok(def.summary.includes('Compound 10.00 in to 16.00 in'), 'summary names both radii');
assert.ok(def.summary.includes('0.327 in of radius per inch'), 'summary carries the taper');
assert.ok(def.summary.includes('18.34 in'), 'summary carries the saddle radius');
assert.ok(def.summary.includes('0.60 mm') && def.summary.includes('0.74 mm'), 'summary carries both arc heights');
assert.ok(def.explanation.some((line) => line.includes('18.344 in') && line.includes('12.750 in')), 'explanation shows the fret distances');
assert.ok(def.explanation.some((line) => line.includes('0.3271 in') && line.includes('14.170 in')), 'explanation shows the interpolated radius');
assert.ok(def.explanation.some((line) => line.includes('18.340 in')), 'explanation carries the saddle radius');

// ---- Independent geometry over a seeded sweep: fret distances from the
// remaining-string length, radii from a linear interpolation on distance, and
// the sagitta from the half-angle tangent rather than the square root form.
let seed = 20261211;
const rand = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
const distance = (scale, n) => scale - scale * Math.pow(2, -n / 12);
const sagitta = (radius, spread) => (spread / 2) * Math.tan(Math.asin((spread / 2) / radius) / 2);
let checked = 0;
let cautioned = 0;
while (checked < 220) {
  const frets = 12 + Math.floor(rand() * 13);
  const endFret = 1 + Math.floor(rand() * frets);
  const nutRadius = Math.round((5 + rand() * 20) * 4) / 4;
  const endRadius = Math.round((nutRadius + rand() * (30 - nutRadius)) * 4) / 4;
  const scale = Math.round((20 + rand() * 16) * 100) / 100;
  const nutSpread = Math.round((0.5 + rand() * 1.2) * 1000) / 1000;
  const saddleSpread = Math.round((nutSpread + 0.001 + rand() * (3 - nutSpread - 0.001)) * 1000) / 1000;
  const input = {
    nutRadius: String(nutRadius), endRadius: String(endRadius), endFret: String(endFret),
    scale: String(scale), frets: String(frets), nutSpread: String(nutSpread), saddleSpread: String(saddleSpread),
  };
  const result = run(input);
  const xEnd = distance(scale, endFret);
  const taper = (endRadius - nutRadius) / xEnd;
  assert.equal(result.rows.length, frets, 'one row per fret: ' + JSON.stringify(input));
  assert.ok(near(result.taper, taper, 1e-12), 'taper follows the two radii: ' + JSON.stringify(input));
  for (const row of result.rows) {
    const x = distance(scale, row.fret);
    const radius = nutRadius + taper * x;
    const spread = nutSpread + (saddleSpread - nutSpread) * x / scale;
    assert.ok(near(row.distance, x, 0.0006), 'fret distance: ' + JSON.stringify(input));
    assert.ok(near(row.radius, radius, 0.0006), 'radius grows linearly: ' + JSON.stringify(input));
    assert.ok(near(row.spread, spread, 0.0006), 'spread grows linearly: ' + JSON.stringify(input));
    assert.ok(near(row.arc, sagitta(radius, spread), 0.0001), 'arc is the sagitta: ' + JSON.stringify(input));
  }
  assert.ok(near(result.radiusTwelve, nutRadius + taper * scale / 2, 1e-9), 'fret 12 sits at half the scale');
  assert.ok(near(result.radiusLast, nutRadius + taper * distance(scale, frets), 0.0006), 'last fret follows the cone');
  assert.ok(near(result.saddleRadius, nutRadius + taper * scale, 1e-9), 'saddle continues the cone to the scale length');
  assert.ok(near(result.rows[frets - 1].radius, result.radiusLast, 1e-9), 'the list ends on the last fret');
  assert.ok(result.rows[0].radius < result.rows[frets - 1].radius + 1e-12, 'radius never tightens');
  if (result.endFret === frets) assert.ok(near(result.radiusLast, endRadius, 0.0006), 'the measured fret carries its radius');
  const steep = taper > 0 && endRadius >= nutRadius * 2;
  assert.equal(result.warnings.length, taper === 0 || steep ? 1 : 0, 'warnings follow the two bands: ' + JSON.stringify(input));
  assert.equal(result.statusKind, result.warnings.length ? 'warning' : 'ok');
  if (result.warnings.length) cautioned += 1;
  checked += 1;
}
assert.ok(cautioned > 0, 'the sweep reaches the caution band');

// ---- A cylindrical board keeps one radius everywhere.
const straight = run({ nutRadius: '12', endRadius: '12', endFret: '22', scale: '25.5', frets: '22', nutSpread: '1.375', saddleSpread: '2.0625' });
assert.equal(straight.taper, 0);
assert.equal(straight.radiusTwelve, 12);
assert.equal(straight.radiusLast, 12);
assert.equal(straight.saddleRadius, 12);
for (const row of straight.rows) assert.equal(row.radius, 12);
assert.equal(straight.warnings.length, 1);
assert.ok(straight.warnings[0].includes('straight cylindrical board'));
assert.ok(straight.summary.startsWith('Straight 12.00 in radius'));

// ---- The example button: 12 to 16 in at fret 24 on a 24.75 in scale.
const example = run(C.EXAMPLE);
assert.equal(example.rows.length, 24);
assert.equal(example.endFret, 24);
assert.equal(example.radiusLast, 16);
assert.ok(near(example.saddleRadius, 17.333333333333332));
assert.equal(example.warnings.length, 0);
assert.ok(example.summary.includes('12.00 in to 16.00 in') && example.summary.includes('24.75 in'));

// ---- Band boundaries: exactly double cautions, just under it does not.
const atDouble = run(Object.assign({}, base, { nutRadius: '8', endRadius: '16' }));
assert.equal(atDouble.warnings.length, 1);
assert.ok(atDouble.warnings[0].includes('more than double'));
const underDouble = run(Object.assign({}, base, { nutRadius: '8', endRadius: '15.99' }));
assert.equal(underDouble.warnings.length, 0);

// ---- Edges of every range, and a measured fret of 1.
const tight = run({ nutRadius: '5', endRadius: '5.01', endFret: '1', scale: '20', frets: '12', nutSpread: '0.5', saddleSpread: '0.5001' });
assert.equal(tight.rows.length, 12);
assert.ok(tight.rows[0].distance > 1 && tight.rows[0].distance < 1.2);
assert.equal(tight.rows[0].radius, 5.01);
const loose = run({ nutRadius: '30', endRadius: '30', endFret: '24', scale: '36', frets: '24', nutSpread: '2.9999', saddleSpread: '3' });
assert.equal(loose.rows.length, 24);
assert.equal(loose.warnings.length, 1, 'equal radii are the cylindrical band');
assert.ok(near(loose.radiusLast, 30));

// ---- Refusals, pinned by their exact wording.
assert.equal(fail(Object.assign({}, base, { nutRadius: '' })), 'Enter the radius at the nut in inches.');
assert.equal(fail(Object.assign({}, base, { nutRadius: '10in' })),
  'Enter the nut radius as a number of inches; "10in" is not a number.');
assert.equal(fail(Object.assign({}, base, { nutRadius: '30.5' })),
  'The nut radius must be from 5 to 30 in; 30.5 is outside that range.');
assert.equal(fail(Object.assign({}, base, { endRadius: '4' })),
  'The second radius must be from 5 to 30 in; 4 is outside that range.');
assert.equal(fail(Object.assign({}, base, { frets: '' })), 'Enter the number of frets.');
assert.equal(fail(Object.assign({}, base, { frets: '22.5' })),
  'Enter the fret count as a whole number; "22.5" is not a whole number.');
assert.equal(fail(Object.assign({}, base, { frets: '10' })),
  'The fret count must be from 12 to 24; 10 is outside that range.');
assert.equal(fail(Object.assign({}, base, { endFret: '24' })),
  'The measured fret must be one of the 22 frets you entered; 24 is past the end of the board.');
assert.equal(fail(Object.assign({}, base, { endFret: '0' })),
  'The measured fret must be from 1 to 24; 0 is outside that range.');
assert.equal(fail(Object.assign({}, base, { nutRadius: '12', endRadius: '10' })),
  'A compound board flattens toward the bridge, so the second radius must be at least the nut radius; for a straight board enter the same radius twice.');
assert.equal(fail(Object.assign({}, base, { nutSpread: '2', saddleSpread: '2' })),
  'The strings spread apart toward the bridge, so the saddle spread must be greater than the nut spread; 2 in is not wider than 2 in.');
assert.equal(fail(Object.assign({}, base, { nutSpread: '2', saddleSpread: '1.5' })),
  'The strings spread apart toward the bridge, so the saddle spread must be greater than the nut spread; 1.5 in is not wider than 2 in.');
assert.equal(fail(Object.assign({}, base, { scale: '' })), 'Enter the scale length in inches.');
assert.equal(fail(Object.assign({}, base, { scale: '60' })),
  'The scale length must be from 20 to 36 in; 60 is outside that range.');
assert.equal(fail(Object.assign({}, base, { nutSpread: '0.4' })),
  'The nut spread must be from 0.5 to 3 in; 0.4 is outside that range.');

// ---- Numbers are accepted directly, not only as strings.
const numeric = run({ nutRadius: 10, endRadius: 16, endFret: 22, scale: 25.5, frets: 22, nutSpread: 1.375, saddleSpread: 2.0625 });
assert.ok(near(numeric.taper, def.taper, 1e-12));
assert.equal(fail({ nutRadius: 10, endRadius: 16, endFret: 22.5, scale: 25.5, frets: 22, nutSpread: 1.375, saddleSpread: 2.0625 }),
  'Enter the measured fret as a whole number; 22.5 is not a whole number.');
assert.equal(fail({ nutRadius: 40, endRadius: 16, endFret: 22, scale: 25.5, frets: 22, nutSpread: 1.375, saddleSpread: 2.0625 }),
  'The nut radius must be from 5 to 30 in; 40 is outside that range.');

// ---- Catalog replay: every recorded case, within the recorded precision.
const kinds = (kind) => entry.testCases.filter((testCase) => testCase.kind === kind).length;
assert.equal(entry.testCases.length, 24, 'the record carries the full case table');
assert.equal(kinds('golden'), 7);
assert.equal(kinds('boundary'), 7);
assert.equal(kinds('validation'), 10);
for (const testCase of entry.testCases) {
  if (testCase.expected.error) {
    assert.equal(fail(testCase.input), testCase.expected.error, testCase.name);
    continue;
  }
  const result = run(testCase.input);
  for (const [key, value] of Object.entries(testCase.expected)) {
    if (key === 'warnings') {
      assert.equal(result.warnings.length, value, testCase.name + ' warnings');
    } else if (typeof value === 'number') {
      assert.ok(near(result[key], value, 0.0006), testCase.name + ' ' + key + ': ' + result[key] + ' vs ' + value);
    } else {
      assert.equal(result[key], value, testCase.name + ' ' + key);
    }
  }
}

// ---- Uniqueness: no other record claims this slug, name or alias, and no
// other tool maps a board radius.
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
for (const tag of ['music', 'guitar', 'luthier', 'fretboard', 'radius']) {
  assert.ok(entry.tags.includes(tag), 'new tag present: ' + tag);
}
for (const tool of catalog.tools) {
  if (tool.slug === slug) continue;
  const haystack = [tool.slug, tool.name, (tool.aliases || []).join(' ')].join(' ').toLowerCase();
  assert.ok(!/compound radius|fretboard radius|neck radius|fingerboard radius|radius taper/.test(haystack), 'no duplicate tool: ' + tool.slug);
}
assert.equal(entry.category, 'Music');
assert.equal(entry.subcategory, 'Estimation & calculation');
assert.equal(entry.risk, 'low');
assert.equal(entry.maturity, 'draft');
assert.equal(entry.listed, true);
assert.equal(entry.sources.length, 2, 'both model notes are cited');
for (const source of entry.sources) {
  assert.ok(source.title && source.title.length > 40, 'source title present');
  assert.ok(!source.url, 'no guessed URL is cited');
}
assert.ok(typeof entry.method === 'string' && entry.method.length > 400, 'method explains the arithmetic');

// ---- Page contract: self-contained, offline, keyboard accessible.
assert.ok(!/fetch\(|XMLHttpRequest|localStorage|sessionStorage|indexedDB/.test(html), 'page must not use the network or storage');
assert.ok(!/<script[^>]+src="https?:/i.test(html), 'page must not load remote scripts');
assert.ok(!/<link[^>]+href="https?:/i.test(html), 'page must not load remote styles');
assert.ok(!/<[a-z][^>]*\son[a-z]+\s*=/i.test(html), 'page must not use inline event handlers');
assert.ok(html.includes('<div id="site-header"></div>'), 'shared header hook missing');
assert.ok(html.includes('<form id="radius-form"'), 'layout form missing');
assert.ok(html.includes('aria-live="polite"'), 'result region must be announced');
assert.ok(html.includes('role="alert"'), 'error region must be announced');
for (const id of ['in-nut-radius', 'in-end-radius', 'in-end-fret', 'in-scale', 'in-frets', 'in-nut-spread', 'in-saddle-spread']) {
  assert.ok(html.includes('id="' + id + '"'), 'control ' + id + ' missing');
  assert.ok(html.includes('for="' + id + '"'), 'label for ' + id + ' missing');
}
assert.equal((html.match(/<button /g) || []).length, 3, 'one submit and two actions');
assert.ok(!/autocomplete="on"/.test(html), 'inputs are not autocompleted');
const scripts = [...html.matchAll(/<script(?![^>]*\bsrc=)[^>]*>/g)];
assert.equal(scripts.length, 1, 'one inline script');
assert.equal(html.lastIndexOf('<script'), html.lastIndexOf('<script>'), 'the inline core is the last script, as the CSP hash expects');
assert.ok(!html.includes('http://') && !html.includes('https://'), 'no absolute URLs in the page source');
assert.ok(!/unsafe-eval/.test(html), 'no eval permission requested');
assert.match(html, /min-height:44px/, 'touch targets keep a 44 px floor');

assert.equal(catalog.tools.length, 2898, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2636, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Music').length, 72, 'Music count');

console.log('fretboard radius: ' + entry.testCases.length + ' catalog cases, ' + checked + ' seeded boards (' + cautioned + ' cautioned), refusals and page contract pass');
