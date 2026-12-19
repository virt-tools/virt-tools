/* Regression checks for the nap window planner core. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'nap-window-planner';
const html = fs.readFileSync(path.join(root, 'frontend/tools/' + slug + '/index.html'), 'utf8');
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'the catalog carries the tool');

const startMarker = '/* napwin-core:start */';
const endMarker = '/* napwin-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'nap window core markers missing');
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(html.slice(start, end + endMarker.length) + '\nmodule.exports = NapWindowCore;', sandbox);
const C = sandbox.module.exports;

const run = (input) => C.plan(input);
const failure = (input) => {
  try { run(input); } catch (error) { return error.message; }
  return null;
};
const toMinutes = (text) => {
  const [h, m] = text.split(':').map(Number);
  return h * 60 + m;
};
const clockOf = (minutes) => {
  const norm = ((Math.round(minutes) % 1440) + 1440) % 1440;
  const h = Math.floor(norm / 60);
  const m = norm % 60;
  return String(h).padStart(2, '0') + ':' + String(m).padStart(2, '0');
};
const optionFor = (result, key) => result.options.find((option) => option.key === key);

// ---- Catalog cases: golden values, boundaries and refusals.
assert.ok(record.testCases.length >= 20, 'at least 20 catalog cases');
const kinds = new Set(record.testCases.map((c) => c.kind));
for (const kind of ['golden', 'boundary', 'validation']) assert.ok(kinds.has(kind), 'has ' + kind + ' cases');
let golden = 0;
for (const testCase of record.testCases) {
  const label = testCase.name;
  if (testCase.kind === 'validation') {
    const message = failure(testCase.input);
    assert.ok(message, label + ' is refused');
    assert.ok(message.includes(testCase.expectedError), label + ': got "' + message + '"');
    continue;
  }
  const result = run(testCase.input);
  const expected = testCase.expected;
  assert.equal(result.recommendedLabel, expected.recommendedLabel, label + ' recommendation');
  assert.equal(result.recommendedSleep, expected.recommendedSleep, label + ' recommended sleep');
  assert.equal(result.recommendedAlarm, expected.recommendedAlarm, label + ' alarm');
  assert.equal(result.fitsCount, expected.fitsCount, label + ' fitting options');
  assert.equal(result.latestBoth, expected.latestBoth, label + ' latest start');
  assert.equal(result.notes.length, expected.noteCount, label + ' note count');
  if (testCase.kind === 'golden') golden++;
}
assert.ok(golden >= 8, 'at least eight golden cases');

// ---- Independent recomputation from the definitions, not the page's own branches.
const checkModel = (input) => {
  const startMin = toMinutes(input.start);
  const window = Number(input.window);
  const latency = Number(input.latency);
  const cycle = Number(input.cycle);
  let bed = toMinutes(input.bedtime);
  while (bed <= startMin) bed += 1440;
  const gap = Math.round(Number(input.gap) * 60);
  const result = run(input);
  const sleeps = { short: 20, cycle: cycle, double: 2 * cycle };
  for (const key of ['short', 'cycle', 'double']) {
    const option = optionFor(result, key);
    const occupied = latency + sleeps[key];
    const alarm = startMin + occupied;
    assert.equal(option.occupied, occupied, key + ' occupies latency plus sleep');
    assert.equal(option.alarm, clockOf(alarm), key + ' alarm is the start plus the total');
    assert.equal(option.fits, occupied <= window, key + ' fits when the total is inside the window');
    assert.equal(option.shortfall, Math.max(0, occupied - window), key + ' shortfall');
    assert.equal(option.latestStart, clockOf(startMin + window - occupied), key + ' latest start');
    assert.equal(option.crossesBedtime, alarm > bed, key + ' crosses bedtime');
    assert.equal(option.gapMinutes, alarm > bed ? (bed - alarm + 1440) % 1440 : bed - alarm, key + ' gap minutes');
    assert.equal(option.gapOK, alarm <= bed && bed - alarm >= gap, key + ' keeps the gap');
  }
  const fitting = result.options.filter((option) => option.fits);
  const keeping = fitting.filter((option) => option.gapOK);
  const expectedBest = keeping.length ? keeping[keeping.length - 1] : (fitting.length ? fitting[fitting.length - 1] : null);
  assert.equal(result.recommended && result.recommended.key, expectedBest && expectedBest.key, 'longest option that fits and keeps the gap');
  assert.equal(result.fitsCount, fitting.length, 'fitting count');
  if (expectedBest) {
    assert.equal(result.latestBoth, clockOf(Math.min(startMin + window - expectedBest.occupied, bed - gap - expectedBest.occupied)), 'latest start for both rules');
  } else {
    assert.equal(result.latestBoth, null, 'no latest start without a recommendation');
  }
  assert.equal(result.windowEnd, clockOf(startMin + window), 'window end');
  return result;
};
checkModel({ start: '13:30', window: '60', latency: '10', cycle: '90', bedtime: '23:00', gap: '6' });
checkModel({ start: '12:00', window: '180', latency: '15', cycle: '90', bedtime: '22:00', gap: '6' });
checkModel({ start: '15:00', window: '180', latency: '10', cycle: '90', bedtime: '22:00', gap: '6' });
checkModel({ start: '22:30', window: '60', latency: '10', cycle: '90', bedtime: '23:00', gap: '6' });
checkModel({ start: '23:30', window: '90', latency: '10', cycle: '90', bedtime: '00:30', gap: '6' });
checkModel({ start: '23:50', window: '30', latency: '5', cycle: '60', bedtime: '00:10', gap: '0' });
checkModel({ start: '07:00', window: '300', latency: '20', cycle: '100', bedtime: '21:00', gap: '8' });
checkModel({ start: '13:00', window: '25', latency: '15', cycle: '90', bedtime: '23:00', gap: '6' });
checkModel({ start: '09:00', window: '600', latency: '0', cycle: '120', bedtime: '21:00', gap: '12' });

// ---- Hand anchors written out from the definitions.
const hour = run({ start: '13:30', window: '60', latency: '10', cycle: '90', bedtime: '23:00', gap: '6' });
assert.equal(hour.windowEnd, '14:30');
assert.equal(optionFor(hour, 'short').alarm, '14:00');
assert.equal(optionFor(hour, 'cycle').alarm, '15:10');
assert.equal(optionFor(hour, 'double').alarm, '16:40');
assert.equal(optionFor(hour, 'cycle').shortfall, 40);
assert.equal(optionFor(hour, 'cycle').gapMinutes, 470);
assert.equal(optionFor(hour, 'cycle').gapHours, 7.8);
const evening = run({ start: '22:30', window: '60', latency: '10', cycle: '90', bedtime: '23:00', gap: '6' });
assert.equal(optionFor(evening, 'short').gapMinutes, 0);
assert.equal(optionFor(evening, 'cycle').alarm, '00:10');
assert.equal(optionFor(evening, 'cycle').crossesBedtime, true);
assert.ok(/no gap at all/.test(evening.notes[0]), 'a zero gap is named');
assert.equal(evening.latestBoth, '16:30');

// ---- Formatting and parsing helpers.
assert.equal(C.durationText(0), '0 min');
assert.equal(C.durationText(59), '59 min');
assert.equal(C.durationText(60), '1 h');
assert.equal(C.durationText(95), '1 h 35 min');
assert.equal(C.clockText(0), '00:00');
assert.equal(C.clockText(1439), '23:59');
assert.equal(C.clockText(-30), '23:30');
assert.equal(C.clockText(24 * 60 + 10), '00:10');
assert.equal(C.parseClock('7:10', 'nap start'), 430);
assert.equal(C.parseClock(' 23:00 ', 'bedtime'), 1380);
assert.equal(C.parseWhole('90', 'sleep cycle length'), 90);
assert.equal(C.parseNumber('6.5', 'gap before bedtime'), 6.5);
assert.equal(C.shortNap, 20);

// ---- Notes wording for each broken rule.
const late = run({ start: '15:00', window: '60', latency: '10', cycle: '90', bedtime: '20:00', gap: '6' });
assert.equal(late.notes.length, 1);
assert.ok(/leaves 4 h 30 min/.test(late.notes[0]), 'the gap note names the remaining gap');
const shortWindow = run({ start: '13:00', window: '25', latency: '15', cycle: '90', bedtime: '23:00', gap: '6' });
assert.equal(shortWindow.notes.length, 1);
assert.ok(/leaving 10 min/.test(shortWindow.notes[0]), 'the no-fit note names the usable sleep');
const noLatencyRoom = run({ start: '13:00', window: '10', latency: '10', cycle: '90', bedtime: '23:00', gap: '6' });
assert.ok(/falling asleep alone takes/.test(noLatencyRoom.notes[0]), 'a window as short as the latency is named');

// ---- Page contracts.
const ids = ['start', 'window', 'latency', 'cycle', 'bedtime', 'gap', 'err', 'out', 'nap-value', 'nap-alt',
  'stat-window', 'stat-latency', 'stat-alarm', 'stat-gap', 'stat-latest', 'opts', 'notes', 'foot',
  'copy', 'copy-status', 'example'];
for (const id of ids) assert.ok(html.includes('id="' + id + '"'), 'element ' + id);
for (const id of ['start', 'window', 'latency', 'cycle', 'bedtime', 'gap']) {
  assert.ok(html.includes('for="' + id + '"'), 'label for ' + id);
  assert.ok(html.includes('aria-describedby="' + id + '-hint"'), 'hint for ' + id);
}
assert.ok(/<form id="nap-form" novalidate>/.test(html), 'the form is present');
assert.equal((html.match(/<script\b/g) || []).length, 3, 'theme-init, app.js and the tool script');
assert.ok(html.includes('role="alert"'), 'the error box announces itself');
assert.ok(html.includes('id="out" hidden aria-live="polite"'), 'the result panel is a live region');
assert.ok(/<input type="time" id="start" value="13:30"/.test(html), 'the nap start is a time control');
assert.ok(/<input type="time" id="bedtime" value="23:00"/.test(html), 'the bedtime is a time control');
for (const [id, value] of [['window', '60'], ['latency', '10'], ['cycle', '90'], ['gap', '6']]) {
  assert.ok(new RegExp('id="' + id + '" value="' + value + '"').test(html), 'default for ' + id);
}
assert.ok(!/https?:\/\//.test(html.slice(html.indexOf('<body>'))), 'no network references in the body');
assert.ok(!/localStorage|sessionStorage|fetch\(|XMLHttpRequest/.test(html), 'no storage or network calls');
assert.ok(!/<table\b/.test(html), 'no table needs an overflow wrapper');
assert.ok(/min-height:44px/.test(html), 'controls keep a 44 px target');
assert.ok(/@media \(max-width:460px\)/.test(html), 'the narrow layout collapses the two-column rows');
const wiring = html.slice(end + endMarker.length);
for (const helper of ['durationText', 'clockText', 'parseClock', 'parseWhole', 'parseNumber']) {
  assert.ok(!new RegExp('(^|[^\\w.])' + helper + '\\(').test(wiring), 'the wiring calls ' + helper + ' through the core');
}

// ---- Catalog record.
assert.equal(record.name, 'Nap Window Planner');
assert.equal(record.category, 'Health');
assert.equal(record.subcategory, 'Planning');
assert.equal(record.listed, true);
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.equal(record.reviewedAt, null);
assert.deepEqual(record.sources, [], 'bespoke planning arithmetic carries no citation');
assert.ok(/minutes to fall asleep plus the minutes of sleep/.test(record.method), 'the method states the alarm rule');
assert.ok(/longest option that both fits the window and keeps the gap/.test(record.method), 'the method states the recommendation rule');
assert.ok(/following day/.test(record.method), 'the method handles a bedtime after midnight');
assert.ok(/no medical advice/.test(record.method), 'the method states its limits');
assert.ok(record.method.length > 1500, 'the method explains the model and its limits');
assert.equal(new Set(record.tags).size, record.tags.length, 'tags are internally unique');
assert.equal(new Set(record.aliases).size, record.aliases.length, 'aliases are internally unique');
const others = new Set();
for (const tool of catalog.tools) {
  if (tool.slug === slug) continue;
  for (const value of [tool.slug, tool.name.toLowerCase(), ...(tool.aliases || []).map((a) => a.toLowerCase())]) others.add(value);
}
for (const alias of record.aliases) {
  assert.ok(!others.has(alias.toLowerCase()), 'alias does not collide: ' + alias);
}

const publicCount = catalog.tools.filter((tool) => tool.listed).length;
assert.equal(catalog.tools.length, 3088, 'catalog records');
assert.equal(publicCount, 2826, 'public total');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Health').length, 63, 'Health count');
assert.equal(catalog.tools.filter((tool) => tool.slug === slug).length, 1, 'the slug appears once');

console.log('nap window planner: ' + record.testCases.length + ' catalog cases, the timing arithmetic, parser and page contracts passed');
