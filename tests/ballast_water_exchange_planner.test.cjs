/* Ballast water exchange: an independent time-and-distance oracle, a random
   sweep with invariants, the catalog replay and the page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'ballast-water-exchange-planner';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* exchange-core:start */';
const endMarker = '/* exchange-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(core), 'the core stays free of DOM access');
const C = vm.runInThisContext('(function(){\n' + core + '\nreturn ExchangeCore;\n})', { filename: 'exchange-core.js' })();

// ---- Independent oracle: water moved per method, then hours and miles.
const roundHalfUp = (value, places) => {
  const p = Math.pow(10, places);
  return Math.floor(value * p + 0.5) / p;
};
const fixed = (value, places) => Number(value).toFixed(places);
const showText = (value, places) => {
  let text = fixed(value, places);
  if (text.includes('.')) text = text.replace(/0+$/, '').replace(/\.$/, '');
  return text === '-0' ? '0' : text;
};
const grouped = (value) => fixed(value, 0).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
const amountText = (value) => {
  if (value >= 1000) return grouped(roundHalfUp(value, 0));
  if (value >= 100) return showText(roundHalfUp(value, 1), 1);
  if (value >= 1) return showText(roundHalfUp(value, 2), 2);
  return showText(roundHalfUp(value, 3), 3);
};
const hoursText = (hours) => {
  if (hours >= 100) return grouped(roundHalfUp(hours, 0)) + ' h';
  if (hours >= 1) return showText(roundHalfUp(hours, 1), 1) + ' h';
  return showText(roundHalfUp(hours, 3), 3) + ' h';
};

const oracle = (capacity, rate, speed, method, distance, depth) => {
  const multiplier = method === 'flow' ? 3 : 2;
  const volume = multiplier * capacity;
  const hours = volume / rate;
  const run = hours * speed;
  const depthOk = depth >= 200;
  const fullArea = distance >= 200 && depthOk;
  const fallbackArea = !fullArea && distance >= 50 && depthOk;
  const volumeText = amountText(volume) + ' m\u00b3';
  const hoursValue = hoursText(hours);
  const distanceText = amountText(run) + ' nm';
  const exchangeText = method === 'flow'
    ? '95% or more (4.98% residual after three volumes)'
    : '95% or more (one full discharge and refill)';
  const areaText = fullArea ? '200 nm area met' : (fallbackArea ? '50 nm fallback only' : 'Outside the B-4 areas');
  const depthText = amountText(depth) + ' m, ' + (depthOk ? 'at least 200 m' : 'below 200 m');
  const speedText = showText(roundHalfUp(speed, 1), 1);
  return {
    multiplier, volume, hours, run, depthOk, fullArea, fallbackArea,
    residual: 100 * Math.exp(-multiplier),
    big: hoursValue,
    sub: amountText(volume) + ' m\u00b3 through ' + amountText(capacity) + ' m\u00b3 of ballast at ' +
      amountText(rate) + ' m\u00b3 an hour, ' + distanceText + ' at ' + speedText + ' kn.',
    volumeText, hoursText: hoursValue, distanceText, exchangeText, areaText, depthText,
    rows: [
      [method === 'flow' ? 'Water to pump (three tank volumes)' : 'Water to move (discharge and refill)', volumeText],
      ['Pumping time', hoursValue],
      ['Distance run at ' + speedText + ' kn', distanceText],
      ['Volumetric exchange (D-1)', exchangeText],
      ['Exchange area (Regulation B-4)', areaText],
      ['Water depth (200 m minimum)', depthText],
    ],
  };
};

const near = (a, b, scale, label) => {
  assert.ok(Math.abs(a - b) <= 1e-9 * Math.max(1, Math.abs(scale)), label + ': ' + a + ' vs ' + b);
};

let seed = 20261214;
const random = () => {
  seed = (seed * 1103515245 + 12345) % 2147483648;
  return seed / 2147483648;
};

// ---- Random sweep across both methods, with structural invariants.
let trials = 0;
for (let i = 0; i < 2400; i += 1) {
  const method = random() < 0.5 ? 'flow' : 'sequential';
  const capacity = roundHalfUp(10 + random() * 199990, 2);
  const rate = roundHalfUp(10 + random() * 9990, 2);
  const speed = roundHalfUp(random() * 30, 2);
  const distance = roundHalfUp(random() * 2000, 2);
  const depth = roundHalfUp(random() * 10000, 1);
  const spec = {
    capacity: String(capacity), rate: String(rate), speed: String(speed),
    method, distance: String(distance), depth: String(depth),
  };
  const result = C.calculate(spec);
  const expect = oracle(capacity, rate, speed, method, distance, depth);

  near(result.volume, expect.volume, expect.volume, 'volume at trial ' + i);
  near(result.hours, expect.hours, expect.hours, 'hours at trial ' + i);
  near(result.run, expect.run, Math.max(1, expect.run), 'distance at trial ' + i);
  near(result.residual, expect.residual, expect.residual, 'residual at trial ' + i);

  // Invariants that do not lean on the oracle's formatting.
  near(result.hours * result.rate, result.volume, result.volume, 'hours x rate is the volume at trial ' + i);
  near(result.run, result.hours * result.speed, Math.max(1, result.run), 'distance is hours x speed at trial ' + i);
  assert.equal(result.multiplier, method === 'flow' ? 3 : 2, 'multiplier at trial ' + i);
  assert.equal(result.rows.length, 6, 'six result rows at trial ' + i);

  assert.equal(result.big, expect.big, 'headline at trial ' + i);
  assert.equal(result.sub, expect.sub, 'subline at trial ' + i);
  assert.equal(result.volumeText, expect.volumeText, 'volume text at trial ' + i);
  assert.equal(result.hoursText, expect.hoursText, 'hours text at trial ' + i);
  assert.equal(result.distanceText, expect.distanceText, 'distance text at trial ' + i);
  assert.equal(result.exchangeText, expect.exchangeText, 'exchange text at trial ' + i);
  assert.equal(result.areaText, expect.areaText, 'area verdict at trial ' + i);
  assert.equal(result.depthText, expect.depthText, 'depth verdict at trial ' + i);
  assert.deepEqual(result.rows, expect.rows, 'row order at trial ' + i);

  // Doubling the speed doubles the miles run, not the water or the hours.
  if (speed > 0 && speed * 2 <= 30) {
    const faster = C.calculate(Object.assign({}, spec, { speed: String(speed * 2) }));
    near(faster.run, 2 * result.run, Math.max(1, 2 * result.run), 'doubling the speed at trial ' + i);
    near(faster.hours, result.hours, result.hours, 'speed leaves the hours alone at trial ' + i);
    near(faster.volume, result.volume, result.volume, 'speed leaves the water alone at trial ' + i);
  }

  trials += 1;
}
assert.equal(trials, 2400, 'the random sweep ran');

// ---- Verdict thresholds are exact at the boundaries and monotone across them.
const verdict = (distance, depth) => C.calculate({
  capacity: '4000', rate: '600', speed: '12', method: 'flow',
  distance: String(distance), depth: String(depth),
}).areaText;
assert.equal(verdict(200, 200), '200 nm area met');
assert.equal(verdict(200, 199.9), 'Outside the B-4 areas');
assert.equal(verdict(199.9, 200), '50 nm fallback only');
assert.equal(verdict(50, 200), '50 nm fallback only');
assert.equal(verdict(49.9, 200), 'Outside the B-4 areas');
assert.equal(verdict(2000, 10000), '200 nm area met');
assert.equal(verdict(0, 0), 'Outside the B-4 areas');

// ---- Speed zero keeps the miles at zero and still plans the pumping.
const anchored = C.calculate({
  capacity: '1000', rate: '250', speed: '0', method: 'sequential', distance: '210', depth: '250',
});
assert.equal(anchored.hours, 8);
assert.equal(anchored.run, 0);
assert.equal(anchored.distanceText, '0 nm');
assert.equal(anchored.areaText, '200 nm area met');

// ---- Catalog record.
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record exists');
assert.equal(record.name, 'Ballast Water Exchange Planner');
assert.equal(record.category, 'Oil, Gas & Marine Engineering');
assert.equal(record.subcategory, 'Estimation & calculation');
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.equal(record.reviewedAt, null);
assert.equal(record.listed, true);
assert.ok(record.method.length > 1500, 'method paragraph describes the behaviour');
for (const needle of ['three for a flow-through', 'two for sequential', 'exp(-3)', '4.98 percent', '95 percent',
  '200 nautical miles', '50 nautical miles', '200 metres', 'no storage, uploads or network access']) {
  assert.ok(record.method.includes(needle), 'method names ' + needle);
}
assert.equal(record.sources.length, 2);
for (const source of record.sources) {
  assert.ok(/^https:\/\//.test(source.url), 'source URL is https');
  assert.ok(source.title.length > 60, 'source title is specific');
}
assert.equal(new Set(record.tags).size, record.tags.length, 'tags are unique');
assert.equal(new Set(record.aliases).size, record.aliases.length, 'aliases are unique');
for (const tag of record.tags) assert.equal(tag, tag.toLowerCase(), 'tags are lowercase');
for (const tag of ['oil-gas-marine-engineering', 'estimation-calculation', 'marine', 'ballast-water']) {
  assert.ok(record.tags.includes(tag), 'tag present: ' + tag);
}
assert.equal(record.testCases.length, 30);
assert.equal(record.testCases.filter((test) => test.kind === 'golden').length, 12);
assert.equal(record.testCases.filter((test) => test.kind === 'boundary').length, 8);
assert.equal(record.testCases.filter((test) => test.kind === 'validation').length, 10);
assert.equal(new Set(record.testCases.map((test) => test.name)).size, record.testCases.length, 'case names are unique');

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
assert.equal(catalog.tools.length, 3108, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2846, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Oil, Gas & Marine Engineering').length, 79,
  'Oil, gas and marine count');

// ---- Replay every catalog case.
let replayed = 0;
for (const testCase of record.testCases) {
  const input = testCase.input;
  if (testCase.kind === 'golden' || testCase.kind === 'boundary') {
    const result = C.calculate(input);
    for (const [field, expected] of Object.entries(testCase.expected)) {
      if (Array.isArray(expected)) {
        assert.deepEqual(result[field], expected, testCase.name + ' - ' + field);
      } else {
        assert.equal(result[field], expected, testCase.name + ' - ' + field);
      }
    }
    const num = (value) => Number(String(value));
    const expect = oracle(num(input.capacity), num(input.rate), num(input.speed), input.method,
      num(input.distance), num(input.depth));
    near(result.volume, expect.volume, expect.volume, testCase.name + ' - oracle volume');
    near(result.hours, expect.hours, expect.hours, testCase.name + ' - oracle hours');
    near(result.run, expect.run, Math.max(1, expect.run), testCase.name + ' - oracle distance');
    assert.equal(expect.areaText, testCase.expected.areaText, testCase.name + ' - oracle verdict');
  } else if (testCase.kind === 'validation') {
    assert.throws(() => C.calculate(input), (error) => {
      assert.equal(error.message, testCase.expectedError, testCase.name);
      if (testCase.expectedField) assert.equal(error.field, testCase.expectedField, testCase.name + ' - field');
      return true;
    }, testCase.name);
  } else {
    throw new Error('unknown case kind: ' + testCase.kind);
  }
  replayed += 1;
}
assert.equal(replayed, record.testCases.length);

// ---- Page contract: shared assets, labelled controls, no storage or network.
const markupIds = new Set([...html.matchAll(/\sid="([^"]+)"/g)].map((match) => match[1]));
const requestedIds = [...html.matchAll(/getElementById\("([^"]+)"\)/g)].map((match) => match[1]);
assert.ok(requestedIds.length >= 9, 'the page looks up its controls');
for (const id of requestedIds) assert.ok(markupIds.has(id), 'script looks up a missing element id: ' + id);
for (const id of ['in-capacity', 'in-rate', 'in-speed', 'in-method', 'in-distance', 'in-depth']) {
  assert.ok(new RegExp('<label[^>]*\\bfor="' + id + '"').test(html), 'control has an accessible name: ' + id);
}
assert.ok(/<select id="in-method"/.test(html), 'the method is a list of the two accepted values');
assert.equal((html.match(/<option value="(flow|sequential)"/g) || []).length, 2, 'two methods offered');
assert.ok(/aria-live="polite"/.test(html), 'results are announced');
assert.ok(/role="alert"/.test(html), 'the error line is an alert');
assert.ok(/aria-describedby="help"/.test(html), 'the inputs point at their help note');
assert.ok(/\/assets\/style\.css/.test(html), 'shared stylesheet');
assert.ok(/\/assets\/theme-init\.js/.test(html) && /\/assets\/app\.js/.test(html), 'shared scripts');
assert.ok(/<main>/.test(html) && /<h1>/.test(html), 'landmark and heading');
assert.ok(/min-height:44px/.test(html), 'controls keep a touch-sized target');
assert.ok(/focus-visible/.test(html), 'keyboard focus is visible');
assert.ok(/inputmode="decimal"/.test(html), 'numeric entry opens the number pad on mobile');
assert.ok(/value="4000"/.test(html) && /value="600"/.test(html) && /value="210"/.test(html),
  'the example exchange is prefilled');
assert.ok(!/fetch\s*\(|XMLHttpRequest|localStorage|sessionStorage|indexedDB|sendBeacon|new Function|eval\s*\(/.test(html),
  'no network, storage or dynamic evaluation');
assert.ok(!/https?:\/\//.test(html), 'no external URLs');
assert.ok(!/<img\b|<iframe\b|@import/.test(html), 'no foreign assets');
assert.ok(!/class="back"|&larr;/.test(html), 'the shell owns the back link');
assert.ok(!/[^\x00-\x7F]/.test(html), 'the page source stays ASCII');

console.log('ballast water exchange: ' + trials + ' oracle-checked exchanges, ' + replayed +
  ' catalog cases and the page contract pass');
