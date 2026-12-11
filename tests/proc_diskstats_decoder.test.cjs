/* /proc/diskstats I/O decoding: the kernel field order and the two-sample
   difference, an exact-rational reference for every rate, rounding ties, the
   in-progress gauge, skipped and zero devices, the catalog replay and the page
   contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'proc-diskstats-decoder';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* diskstats-core:start */';
const endMarker = '/* diskstats-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(core), 'the core stays free of DOM access');
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = DiskstatsCore;', sandbox);
const C = sandbox.module.exports;

const plain = (value) => JSON.parse(JSON.stringify(value));
const run = (text, interval) => plain(C.decode(text, interval));
const failure = (text, interval) => {
  try { run(text, interval); } catch (error) { return error.message; }
  return null;
};

// ---- An independent model: exact BigInt rationals, half-up rounding.
const intervalFraction = (text) => {
  const raw = String(text).trim().replace(',', '.');
  const match = /^([0-9]*)(?:\.([0-9]+))?$/.exec(raw);
  if (!match || (!match[1] && !match[2])) return null;
  const whole = match[1] || '0';
  const fraction = match[2] || '';
  return { num: BigInt(whole + fraction), den: 10n ** BigInt(fraction.length) };
};
const tenth = (digits) => 10n ** BigInt(digits);
const rnd = (num, den, digits) => {
  if (den === 0n) return null;
  const scaled = 2n * num * tenth(digits) + den;
  return Number(scaled / (2n * den)) / Number(tenth(digits));
};
const refRow = (delta, iv) => {
  const { num, den } = iv;
  const reads = delta[0], writes = delta[4];
  const readBytes = delta[2] * 512n;
  const writeBytes = delta[6] * 512n;
  const readMiB = rnd(readBytes * den, num * 1048576n, 2);
  const writeMiB = rnd(writeBytes * den, num * 1048576n, 2);
  return {
    readOps: rnd(reads * den, num, 2),
    writeOps: rnd(writes * den, num, 2),
    totalOps: rnd((reads + writes) * den, num, 2),
    readMiBps: readMiB,
    writeMiBps: writeMiB,
    totalMiBps: rnd((readBytes + writeBytes) * den, num * 1048576n, 2),
    readAvgKiB: reads > 0n ? rnd(readBytes, reads * 1024n, 1) : null,
    writeAvgKiB: writes > 0n ? rnd(writeBytes, writes * 1024n, 1) : null,
    readWaitMs: reads > 0n ? rnd(delta[3], reads, 2) : null,
    writeWaitMs: writes > 0n ? rnd(delta[7], writes, 2) : null,
    utilPercent: rnd(delta[9] * den * 100n, num * 1000n, 1),
    avgQueue: rnd(delta[10] * den, num * 1000n, 2),
    inProgress: delta[8],
  };
};
const refDecode = (text, intervalText) => {
  const iv = intervalFraction(intervalText);
  const samples = [];
  let current = null;
  for (const line of String(text).split(/\r?\n/)) {
    const tokens = line.trim().split(/\s+/).filter(Boolean);
    if (!tokens.length || /^#/.test(tokens[0])) continue;
    if (!/^[0-9]+$/.test(tokens[0]) || !/^[0-9]+$/.test(tokens[1] || '')) continue;
    const name = tokens[2];
    if (!/^[A-Za-z0-9._:-]+$/.test(name)) continue;
    const values = tokens.slice(3).map((token) => BigInt(token));
    if (!current || Object.prototype.hasOwnProperty.call(current, name)) {
      current = Object.create(null);
      samples.push(current);
    }
    current[name] = values;
  }
  const [first, second] = samples;
  const rows = new Map();
  const summed = new Array(17).fill(0n);
  const width = Object.values(first)[0].length;
  if (width > 17) throw new Error('debug width ' + width + ' samples ' + samples.length);
  for (const name of Object.keys(first)) {
    const one = first[name];
    const two = second[name];
    if (!two) continue;
    const delta = [];
    for (let at = 0; at < width; at += 1) {
      delta.push(at === 8 ? two[at] : two[at] - one[at]);
      if (at !== 8) summed[at] += delta[at];
    }
    rows.set(name, refRow(delta, iv));
  }
  return { rows, aggregate: refRow(summed, iv) };
};
const KEYS = ['readOps', 'writeOps', 'totalOps', 'readMiBps', 'writeMiBps', 'totalMiBps',
  'readAvgKiB', 'writeAvgKiB', 'readWaitMs', 'writeWaitMs', 'utilPercent', 'avgQueue'];

// ---- Exported surface.
assert.equal(C.SECTOR_BYTES, 512);
assert.equal(C.GAUGE, 8);
assert.equal(C.FIELDS.length, 17);
assert.equal(C.FIELDS[0], 'reads completed');
assert.equal(C.FIELDS[8], 'I/Os in progress');
assert.equal(C.FIELDS[16], 'milliseconds flushing');
assert.equal(C.DEFAULT_DUMP.split('\n').length, 4, 'the example carries two samples of two devices');

// ---- The default two-device example.
const sample = run(C.DEFAULT_DUMP, '2');
const refSample = refDecode(C.DEFAULT_DUMP, '2');
assert.equal(sample.deviceCount, 2);
assert.equal(sample.skippedDevices, 0);
assert.equal(sample.headline, '29.32 MiB/s across 2 devices');
assert.equal(sample.subline, '2.00 s window: 1000.00 read and 300.00 write IOPS, sda busiest at 90.0 % util');
assert.equal(sample.maxUtilPercent, 90);
assert.equal(sample.rows[0].device, 'sda');
assert.equal(sample.rows[0].readAvgKiB, 8);
assert.equal(sample.rows[0].writeAvgKiB, 15);
assert.equal(sample.rows[0].readWaitMs, 2);
assert.equal(sample.rows[0].writeWaitMs, 2.5);
assert.equal(sample.rows[0].utilPercent, 90);
assert.equal(sample.rows[0].avgQueue, 1.1);
assert.equal(sample.rows[0].inProgress, 2, 'the gauge is read from the second sample');
assert.equal(sample.rows[0].discardOps, 10);
assert.equal(sample.rows[0].flushOps, 50);
for (const key of KEYS) {
  assert.equal(sample.aggregate[key], refSample.aggregate[key], 'aggregate ' + key);
  for (const row of sample.rows) {
    assert.equal(row[key], refSample.rows.get(row.device)[key], row.device + ' ' + key);
  }
}
assert.ok(sample.noteText.includes('512-byte units'), 'the sector unit is stated');
assert.ok(sample.noteText.includes('exceed 100 percent'), 'the all-devices utilization note is present');

// ---- Rounding ties go up: 24,000 sectors in one second is 11.71875 MiB, the sum is 15.625.
const tie = run('8 0 sda 10000 200 500000 3000 4000 50 200000 1000 0 1000 1500\n'
  + '8 0 sda 11500 210 524000 6000 4500 60 208000 2000 0 2000 3000', '1');
assert.equal(tie.readMiBps, 11.72);
assert.equal(tie.writeMiBps, 3.91);
assert.equal(tie.totalMiBps, 15.63, 'an exact half rounds up');
assert.equal(tie.maxUtilPercent, 100);
assert.equal(tie.totalAvgQueue, 1.5);
assert.equal(tie.rows[0].readAvgKiB, 8);
assert.equal(tie.rows[0].writeAvgKiB, 8);

// ---- The gauge may fall without being a reset; every other counter may not.
const gauge = run('8 0 sda 1000 0 8000 100 500 0 4000 50 7 200 300\n'
  + '8 0 sda 1100 0 8800 150 550 0 4400 80 1 300 420', '2');
assert.equal(gauge.rows[0].inProgress, 1, 'the second sample carries the gauge');
assert.equal(gauge.rows[0].readOps, 50);
assert.equal(failure('8 0 sda 1000 0 8000 100 500 0 4000 50 0 200 300\n'
  + '8 0 sda 900 0 8800 150 550 0 4400 80 0 300 420', '2'),
  "sda's reads completed counter fell from 1000 to 900 between the samples; these counters reset at boot, on device reattach and on overflow, so take both samples from the same boot.");

// ---- Only writes complete: the read averages are not applicable.
const writesOnly = run('259 1 nvme0n1p1 1000 0 8000 100 3000 10 320000 9000 0 9000 12000\n'
  + '259 1 nvme0n1p1 1000 0 8000 100 3200 12 321600 9600 0 9900 13200', '3');
assert.equal(writesOnly.readOps, 0);
assert.equal(writesOnly.writeOps, 66.67);
assert.equal(writesOnly.rows[0].readAvgKiB, null);
assert.equal(writesOnly.rows[0].readWaitMs, null);
assert.equal(writesOnly.rows[0].writeAvgKiB, 4);
assert.equal(writesOnly.rows[0].writeWaitMs, 3);
assert.equal(writesOnly.readMiBps, 0);
assert.equal(writesOnly.noteText.includes('not applicable'), false, 'the notes do not repeat the method text');

// ---- Counter shapes: 11, 15 and 17 counters, and a device that only appears once.
const legacy = run('8 0 sda 10000 200 500000 3000 4000 50 200000 1000 0 1000 1500\n'
  + '8 0 sda 11500 210 524000 6000 4500 60 208000 2000 0 2000 3000', '1');
assert.equal(legacy.rows[0].discardOps, null, 'an eleven-counter line has no discard group');
assert.equal(legacy.rows[0].flushOps, null, 'an eleven-counter line has no flush group');
const skipped = run('8 0 sda 1000 0 8000 100 500 0 4000 50 0 200 300\n'
  + '8 0 sda 1100 0 8800 150 550 0 4400 80 0 300 420\n'
  + '8 16 sdb 4 0 8 1 0 0 0 0 0 1 1', '2');
assert.equal(skipped.deviceCount, 1);
assert.equal(skipped.skippedDevices, 1);
assert.ok(skipped.noteText.includes('1 device line appear in only one sample'), 'the skipped device is reported');
const zeroRow = run('8 0 sda 1000 0 8000 100 500 0 4000 50 0 200 300\n'
  + '8 16 sdb 0 0 0 0 0 0 0 0 0 0 0\n'
  + '8 0 sda 1200 0 9600 200 600 0 4800 100 1 400 600\n'
  + '8 16 sdb 0 0 0 0 0 0 0 0 0 0 0', '2');
assert.equal(zeroRow.deviceCount, 2);
assert.equal(zeroRow.rows[1].readOps, 0);
assert.equal(zeroRow.rows[1].readMiBps, 0);
assert.equal(zeroRow.rows[1].utilPercent, 0);

// ---- The 400-plan rational sweep: every device row and the aggregate.
const intervalChoices = ['0.5', '1', '2', '4', '10', '0.25'];
let state = 20261203n;
const next = (limit) => {
  state = (state * 6364136223846793005n + 1442695040888963407n) % 18446744073709551616n;
  return Number(state % BigInt(limit));
};
const sweep = [];
let sweepRows = 0;
for (let plan = 0; plan < 400; plan += 1) {
  const devices = 1 + next(3);
  const interval = intervalChoices[next(intervalChoices.length)];
  const width = [11, 15, 17][next(3)];
  const lines = [];
  const first = [];
  for (let dev = 0; dev < devices; dev += 1) {
    const base = [];
    for (let at = 0; at < width; at += 1) base.push(1000 + next(900000));
    first.push(base);
    lines.push('8 ' + dev + ' sd' + String.fromCharCode(97 + dev) + ' ' + base.join(' '));
  }
  for (let dev = 0; dev < devices; dev += 1) {
    const row = first[dev].map((value, at) => {
      if (at === 8) return next(8);
      return value + (next(4) === 0 ? 0 : next(5000));
    });
    lines.push('8 ' + dev + ' sd' + String.fromCharCode(97 + dev) + ' ' + row.join(' '));
  }
  const text = lines.join('\n');
  const parsed = refDecode(text, interval);
  if (parsed.rows.size === 0) continue;
  let result;
  try {
    result = run(text, interval);
  } catch (error) {
    if (/No reads or writes completed/.test(error.message)) continue;
    throw error;
  }
  const aggregate = parsed.aggregate;
  for (const key of KEYS) {
    if (result.aggregate[key] !== aggregate[key]) sweep.push(plan + ' aggregate ' + key + ' ' + result.aggregate[key] + ' != ' + aggregate[key]);
    for (const row of result.rows) {
      if (row[key] !== parsed.rows.get(row.device)[key]) {
        sweep.push(plan + ' ' + row.device + ' ' + key + ' ' + row[key] + ' != ' + parsed.rows.get(row.device)[key]);
      }
    }
  }
  sweepRows += result.rows.length;
}
assert.equal(sweep.length, 0, sweep.slice(0, 4).join(' | '));
assert.ok(sweepRows >= 500, 'the sweep covers every row: ' + sweepRows);

// ---- Refusals carry the page's own wording.
assert.equal(failure('', '2'), 'Paste two captures of /proc/diskstats, one taken before the interval and one after it.');
assert.equal(failure('  \n\t\n', '2'), 'Paste two captures of /proc/diskstats, one taken before the interval and one after it.');
assert.equal(failure('8 0 sda 1 0 0 0 0 0 0 0 0 0 0', '2'),
  'Only one sample is present. Paste a second /proc/diskstats capture taken a few seconds later, so every device line appears twice.');
assert.equal(failure('8 0 sda 1 0 0 0 0 0 0 0 0 0 0\n8 0 sda 2 0 0 0 0 0 0 0 0 0 0\n8 0 sda 3 0 0 0 0 0 0 0 0 0 0', '2'),
  'Three or more samples are present. Paste exactly two captures: one before the interval and one after it.');
assert.equal(failure('Device r/s w/s\n8 0 sda 1 0 0 0 0 0 0 0 0 0 0', '2'),
  'Line 1 does not start with the major and minor device numbers; paste the lines of /proc/diskstats as printed.');
assert.equal(failure('8 0 sda 1000 0 8000 100 0 0 0 0 0 0 0x', '2'),
  'Line 1 (sda) has a counter that is not a whole number: "0x".');
assert.equal(failure('8 0 sda ' + Array(12).fill('0').join(' '), '2'),
  'Line 1 (sda) lists 12 counters; /proc/diskstats prints 11, 15 or 17, from reads completed through weighted time plus the discard and flush groups when the kernel reports them.');
assert.equal(failure('8 0 sda! 1 0 0 0 0 0 0 0 0 0 0', '2'),
  'Line 1 has an unexpected device name: "sda!".');
assert.equal(failure('8 0 sda 1 0 0 0 0 0 0 0 0 0 0\n8 0 sda 2 0 0 0 0 0 0 0 0 0 0', ''),
  'Enter the interval between the two samples, in seconds.');
assert.equal(failure('8 0 sda 1 0 0 0 0 0 0 0 0 0 0\n8 0 sda 2 0 0 0 0 0 0 0 0 0 0', 'two'),
  'The interval must be a number of seconds, not "two".');
assert.equal(failure('8 0 sda 1 0 0 0 0 0 0 0 0 0 0\n8 0 sda 2 0 0 0 0 0 0 0 0 0 0', '0'),
  'The interval must be greater than zero seconds.');
assert.equal(failure('8 0 sda 1 0 0 0 0 0 0 0 0 0 0\n8 0 sda 2 0 0 0 0 0 0 0 0 0 0', '0.0001'),
  'The interval must be at least 0.001 s; a shorter window is not a usable sample.');
assert.equal(failure('8 0 sda 1 0 0 0 0 0 0 0 0 0 0\n8 0 sda 2 0 0 0 0 0 0 0 0 0 0', '90000'),
  'The interval must be at most 86400 s, one day.');
assert.equal(failure('8 0 sda 1 0 0 0 0 0 0 0 0 0 0\n8 16 sda 2 0 0 0 0 0 0 0 0 0 0', '2'),
  'sda is 8:0 in the first sample and 8:16 in the second; paste two captures of the same devices.');
assert.equal(failure('8 0 sda 1 0 0 0 0 0 0 0 0 0 0\n8 16 sdb 1 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0', '2'),
  'Line 2 (sdb) lists 17 counters while the other lines list 11; paste lines printed by the same kernel.');
assert.equal(failure('8 0 sda 1 0 0 0 0 0 0 0 0 0 0\n8 0 sda 1 0 0 0 0 0 0 0 0 0 0', '2'),
  'No reads or writes completed between the two samples, so there are no rates to work out; take the second sample after some I/O.');

// ---- Parsing shapes: CRLF, tabs, comments, leading spaces, a comma interval.
for (const pair of [
  ['  8 0 sda\t1000\t0\t8000\t100\t500\t0\t4000\t50\t0\t200\t300', '  8 0 sda\t1100\t0\t8800\t150\t550\t0\t4400\t80\t0\t300\t420'],
  ['# first\n8 0 sda 1000 0 8000 100 500 0 4000 50 0 200 300\n', '8 0 sda 1100 0 8800 150 550 0 4400 80 0 300 420\n'],
]) {
  const shaped = run(pair[0] + '\r\n' + pair[1], '2,5');
  assert.equal(shaped.intervalSeconds, 2.5, 'a comma decimal is accepted');
  assert.equal(shaped.rows[0].readOps, 40);
}

// ---- The catalog record and its cases agree with the core.
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const pageDirs = fs.readdirSync(path.join(root, 'frontend', 'tools'), { withFileTypes: true })
  .filter((entry) => entry.isDirectory()).length;
assert.equal(catalog.tools.filter((tool) => tool.listed !== false).length, pageDirs,
  'every listed tool record has a page');
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record missing');
assert.equal(record.name, 'proc/diskstats I/O Decoder');
assert.equal(record.category, 'System');
assert.equal(record.subcategory, 'Reference');
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.equal(record.listed, true);
assert.equal(record.reviewedAt, null);
assert.ok(record.description.includes('/proc/diskstats'));
assert.ok(record.method.includes('512 bytes'), 'the method names the sector unit');
assert.ok(record.method.includes('half up'), 'the method states the rounding rule');
assert.ok(record.method.includes('browser'), 'the method documents local execution');
assert.ok(record.method.includes('two samples') || record.method.includes('Two samples'), 'the method requires two samples');
assert.equal(record.sources.length, 2);
assert.ok(record.sources.every((source) => /^https:\/\//.test(source.url)));
assert.ok(record.sources.some((source) => source.url.includes('iostats')), 'the kernel field table is cited');
assert.ok(record.sources.some((source) => source.url.includes('proc.5')), 'the man page is cited');
const kinds = (kind) => record.testCases.filter((testCase) => testCase.kind === kind).length;
assert.equal(record.testCases.length, 31, 'catalog case count');
assert.equal(kinds('golden'), 13, 'thirteen golden cases');
assert.equal(kinds('validation'), 18, 'eighteen validation cases');

let checked = 0;
for (const testCase of record.testCases) {
  if (testCase.kind === 'validation') {
    assert.equal(failure(testCase.input.diskstats, testCase.input.interval), testCase.expectedError, testCase.name);
    checked += 1;
    continue;
  }
  const actual = run(testCase.input.diskstats, testCase.input.interval);
  for (const [key, expected] of Object.entries(testCase.expected)) {
    assert.equal(actual[key], expected, testCase.name + ' ' + key);
    checked += 1;
  }
  if (testCase.kind === 'golden') {
    const ref = refDecode(testCase.input.diskstats, testCase.input.interval);
    for (const key of KEYS) {
      assert.equal(actual.aggregate[key], ref.aggregate[key], testCase.name + ' aggregate against the model');
    }
    assert.equal(actual.deviceCount, ref.rows.size, testCase.name + ' device count');
  }
}

// ---- The new record's slug, name and aliases must not collide with any other record.
const keyOwners = new Map();
for (const tool of catalog.tools) {
  for (const key of [tool.slug, tool.name].concat(tool.aliases || [])) {
    const folded = String(key).toLowerCase();
    if (!keyOwners.has(folded)) keyOwners.set(folded, new Set());
    keyOwners.get(folded).add(tool.slug);
  }
}
for (const key of [record.slug, record.name].concat(record.aliases)) {
  assert.deepEqual(Array.from(keyOwners.get(String(key).toLowerCase())), [slug], 'catalog key is unique: ' + key);
}
assert.equal(new Set(record.aliases).size, record.aliases.length, 'aliases are internally unique');
assert.equal(new Set(record.tags).size, record.tags.length, 'tags are internally unique');
for (const tag of ['system', 'linux', 'disk', 'procfs', 'diskstats']) {
  assert.ok(record.tags.includes(tag), 'new tag present: ' + tag);
}
assert.equal(catalog.tools.length, 2892, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2631, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'System').length, 73, 'System count');

// ---- Page contract: shared assets, labelled controls, no storage or network.
const markupIds = [...html.matchAll(/\sid="([^"]+)"/g)].map((match) => match[1]);
assert.equal(new Set(markupIds).size, markupIds.length, 'no duplicate element ids');
const requestedIds = [...html.matchAll(/getElementById\("([^"]+)"\)/g)].map((match) => match[1]);
assert.ok(requestedIds.length >= 8, 'the page looks up its controls');
for (const id of requestedIds) assert.ok(markupIds.includes(id), 'script looks up a missing element id: ' + id);
assert.ok(/<label class="f" for="dump">/.test(html), 'the sample field has a label');
assert.ok(/<label class="f" for="interval">/.test(html), 'the interval field has a label');
assert.ok(/<textarea id="dump"/.test(html), 'the samples are pasted into a textarea');
assert.ok(/rows="12"/.test(html), 'the textarea starts at twelve rows');
assert.ok(/aria-live="polite"/.test(html), 'results are announced');
assert.ok(/role="alert"/.test(html), 'errors are announced');
assert.ok(/aria-labelledby="rows-title"/.test(html) && /head\.scope = "row"/.test(html), 'the device table is described');
assert.ok(/aria-labelledby="aux-title"/.test(html), 'the discard table is described');
assert.ok(/id="reset"/.test(html) && /type="button"/.test(html), 'the reset control is a plain button');
assert.ok(/data-label/.test(html) && /td::before/.test(html), 'stacked cells keep their column name');
assert.ok(/\.rows\[hidden\]\{display:none\}/.test(html), 'the display:table rule cannot defeat the hidden attribute');
assert.ok(/\/assets\/style\.css/.test(html), 'shared stylesheet');
assert.ok(/\/assets\/theme-init\.js/.test(html) && /\/assets\/app\.js/.test(html), 'shared scripts');
assert.ok(/<main>/.test(html) && /<h1>/.test(html), 'landmark and heading');
assert.ok(/min-height:44px/.test(html), 'controls keep a touch-sized target');
assert.ok(/focus-visible/.test(html), 'keyboard focus is visible');
assert.ok(/on-accent/.test(html), 'the primary button uses the on-accent token');
assert.ok(/pre-wrap/.test(html), 'the pasted dump wraps instead of clipping');
assert.ok(/addEventListener\("input", function\(\)\{ fit\(\); run\(false\); \}\)/.test(html),
  'the box resizes as the value changes, so the action button cannot jump away from the first click');
assert.equal((html.match(/<textarea/g) || []).length, 1, 'one textarea');
assert.ok(!/fetch\s*\(|XMLHttpRequest|localStorage|sessionStorage|indexedDB|sendBeacon|new Function|eval\s*\(/.test(html),
  'no network, storage or dynamic evaluation');
assert.ok(!/https?:\/\//.test(html), 'no external URLs');
assert.ok(!/<img\b|<iframe\b|@import/.test(html), 'no foreign assets');
assert.ok(!/All tools/.test(html), 'the shell owns the back link, the page adds none');
assert.ok(!/[^\x00-\x7F]/.test(html), 'the page source stays ASCII');

console.log('/proc/diskstats decoder: ' + record.testCases.length + ' catalog cases, ' + checked
  + ' replayed values, a 400-plan rational sweep (' + sweepRows + ' rows) and the page contract pass');
