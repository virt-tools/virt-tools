/* Regression checks for the dmesg timestamp core, its catalog cases and the
   page's offline, no-storage contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'dmesg-timestamp-decoder';
const file = path.join(root, 'frontend/tools', slug, 'index.html');
const html = fs.readFileSync(file, 'utf8');
const start = html.indexOf('/* dmesg-timestamp-core:start */');
const end = html.indexOf('/* dmesg-timestamp-core:end */');
assert.ok(start > -1 && end > start, 'dmesg timestamp core markers missing');
const core = html.slice(start, end);
const C = vm.runInThisContext('(function(){\n' + core + '\nreturn DmesgTimestampCore;\n})')();

const MICRO = 1000000;
const STAMP = /^(\d{4})-(\d{2})-(\d{2}) (\d{2}):(\d{2}):(\d{2})\.(\d{6}) (UTC|[+-]\d{2}:\d{2})$/;

function run(input) {
  return C.decode(input);
}

function failure(input) {
  try {
    run(input);
  } catch (error) {
    return error.message;
  }
  return null;
}

// Documented surface.
assert.equal(C.MICRO, MICRO);
assert.equal(C.BOOT_MIN, 1);
assert.equal(C.BOOT_MAX, 4102444800);
assert.equal(C.MAX_LINES, 2000);
assert.deepEqual(Array.from(C.LEVELS), ['emerg', 'alert', 'crit', 'err', 'warning', 'notice', 'info', 'debug']);
assert.equal(C.FACILITIES.length, 24);
assert.equal(C.FACILITIES[0], 'kern');
assert.equal(C.FACILITIES[23], 'local7');
assert.equal(C.levelName(6), 'kern:info');
assert.equal(C.levelName(3), 'kern:err');
assert.equal(C.levelName(30), 'daemon:info');
assert.equal(C.levelName(null), '');
assert.deepEqual(C.parseStamp('   12.345678 '), { kind: 'absolute', micros: 12345678 });
assert.deepEqual(C.parseStamp('<    +0.000123>'), { kind: 'delta', micros: 123 });
assert.deepEqual(C.parseStamp('  12.345678 <    0.500000 >'), { kind: 'absolute', micros: 12345678, delta: 500000 });
assert.equal(C.parseStamp('[drm]'), null);
assert.equal(C.parseStamp(''), null);
assert.equal(C.uptimeText(47000004), '47.000004');
assert.equal(C.offsetLabel(345), '+05:45');
assert.equal(C.offsetLabel(-480), '-08:00');
assert.match(C.MESSAGES.uptimeRange, /Line \{line\} claims a kernel uptime of \{seconds\} s/);
assert.equal(C.fill('line {line}: {seconds}', { line: 4, seconds: '2.0' }), 'line 4: 2.0');

// The sample log at UTC.
const sample = [
  '[    0.000000] Linux version 6.12.0',
  '[    0.004512] BIOS-provided physical RAM map:',
  '[   12.345678] e1000e: NIC Link is Up',
  '[   47.100004] audit: type=1400',
].join('\n');
const base = run({ bootEpoch: '1765862400', offsetMinutes: '0', text: sample });
assert.equal(base.count, 4);
assert.equal(base.timed, 4);
assert.equal(base.untimed, 0);
assert.equal(base.bootUtc, '2025-12-16 05:20:00.000000 UTC');
assert.equal(base.bootLocal, '2025-12-16 05:20:00.000000 +00:00');
assert.equal(base.firstUtc, '2025-12-16 05:20:00.000000 UTC');
assert.equal(base.lastUtc, '2025-12-16 05:20:47.100004 UTC');
assert.equal(base.firstUptime, 0);
assert.equal(base.lastUptime, 47.100004);
assert.equal(base.span, 47.100004);
assert.equal(base.rows[2].uptimeText, '12.345678');
assert.equal(base.rows[2].utc, '2025-12-16 05:20:12.345678 UTC');
assert.equal(base.rows[2].gapText, '12.341166');
assert.equal(base.rows[3].message, 'audit: type=1400');
assert.equal(base.rows[0].gap, null);
assert.deepEqual(Array.from(base.warnings), []);

// A raw log carries the syslog priority in front of the bracket.
const raw = run({ bootEpoch: '1765862400', offsetMinutes: '0', text: '<6>[    0.000000] Linux version 6.12.0\n<3>[   18.500000] EXT4-fs error' });
assert.equal(raw.rows[0].level, 'kern:info');
assert.equal(raw.rows[1].level, 'kern:err');
assert.equal(raw.rows[1].priority, 3);
assert.equal(raw.rows[1].utc, '2025-12-16 05:20:18.500000 UTC');

// Delta-only brackets accumulate; --show-delta keeps the absolute value.
const deltas = run({ bootEpoch: '1765862400', offsetMinutes: '0', text: '[<  0.000000>] start\n[<  0.004512>] second\n[<  1.280403>] third' });
assert.equal(deltas.count, 3);
assert.equal(deltas.lastUptime, 1.284915);
assert.equal(deltas.rows[2].kind, 'delta');
assert.equal(deltas.rows[2].uptimeText, '1.284915');
const shown = run({ bootEpoch: '1765862400', offsetMinutes: '0', text: '[   12.345678 <   12.345678>] line' });
assert.equal(shown.rows[0].uptimeText, '12.345678');
assert.equal(shown.rows[0].gap, null);

// Untimed lines and message brackets stay in the table but out of the mapping.
const mixed = run({
  bootEpoch: '1765862400', offsetMinutes: '-480',
  text: 'dmesg: read kernel buffer failed\n\n[    5.000000] first\n[drm] not a timestamp\n[    6.000000] second',
});
assert.equal(mixed.count, 4);
assert.equal(mixed.timed, 2);
assert.equal(mixed.untimed, 2);
assert.equal(mixed.rows[0].uptime, null);
assert.equal(mixed.rows[0].utc, '');
assert.equal(mixed.rows[2].message, '[drm] not a timestamp');
assert.equal(mixed.rows[2].uptime, null);
assert.equal(mixed.rows[1].local, '2025-12-15 21:20:05.000000 -08:00');
assert.match(mixed.warnings[0], /^2 line\(s\) carry no kernel timestamp/);

// Microseconds carry across second, minute and year boundaries.
const carry = run({ bootEpoch: '1798761597', offsetMinutes: '0', text: '[    1.999999] before\n[    3.000001] after' });
assert.equal(carry.rows[0].utc, '2026-12-31 23:59:58.999999 UTC');
assert.equal(carry.rows[0].gapText, '');
assert.equal(carry.rows[1].utc, '2027-01-01 00:00:00.000001 UTC');
assert.equal(carry.rows[1].gapText, '1.000002');

// A boot in the future is called out when the caller supplies now.
const future = run({ bootEpoch: '1765862400', offsetMinutes: '0', text: '[    1.000000] x', now: 1765000000000 });
assert.ok(future.warnings.some((warning) => /in the future/.test(warning)), 'future warning');
const past = run({ bootEpoch: '1765862400', offsetMinutes: '0', text: '[    1.000000] x', now: 1765862401000 });
assert.ok(!past.warnings.some((warning) => /in the future/.test(warning)), 'no future warning');

// Refusals.
const line = '[    1.000000] x';
assert.equal(failure({ bootEpoch: '', text: line }), 'Enter the boot time in epoch seconds.');
assert.equal(failure({ bootEpoch: '   ', text: line }), 'Enter the boot time in epoch seconds.');
assert.equal(failure({ bootEpoch: '1765862400.5', text: line }), 'Boot time must be a whole number of epoch seconds.');
assert.equal(failure({ bootEpoch: '1.7e9', text: line }), 'Boot time must be a whole number of epoch seconds.');
assert.equal(failure({ bootEpoch: '-5', text: line }), 'Boot time must be a whole number of epoch seconds.');
assert.equal(failure({ bootEpoch: '0', text: line }), 'Boot time must be between 1 and 4102444800 epoch seconds (1970 to 2100).');
assert.equal(failure({ bootEpoch: '4102444801', text: line }), 'Boot time must be between 1 and 4102444800 epoch seconds (1970 to 2100).');
assert.equal(failure({ bootEpoch: '1765862400', text: '' }), 'Paste at least one line of dmesg output.');
assert.equal(failure({ bootEpoch: '1765862400', text: '  \n\n\t\n' }), 'Paste at least one line of dmesg output.');
assert.equal(failure({ bootEpoch: '1765862400', text: '[ 3153600001.000000] too late' }),
  'Line 1 claims a kernel uptime of 3153600001.000000 s, which is longer than the 100 years this page accepts; check that the capture is dmesg output.');
const many = new Array(2001).fill('[    1.000000] x').join('\n');
assert.equal(failure({ bootEpoch: '1765862400', text: many }),
  'Paste at most 2000 lines at once; split the capture into smaller batches.');
assert.ok(run({ bootEpoch: '1765862400', text: new Array(2000).fill('[    1.000000] x').join('\n') }).count === 2000, '2000 lines accepted');

// Independent oracle: derive the instant from the parsed microsecond values and
// format it with Date.UTC and explicit padding, then compare field by field.
function oracleStamp(epochMicros, offsetMinutes) {
  const total = epochMicros + offsetMinutes * 60 * MICRO;
  const seconds = Math.floor(total / MICRO);
  const micros = total - seconds * MICRO;
  const shifted = new Date(seconds * 1000);
  const pad = (value, width) => String(value).padStart(width, '0');
  const label = (offsetMinutes < 0 ? '-' : '+')
    + pad(Math.floor(Math.abs(offsetMinutes) / 60), 2) + ':' + pad(Math.abs(offsetMinutes) % 60, 2);
  return {
    seconds,
    micros,
    text: shifted.getUTCFullYear() + '-' + pad(shifted.getUTCMonth() + 1, 2) + '-' + pad(shifted.getUTCDate(), 2)
      + ' ' + pad(shifted.getUTCHours(), 2) + ':' + pad(shifted.getUTCMinutes(), 2) + ':' + pad(shifted.getUTCSeconds(), 2)
      + '.' + pad(micros, 6),
    label,
  };
}

function parseCoreStamp(text) {
  const match = STAMP.exec(text);
  assert.ok(match, 'stamp shape: ' + JSON.stringify(text));
  return {
    year: Number(match[1]), month: Number(match[2]), day: Number(match[3]),
    hour: Number(match[4]), minute: Number(match[5]), second: Number(match[6]),
    micros: Number(match[7]), zone: match[8],
  };
}

const boots = ['1', '1765862400', '1798761598', '4102444700'];
const uptimes = ['0.000000', '0.000001', '59.999999', '3599.999999', '86399.999999', '12345.678901'];
const offsets = ['0', '345', '-480', '840', '-840', '300'];
let checked = 0;
for (const boot of boots) {
  for (const uptime of uptimes) {
    for (const offset of offsets) {
      const result = run({ bootEpoch: boot, offsetMinutes: offset, text: '[  ' + uptime + '] message' });
      const bootMicros = Number(boot) * MICRO;
      const uptimeMicros = Math.round(Number(uptime) * MICRO);
      const instant = bootMicros + uptimeMicros;
      const utc = oracleStamp(instant, 0);
      const local = oracleStamp(instant, Number(offset));
      assert.equal(result.rows[0].utc, utc.text + ' UTC', 'utc ' + boot + '/' + uptime);
      assert.equal(result.rows[0].local, local.text + ' ' + local.label, 'local ' + boot + '/' + uptime + '/' + offset);
      assert.equal(result.offset, local.label, 'offset label ' + offset);
      assert.equal(result.lastUptime, Number(uptime), 'uptime ' + uptime);

      // The printed string parses back to the same second.
      const parsed = parseCoreStamp(result.rows[0].utc);
      assert.equal(parsed.micros, utc.micros, 'micros survive formatting ' + uptime);
      assert.equal(Date.UTC(parsed.year, parsed.month - 1, parsed.day, parsed.hour, parsed.minute, parsed.second,
        Math.floor(parsed.micros / 1000)), Math.floor(instant / 1000), 'instant round-trip ' + boot + '/' + uptime);
      checked += 1;
    }
  }
}

// Gaps add up to the span, and the local clock is the UTC clock plus the offset.
const grid = ['0.000000', '0.250000', '1.500000', '61.750000', '3600.999999'];
const text = grid.map((value) => '[ ' + value + '] m').join('\n');
const walked = run({ bootEpoch: '1765862400', offsetMinutes: '90', text });
let sum = 0;
for (let index = 0; index < walked.rows.length; index += 1) {
  const row = walked.rows[index];
  if (index === 0) assert.equal(row.gap, null, 'first line has no previous message');
  else {
    sum += row.gap;
    assert.ok(Math.abs(row.gap - (row.uptime - walked.rows[index - 1].uptime)) < 1e-9, 'gap is the difference');
  }
  const utc = parseCoreStamp(row.utc);
  const local = parseCoreStamp(row.local);
  assert.equal(local.hour, (utc.hour + 1) % 24, 'local hour is UTC plus ninety minutes');
  assert.equal(local.minute, (utc.minute + 30) % 60, 'local minute is UTC plus ninety minutes');
  assert.equal(local.zone, '+01:30', 'local zone label');
}
assert.ok(Math.abs(sum - walked.span) < 1e-9, 'gaps sum to the span');

// Catalog cases ship with the page and must agree with the core.
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const entry = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(entry, 'catalog entry missing');
assert.equal(entry.category, 'System');
assert.equal(entry.subcategory, 'Conversion');
assert.equal(entry.risk, 'low');
assert.equal(entry.maturity, 'draft');
assert.equal(entry.listed, true);
assert.ok(entry.sources.length >= 2, 'expected at least two sources');
for (const source of entry.sources) assert.match(source.url, /^https:\/\/man7\.org\//, 'source url: ' + source.url);
assert.ok(entry.testCases.length >= 12, 'expected at least twelve catalog cases');
const kinds = new Set(entry.testCases.map((testCase) => testCase.kind));
for (const kind of ['golden', 'boundary', 'validation']) assert.ok(kinds.has(kind), 'missing ' + kind + ' case');
for (const testCase of entry.testCases) {
  if (testCase.kind === 'validation') {
    assert.equal(failure(testCase.input), testCase.expectedError, testCase.name);
  } else {
    const result = run(testCase.input);
    for (const [key, value] of Object.entries(testCase.expected)) {
      if (typeof value === 'number') {
        assert.ok(Math.abs(result[key] - value) < 1e-6, testCase.name + ' ' + key + ': ' + result[key] + ' vs ' + value);
      } else {
        assert.equal(result[key], value, testCase.name + ' ' + key);
      }
    }
    for (const key of ['bootEpoch', 'count', 'timed', 'untimed', 'firstUptime', 'lastUptime', 'span', 'bootUtc', 'bootLocal', 'firstUtc', 'lastUtc', 'offset']) {
      assert.ok(key in testCase.expected, testCase.name + ' is missing ' + key);
    }
  }
}

// The page stays self-contained and offline.
assert.ok(!/fetch\(|XMLHttpRequest|localStorage|sessionStorage|indexedDB/.test(html), 'page must not use the network or storage');
assert.ok(!/<script[^>]+src="https?:/i.test(html), 'page must not load remote scripts');
assert.ok(!/<link[^>]+href="https?:/i.test(html), 'page must not load remote styles');
assert.ok(html.includes('<form id="dmesg-form"'), 'page form missing');
assert.ok(html.includes('aria-live="polite"'), 'result region must be announced');
assert.ok(html.includes('role="alert"'), 'error region must be announced');
for (const id of ['boot', 'text', 'err', 'out', 'warn', 'rows']) {
  assert.ok(html.includes('id="' + id + '"'), 'control ' + id + ' missing');
}
assert.ok(!/\son[a-z]+\s*=/i.test(html), 'page must not use inline event handlers');
assert.ok(html.includes('DmesgTimestampCore.decode'), 'page must decode through the core');

console.log('dmesg timestamp decoder: ' + entry.testCases.length + ' catalog cases, '
  + checked + ' oracle rows and the invariants passed');
