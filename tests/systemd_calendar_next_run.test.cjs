/* Regression checks for the systemd calendar core and its catalog cases. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'systemd-calendar-next-run';
const html = fs.readFileSync(path.join(root, `frontend/tools/${slug}/index.html`), 'utf8');
const startMarker = '/* systemd-calendar-core:start */';
const endMarker = '/* systemd-calendar-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'systemd calendar core markers missing');
const core = html.slice(start, end + endMarker.length);
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = SystemdCalendarCore;', sandbox);
const C = sandbox.module.exports;

const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
assert.equal(catalog.tools.length, 2873, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2612, 'public tools');
const matches = catalog.tools.filter((tool) => tool.slug === slug);
assert.equal(matches.length, 1, 'catalog slug must exist exactly once');
const entry = matches[0];

const START = '2026-12-07T07:30:00Z';
const run = (input) => C.build(Object.assign({ timezone: 'utc' }, input));
const stamps = (result) => Array.from(result.elapses, (item) => C.isoLocal(item));
const failure = (input) => {
  try {
    run(input);
  } catch (error) {
    return error.message;
  }
  return null;
};

// --- Independent fixtures: a brute-force Python model of the same grammar. ---
const fixtures = [
  ['Mon..Fri 09:00', ['2026-12-07T09:00:00', '2026-12-08T09:00:00', '2026-12-09T09:00:00', '2026-12-10T09:00:00', '2026-12-11T09:00:00']],
  ['hourly', ['2026-12-07T08:00:00', '2026-12-07T09:00:00', '2026-12-07T10:00:00', '2026-12-07T11:00:00', '2026-12-07T12:00:00']],
  ['daily', ['2026-12-08T00:00:00', '2026-12-09T00:00:00', '2026-12-10T00:00:00', '2026-12-11T00:00:00', '2026-12-12T00:00:00']],
  ['weekly', ['2026-12-14T00:00:00', '2026-12-21T00:00:00', '2026-12-28T00:00:00', '2027-01-04T00:00:00', '2027-01-11T00:00:00']],
  ['monthly', ['2027-01-01T00:00:00', '2027-02-01T00:00:00', '2027-03-01T00:00:00', '2027-04-01T00:00:00', '2027-05-01T00:00:00']],
  ['*-*~1 03:00', ['2026-12-31T03:00:00', '2027-01-31T03:00:00', '2027-02-28T03:00:00', '2027-03-31T03:00:00', '2027-04-30T03:00:00']],
  ['*:0/15', ['2026-12-07T07:45:00', '2026-12-07T08:00:00', '2026-12-07T08:15:00', '2026-12-07T08:30:00', '2026-12-07T08:45:00']],
  ['*-02-29 00:00', ['2028-02-29T00:00:00', '2032-02-29T00:00:00', '2036-02-29T00:00:00', '2040-02-29T00:00:00', '2044-02-29T00:00:00']],
  ['Mon *-05~07/1', ['2027-05-31T00:00:00', '2028-05-29T00:00:00', '2029-05-28T00:00:00', '2030-05-27T00:00:00', '2031-05-26T00:00:00']],
  ['2026..2030-*-* 00:00', ['2026-12-08T00:00:00', '2026-12-09T00:00:00', '2026-12-10T00:00:00', '2026-12-11T00:00:00', '2026-12-12T00:00:00']],
  ['12:00', ['2026-12-07T12:00:00', '2026-12-08T12:00:00', '2026-12-09T12:00:00', '2026-12-10T12:00:00', '2026-12-11T12:00:00']],
  ['*-*-31 00:00', ['2026-12-31T00:00:00', '2027-01-31T00:00:00', '2027-03-31T00:00:00', '2027-05-31T00:00:00', '2027-07-31T00:00:00']],
  ['*-*-1,15 02:30', ['2026-12-15T02:30:00', '2027-01-01T02:30:00', '2027-01-15T02:30:00', '2027-02-01T02:30:00', '2027-02-15T02:30:00']],
  ['semi-annually', ['2027-01-01T00:00:00', '2027-07-01T00:00:00', '2028-01-01T00:00:00', '2028-07-01T00:00:00', '2029-01-01T00:00:00']],
  ['*-*-* 23:59:59', ['2026-12-07T23:59:59', '2026-12-08T23:59:59', '2026-12-09T23:59:59', '2026-12-10T23:59:59', '2026-12-11T23:59:59']],
  ['*-*~3/2', ['2026-12-29T00:00:00', '2026-12-31T00:00:00', '2027-01-29T00:00:00', '2027-01-31T00:00:00', '2027-02-26T00:00:00']],
  ['*-1..12/3-1 04:00', ['2027-01-01T04:00:00', '2027-04-01T04:00:00', '2027-07-01T04:00:00', '2027-10-01T04:00:00', '2028-01-01T04:00:00']],
];
for (const [expression, expected] of fixtures) {
  assert.deepEqual(stamps(run({ expression, start: START })), expected, `fixture ${expression}`);
}

// An impossible date resolves to no run at all rather than an error.
const never = run({ expression: '*-02-30 00:00', start: START });
assert.equal(never.rows.length, 0, 'February 30 must never fire');
assert.equal(never.matchCount, 0);
assert.ok(never.summary.includes('No run matches'), 'the never summary must say so');
assert.ok(never.warnings.some((line) => line.includes('never matches')), 'the never warning must show');

// The UTC suffix pins the zone even when the selector says local.
const suffixed = C.build({ expression: 'Mon 04:00 UTC', timezone: 'local', start: START });
assert.equal(suffixed.mode, 'utc', 'a UTC suffix must win over the selector');
assert.equal(stamps(suffixed)[0], '2026-12-14T04:00:00');

// Runs-per-day and its warning follow the time sets.
assert.equal(run({ expression: '*:0/15', start: START }).perDay, 96);
assert.ok(run({ expression: '*:0/15', start: START }).warnings.some((line) => line.includes('96 times')));
assert.equal(run({ expression: 'minutely', start: START }).perDay, 1440);
assert.ok(run({ expression: 'minutely', start: START }).warnings.some((line) => line.includes('1440 times')));
assert.equal(run({ expression: 'daily', start: START }).perDay, 1);

// Date-shape warnings only appear when the shape warrants them.
assert.ok(run({ expression: '*-*-31 00:00', start: START }).warnings.some((line) => line.includes('Days 29 to 31')));
assert.ok(run({ expression: '*-*~1 03:00', start: START }).warnings.some((line) => line.includes('counted back from the end')));
assert.equal(run({ expression: 'Mon..Fri 09:00', start: START }).warnings.length, 0);

// --- Structural sweep: every reported run must satisfy the parsed expression. ---
const parsedMatches = (parsed, item) => {
  const length = C.daysInMonth(item.year, item.month);
  if (!parsed.date.year.includes(item.year) || !parsed.date.month.includes(item.month)) return false;
  if (parsed.date.day.mode === 'end') {
    if (!parsed.date.day.values.includes(length - item.day + 1)) return false;
  } else if (!parsed.date.day.values.includes(item.day) || item.day > length) {
    return false;
  }
  if (parsed.weekdays && !parsed.weekdays.includes(C.weekdayOf(item.year, item.month, item.day))) return false;
  return parsed.time.hour.includes(item.hour)
    && parsed.time.minute.includes(item.minute)
    && parsed.time.second.includes(item.second);
};
let swept = 0;
const dates = ['*-*-*', '*-*-1,15', '*-01,07-01', '*-*~1', '2027-*-*', '*-02~3'];
const times = ['00:00:00', '06:30', '23:59:59', '*:0/30', '8..18/2:00:00'];
const weeks = [null, 'Mon..Fri', 'Sat,Sun'];
for (const date of dates) {
  for (const time of times) {
    for (const week of weeks) {
      const expression = `${week ? `${week} ` : ''}${date} ${time}`;
      const parsed = C.parse(expression);
      const result = run({ expression, start: START });
      assert.equal(result.rows.length, 5, `sweep ${expression} must yield five runs`);
      let previous = new Date(START).getTime();
      for (const item of result.elapses) {
        assert.ok(item.date.getTime() > previous, `sweep ${expression} must increase`);
        assert.ok(parsedMatches(parsed, item), `sweep ${expression} run ${C.stamp(item)} must match the expression`);
        previous = item.date.getTime();
      }
      for (let index = 0; index < result.rows.length; index += 1) {
        const item = result.elapses[index];
        assert.equal(result.rows[index].waitText, C.gapText(item.date.getTime() - new Date(START).getTime()),
          `sweep ${expression} wait text`);
        if (index > 0) {
          assert.equal(result.rows[index].sinceText,
            C.gapText(item.date.getTime() - result.elapses[index - 1].date.getTime()),
            `sweep ${expression} gap text`);
        }
      }
      swept += 1;
    }
  }
}
assert.ok(swept >= 90, `sweep too small: ${swept}`);

// --- Catalog case replay. ---
assert.ok(Array.isArray(entry.testCases) && entry.testCases.length > 0, 'catalog cases missing');
let golden = 0;
let boundary = 0;
let validation = 0;
for (const testCase of entry.testCases) {
  if (testCase.kind === 'validation') {
    validation += 1;
    const message = failure(testCase.input);
    assert.ok(message !== null, `${testCase.name}: expected a refusal`);
    assert.equal(message, testCase.expectedError, `${testCase.name}: wrong message`);
    continue;
  }
  if (testCase.kind === 'golden') golden += 1;
  else if (testCase.kind === 'boundary') boundary += 1;
  else assert.fail(`${testCase.name}: unknown kind ${testCase.kind}`);
  const result = run(testCase.input);
  assert.equal(result.rows.length, testCase.expected.count, `${testCase.name}: run count`);
  assert.equal(result.perDay, testCase.expected.perDay, `${testCase.name}: runs per day`);
  assert.equal(result.rows.length ? result.rows[0].iso : null, testCase.expected.next, `${testCase.name}: next run`);
}
assert.equal(golden, 7);
assert.equal(boundary, 9);
assert.equal(validation, 11);
assert.equal(entry.testCases.length, 27);

// --- Static offline, accessibility and DOM-wiring contract. ---
assert.ok(!/fetch\(|XMLHttpRequest|localStorage|sessionStorage|indexedDB|navigator\.clipboard/.test(html), 'no network or storage');
assert.ok(!/<script[^>]+src="https?:/i.test(html), 'no remote scripts');
assert.ok(!/<link[^>]+href="https?:/i.test(html), 'no remote styles');
assert.ok(!/\son[a-z]+\s*=/i.test(html), 'no inline event handlers');
assert.ok(!/\beval\(|new Function/.test(html), 'no dynamic code evaluation');
assert.ok(!/document\.|window\./.test(core), 'the core stays free of DOM access');
assert.ok(html.includes('<form id="cal-form"'), 'form missing');
assert.ok(html.includes('aria-live="polite"'), 'live result missing');
assert.ok(html.includes('role="status"'), 'status role missing');
assert.ok(html.includes('@media(max-width:640px)'), 'mobile breakpoint missing');
assert.ok(html.includes('@media(max-width:560px)'), 'stacked table breakpoint missing');
assert.ok(html.includes('min-height:44px'), '44 px controls required');
for (const id of ['in-expression', 'in-timezone']) {
  assert.ok(html.includes(`id="${id}"`), `control ${id} missing`);
  assert.ok(html.includes(`for="${id}"`), `label ${id} missing`);
}
for (const id of ['preset-hourly', 'preset-weekdays', 'preset-lastday', 'preset-quarter', 'btn-calc', 'btn-reset']) {
  assert.ok(html.includes(`id="${id}"`), `button ${id} missing`);
}
const ids = Array.from(html.matchAll(/\sid="([^"]+)"/g), (match) => match[1]);
assert.equal(new Set(ids).size, ids.length, 'duplicate HTML id');
for (const match of html.matchAll(/getElementById\('([^']+)'\)/g)) {
  assert.ok(ids.includes(match[1]), `script references missing id ${match[1]}`);
}
assert.ok(html.includes('src="/assets/theme-init.js"'), 'theme bootstrap missing');
assert.ok(html.includes('href="/assets/style.css"'), 'shared stylesheet missing');
assert.ok(html.includes('src="/assets/tools.js"') && html.includes('src="/assets/app.js"'), 'shared scripts missing');
assert.ok(html.includes('id="in-expression" type="text" value="Mon..Fri 09:00"'), 'the form must open on the shared defaults');

// --- Catalog record contract. ---
assert.equal(entry.name, 'systemd OnCalendar Next Run Calculator');
assert.equal(entry.category, 'System');
assert.equal(entry.subcategory, 'Planning');
assert.equal(entry.risk, 'low');
assert.equal(entry.maturity, 'draft');
assert.equal(entry.reviewedAt, null);
assert.equal(entry.listed, true);
assert.equal(entry.sources.length, 3);
for (const source of entry.sources) assert.match(source.url, /^https:\/\/www\.freedesktop\.org\/software\/systemd\/man\//);
assert.ok(entry.method.includes('*-*~1') && entry.method.includes('18,250'), 'method must name the ~ form and the search bound');
assert.equal(new Set(entry.tags).size, entry.tags.length, 'duplicate tags');
assert.equal(new Set(entry.aliases).size, entry.aliases.length, 'duplicate aliases');
for (const value of [entry.slug, entry.name]) {
  const key = value.toLowerCase();
  const clash = catalog.tools.filter((tool) => tool.slug !== slug
    && (tool.slug.toLowerCase() === key || tool.name.toLowerCase() === key));
  assert.equal(clash.length, 0, `${value} clashes with ${clash.map((tool) => tool.slug).join(', ')}`);
}
const owners = new Map();
for (const tool of catalog.tools) {
  for (const alias of tool.aliases || []) {
    const key = alias.toLowerCase();
    if (!owners.has(key)) owners.set(key, new Set());
    owners.get(key).add(tool.slug);
  }
}
for (const alias of entry.aliases) {
  assert.deepEqual([...owners.get(alias.toLowerCase())], [slug], `alias ${alias} must belong only to ${slug}`);
}
const pageDirs = fs.readdirSync(path.join(root, 'frontend', 'tools'), { withFileTypes: true })
  .filter((item) => item.isDirectory()).length;
assert.equal(catalog.tools.filter((tool) => tool.listed !== false).length, pageDirs);

console.log(`systemd calendar: ${fixtures.length} fixtures, ${swept} sweep expressions, ${golden} golden, ${boundary} boundary, ${validation} validation checks passed`);
