/* Planetary gear ratio calculator: catalog replay, an independent Willis and
   contact-velocity reference swept over a grid of tooth sets, published KHK and
   GearStudio anchors, the three tooth-count conditions, refusals and the page
   contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'planetary-gear-ratio-calculator';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* planetary-core:start */';
const endMarker = '/* planetary-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(core), 'the core stays free of DOM access');
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = PlanetaryCore;', sandbox);
const C = sandbox.module.exports;

const plain = (value) => JSON.parse(JSON.stringify(value));
const run = (input) => plain(C.run(input));
const failure = (input) => {
  try { run(input); } catch (error) { return error.message; }
  return null;
};
const base = { sunTeeth: '40', planetTeeth: '20', ringTeeth: '80', planets: '3', fixedMember: 'ring', inputMember: 'sun', inputRpm: '1000' };
const withInput = (overrides) => Object.assign({}, base, overrides);

// ---- Exported contract.
assert.deepEqual(plain(Object.keys(C)).sort(), ['LIMITS', 'MEMBERS', 'MESSAGES', 'run']);
assert.equal(C.LIMITS.teethMin, 4);
assert.equal(C.LIMITS.teethMax, 400);
assert.equal(C.LIMITS.planetsMin, 1);
assert.equal(C.LIMITS.planetsMax, 12);
assert.equal(C.LIMITS.rpmMin, 1);
assert.equal(C.LIMITS.rpmMax, 100000);
assert.deepEqual(plain(C.MEMBERS), ['sun', 'ring', 'carrier']);
assert.ok(Object.keys(C.MESSAGES).every((key) => typeof C.MESSAGES[key] === 'string' && C.MESSAGES[key].length > 8),
  'every message is a sentence');

// ---- Independent reference. The train seen from the carrier is an ordinary
// gear train, so any motion is a common rotation Nc plus k times the locked-
// carrier pattern (sun +1, ring -zs/zr). One member is held and one is driven.
function round(value, digits) {
  const factor = Math.pow(10, digits);
  const result = Math.round(value * factor) / factor;
  return result === 0 ? 0 : result;
}
function refSolve(zs, zp, zr, fixed, driven, rpm) {
  const ratioLocked = -zs / zr; // ring turns against the sun with the carrier held
  let nc;
  let k;
  const relative = { sun: 1, ring: ratioLocked, carrier: 0 };
  if (fixed === 'carrier') {
    nc = 0;
    k = rpm / relative[driven];
  } else if (fixed === 'ring') {
    // ring: nc + k * (-zs/zr) = 0
    k = rpm / (relative[driven] - relative.ring);
    nc = -k * relative.ring;
  } else {
    // sun: nc + k = 0
    k = rpm / (relative[driven] - relative.sun);
    nc = -k * relative.sun;
  }
  const speeds = {
    sun: nc + k * relative.sun,
    ring: nc + k * relative.ring,
    carrier: nc
  };
  const output = ['sun', 'ring', 'carrier'].find((m) => m !== fixed && m !== driven);
  const out = speeds[output];
  const ratio = round(rpm / out, 4);
  const signedText = ratio < 0 ? '-' : '';
  let text;
  if (Math.abs(ratio) >= 1) text = signedText + String(round(Math.abs(ratio), 4)) + ' : 1';
  else text = signedText + '1 : ' + String(round(Math.abs(out / rpm), 4));
  // Contact velocity at the sun-planet mesh: the planet centre runs at
  // wc (zs + zp), the sun-side surface point at wc (zs + zp) - wp zp, and the
  // sun's surface at ws zs; no slip sets them equal (module cancels).
  const wp = (speeds.carrier * (zs + zp) - speeds.sun * zs) / zp;
  return {
    output,
    speeds,
    outputRpm: round(out, 2),
    ratio,
    text,
    direction: ratio < 0 ? 'reverse' : 'same',
    sunRpm: round(speeds.sun, 2),
    ringRpm: round(speeds.ring, 2),
    carrierRpm: round(speeds.carrier, 2),
    planetPinRpm: round(wp - speeds.carrier, 2),
    planetRpm: round(wp, 2)
  };
}

// ---- Published anchors.
// KHK "Gear Systems" 17.1: sun 16, planet 16, ring 48 gives 4 (planetary),
// 1.33333 (solar) and -3 (star).
assert.equal(run({ sunTeeth: '16', planetTeeth: '16', ringTeeth: '48', planets: '3', fixedMember: 'ring', inputMember: 'sun', inputRpm: '1000' }).ratio, 4);
assert.equal(run({ sunTeeth: '16', planetTeeth: '16', ringTeeth: '48', planets: '3', fixedMember: 'sun', inputMember: 'ring', inputRpm: '1000' }).ratioText, '1.3333 : 1');
assert.equal(run({ sunTeeth: '16', planetTeeth: '16', ringTeeth: '48', planets: '3', fixedMember: 'carrier', inputMember: 'sun', inputRpm: '1000' }).ratio, -3);
// KHK "Internal Gears" 2025 combination table.
for (const [zs, zp, zr, planetary, solar, star] of [
  [18, 21, 60, 4.3333, 1.3, -3.3333],
  [40, 20, 80, 3, 1.5, -2]
]) {
  const p = run({ sunTeeth: String(zs), planetTeeth: String(zp), ringTeeth: String(zr), planets: '3', fixedMember: 'ring', inputMember: 'sun', inputRpm: '1000' });
  const s = run({ sunTeeth: String(zs), planetTeeth: String(zp), ringTeeth: String(zr), planets: '3', fixedMember: 'sun', inputMember: 'ring', inputRpm: '1000' });
  const t = run({ sunTeeth: String(zs), planetTeeth: String(zp), ringTeeth: String(zr), planets: '3', fixedMember: 'carrier', inputMember: 'sun', inputRpm: '1000' });
  assert.equal(p.ratio, planetary, 'planetary ratio ' + zs + '/' + zp + '/' + zr);
  assert.equal(s.ratio, solar, 'solar ratio ' + zs + '/' + zp + '/' + zr);
  assert.equal(t.ratio, star, 'star ratio ' + zs + '/' + zp + '/' + zr);
  assert.equal(p.direction, 'same');
  assert.equal(s.direction, 'same');
  assert.equal(t.direction, 'reverse');
}
// GearStudio's worked 19 / 26 / 71 set at 1000 rpm, ring fixed.
const gs = run({ sunTeeth: '19', planetTeeth: '26', ringTeeth: '71', planets: '3', fixedMember: 'ring', inputMember: 'sun', inputRpm: '1000' });
assert.equal(gs.carrierRpm, 211.11);
assert.equal(gs.ratio, 4.7368);
assert.equal(gs.planetPinRpm, -576.5);
assert.equal(gs.planetRpm, -365.38);
assert.equal(gs.equalSpacing, true);
assert.equal(gs.adjacentClear, true);
// The 16 / 16 / 48 set needs planet teeth (48 - 16) / 2 = 16 and fails equal spacing with 3 planets.
const khk = run({ sunTeeth: '16', planetTeeth: '16', ringTeeth: '48', planets: '3', fixedMember: 'ring', inputMember: 'sun', inputRpm: '1000' });
assert.equal(khk.equalSpacing, false);
assert.equal(khk.spacingRemainder, 1);
assert.equal(khk.adjacentClear, true);
// The default set, 40 / 20 / 80 with 3 planets, passes both conditions (KHK's row).
const def = run(base);
assert.equal(def.ratio, 3);
assert.equal(def.outputRpm, 333.33);
assert.equal(def.sunRpm, 1000);
assert.equal(def.ringRpm, 0);
assert.equal(def.carrierRpm, 333.33);
assert.equal(def.planetPinRpm, -1333.33);
assert.equal(def.planetRpm, -1000);
assert.equal(def.equalSpacing, true);
assert.equal(def.spacingRemainder, 0);
assert.equal(def.adjacentClear, true);
assert.equal(def.outputMember, 'carrier');
assert.equal(def.ratioText, '3 : 1');
assert.equal(def.direction, 'same');

// ---- Sweep a grid of unshifted tooth sets and all six arrangements: the core
// must reproduce the independent reference, satisfy the Willis equation and
// keep the fixed member still.
let swept = 0;
for (let zs = 4; zs <= 24; zs += 1) {
  for (let zp = 4; zp <= 16; zp += 1) {
    const zr = zs + 2 * zp;
    if (zr > 400) continue;
    for (const planets of [1, 2, 3, 4, 5]) {
      for (const fixed of ['sun', 'ring', 'carrier']) {
        for (const driven of ['sun', 'ring', 'carrier']) {
          if (driven === fixed) continue;
          const rpm = 1000;
          const input = {
            sunTeeth: String(zs), planetTeeth: String(zp), ringTeeth: String(zr),
            planets: String(planets), fixedMember: fixed, inputMember: driven, inputRpm: String(rpm)
          };
          const got = run(input);
          const ref = refSolve(zs, zp, zr, fixed, driven, rpm);
          const label = zs + '/' + zp + '/' + zr + ' ' + fixed + '>' + driven + ' N' + planets;
          assert.equal(got.outputMember, ref.output, 'output member ' + label);
          assert.equal(got.outputRpm, ref.outputRpm, 'output speed ' + label);
          assert.equal(got.ratio, ref.ratio, 'ratio ' + label);
          assert.equal(got.ratioText, ref.text, 'ratio text ' + label);
          assert.equal(got.direction, ref.direction, 'direction ' + label);
          assert.equal(got.sunRpm, ref.sunRpm, 'sun speed ' + label);
          assert.equal(got.ringRpm, ref.ringRpm, 'ring speed ' + label);
          assert.equal(got.carrierRpm, ref.carrierRpm, 'carrier speed ' + label);
          assert.equal(got.planetPinRpm, ref.planetPinRpm, 'planet pin speed ' + label);
          assert.equal(got.planetRpm, ref.planetRpm, 'planet speed ' + label);
          assert.equal(got.spacingRemainder, (zs + zr) % planets, 'spacing remainder ' + label);
          assert.equal(got.equalSpacing, (zs + zr) % planets === 0, 'equal spacing ' + label);
          assert.equal(got.adjacentClear, planets === 1 ? true : zp + 2 < (zs + zp) * Math.sin(Math.PI / planets), 'clearance ' + label);
          // One member is held at zero, the driven member turns at the input speed.
          const zeros = ['sun', 'ring', 'carrier'].filter((m) => plain(got)[m + 'Rpm'] === 0);
          assert.ok(zeros.includes(fixed), 'fixed member is still: ' + label);
          assert.ok(got.inputRpm === rpm, 'input speed echoed ' + label);
          // Willis equation on the rounded speeds.
          const residual = zs * (got.sunRpm - got.carrierRpm) + zr * (got.ringRpm - got.carrierRpm);
          assert.ok(Math.abs(residual) <= 0.0101 * (zs + zr) + 1e-9, 'Willis residual ' + label + ': ' + residual);
          // The planet pin speed is the difference of the two planet speeds.
          assert.ok(Math.abs((got.planetRpm - got.carrierRpm) - got.planetPinRpm) <= 0.011, 'planet pin difference ' + label);
          swept += 1;
        }
      }
    }
  }
}
assert.ok(swept > 6000, 'the sweep covered the grid: ' + swept);

// ---- The three conditions as reported flags.
assert.equal(run(withInput({ sunTeeth: '40', planetTeeth: '20', ringTeeth: '80', planets: '6' })).equalSpacing, true);
assert.equal(run(withInput({ sunTeeth: '40', planetTeeth: '20', ringTeeth: '80', planets: '6' })).adjacentClear, true);
assert.equal(run(withInput({ sunTeeth: '40', planetTeeth: '20', ringTeeth: '80', planets: '10' })).equalSpacing, true);
assert.equal(run(withInput({ sunTeeth: '40', planetTeeth: '20', ringTeeth: '80', planets: '10' })).adjacentClear, false);
assert.equal(run(withInput({ sunTeeth: '40', planetTeeth: '20', ringTeeth: '80', planets: '12' })).adjacentClear, false);
assert.equal(run(withInput({ sunTeeth: '16', planetTeeth: '16', ringTeeth: '48', planets: '5' })).equalSpacing, false);
assert.equal(run(withInput({ sunTeeth: '16', planetTeeth: '16', ringTeeth: '48', planets: '5' })).spacingRemainder, 4);
assert.equal(run(withInput({ sunTeeth: '16', planetTeeth: '16', ringTeeth: '48', planets: '5' })).adjacentClear, true);
assert.equal(run(withInput({ sunTeeth: '16', planetTeeth: '16', ringTeeth: '48', planets: '6' })).equalSpacing, false);
assert.equal(run(withInput({ sunTeeth: '16', planetTeeth: '16', ringTeeth: '48', planets: '6' })).adjacentClear, false);
assert.equal(run(withInput({ planets: '1' })).adjacentClear, true, 'a single planet has no neighbour');
assert.equal(run(withInput({ planets: '1' })).equalSpacing, true);

// ---- Coaxial refusals for a grid of mismatched tooth sets.
for (const [zs, zp, zr] of [[16, 16, 47], [16, 16, 49], [40, 20, 90], [40, 20, 20], [10, 4, 17], [4, 198, 399]]) {
  const expected = 'Coaxial condition failed: sun ' + zs + ' + 2 \u00d7 planet ' + zp + ' = ' + (zs + 2 * zp)
    + ', not the ring\'s ' + zr + ' teeth.';
  assert.equal(failure(withInput({ sunTeeth: String(zs), planetTeeth: String(zp), ringTeeth: String(zr) })), expected);
}

// ---- Bounds.
const low = run(withInput({ sunTeeth: '4', planetTeeth: '198', ringTeeth: '400', planets: '2', inputRpm: '1' }));
assert.equal(low.ratio, 101);
assert.equal(low.ratioText, '101 : 1');
assert.equal(low.outputRpm, 0.01);
assert.equal(low.sunTeeth, 4);
assert.equal(low.ringTeeth, 400);
const high = run(withInput({ inputRpm: '100000' }));
assert.equal(high.carrierRpm, 33333.33);
assert.equal(high.planetPinRpm, -133333.33);
assert.equal(high.planetRpm, -100000);
const one = run(withInput({ sunTeeth: '4', planetTeeth: '4', ringTeeth: '12', planets: '1', inputRpm: '1' }));
assert.equal(one.carrierRpm, 0.25);
assert.equal(one.planetPinRpm, -0.75);
assert.equal(one.planetRpm, -0.5);
const trimmed = run(withInput({ sunTeeth: ' 40 ', fixedMember: 'Ring', inputMember: 'Sun' }));
assert.equal(trimmed.ratio, 3);
assert.equal(trimmed.fixedMember, 'ring');
assert.equal(trimmed.inputMember, 'sun');

// ---- Refusals.
const bad = [
  [{ sunTeeth: '' }, 'Sun gear tooth count is empty; enter a whole number from 4 to 400.'],
  [{ sunTeeth: '16.5' }, 'Sun gear tooth count must be a whole number from 4 to 400, not "16.5".'],
  [{ sunTeeth: '3' }, 'Sun gear tooth count must be between 4 and 400.'],
  [{ sunTeeth: '401' }, 'Sun gear tooth count must be between 4 and 400.'],
  [{ planetTeeth: '' }, 'Planet gear tooth count is empty; enter a whole number from 4 to 400.'],
  [{ planetTeeth: 'abc' }, 'Planet gear tooth count must be a whole number from 4 to 400, not "abc".'],
  [{ planetTeeth: '3' }, 'Planet gear tooth count must be between 4 and 400.'],
  [{ ringTeeth: '' }, 'Ring gear tooth count is empty; enter a whole number from 4 to 400.'],
  [{ ringTeeth: '80a' }, 'Ring gear tooth count must be a whole number from 4 to 400, not "80a".'],
  [{ ringTeeth: '401' }, 'Ring gear tooth count must be between 4 and 400.'],
  [{ planets: '' }, 'Number of planets is empty; enter a whole number from 1 to 12.'],
  [{ planets: '3.5' }, 'Number of planets must be a whole number from 1 to 12, not "3.5".'],
  [{ planets: '0' }, 'Number of planets must be between 1 and 12.'],
  [{ planets: '13' }, 'Number of planets must be between 1 and 12.'],
  [{ fixedMember: 'hub' }, 'Choose which member is held fixed: the ring, the sun or the carrier.'],
  [{ inputMember: '' }, 'Choose which member is driven: the sun, the ring or the carrier.'],
  [{ fixedMember: 'ring', inputMember: 'ring' }, 'The fixed member and the driven member must be different; the output is the third member.'],
  [{ inputRpm: '' }, 'Input speed is empty; enter a positive number in rpm.'],
  [{ inputRpm: '1000rpm' }, 'Input speed must be a positive number in rpm, not "1000rpm".'],
  [{ inputRpm: '0' }, 'Input speed must be between 1 and 100000 rpm.'],
  [{ inputRpm: '0.5' }, 'Input speed must be between 1 and 100000 rpm.'],
  [{ inputRpm: '100001' }, 'Input speed must be between 1 and 100000 rpm.'],
  [{ inputRpm: '-5' }, 'Input speed must be a positive number in rpm, not "-5".'],
  [{ inputRpm: '.5' }, 'Input speed must be a positive number in rpm, not ".5".']
];
for (const [overrides, message] of bad) {
  assert.equal(failure(withInput(overrides)), message, 'refusal: ' + JSON.stringify(overrides));
}
// The tooth count is checked before the coaxial condition, and the coaxial
// condition before the planet count.
assert.equal(failure(withInput({ sunTeeth: '40', planetTeeth: '20', ringTeeth: '90', planets: '' })),
  'Coaxial condition failed: sun 40 + 2 \u00d7 planet 20 = 80, not the ring\'s 90 teeth.');
assert.equal(failure(withInput({ sunTeeth: 'x', planetTeeth: '', ringTeeth: '' })),
  'Sun gear tooth count must be a whole number from 4 to 400, not "x".');

// ---- Catalog replay.
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record missing');
assert.equal(catalog.tools.filter((tool) => tool.slug === slug).length, 1, 'the slug appears once');
assert.equal(record.name, 'Planetary Gear Ratio Calculator');
assert.equal(record.category, 'Mechanical & Structural Engineering');
assert.equal(record.subcategory, 'Estimation & calculation');
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.equal(record.reviewedAt, null);
assert.equal(record.listed, true);
assert.equal(record.sources.length, 3, 'three cited sources');
assert.deepEqual(record.sources.map((item) => item.url), [
  'https://khkgears.net/new/gear_knowledge/gear_technical_reference/gear_systems.html',
  'https://khkgears.net/pdf/2025/internal-gears.pdf',
  'https://www.tec-science.com/mechanical-power-transmission/planetary-gear/transmission-ratios-of-planetary-gears-willis-equation/'
]);
assert.equal(record.testCases.length, 52, '52 catalog cases');
assert.equal(record.testCases.filter((entry) => entry.kind === 'golden').length, 16);
assert.equal(record.testCases.filter((entry) => entry.kind === 'boundary').length, 10);
assert.equal(record.testCases.filter((entry) => entry.kind === 'validation').length, 26);
assert.ok(/Willis equation/.test(record.method), 'the method names the model');
assert.ok(/coaxial/i.test(record.method), 'the method states the tooth-count conditions');

for (const testCase of record.testCases) {
  const input = Object.assign({}, testCase.input);
  if (testCase.expectedError) {
    assert.equal(failure(input), testCase.expectedError, 'refusal: ' + testCase.name);
    continue;
  }
  const result = run(input);
  assert.deepEqual(Object.keys(testCase.expected).sort(), Object.keys(result).sort(), 'result shape: ' + testCase.name);
  for (const key of Object.keys(testCase.expected)) {
    assert.deepEqual(result[key], testCase.expected[key], testCase.name + ' ' + key);
  }
}

// ---- A slug, name or alias belongs to one tool only and the new tags are new.
const names = new Map();
for (const tool of catalog.tools) {
  for (const value of [tool.name, ...(tool.aliases || [])]) {
    const key = value.toLowerCase();
    if (!names.has(key)) names.set(key, new Set());
    names.get(key).add(tool.slug);
  }
}
for (const value of [record.name, ...record.aliases]) {
  const owners = names.get(value.toLowerCase());
  assert.equal(owners.size, 1, 'name or alias belongs to one tool: ' + value);
  assert.ok(owners.has(slug), 'name or alias belongs to this tool: ' + value);
}
for (const tag of ['planetary-gear', 'epicyclic', 'gear-train', 'willis-equation', 'sun-gear']) {
  assert.ok(record.tags.includes(tag), 'the record carries ' + tag);
  const owners = catalog.tools.filter((tool) => tool.slug !== slug && (tool.tags || []).includes(tag));
  assert.equal(owners.length, 0, tag + ' is unique to this tool');
}

// ---- Catalog totals and the category this tool joins.
assert.equal(catalog.tools.length, 3158, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2896, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Mechanical & Structural Engineering').length, 80, 'Mechanical count');

// ---- Page contract.
assert.ok(/<h1>Planetary Gear Ratio Calculator<\/h1>/.test(html), 'heading');
assert.ok(/<form id="planetary-form" novalidate>/.test(html), 'form');
for (const id of ['sun', 'planet', 'ring', 'planets', 'fixed', 'driven', 'rpm', 'err', 'run', 'status', 'out',
  'result-label', 'headline', 'stats', 'speeds', 'check-coaxial', 'check-spacing', 'check-clearance', 'method']) {
  assert.ok(html.includes('id="' + id + '"'), 'element id: ' + id);
}
for (const label of ['Sun gear teeth', 'Planet gear teeth', 'Ring gear teeth', 'Number of planets', 'Fixed member', 'Driven member', 'Input speed (rpm)']) {
  assert.ok(html.includes('>' + label + '</label>'), 'label: ' + label);
}
for (const option of ['Ring gear', 'Sun gear', 'Carrier']) {
  assert.ok(html.includes('>' + option + '</option>'), 'option: ' + option);
}
assert.ok(/<option value="ring" selected>Ring gear<\/option>/.test(html), 'the ring is fixed by default');
assert.ok(/<option value="sun" selected>Sun gear<\/option>/.test(html), 'the sun is driven by default');
assert.ok(/<button type="submit" id="run">Calculate the gear ratio<\/button>/.test(html), 'submit button');
assert.ok(/aria-live="polite"/.test(html), 'results are announced');
assert.ok(/role="alert"/.test(html), 'refusals are announced');
assert.ok(/\[hidden\]\{display:none !important\}/.test(html), 'hidden panels stay hidden');
assert.ok(/els\.sun\.value = "40"/.test(html) && /els\.planet\.value = "20"/.test(html)
  && /els\.ring\.value = "80"/.test(html) && /els\.planets\.value = "3"/.test(html) && /els\.rpm\.value = "1000"/.test(html),
  'the default set is the KHK 40 / 20 / 80 example');
assert.ok(/Willis equation/.test(html), 'the method note states the model');
assert.ok(/z_r = z_s \+ 2 z_p/.test(html), 'the method note states the coaxial condition');
assert.ok(/sin\(180&deg; \/ N\)/.test(html), 'the method note states the clearance condition');
assert.ok(/refuses a tooth set that breaks the first condition/.test(html), 'the method note says which condition refuses');
assert.ok(!/https?:\/\//.test(html), 'no off-site links or requests');
assert.ok(!/\son[a-z]+\s*=/i.test(html), 'no inline event handlers');
assert.equal((html.match(/<script>/g) || []).length, 1, 'a single inline script block');
assert.equal((html.match(/<script[^>]*src=/g) || []).length, 2, 'the theme and shell scripts only');

console.log('planetary gear ratio calculator: ok (' + swept + ' arrangements swept, 52 catalog cases, 3 sources)');
