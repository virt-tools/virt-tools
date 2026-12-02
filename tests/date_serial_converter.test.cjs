/* Date serial converter: replays every catalog case, recomputes the Excel, OLE, FILETIME and
   Mac scales from the calendar date independently of the page core, and pins the page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'date-serial-converter';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* serial-core:start */';
const endMarker = '/* serial-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\.|navigator\.|fetch\(|localStorage|XMLHttpRequest/.test(core),
  'the core stays free of DOM, storage and network access');

const sandbox = { module: {}, BigInt };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = SerialCore;', sandbox);
const C = sandbox.module.exports;

const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const entry = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(entry, 'catalog record missing');
assert.equal(catalog.tools.length, 2644, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2383, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Time').length, 63, 'Time count');
assert.equal(entry.category, 'Time', 'category');
assert.equal(entry.subcategory, 'Conversion', 'subcategory');
assert.equal(entry.risk, 'low', 'risk');
assert.equal(entry.maturity, 'draft', 'maturity');
assert.equal(entry.listed, true, 'listed');
assert.equal(entry.reviewedAt, null, 'not reviewed yet');
assert.equal(entry.testCases.length, 15, `expected 15 cases, found ${entry.testCases.length}`);
assert.equal(entry.testCases.filter((testCase) => testCase.kind === 'golden').length, 5, 'goldens pinned');
assert.equal(entry.testCases.filter((testCase) => testCase.kind === 'boundary').length, 3, 'boundaries pinned');
assert.equal(entry.testCases.filter((testCase) => testCase.kind === 'validation').length, 7, 'refusals pinned');
assert.equal(entry.sources.length, 3, 'three vendor references');
assert.ok(entry.sources.every((source) => /^https:\/\//.test(source.url)), 'sources use https');
assert.ok(entry.sources.some((source) => /FILETIME/.test(source.title)), 'FILETIME is cited');
assert.ok(entry.sources.some((source) => /Date systems in Excel/.test(source.title)), 'Excel date systems are cited');
assert.ok(/Excel/.test(entry.description) && /FILETIME/.test(entry.description), 'description names the scales');
assert.ok(typeof entry.method === 'string' && /serial 60/.test(entry.method), 'method explains the phantom day');
assert.equal(new Set(entry.aliases).size, entry.aliases.length, 'aliases are internally unique');
assert.equal(new Set(entry.tags).size, entry.tags.length, 'tags are internally unique');

// ---- No other record claims this slug, name or alias.
for (const other of catalog.tools) {
  if (other.slug === slug) continue;
  assert.notEqual(other.name.toLowerCase(), entry.name.toLowerCase(), `name claimed by ${other.slug}`);
  for (const alias of other.aliases || []) {
    assert.ok(!entry.aliases.map((value) => value.toLowerCase()).includes(alias.toLowerCase()),
      `alias ${alias} claimed by ${other.slug}`);
  }
}

const close = (actual, expected, label, tolerance = 1e-6) => {
  assert.equal(typeof actual, 'number', `${label}: not a number`);
  assert.ok(Math.abs(actual - expected) <= tolerance,
    `${label}: expected ${expected}, got ${actual}`);
};

// ---- Catalog cases: every golden, boundary and refusal replayed through the page core.
for (const testCase of entry.testCases) {
  const label = testCase.name;
  if (testCase.expected.error) {
    assert.throws(() => C.run(testCase.input), (error) => error.message === testCase.expected.error, label);
    continue;
  }
  const result = C.run(testCase.input);
  for (const [key, expected] of Object.entries(testCase.expected)) {
    if (typeof expected === 'number') {
      close(result[key], expected, `${label} / ${key}`);
    } else {
      assert.equal(result[key], expected, `${label} / ${key}`);
    }
  }
}

// ---- Independent model: day counts between calendar midnights, the 1900 leap bug as a
//      one-day subtraction, FILETIME as integer ticks, Mac time as shifted Unix seconds.
const DAY = 86400000;
const rows = [
  { value: '2010-06-15 18:45:30', y: 2010, mo: 6, d: 15, h: 18, mi: 45, s: 30 },
  { value: '1969-07-20 20:17:40', y: 1969, mo: 7, d: 20, h: 20, mi: 17, s: 40 },
  { value: '2038-01-19 03:14:07', y: 2038, mo: 1, d: 19, h: 3, mi: 14, s: 7 },
  { value: '1904-01-01 00:00:00', y: 1904, mo: 1, d: 1, h: 0, mi: 0, s: 0 },
  { value: '2026-11-29 00:33:00', y: 2026, mo: 11, d: 29, h: 0, mi: 33, s: 0 },
  { value: '1999-12-31 23:59:59', y: 1999, mo: 12, d: 31, h: 23, mi: 59, s: 59 }
];

for (const row of rows) {
  const t = Date.UTC(row.y, row.mo - 1, row.d, row.h, row.mi, row.s);
  let excel1900 = (t - Date.UTC(1899, 11, 30)) / DAY;
  if (t < Date.UTC(1900, 2, 1)) excel1900 -= 1;
  const excel1904 = t < Date.UTC(1904, 0, 1) ? null : (t - Date.UTC(1904, 0, 1)) / DAY;
  const ole = (t - Date.UTC(1899, 11, 30)) / DAY;
  const filetime = ((BigInt(t) + 11644473600000n) * 10000n).toString();
  const mac = t / 1000 - 978307200;
  const label = `independent ${row.value}`;
  const result = C.run({ mode: 'date', dateTime: row.value });
  const round6 = (value) => Math.round(value * 1e6) / 1e6;
  close(result.excel1900, round6(excel1900), `${label} excel 1900`, 1e-5);
  if (excel1904 === null) {
    assert.equal(result.excel1904, null, `${label} excel 1904 absent`);
  } else {
    close(result.excel1904, round6(excel1904), `${label} excel 1904`, 1e-5);
  }
  close(result.ole, round6(ole), `${label} ole`, 1e-5);
  assert.equal(result.filetime, filetime, `${label} filetime`);
  close(result.mac, mac, `${label} mac`, 1e-6);
  assert.equal(result.unixSeconds, t / 1000, `${label} unix seconds`);
  assert.equal(result.iso, `${row.value} UTC`, `${label} iso`);

  const back = C.run({ mode: 'serial', system: 'filetime', serial: filetime });
  assert.equal(back.iso, `${row.value} UTC`, `${label} filetime round trip`);
  const backMac = C.run({ mode: 'serial', system: 'mac', serial: String(mac) });
  assert.equal(backMac.iso, `${row.value} UTC`, `${label} mac round trip`);
}

// ---- Relations: the 1904 scale trails the 1900 scale by 1,462 days after 1904, the OLE date is
//      one day ahead of the Excel serial only before the phantom leap day, and the scales agree after.
const at = (value) => C.run({ mode: 'date', dateTime: value });
close(at('2026-01-01').excel1900 - at('2026-01-01').excel1904, 1462, '1904 trails by 1462 days');
close(at('2026-01-01').ole, at('2026-01-01').excel1900, 'OLE matches Excel after 1900-03-01');
close(at('1900-02-28').ole - at('1900-02-28').excel1900, 1, 'OLE leads by one before the phantom day');
close(at('1900-03-01').excel1900 - at('1900-02-28').excel1900, 2, 'the 1900 serial jumps by two at March');
close(at('2024-02-29').excel1900 - at('2024-02-28').excel1900, 1, 'a leap day adds one');
close(at('2024-03-01').excel1900 - at('2024-02-29').excel1900, 1, 'the day after a leap day adds one');
assert.equal(at('2024-02-29').filetime.endsWith('0000'), true, 'whole milliseconds end in four zero ticks');

// ---- Empty, padded and ISO-suffixed entries follow the same path as the form.
assert.equal(at(' 2026-01-01 ').excel1900, at('2026-01-01').excel1900);
assert.equal(at('2026-01-01T00:00:00Z').excel1900, 46023);
assert.throws(() => at(''), /Enter the date as YYYY-MM-DD/);
assert.throws(() => C.run({ mode: 'serial', system: 'excel1900', serial: '60.25' }), /phantom leap day/);

// ---- Page contract: labelled fields, one action, a live result region, no back link.
for (const id of ['in-mode', 'in-date', 'in-system', 'in-serial']) {
  assert.ok(html.includes(`id="${id}"`), `missing input ${id}`);
  assert.ok(new RegExp(`<label class="f" for="${id}"`).test(html), `missing label for ${id}`);
}
assert.ok(/<button class="primary" type="submit">Convert<\/button>/.test(html), 'submit button');
assert.ok(/id="out" aria-live="polite"/.test(html), 'result region is announced');
assert.ok(/id="err" role="alert"/.test(html), 'errors are announced');
assert.ok(/id="wrap-system" hidden/.test(html), 'the serial system starts hidden');
assert.ok(/id="wrap-serial" hidden/.test(html), 'the serial number starts hidden');
assert.ok(!/All tools|Back to all tools/.test(html), 'the shell owns the back link');
assert.ok(/phantom 29 February 1900/.test(html) && /100-nanosecond/.test(html), 'the page explains both traps');
assert.ok(!/<script[^>]+src="https?:/.test(html), 'no third-party scripts');

console.log(`${slug}: ${entry.testCases.length} catalog cases, ${rows.length} independent rows, contract pinned`);
