/* IGMP message decoder: the RFC 9776 message layout, the query timers, the
   group-record grammar, the parser refusals, the catalog replay and the page
   contract. The message builders below are written from the field offsets the
   RFC prints, so they are independent of the page core. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'igmp-message-decoder';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* igmp-message-core:start */';
const endMarker = '/* igmp-message-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(core), 'the core stays free of DOM access');
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = IgmpMessageCore;', sandbox);
const C = sandbox.module.exports;

const plain = (value) => JSON.parse(JSON.stringify(value));
const run = (text) => plain(C.decode(text));
const failure = (text) => {
  try { run(text); } catch (error) { return error.message; }
  return null;
};
const hexstr = (bytes) => bytes.map((b) => (b < 16 ? '0' : '') + b.toString(16)).join(' ');
const ip = (text) => text.split('.').map(Number);

// RFC 1071 one's complement sum over the whole message.
const sum16 = (bytes) => {
  let sum = 0;
  for (let i = 0; i < bytes.length; i += 2) {
    sum += (bytes[i] << 8) + (i + 1 < bytes.length ? bytes[i + 1] : 0);
    sum = (sum & 0xffff) + (sum >>> 16);
  }
  sum = (sum & 0xffff) + (sum >>> 16);
  return sum & 0xffff;
};
const finish = (type, rest) => {
  const message = [type].concat(rest);
  const check = (~sum16(message)) & 0xffff;
  message[2] = (check >> 8) & 0xff;
  message[3] = check & 0xff;
  return message;
};
const query = ({ code = 100, group = '0.0.0.0', flags = 0x02, qqic = 125, sources = [], v3 = true } = {}) => {
  if (!v3) return finish(0x11, [code, 0, 0].concat(ip(group)));
  const body = [code, 0, 0].concat(ip(group), [flags, qqic, (sources.length >> 8) & 0xff, sources.length & 0xff]);
  return finish(0x11, body.concat(...sources.map(ip)));
};
const report = ({ records = [], trailing = [] } = {}) => {
  const body = [0, 0, 0, 0, 0, (records.length >> 8) & 0xff, records.length & 0xff];
  for (const record of records) {
    body.push(record.type, record.aux.length / 4, (record.sources.length >> 8) & 0xff, record.sources.length & 0xff);
    body.push(...ip(record.group));
    for (const source of record.sources) body.push(...ip(source));
    body.push(...record.aux);
  }
  body.push(...trailing);
  return finish(0x22, body);
};
const simple = (type, group, byte1 = 0) => finish(type, [byte1, 0, 0].concat(ip(group)));

// ---- Constants and the shipped sample.
assert.equal(C.MIN_BYTES, 8);
assert.equal(C.MAX_BYTES, 65515);
assert.equal(Object.keys(C.TYPES).length, 14, 'fourteen registered types are named');
assert.equal(C.TYPES[0x11], 'Membership Query');
assert.equal(C.TYPES[0x12], 'IGMPv1 Membership Report');
assert.equal(C.TYPES[0x16], 'IGMPv2 Leave Group');
assert.equal(C.TYPES[0x17], 'IGMPv2 Membership Report');
assert.equal(C.TYPES[0x22], 'IGMPv3 Membership Report');
assert.equal(C.TYPES[0x30], 'Multicast Router Advertisement');
assert.equal(Object.keys(C.RECORD_TYPES).length, 6, 'six group record types');
assert.equal(C.RECORD_TYPES[1], 'MODE_IS_INCLUDE');
assert.equal(C.RECORD_TYPES[6], 'BLOCK_OLD_SOURCES');
const sample = run(C.DEFAULT_HEX);
assert.equal(sample.bytesPasted, 36, 'the sample is a 36-byte report');
assert.equal(sample.type, 0x22);
assert.equal(sample.recordCount, 2, 'the sample carries two group records');
assert.equal(sample.checksumValid, true, 'the sample checksum verifies');
assert.deepEqual(Array.from(sample.warnings), [], 'the sample decodes without warnings');
assert.equal(C.DEFAULT_HEX.trim().split(/\s+/).length, sample.bytesPasted, 'the sample hex and its byte count agree');

// ---- The Max Resp Code and QQIC floating-point form (RFC 9776 4.1.1, 4.1.7).
const codes = [[0, 0], [1, 1], [100, 100], [127, 127], [128, 128], [0x81, 136], [0x96, 352], [0xa0, 512], [0xf0, 16384], [0xff, 31744]];
for (const [code, units] of codes) {
  assert.equal(C.expCode(code).units, units, 'max resp code ' + code + ' decodes to ' + units);
}
assert.equal(C.expCode(0x96).exponential, true);
assert.equal(C.expCode(0x96).exponent, 1);
assert.equal(C.expCode(0x96).mantissa, 6);
assert.equal(C.expCode(100).exponential, false);
// The formula, written out separately: (mantissa | 0x10) << (exponent + 3).
for (let code = 128; code < 256; code += 1) {
  const exponent = (code & 0x70) >> 4;
  const mantissa = code & 0x0f;
  assert.equal(C.expCode(code).units, (mantissa | 0x10) << (exponent + 3), 'code ' + code);
}

// ---- The checksum is the one's complement sum of the whole message.
const q1 = query();
assert.equal(q1[0], 0x11);
assert.equal(q1[1], 100);
assert.equal(sum16(q1), 0xffff, 'a built message sums to zero in one\'s complement');
const d1 = run(hexstr(q1));
assert.equal(d1.checksumValid, true);
assert.equal(d1.checksum, (q1[2] << 8) | q1[3], 'the stored checksum is read big-endian');
const broken = q1.slice();
broken[2] ^= 0xff;
const dBroken = run(hexstr(broken));
assert.equal(dBroken.checksumValid, false);
assert.equal(dBroken.checksum, broken[2] * 256 + broken[3]);
assert.equal(C.checksumExpected(broken), C.checksumExpected(q1), 'the expected checksum ignores the field itself');
assert.ok(dBroken.warnings.join(' ').includes('does not verify'), 'a bad checksum is reported, not refused');
assert.equal(dBroken.type, 0x11);

// ---- IGMPv3 queries: variant, timers, flags and sources.
assert.equal(d1.headline, 'Membership Query (general)');
assert.equal(d1.form, 'v3');
assert.equal(d1.formText, 'IGMPv3 query');
assert.equal(d1.maxRespSeconds, 10);
assert.equal(d1.maxRespCode, 100);
assert.equal(d1.qrv, 2);
assert.equal(d1.qqic, 125);
assert.equal(d1.qqiSeconds, 125);
assert.equal(d1.suppress, false);
assert.equal(d1.groupText, '0.0.0.0 (no group)');
const d2 = run(hexstr(query({ group: '232.1.2.3', sources: ['192.0.2.10', '198.51.100.7'] })));
assert.equal(d2.variant, 'group and source specific');
assert.equal(d2.sourceCount, 2);
assert.deepEqual(Array.from(d2.sources), ['192.0.2.10', '198.51.100.7']);
assert.equal(d2.sourceText, '192.0.2.10, 198.51.100.7');
const d3 = run(hexstr(query({ code: 0x96, group: '239.1.1.1', flags: 0x0b, qqic: 0xa0 })));
assert.equal(d3.suppress, true);
assert.equal(d3.qrv, 3);
assert.equal(d3.maxRespSeconds, 35.2);
assert.equal(d3.maxRespText, '35.2 s (code 150, exponent 1, mantissa 6)');
assert.equal(d3.qqiSeconds, 512);
assert.equal(d3.qqiText, '512 s (code 160)');
// The four high bits of the flags octet are reserved.
const dReserved = run(hexstr(query({ flags: 0x10 })));
assert.ok(dReserved.warnings.join(' ').includes('reserved'), 'reserved flag bits are flagged');

// ---- The 8-byte IGMPv1/v2 query form.
const dV2 = run(hexstr(query({ code: 125, v3: false })));
assert.equal(dV2.form, 'v2');
assert.equal(dV2.variant, 'general');
assert.equal(dV2.maxRespSeconds, 12.5);
assert.equal(dV2.suppress, false);
assert.equal(dV2.qrv, null);
const dV1 = run(hexstr(query({ code: 0, group: '224.0.0.1', v3: false })));
assert.equal(dV1.form, 'v1');
assert.equal(dV1.maxRespSeconds, null, 'a zero code in the v1 form has no timing');
assert.ok(dV1.maxRespText.includes('10 s'), 'the v1 default of 10 s is stated');
assert.equal(dV1.groupText, '224.0.0.1 (All-Systems)');
assert.equal(dV1.variant, 'group specific');

// ---- IGMPv3 reports.
const d6 = run(hexstr(report({ records: [
  { type: 1, group: '239.1.1.1', sources: ['192.0.2.10', '192.0.2.11'], aux: [] },
  { type: 6, group: '239.1.1.1', sources: ['192.0.2.12'], aux: [] },
] })));
assert.equal(d6.recordCount, 2);
assert.equal(d6.headline, 'IGMPv3 Membership Report (2 records)');
assert.equal(d6.recordSummary, 'MODE_IS_INCLUDE 239.1.1.1 (2 sources); BLOCK_OLD_SOURCES 239.1.1.1 (1 source)');
assert.deepEqual(Array.from(d6.records, (r) => [r.type, r.typeName, r.group, r.sources.length, r.bytes]),
  [[1, 'MODE_IS_INCLUDE', '239.1.1.1', 2, 16], [6, 'BLOCK_OLD_SOURCES', '239.1.1.1', 1, 12]]);
assert.equal(d6.records[0].bytes + d6.records[1].bytes + 8, d6.bytesPasted, 'the records account for the message');
const all = [1, 2, 3, 4, 5, 6].map((type, index) => ({
  type, group: '239.2.2.' + (index + 2), sources: index % 2 ? ['192.0.2.20'] : [], aux: type === 4 ? [0xde, 0xad, 0xbe, 0xef] : [],
}));
const d7 = run(hexstr(report({ records: all })));
assert.equal(d7.recordCount, 6);
assert.deepEqual(Array.from(d7.records, (r) => r.typeName),
  ['MODE_IS_INCLUDE', 'MODE_IS_EXCLUDE', 'CHANGE_TO_INCLUDE_MODE', 'CHANGE_TO_EXCLUDE_MODE', 'ALLOW_NEW_SOURCES', 'BLOCK_OLD_SOURCES']);
assert.equal(d7.records[3].auxWords, 1);
assert.equal(d7.records[3].auxHex, 'de ad be ef');
assert.ok(d7.notes.join(' ').includes('auxiliary word'), 'auxiliary data is reported');
// An unrecognized record type is named and noted rather than refused (4.2.13).
const dUnknownRecord = run(hexstr(report({ records: [{ type: 9, group: '239.3.3.3', sources: [], aux: [] }] })));
assert.equal(dUnknownRecord.records[0].typeName, 'Unrecognized record type');
assert.ok(dUnknownRecord.notes.join(' ').includes('unrecognized'), 'an unknown record type is noted');
// Additional data after the last record is counted in the checksum and ignored (4.2.12).
const dTrailing = run(hexstr(report({ records: [{ type: 1, group: '239.4.4.4', sources: ['192.0.2.30'], aux: [] }], trailing: [0xaa, 0xbb] })));
assert.equal(dTrailing.recordCount, 1);
assert.ok(dTrailing.notes.join(' ').includes('after the last group record'), 'trailing bytes are noted');
assert.equal(run(hexstr(report())).recordCount, 0, 'a report with no records decodes');
assert.ok(run(hexstr(report())).notes.join(' ').includes('no group records'));

// ---- The 8-byte report and leave forms.
const dV2Report = run(hexstr(simple(0x17, '239.3.3.3')));
assert.equal(dV2Report.form, 'v2');
assert.equal(dV2Report.headline, 'IGMPv2 membership report for 239.3.3.3');
assert.equal(dV2Report.group, '239.3.3.3');
assert.equal(dV2Report.groupText, '239.3.3.3');
const dLeave = run(hexstr(simple(0x16, '224.0.0.2')));
assert.equal(dLeave.formText, 'IGMPv2 leave group');
assert.equal(dLeave.groupText, '224.0.0.2 (All-Routers)');
const dV1Report = run(hexstr(simple(0x12, '224.0.0.9')));
assert.equal(dV1Report.form, 'v1');
assert.equal(dV1Report.formText, 'IGMPv1 membership report');
assert.equal(dV1Report.headline, 'IGMPv1 membership report for 224.0.0.9');
assert.ok(run(hexstr(simple(0x17, '239.1.1.1', 0x64))).warnings.join(' ').includes('ignored by receivers'),
  'a nonzero max response octet in a report is flagged');
assert.ok(run(hexstr(simple(0x16, '239.1.1.1', 5))).warnings.join(' ').includes('must be zero'),
  'a nonzero unused octet in a leave is flagged');
assert.ok(run(hexstr(simple(0x17, '0.0.0.0'))).warnings.join(' ').includes('0.0.0.0'),
  'a zero group address outside a general query is flagged');
assert.ok(run(hexstr(simple(0x17, '239.1.1.1').concat([1, 2, 3, 4]))).notes.join(' ').includes('ignored'),
  'bytes past an 8-byte message are noted');

// ---- A type outside the query and report formats is shown, not guessed.
const dOther = run(hexstr(simple(0x30, '0.0.0.0')));
assert.equal(dOther.form, 'other');
assert.equal(dOther.headline, 'Type 0x30 (Multicast Router Advertisement)');
assert.equal(dOther.bodyHex, '00 00 00 00');
assert.ok(dOther.notes.join(' ').includes('does not model'));

// ---- Refusals carry the byte or record that failed.
assert.equal(failure('   '), 'Paste the hex bytes of an IGMP message, such as 11 64 ee 9b 00 00 00 00.');
assert.equal(failure('11 64 ee 9'), 'The hex digits must come in pairs; "9" has an odd count.');
assert.equal(failure('11 64 zz 9b'), '"zz" is not hex; separate the bytes with spaces, colons or commas.');
assert.equal(failure('11 64 ee 9b 00 00 00 00 00'),
  'A membership query is either the 8-byte IGMPv1/v2 form or 12 bytes plus four per source address; 9 bytes were pasted.');
assert.equal(failure('11 64 ee 9b 00'), 'An IGMP message is at least 8 bytes; 5 were pasted.');
// A query whose source count runs past the paste.
const over = query({ group: '239.8.8.8', sources: ['192.0.2.40'] });
over[10] = 0; over[11] = 3;
assert.equal(failure(hexstr(over)), 'The query declares 3 source addresses (24 bytes with the header) but only 16 bytes were pasted.');
// A group record whose declared sources run past the paste.
const cut = hexstr(report({ records: [{ type: 1, group: '239.9.9.9', sources: ['192.0.2.50'], aux: [] }] })).split(' ').slice(0, 16);
assert.equal(failure(cut.join(' ')), 'Group record 1 declares 1 source address and 0 auxiliary words (12 bytes) but only 8 bytes remain.');
// A report whose record count runs past the paste.
const oneRecord = report({ records: [{ type: 1, group: '239.10.10.10', sources: [], aux: [] }] });
const twoHeader = oneRecord.slice();
twoHeader[7] = 2;
const cs = (~sum16(twoHeader.slice(0, 6).concat([0, 0], twoHeader.slice(8)))) & 0xffff;
twoHeader[2] = (cs >> 8) & 0xff;
twoHeader[3] = cs & 0xff;
assert.equal(failure(hexstr(twoHeader)), 'Group record 2 starts at byte 17 but only 0 bytes remain.');

// ---- The catalog record and its replay.
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'the catalog carries the record');
assert.equal(record.category, 'Networking');
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.equal(record.listed, true);
assert.equal(record.reviewedAt, null);
assert.ok(record.method.includes('RFC 9776'), 'method names the message format');
assert.ok(record.method.includes('IANA'), 'method names the registry');
assert.ok(record.method.includes('browser'), 'method documents local execution');
assert.ok(record.description.length > 80, 'description is descriptive');
assert.ok(record.guidance.length < 520, 'guidance fits the banner');
assert.equal(record.sources.length, 4, 'four sources are cited');
assert.ok(record.sources.every((source) => /^https:\/\//.test(source.url)), 'sources carry fetched URLs');
const kinds = (kind) => record.testCases.filter((testCase) => testCase.kind === kind).length;
assert.equal(record.testCases.length, 26, 'catalog case count');
assert.equal(kinds('golden'), 11, 'eleven golden cases');
assert.equal(kinds('boundary'), 7, 'seven boundary cases');
assert.equal(kinds('validation'), 8, 'eight validation cases');
let checked = 0;
for (const testCase of record.testCases) {
  if (testCase.kind === 'validation') {
    assert.equal(failure(testCase.input.hex), testCase.expectedError, testCase.name);
    continue;
  }
  const actual = run(testCase.input.hex);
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
for (const tag of ['networking', 'igmp', 'packet-analysis', 'multicast-group']) {
  assert.ok(record.tags.includes(tag), 'new tag present: ' + tag);
}
assert.ok(!record.tags.includes('multicast'), 'the multicast tag belongs to another suite');
assert.equal(catalog.tools.length, 2876, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2615, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Networking').length, 73, 'Networking count');

// ---- Page contract: shared assets, labelled controls, no storage or network.
const markupIds = [...html.matchAll(/\sid="([^"]+)"/g)].map((match) => match[1]);
assert.equal(new Set(markupIds).size, markupIds.length, 'no duplicate element ids');
const requestedIds = [...html.matchAll(/getElementById\("([^"]+)"\)/g)].map((match) => match[1]);
assert.ok(requestedIds.length >= 5, 'the page looks up its controls');
for (const id of requestedIds) assert.ok(markupIds.includes(id), 'script looks up a missing element id: ' + id);
assert.ok(/<label for="hex">/.test(html), 'the byte field has a label');
assert.ok(/<textarea id="hex"/.test(html), 'the message is pasted into a textarea');
assert.ok(/rows="4"/.test(html), 'the textarea starts at four rows');
assert.ok(/aria-live="polite"/.test(html), 'results are announced');
assert.ok(/role="alert"/.test(html), 'errors are announced');
assert.ok(/\/assets\/style\.css/.test(html), 'shared stylesheet');
assert.ok(/\/assets\/theme-init\.js/.test(html) && /\/assets\/app\.js/.test(html), 'shared scripts');
assert.ok(/<main>/.test(html) && /<h1>/.test(html), 'landmark and heading');
assert.ok(/min-height:44px/.test(html), 'controls keep a touch-sized target');
assert.ok(/focus-visible/.test(html), 'keyboard focus is visible');
assert.ok(/pre-wrap/.test(html), 'the pasted bytes wrap instead of clipping');
assert.ok(/ctrlKey \|\| event\.metaKey/.test(html), 'Ctrl+Enter decodes a textarea');
assert.equal((html.match(/<textarea/g) || []).length, 1, 'one textarea');
assert.ok(!/fetch\s*\(|XMLHttpRequest|localStorage|sessionStorage|indexedDB|sendBeacon|new Function|eval\s*\(/.test(html),
  'no network, storage or dynamic evaluation');
assert.ok(!/https?:\/\//.test(html), 'no external URLs');
assert.ok(!/<img\b|<iframe\b|@import/.test(html), 'no foreign assets');
assert.ok(!/[^\x00-\x7F]/.test(html), 'the page source stays ASCII');

console.log('igmp message decoder: ' + Object.keys(C.TYPES).length + ' types, ' + Object.keys(C.RECORD_TYPES).length
  + ' record types, ' + record.testCases.length + ' catalog cases, ' + checked + ' replayed fields and the page contract pass');
