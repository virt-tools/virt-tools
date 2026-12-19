/* Meeting fragmentation: an independent per-minute occupancy model, the
   interval edges, the threshold boundary, refusals, catalog replay and the page
   contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'meeting-fragmentation-calculator';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* frag-core:start */';
const endMarker = '/* frag-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\.|fetch\s*\(/.test(core), 'the core stays free of DOM and network access');
const C = vm.runInThisContext('(function () {\n' + core + '\nreturn MeetingCore;\n})')();

const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record exists');

const failure = (fn) => {
  try { fn(); } catch (error) { return error.message; }
  return null;
};
const analyze = (input) => C.analyze(input);

function summary(result) {
  return {
    meetingMinutes: result.meetingMinutes,
    meetingShare: result.meetingShare,
    freeMinutes: result.freeMinutes,
    meetingBlockCount: result.meetingBlockCount,
    mergedMeetings: result.mergedMeetings,
    freeBlockCount: result.freeBlockCount,
    longestMinutes: result.longest ? result.longest.minutes : 0,
    longestStart: result.longest ? result.longest.start : '',
    longestEnd: result.longest ? result.longest.end : '',
    usableMinutes: result.usableMinutes,
    usableCount: result.usableCount,
    fragmentedMinutes: result.fragmentedMinutes,
    fragmentation: result.fragmentation
  };
}

// ---- The independent model: mark every occupied minute of the workday, then
// read the free runs off the bitmap. It shares no interval-merging logic with
// the page.
function clock(text) {
  const parts = String(text).split(':');
  return Number(parts[0]) * 60 + Number(parts[1]);
}
function stamp(total) {
  const h = Math.floor(total / 60);
  const m = total % 60;
  return (h < 10 ? '0' : '') + h + ':' + (m < 10 ? '0' : '') + m;
}
function model(input) {
  const startMin = clock(input.workStart);
  const endMin = clock(input.workEnd);
  const threshold = Number(input.minBlock);
  const meetings = (input.meetings || []).map((m) => [clock(m.start), clock(m.end)]);
  const occupied = new Array(endMin - startMin).fill(false);
  for (const [s, e] of meetings) {
    for (let minute = s; minute < e; minute += 1) occupied[minute - startMin] = true;
  }
  const meetingMinutes = occupied.filter(Boolean).length;
  const runs = [];
  let runStart = null;
  for (let i = 0; i < occupied.length; i += 1) {
    if (!occupied[i]) {
      if (runStart === null) runStart = i;
    } else if (runStart !== null) {
      runs.push([runStart + startMin, i + startMin]);
      runStart = null;
    }
  }
  if (runStart !== null) runs.push([runStart + startMin, endMin]);
  const freeMinutes = occupied.length - meetingMinutes;
  let usableMinutes = 0;
  let usableCount = 0;
  let longest = null;
  for (const [s, e] of runs) {
    const length = e - s;
    if (length >= threshold) {
      usableMinutes += length;
      usableCount += 1;
    }
    if (!longest || length > longest[1] - longest[0]) longest = [s, e];
  }
  // Connected components of the meeting intervals: a touching or overlapping
  // meeting extends the current component rather than starting a new one.
  const sorted = meetings.slice().sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  let meetingBlockCount = 0;
  let blockedUntil = -1;
  for (const [s, e] of sorted) {
    if (meetingBlockCount === 0 || s > blockedUntil) {
      meetingBlockCount += 1;
      blockedUntil = e;
    } else if (e > blockedUntil) {
      blockedUntil = e;
    }
  }
  const fragmentedMinutes = freeMinutes - usableMinutes;
  return {
    meetingMinutes,
    meetingShare: Math.round(meetingMinutes * 1000 / occupied.length) / 10,
    freeMinutes,
    meetingBlockCount,
    mergedMeetings: meetings.length - meetingBlockCount,
    freeBlockCount: runs.length,
    longestMinutes: longest ? longest[1] - longest[0] : 0,
    longestStart: longest ? stamp(longest[0]) : '',
    longestEnd: longest ? stamp(longest[1]) : '',
    usableMinutes,
    usableCount,
    fragmentedMinutes,
    fragmentation: freeMinutes > 0 ? Math.round(fragmentedMinutes * 1000 / freeMinutes) / 10 : null
  };
}

// ---- Exported contract and defaults.
assert.equal(C.MAX_MEETINGS, 20);
assert.deepEqual(Array.from(C.THRESHOLDS), [15, 30, 45, 60, 90, 120]);
assert.equal(C.DEFAULTS.workStart, '09:00');
assert.equal(C.DEFAULTS.workEnd, '17:00');
assert.equal(C.DEFAULTS.minBlock, '60');
assert.equal(C.DEFAULTS.meetings.length, 5);
assert.deepEqual(C.DEFAULTS.meetings.map((m) => m.start + '-' + m.end),
  ['09:30-10:00', '10:00-10:30', '11:00-12:00', '14:00-14:30', '15:30-16:30']);
assert.equal(C.parseClock('09:30'), 570);
assert.equal(C.parseClock('9:05'), 545);
assert.equal(C.parseClock('23:59'), 1439);
assert.equal(C.parseClock('24:00'), null);
assert.equal(C.parseClock('12:60'), null);
assert.equal(C.parseClock('9:5'), null);
assert.equal(C.parseClock(''), null);
assert.equal(C.formatClock(570), '09:30');
assert.equal(C.formatClock(0), '00:00');
assert.equal(C.formatClock(1439), '23:59');
assert.equal(C.readThreshold('60'), 60);
assert.equal(failure(() => C.readThreshold('75')), C.THRESHOLD_ERROR);

// ---- The worked day the page opens on.
const worked = analyze({
  workStart: '09:00',
  workEnd: '17:00',
  minBlock: '60',
  meetings: C.DEFAULTS.meetings.map((m) => ({ start: m.start, end: m.end }))
});
assert.equal(worked.meetingMinutes, 210, 'five meetings occupy 3 h 30 min');
assert.equal(worked.meetingShare, 43.8, '210 of 480 minutes is 43.8%');
assert.equal(worked.freeMinutes, 270);
assert.equal(worked.meetingBlockCount, 4, 'the touching pair merges');
assert.equal(worked.mergedMeetings, 1);
assert.equal(worked.freeBlockCount, 5);
assert.deepEqual(worked.longest, { start: '12:00', end: '14:00', minutes: 120 });
assert.equal(worked.usableMinutes, 180);
assert.equal(worked.usableCount, 2);
assert.equal(worked.fragmentedMinutes, 90);
assert.equal(worked.fragmentation, 33.3);
assert.deepEqual(worked.freeBlocks.map((b) => b.minutes), [30, 30, 120, 60, 30]);
assert.deepEqual(worked.freeBlocks.map((b) => b.focus), [false, false, true, true, false]);
assert.deepEqual(worked.meetingBlocks.map((b) => b.minutes), [60, 60, 30, 60]);
assert.deepEqual(worked.meetingBlocks.map((b) => b.meetings), [2, 1, 1, 1]);

// ---- The invariants every day obeys, on fixed cases.
const fixed = [
  worked,
  analyze({ workStart: '09:00', workEnd: '17:00', minBlock: '30', meetings: [] }),
  analyze({ workStart: '09:00', workEnd: '10:00', minBlock: '15', meetings: [
    { start: '09:00', end: '09:20' }, { start: '09:20', end: '09:40' }, { start: '09:40', end: '10:00' }
  ] }),
  analyze({ workStart: '00:00', workEnd: '23:59', minBlock: '15', meetings: [{ start: '00:00', end: '00:01' }] })
];
for (const result of fixed) {
  assert.equal(result.meetingMinutes + result.freeMinutes, result.workMinutes, 'meeting plus free is the workday');
  assert.equal(result.usableMinutes + result.fragmentedMinutes, result.freeMinutes, 'usable plus fragmented is free time');
  assert.equal(result.mergedMeetings, result.meetingCount - result.meetingBlockCount);
  assert.equal(result.freeBlockCount, result.freeBlocks.length);
  assert.equal(result.usableCount, result.freeBlocks.filter((b) => b.focus).length);
  assert.equal(result.usableMinutes, result.freeBlocks.filter((b) => b.focus).reduce((sum, b) => sum + b.minutes, 0));
  if (result.freeMinutes === 0) {
    assert.equal(result.longest, null);
    assert.equal(result.fragmentation, null);
  } else {
    assert.ok(result.longest, 'a free day has a longest block');
    assert.equal(result.longest.minutes, Math.max(...result.freeBlocks.map((b) => b.minutes)));
    assert.ok(result.fragmentation >= 0 && result.fragmentation <= 100);
  }
}
assert.equal(fixed[1].freeBlockCount, 1, 'a day with no meetings is one free block');
assert.equal(fixed[1].longest.minutes, 480);
assert.equal(fixed[1].longest.start, '09:00');
assert.equal(fixed[1].longest.end, '17:00');
assert.equal(fixed[2].meetingBlockCount, 1, 'a back-to-back chain is one meeting block');
assert.equal(fixed[2].mergedMeetings, 2);
assert.equal(fixed[2].freeMinutes, 0);
assert.equal(fixed[3].meetingShare, 0.1, 'one minute of 1,439 rounds to 0.1%');

// ---- Refusal messages by name.
assert.equal(failure(() => analyze({ workStart: '', workEnd: '17:00', minBlock: '60', meetings: [] })), C.START_ERROR);
assert.equal(failure(() => analyze({ workStart: '09:00', workEnd: '5pm', minBlock: '60', meetings: [] })), C.END_ERROR);
assert.equal(failure(() => analyze({ workStart: '17:00', workEnd: '09:00', minBlock: '60', meetings: [] })), C.ORDER_ERROR);
assert.equal(failure(() => analyze({ workStart: '09:00', workEnd: '09:00', minBlock: '60', meetings: [] })), C.ORDER_ERROR);
assert.equal(failure(() => analyze({ workStart: '09:00', workEnd: '17:00', minBlock: '60',
  meetings: [{ start: '09:30', end: '' }] })), 'Meeting 1 needs a start and an end time.');
assert.equal(failure(() => analyze({ workStart: '09:00', workEnd: '17:00', minBlock: '60',
  meetings: [{ start: '9:5', end: '10:00' }] })), 'Meeting 1 must use clock times such as 09:00.');
assert.equal(failure(() => analyze({ workStart: '09:00', workEnd: '17:00', minBlock: '60',
  meetings: [{ start: '10:00', end: '09:30' }] })), 'Meeting 1 must end after it starts.');
assert.equal(failure(() => analyze({ workStart: '09:00', workEnd: '17:00', minBlock: '60',
  meetings: [{ start: '08:30', end: '09:00' }] })), 'Meeting 1 starts before the workday begins (09:00).');
assert.equal(failure(() => analyze({ workStart: '09:00', workEnd: '17:00', minBlock: '60',
  meetings: [{ start: '16:30', end: '17:30' }] })), 'Meeting 1 ends after the workday ends (17:00).');
assert.equal(failure(() => analyze({ workStart: '09:00', workEnd: '17:00', minBlock: '60',
  meetings: [{ start: '09:30', end: '10:00' }, { start: '08:00', end: '08:30' }] })),
'Meeting 2 starts before the workday begins (09:00).', 'errors name the row in input order');
assert.equal(failure(() => analyze({ workStart: '09:00', workEnd: '17:00', minBlock: '75', meetings: [] })),
  C.THRESHOLD_ERROR);
assert.equal(failure(() => analyze({ workStart: '24:00', workEnd: '17:00', minBlock: '60', meetings: [] })), C.START_ERROR);
const tooMany = [];
for (let i = 0; i < 21; i += 1) {
  tooMany.push({ start: '09:00', end: '09:01' });
}
assert.equal(failure(() => analyze({ workStart: '09:00', workEnd: '17:00', minBlock: '60', meetings: tooMany })),
  C.LIMIT_ERROR);
const twenty = tooMany.slice(0, 20);
assert.equal(analyze({ workStart: '09:00', workEnd: '17:00', minBlock: '60', meetings: twenty }).meetingBlockCount, 1,
  'the cap itself is accepted');

// ---- A seeded sweep: random workdays, meetings and thresholds against the
// bitmap model.
let seed = 20261219;
const random = () => {
  seed = (seed * 1103515245 + 12345) % 2147483648;
  return seed / 2147483648;
};
const thresholdList = [15, 30, 45, 60, 90, 120];
let checked = 0;
for (let trial = 0; trial < 400; trial += 1) {
  const ws = Math.floor(random() * 1080);
  const length = 30 + Math.floor(random() * Math.min(720, 1439 - ws));
  const we = Math.min(ws + length, 1439);
  const span = we - ws;
  const count = Math.floor(random() * 9);
  const meetings = [];
  for (let i = 0; i < count; i += 1) {
    const s = ws + Math.floor(random() * (span - 1));
    const e = s + 1 + Math.floor(random() * Math.min(180, we - s));
    meetings.push({ start: stamp(s), end: stamp(Math.min(e, we)) });
  }
  const threshold = thresholdList[Math.floor(random() * thresholdList.length)];
  const input = { workStart: stamp(ws), workEnd: stamp(we), minBlock: String(threshold), meetings };
  const actual = summary(analyze(input));
  const expected = model(input);
  assert.deepEqual(actual, expected, 'trial ' + trial + ' ' + JSON.stringify(input));
  checked += 1;
}
const ties = analyze({ workStart: '09:00', workEnd: '11:00', minBlock: '45', meetings: [{ start: '09:45', end: '10:15' }] });
assert.deepEqual(ties.longest, { start: '09:00', end: '09:45', minutes: 45 }, 'a tie goes to the earlier block');
const before = analyze({ workStart: '09:00', workEnd: '10:30', minBlock: '30', meetings: [{ start: '09:30', end: '10:00' }] });
assert.equal(before.usableCount, 2, 'a gap exactly at the threshold is usable');
const below = analyze({ workStart: '09:00', workEnd: '10:30', minBlock: '45', meetings: [{ start: '09:30', end: '10:00' }] });
assert.equal(below.usableCount, 0);
assert.equal(below.fragmentation, 100);

// ---- Catalog replay.
let replayed = 0;
for (const testCase of record.testCases) {
  const input = testCase.input;
  const expected = testCase.expected;
  if (expected.ok === false) {
    assert.equal(failure(() => analyze(input)), expected.error, testCase.name);
  } else {
    assert.deepEqual(summary(analyze(input)), expected, testCase.name);
  }
  replayed += 1;
}
assert.equal(replayed, record.testCases.length);
assert.ok(record.testCases.filter((item) => item.kind === 'golden').length >= 8, 'golden cases present');
assert.ok(record.testCases.some((item) => item.kind === 'boundary'), 'boundary cases present');
assert.ok(record.testCases.some((item) => item.kind === 'validation'), 'refusal cases present');

// ---- Page contract: controls, labels, live region, layout and offline behaviour.
const markupIds = [...html.matchAll(/\sid="([^"]+)"/g)].map((match) => match[1]);
assert.equal(new Set(markupIds).size, markupIds.length, 'no duplicate element ids');
const requestedIds = [...html.matchAll(/getElementById\("([^"]+)"\)/g)].map((match) => match[1]);
assert.ok(requestedIds.length >= 8, 'the page looks up its controls');
for (const id of requestedIds) assert.ok(markupIds.includes(id), 'script looks up a missing id: ' + id);
for (const id of ['work-start', 'work-end', 'min-block']) {
  assert.ok(new RegExp('<label[^>]*\\bfor="' + id + '"').test(html), 'control has a label: ' + id);
}
assert.ok(/id="work-start"[^>]*value="09:00"/.test(html), 'markup default matches DEFAULTS: work-start');
assert.ok(/id="work-end"[^>]*value="17:00"/.test(html), 'markup default matches DEFAULTS: work-end');
assert.ok(/<option value="60" selected>/.test(html), 'the page opens on a 60-minute minimum');
for (const value of ['15', '30', '45', '60', '90', '120']) {
  assert.ok(new RegExp('<option value="' + value + '"[ >]').test(html), 'threshold option present: ' + value);
}
assert.ok(/id="status"[^>]*role="status"[^>]*aria-live="polite"/.test(html), 'the status line is a live region');
assert.ok(/<form id="frag-form" novalidate/.test(html), 'the form validates itself');
assert.ok(/type="submit"/.test(html) && /addEventListener\("submit"/.test(html), 'the form submits by button or Enter');
assert.ok(/id="add-meeting"/.test(html) && /addBtn\.addEventListener\("click"/.test(html), 'meetings can be added');
assert.ok(/textContent = "Remove"/.test(html), 'meetings can be removed');
assert.ok(/aria-label", "Meeting "/.test(html), 'rows carry an accessible name with their number');
assert.ok(/aria-label", "Remove meeting "/.test(html), 'remove buttons name the row');
assert.ok(/getElementById\("reset"\)/.test(html), 'a reset restores the example');
assert.ok(/minBlockEl\.addEventListener\("change"/.test(html), 'the threshold select re-renders on change');
assert.ok(/workStartEl\.addEventListener\("input"/.test(html), 'the workday re-renders as it is typed');
assert.ok(/\.out\[hidden\]\{display:none!important\}/.test(html), 'the result panel really hides');
assert.ok(/\.blocks\[hidden\]\{display:none!important\}/.test(html), 'the block table really hides');
assert.ok(/\/assets\/style\.css/.test(html), 'shared stylesheet');
assert.ok(/\/assets\/theme-init\.js/.test(html) && /\/assets\/app\.js/.test(html), 'shared scripts');
assert.ok(/<main>/.test(html) && /<h1>/.test(html), 'landmark and heading');
assert.ok(/min-height:44px/.test(html), 'controls keep a touch-sized target');
assert.ok(/focus-visible/.test(html), 'keyboard focus is visible');
assert.ok(/max-width:560px/.test(html) && /max-width:520px/.test(html) && /max-width:420px/.test(html),
  'the layout collapses on narrow screens');
assert.ok(!/fetch\s*\(|XMLHttpRequest|localStorage|sessionStorage|indexedDB|sendBeacon|new Function|eval\s*\(/.test(html),
  'no network, storage or dynamic evaluation');
assert.ok(!/https?:\/\//.test(html), 'no external URLs');
assert.ok(!/[^\x00-\x7F]/.test(html), 'the page source stays ASCII');

assert.equal(record.category, 'Personal Productivity');
assert.equal(record.listed, true);
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.equal(record.sources.length, 0, 'bespoke arithmetic carries no invented citation');
assert.ok(/merged/i.test(record.method) && /fragment/i.test(record.method), 'the method names merging and fragmentation');
assert.ok(/round/i.test(record.method), 'the method documents the rounding');

console.log('meeting fragmentation: ' + checked + ' seeded days, ' + replayed +
  ' catalog cases, the interval edges and the page contract pass');
