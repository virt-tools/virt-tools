/* Workout session time planner: the arithmetic in both directions, the refusal
   wording, catalog replay, an independent 200-session sweep and the page's
   offline contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'workout-session-time-planner';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* session-core:start */';
const endMarker = '/* session-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(core), 'the core stays free of DOM access');
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = SessionCore;', sandbox);
const C = sandbox.module.exports;

const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const entry = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(entry, 'catalog record missing');
const plain = (value) => JSON.parse(JSON.stringify(value));
const run = (input) => plain(C.build(input));
const fail = (input) => {
  try { C.build(input); } catch (error) { return error.message; }
  return null;
};
const full = (overrides) => Object.assign({}, C.DEFAULTS, overrides);

// ---- Independent arithmetic: recompute everything from the raw inputs.
const fmtSpan = (seconds) => {
  const total = Math.max(0, Math.round(seconds));
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const rest = total % 60;
  const parts = [];
  if (hours) parts.push(hours + ' h');
  if (minutes) parts.push(minutes + ' min');
  if (rest || parts.length === 0) parts.push(rest + ' s');
  return parts.join(' ');
};
const fmtClock = (totalSeconds) => {
  const day = Math.floor(totalSeconds / 86400);
  const ofDay = totalSeconds - day * 86400;
  const hh = String(Math.floor(ofDay / 3600)).padStart(2, '0');
  const mm = String(Math.floor((ofDay % 3600) / 60)).padStart(2, '0');
  const ss = ofDay % 60;
  return { text: hh + ':' + mm + (ss ? ':' + String(ss).padStart(2, '0') : ''), day };
};
const clockSeconds = (text) => {
  const [hh, mm] = text.split(':').map(Number);
  return hh * 3600 + mm * 60;
};
const oracle = (input) => {
  const ex = Number(input.exercises), sets = Number(input.sets), work = Number(input.work);
  const rest = Number(input.rest), transition = Number(input.transition);
  const warm = Number(input.warmup) * 60, cool = Number(input.cooldown) * 60;
  const workSeconds = ex * sets * work;
  const restSeconds = ex * (sets - 1) * rest;
  const transitionSeconds = (ex - 1) * transition;
  const block = workSeconds + restSeconds + transitionSeconds;
  const total = block + warm + cool;
  const finish = fmtClock(clockSeconds(input.start) + total);
  const density = Math.round((workSeconds / block) * 1000) / 10;
  return { workSeconds, restSeconds, transitionSeconds, block, total, finish, density };
};

// ---- The shipped default: six exercises, three sets, 45 s work, 90 s rest.
const def = run(C.DEFAULTS);
assert.equal(def.exercises, 6);
assert.equal(def.sets, 3);
assert.equal(def.work, 45);
assert.equal(def.workSeconds, 810);
assert.equal(def.restSeconds, 1080);
assert.equal(def.transitionSeconds, 600);
assert.equal(def.blockSeconds, 2490);
assert.equal(def.totalSeconds, 3270);
assert.equal(def.density, 32.5);
assert.equal(def.totalText, '54 min 30 s');
assert.equal(def.blockText, '41 min 30 s');
assert.equal(def.workText, '13 min 30 s');
assert.equal(def.restText, '28 min');
assert.equal(def.startText, '18:00');
assert.equal(def.finishText, '18:54:30');
assert.equal(def.finishDay, 0);
assert.equal(def.budgetState, 'fits');
assert.equal(def.spareSeconds, 330);
assert.deepEqual(def.warnings, []);
assert.equal(def.statusKind, 'ok');
assert.equal(def.explanation.length, 6);
assert.ok(def.summary.includes('54 min 30 s'));
assert.ok(def.summary.includes('18:54:30'));
assert.ok(def.explanation.some((line) => line.includes('810')), 'explanation shows work seconds');
assert.ok(def.explanation.some((line) => line.includes('32.5%')), 'explanation shows density');

// ---- The circuit example differs from the default and fits a 45-minute slot.
const example = run(C.EXAMPLE);
assert.equal(example.totalSeconds, 2050);
assert.equal(example.blockSeconds, 1150);
assert.equal(example.workSeconds, 640);
assert.equal(example.restSeconds, 240);
assert.equal(example.transitionSeconds, 270);
assert.equal(example.density, 55.7);
assert.equal(example.finishText, '07:34:10');
assert.equal(example.spareSeconds, 650);
assert.equal(example.budgetState, 'fits');
assert.notEqual(example.totalSeconds, def.totalSeconds);

// ---- Boundary behaviour: single set means no set rest, one exercise no move.
const lone = run(full({ exercises: '1', sets: '1', work: '10', rest: '300', transition: '300', warmup: '0', cooldown: '0', start: '23:50', budget: '' }));
assert.equal(lone.restSeconds, 0);
assert.equal(lone.transitionSeconds, 0);
assert.equal(lone.totalSeconds, 10);
assert.equal(lone.density, 100);
assert.equal(lone.finishText, '23:50:10');
assert.equal(lone.budget, null);
assert.equal(lone.budgetState, 'none');
assert.equal(lone.spareSeconds, null);

const setsOnly = run(full({ exercises: '1', sets: '3', work: '60', rest: '120', transition: '99', warmup: '0', cooldown: '0', start: '00:00', budget: '' }));
assert.equal(setsOnly.restSeconds, 240);
assert.equal(setsOnly.transitionSeconds, 0);
assert.equal(setsOnly.totalSeconds, 420);
assert.equal(setsOnly.totalText, '7 min');
assert.equal(setsOnly.finishText, '00:07');

// Midnight crossing reports the next day and warns.
const midnight = run(full({ exercises: '1', sets: '1', work: '60', rest: '0', transition: '0', warmup: '0', cooldown: '0', start: '23:59', budget: '' }));
assert.equal(midnight.finishText, '00:00');
assert.equal(midnight.finishDay, 1);
assert.equal(midnight.statusKind, 'warning');
assert.ok(midnight.warnings.some((line) => line.includes('1 day later')));

// A session exactly equal to the available time is not an overrun.
const exact = run(full({ exercises: '1', sets: '2', work: '30', rest: '0', transition: '0', warmup: '0', cooldown: '0', start: '10:00', budget: '1' }));
assert.equal(exact.totalSeconds, 60);
assert.equal(exact.spareSeconds, 0);
assert.equal(exact.budgetState, 'fits');
assert.equal(exact.budgetLabel, '0 s');
assert.equal(exact.statusKind, 'ok');

// An overrun is a warning, and the six-hour guard fires with the maximum inputs.
const over = run(full({ budget: '50' }));
assert.equal(over.budgetState, 'over');
assert.equal(over.spareSeconds, -270);
assert.equal(over.statusKind, 'warning');
assert.ok(over.warnings.some((line) => line.includes('4 min 30 s past')));

const huge = run(full({ exercises: '12', sets: '12', work: '600', rest: '600', transition: '600', warmup: '60', cooldown: '60', start: '23:00', budget: '600' }));
assert.equal(huge.totalSeconds, 179400);
assert.equal(huge.finishDay, 3);
assert.equal(huge.finishText, '00:50');
assert.ok(huge.warnings.some((line) => line.includes('six hours')));
assert.ok(huge.warnings.some((line) => line.includes('3 days later')));

// ---- Refusals: exact wording, and blank optional budget is not an error.
assert.equal(fail(full({ sets: '0' })), 'The sets per exercise must be from 1 to 12 sets; 0 is outside that range.');
assert.equal(fail(full({ work: '4' })), 'The work per set must be from 5 to 600 seconds; 4 is outside that range.');
assert.equal(fail(full({ exercises: '13' })), 'The exercise count must be from 1 to 12 exercises; 13 is outside that range.');
assert.equal(fail(full({ exercises: '' })), 'Enter how many exercises the session has.');
assert.equal(fail(full({ exercises: '3.5' })), 'Enter the exercise count as a whole number; "3.5" is not a whole number.');
assert.equal(fail(full({ start: '24:00' })), 'Enter the start time as a 24-hour HH:MM clock time; "24:00" is not one.');
assert.equal(fail(full({ start: '18:60' })), 'Enter the start time as a 24-hour HH:MM clock time; "18:60" is not one.');
assert.equal(fail(full({ start: '' })), 'Enter a start time as HH:MM, for example 18:00.');
assert.equal(fail(full({ budget: '0' })), 'The time available must be from 1 to 600 minutes; 0 is outside that range.');
assert.equal(fail(full({ budget: ' ' })), null);
assert.equal(fail(full({ warmup: '61' })), 'The warm-up must be from 0 to 60 minutes; 61 is outside that range.');
assert.equal(fail(full({ rest: '-5' })), 'Enter the rest between sets as a whole number of seconds; "-5" is not a whole number.');

// ---- Catalog replay: every published case reproduces exactly.
assert.equal(entry.testCases.length, 20, 'twenty catalog cases');
assert.equal(entry.testCases.filter((c) => c.kind === 'golden').length, 6);
assert.equal(entry.testCases.filter((c) => c.kind === 'boundary').length, 6);
assert.equal(entry.testCases.filter((c) => c.kind === 'validation').length, 8);
for (const testCase of entry.testCases) {
  if (testCase.expectedError) {
    assert.equal(fail(testCase.input), testCase.expectedError, testCase.name);
    continue;
  }
  const actual = run(testCase.input);
  for (const [key, expected] of Object.entries(testCase.expected)) {
    assert.deepEqual(actual[key], expected, testCase.name + ': ' + key);
  }
}

// ---- Seeded sweep: 200 sessions remade from their raw inputs by the oracle.
let seed = 20261203;
const random = () => {
  seed |= 0; seed = (seed + 0x6D2B79F5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};
const pick = (lo, hi) => lo + Math.floor(random() * (hi - lo + 1));
for (let index = 0; index < 200; index += 1) {
  const input = {
    exercises: String(pick(1, 12)),
    sets: String(pick(1, 12)),
    work: String(pick(5, 600)),
    rest: String(pick(0, 600)),
    transition: String(pick(0, 600)),
    warmup: String(pick(0, 60)),
    cooldown: String(pick(0, 60)),
    start: String(pick(0, 23)).padStart(2, '0') + ':' + String(pick(0, 59)).padStart(2, '0'),
    budget: random() < 0.3 ? '' : String(pick(1, 600)),
  };
  const actual = run(input);
  const expected = oracle(input);
  assert.equal(actual.workSeconds, expected.workSeconds, 'work ' + index);
  assert.equal(actual.restSeconds, expected.restSeconds, 'rest ' + index);
  assert.equal(actual.transitionSeconds, expected.transitionSeconds, 'transitions ' + index);
  assert.equal(actual.blockSeconds, expected.block, 'block ' + index);
  assert.equal(actual.totalSeconds, expected.total, 'total ' + index);
  assert.equal(actual.density, expected.density, 'density ' + index);
  assert.equal(actual.finishText, expected.finish.text, 'finish ' + index);
  assert.equal(actual.finishDay, expected.finish.day, 'finish day ' + index);
  assert.equal(actual.totalText, fmtSpan(expected.total), 'span ' + index);
  assert.ok(actual.density >= 0 && actual.density <= 100, 'density range ' + index);
  assert.equal(actual.workSeconds + actual.restSeconds + actual.transitionSeconds, actual.blockSeconds, 'sum ' + index);
  if (input.budget === '') {
    assert.equal(actual.budget, null);
    assert.equal(actual.budgetState, 'none');
  } else {
    const spare = Number(input.budget) * 60 - expected.total;
    assert.equal(actual.spareSeconds, spare, 'spare ' + index);
    assert.equal(actual.budgetState, spare < 0 ? 'over' : 'fits', 'budget state ' + index);
    assert.equal(actual.statusKind, spare < 0 || expected.total > 21600 || expected.finish.day > 0 ? 'warning' : 'ok', 'status ' + index);
  }
}

// Adding one exercise adds exactly one work set, one set rest and one move.
for (let index = 0; index < 20; index += 1) {
  const base = { exercises: String(pick(1, 11)), sets: String(pick(1, 12)), work: String(pick(5, 600)), rest: String(pick(0, 600)), transition: String(pick(0, 600)), warmup: '0', cooldown: '0', start: '09:00', budget: '' };
  const grown = Object.assign({}, base, { exercises: String(Number(base.exercises) + 1) });
  const delta = run(grown).totalSeconds - run(base).totalSeconds;
  assert.equal(delta, Number(base.sets) * Number(base.work) + (Number(base.sets) - 1) * Number(base.rest) + Number(base.transition), 'marginal exercise ' + index);
}

// ---- Catalog and page contract.
assert.equal(catalog.tools.length, 2771, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2510, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Health').length, 53, 'Health count');
assert.equal(catalog.tools.filter((tool) => tool.slug === slug).length, 1, 'the slug is unique');
assert.equal(entry.category, 'Health');
assert.equal(entry.risk, 'low');
assert.equal(entry.maturity, 'draft');
assert.deepEqual(entry.sources, []);
assert.ok(entry.description.length > 60 && entry.description.length < 400);
assert.ok(entry.method.includes('exercises x sets x'));
assert.ok(entry.aliases.length >= 10);
for (const alias of entry.aliases) {
  assert.equal(catalog.tools.filter((tool) => tool.slug !== slug && (tool.aliases || []).includes(alias)).length, 0, 'alias reused: ' + alias);
}
assert.ok(!/<(?:script|link)[^>]+(?:src|href)="https?:/i.test(html), 'no external assets');
assert.ok(!/\bfetch\(|XMLHttpRequest|localStorage|sessionStorage/.test(html), 'no network or storage calls');
assert.ok(html.includes('id="session-form"'));
assert.ok(html.includes('aria-live="polite"'));
assert.ok(html.includes('role="alert"'));
assert.equal((html.match(/<h1[\s>]/g) || []).length, 1, 'one page heading');
assert.ok(html.includes('name="viewport"'));
assert.ok(html.includes('/assets/style.css'));
assert.ok(html.includes('id="in-budget"'));
assert.ok(html.includes('Leave blank to skip the comparison.'));
assert.ok(!/http-equiv="Content-Security-Policy"/.test(html), 'CSP is injected at build, not hand-written');

console.log('workout session time planner: 200-session sweep and ' + entry.testCases.length + ' catalog cases pass');
