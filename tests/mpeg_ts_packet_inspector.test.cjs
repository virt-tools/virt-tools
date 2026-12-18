/* MPEG-TS packet inspector: packet header, adaptation field and PCR, PAT and PMT
   programs, continuity counters, 192/204-byte framing, catalog replay and the page. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'mpeg-ts-packet-inspector';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* mpeg-ts-core:start */';
const endMarker = '/* mpeg-ts-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(core), 'the core stays free of DOM access');
const C = vm.runInThisContext('(function(){\n' + core + '\nreturn TsInspector;\n})')();

const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record exists');

const plain = (value) => JSON.parse(JSON.stringify(value));
const inspect = (bytes) => plain(C.inspectBytes(Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes)));
const inspectHex = (text) => plain(C.inspect(text));
const failure = (text) => {
  try { inspectHex(text); } catch (error) { return error.message; }
  return null;
};
const warnings = (report) => report.warnings.join(' | ');
const notes = (report) => report.notes.join(' | ');

// ---------- Builders written from the packet layout, not from the page core.
const ATS = 27000000;
const crcTable = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i += 1) {
    let value = i << 24;
    for (let bit = 0; bit < 8; bit += 1) {
      value = (value & 0x80000000) ? ((value << 1) ^ 0x04c11db7) : (value << 1);
    }
    table[i] = value >>> 0;
  }
  return table;
})();
const crc32 = (bytes) => {
  let crc = 0xffffffff;
  for (const byte of bytes) crc = ((crc << 8) >>> 0) ^ crcTable[((crc >>> 24) ^ byte) & 0xff];
  return crc >>> 0;
};
const pcrBytes = (seconds) => {
  const total = Math.round(seconds * ATS);
  const base = Math.floor(total / 300);
  const ext = total - base * 300;
  return [
    Math.floor(base / 33554432) & 0xff,
    Math.floor(base / 131072) & 0xff,
    Math.floor(base / 512) & 0xff,
    Math.floor(base / 2) & 0xff,
    ((base & 1) << 7) | 0x7e | ((ext >> 8) & 1),
    ext & 0xff
  ];
};
const packet = (options) => {
  const opts = Object.assign({
    pid: 0x100, pusi: false, tei: false, priority: false, scrambling: 0, cc: 0,
    payload: null, pcr: null, splice: null, discontinuity: false, randomAccess: false, afOnly: false
  }, options);
  const out = Buffer.alloc(188, 0xff);
  out[0] = 0x47;
  out[1] = ((opts.pid >> 8) & 0x1f) | (opts.pusi ? 0x40 : 0) | (opts.priority ? 0x20 : 0) | (opts.tei ? 0x80 : 0);
  out[2] = opts.pid & 0xff;
  let at = 4;
  let afc = 1;
  const hasAf = opts.pcr !== null || opts.splice !== null || opts.discontinuity || opts.randomAccess;
  if (hasAf) {
    const body = [];
    if (opts.pcr !== null) body.push(...pcrBytes(opts.pcr));
    if (opts.splice !== null) body.push(opts.splice & 0xff);
    const flags = (opts.discontinuity ? 0x80 : 0) | (opts.randomAccess ? 0x40 : 0)
      | (opts.pcr !== null ? 0x10 : 0) | (opts.splice !== null ? 0x04 : 0);
    const af = [flags, ...body];
    afc = opts.payload ? 3 : 2;
    out[4] = af.length;
    for (let i = 0; i < af.length; i += 1) out[5 + i] = af[i];
    at = 5 + af.length;
  } else if (opts.afOnly) {
    afc = 2;
    out[4] = 183;
    out[5] = 0x00;
    at = 188;
  }
  out[3] = (opts.scrambling << 6) | (afc << 4) | (opts.cc & 0x0f);
  if (opts.payload) {
    for (let i = 0; i < opts.payload.length && at + i < 188; i += 1) out[at + i] = opts.payload[i];
  }
  return out;
};
const section = (tableId, extension, body, version = 0) => {
  const length = 9 + body.length;
  const head = [tableId, 0xb0 | ((length >> 8) & 0x0f), length & 0xff];
  const mid = [(extension >> 8) & 0xff, extension & 0xff, 0xc0 | ((version & 0x1f) << 1) | 1, 0x00, 0x00];
  const bodyBytes = [...head, ...mid, ...body];
  const crc = crc32(bodyBytes);
  return Buffer.from([...bodyBytes, (crc >>> 24) & 0xff, (crc >>> 16) & 0xff, (crc >>> 8) & 0xff, crc & 0xff]);
};
const patBody = (programs) => {
  const body = [];
  for (const entry of programs) {
    body.push((entry.program >> 8) & 0xff, entry.program & 0xff,
      0xe0 | ((entry.pid >> 8) & 0x1f), entry.pid & 0xff);
  }
  return body;
};
const pmtBody = (pcrPid, programInfo, streams) => {
  const info = programInfo || [];
  const body = [0xe0 | ((pcrPid >> 8) & 0x1f), pcrPid & 0xff,
    0xf0 | ((info.length >> 8) & 0x0f), info.length & 0xff, ...info];
  for (const stream of streams) {
    const es = stream.info || [];
    body.push(stream.type, 0xe0 | ((stream.pid >> 8) & 0x1f), stream.pid & 0xff,
      0xf0 | ((es.length >> 8) & 0x0f), es.length & 0xff, ...es);
  }
  return body;
};
const psiPacket = (pid, sectionBytes, cc = 0) =>
  packet({ pid, pusi: true, cc, payload: [0x00, ...sectionBytes] });

// ---------- Fixtures.
const pat = section(0x00, 7, patBody([{ program: 1, pid: 0x1000 }]));
const pmt = section(0x02, 1, pmtBody(0x0100, [], [
  { type: 0x02, pid: 0x0100 },
  { type: 0x0f, pid: 0x0101 }
]));
const basic = Buffer.concat([
  psiPacket(0x0000, pat),
  psiPacket(0x1000, pmt),
  packet({ pid: 0x0100, pusi: true, pcr: 1.5, payload: [0x00, 0x00, 0x01, 0xe0, 0x00, 0x00, 0x80, 0x80, 0x05] }),
  packet({ pid: 0x1fff })
]);

const twoProgramPats = section(0x00, 0x1234, patBody([
  { program: 1, pid: 0x1000 },
  { program: 2, pid: 0x1001 }
]));
const pmtOne = section(0x02, 1, pmtBody(0x0100, [0x05, 0x04, 0x41, 0x43, 0x2d, 0x33], [
  { type: 0x02, pid: 0x0100 }
]));
const pmtTwo = section(0x02, 2, pmtBody(0x0200, [], [
  { type: 0x1b, pid: 0x0200 },
  { type: 0x0f, pid: 0x0201 }
]));
const twoPrograms = Buffer.concat([
  psiPacket(0x0000, twoProgramPats),
  psiPacket(0x1000, pmtOne),
  psiPacket(0x1001, pmtTwo),
  packet({ pid: 0x0100, pcr: 10, payload: [1] }),
  packet({ pid: 0x0200, pcr: 10, payload: [1] })
]);

const m2ts = Buffer.concat(Array.from(basic.toString('hex').match(/.{376}/g), (chunk) =>
  Buffer.concat([Buffer.alloc(4), Buffer.from(chunk, 'hex')])));
const rs204 = Buffer.concat(Array.from({ length: 4 }, (_, index) =>
  Buffer.concat([basic.subarray(index * 188, (index + 1) * 188), Buffer.alloc(16)])));
const trailing = Buffer.concat([basic, Buffer.from([0xde, 0xad, 0xbe])]);

// ---------- The shipped example: four real packets from a muxed capture.
const exampleMatch = html.match(/var EXAMPLE = "([0-9a-f]+)"/);
assert.ok(exampleMatch, 'the page ships an example');
assert.equal(exampleMatch[1].length % 376, 0, 'the example is a whole number of packets');
const sample = inspect(Buffer.from(exampleMatch[1], 'hex'));
assert.equal(sample.packetSize, 188, 'example packet size');
assert.equal(sample.packetCount, 4, 'example packet count');
assert.equal(sample.byteCount, 752, 'example byte count');
assert.equal(sample.transportStreamId, 1, 'example transport stream id');
assert.equal(sample.programCount, 1, 'example program count');
assert.equal(sample.pmtPid, 0x1000, 'example PMT PID');
assert.equal(sample.pcrPid, 0x0100, 'example PCR PID');
assert.equal(sample.streamCount, 2, 'example stream count');
assert.equal(sample.pidCount, 4, 'example PID count');
assert.equal(sample.ccErrorCount, 0, 'example continuity');
assert.equal(sample.syncErrors, 0, 'example sync');
assert.equal(sample.pcrFirst, 0.7, 'example PCR');
assert.equal(sample.headline, '1 program, 4 PIDs', 'example headline');
assert.equal(sample.subline, 'TS id 1; PMT 0x1000; PCR 0x0100; MPEG-2 Video 0x0100, MPEG-1 Audio 0x0101',
  'example subline');
assert.deepEqual(sample.programs[0].streams.map((stream) => stream.pid), [0x0100, 0x0101], 'example stream PIDs');
assert.deepEqual(sample.programs[0].streams.map((stream) => stream.typeName),
  ['MPEG-2 Video', 'MPEG-1 Audio'], 'example stream names');
assert.equal(sample.pids.find((row) => row.pid === 0x1000).kind, 'pmt', 'PMT row kind');
assert.equal(sample.pids.find((row) => row.pid === 0x0100).isPcr, true, 'PCR row flag');
assert.equal(sample.pids.length, 4, 'example PID rows');

// ---------- Synthetic fixtures.
const base = inspect(basic);
assert.equal(base.packetCount, 4, 'basic packet count');
assert.equal(base.transportStreamId, 7, 'basic transport stream id');
assert.equal(base.pmtPid, 0x1000, 'basic PMT PID');
assert.equal(base.pcrPid, 0x0100, 'basic PCR PID');
assert.equal(base.streamCount, 2, 'basic stream count');
assert.equal(base.pidCount, 4, 'basic PID count');
assert.equal(base.ccErrorCount, 0, 'basic continuity');
assert.equal(base.pcrFirst, 1.5, 'basic PCR');
assert.equal(base.pcrSpan, null, 'a single PCR has no span');
assert.equal(base.firstPacket.pid, 0x0000, 'first packet is the PAT');
assert.equal(base.firstPacket.pusi, true, 'first packet starts a section');
assert.equal(base.pids.find((row) => row.pid === 0x1fff).kind, 'null', 'null row kind');
assert.equal(base.pids[base.pids.length - 1].pid, 0x1fff, 'null packets sort last');

const multi = inspect(twoPrograms);
assert.equal(multi.programCount, 2, 'two programs');
assert.equal(multi.streamCount, 3, 'three streams across two programs');
assert.equal(multi.pidCount, 5, 'five PIDs across two programs');
assert.equal(multi.transportStreamId, 0x1234, 'second transport stream id');
assert.equal(multi.programs[0].number, 1, 'first program number');
assert.equal(multi.programs[1].pmtPid, 0x1001, 'second PMT PID');
assert.equal(multi.programs[1].streams[0].typeName, 'H.264 / AVC', 'stream type 0x1b');
assert.equal(multi.programs[0].streams[0].typeName, 'MPEG-2 Video', 'program info descriptors are skipped');

const m2tsReport = inspect(m2ts);
assert.equal(m2tsReport.packetSize, 192, 'M2TS packet size');
assert.equal(m2tsReport.packetCount, 4, 'M2TS packet count');
assert.equal(m2tsReport.programCount, 1, 'M2TS program count');

const rsReport = inspect(rs204);
assert.equal(rsReport.packetSize, 204, '204-byte packet size');
assert.equal(rsReport.packetCount, 4, '204-byte packet count');
assert.equal(rsReport.ccErrorCount, 0, 'Reed-Solomon parity is skipped');

const trailingReport = inspect(trailing);
assert.equal(trailingReport.trailingBytes, 3, 'trailing byte count');
assert.equal(trailingReport.packetCount, 4, 'trailing bytes are not a packet');
assert.match(notes(trailingReport), /3 trailing bytes are less than one 188-byte packet/, 'trailing note');

const ccBreak = inspect(Buffer.concat([
  packet({ pid: 0x0100, cc: 0, payload: [1] }),
  packet({ pid: 0x0100, cc: 1, payload: [1] }),
  packet({ pid: 0x0100, cc: 5, payload: [1] })
]));
assert.equal(ccBreak.ccErrorCount, 1, 'one continuity break');
assert.equal(ccBreak.duplicateCount, 0, 'a jump is not a duplicate');
assert.match(warnings(ccBreak), /1 packet breaks the 4-bit continuity counter/, 'continuity warning');

const duplicate = inspect(Buffer.concat([
  packet({ pid: 0x0100, cc: 0, payload: [1] }),
  packet({ pid: 0x0100, cc: 0, payload: [1] }),
  packet({ pid: 0x0100, cc: 0, payload: [1] })
]));
assert.equal(duplicate.duplicateCount, 1, 'one repeat is allowed');
assert.equal(duplicate.ccErrorCount, 1, 'a second repeat is an error');

const flagged = inspect(packet({ pid: 0x0300, tei: true, scrambling: 2, payload: [1, 2, 3] }));
assert.equal(flagged.teiCount, 1, 'transport error flag');
assert.equal(flagged.scrambledCount, 1, 'scrambling flag');
assert.equal(flagged.programCount, 0, 'no PAT in one packet');
assert.equal(flagged.warningCount, 2, 'one warning for each flag');

const pmtOnly = inspect(psiPacket(0x1000, pmt));
assert.equal(pmtOnly.programCount, 1, 'a PMT alone still names its program');
assert.equal(pmtOnly.transportStreamId, null, 'no PAT means no transport stream id');
assert.match(notes(pmtOnly), /carries a PMT section/, 'the direct PMT read is noted');

const desync = Buffer.concat([
  packet({ pid: 0x0000, pusi: true, payload: [0x00, ...pat] }),
  Buffer.from([0x00]),
  packet({ pid: 0x1000, pusi: true, payload: [0x00, ...pmt] })
]);
const desyncReport = inspect(desync);
assert.equal(desyncReport.syncErrors, 1, 'one lost sync');
assert.equal(desyncReport.packetCount, 1, 'parsing stops at the lost sync');
assert.match(warnings(desyncReport), /does not start with 0x47/, 'sync warning');
assert.match(warnings(desyncReport), /no complete PMT section/, 'the unread PMT is reported');

const afOnly = inspect(Buffer.concat([
  packet({ pid: 0x0100, afOnly: true, cc: 0 }),
  packet({ pid: 0x0100, cc: 1, payload: [1] })
]));
assert.equal(afOnly.ccErrorCount, 0, 'an adaptation-only packet does not advance the counter');
assert.equal(afOnly.firstPacket.afc, 2, 'adaptation-only control value');

const discontinuityFixture = inspect(Buffer.concat([
  packet({ pid: 0x0100, cc: 0, payload: [1] }),
  packet({ pid: 0x0100, cc: 9, discontinuity: true, payload: [1] })
]));
assert.equal(discontinuityFixture.ccErrorCount, 0, 'the discontinuity indicator resets the expectation');
assert.equal(discontinuityFixture.duplicateCount, 0, 'a reset is not a duplicate');

const splice = inspect(packet({ pid: 0x0100, pcr: 3, splice: 12, payload: [1] }));
assert.equal(splice.firstPacket.splice, 12, 'splice countdown is read');
assert.equal(splice.firstPacket.pcr, 3, 'PCR with a splice countdown');

// ---------- Refusals.
assert.equal(failure(''),
  'Paste the bytes of an MPEG transport stream as hexadecimal: every packet starts with 47.');
assert.equal(failure('  \n  '),
  'Paste the bytes of an MPEG transport stream as hexadecimal: every packet starts with 47.');
assert.equal(failure('hello'),
  'Line 1 contains characters that are not hexadecimal bytes: "hello".');
assert.equal(failure('47 40 0'),
  'Line 1 has an odd number of hex digits; each byte needs two, such as 47.');
assert.equal(failure('47'),
  'An MPEG transport stream is made of 188-byte packets; the input holds 1 byte.');
assert.equal(failure('47 40 00'),
  'An MPEG transport stream is made of 188-byte packets; the input holds 3 bytes.');
assert.equal(failure('00'.repeat(200)),
  'No 0x47 sync byte was found at a 188-, 192- or 204-byte packet boundary, so this does not read as an MPEG transport stream. A single packet alone must start with 47.');
assert.equal(failure('ff'.repeat(188)),
  'No 0x47 sync byte was found at a 188-, 192- or 204-byte packet boundary, so this does not read as an MPEG transport stream. A single packet alone must start with 47.');
assert.equal(failure('47'.repeat(187)),
  'An MPEG transport stream is made of 188-byte packets; the input holds 187 bytes.');
assert.equal(C.MAX_BYTES, 16777216, 'byte ceiling');

// A paste with a hex-dump offset column still reads.
const dump = basic.toString('hex').match(/.{32}/g).map((line, index) =>
  `${(index * 16).toString(16).padStart(8, '0')}: ${line.match(/.{2}/g).join(' ')}`).join('\n');
assert.equal(inspectHex(dump).packetCount, 4, 'a hex dump with offsets reads');

// ---------- Catalog replay.
const counts = { golden: 0, boundary: 0, validation: 0 };
for (const testCase of record.testCases) {
  counts[testCase.kind] += 1;
  if (testCase.kind === 'validation') {
    assert.equal(failure(testCase.input.text), testCase.expected.error, testCase.name + ': refusal text');
    continue;
  }
  const report = inspectHex(testCase.input.text);
  for (const [key, expected] of Object.entries(testCase.expected)) {
    const actual = report[key];
    if (Array.isArray(expected)) {
      assert.deepEqual(actual, expected, testCase.name + ': ' + key);
    } else {
      assert.equal(actual, expected, testCase.name + ': ' + key);
    }
  }
}
assert.ok(counts.golden >= 5, 'at least five golden cases');
assert.ok(counts.boundary >= 5, 'at least five boundary cases');
assert.ok(counts.validation >= 10, 'at least ten validation cases');

// ---------- Metadata and page contract.
assert.equal(record.category, 'Video', 'category');
assert.equal(record.subcategory, 'Analysis & validation', 'subcategory');
assert.equal(record.listed, true, 'listed');
assert.equal(record.risk, 'low', 'risk');
assert.equal(record.maturity, 'draft', 'maturity');
assert.equal(record.reviewedAt, null, 'unreviewed');
assert.equal(record.sources.length, 1, 'one citation');
assert.match(record.sources[0].url, /^https:\/\/www\.itu\.int\//, 'the ITU recommendation is cited');
assert.ok(record.method.length > 900, 'method text');
assert.ok(record.description.length > 150, 'description');
assert.equal(record.aliases.length, new Set(record.aliases.map((alias) => alias.toLowerCase())).size,
  'aliases are distinct');
for (const tag of ['video', 'file-format', 'mpeg-ts', 'streaming', 'analysis-validation']) {
  assert.ok(record.tags.includes(tag), 'tag: ' + tag);
}
assert.equal(html.includes('id="ts-form"'), true, 'the form has an id');
assert.equal(/<button(?![^>]*\btype=)/.test(html), false, 'every button carries a type');
const ids = [...html.matchAll(/\sid="([^"]+)"/g)].map((match) => match[1]);
assert.equal(new Set(ids).size, ids.length, 'ids are unique');
assert.ok(!/https?:\/\/(?!www\.w3\.org\/2000\/svg)/.test(html), 'no off-site URLs in the page');
assert.ok(html.includes('novalidate'), 'the form is novalidate');
assert.ok(/<label[^>]*for="hex"/.test(html), 'the textarea is labelled');
assert.ok(/<label[^>]*for="file"/.test(html), 'the file input is labelled');
assert.ok(html.includes('aria-live="polite"'), 'results are announced');
assert.ok(html.includes('role="alert"'), 'errors are announced');
assert.ok(html.includes('min-height:44px'), 'the buttons keep a 44 px target');
assert.ok(/Ctrl\+Enter/.test(html), 'the shortcut is documented');
assert.ok(/event\.ctrlKey \|\| event\.metaKey/.test(html), 'the shortcut is wired');
assert.ok(html.includes('id="example"'), 'the example button exists');
assert.ok(html.includes('readAsArrayBuffer'), 'the file is read locally');
assert.ok(!/form\.action|fetch\(|XMLHttpRequest/.test(html), 'the page never sends the file');

// Growth pins for this cycle.
assert.equal(catalog.tools.length, 3058, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2796, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Video').length, 78, 'Video count');

console.log(`${slug}: ${record.testCases.length} catalog cases, fixtures for 188/192/204-byte framing, `
  + 'continuity, PAT/PMT, refusals and the page contract ok');
