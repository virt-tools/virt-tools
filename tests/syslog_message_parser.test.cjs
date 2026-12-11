/* Syslog message parser: the RFC 5424 grammar limits, the timestamp instant
   against V8's own date parser, the structured-data escaping rules, the RFC
   3164 header, a seeded sweep, the catalog replay and the page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'syslog-message-parser';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* syslog-core:start */';
const endMarker = '/* syslog-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(core), 'the core stays free of DOM access');
const sandbox = { Math, Number, String, Object, Array, JSON, RegExp, module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = SyslogCore;', sandbox);
const C = sandbox.module.exports;

const plain = (value) => JSON.parse(JSON.stringify(value));
const failure = (payload) => {
  try { plain(C.build(payload)); } catch (error) { return error.message; }
  return null;
};
const parse = (line) => plain(C.build({ line }));

// ---- Grammar tables and limits from RFC 5424 section 6.
assert.equal(C.FACILITIES.length, 24, '24 facilities');
assert.equal(C.SEVERITIES.length, 8, 'eight severities');
assert.equal(C.FACILITIES[4][1], 'auth');
assert.equal(C.FACILITIES[23][1], 'local7');
assert.equal(C.SEVERITIES[2][1], 'crit');
assert.equal(C.MAX_LINE, 2048);
assert.deepEqual(plain(C.FIELDS).map((field) => [field.key, field.max]), [
  ['hostname', 255], ['appName', 48], ['procId', 128], ['msgId', 32]
], 'the four RFC 5424 field limits');

// ---- The default sample parses cleanly and every field is echoed.
const sample = parse(C.SAMPLE);
assert.equal(sample.format, 'rfc5424');
assert.equal(sample.pri, 34);
assert.equal(sample.priValueText, 'auth.crit');
assert.equal(sample.hostname, 'web01');
assert.equal(sample.appText, 'nginx');
assert.equal(sample.procText, '4242');
assert.equal(sample.msgIdText, 'ID47');
assert.equal(sample.sdCount, 1);
assert.equal(sample.sdParamCount, 2);
assert.equal(sample.warningCount, 0, 'the sample has no warnings');
assert.equal(sample.msgText, 'started request in 12 ms');
assert.equal(sample.msgBytes, 24);
assert.deepEqual(plain(sample.sdRows[0].params).map((param) => param.name), ['iut', 'eventSource']);
assert.deepEqual(plain(sample.sdRows[0].params).map((param) => param.value), ['3', 'Application']);

// ---- Timestamp arithmetic: every instant must match V8's date parser, which
//      is an independent implementation of RFC 3339.
let stamps = 0;
for (const year of [1970, 1999, 2000, 2024, 2026, 2099]) {
  for (const month of [1, 2, 3, 6, 12]) {
    for (const day of [1, 15, 28]) {
      for (const hour of [0, 6, 23]) {
        for (const zone of ['Z', '+02:00', '-05:30', '+13:45']) {
          const stamp = String(year).padStart(4, '0') + '-' + String(month).padStart(2, '0') + '-'
            + String(day).padStart(2, '0') + 'T' + String(hour).padStart(2, '0') + ':07:09.25' + zone;
          const parsed = C.parseTimestamp(stamp);
          assert.equal(parsed.unixMs, Date.parse(stamp), stamp);
          assert.equal(parsed.unixText, String(parsed.unixMs) + ' ms');
          stamps += 1;
        }
      }
    }
  }
}
assert.equal(stamps, 1080);
// The UTC rendering of the same instant, including a day boundary and the year.
assert.equal(C.parseTimestamp('2026-12-08T08:30:00+02:00').utcText, '2026-12-08 06:30:00 UTC');
assert.equal(C.parseTimestamp('2026-01-01T00:30:00+01:00').utcText, '2025-12-31 23:30:00 UTC');
assert.equal(C.parseTimestamp('2024-02-29T00:00:00Z').unixMs, Date.parse('2024-02-29T00:00:00Z'));
assert.equal(C.parseTimestamp('2026-12-08T06:30:00.000001Z').unixMs, Date.parse('2026-12-08T06:30:00Z'),
  'a microsecond is below the millisecond the page keeps');
assert.equal(C.parseTimestamp('-').unixMs, null, 'NILVALUE has no instant');

// ---- Leap years and month lengths.
assert.equal(C.daysInMonth(2024, 2), 29);
assert.equal(C.daysInMonth(2026, 2), 28);
assert.equal(C.daysInMonth(2000, 2), 29);
assert.equal(C.daysInMonth(1900, 2), 28);
for (let index = 0; index < 3650; index += 1) {
  const days = C.daysFromCivil(2020, 1, 1) + index;
  const civil = C.civilFromDays(days);
  assert.equal(C.daysFromCivil(civil.year, civil.month, civil.day), days, 'round trip ' + index);
}

// ---- UTF-8 byte counting, checked against Node's own encoder.
for (const text of ['', 'a', 'hello', 'h\u00e9llo', '\u4e2d\u6587', '\ud83d\udc4d', 'a\u00e9\u20ac\ud83d\ude00z']) {
  assert.equal(C.utf8Bytes(text), Buffer.byteLength(text, 'utf8'), JSON.stringify(text));
}

// ---- Field length limits, exactly at and past the boundary.
const withHost = (host) => '<34>1 2026-12-08T06:30:00Z ' + host + ' a - - - m';
assert.equal(parse(withHost('h'.repeat(255))).hostnameText.length, 255);
assert.equal(failure({ line: withHost('h'.repeat(256)) }), 'The hostname must be at most 255 characters.');
const withApp = (app) => '<34>1 2026-12-08T06:30:00Z h ' + app + ' - - - m';
assert.equal(parse(withApp('a'.repeat(48))).appText.length, 48);
assert.equal(failure({ line: withApp('a'.repeat(49)) }), 'The app name must be at most 48 characters.');
const withProc = (proc) => '<34>1 2026-12-08T06:30:00Z h a ' + proc + ' - - m';
assert.equal(parse(withProc('p'.repeat(128))).procText.length, 128);
assert.equal(failure({ line: withProc('p'.repeat(129)) }), 'The process ID must be at most 128 characters.');
const withMsgId = (id) => '<34>1 2026-12-08T06:30:00Z h a - ' + id + ' - m';
assert.equal(parse(withMsgId('m'.repeat(32))).msgIdText.length, 32);
assert.equal(failure({ line: withMsgId('m'.repeat(33)) }), 'The message ID must be at most 32 characters.');
assert.equal(failure({ line: '<34>1 2026-12-08T06:30:00Z h a - - - ' + 'x'.repeat(2100) }),
  'The line is longer than 2048 characters; this page reads one short line.');
assert.equal(failure({ line: '<34>1 2026-12-08T06:30:00Z h\u00e9 a - - - m' }),
  'The hostname may only use printable ASCII characters without spaces.');

// ---- Structured data: escaping, whitespace inside values, several elements.
const escaped = parse('<14>1 2026-12-08T06:30:00Z h a - - [origin@1 note="say \\"hi\\" \\\\ \\]"] payload');
assert.equal(escaped.sdRows[0].params[0].value, 'say "hi" \\ ]');
assert.equal(escaped.msgText, 'payload');
const spaced = parse('<14>1 2026-12-08T06:30:00Z h a - - [x@1 k="a b  c"] m');
assert.equal(spaced.sdRows[0].params[0].value, 'a b  c');
assert.equal(spaced.msgText, 'm');
const multi = parse('<30>1 2026-12-08T06:30:00Z h a - - [a@1 x="1"][b@2] done');
assert.equal(multi.sdCount, 2);
assert.equal(multi.sdParamCount, 1);
assert.equal(multi.sdText, '2 elements, 1 parameter');
assert.deepEqual(plain(multi.sdRows).map((element) => element.id), ['a@1', 'b@2']);
assert.equal(multi.sdRows[1].count, 0);
assert.equal(failure({ line: '<14>1 2026-12-08T06:30:00Z h a - - [a=b x="1"] m' }),
  'A structured-data name may not contain "=", a space, "]" or a quote.');
assert.equal(failure({ line: '<14>1 2026-12-08T06:30:00Z h a - - [' + 'n'.repeat(33) + ' x="1"] m' }),
  'A structured-data name must be 1 to 32 characters.');
assert.equal(failure({ line: '<14>1 2026-12-08T06:30:00Z h a - - [x@1 k="a"]tail' }),
  'The structured data is followed by text without a space.');

// ---- NILVALUE, a padded priority and the byte-order mark.
const nil = parse('<0>1 - - - - - -');
assert.equal(nil.format, 'rfc5424');
assert.equal(nil.timestampText, 'NILVALUE - not supplied');
assert.equal(nil.unixText, 'not available');
assert.equal(nil.hostnameText, 'NILVALUE');
assert.equal(nil.appText, 'NILVALUE');
assert.equal(nil.procText, 'NILVALUE');
assert.equal(nil.msgIdText, 'NILVALUE');
assert.equal(nil.sdText, 'NILVALUE');
assert.equal(nil.msgText, 'empty');
assert.equal(nil.msgBytes, 0);
assert.equal(nil.warningCount, 1);
const padded = parse('<034>1 2026-12-08T06:30:00Z h a 1 ID - m');
assert.equal(padded.pri, 34, 'a zero-padded priority parses');
assert.equal(padded.warningCount, 1, 'and warns about the padding');
const bom = parse('<34>1 2026-12-08T06:30:00Z h a - - - \ufeffhello');
assert.equal(bom.hasBom, true);
assert.equal(bom.msgText, 'hello');
assert.equal(bom.msgBytes, 5);
assert.equal(bom.warningCount, 2, 'the mark and the missing message ID');

// ---- The RFC 3164 header: no year, no zone, tag and pid.
const bsd = parse('<11>Nov  9 05:00:00 host app[42]: failed to start');
assert.equal(bsd.format, 'rfc3164');
assert.equal(bsd.formatText, 'RFC 3164 (BSD) header');
assert.equal(bsd.priValueText, 'user.err');
assert.equal(bsd.timestampText, 'Nov 9 05:00:00 (local time, no year)');
assert.equal(bsd.unixText, 'not available');
assert.equal(bsd.hostnameText, 'host');
assert.equal(bsd.appText, 'app');
assert.equal(bsd.procText, '42');
assert.equal(bsd.msgIdText, 'not present');
assert.equal(bsd.sdText, 'NILVALUE');
assert.equal(bsd.msgText, 'failed to start');
assert.equal(bsd.warningCount, 1, 'only the missing year and zone is a warning');
const bsdNoTag = parse('<13>Dec 8 23:59:59 hostname kernel panic');
assert.equal(bsdNoTag.appText, 'NILVALUE');
assert.equal(bsdNoTag.msgText, 'kernel panic');
assert.equal(failure({ line: '<11>Foo 9 05:00:00 host app: x' }),
  'The month in the RFC 3164 timestamp is not one of Jan to Dec.');
assert.equal(failure({ line: '<11>Nov 32 05:00:00 host app: x' }), 'The RFC 3164 day must be 1 to 31.');
assert.equal(failure({ line: '<11>Nov 9 24:00:00 host app: x' }),
  'The RFC 3164 time must be within 00:00:00 and 23:59:59.');

// ---- Priority arithmetic across every value.
for (let pri = 0; pri <= 191; pri += 1) {
  const built = parse('<' + pri + '>1 2026-12-08T06:30:00Z h a - - - m');
  assert.equal(built.pri, pri);
  assert.equal(built.facilityCode, Math.floor(pri / 8), 'facility ' + pri);
  assert.equal(built.severityCode, pri % 8, 'severity ' + pri);
  assert.equal(built.priValueText, C.FACILITIES[Math.floor(pri / 8)][1] + '.' + C.SEVERITIES[pri % 8][1]);
}
assert.equal(failure({ line: '<192>1 - - - - - -' }), 'The priority must be from 0 to 191.');
assert.equal(failure({ line: '<1234>1 - - - - - -' }), 'The priority between the brackets must be one to three digits.');

// ---- A seeded sweep of generated lines: fields echo and the instant matches.
let seed = 20261208;
const random = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
const pick = (list) => list[Math.floor(random() * list.length)];
let swept = 0;
for (let index = 0; index < 400; index += 1) {
  const pri = Math.floor(random() * 192);
  const stamp = (1970 + Math.floor(random() * 80)) + '-' + pick(['01', '02', '03', '05', '07', '09', '11', '12'])
    + '-' + String(1 + Math.floor(random() * 28)).padStart(2, '0') + 'T'
    + String(Math.floor(random() * 24)).padStart(2, '0') + ':'
    + String(Math.floor(random() * 60)).padStart(2, '0') + ':'
    + String(Math.floor(random() * 60)).padStart(2, '0')
    + (random() < 0.5 ? '' : '.' + String(Math.floor(random() * 999999)).padStart(6, '0'))
    + pick(['Z', '+01:00', '-08:00']);
  const structured = pick(['-', '[a@1 x="1"]', '[a@1 x="1" y="2"][b@2]', '[z@3 k="q\\"q"]']);
  const message = pick(['', 'hello', 'a b c', 'tab\there']);
  const line = '<' + pri + '>1 ' + stamp + ' host' + (index % 7) + ' app - - ' + structured
    + (message === '' ? '' : ' ' + message);
  const built = parse(line);
  assert.equal(built.pri, pri);
  assert.equal(built.unixMs, Date.parse(stamp), line);
  assert.equal(built.sdCount, structured === '-' ? 0 : (structured.match(/\[/g) || []).length);
  assert.equal(built.msg, message);
  assert.ok(built.explanation.every((line) => typeof line === 'string' && line.length > 30), 'sweep explanation');
  swept += 1;
}
assert.equal(swept, 400);

// ---- The catalog record and its cases agree with the core.
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const pageDirs = fs.readdirSync(path.join(root, 'frontend', 'tools'), { withFileTypes: true })
  .filter((entry) => entry.isDirectory()).length;
assert.equal(catalog.tools.filter((tool) => tool.listed !== false).length, pageDirs,
  'every listed tool record has a page');
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record missing');
assert.equal(record.name, 'Syslog Message Parser');
assert.equal(record.category, 'System');
assert.equal(record.subcategory, 'Reference');
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.equal(record.listed, true);
assert.equal(record.reviewedAt, null);
assert.equal(record.added, '2026-12-08T07:20:00Z');
assert.equal(record.icon, '\u{1f4d1}');
assert.ok(record.description.length > 120, 'description is descriptive');
assert.ok(record.method.includes('RFC 5424'), 'method names the message format');
assert.ok(record.method.includes('RFC 3164'), 'method names the older header');
assert.ok(record.method.includes('browser'), 'method documents local execution');
assert.ok(record.guidance.length > 200, 'guidance covers the limits');
assert.ok(record.guidance.length < 600, 'guidance stays short enough for the banner');
assert.equal(record.sources.length, 3, 'three sources are cited');
assert.ok(record.sources.every((source) => /^https:\/\/www\.rfc-editor\.org\//.test(source.url)),
  'sources point at the RFC editor');
const kinds = (kind) => record.testCases.filter((testCase) => testCase.kind === kind).length;
assert.equal(record.testCases.length, 26, 'catalog case count');
assert.equal(kinds('golden'), 8, 'eight golden cases');
assert.equal(kinds('boundary'), 6, 'six boundary cases');
assert.equal(kinds('validation'), 12, 'twelve validation cases');

let checked = 0;
for (const testCase of record.testCases) {
  if (testCase.kind === 'validation') {
    assert.equal(failure(testCase.input), testCase.expectedError, testCase.name);
    continue;
  }
  const actual = plain(C.build(testCase.input));
  for (const [key, expected] of Object.entries(testCase.expected)) {
    assert.equal(actual[key], expected, testCase.name + ' ' + key);
    checked += 1;
  }
}

// The new record's slug, name and aliases must not collide with any other record.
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
for (const tag of ['syslog', 'rfc5424', 'rfc3164', 'structured-data']) {
  assert.ok(record.tags.includes(tag), 'new tag present: ' + tag);
}
assert.equal(catalog.tools.length, 2882, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2621, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'System').length, 72, 'System count');

// ---- Page contract: shared assets, labelled controls, no storage or network.
const markupIds = [...html.matchAll(/\sid="([^"]+)"/g)].map((match) => match[1]);
assert.equal(new Set(markupIds).size, markupIds.length, 'no duplicate element ids');
const requestedIds = [...html.matchAll(/(?:\$\('([A-Za-z][\w-]*)'\)|setText\('([A-Za-z][\w-]*)')/g)]
  .map((match) => match[1] || match[2]);
assert.ok(requestedIds.length >= 8, 'the page looks up its controls');
for (const id of requestedIds) assert.ok(markupIds.includes(id), 'script looks up a missing element id: ' + id);
assert.ok(/<label for="in-line">/.test(html), 'the line field has a label');
assert.ok(/<textarea id="in-line"/.test(html), 'the line is a textarea');
assert.ok(/aria-describedby="line-hint"/.test(html), 'the hint is tied to the field');
assert.ok(/aria-live="polite"/.test(html), 'results are announced');
assert.ok(/role="alert"/.test(html), 'errors are announced');
assert.ok(/<th scope="col">Parameter<\/th>/.test(html), 'the structured-data table has headers');
assert.ok(/colSpan=2/.test(html), 'group rows span the two columns');
assert.ok(/\/assets\/style\.css/.test(html), 'shared stylesheet');
assert.ok(/\/assets\/theme-init\.js/.test(html) && /\/assets\/app\.js/.test(html), 'shared scripts');
assert.ok(/<main class="tool-container">/.test(html) && /<h1>/.test(html), 'landmark and heading');
assert.ok(/min-height:44px/.test(html), 'controls keep a touch-sized target');
assert.ok(/focus-visible/.test(html), 'keyboard focus is visible');
assert.ok(/overflow-x:auto/.test(html) && /overflow-wrap:anywhere/.test(html), 'long values wrap instead of clipping');
assert.ok(/var\(--on-accent,#fff\)/.test(html), 'the primary button uses the theme on-accent token');
assert.ok(/@media\(max-width:720px\)/.test(html), 'a small-screen query exists');
assert.ok(!/fetch\s*\(|XMLHttpRequest|localStorage|sessionStorage|indexedDB|sendBeacon|new Function|eval\s*\(|innerHTML/.test(html),
  'no network, storage, dynamic evaluation or raw HTML sinks');
assert.ok(!/https?:\/\//.test(html), 'no external URLs in the page');
assert.ok(!/<img\b|<iframe\b|@import/.test(html), 'no foreign assets');
assert.ok(!/[^\x00-\x7F]/.test(html), 'the page source stays ASCII');
assert.ok(html.includes("' characters, pasted multiple lines"), 'the line limit is stated in characters');
assert.ok(checked > 60, 'the catalog replays more than sixty field expectations');

console.log('syslog message parser: ' + stamps + ' timestamp instants match V8, 192 priorities, '
  + swept + ' sweep lines, ' + checked + ' catalog fields and the page contract pass');
