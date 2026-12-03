/* Earthwork volumes: an independent average-end-area model, a seeded sweep,
   catalog replay, and the page's offline contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'earthwork-volume-calculator';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* earthwork-volume-core:start */';
const endMarker = '/* earthwork-volume-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\.|fetch\(|localStorage|navigator\./.test(core), 'the core stays free of DOM and network access');
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = EarthworkVolumeCore;', sandbox);
const C = sandbox.module.exports;

const plain = (value) => JSON.parse(JSON.stringify(value));
const run = (input) => plain(C.solve(input));
const failure = (input) => {
  try { C.solve(input); } catch (error) { return error.message; }
  return null;
};

// ---- An independent model: parses the same rows and sums prism volumes with
// an explicit station reader, never calling the page's core.
function station(text, base) {
  if (/^(\d+(\.\d+)?|\.\d+)$/.test(text)) return Number(text);
  const chain = /^(\d+)\+(\d+(\.\d+)?|\.\d+)$/.exec(text);
  if (!chain || Number(chain[2]) >= base) return null;
  return Number(chain[1]) * base + Number(chain[2]);
}

function oracle(input) {
  const imperial = input.units === 'imperial';
  const base = imperial ? 100 : 1000;
  const factor = imperial ? 1 / 27 : 1;
  const shrink = Number(input.shrink || 0);
  const rows = [];
  for (const raw of String(input.rows || '').split('\n')) {
    const line = raw.trim();
    if (line === '' || line.charAt(0) === '#') continue;
    const parts = line.split(/[,\|]|\s+/).filter((part) => part !== '');
    rows.push({ station: station(parts[0], base), cut: Number(parts[1]), fill: Number(parts[2]) });
  }
  const intervals = [];
  let cut = 0;
  let fill = 0;
  for (let index = 0; index < rows.length - 1; index += 1) {
    const lower = rows[index];
    const upper = rows[index + 1];
    const length = upper.station - lower.station;
    const intervalCut = length * (lower.cut + upper.cut) / 2 * factor;
    const intervalFill = length * (lower.fill + upper.fill) / 2 * factor;
    intervals.push({ length, cut: intervalCut, fill: intervalFill });
    cut += intervalCut;
    fill += intervalFill;
  }
  return { rows, intervals, cut, fill, available: cut * (1 - shrink / 100), balance: cut * (1 - shrink / 100) - fill };
}

const near = (actual, expected, message) =>
  assert.ok(Math.abs(actual - expected) < 1e-5, message + ' (' + actual + ' vs ' + expected + ')');

// ---- The default example, pinned by hand.
const EXAMPLE = [
  '0+000, 0, 24',
  '0+020, 6, 18',
  '0+040, 14, 8',
  '0+060, 18, 2',
  '0+080, 12, 0',
  '0+100, 4, 0'
].join('\n');
const sample = run({ rows: EXAMPLE, units: 'metric', shrink: '0' });
assert.equal(sample.headline, 'Cut 1,040 m\u00b3 \u00b7 Fill 800 m\u00b3', 'the default headline');
assert.equal(sample.subline, '5 intervals over 100 m; 240 m\u00b3 of cut surplus', 'the default subline');
assert.equal(sample.totalCut, 1040, 'cut volume of the default example');
assert.equal(sample.totalFill, 800, 'fill volume of the default example');
assert.equal(sample.net, 240, 'net of the default example');
assert.equal(sample.count, 5, 'five intervals');
assert.equal(sample.rows, 6, 'six cross sections');
assert.equal(sample.totalLength, 100, 'one hundred metres');
assert.deepEqual(sample.intervals.map((interval) => interval.cut), [60, 200, 320, 300, 160], 'cut volume by interval');
assert.deepEqual(sample.intervals.map((interval) => interval.fill), [420, 260, 100, 20, 0], 'fill volume by interval');
assert.equal(sample.notes.length, 1, 'one note about the zero-area intervals');
assert.ok(/^2 intervals end at a zero area/.test(sample.notes[0]), 'the note counts both zero-ended intervals');

// ---- Rules worth pinning before the sweep.
const shrink = run({ rows: EXAMPLE, units: 'metric', shrink: '15' });
assert.equal(shrink.available, 884, 'fifteen percent shrink leaves 884 cubic metres');
assert.equal(shrink.balance, 84, 'balance after shrink');
assert.equal(shrink.subline, '5 intervals over 100 m; 84 m\u00b3 of cut surplus after 15% shrink', 'the shrink reads in the subline');
const deficit = run({ rows: '0, 0, 0\n100, 20, 16', units: 'metric', shrink: '25' });
assert.equal(deficit.balance, -50, 'a shrink beyond the fill leaves a deficit');
assert.equal(deficit.balanceText, '50 m\u00b3 of borrow needed after 25% shrink', 'the deficit wording');
const even = run({ rows: '0, 10, 10\n50, 10, 10', units: 'metric', shrink: '0' });
assert.equal(even.balance, 0, 'equal cut and fill balance');
assert.equal(even.balanceText, 'cut and fill balance', 'the balanced wording');
assert.equal(even.subline, '1 interval over 50 m; cut and fill balance', 'one interval is singular');

// Imperial: 100 ft of 50 ft2 is 5,000 ft3, or 185.185... yd3 per interval.
const imperial = run({ rows: '0+00, 50, 0\n1+00, 50, 0\n2+00, 50, 0', units: 'imperial', shrink: '0' });
assert.equal(imperial.lengthUnit, 'ft', 'imperial lengths are feet');
assert.equal(imperial.volumeUnit, 'yd\u00b3', 'imperial volumes are cubic yards');
near(imperial.intervals[0].cut, 5000 / 27, 'one 100 ft interval in cubic yards');
near(imperial.totalCut, 10000 / 27, 'two 100 ft intervals in cubic yards');
assert.equal(imperial.headline, 'Cut 370.4 yd\u00b3 \u00b7 Fill 0 yd\u00b3', 'the imperial headline rounds to one decimal');

// Pyramid check: the average end area method gives A x L / 2 where the true
// pyramid is A x L / 3, exactly one and a half times.
const pyramid = run({ rows: '0, 0, 0\n10, 12, 0', units: 'metric', shrink: '0' });
near(pyramid.totalCut, 12 * 10 / 2, 'average end area reads a pyramid as a prism');
near(pyramid.totalCut / (12 * 10 / 3), 1.5, 'the pyramid overstatement is exactly 50 percent');
assert.ok(/A \u00d7 L \u00f7 3/.test(pyramid.notes[0]), 'the zero-area note names the pyramid rule');

// Chainage bases: metres divide at 1000, feet at 100.
assert.equal(run({ rows: '1+250, 5, 0\n1+300, 5, 0', units: 'metric' }).totalLength, 50, 'metric chainage base 1000');
assert.equal(run({ rows: '1+25, 5, 0\n1+75, 5, 0', units: 'imperial' }).totalLength, 50, 'imperial chainage base 100');
assert.equal(run({ rows: '0.5, 5, 0\n20.5, 5, 0', units: 'metric' }).totalLength, 20, 'plain decimal stations work');

// ---- Seeded sweep: the page and the independent model must agree.
let seed = 20261203;
function random() {
  seed = (seed * 1103515245 + 12345) % 2147483648;
  return seed / 2147483648;
}
let compared = 0;
for (let trial = 0; trial < 400; trial += 1) {
  const units = trial % 2 === 0 ? 'metric' : 'imperial';
  const base = units === 'imperial' ? 100 : 1000;
  const count = 2 + Math.floor(random() * 14);
  const rows = [];
  let position = Math.floor(random() * 3) * base;
  for (let index = 0; index < count; index += 1) {
    position += Math.round(random() * 80) + 1;
    const cut = random() < 0.25 ? 0 : Number((random() * 300).toFixed(2));
    const fill = random() < 0.25 ? 0 : Number((random() * 300).toFixed(2));
    const chain = random() < 0.5 && position >= base;
    const text = chain
      ? Math.floor(position / base) + '+' + (position % base)
      : String(position);
    rows.push(text + ', ' + cut + ', ' + fill);
  }
  const input = { rows: rows.join('\n'), units, shrink: String(Math.round(random() * 40) / 2) };
  const result = run(input);
  const model = oracle(input);
  assert.equal(result.count, model.rows.length - 1, 'interval count in trial ' + trial);
  near(result.totalCut, model.cut, 'cut total in trial ' + trial);
  near(result.totalFill, model.fill, 'fill total in trial ' + trial);
  near(result.net, model.cut - model.fill, 'net in trial ' + trial);
  near(result.available, model.available, 'available fill in trial ' + trial);
  near(result.balance, model.balance, 'balance in trial ' + trial);
  near(result.totalLength, model.rows[model.rows.length - 1].station - model.rows[0].station, 'chainage in trial ' + trial);
  let summedCut = 0;
  for (let index = 0; index < result.intervals.length; index += 1) {
    const interval = result.intervals[index];
    const expected = model.intervals[index];
    near(interval.cut, expected.cut, 'interval cut ' + index + ' in trial ' + trial);
    near(interval.fill, expected.fill, 'interval fill ' + index + ' in trial ' + trial);
    near(interval.length, expected.length, 'interval length ' + index + ' in trial ' + trial);
    assert.ok(interval.length > 0, 'every interval has a length in trial ' + trial);
    summedCut += interval.cut;
  }
  assert.ok(Math.abs(summedCut - result.totalCut) < 1e-5, 'intervals sum to the cut total in trial ' + trial);
  compared += 1;
}
assert.ok(compared === 400, 'the sweep compared every trial');

// ---- Boundaries, pinned by exact values.
const many = [];
for (let index = 0; index < 200; index += 1) many.push(index * 10 + ', ' + (1 + (index % 5)) + ', 0');
const full = run({ rows: many.join('\n'), units: 'metric', shrink: '0' });
assert.equal(full.rows, 200, 'two hundred sections are accepted');
assert.equal(full.count, 199, 'two hundred sections make 199 intervals');
assert.equal(full.totalCut, 5970, 'the two hundred section total');
const top = run({ rows: '0, 1000000, 0\n1, 0, 0', units: 'metric', shrink: '0' });
assert.equal(top.totalCut, 500000, 'the largest area is accepted');
assert.equal(run({ rows: '0, 0, 0\n100, 0, 0', units: 'metric' }).headline, 'Cut 0 m\u00b3 \u00b7 Fill 0 m\u00b3', 'zero areas give a zero total');
assert.equal(run({ rows: '# job\n\n0 | 2 | 0\n20 | 6 | 0\n\n40, 4, 0\n', units: 'metric' }).count, 2, 'comments, blanks and pipes parse');
assert.equal(run({ rows: '0 2 0\n20 6 0', units: 'metric' }).count, 1, 'whitespace separators parse');

// ---- Refusals, pinned by exact message.
const refusals = [
  [{ rows: '' }, C.MESSAGES.empty],
  [{ rows: '0, 5, 0' }, C.MESSAGES.empty],
  [{ rows: '0, 5\n20, 5, 0' }, C.MESSAGES.shape.replace('{n}', '1')],
  [{ rows: 'abc, 5, 0\n20, 5, 0' }, C.MESSAGES.badStation.replace('{n}', '1')],
  [{ rows: '1+1200, 5, 0\n2+000, 5, 0' }, C.MESSAGES.badMinor.replace('{n}', '1').replace('{base}', '1000')],
  [{ rows: '0, -1, 0\n20, 5, 0' }, C.MESSAGES.badCut.replace('{n}', '1').replace('{area}', 'm\u00b2')],
  [{ rows: '0, 5, 1000001\n20, 5, 0' }, C.MESSAGES.badFill.replace('{n}', '1').replace('{area}', 'm\u00b2')],
  [{ rows: '0, 5, 0\n0, 5, 0' }, C.MESSAGES.order.replace('{n}', '2').replace('{station}', '0').replace('{m}', '1').replace('{other}', '0')],
  [{ rows: many.concat(['2000, 1, 0']).join('\n') }, C.MESSAGES.tooMany.replace('{n}', '201')],
  [{ rows: EXAMPLE, shrink: '60' }, C.MESSAGES.badShrink],
  [{ rows: EXAMPLE, shrink: '-1' }, C.MESSAGES.badShrink],
  [{ rows: EXAMPLE, units: 'nautical' }, C.MESSAGES.badUnits]
];
for (const [input, message] of refusals) {
  assert.equal(failure(input), message, JSON.stringify(input));
}
assert.equal(failure({ rows: '20, 5, 0\n10, 5, 0' }),
  'Line 2 (station 10) must be past line 1 (station 20); stations have to increase.',
  'the ordering refusal reads as written');
assert.equal(failure({ rows: '1+1200, 5, 0\n2+000, 5, 0' }),
  'Line 1: the chainage part after the plus sign must be below 1000.',
  'the chainage refusal reads as written');

// ---- Catalog replay: every case in the shipped record.
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const entry = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(entry, 'catalog record missing');
assert.equal(entry.category, 'Civil & Geotechnical Engineering', 'category');
assert.equal(entry.subcategory, 'Estimation & calculation', 'subcategory');
assert.equal(entry.risk, 'moderate', 'risk');
assert.equal(entry.maturity, 'draft', 'maturity');
assert.equal(entry.listed, true, 'listed');
assert.ok(entry.method.length > 900, 'the method explains the arithmetic');
assert.equal(entry.sources.length, 3, 'three sources');
assert.deepEqual(entry.sources.map((source) => source.url), [
  'https://iowadot.gov/design-manual/chapter-5-earthwork/5a-earthwork-design-overview',
  'https://www.in.gov/indot/files/Earthworks_Chapter_06.pdf',
  'https://auetd.auburn.edu/bitstream/handle/10415/3532/Crooks%2C%20Alexandria_MS%20Thesis_Spring%202013.pdf?sequence=2&isAllowed=y'
], 'the sources are the formula, the cubic-yard conversion and the shrink factor');
assert.equal(entry.testCases.length, 25, 'all catalog cases shipped');
const kinds = (kind) => entry.testCases.filter((testCase) => testCase.kind === kind).length;
assert.equal(kinds('golden'), 7, 'golden cases');
assert.equal(kinds('boundary'), 7, 'boundary cases');
assert.equal(kinds('validation'), 11, 'validation cases');
for (const testCase of entry.testCases) {
  if (testCase.expected.expectedError) {
    assert.equal(failure(testCase.input), testCase.expected.expectedError, testCase.name);
    continue;
  }
  const result = run(testCase.input);
  for (const [key, value] of Object.entries(testCase.expected)) {
    if (typeof value === 'number') {
      near(result[key], value, testCase.name + ' ' + key);
    } else {
      assert.deepEqual(result[key], value, testCase.name + ' ' + key);
    }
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
for (const tag of ['civil-&-geotechnical-engineering', 'estimation-calculation', 'earthwork', 'quantity-takeoff']) {
  assert.ok(entry.tags.includes(tag), 'new tag present: ' + tag);
}
for (const tool of catalog.tools) {
  if (tool.slug === slug) continue;
  const haystack = [tool.slug, tool.name, tool.description, (tool.aliases || []).join(' ')]
    .join(' ').toLowerCase();
  assert.ok(!/earthwork volume|cut and fill volume|average end area|earthwork quantity/.test(haystack),
    'no duplicate capability: ' + tool.slug);
}

// ---- The page stays self-contained, offline and keyboard accessible.
assert.ok(!/fetch\(|XMLHttpRequest|localStorage|sessionStorage|indexedDB/.test(html), 'page must not use the network or storage');
assert.ok(!/<script[^>]+src="https?:/i.test(html), 'page must not load remote scripts');
assert.ok(!/<link[^>]+href="https?:/i.test(html), 'page must not load remote styles');
assert.ok(!/https?:\/\//.test(html), 'page must not link off-site');
assert.ok(html.includes('<form id="volume-form"'), 'form missing');
assert.ok(html.includes('<div id="site-header"></div>'), 'shared header hook missing');
assert.ok(html.includes('aria-live="polite"'), 'result region must be announced');
assert.ok(html.includes('role="alert"'), 'error region must be announced');
for (const id of ['units', 'sections', 'shrink']) {
  assert.ok(html.includes('id="' + id + '"'), 'control ' + id + ' missing');
  assert.ok(new RegExp('<label[^>]+for="' + id + '"').test(html), 'label for ' + id + ' missing');
}
assert.ok(!/\son[a-z]+\s*=/i.test(html), 'page must not use inline event handlers');
assert.ok(!/type="hidden"/i.test(html), 'no hidden inputs');
assert.equal((html.match(/<button /g) || []).length, 2, 'one action and one copy button');
assert.ok(!/autocomplete="on"/.test(html), 'inputs are not autocompleted');
const ids = Array.from(html.matchAll(/\sid="([^"]+)"/g), (match) => match[1]);
assert.equal(new Set(ids).size, ids.length, 'no duplicate ids');

console.log('earthwork volumes: ' + entry.testCases.length + ' catalog cases, '
  + compared + ' surveys compared with an independent model, '
  + refusals.length + ' refusals and the offline contract pass');
