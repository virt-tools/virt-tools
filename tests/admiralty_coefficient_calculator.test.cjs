/* Regression checks for the admiralty coefficient core and its catalog cases. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'admiralty-coefficient-calculator';
const html = fs.readFileSync(path.join(root, `frontend/tools/${slug}/index.html`), 'utf8');
const startMarker = '/* admiralty-core:start */';
const endMarker = '/* admiralty-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'admiralty core markers missing');
const core = html.slice(start, end + endMarker.length);
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = AdmiraltyCore;', sandbox);
const C = sandbox.module.exports;

const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
assert.equal(catalog.tools.length, 3127, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2865, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Oil, Gas & Marine Engineering').length, 79,
  'Oil, Gas & Marine Engineering count');
const matches = catalog.tools.filter((tool) => tool.slug === slug);
assert.equal(matches.length, 1, 'catalog slug must exist exactly once');
const entry = matches[0];

const close = (actual, expected, tolerance, message) => assert.ok(Math.abs(actual - expected) <= tolerance,
  `${message}: ${actual} != ${expected}`);

const ref = (d, v, p) => ({ mode: 'coefficient', refDisplacement: d, refSpeed: v, refPower: p });

// --- Fixed fixtures, expectations worked out by hand from the definition. ---
// 45,000^(2/3) = 1,265.149 and 14^3 = 2,744, so 1,265.149 x 2,744 / 9,000 = 385.73.
const base = C.calculate(ref('45000', '14', '9000'));
close(base.buoyancyFactor, 1265.149, 0.001, 'two thirds power of 45,000 t');
close(base.speedCube, 2744, 1e-9, '14 knots cubed');
close(base.coefficient, 385.73, 0.005, 'coefficient of the worked point');
assert.equal(base.band, 'below', '385.7 sits under the quoted 400 to 600 range');

// 120,000^(2/3) = 2,432.881 and 22^3 = 10,648, so 2,432.881 x 10,648 / 45,000 = 575.67.
const boxship = C.calculate(ref('120000', '22', '45000'));
close(boxship.coefficient, 575.674, 0.005, 'a loaded boxship point');
assert.equal(boxship.band, 'inside', '575.7 is inside the quoted range');

// 8,000^(2/3) = 400 exactly, so 400 x 1,000 / 1,200 = 333.33.
const coaster = C.calculate(ref('8000', '10', '1200'));
close(coaster.coefficient, 333.333, 0.005, 'a small coaster point');
assert.equal(coaster.band, 'below', '333.3 is under the quoted range');

// (12/14)^3 = 1,728/2,744 = 0.629738, so 9,000 x 0.629738 = 5,667.64 kW.
const slow = C.calculate({ mode: 'power', refDisplacement: '45000', refSpeed: '14', refPower: '9000',
  newDisplacement: '45000', newSpeed: '12' });
close(slow.displacementFactor, 1, 1e-9, 'the same displacement is a factor of one');
close(slow.speedFactor, 0.629738, 1e-5, 'twelve fourteenths cubed');
close(slow.newPower, 5667.64, 0.01, 'power at twelve knots');
close(slow.powerChangePct, -37.03, 0.01, 'the saving in per cent');
assert.equal(slow.largeChange, false, 'fourteen to twelve knots is a moderate step');

// (52,000/30,000)^(2/3) = 1.442961, so 8,500 x 1.442961 = 12,265.17 kW.
const laden = C.calculate({ mode: 'power', refDisplacement: '30000', refSpeed: '15', refPower: '8500',
  newDisplacement: '52000', newSpeed: '15' });
close(laden.displacementFactor, 1.442961, 1e-5, 'fifty two over thirty, to two thirds');
close(laden.newPower, 12265.17, 0.01, 'power to hold fifteen knots laden');
close(laden.powerChange, 3765.17, 0.01, 'the extra power');
close(laden.powerChangePct, 44.3, 0.01, 'the increase in per cent');

// Turning that power back into a speed must return the reference speed.
const back = C.calculate({ mode: 'speed', refDisplacement: '30000', refSpeed: '15', refPower: '8500',
  newDisplacement: '52000', newPower: String(laden.newPower) });
close(back.newSpeed, 15, 1e-6, 'the speed behind 12,265 kW at 52,000 t');

// 0.7^(1/3) = 0.887904, so 14 x 0.887904 = 12.431 knots on 30% less power.
const derate = C.calculate({ mode: 'speed', refDisplacement: '45000', refSpeed: '14', refPower: '9000',
  newDisplacement: '45000', newPower: '6300' });
close(derate.powerFactor, 0.7, 1e-9, 'six thousand three hundred over nine thousand');
close(derate.newSpeed, 12.431, 0.001, 'speed held on seventy per cent of the power');
close(derate.speedChange, -1.569, 0.001, 'the speed lost');

// The cube law: twice the speed needs eight times the power.
const fast = C.calculate({ mode: 'power', refDisplacement: '45000', refSpeed: '10', refPower: '9000',
  newDisplacement: '45000', newSpeed: '20' });
close(fast.speedFactor, 8, 1e-9, 'two cubed');
close(fast.newPower, 72000, 0.01, 'eight times nine thousand kilowatts');

// A point just inside 400 is inside the band; just over 600 is above it.
const onBand = C.calculate(ref('31622.776601683792', '1', '2.49'));
close(onBand.coefficient, 401.606, 0.01, 'a constructed coefficient just inside the band');
assert.equal(onBand.band, 'inside', '401 is inside the quoted range');
const upper = C.calculate(ref('31622.776601683792', '1', '1.6666'));
assert.equal(upper.band, 'above', 'just over 600 is above the quoted range');

// --- Refusals carry the page's own messages. ---
const refuses = (input, message) => assert.throws(() => C.calculate(input),
  (error) => error.message === message, message);
refuses(ref('', '14', '9000'), 'Enter the reference displacement in tonnes.');
refuses(ref('0', '14', '9000'), 'A displacement must be between 1 and 2,000,000 tonnes.');
refuses(ref('45000', '61', '9000'), 'A speed must be between 0.5 and 60 knots.');
refuses(ref('45000', '0', '9000'), 'A speed must be between 0.5 and 60 knots.');
refuses(ref('45000', '14', '0'), 'A shaft power must be between 1 and 300,000 kW.');
refuses(ref('45,000', '14', '9000'), 'Use digits only for the numbers.');
refuses({ mode: 'fuel' }, 'Pick what you want to find: the coefficient, a power or a speed.');
refuses({ mode: 'power', refDisplacement: '45000', refSpeed: '14', refPower: '9000', newDisplacement: '', newSpeed: '12' },
  'Enter the new displacement in tonnes.');

// --- 200 generated conditions: the modes must be inverses of each other. ---
let seed = 20261218;
const random = () => {
  seed = (seed * 1103515245 + 12345) % 2147483648;
  return seed / 2147483648;
};
for (let index = 0; index < 200; index += 1) {
  const d1 = 500 + random() * 199500;
  const v1 = 5 + random() * 20;
  const p1 = 200 + random() * 79800;
  const d2 = d1 * (0.6 + random() * 0.9);
  const v2 = v1 * (0.7 + random() * 0.6);

  const point = C.calculate(ref(String(d1), String(v1), String(p1)));
  const coefficient = Math.pow(d1, 2 / 3) * Math.pow(v1, 3) / p1;
  close(point.coefficient, coefficient, Math.max(0.001, Math.abs(coefficient) * 1e-6),
    `case ${index} the coefficient is D^(2/3) V^3 / P`);
  assert.equal(point.band, coefficient < 400 ? 'below' : coefficient > 600 ? 'above' : 'inside',
    `case ${index} the band follows the coefficient`);

  let scaled;
  try {
    scaled = C.calculate({ mode: 'power', refDisplacement: String(d1), refSpeed: String(v1), refPower: String(p1),
      newDisplacement: String(d2), newSpeed: String(v2) });
  } catch (error) {
    assert.equal(error.message, 'That change asks for more than 400,000 kW; use a point closer to the reference condition.',
      `case ${index} only the range refusal may stop a generated plan`);
    continue;
  }

  const power = p1 * Math.pow(d2 / d1, 2 / 3) * Math.pow(v2 / v1, 3);
  close(scaled.newPower, power, Math.max(0.02, power * 1e-5), `case ${index} power scales as the cube of speed`);
  close(scaled.powerChange, power - p1, Math.max(0.03, power * 1e-5), `case ${index} the change is the difference`);
  assert.equal(scaled.largeChange,
    Math.abs(d2 / d1 - 1) > 0.5 || Math.abs(v2 / v1 - 1) > 0.2,
    `case ${index} a large step is flagged`);

  const inverse = C.calculate({ mode: 'speed', refDisplacement: String(d1), refSpeed: String(v1), refPower: String(p1),
    newDisplacement: String(d2), newPower: String(scaled.newPower) });
  close(inverse.newSpeed, v2, Math.max(0.002, v2 * 1e-4), `case ${index} the speed mode inverts the power mode`);
  close(inverse.powerFactor, scaled.newPower / p1, 1e-5, `case ${index} the power factor matches`);

  const more = C.calculate({ mode: 'power', refDisplacement: String(d1), refSpeed: String(v1), refPower: String(p1),
    newDisplacement: String(d2), newSpeed: String(v2 * 1.05) });
  assert.ok(more.newPower > scaled.newPower, `case ${index} more speed needs more power`);
}

// --- Catalog cases replay through the same core. ---
for (const testCase of entry.testCases) {
  if (testCase.expectedError) {
    assert.throws(() => C.calculate(testCase.input), (error) => error.message === testCase.expectedError,
      `${testCase.name}: expected "${testCase.expectedError}"`);
    continue;
  }
  const output = C.calculate(testCase.input);
  for (const [key, want] of Object.entries(testCase.expected)) {
    assert.ok(key in output, `${testCase.name}: ${key} missing from the result`);
    if (typeof want === 'number') close(output[key], want, Math.max(0.002, Math.abs(want) * 1e-4), `${testCase.name} ${key}`);
    else assert.deepEqual(output[key], want, `${testCase.name} ${key}`);
  }
}

// --- Catalog and page contract. ---
assert.equal(entry.category, 'Oil, Gas & Marine Engineering');
assert.equal(entry.subcategory, 'Estimation & calculation');
assert.equal(entry.risk, 'low');
assert.equal(entry.maturity, 'draft');
assert.equal(entry.listed, true);
assert.ok(entry.testCases.length >= 18, 'the catalog carries the worked cases and the refusals');
assert.ok(entry.sources.length >= 1 && entry.sources.every((source) => /^https:\/\//.test(source.url)));
for (const source of entry.sources) assert.ok(source.title && source.title.length > 20, 'a source needs a specific title');
assert.match(entry.method, /two-thirds power/i);
assert.match(entry.method, /cube of the speed/i);
assert.match(entry.method, /400 to 600/);
assert.match(entry.method, /nothing sent or stored/i);
for (const alias of entry.aliases) assert.ok(alias.length > 3, 'aliases must be words');
for (const tag of entry.tags) assert.match(tag, /^[a-z0-9-]+$/, 'tags are slugs');

assert.match(html, /<html lang="en">/);
assert.match(html, /<meta name="description" content="[^"]{80,}">/);
assert.match(html, /<h1>Admiralty Coefficient &amp; Speed&ndash;Power Calculator<\/h1>/);
assert.match(html, /<input type="radio" name="mode" id="m-coefficient" value="coefficient" checked>/);
assert.match(html, /<input type="radio" name="mode" id="m-power" value="power">/);
assert.match(html, /<input type="radio" name="mode" id="m-speed" value="speed">/);
assert.match(html, /<input type="text" id="in-ref-displacement"/);
assert.match(html, /<input type="text" id="in-ref-speed"/);
assert.match(html, /<input type="text" id="in-ref-power"/);
assert.match(html, /<input type="text" id="in-new-displacement"/);
assert.match(html, /<input type="text" id="in-new-speed"/);
assert.match(html, /<input type="text" id="in-new-power"/);
assert.match(html, /<label for="in-ref-displacement">/);
assert.match(html, /<button type="submit" id="run">/);
assert.match(html, /role="status" aria-live="polite"/);
assert.match(html, /role="alert" aria-live="polite"/);
assert.match(html, /id="out" hidden aria-live="polite" aria-atomic="true"/);
assert.match(html, /<script src="\/assets\/app.js"><\/script>/);
assert.equal(/https?:\/\//.test(html), false, 'the page must not reference the network');
assert.equal(/<img|<iframe|fetch\(|XMLHttpRequest|localStorage/.test(html), false, 'the page stays self-contained');
assert.equal(/class="back"/.test(html), false, 'the shell owns the back link');
