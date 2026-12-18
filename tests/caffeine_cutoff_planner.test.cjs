/* Regression checks for the caffeine cutoff planner core. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'caffeine-cutoff-planner';
const html = fs.readFileSync(path.join(root, 'frontend/tools/' + slug + '/index.html'), 'utf8');
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'the catalog carries the tool');

const startMarker = '/* caffcore:start */';
const endMarker = '/* caffcore:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'caffeine core markers missing');
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(html.slice(start, end + endMarker.length) + '\nmodule.exports = CaffeineCore;', sandbox);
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
const halfUp = (value, places) => {
  const factor = Math.pow(10, places);
  return Math.round(value * factor) / factor;
};

// ---- Catalog cases: golden values, boundaries and refusals.
assert.ok(record.testCases.length >= 24, 'at least 24 catalog cases');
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
  assert.equal(result.residual, expected.residual, label + ' residual');
  assert.equal(result.within, expected.within, label + ' verdict');
  assert.equal(result.overMg, expected.overMg, label + ' overrun');
  assert.equal(result.marginMg, expected.marginMg, label + ' margin');
  assert.equal(result.share, expected.share, label + ' share');
  assert.equal(result.lastGapMinutes, expected.lastGapMinutes, label + ' last drink gap');
  assert.equal(result.clearText, expected.clearText, label + ' clear-by');
  assert.equal(result.cutoff.text, expected.cutoffText, label + ' cutoff');
  assert.equal(result.notes.length, expected.noteCount, label + ' note count');
  if (testCase.kind === 'golden') golden++;
}
assert.ok(golden >= 10, 'at least ten golden cases');

// ---- Independent recomputation from the definitions, not the page's own branches.
const checkModel = (input) => {
  const bed = toMinutes(input.bedtime);
  const half = Number(input.halfLife);
  const limit = Number(input.limit);
  const nextDose = Number(input.nextDose);
  const result = run(input);
  const rows = input.drinks.filter((row) => row.time || row.dose);
  assert.equal(result.drinks.length, rows.length, 'one result row per entered drink');
  const before = rows.map((row) => ((bed - toMinutes(row.time)) % 1440 + 1440) % 1440);
  const lefts = rows.map((row, index) => Number(row.dose) * Math.pow(2, -before[index] / (60 * half)));
  const combined = lefts.reduce((sum, left) => sum + left, 0);
  const total = rows.reduce((sum, row) => sum + Number(row.dose), 0);
  const minGap = Math.min(...before);
  rows.forEach((row, index) => {
    assert.equal(result.drinks[index].minutesBefore, before[index], 'minutes before bedtime for drink ' + (index + 1));
    assert.ok(Math.abs(result.drinks[index].residual - lefts[index]) < 1e-9, 'unrounded residual for drink ' + (index + 1));
    assert.equal(result.drinks[index].residualShown, halfUp(lefts[index], 1), 'shown residual for drink ' + (index + 1));
    assert.equal(result.drinks[index].share, halfUp(lefts[index] / combined * 100, 1), 'share of the residual for drink ' + (index + 1));
  });
  assert.equal(result.total, total, 'total caffeine');
  assert.equal(result.residual, halfUp(combined, 1), 'residual at bedtime');
  assert.equal(result.share, halfUp(combined / total * 100, 1), 'share still present');
  assert.equal(result.within, combined <= limit, 'inclusive limit comparison');
  assert.equal(result.overMg, combined <= limit ? 0 : halfUp(combined - limit, 1), 'overrun');
  assert.equal(result.marginMg, combined <= limit ? halfUp(limit - combined, 1) : 0, 'margin');
  assert.equal(result.lastGapMinutes, minGap, 'gap from the last drink');
  if (combined <= limit) {
    assert.equal(result.clearText, 'at bedtime', 'already inside the limit');
  } else {
    const minutes = Math.round(half * Math.log2(combined / limit) * 60);
    assert.equal(result.clearText, minutes <= 1440 ? clockOf(bed + minutes) : Math.round(half * Math.log2(combined / limit)) + ' h after bedtime', 'clear-by time');
  }
  const allowed = limit - combined;
  if (allowed <= 0) {
    assert.equal(result.cutoff.text, 'none', 'no cutoff once the limit is met');
    assert.equal(result.cutoff.works, false, 'cutoff does not work');
  } else {
    const back = Math.round(half * Math.log2(nextDose / allowed) * 60);
    const text = back <= 0 ? clockOf(bed) + ' or later' : (back <= 1440 ? clockOf(bed - back) : 'over a day before bedtime');
    assert.equal(result.cutoff.text, text, 'next-drink cutoff');
    assert.equal(result.cutoff.works, back <= 1440, 'cutoff availability');
  }
  return result;
};
checkModel({ bedtime: '23:00', halfLife: '5', limit: '50', nextDose: '95',
  drinks: [{ time: '08:00', dose: '95' }, { time: '13:00', dose: '95' }, { time: '', dose: '' }, { time: '', dose: '' }] });
checkModel({ bedtime: '07:15', halfLife: '4.25', limit: '35', nextDose: '65',
  drinks: [{ time: '19:40', dose: '80' }, { time: '22:05', dose: '55' }, { time: '01:30', dose: '30' }, { time: '', dose: '' }] });
checkModel({ bedtime: '01:00', halfLife: '6.5', limit: '12', nextDose: '1',
  drinks: [{ time: '00:59', dose: '1' }] });
checkModel({ bedtime: '23:00', halfLife: '2', limit: '400', nextDose: '1000',
  drinks: [{ time: '00:00', dose: '1000' }, { time: '12:00', dose: '70' }] });
checkModel({ bedtime: '22:00', halfLife: '8', limit: '5', nextDose: '1000',
  drinks: [{ time: '21:59', dose: '1000' }] });
checkModel({ bedtime: '06:00', halfLife: '3.5', limit: '60', nextDose: '120',
  drinks: [{ time: '21:00', dose: '120' }, { time: '23:45', dose: '120' }, { time: '02:10', dose: '60' }] });

// ---- Hand anchors written out from the definitions.
const defaults = run({ bedtime: '23:00', halfLife: '5', limit: '50', nextDose: '95',
  drinks: [{ time: '08:00', dose: '95' }, { time: '13:00', dose: '95' }] });
assert.equal(defaults.residual, 35.6);
assert.equal(defaults.share, 18.8);
assert.equal(defaults.cutoff.text, '09:23');
assert.equal(defaults.notes.length, 0);
const evening = run({ bedtime: '22:30', halfLife: '4.5', limit: '30', nextDose: '60',
  drinks: [{ time: '20:15', dose: '80' }] });
assert.equal(evening.residual, 56.6);
assert.equal(evening.overMg, 26.6);
assert.equal(evening.clearText, '02:37');
assert.ok(/56.6 mg at bedtime/.test(evening.notes[0]), 'the overrun note names the residual');
assert.ok(/26.6 mg over the 30 mg limit/.test(evening.notes[0]), 'the overrun note names the overrun');
const nightShift = run({ bedtime: '07:00', halfLife: '5', limit: '30', nextDose: '95',
  drinks: [{ time: '20:00', dose: '95' }, { time: '23:30', dose: '60' }] });
assert.equal(nightShift.residual, 41.9);
assert.equal(nightShift.lastGapMinutes, 450);
assert.equal(nightShift.clearText, '09:24');
assert.ok(/counted from the day before, 11 h before bedtime/.test(nightShift.notes[1]), 'the previous-day note explains the wrap');
const bigDay = run({ bedtime: '23:00', halfLife: '8', limit: '5', nextDose: '1000',
  drinks: [{ time: '08:00', dose: '1000' }] });
assert.equal(bigDay.clearText, '46 h after bedtime');
assert.ok(bigDay.notes.some((note) => /FDA cites 400 mg a day/.test(note)), 'the daily total caution cites the FDA figure');
assert.ok(bigDay.notes.some((note) => /No time works for another 1000 mg drink/.test(note)), 'a met limit leaves no cutoff');
const farCutoff = run({ bedtime: '23:00', halfLife: '8', limit: '100', nextDose: '1000',
  drinks: [{ time: '08:00', dose: '1' }] });
assert.equal(farCutoff.cutoff.text, 'over a day before bedtime');
assert.ok(farCutoff.notes.some((note) => /more than a day before bedtime/.test(note)), 'the far cutoff is explained');
const atBed = run({ bedtime: '23:00', halfLife: '3', limit: '100', nextDose: '50',
  drinks: [{ time: '23:00', dose: '80' }] });
assert.equal(atBed.residual, 80);
assert.equal(atBed.lastGapMinutes, 0);
assert.equal(atBed.cutoff.text, '19:02');

// ---- Formatting and parsing helpers.
assert.equal(C.durationText(0), '0 min');
assert.equal(C.durationText(59), '59 min');
assert.equal(C.durationText(60), '1 h');
assert.equal(C.durationText(95), '1 h 35 min');
assert.equal(C.clockText(0), '00:00');
assert.equal(C.clockText(1439), '23:59');
assert.equal(C.clockText(-30), '23:30');
assert.equal(C.clockText(1440 + 10), '00:10');
assert.equal(C.parseClock('7:10', 'drink 1 time'), 430);
assert.equal(C.parseClock(' 23:00 ', 'bedtime'), 1380);
assert.equal(C.parseWhole('95', 'drink 1 caffeine'), 95);
assert.equal(C.parseHalfLife('5.75'), 5.75);
assert.equal(C.parseNumber('5.5', 'half-life'), 5.5);
assert.equal(C.limits.maxDrinks, 4);
assert.equal(C.limits.fdaDaily, 400);

// ---- Page contracts.
const ids = ['bedtime', 'halfLife', 'limit', 'nextDose', 't1', 'm1', 't2', 'm2', 't3', 'm3', 't4', 'm4',
  'err', 'out', 'left-value', 'left-alt', 'stat-total', 'stat-share', 'stat-last', 'stat-clear',
  'stat-cutoff', 'drinks', 'notes', 'foot', 'copy', 'copy-status', 'example'];
for (const id of ids) assert.ok(html.includes('id="' + id + '"'), 'element ' + id);
for (const id of ['bedtime', 'halfLife', 'limit', 'nextDose', 't1', 'm1', 't2', 'm2', 't3', 'm3', 't4', 'm4']) {
  assert.ok(html.includes('for="' + id + '"'), 'label for ' + id);
}
for (const id of ['bedtime', 'halfLife', 'limit', 'nextDose']) {
  assert.ok(html.includes('aria-describedby="' + id + '-hint"'), 'hint for ' + id);
}
assert.ok(/<form id="caffeine-form" novalidate>/.test(html), 'the form is present');
assert.equal((html.match(/<script\b/g) || []).length, 3, 'theme-init, app.js and the tool script');
assert.ok(html.includes('role="alert"'), 'the error box announces itself');
assert.ok(html.includes('id="out" hidden aria-live="polite"'), 'the result panel is a live region');
assert.ok(/<input type="time" id="bedtime" value="23:00"/.test(html), 'the bedtime is a time control');
assert.ok(/id="halfLife" value="5"/.test(html), 'the half-life default');
assert.ok(/id="limit" value="50"/.test(html), 'the limit default');
assert.ok(/id="nextDose" value="95"/.test(html), 'the next drink default');
assert.ok(/<input type="time" id="t1" value="08:00">/.test(html), 'the first drink is a time control');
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
assert.equal(record.name, 'Caffeine Cutoff Planner');
assert.equal(record.category, 'Health');
assert.equal(record.subcategory, 'Planning');
assert.equal(record.listed, true);
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.equal(record.reviewedAt, null);
assert.equal(record.sources.length, 1, 'the daily figure carries one citation');
assert.ok(/fda\.gov/.test(record.sources[0].url), 'the citation is the FDA page');
assert.ok(/400 mg a day/.test(record.method), 'the method states the daily figure it cites');
assert.ok(/modulo 24 hours/.test(record.method), 'the method states the wrap rule');
assert.ok(/half-life x log2\(residual \/ limit\)/.test(record.method), 'the method states the clear-by rule');
assert.ok(/not a caffeine-safety or medical assessment/.test(record.method), 'the method states its limits');
assert.ok(record.method.length > 2000, 'the method explains the model and its limits');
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
assert.equal(catalog.tools.length, 3066, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2804, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Health').length, 63, 'Health count');
assert.equal(catalog.tools.filter((tool) => tool.slug === slug).length, 1, 'the slug appears once');

console.log('caffeine cutoff planner: ' + record.testCases.length + ' catalog cases, the decay arithmetic, parser and page contracts passed');
