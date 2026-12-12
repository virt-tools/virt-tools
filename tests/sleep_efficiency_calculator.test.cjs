/* Sleep efficiency: replay every catalog case through the page's own parsers and core,
   cross-check the diary arithmetic against an independent recomputation, and pin the
   page and catalog contracts. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'sleep-efficiency-calculator';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* sleepeff-core:start */';
const endMarker = '/* sleepeff-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const coreSource = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(coreSource), 'the core stays free of DOM access');
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(coreSource + '\nmodule.exports = SleepEffCore;', sandbox);
const C = sandbox.module.exports;

const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record present');

const run = (input) => C.analyze(input);

const failure = (input) => {
  try { run(input); } catch (error) { return error.message; }
  return null;
};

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
  assert.equal(result.timeInBed, expected.timeInBed, label + ' time in bed');
  assert.equal(result.totalSleep, expected.totalSleep, label + ' total sleep');
  assert.equal(result.awakeInBed, expected.awakeInBed, label + ' awake in bed');
  assert.equal(C.round(result.efficiency, 1), expected.efficiency, label + ' efficiency');
  assert.equal(C.round(result.sleepShare, 1), expected.sleepShare, label + ' sleep share');
  assert.equal(C.round(result.awakeShare, 1), expected.awakeShare, label + ' awake share');
  assert.equal(result.meetsBand, expected.meetsBand, label + ' band');
  assert.equal(result.total24, expected.total24, label + ' 24-hour total');
  assert.equal(result.notes.length, expected.noteCount, label + ' note count');
  assert.equal(C.durationText(result.timeInBed), expected.timeInBedText, label + ' time in bed text');
  assert.equal(C.durationText(result.totalSleep), expected.totalSleepText, label + ' total sleep text');
  assert.equal(C.durationText(result.total24), expected.total24Text, label + ' 24-hour text');
  if (testCase.kind === 'golden') golden++;
}
assert.ok(golden >= 8, 'at least eight golden cases');

// ---- Independent recomputation from the diary definitions, not the page's own branches.
const clock = (text) => {
  const [h, m] = text.split(':').map(Number);
  return h * 60 + m;
};
const checkModel = (input) => {
  const bed = clock(input.bedtime);
  const wake = clock(input.waketime);
  const tib = wake > bed ? wake - bed : wake + 1440 - bed;
  const sol = Number(input.sol);
  const waso = Number(input.waso);
  const tst = tib - sol - waso;
  const result = run(input);
  assert.equal(result.timeInBed, tib, 'time in bed from the clock times');
  assert.equal(result.totalSleep, tst, 'total sleep is time in bed less the awake minutes');
  assert.equal(result.awakeInBed, sol + waso, 'awake time is onset plus night waking');
  assert.ok(Math.abs(result.efficiency - tst * 100 / tib) < 1e-9, 'efficiency is tst / tib * 100');
  assert.equal(result.meetsBand, tst * 100 >= 85 * tib, 'the 85% band is a cross-multiplication');
  assert.equal(result.total24, tst + Number(input.nap), 'the 24-hour total adds the nap');
  assert.ok(Math.abs(result.sleepShare + result.awakeShare - 100) < 1e-9, 'the two shares fill 100 percent');
  assert.equal(result.notes.length,
    (result.meetsBand ? 0 : 1) + (waso >= 51 ? 1 : 0) + (Number(input.awakenings) >= 4 ? 1 : 0)
      + (Number(input.nap) >= 100 ? 1 : 0),
    'one note per crossed reference');
  return result;
};
checkModel({ bedtime: '23:00', waketime: '07:00', sol: '20', waso: '25', awakenings: '2', nap: '0' });
checkModel({ bedtime: '22:10', waketime: '06:05', sol: '40', waso: '60', awakenings: '6', nap: '20' });
checkModel({ bedtime: '00:30', waketime: '09:15', sol: '10', waso: '5', awakenings: '0', nap: '0' });
checkModel({ bedtime: '20:00', waketime: '06:00', sol: '0', waso: '0', awakenings: '0', nap: '0' });
checkModel({ bedtime: '13:00', waketime: '21:00', sol: '45', waso: '90', awakenings: '4', nap: '120' });

// ---- Hand anchors written out from the definitions.
const anchor = run({ bedtime: '23:00', waketime: '07:00', sol: '30', waso: '30', awakenings: '0', nap: '0' });
assert.equal(anchor.timeInBed, 480);
assert.equal(anchor.totalSleep, 420);
assert.equal(C.round(anchor.efficiency, 1), 87.5);
assert.equal(C.round(anchor.sleepShare, 1), 87.5);
const example = run({ bedtime: '22:45', waketime: '07:10', sol: '25', waso: '35', awakenings: '2', nap: '0' });
assert.equal(example.timeInBed, 505);
assert.equal(example.totalSleep, 445);
assert.equal(C.round(example.efficiency, 1), 88.1);
assert.equal(example.meetsBand, true);
const napAnchor = run({ bedtime: '23:00', waketime: '07:00', sol: '20', waso: '25', awakenings: '2', nap: '30' });
assert.equal(napAnchor.totalSleep, 435);
assert.equal(napAnchor.total24, 465);
assert.equal(C.durationText(napAnchor.total24), '7 h 45 min');

// ---- Formatting helpers.
assert.equal(C.durationText(0), '0 min');
assert.equal(C.durationText(59), '59 min');
assert.equal(C.durationText(60), '1 h');
assert.equal(C.durationText(90), '1 h 30 min');
assert.equal(C.durationText(1080), '18 h');
assert.equal(C.clockText(0), '00:00');
assert.equal(C.clockText(23 * 60 + 5), '23:05');
assert.equal(C.clockText(7 * 60 + 10), '07:10');
assert.equal(C.parseClock('7:10', 'wake'), 430);
assert.equal(C.parseClock(' 07:10 ', 'wake'), 430);

// ---- Reference notes: thresholds and wording.
const notes = (input) => run(input).notes;
const base = { bedtime: '23:00', waketime: '07:00', sol: '20', waso: '25', awakenings: '2', nap: '0' };
assert.equal(notes(base).length, 0);
const low = notes(Object.assign({}, base, { sol: '31', waso: '42' }));
assert.equal(low.length, 1);
assert.ok(/85%/.test(low[0]), 'the band note names 85%');
assert.equal(notes(Object.assign({}, base, { sol: '30', waso: '42' })).length, 0, 'exactly 85% crosses no reference');
assert.equal(notes(Object.assign({}, base, { waso: '50' })).length, 0, '50 minutes awake crosses nothing');
const wasoNote = notes(Object.assign({}, base, { waso: '51' }));
assert.equal(wasoNote.length, 1);
assert.ok(/51 minutes/.test(wasoNote[0]), 'the wake note names 51 minutes');
assert.equal(notes(Object.assign({}, base, { awakenings: '3' })).length, 0, 'three awakenings cross nothing');
const awakeningNote = notes(Object.assign({}, base, { awakenings: '4' }));
assert.equal(awakeningNote.length, 1);
assert.ok(/four or more awakenings/i.test(awakeningNote[0]), 'the awakening note names four awakenings');
assert.equal(notes(Object.assign({}, base, { nap: '99' })).length, 0, 'a 99-minute nap crosses nothing');
const napNote = notes(Object.assign({}, base, { nap: '100' }));
assert.equal(napNote.length, 1);
assert.ok(/100 minutes/.test(napNote[0]), 'the nap note names 100 minutes');
assert.equal(notes({ bedtime: '22:00', waketime: '07:00', sol: '20', waso: '75', awakenings: '5', nap: '100' }).length, 4,
  'a poor night crosses every reference');

// ---- Page contract: the form, the readable outputs and the controls.
const ids = ['bedtime', 'waketime', 'sol', 'waso', 'awakenings', 'nap', 'err', 'out', 'se-value', 'se-alt',
  'bar', 'bar-asleep', 'bar-awake', 'legend-asleep', 'legend-awake', 'stat-tib', 'stat-tst', 'stat-sol',
  'stat-waso', 'stat-awakenings', 'stat-total', 'band', 'notes', 'foot', 'copy', 'copy-status', 'example'];
for (const id of ids) assert.ok(html.includes('id="' + id + '"'), 'element ' + id);
for (const id of ['bedtime', 'waketime', 'sol', 'waso', 'awakenings', 'nap']) {
  assert.ok(html.includes('for="' + id + '"'), 'label for ' + id);
  assert.ok(html.includes('aria-describedby="' + id + '-hint"'), 'hint for ' + id);
}
assert.ok(/<form id="sleep-form" novalidate>/.test(html), 'the form is present');
assert.equal((html.match(/<script\b/g) || []).length, 3, 'theme-init, app.js and the tool script');
assert.ok(html.includes('role="alert"'), 'the error box announces itself');
assert.ok(html.includes('id="out" hidden aria-live="polite"'), 'the result panel is a live region');
assert.ok(/<div class="bar" id="bar" role="img" aria-label="[^"]+"/.test(html), 'the bar carries a text alternative');
assert.ok(!/https?:\/\//.test(html.slice(html.indexOf('<body>'))), 'no network references in the body');
assert.ok(!/localStorage|sessionStorage|fetch\(|XMLHttpRequest/.test(html), 'no storage or network calls');
assert.ok(/<input type="time" id="bedtime" value="23:00"/.test(html), 'the bed time is a time control');
assert.ok(/<input type="time" id="waketime" value="07:00"/.test(html), 'the wake time is a time control');
for (const [id, value] of [['sol', '20'], ['waso', '25'], ['awakenings', '2'], ['nap', '0']]) {
  assert.ok(new RegExp('id="' + id + '" value="' + value + '"').test(html), 'default for ' + id);
}

// ---- Catalog record.
assert.equal(record.name, 'Sleep Efficiency Calculator');
assert.equal(record.category, 'Health');
assert.equal(record.subcategory, 'Estimation & calculation');
assert.equal(record.listed, true);
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.deepEqual(record.sources.map((s) => s.url),
  ['https://pubmed.ncbi.nlm.nih.gov/28346153/', 'https://pubmed.ncbi.nlm.nih.gov/22294820/']);
assert.ok(/85%/.test(record.sources[0].title), 'the first source names the 85% band');
assert.ok(/wake after sleep onset/.test(record.sources[0].title), 'the first source names wake after sleep onset');
assert.ok(/consensus sleep diary/.test(record.sources[1].title), 'the second source names the diary');
assert.ok(/total sleep time divided by time in bed times 100/.test(record.method), 'the method states the formula');
assert.ok(/adding 24 hours/.test(record.method), 'the method handles midnight');
assert.ok(/integer arithmetic/.test(record.method), 'the method states the band test');
assert.ok(/not medical advice/.test(record.method), 'the method states its limits');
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
assert.equal(catalog.tools.length, 2907, 'catalog records');
assert.equal(publicCount, 2645, 'public total');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Health').length, 60, 'Health count');
assert.equal(catalog.tools.filter((tool) => tool.slug === slug).length, 1, 'the slug appears once');

console.log('sleep efficiency: ' + record.testCases.length + ' catalog cases, the diary arithmetic, parser and page contracts passed');
