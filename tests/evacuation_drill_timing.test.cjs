/* Regression checks for the evacuation drill timing core. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'evacuation-drill-timing';
const html = fs.readFileSync(path.join(root, 'frontend/tools/' + slug + '/index.html'), 'utf8');
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'the catalog carries the tool');

const startMarker = '/* evacdrill-core:start */';
const endMarker = '/* evacdrill-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'evacuation drill core markers missing');
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(html.slice(start, end + endMarker.length) + '\nmodule.exports = EvacDrillCore;', sandbox);
const C = sandbox.module.exports;

const run = (input) => C.measure(input);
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
  return String(Math.floor(norm / 60)).padStart(2, '0') + ':' + String(norm % 60).padStart(2, '0');
};
const dur = (minutes) => {
  const total = Math.round(minutes);
  if (total < 60) return total + ' min';
  const h = Math.floor(total / 60);
  const m = total % 60;
  return h + ' h' + (m ? ' ' + m + ' min' : '');
};

// ---- Catalog cases: golden values, boundaries and refusals.
assert.ok(record.testCases.length >= 30, 'at least 30 catalog cases');
const kinds = new Set(record.testCases.map((c) => c.kind));
for (const kind of ['golden', 'boundary', 'validation']) assert.ok(kinds.has(kind), 'has ' + kind + ' cases');
let golden = 0;
for (const testCase of record.testCases) {
  const label = testCase.name;
  if (testCase.kind === 'validation') {
    const message = failure(testCase.input);
    assert.ok(message, label + ' is refused');
    assert.equal(message, testCase.expectedError, label + ' refusal wording');
    continue;
  }
  const result = run(testCase.input);
  const expected = testCase.expected;
  for (const [key, value] of Object.entries(expected)) {
    if (key === 'noteCount') {
      assert.equal(result.notes.length, value, label + ' note count');
    } else {
      assert.equal(result[key], value, label + ' ' + key);
    }
  }
  if (testCase.kind === 'golden') golden++;
}
assert.ok(golden >= 10, 'at least ten golden cases');

// ---- Independent recomputation from the definitions, not the page's own branches.
const checkModel = (input) => {
  const drillStart = toMinutes(input.start);
  const alarmAt = toMinutes(input.alarm);
  const clearedAt = toMinutes(input.cleared);
  const rollAt = toMinutes(input.rollcall);
  const headcount = Number(input.headcount);
  const target = Number(input.target);

  const alarm = alarmAt < drillStart ? alarmAt + 1440 : alarmAt;
  const cleared = clearedAt < alarm ? clearedAt + 1440 : clearedAt;
  const roll = rollAt < cleared ? rollAt + 1440 : rollAt;

  const clear = cleared - alarm;
  const rollMinutes = roll - cleared;
  const result = run(input);

  assert.equal(result.preAlarm, alarm - drillStart, 'the delay is the drill start to the alarm');
  assert.equal(result.clear, clear, 'the clearance is the alarm to the all-clear');
  assert.equal(result.roll, rollMinutes, 'the roll call runs from the all-clear');
  assert.equal(result.total, roll - drillStart, 'the total runs from the drill start');
  assert.equal(result.start, clockOf(drillStart), 'the drill start is echoed');
  assert.equal(result.alarm, clockOf(alarm), 'the alarm is echoed');
  assert.equal(result.cleared, clockOf(cleared), 'the all-clear is echoed');
  assert.equal(result.rollcall, clockOf(roll), 'the roll call is echoed');
  assert.equal(result.headcount, headcount, 'the headcount is echoed');
  assert.equal(result.target, target, 'the target is echoed');
  assert.equal(result.clear, clear, 'the clearance is recomputed');
  assert.equal(result.perMinute, Math.round((headcount / clear) * 10) / 10, 'people per minute is headcount over clearance');
  assert.equal(result.meetsTarget, clear <= target, 'the target is met when the clearance is no longer than it');
  assert.equal(result.margin, target - clear, 'the margin is the target minus the clearance');
  assert.equal(result.targetClock, clockOf(alarm + target), 'the latest all-clear is the alarm plus the target');
  assert.equal(result.crossed, roll >= 1440, 'crossed means the milestones passed midnight');

  const notes = [];
  if (clear > target) {
    notes.push('The clearance was ' + dur(clear) + ', ' + dur(clear - target) + ' over the ' + target
      + '-minute target; meeting it needed the building clear by ' + clockOf(alarm + target) + '.');
  }
  if (rollMinutes > clear) {
    notes.push('The roll call took ' + dur(rollMinutes) + ', longer than the ' + dur(clear)
      + ' the building took to clear.');
  }
  if (roll >= 1440) {
    notes.push('The drill runs past midnight; the all-clear and the roll call are read on the following day.');
  }
  assert.deepEqual(Array.from(result.notes), notes, 'the notes follow the broken rules');
  return result;
};
checkModel({ start: '10:00', alarm: '10:00', cleared: '10:04', rollcall: '10:06', headcount: '240', target: '3' });
checkModel({ start: '09:30', alarm: '09:33', cleared: '09:40', rollcall: '09:44', headcount: '120', target: '10' });
checkModel({ start: '14:00', alarm: '14:00', cleared: '14:12', rollcall: '14:21', headcount: '1800', target: '8' });
checkModel({ start: '23:50', alarm: '23:52', cleared: '00:01', rollcall: '00:04', headcount: '64', target: '5' });
checkModel({ start: '23:55', alarm: '00:02', cleared: '00:09', rollcall: '00:12', headcount: '80', target: '10' });
checkModel({ start: '00:00', alarm: '00:00', cleared: '12:00', rollcall: '00:00', headcount: '10', target: '60' });
checkModel({ start: '06:00', alarm: '06:02', cleared: '06:03', rollcall: '06:04', headcount: '12', target: '2' });
checkModel({ start: '10:00', alarm: '10:00', cleared: '11:05', rollcall: '11:20', headcount: '500', target: '60' });
checkModel({ start: '09:00', alarm: '09:00', cleared: '09:08', rollcall: '09:20', headcount: '120', target: '4' });
checkModel({ start: '12:00', alarm: '12:00', cleared: '12:10', rollcall: '12:12', headcount: '100000', target: '10' });

// ---- Hand anchors written out from the definitions.
const shipped = run({ start: '10:00', alarm: '10:00', cleared: '10:04', rollcall: '10:06', headcount: '240', target: '3' });
assert.equal(shipped.preAlarm, 0);
assert.equal(shipped.clear, 4);
assert.equal(shipped.roll, 2);
assert.equal(shipped.total, 6);
assert.equal(shipped.perMinute, 60);
assert.equal(shipped.margin, -1);
assert.equal(shipped.targetClock, '10:03');
assert.equal(shipped.meetsTarget, false);
assert.equal(shipped.crossed, false);
const night = run({ start: '23:50', alarm: '23:52', cleared: '00:01', rollcall: '00:04', headcount: '64', target: '5' });
assert.equal(night.cleared, '00:01');
assert.equal(night.rollcall, '00:04');
assert.equal(night.clear, 9);
assert.equal(night.total, 14);
assert.equal(night.crossed, true);
assert.equal(night.targetClock, '23:57');
assert.ok(/past midnight/.test(night.notes[1]), 'the crossing note is present');
const exact = run({ start: '08:00', alarm: '08:00', cleared: '08:05', rollcall: '08:08', headcount: '300', target: '5' });
assert.equal(exact.meetsTarget, true);
assert.equal(exact.margin, 0);
assert.equal(exact.notes.length, 0, 'an exact target with a short roll call needs no note');

// ---- Formatting and parsing helpers.
assert.equal(C.durationText(0), '0 min');
assert.equal(C.durationText(59), '59 min');
assert.equal(C.durationText(60), '1 h');
assert.equal(C.durationText(125), '2 h 5 min');
assert.equal(C.clockText(0), '00:00');
assert.equal(C.clockText(1439), '23:59');
assert.equal(C.clockText(-30), '23:30');
assert.equal(C.clockText(1441), '00:01');
assert.equal(C.rateText(7.14), '7.1 people/min');
assert.equal(C.rateText(0.0139), '0.0 people/min');
assert.equal(C.parseClock('7:10', 'drill start'), 430);
assert.equal(C.parseClock(' 23:00 ', 'roll call'), 1380);
assert.equal(C.parseWhole('240', 'number of people expected'), 240);
assert.equal(C.parseNumber('1,800', 'number of people expected'), 1800);
assert.deepEqual({ ...C.limits }, { headcountMin: 1, headcountMax: 100000, targetMin: 1, targetMax: 120, spanMax: 1440 });

// ---- Ordering, rollover and range refusals that the catalog covers by wording only.
assert.equal(failure({ start: '10:00', alarm: '10:04', cleared: '10:04', rollcall: '10:06', headcount: '10', target: '3' }),
  'The all-clear time must be later than the alarm time; enter the clock time the last person left.');
assert.equal(failure({ start: '10:00', alarm: '10:00', cleared: '10:04', rollcall: '10:04', headcount: '10', target: '3' }),
  'The roll call must finish after the all-clear; enter the clock time the headcount was confirmed.');
assert.equal(failure({ start: '00:10', alarm: '00:05', cleared: '00:10', rollcall: '00:20', headcount: '20', target: '5' }),
  'These milestones add up to 24 h 10 min; a drill longer than 24 hours is outside this planner\'s range.');
assert.equal(failure({ start: '10:00', alarm: '10:00', cleared: '10:04', rollcall: '10:06', headcount: '240', target: '3,5' }),
  'Use a dot as the decimal separator, as in 3.5.');

// ---- Page contracts.
const ids = ['start', 'alarm', 'cleared', 'rollcall', 'headcount', 'target', 'err', 'out', 'clear-value',
  'clear-unit', 'clear-alt', 'stat-pre', 'stat-clear', 'stat-roll', 'stat-total', 'stat-rate', 'stat-target',
  'miles', 'notes', 'foot', 'copy', 'copy-status', 'example'];
for (const id of ids) assert.ok(html.includes('id="' + id + '"'), 'element ' + id);
for (const id of ['start', 'alarm', 'cleared', 'rollcall', 'headcount', 'target']) {
  assert.ok(html.includes('for="' + id + '"'), 'label for ' + id);
  assert.ok(html.includes('aria-describedby="' + id + '-hint"'), 'hint for ' + id);
}
assert.ok(/<form id="drill-form" novalidate>/.test(html), 'the form is present');
assert.equal((html.match(/<script\b/g) || []).length, 3, 'theme-init, app.js and the tool script');
assert.ok(html.includes('role="alert"'), 'the error box announces itself');
assert.ok(html.includes('id="out" hidden aria-live="polite"'), 'the result panel is a live region');
for (const [id, value] of [['start', '10:00'], ['alarm', '10:00'], ['cleared', '10:04'], ['rollcall', '10:06']]) {
  assert.ok(new RegExp('<input type="time" id="' + id + '" value="' + value + '"').test(html), 'time control for ' + id);
}
for (const [id, value] of [['headcount', '240'], ['target', '3']]) {
  assert.ok(new RegExp('id="' + id + '" value="' + value + '"').test(html), 'default for ' + id);
}
assert.ok(!/https?:\/\//.test(html.slice(html.indexOf('<body>'))), 'no network references in the body');
assert.ok(!/localStorage|sessionStorage|fetch\(|XMLHttpRequest/.test(html), 'no storage or network calls');
assert.ok(!/<table\b/.test(html), 'no table needs an overflow wrapper');
assert.ok(/min-height:44px/.test(html), 'controls keep a 44 px target');
assert.ok(/@media \(max-width:460px\)/.test(html), 'the narrow layout collapses the two-column rows');
const wiring = html.slice(end + endMarker.length);
for (const helper of ['durationText', 'clockText', 'parseClock', 'parseWhole', 'parseNumber', 'rateText']) {
  assert.ok(!new RegExp('(^|[^\\w.])' + helper + '\\(').test(wiring), 'the wiring calls ' + helper + ' through the core');
}

// ---- Catalog record.
assert.equal(record.name, 'Evacuation Drill Timing Calculator');
assert.equal(record.category, 'Safety & Emergency');
assert.equal(record.subcategory, 'Planning');
assert.equal(record.listed, true);
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.equal(record.reviewedAt, null);
assert.deepEqual(record.sources, [], 'bespoke timing arithmetic carries no citation');
assert.ok(/same day when its clock time is at or after the previous one and as the following day/.test(record.method),
  'the method states the rollover rule');
assert.ok(/negative one is the overrun/.test(record.method), 'the method states the margin rule');
assert.ok(/not an evacuation plan/.test(record.method), 'the method states its limits');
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
assert.equal(catalog.tools.length, 3073, 'catalog records');
assert.equal(publicCount, 2811, 'public total');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Safety & Emergency').length, 62, 'Safety & Emergency count');
assert.equal(catalog.tools.filter((tool) => tool.slug === slug).length, 1, 'the slug appears once');

console.log('evacuation drill timing: ' + record.testCases.length
  + ' catalog cases, the clock arithmetic, parser and page contracts passed');
