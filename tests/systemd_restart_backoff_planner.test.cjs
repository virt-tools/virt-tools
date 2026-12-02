/* systemd restart backoff: the documented geometric delay schedule and the
   start-limit arithmetic checked against an independently written model, the
   systemd.service(5) worked example, the catalogue replay and the page
   contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'systemd-restart-backoff-planner';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* sysdrestart-core:start */';
const endMarker = '/* sysdrestart-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(core), 'the core stays free of DOM access');
const C = vm.runInThisContext('(function(){\n' + core + '\nreturn SysdRestartCore;\n})', { filename: 'sysdrestart-core.js' })();

// ---- Independent model: the delay list comes from the ratio formula in
// systemd.service(5), the trip test compares the accumulated cycles with the
// interval, and every string is rebuilt by its own formatters.
const round3 = (value) => Math.round(value * 1000) / 1000;

const trim = (value) => {
  let text = round3(value).toFixed(3);
  if (text.includes('.')) text = text.replace(/0+$/, '').replace(/\.$/, '');
  return text === '-0' ? '0' : text;
};

const grouped = (value) => {
  const [whole, fraction] = trim(value).split('.');
  const joined = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return fraction ? joined + '.' + fraction : joined;
};

const span = (value) => {
  const total = round3(value);
  if (total < 60) return grouped(total) + ' s';
  if (total < 3600) {
    const minutes = Math.floor(total / 60);
    const rest = round3(total - minutes * 60);
    return minutes + ' min' + (rest > 0 ? ' ' + grouped(rest) + ' s' : '');
  }
  const hours = Math.floor(total / 3600);
  const remainder = round3(total - hours * 3600);
  return hours + ' h' + (remainder > 0 ? ' ' + span(remainder) : '');
};

const pct = (share) => (Math.round(share * 100 * 10) / 10).toFixed(1) + '%';

const model = (base, steps, maxDelay, uptime, burst, interval) => {
  const off = interval === 0;
  const endless = interval === Infinity;
  let delays;
  if (steps > 0 && base > 0 && maxDelay > base) {
    const ratio = Math.pow(maxDelay / base, 1 / steps);
    delays = [];
    for (let i = 0; i <= steps; i += 1) delays.push(round3(base * Math.pow(ratio, i)));
    delays[steps] = round3(maxDelay);
  } else {
    delays = [round3(base)];
  }
  const tail = delays[delays.length - 1];
  let elapsed = 0;
  for (let k = 0; k < burst; k += 1) elapsed += uptime + (k < delays.length ? delays[k] : tail);
  elapsed = round3(elapsed);

  const trip = !off && (endless || elapsed < interval);
  const cycle = round3(uptime + tail);
  const share = cycle > 0 ? uptime / cycle : 0;
  const allowed = (off || endless) ? null : round3(interval / burst);
  const needed = allowed === null ? null : round3(Math.max(0, allowed - uptime));

  let schedule;
  if (delays.length > 1) {
    schedule = delays.slice(0, 4).map((value) => grouped(value) + ' s').join(', ');
    if (delays.length > 4) schedule += ' ... then ' + grouped(maxDelay) + ' s';
  } else {
    schedule = grouped(base) + ' s each time';
  }

  let big;
  let sub;
  let limit;
  if (off) {
    limit = 'off (StartLimitIntervalSec 0)';
    big = 'No limit';
    sub = 'StartLimitIntervalSec=0 turns start rate limiting off, so Restart= keeps firing with ' +
      schedule + ' and nothing stops a tight loop.';
  } else if (endless) {
    limit = burst + (burst === 1 ? ' start' : ' starts') + ' in total';
    big = 'Refused at start ' + (burst + 1);
    sub = 'An interval of infinity counts starts instead of timing them, so the ' + (burst + 1) +
      'th start is refused however long the loop takes.';
  } else {
    limit = burst + (burst === 1 ? ' start' : ' starts') + ' in ' + span(interval);
    if (trip) {
      big = 'Refused at start ' + (burst + 1);
      sub = (burst === 1 ? 'The one allowed start fits in ' : 'The first ' + burst + ' starts fit in ') +
        span(elapsed) + ', inside the ' + span(interval) +
        ' interval, so the next start is refused and Restart= stops firing.';
    } else {
      big = 'Keeps restarting';
      sub = (burst === 1 ? 'The one start spans ' : 'The first ' + burst + ' starts span ') +
        span(elapsed) + ', past the ' + span(interval) +
        ' interval, so the limit is never reached; the loop settles at one restart every ' + span(cycle) + '.';
    }
  }

  const rows = [
    ['Restart delays', schedule],
    ['Start limit', limit],
    ['Time to the limit', off ? 'no limit' : (trip ? span(elapsed) : 'not reached')],
    ['Average cycle allowed', allowed === null ? 'not time-limited' : span(allowed)],
    ['RestartSec that avoids it', needed === null ? 'none' : (needed === 0 ? 'none needed' : span(needed))],
    ['Cadence at the longest delay', 'every ' + span(cycle)],
    ['Share of time running', pct(share)],
  ];

  return { big, sub, schedule, total: elapsed, trip, tailCycle: cycle, delayNeeded: needed, rows };
};

const near = (a, b, label) => {
  assert.ok(Math.abs(a - b) <= 1e-9 * Math.max(1, Math.abs(b)), label + ': ' + a + ' vs ' + b);
};

const run = (input) => C.calculate(input);
const text = (value) => String(value);

// ---- Published anchors.
const example = run({ base: '10', steps: '4', maxDelay: '160', uptime: '2', burst: '5', interval: '10' });
assert.deepEqual(Array.from(example.delays), [10, 20, 40, 80, 160],
  'RestartSteps=4 from 10 s to 160 s doubles each step');
assert.equal(example.schedule, '10 s, 20 s, 40 s, 80 s ... then 160 s');
assert.equal(example.tailCycle, 162, 'the repeating delay is the maximum plus the run time');
assert.equal(example.big, 'Keeps restarting', 'five exponential cycles outlast the ten second window');

const tight = run({ base: '0.1', steps: '0', maxDelay: '60', uptime: '0', burst: '5', interval: '10' });
assert.equal(tight.total, 0.5, 'five hundred millisecond cycles fit well inside the window');
assert.equal(tight.big, 'Refused at start 6');
assert.equal(tight.delayNeeded, 2, 'ten seconds over five starts allows a two second cycle');

// One cycle inside a window is allowed; the boundary is not a trip.
const boundary = run({ base: '1', steps: '0', maxDelay: '1', uptime: '1', burst: '5', interval: '10' });
assert.equal(boundary.total, 10);
assert.equal(boundary.trip, false, 'a cycle exactly the interval long is not refused');

const under = run({ base: '1', steps: '0', maxDelay: '1', uptime: '0.99', burst: '5', interval: '10' });
assert.equal(under.total, 9.95);
assert.equal(under.trip, true, 'a hair under the interval trips the limit');

const endless = run({ base: '30', steps: '0', maxDelay: '30', uptime: '5', burst: '3', interval: 'infinity' });
assert.equal(endless.trip, true, 'infinity caps the total number of starts');
assert.equal(endless.delayNeeded, null, 'no delay helps a total-count limit');
assert.equal(endless.rows[3][1], 'not time-limited');

const off = run({ base: '60', steps: '0', maxDelay: '60', uptime: '5', burst: '5', interval: '0' });
assert.equal(off.trip, false);
assert.equal(off.rows[2][1], 'no limit');

// ---- Random sweep against the model.
let seed = 20261201;
const random = () => {
  seed = (seed * 1103515245 + 12345) % 2147483648;
  return seed / 2147483648;
};

let trials = 0;
let trips = 0;
let loops = 0;
let escalating = 0;
for (let i = 0; i < 1600; i += 1) {
  const base = round3(0.05 + random() * 300);
  const steps = Math.floor(random() * 7);
  const maxDelay = round3(base * (0.4 + random() * 12));
  const uptime = round3(random() * 300);
  const burst = 1 + Math.floor(random() * 12);
  const pick = random();
  let interval;
  if (pick < 0.12) interval = 0;
  else if (pick < 0.24) interval = Infinity;
  else if (pick < 0.36) interval = round3(burst * (uptime + base) * (0.9 + random() * 0.2));
  else interval = round3(0.5 + random() * 3600);

  const input = {
    base: text(base), steps: text(steps), maxDelay: text(maxDelay),
    uptime: text(uptime), burst: text(burst),
    interval: interval === Infinity ? 'infinity' : text(interval),
  };
  const result = run(input);
  const expect = model(base, steps, maxDelay, uptime, burst, interval);

  assert.equal(result.big, expect.big, 'headline at trial ' + i);
  assert.equal(result.sub, expect.sub, 'summary at trial ' + i);
  assert.equal(result.schedule, expect.schedule, 'schedule at trial ' + i);
  assert.equal(result.trip, expect.trip, 'trip at trial ' + i);
  near(result.total, expect.total, 'elapsed at trial ' + i);
  near(result.tailCycle, expect.tailCycle, 'tail cycle at trial ' + i);
  if (expect.delayNeeded === null) assert.equal(result.delayNeeded, null, 'delay needed at trial ' + i);
  else near(result.delayNeeded, expect.delayNeeded, 'delay needed at trial ' + i);
  assert.deepEqual(Array.from(result.rows), expect.rows, 'rows at trial ' + i);

  if (result.trip) trips += 1; else loops += 1;
  if (result.escalating) escalating += 1;
  trials += 1;
}
assert.ok(trials > 1500, 'the sweep ran: ' + trials);
assert.ok(trips > 300 && loops > 300, 'both verdicts appear: ' + trips + '/' + loops);
assert.ok(escalating > 200, 'the sweep reached the escalating branch: ' + escalating);

// ---- Catalogue record.
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record exists');
assert.equal(record.name, 'systemd Restart Backoff Planner');
assert.equal(record.category, 'System');
assert.equal(record.subcategory, 'Planning');
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.equal(record.reviewedAt, null);
assert.equal(record.listed, true);
assert.equal(record.icon, '\u{1F501}');
assert.ok(record.description.length > 120, 'the description explains the tool');
assert.ok(record.method.length > 1500, 'method paragraph describes the behaviour');
for (const needle of ['StartLimitIntervalSec', 'StartLimitBurst', 'RestartSec', 'RestartSteps',
  'RestartMaxDelaySec', '10s', '160s', '0 to 86,400 seconds', 'no storage, uploads or network']) {
  assert.ok(record.method.includes(needle), 'method names ' + needle);
}
assert.ok(record.guidance.length > 200 && record.guidance.length < 520, 'guidance stays a banner');
assert.ok(record.guidance.includes('StartLimitBurst'), 'guidance points at the burst');
assert.equal(record.sources.length, 3);
for (const source of record.sources) {
  assert.ok(/^https:\/\//.test(source.url), 'source URL is https');
  assert.ok(source.title.length > 60, 'source title is specific');
}
for (const part of ['systemd.unit.html', 'systemd.service.html', 'systemd-system.conf.html']) {
  assert.ok(record.sources.some((source) => source.url.endsWith(part)), 'the ' + part + ' page is cited');
}
assert.equal(new Set(record.tags).size, record.tags.length, 'tags are unique');
assert.equal(new Set(record.aliases).size, record.aliases.length, 'aliases are unique');
for (const tag of record.tags) assert.equal(tag, tag.toLowerCase(), 'tags are lowercase');
for (const tag of ['system', 'linux', 'systemd', 'start-limit', 'restart-sec', 'restart-steps']) {
  assert.ok(record.tags.includes(tag), 'tag present: ' + tag);
}
assert.equal(record.testCases.length, 25);
assert.equal(record.testCases.filter((test) => test.kind === 'estimate').length, 15);
assert.equal(record.testCases.filter((test) => test.kind === 'validation').length, 10);
assert.equal(new Set(record.testCases.map((test) => test.name)).size, record.testCases.length,
  'case names are unique');

// ---- Catalogue-wide uniqueness and the growth pins.
const keyOwners = new Map();
const tagOwners = new Map();
for (const tool of catalog.tools) {
  for (const key of [tool.slug, tool.name].concat(tool.aliases || [])) {
    const folded = String(key).toLowerCase();
    if (!keyOwners.has(folded)) keyOwners.set(folded, new Set());
    keyOwners.get(folded).add(tool.slug);
  }
  for (const tag of tool.tags || []) {
    if (!tagOwners.has(tag)) tagOwners.set(tag, []);
    tagOwners.get(tag).push(tool.slug);
  }
}
for (const key of [record.slug, record.name].concat(record.aliases)) {
  assert.deepEqual(Array.from(keyOwners.get(String(key).toLowerCase())), [slug], 'catalog key is unique: ' + key);
}
for (const tag of ['restart-backoff', 'start-limit', 'restart-sec', 'restart-steps']) {
  assert.deepEqual(tagOwners.get(tag), [slug], 'the tag belongs to this tool alone: ' + tag);
}
assert.equal(catalog.tools.length, 2648, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2387, 'public total');
assert.equal(catalog.tools.filter((tool) => tool.category === 'System').length, 63, 'System count');

// ---- Replay every catalogue case.
let replayed = 0;
for (const testCase of record.testCases) {
  const input = testCase.input;
  if (testCase.kind === 'estimate') {
    const result = run(input);
    for (const [field, expected] of Object.entries(testCase.expected)) {
      if (typeof expected === 'number') near(result[field], expected, testCase.name + ' - ' + field);
      else assert.equal(result[field], expected, testCase.name + ' - ' + field);
    }
    const expect = model(Number(input.base.replace(/,/g, '')), Number(input.steps),
      Number(input.maxDelay.replace(/,/g, '')), Number(input.uptime.replace(/,/g, '')),
      Number(input.burst.replace(/,/g, '')),
      input.interval === 'infinity' ? Infinity : Number(input.interval.replace(/,/g, '')));
    assert.equal(result.big, expect.big, testCase.name + ' - model headline');
    assert.deepEqual(Array.from(result.rows), expect.rows, testCase.name + ' - model rows');
  } else if (testCase.kind === 'validation') {
    assert.throws(() => run(input), (error) => {
      assert.equal(error.message, testCase.expected.expectedError, testCase.name);
      if (testCase.expected.expectedField) assert.equal(error.field, testCase.expected.expectedField, testCase.name + ' - field');
      return true;
    }, testCase.name);
  } else {
    throw new Error('unknown case kind: ' + testCase.kind);
  }
  replayed += 1;
}
assert.equal(replayed, record.testCases.length);

// The example in the markup is the first catalogue case.
const first = record.testCases[0].input;
for (const [id, value] of [['in-base', first.base], ['in-steps', first.steps], ['in-maxDelay', first.maxDelay],
  ['in-uptime', first.uptime], ['in-burst', first.burst], ['in-interval', first.interval]]) {
  assert.ok(new RegExp('id="' + id + '"[^>]*value="' + value + '"').test(html), 'example prefills ' + id);
}

// ---- Page contract: shared assets, labelled controls, no storage or network.
const markupIds = new Set([...html.matchAll(/\sid="([^"]+)"/g)].map((match) => match[1]));
const requestedIds = [...html.matchAll(/getElementById\("([^"]+)"\)/g)].map((match) => match[1]);
assert.ok(requestedIds.length >= 8, 'the page looks up its controls');
for (const id of requestedIds) assert.ok(markupIds.has(id), 'script looks up a missing element id: ' + id);
assert.equal([...markupIds].length, new Set(markupIds).size, 'element ids are unique');
for (const id of ['in-base', 'in-steps', 'in-maxDelay', 'in-uptime', 'in-burst', 'in-interval']) {
  assert.ok(new RegExp('<label[^>]*\\bfor="' + id + '"').test(html), 'control has an accessible name: ' + id);
}
assert.ok(/aria-live="polite"/.test(html), 'results are announced');
assert.ok(/role="alert"/.test(html), 'the error line is an alert');
assert.ok(/aria-describedby="help"/.test(html), 'the inputs point at their help note');
assert.ok(/\/assets\/style\.css/.test(html), 'shared stylesheet');
assert.ok(/\/assets\/theme-init\.js/.test(html) && /\/assets\/app\.js/.test(html), 'shared scripts');
assert.ok(/<main>/.test(html) && /<h1>/.test(html), 'landmark and heading');
assert.ok(/min-height:44px/.test(html), 'controls keep a touch-sized target');
assert.ok(/focus-visible/.test(html), 'keyboard focus is visible');
assert.ok(/inputmode="decimal"/.test(html), 'numeric entry opens the number pad on mobile');
assert.ok(!/fetch\s*\(|XMLHttpRequest|localStorage|sessionStorage|indexedDB|sendBeacon|new Function|eval\s*\(/.test(html),
  'no network, storage or dynamic evaluation');
assert.ok(!/https?:\/\//.test(html), 'no external URLs');
assert.ok(!/<img\b|<iframe\b|@import/.test(html), 'no foreign assets');
assert.ok(!/class="back"|&larr;/.test(html), 'the shell owns the back link');
assert.ok(!/[^\x00-\x7F]/.test(html), 'the page source stays ASCII');

console.log('sysdrestart: ' + trials + ' model-checked loops, ' + replayed +
  ' catalog cases, the delay-schedule anchors and the page contract pass');
