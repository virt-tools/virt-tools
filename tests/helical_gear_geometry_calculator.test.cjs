/* Helical gear geometry: the normal-to-transverse conversion, diameters, lead,
   virtual teeth, contact ratios, refusal messages, catalog replay and the page
   contract. The published KHK example is pinned as an outside check. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'helical-gear-geometry-calculator';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* helical-gear-core:start */';
const endMarker = '/* helical-gear-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(core), 'the core stays free of DOM access');
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = HelicalGearCore;', sandbox);
const C = sandbox.module.exports;

const text = (value) => JSON.parse(JSON.stringify(value));
const run = (input) => text(C.calculate(input));
const failure = (input) => {
  try { C.calculate(input); } catch (error) { return error.message; }
  return null;
};
const base = { mn: '2', beta: '15', alpha: '20', z1: '20', z2: '60', face: '' };
const withInput = (patch) => Object.assign({}, base, patch);

// ---- Exported contract.
assert.equal(Array.from(C.LIMITS.mn).join(','), '0.1,100');
assert.equal(Array.from(C.LIMITS.beta).join(','), '1,45');
assert.equal(Array.from(C.LIMITS.alpha).join(','), '12,30');
assert.equal(Array.from(C.LIMITS.teeth).join(','), '3,400');
assert.equal(Array.from(C.LIMITS.face).join(','), '1,1000');
assert.equal(C.DEFAULTS.mn, '2');
assert.equal(C.DEFAULTS.beta, '15');
assert.equal(C.DEFAULTS.face, '20');
assert.ok(Object.keys(C.MESSAGES).length >= 2, 'the warning texts are exported');

// ---- Defaults: transverse module, pressure angle and diameters.
const def = run(withInput({ face: '20' }));
assert.equal(def.mtText, '2.071');
assert.equal(def.alphaTText, '20.647');
assert.equal(def.d1Text, '41.411');
assert.equal(def.d2Text, '124.233');
assert.equal(def.aText, '82.822');
assert.equal(def.db1Text, '38.751');
assert.equal(def.db2Text, '116.254');
assert.equal(def.da1Text, '45.411');
assert.equal(def.df2Text, '119.233');
assert.equal(def.pxText, '24.276');
assert.equal(def.lead1Text, '485.527');
assert.equal(def.zv1Text, '22.192');
assert.equal(def.ratioText, '3');
assert.equal(def.contact.epsAlphaText, '1.592');
assert.equal(def.contact.epsBetaText, '0.824');
assert.equal(def.contact.epsTotalText, '2.416');
assert.equal(def.warnings.length, 0);

// ---- Published KHK worked example (m_n = 3, beta = 30, alpha_n = 20, z = 12/60):
// alpha_t 22.79588, d 41.569/207.846, db 38.322/191.611. The table adds a small
// profile shift, so its centre distance (125.000) and tip diameters are not ours.
const khk = run({ mn: '3', beta: '30', alpha: '20', z1: '12', z2: '60', face: '' });
assert.equal(khk.alphaTText, '22.796');
assert.equal(khk.d1Text, '41.569');
assert.equal(khk.d2Text, '207.846');
assert.equal(khk.db1Text, '38.322');
assert.equal(khk.db2Text, '191.611');
assert.equal(khk.aText, '124.708', 'unshifted centre distance');
assert.ok(Math.abs(khk.a - 3 * 72 / 2 / Math.cos(Math.PI / 6)) < 1e-9);

// A second KHK example: m_n = 2, z = 30, beta = 15 gives a reference diameter of 62.117.
assert.equal(run({ mn: '2', beta: '15', alpha: '20', z1: '30', z2: '30', face: '' }).d1Text, '62.117');

// ---- The transverse values follow their definitions at every sampling point.
const grid = [
  ['1', '10', '14.5', '18', '37', ''],
  ['2.5', '22', '20', '13', '52', '15'],
  ['8', '35', '25', '41', '19', '60'],
];
for (const [mn, beta, alpha, z1, z2, face] of grid) {
  const r = run({ mn, beta, alpha, z1, z2, face });
  const rad = Number(beta) * Math.PI / 180;
  assert.ok(Math.abs(r.mt - Number(mn) / Math.cos(rad)) < 1e-12, 'mt = mn / cos beta');
  assert.ok(Math.abs(r.alphaTDeg - Math.atan(Math.tan(Number(alpha) * Math.PI / 180) / Math.cos(rad)) * 180 / Math.PI) < 1e-12);
  assert.ok(Math.abs(r.d1 - r.mt * Number(z1)) < 1e-12, 'd = mt z');
  assert.ok(Math.abs(r.a - (r.d1 + r.d2) / 2) < 1e-12, 'centre distance is half the diameter sum');
  assert.ok(Math.abs(r.db1 - r.d1 * Math.cos(r.alphaTDeg * Math.PI / 180)) < 1e-12, 'db = d cos alphaT');
  assert.ok(Math.abs(r.da1 - r.d1 - 2 * Number(mn)) < 1e-12, 'tip adds 2 mn');
  assert.ok(Math.abs(r.df1 - r.d1 + 2.5 * Number(mn)) < 1e-12, 'root removes 2.5 mn');
  assert.ok(Math.abs(r.px - r.pt / Math.tan(rad)) < 1e-9, 'axial pitch is pt / tan beta');
  assert.ok(Math.abs(r.lead1 - Number(z1) * r.px) < 1e-9, 'lead is z times the axial pitch');
  assert.ok(Math.abs(r.zv1 - Number(z1) / Math.cos(rad) ** 3) < 1e-9, 'virtual teeth are z / cos^3 beta');
  assert.ok(Math.abs(r.ratio - Number(z2) / Number(z1)) < 1e-12, 'ratio is z2 / z1');
}
// At 45 degrees the axial pitch equals the transverse pitch.
const diag = run({ mn: '2.5', beta: '45', alpha: '20', z1: '15', z2: '45', face: '' });
assert.equal(diag.pxText, diag.ptText);
assert.equal(diag.warnings.length, 1, 'a helix above 30 degrees warns about thrust');
// A gear smaller than its pinion keeps a ratio below one.
assert.equal(run(withInput({ z1: '40', z2: '20' })).ratioText, '0.5');
// A 1:1 pair has equal diameters and the same lead.
const equal = run({ mn: '1.5', beta: '25', alpha: '25', z1: '24', z2: '24', face: '12' });
assert.equal(equal.d1Text, equal.d2Text);
assert.equal(equal.lead1Text, equal.lead2Text);

// ---- Contact ratios: the overlap ratio is face width over axial pitch.
assert.ok(Math.abs(def.contact.epsBeta - 20 * Math.sin(15 * Math.PI / 180) / (Math.PI * 2)) < 1e-12);
assert.ok(Math.abs(def.contact.epsBeta - 20 / def.px) < 1e-9, 'overlap ratio is face width / axial pitch');
assert.ok(Math.abs(def.contact.epsTotal - def.contact.epsAlpha - def.contact.epsBeta) < 1e-12);
const wider = run(withInput({ face: '40' }));
assert.ok(Math.abs(wider.contact.epsBeta - 2 * def.contact.epsBeta) < 1e-12, 'twice the face width doubles the overlap');
assert.ok(Math.abs(wider.contact.epsAlpha - def.contact.epsAlpha) < 1e-12, 'face width leaves the transverse ratio alone');
assert.ok(wider.contact.epsTotal > def.contact.epsTotal);
// No face width means no contact block.
assert.equal(run(withInput({ face: '' })).contact, null);
assert.equal(run(withInput({ face: '  ' })).contact, null, 'blank face width is skipped');

// ---- Formatting and parsing.
assert.equal(C.num(2), '2');
assert.equal(C.num(2.5), '2.5');
assert.equal(C.num(1.59238), '1.592');
assert.equal(C.num(-0.0001), '0');
assert.equal(run(withInput({ mn: '2,5' })).mtText, '2.588', 'decimal commas are accepted');
assert.equal(run(withInput({ mn: ' 2 ' })).mtText, '2.071', 'outer spaces are trimmed');
assert.equal(run(withInput({ beta: '15,0' })).alphaTText, '20.647');

// ---- Refusals name the field and the unit.
assert.equal(failure({}), 'Enter the normal module in mm.');
assert.equal(failure(withInput({ mn: '' })), 'Enter the normal module in mm.');
assert.equal(failure(withInput({ mn: 'abc' })), 'Normal module must be a number in mm.');
assert.equal(failure(withInput({ mn: '0' })), 'Normal module must be between 0.1 and 100 mm.');
assert.equal(failure(withInput({ mn: '101' })), 'Normal module must be between 0.1 and 100 mm.');
assert.equal(failure(withInput({ mn: '1e1' })), 'Normal module must be a number in mm.', 'exponent notation is refused');
assert.equal(failure(withInput({ beta: '0' })), 'Helix angle must be between 1 and 45 degrees.');
assert.equal(failure(withInput({ beta: '46' })), 'Helix angle must be between 1 and 45 degrees.');
assert.equal(failure(withInput({ alpha: '35' })), 'Normal pressure angle must be between 12 and 30 degrees.');
assert.equal(failure(withInput({ z1: '' })), 'Enter the pinion teeth.');
assert.equal(failure(withInput({ z1: '2.5' })), 'Pinion teeth must be a whole number between 3 and 400.');
assert.equal(failure(withInput({ z1: '2' })), 'Pinion teeth must be a whole number between 3 and 400.');
assert.equal(failure(withInput({ z2: '401' })), 'Gear teeth must be a whole number between 3 and 400.');
assert.equal(failure(withInput({ z2: 'abc' })), 'Gear teeth must be a whole number between 3 and 400.');
assert.equal(failure(withInput({ face: '0' })), 'Face width must be between 1 and 1000 mm.');
assert.equal(failure(withInput({ face: 'x' })), 'Face width must be a number in mm.');

// ---- The catalog record matches the page and every catalog case replays.
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const records = catalog.tools.filter((tool) => tool.slug === slug);
assert.equal(records.length, 1, 'exactly one catalog record');
const record = records[0];
assert.equal(record.name, 'Helical Gear Geometry Calculator');
assert.equal(record.category, 'Mechanical & Structural Engineering');
assert.equal(record.subcategory, 'Estimation & calculation');
assert.equal(record.listed, true);
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.equal(record.reviewedAt, null);
assert.ok(Array.isArray(record.sources) && record.sources.length >= 2, 'at least two sources');
for (const source of record.sources) {
  assert.ok(source.title && source.title.length > 40, 'source title is specific');
  assert.ok(/^https:\/\//.test(source.url), 'source URL is https');
}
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
assert.equal(catalog.tools.length, 2901, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2639, 'public total');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Mechanical & Structural Engineering').length, 73,
  'Mechanical & Structural Engineering count');

const pick = (result, key) => {
  if (key === 'warnings') return result.warnings.length;
  if (key === 'epsAlphaText' || key === 'epsBetaText' || key === 'epsTotalText') {
    return result.contact === null ? null : result.contact[key];
  }
  if (!(key in result)) throw new Error('unknown expected key: ' + key);
  return result[key];
};
let replayed = 0;
for (const testCase of record.testCases) {
  const input = testCase.input;
  if (testCase.kind === 'validation' || testCase.expected.error) {
    assert.equal(failure(input), testCase.expected.error, testCase.name);
    replayed += 1;
    continue;
  }
  const result = C.calculate(input);
  for (const [key, want] of Object.entries(testCase.expected)) {
    assert.equal(pick(result, key), want, testCase.name + ': ' + key);
  }
  replayed += 1;
}
assert.equal(replayed, record.testCases.length);
assert.ok(record.testCases.length >= 16, 'at least sixteen catalog cases');

// ---- Page contract: shared assets, labelled controls, no storage or network.
const markupIds = new Set([...html.matchAll(/\sid="([^"]+)"/g)].map((match) => match[1]));
const requestedIds = [...html.matchAll(/getElementById\("([^"]+)"\)/g)].map((match) => match[1]);
assert.ok(requestedIds.length >= 9, 'the page looks up its controls');
for (const id of requestedIds) assert.ok(markupIds.has(id), 'script looks up a missing element id: ' + id);
for (const id of ['mn', 'beta', 'alpha', 'z1', 'z2', 'face']) {
  assert.ok(new RegExp('<label[^>]*for="' + id + '"').test(html), 'control has a visible label: ' + id);
}
assert.ok(/aria-live="polite"/.test(html), 'results are announced');
assert.ok(/role="alert"/.test(html), 'errors are announced');
assert.ok(/\/assets\/style\.css/.test(html), 'shared stylesheet');
assert.ok(/\/assets\/theme-init\.js/.test(html) && /\/assets\/app\.js/.test(html), 'shared scripts');
assert.ok(/<main>/.test(html) && /<h1>/.test(html), 'landmark and heading');
assert.ok(/min-height:44px/.test(html), 'controls and buttons keep a touch-sized target');
assert.ok(/focus-visible/.test(html), 'keyboard focus is visible');
assert.ok(/<input type="text" id="mn"/.test(html), 'the module is a text field');
assert.ok(!/fetch\s*\(|XMLHttpRequest|localStorage\s*[.[]|sessionStorage\s*[.[]|indexedDB\s*[.[]|sendBeacon|new Function|eval\s*\(/.test(html),
  'no network, storage or dynamic evaluation');
assert.ok(!/https?:\/\//.test(html), 'no external URLs');
assert.ok(!/<img\b|<iframe\b|@import/.test(html), 'no foreign assets');

console.log('helical gear geometry: ' + record.testCases.length +
  ' catalog cases, the transverse conversion, contact ratios and the page contract pass');
