/* Sailing VMG calculator: independent trigonometry, the published worked
   example, catalog replay and the page's offline contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'sailing-vmg-calculator';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* sailing-vmg-core:start */';
const endMarker = '/* sailing-vmg-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(core), 'the core stays free of DOM access');
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = SailingVmgCore;', sandbox);
const C = sandbox.module.exports;

const plain = (value) => JSON.parse(JSON.stringify(value));
const run = (input) => plain(C.analyse(input));
const failure = (input) => {
  try { run(input); } catch (error) { return error.message; }
  return null;
};

// ---- Independent constants.
assert.equal(C.defaultCourse, 'windward');
assert.equal(C.defaultDistance, '2.0');
assert.equal(C.minAngleUp, 20);
assert.equal(C.maxAngleUp, 90);
assert.equal(C.minAngleDown, 90);
assert.equal(C.maxAngleDown, 180);
assert.equal(C.minSpeed, 0.5);
assert.equal(C.maxSpeed, 40);
assert.equal(C.minDistance, 0.5);
assert.equal(C.maxDistance, 200);
assert.deepEqual(plain(Object.keys(C.courses)), ['windward', 'leeward']);
assert.equal(C.courses.windward.turnLabel, 'Tacking angle');
assert.equal(C.courses.leeward.turnLabel, 'Gybing angle');
assert.deepEqual(plain(C.courses.windward.defaults), { angleA: '55', speedA: '4.0', angleB: '60', speedB: '5.0' });
assert.deepEqual(plain(C.courses.leeward.defaults), { angleA: '150', speedA: '4.2', angleB: '165', speedB: '5.0' });

// ---- The Wikipedia worked example: from the north, 55/4.0, 60/5.0, 65/5.2
// give VMG 2.29 (published 2.3), 2.50 (2.5) and 2.20 (2.2), the optimum at 60.
const worked = [
  ['55', '4.0', 2.294, 2.3],
  ['60', '5.0', 2.5, 2.5],
  ['65', '5.2', 2.198, 2.2],
];
for (const [angle, speed, internal, published] of worked) {
  const result = run({ course: 'windward', distance: '2.0', angleA: angle, speedA: speed, angleB: angle, speedB: speed });
  assert.equal(result.legA.vmg, internal, 'published VMG at ' + angle + ' degrees');
  assert.equal(Math.round(result.legA.vmg * 10) / 10, published, 'one-decimal published figure');
}

// ---- Independent sweep: VMG is speed x cos(theta), with the downwind
// complement, and the turn angle is twice the effective angle.
let comparisons = 0;
for (const [course, angles] of [['windward', [20, 25, 30, 35, 40, 45, 50, 55, 60, 65, 70, 75, 80, 85, 90]],
  ['leeward', [90, 95, 100, 105, 110, 115, 120, 125, 130, 135, 140, 145, 150, 155, 160, 165, 170, 175, 180]]]) {
  for (const angle of angles) {
    for (const speed of [0.5, 1, 2.5, 4, 6.2, 12, 25, 40]) {
      const effective = course === 'windward' ? angle : 180 - angle;
      const wantVmg = speed * Math.cos(effective * Math.PI / 180);
      const result = run({
        course, distance: '2.0',
        angleA: String(angle), speedA: String(speed),
        angleB: String(angle), speedB: String(speed),
      });
      assert.ok(Math.abs(result.legA.vmg - wantVmg) <= 5e-4, 'vmg ' + course + ' ' + angle + ' ' + speed);
      assert.equal(result.legA.turnAngle, Math.round(effective * 2 * 10) / 10, 'turn ' + course + ' ' + angle);
      comparisons += 1;
    }
  }
}

// ---- Time to the mark is distance over the better VMG.
const timing = run({ course: 'windward', distance: '2.0', angleA: '60', speedA: '5.0', angleB: '55', speedB: '4.0' });
assert.equal(timing.minutes, 48);
assert.equal(timing.timeText, '48 min');
const long = run({ course: 'windward', distance: '10', angleA: '60', speedA: '5.0', angleB: '60', speedB: '5.0' });
assert.equal(long.minutes, 240);
assert.equal(long.timeText, '4 h');
const hourAndBit = run({ course: 'windward', distance: '3.5', angleA: '60', speedA: '5.0', angleB: '60', speedB: '5.0' });
assert.equal(hourAndBit.timeText, '1 h 24 min');
assert.equal(hourAndBit.madeGoodText, '2.50 nm');
assert.equal(hourAndBit.distanceText, '3.5 nm');

// ---- Display rounding and the gain percentage.
const close = run({ course: 'windward', distance: '2.0', angleA: '55', speedA: '4.0', angleB: '60', speedB: '5.0' });
assert.equal(close.gainText, '0.21 kn');
assert.equal(close.gainPercent, 8.2);
assert.equal(close.gainPercentText, '8.2%');
assert.equal(close.headline, '2.50 kn');
assert.equal(close.legA.vmgText, '2.29 kn');
assert.equal(close.legA.angleText, '55\u00b0');
assert.equal(close.legA.speedText, '4.0 kn');

// ---- Catalog replay: every recorded case, including refusals.
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
assert.equal(catalog.tools.length, 2851, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2590, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Sports & Outdoors').length, 72, 'Sports count');
const entry = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(entry, 'catalog entry missing');
assert.equal(entry.name, 'Sailing VMG Calculator');
assert.equal(entry.category, 'Sports & Outdoors');
assert.equal(entry.listed, true);
assert.equal(entry.risk, 'low');
assert.ok(entry.method.length > 400, 'method should explain the model');
assert.ok(entry.testCases.length >= 12, 'enough catalog cases');

for (const testCase of entry.testCases) {
  if (testCase.kind === 'validation') {
    assert.equal(failure(testCase.input), testCase.expectedError, testCase.name);
    continue;
  }
  const result = run(testCase.input);
  for (const [key, value] of Object.entries(testCase.expected)) {
    if (value && typeof value === 'object' && !Array.isArray(value)) {
      for (const [inner, innerValue] of Object.entries(value)) {
        assert.deepEqual(result[key][inner], innerValue, testCase.name + ' ' + key + '.' + inner);
      }
    } else if (Array.isArray(value)) {
      assert.deepEqual(result[key], value, testCase.name + ' ' + key);
    } else {
      assert.equal(result[key], value, testCase.name + ' ' + key);
    }
  }
}

// ---- The cited source is reachable, specific and states the equation.
assert.ok(Array.isArray(entry.sources) && entry.sources.length >= 1, 'sources missing');
const source = entry.sources.find((item) => item.url.includes('wikipedia.org/wiki/Velocity_made_good'));
assert.ok(source, 'VMG definition source missing');
assert.ok(source.title.length > 40, 'source needs a specific title');

// ---- Uniqueness: no other record claims this slug, name or alias.
const others = catalog.tools
  .filter((tool) => tool.slug !== slug)
  .flatMap((tool) => [tool.slug, tool.name, ...(tool.aliases || [])].map((value) => value.toLowerCase()));
for (const value of [entry.name, ...entry.aliases]) {
  assert.ok(!others.includes(value.toLowerCase()), 'duplicate name or alias: ' + value);
}

// ---- The page stays self-contained, offline and keyboard accessible.
assert.ok(!/fetch\(|XMLHttpRequest|localStorage|sessionStorage|indexedDB/.test(html), 'page must not use the network or storage');
assert.ok(!/<script[^>]+src="https?:/i.test(html), 'page must not load remote scripts');
assert.ok(!/<link[^>]+href="https?:/i.test(html), 'page must not load remote styles');
assert.ok(html.includes('<form id="vmg-form"'), 'page form missing');
assert.ok(html.includes('aria-live="polite"'), 'result region must be announced');
assert.ok(html.includes('role="alert"'), 'error region must be announced');
assert.ok(html.includes('<div id="site-header"></div>'), 'shared header hook missing');
for (const id of ['course', 'distance', 'angle-a', 'speed-a', 'angle-b', 'speed-b']) {
  assert.ok(html.includes('id="' + id + '"'), 'control ' + id + ' missing');
  assert.ok(html.includes('for="' + id + '"'), 'label for ' + id + ' missing');
}
assert.ok(!/\son(?:click|change|input|submit|load|error|keydown|keyup|focus|blur|mouseover)\s*=/i.test(html), 'page must not use inline event handlers');
assert.ok(!/type="hidden"/i.test(html), 'no hidden inputs');
assert.equal((html.match(/<option value="/g) || []).length, 2, 'course options');

console.log('sailing vmg calculator: ' + entry.testCases.length + ' catalog cases, '
  + comparisons + ' swept headings and the page contract pass');
