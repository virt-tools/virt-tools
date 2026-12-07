/* Regression checks for the bevel gear geometry core.
 * The pitch cone angles, cone distance, face-width limit and worked example follow
 * the KHK Gear Technical Reference (section 4.4 and Table 4.17) cited in the record.
 */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const pagePath = path.join(root, 'frontend/tools/bevel-gear-geometry-calculator/index.html');
const html = fs.readFileSync(pagePath, 'utf8');
const startMarker = '/* bevel-gear-core:start */';
const endMarker = '/* bevel-gear-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'bevel gear core markers missing');
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(html.slice(start, end + endMarker.length) + '\nmodule.exports = BevelGearCore;', sandbox);
const C = sandbox.module.exports;

const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === 'bevel-gear-geometry-calculator');

function plain(value) {
  return JSON.parse(JSON.stringify(value));
}

function close(actual, expected, label, tolerance) {
  const limit = tolerance || 1e-9;
  if (expected === 0) {
    assert.ok(Math.abs(actual) <= 1e-12, label + ': expected 0, got ' + actual);
    return;
  }
  const relative = Math.abs(actual - expected) / Math.abs(expected);
  assert.ok(relative <= limit, label + ': ' + actual + ' vs ' + expected + ' (' + relative + ')');
}

// 1. The catalog record exists and stays a conservative, listed, documented tool.
assert.ok(record, 'catalog record missing');
assert.equal(record.name, 'Bevel Gear Geometry Calculator');
assert.equal(record.category, 'Mechanical & Structural Engineering');
assert.equal(record.subcategory, 'Estimation & calculation');
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.equal(record.listed, true);
assert.equal(record.reviewedAt, null);
assert.ok(record.description.length > 80, 'description is too thin');
assert.ok(record.method.includes('atan2(sin sigma'), 'method states the pitch cone rule');
assert.ok(record.method.includes('R / 3'), 'method states the face-width limit');
assert.ok(record.tags.includes('bevel-gear') && record.tags.includes('pitch-cone'), 'tags name the domain');
assert.equal(new Set(record.aliases).size, record.aliases.length, 'aliases are unique inside the record');
assert.equal(new Set(record.tags).size, record.tags.length, 'tags are unique inside the record');
assert.equal(record.sources.length, 3, 'all three references are cited');
for (const source of record.sources) {
  assert.ok(source.title && /^https:\/\//.test(source.url), 'source has a title and an https URL');
}

// 2. Every documented case replays through the core.
assert.ok(record.testCases.length >= 25, 'the record documents a useful number of cases');
let goldens = 0;
let refusals = 0;
for (const testCase of record.testCases) {
  if (testCase.expectedError) {
    assert.throws(() => C.calculate(testCase.input), (error) => {
      assert.equal(error.message, testCase.expectedError, 'message for ' + testCase.name);
      return true;
    }, testCase.name);
    refusals += 1;
    continue;
  }
  const result = plain(C.calculate(testCase.input));
  assert.deepEqual(Object.keys(result).sort(), Object.keys(testCase.expected).sort(),
    'result fields for ' + testCase.name);
  for (const [key, expected] of Object.entries(testCase.expected)) {
    if (typeof expected === 'number') {
      close(result[key], expected, testCase.name + ' / ' + key);
    } else {
      assert.deepEqual(result[key], expected, testCase.name + ' / ' + key);
    }
  }
  goldens += 1;
}
assert.ok(goldens >= 10 && refusals >= 10, 'golden and refusal cases are both present');

// 3. The KHK Table 4.17 worked example (m 3, z 20/40, shaft angle 90) is reproduced.
const example = C.calculate({});
close(example.pitchConePinionDeg, 26.56505, 'KHK pinion cone angle', 1e-6);
close(example.pitchConeGearDeg, 63.43495, 'KHK gear cone angle', 1e-6);
close(example.coneDistance, 67.0820, 'KHK cone distance', 1e-5);
close(example.faceWidthMax, example.coneDistance / 3, 'KHK face-width limit', 1e-9);
close(example.apexToPitchPinion, 60, 'KHK apex to pinion pitch plane');
close(example.apexToPitchGear, 30, 'KHK apex to gear pitch plane');
assert.equal(example.ratio, 2);

// 4. The documented defaults load on the page and keep their string shape.
for (const [key, value] of Object.entries(C.DEFAULTS)) {
  assert.equal(typeof value, 'string', 'default ' + key + ' is a string');
}
assert.deepEqual(plain(C.DEFAULTS), { module: '3', pinion: '20', gear: '40', shaftAngle: '90', faceWidth: '20' });

// 5. Formatting reads like an engineering drawing.
assert.equal(C.formatAngle(26.5650511771), '26.6\u00b0');
assert.equal(C.formatAngle(90), '90\u00b0');
assert.equal(C.formatAngle(0), '0\u00b0');
assert.equal(C.formatAngle(null), '\u2014');
assert.equal(C.formatLength(67.082039325), '67.1');
assert.equal(C.formatLength(40000), '40,000');
assert.equal(C.formatLength(0.0015), '0.0015');
assert.equal(C.formatLength(null), '\u2014');
assert.equal(C.formatRatio(2), '2 : 1');
assert.equal(C.threeSig(1000), '1,000');
assert.equal(C.threeSig(0), '0');

// 6. Geometry invariants hold across a seeded sweep of valid pairs.
let seed = 20261207;
function next() {
  seed = (seed * 1103515245 + 12345) % 2147483648;
  return seed / 2147483648;
}
let rounds = 0;
let refusedRounds = 0;
for (let round = 0; round < 320; round += 1) {
  const m = Number((0.1 + next() * 24).toFixed(4));
  const z1 = 3 + Math.floor(next() * 120);
  const z2 = 3 + Math.floor(next() * 120);
  const sigma = Number((10 + next() * 160).toFixed(4));
  let result;
  try {
    result = C.calculate({ module: String(m), pinion: String(z1), gear: String(z2), shaftAngle: String(sigma), faceWidth: '0.1' });
  } catch (error) {
    assert.ok(error.message === C.ERRORS.internalCone || error.message === C.ERRORS.faceWidthWide,
      'only an internal cone or a wide face is refused, got ' + error.message);
    refusedRounds += 1;
    continue;
  }
  rounds += 1;
  close(result.pitchConePinionDeg + result.pitchConeGearDeg, sigma, 'cone angles add to the shaft angle', 1e-9);
  close(result.pitchDiameterPinion, m * z1, 'pinion pitch diameter');
  close(result.pitchDiameterGear, m * z2, 'gear pitch diameter');
  close(result.ratio, z2 / z1, 'ratio');
  close(result.coneDistance * Math.sin(result.pitchConePinionDeg * Math.PI / 180), m * z1 / 2, 'cone distance and pinion radius');
  close(result.coneDistance * Math.sin(result.pitchConeGearDeg * Math.PI / 180), m * z2 / 2, 'cone distance and gear radius');
  close(result.apexToPitchPinion, result.coneDistance * Math.cos(result.pitchConePinionDeg * Math.PI / 180), 'pinion apex distance');
  close(result.apexToPitchGear, result.coneDistance * Math.cos(result.pitchConeGearDeg * Math.PI / 180), 'gear apex distance');
  close(result.virtualTeethPinion, z1 / Math.cos(result.pitchConePinionDeg * Math.PI / 180), 'pinion virtual teeth');
  close(result.virtualTeethGear, z2 / Math.cos(result.pitchConeGearDeg * Math.PI / 180), 'gear virtual teeth');
  assert.ok(result.pitchConePinionDeg > 0 && result.pitchConePinionDeg < 90, 'pinion cone below 90');
  assert.ok(result.pitchConeGearDeg > 0 && result.pitchConeGearDeg < 90, 'gear cone below 90');
  assert.ok(result.faceWidthMax > 0, 'a positive face-width limit');
}
assert.equal(rounds + refusedRounds, 320);
assert.ok(rounds > 100, 'the sweep exercised the solution, got ' + rounds);

// 7. Face width is accepted up to R / 3 and refused just above it.
const limit = C.calculate({ faceWidth: '22.360679775' });
close(limit.faceWidth, limit.faceWidthMax, 'the limit itself is accepted', 1e-12);
close(limit.midFaceModule, 2.5, 'mid-face module at the limit');
assert.throws(() => C.calculate({ faceWidth: '22.36068' }), (error) => error.message === C.ERRORS.faceWidthWide);
assert.throws(() => C.calculate({ faceWidth: '22.37' }), (error) => error.message === C.ERRORS.faceWidthWide);

// 8. Determinism and decimal commas.
const twice = [plain(C.calculate({ module: '3,0', pinion: '20', gear: '40', shaftAngle: '90', faceWidth: '20,0' })),
  plain(C.calculate({ module: '3,0', pinion: '20', gear: '40', shaftAngle: '90', faceWidth: '20,0' }))];
assert.deepEqual(twice[0], twice[1], 'the core is deterministic');
close(twice[0].coneDistance, example.coneDistance, 'decimal comma cone distance');

// 9. Refusals name the field and the range, and never accept a hidden fallback.
const cases = [
  [{ module: '' }, C.ERRORS.moduleMissing],
  [{ pinion: '' }, C.ERRORS.pinionMissing],
  [{ gear: '' }, C.ERRORS.gearMissing],
  [{ shaftAngle: '' }, C.ERRORS.shaftAngleMissing],
  [{ faceWidth: '' }, C.ERRORS.faceWidthMissing],
  [{ module: '0.09' }, C.ERRORS.module],
  [{ module: '101' }, C.ERRORS.module],
  [{ module: 'three' }, C.ERRORS.module],
  [{ pinion: '2' }, C.ERRORS.pinion],
  [{ gear: '401' }, C.ERRORS.gear],
  [{ pinion: '20.5' }, C.ERRORS.pinion],
  [{ shaftAngle: '9' }, C.ERRORS.shaftAngle],
  [{ shaftAngle: '171' }, C.ERRORS.shaftAngle],
  [{ faceWidth: '0' }, C.ERRORS.faceWidth],
  [{ shaftAngle: '170' }, C.ERRORS.internalCone]
];
for (const [override, message] of cases) {
  assert.throws(() => C.calculate(Object.assign({}, override)), (error) => {
    assert.equal(error.message, message, JSON.stringify(override));
    return true;
  }, JSON.stringify(override));
}

// 10. The page wires the same constants the core documents.
assert.equal(C.MIN_MODULE, 0.1);
assert.equal(C.MAX_MODULE, 100);
assert.equal(C.MIN_TEETH, 3);
assert.equal(C.MAX_TEETH, 400);
assert.equal(C.MIN_SHAFT_DEG, 10);
assert.equal(C.MAX_SHAFT_DEG, 170);
assert.ok(html.includes('<h1>Bevel Gear Geometry Calculator</h1>'));
assert.ok(html.includes('/assets/app.js'), 'the shared shell runs on the page');
assert.ok(!/https?:\/\//.test(html.replace(/<p class="note">[\s\S]*?<\/p>/, '')),
  'the page itself loads nothing from another origin');
assert.ok(!/\son[a-z]+\s*=/i.test(html.replace(/<p class="note">[\s\S]*?<\/p>/, '')),
  'the page markup carries no inline handlers');
assert.ok(html.includes('id="warn"') && html.includes('aria-live="polite"'), 'the result is announced');
const ids = [...html.matchAll(/\sid="([^"]+)"/g)].map((match) => match[1]);
assert.equal(new Set(ids).size, ids.length, 'ids are unique');

console.log('bevel gear geometry: all checks passed, ' + goldens + ' golden, ' + refusals
  + ' refusal, ' + rounds + ' solved rounds (' + refusedRounds + ' refused)');
