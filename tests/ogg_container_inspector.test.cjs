/* Ogg Container Inspector: the page layout read back by an independent builder,
   every page checksum recomputed from the polynomial, the identification headers
   of five codecs, a real libogg-written Opus file, the refusals, the catalog
   cases and the page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'ogg-container-inspector';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record exists');

const startMarker = '/* oggcore:start */';
const endMarker = '/* oggcore:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(core), 'the core stays free of DOM access');
const sandbox = { Math, Number, String, Object, JSON, Uint8Array, Array, Error, isFinite, module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = OggCore;', sandbox);
const C = sandbox.module.exports;

const plain = (value) => JSON.parse(JSON.stringify(value));
const pick = (object, dotted) => dotted.split('.').reduce((value, key) => (value == null ? value : value[key]), object);
const failure = (input) => {
  try { C.parse(input); } catch (error) { return error.message; }
  return null;
};

// ---------- Exported contract.
assert.deepEqual(Object.keys(C).sort(), ['CODECS', 'ERRORS', 'LIMITS', 'crc32', 'granule', 'hex32', 'identify', 'parse']);
assert.equal(C.LIMITS.headerBytes, 27, 'the fixed page header is 27 bytes');
assert.equal(C.LIMITS.maxSegments, 255, 'one byte of segment count');
assert.equal(C.LIMITS.crcPolynomial, 0x04c11db7, 'the generator polynomial RFC 3533 names');
assert.equal(C.LIMITS.opusSampleRate, 48000, 'Opus granule positions count 48 kHz samples');
assert.equal(C.LIMITS.maxBytes, 67108864, 'the file ceiling');
assert.deepEqual(plain(C.CODECS), { opus: 'Opus', vorbis: 'Vorbis', theora: 'Theora', speex: 'Speex', flac: 'FLAC', skeleton: 'Skeleton', kate: 'Kate', unknown: 'Unrecognised' });
assert.deepEqual(plain(C.ERRORS), {
  input: "The inspector needs the file's bytes.",
  empty: 'This file is empty.',
  size: 'Files are limited to 64 MB.',
  magic: 'This file does not begin with the Ogg capture pattern, the four bytes OggS.',
  version: 'Only Ogg stream version 0 is inspected here.'
});

// ---------- An independent page builder, written from RFC 3533.
function oggCrc(bytes, zeroAt){
  let crc = 0;
  for (let i = 0; i < bytes.length; i += 1){
    const byte = (zeroAt != null && i >= zeroAt && i < zeroAt + 4) ? 0 : bytes[i];
    crc = (crc ^ (byte << 24)) >>> 0;
    for (let bit = 0; bit < 8; bit += 1){
      crc = (crc & 0x80000000) ? ((((crc << 1) >>> 0) ^ 0x04c11db7) >>> 0) : ((crc << 1) >>> 0);
    }
  }
  return crc >>> 0;
}
function build({ flags = 0, granule = 0, serial = 1, seq = 0, lacing = [], payload = Buffer.alloc(0) }){
  const header = 27 + lacing.length;
  const buf = Buffer.alloc(header + payload.length);
  buf.write('OggS', 0, 'latin1');
  buf[4] = 0;
  buf[5] = flags;
  buf.writeBigInt64LE(BigInt(granule), 6);
  buf.writeUInt32LE(serial >>> 0, 14);
  buf.writeUInt32LE(seq >>> 0, 18);
  buf[26] = lacing.length;
  for (let i = 0; i < lacing.length; i += 1) buf[27 + i] = lacing[i];
  payload.copy(buf, header);
  buf.writeUInt32LE(oggCrc(buf, 22), 22);
  return buf;
}
function opusHead({ channels = 2, preSkip = 312, rate = 48000, gain = 0, family = 0 } = {}){
  const b = Buffer.alloc(19);
  b.write('OpusHead', 0, 'latin1');
  b[8] = 1;
  b[9] = channels;
  b.writeUInt16LE(preSkip, 10);
  b.writeUInt32LE(rate, 12);
  b.writeInt16LE(gain, 16);
  b[18] = family;
  return b;
}
function vorbisId({ channels = 2, rate = 48000, nominal = 128000 } = {}){
  const b = Buffer.alloc(30);
  b[0] = 1;
  b.write('vorbis', 1, 'latin1');
  b.writeUInt32LE(0, 7);
  b[11] = channels;
  b.writeUInt32LE(rate, 12);
  b.writeInt32LE(0, 16);
  b.writeInt32LE(nominal, 20);
  b.writeInt32LE(0, 24);
  b[28] = 0xb8;
  b[29] = 1;
  return b;
}
function theoraId({ width = 320, height = 240, fpsNum = 25, fpsDen = 1, shift = 6, quality = 40 } = {}){
  const b = Buffer.alloc(42);
  b[0] = 0x80;
  b.write('theora', 1, 'latin1');
  b[7] = 3; b[8] = 2; b[9] = 1;
  b.writeUInt16BE(width / 16, 10);
  b.writeUInt16BE(height / 16, 12);
  b[14] = (width >> 16) & 255; b[15] = (width >> 8) & 255; b[16] = width & 255;
  b[17] = (height >> 16) & 255; b[18] = (height >> 8) & 255; b[19] = height & 255;
  b.writeUInt32BE(fpsNum, 22);
  b.writeUInt32BE(fpsDen, 26);
  b[32] = 1; b[35] = 1;
  const packed = ((quality << 10) | (shift << 5)) >>> 0;
  b[40] = (packed >> 8) & 255;
  b[41] = packed & 255;
  return b;
}
const u8 = (buf) => Uint8Array.from(buf);
const run = (buf) => plain(C.parse(u8(buf)));

// The checksum in the test and the one in the page must agree on a built page.
{
  const id = opusHead();
  const p = build({ flags: 0x02, serial: 77, lacing: [id.length], payload: id });
  assert.equal(C.crc32(u8(p), 0, p.length, 22, 4), oggCrc(p, 22), 'both CRC implementations agree');
  assert.equal(p.readUInt32LE(22), oggCrc(p, 22), 'the stored checksum covers the page with its CRC zeroed');
}

// ---------- Page geometry and field order.
{
  const id = opusHead({ channels: 2, preSkip: 312 });
  const audio = Buffer.alloc(363, 9);
  const p0 = build({ flags: 0x02, granule: 0, serial: 4242, seq: 0, lacing: [id.length], payload: id });
  const p1 = build({ flags: 0x04, granule: 48312, serial: 4242, seq: 1, lacing: [120, 121, 122], payload: audio });
  const result = run(Buffer.concat([p0, p1]));
  assert.equal(result.ok, true);
  assert.equal(result.version, 0);
  assert.equal(result.pageCount, 2);
  assert.equal(result.pages[0].offset, 0);
  assert.equal(result.pages[0].size, 27 + 1 + 19, 'the first page is header plus one lacing value plus the packet');
  assert.equal(result.pages[0].bos, true);
  assert.equal(result.pages[1].offset, result.pages[0].size);
  assert.equal(result.pages[1].segments, 3);
  assert.equal(result.pages[1].payloadBytes, 363, 'lacing values sum to the payload: 120 + 121 + 122');
  assert.equal(result.pages[1].size, 27 + 3 + 363);
  assert.equal(result.pages[1].packets, 3, 'three lacing values below 255 end three packets');
  assert.equal(result.pages[1].granule, 48312);
  assert.equal(result.pages[1].sequence, 1);
  assert.equal(result.pages[1].serial, 4242);
  assert.equal(result.pages[1].crc, oggCrc(Buffer.concat([p0, p1]).subarray(result.pages[1].offset), 22));
  assert.equal(result.pages[1].crcOk, true);
  assert.equal(result.pages[1].eos, true);
  assert.equal(result.crcFailures, 0);
  assert.equal(result.warningCount, 0);
  assert.equal(result.summary.codec, 'opus');
  assert.equal(result.summary.codecLabel, 'Opus');
  assert.equal(result.summary.channels, 2);
  assert.equal(result.summary.sampleRate, 48000);
  assert.equal(result.summary.durationSeconds, (48312 - 312) / 48000);
  assert.equal(result.streams[0].preSkip, 312);
  assert.equal(result.streams[0].inputSampleRate, 48000);
  assert.equal(result.streams[0].outputGain, 0);
  assert.equal(result.streams[0].mappingFamily, 0);
  assert.equal(result.streams[0].packets, 4);
  assert.equal(result.streams[0].pages, 2);
  assert.equal(result.streams[0].lastGranule, 48312);
  assert.equal(result.summary.payloadBytes, 19 + 363);
}

// The granule position is a signed 64-bit little-endian field.
{
  const id = opusHead();
  const p = build({ flags: 0x02, granule: -1, serial: 5, lacing: [255], payload: Buffer.alloc(255) });
  assert.equal(run(p).pages[0].granule, -1, 'the all-ones granule position reads as minus one');
  const bytes = new Uint8Array(27 + 1 + 255);
  bytes.set(p);
  assert.equal(C.granule(bytes, 6), -1);
}
// A granule position above 2^32 uses both halves.
{
  const bytes = new Uint8Array(14);
  bytes[6] = 0x00; bytes[7] = 0x00; bytes[8] = 0x00; bytes[9] = 0x00;
  bytes[10] = 0x01; bytes[11] = 0; bytes[12] = 0; bytes[13] = 0;
  assert.equal(C.granule(bytes, 6), 4294967296, 'the high word counts 2^32 samples');
}

// ---------- Codec identification.
{
  const opus = plain(C.identify(u8(opusHead({ channels: 6, preSkip: 3840, rate: 44100, gain: -512, family: 1 })), 0, 19));
  assert.equal(opus.codec, 'opus');
  assert.equal(opus.version, 1);
  assert.equal(opus.channels, 6);
  assert.equal(opus.preSkip, 3840);
  assert.equal(opus.inputSampleRate, 44100);
  assert.equal(opus.outputGain, -512, 'the Q7.8 gain is signed');
  assert.equal(opus.mappingFamily, 1);

  const vorbis = plain(C.identify(u8(vorbisId({ channels: 2, rate: 44100, nominal: 128000 })), 0, 30));
  assert.equal(vorbis.codec, 'vorbis');
  assert.equal(vorbis.channels, 2);
  assert.equal(vorbis.sampleRate, 44100);
  assert.equal(vorbis.bitrateNominal, 128000);

  const theora = plain(C.identify(u8(theoraId({ width: 320, height: 240, fpsNum: 30000, fpsDen: 1001 })), 0, 42));
  assert.equal(theora.codec, 'theora');
  assert.equal(theora.width, 320);
  assert.equal(theora.height, 240);
  assert.equal(theora.fpsNumerator, 30000, 'the frame rate is stored in network byte order');
  assert.equal(theora.fpsDenominator, 1001);
  assert.equal(theora.keyframeShift, 6);
  assert.equal(theora.quality, 40);

  assert.equal(plain(C.identify(u8(Buffer.from('OpusTags', 'latin1')), 0, 8)).codec, 'unknown', 'a comment header is not an identification header');
  assert.equal(plain(C.identify(u8(Buffer.alloc(30, 0xaa)), 0, 30)).codec, 'unknown');
}

// Theora frame numbers: the keyframe part plus the frames since it.
{
  const id = theoraId({ fpsNum: 15, fpsDen: 1, shift: 6 });
  for (const [granule, frames] of [[74, 11], [63, 0 + 63], [128 + 3, 2 + 3], [0, 0]]){
    const p0 = build({ flags: 0x02, serial: 9, lacing: [id.length], payload: id });
    const p1 = build({ flags: 0x04, granule, serial: 9, seq: 1, lacing: [10], payload: Buffer.alloc(10) });
    const result = run(Buffer.concat([p0, p1]));
    const expected = ((granule >> 6) + (granule & 63)) / 15;
    assert.ok(Math.abs(result.summary.durationSeconds - expected) < 1e-12, 'theora granule ' + granule + ' is ' + frames + ' frames');
  }
}

// ---------- Checksum and structure warnings.
{
  const id = opusHead();
  const p0 = build({ flags: 0x02, serial: 6, lacing: [id.length], payload: id });
  const p1 = build({ flags: 0x04, granule: 480, serial: 6, seq: 1, lacing: [12], payload: Buffer.alloc(12, 1) });
  const damaged = Buffer.from(p1);
  damaged[27 + 1 + 2] ^= 0x40;
  const result = run(Buffer.concat([p0, damaged]));
  assert.equal(result.crcFailures, 1);
  assert.equal(result.pages[1].crcOk, false);
  assert.equal(result.warnings[0], 'Page 1 at byte ' + p0.length + ' fails its CRC-32 check.');
}
{
  const id = opusHead();
  const p0 = build({ flags: 0x02, serial: 61, lacing: [id.length], payload: id });
  const p1 = build({ flags: 0x04, granule: 480, serial: 61, seq: 4, lacing: [12], payload: Buffer.alloc(12, 1) });
  const result = run(Buffer.concat([p0, p1]));
  assert.equal(result.warnings[0], 'Stream 61 jumps from sequence 0 to 4.');
}
{
  const id = opusHead();
  const p0 = build({ flags: 0x02, serial: 62, lacing: [id.length], payload: id });
  const p1 = build({ flags: 0x05, granule: 480, serial: 62, seq: 1, lacing: [12], payload: Buffer.alloc(12, 1) });
  const result = run(Buffer.concat([p0, p1]));
  assert.equal(result.warnings[0], 'Page 1 is marked continued, but the stream had no open packet.');
}
{
  const id = opusHead();
  const p0 = build({ flags: 0x02, serial: 63, lacing: [id.length], payload: id });
  const p1 = build({ flags: 0, granule: 0, serial: 63, seq: 1, lacing: [255], payload: Buffer.alloc(255) });
  const p2 = build({ flags: 0x04, granule: 960, serial: 63, seq: 2, lacing: [12], payload: Buffer.alloc(12, 1) });
  const result = run(Buffer.concat([p0, p1, p2]));
  assert.equal(result.warnings[0], 'Page 2 follows an open packet but is not marked continued.');
  assert.equal(result.pages[1].packets, 0, 'a page that ends on 255 completes no packet');
}
{
  const id = opusHead();
  const p0 = build({ flags: 0x02, serial: 64, lacing: [id.length], payload: id });
  const result = run(p0);
  assert.equal(result.warningCount, 1);
  assert.equal(result.warnings[0], 'Stream 64 has no end-of-stream page.');
}
{
  const id = opusHead();
  const p0 = build({ flags: 0x02, serial: 65, lacing: [id.length], payload: id });
  const p1 = build({ flags: 0x04, granule: 480, serial: 65, seq: 1, lacing: [40], payload: Buffer.alloc(40) });
  const cut = Buffer.concat([p0, p1.subarray(0, 9)]);
  const result = run(cut);
  assert.equal(result.pageCount, 1, 'the complete page is kept');
  assert.equal(result.trailingBytes, 9, 'the cut tail is counted, not parsed');
  assert.equal(result.warnings[0], 'The file ends inside a page header at byte ' + p0.length + '.');
}
{
  const id = opusHead();
  const p0 = build({ flags: 0x02, serial: 66, lacing: [id.length], payload: id });
  const p1 = build({ flags: 0x04, granule: 480, serial: 66, seq: 1, lacing: [10], payload: Buffer.alloc(10) });
  const result = run(Buffer.concat([p0, p1, Buffer.alloc(30, 0x58)]));
  assert.equal(result.pageCount, 2);
  assert.equal(result.trailingBytes, 30);
  assert.equal(result.warnings[0], 'No capture pattern at byte ' + (p0.length + p1.length) + ', so page reading stopped there.');
}
{
  const id = opusHead();
  const p0 = build({ flags: 0x82, serial: 67, lacing: [id.length], payload: id });
  const result = run(p0);
  assert.equal(result.warnings[0], 'Page 0 sets header flag bits that RFC 3533 does not define.');
  assert.equal(result.pages[0].bos, true, 'the defined bits still read normally');
}

// ---------- Refusals.
assert.equal(failure(undefined), C.ERRORS.input);
assert.equal(failure(new Uint8Array(0)), C.ERRORS.empty);
assert.equal(failure(u8(Buffer.from('RIFFxxxxWAVE', 'latin1'))), C.ERRORS.magic);
{
  const id = opusHead();
  const p = build({ flags: 0x02, serial: 68, lacing: [id.length], payload: id });
  p[4] = 2;
  p.writeUInt32LE(oggCrc(p, 22), 22);
  assert.equal(failure(u8(p)), C.ERRORS.version);
}
assert.equal(failure(new Uint8Array(C.LIMITS.maxBytes + 1)), C.ERRORS.size);

// ---------- A real file written by libogg: a 60 ms stereo Opus stream.
{
  const fixture = Buffer.from(
    'T2dnUwACAAAAAAAAAAB+xw4NAAAAABW7GuYBE09wdXNIZWFkAQI4AYC7AAAAAABPZ2dTAAAAAAAAAAAAAH7HDg0BAAAA5iHvuwE8' +
    'T3B1c1RhZ3MMAAAATGF2ZjYzLjEuMTAxAQAAABwAAABlbmNvZGVyPUxhdmM2My4xLjEwMSBsaWJvcHVzT2dnUwAEeAwAAAAAAAB+xw4N' +
    'AgAAAJgQy5ICNSAY4LiNEVFWIzjgA3L8caTYv48/ECdkIyongBowm1WPVyam6fOR3Y+Vx1S/+3xoyaeVZu6+kBgBmFqwS5QCCba2o/7tS' +
    '+9Ifr79g5odz9pA7inmQqU2', 'base64');
  assert.equal(fixture.length, 249, 'the fixture is the file ffmpeg and libopus produced');
  const result = run(fixture);
  assert.equal(result.pageCount, 3);
  assert.equal(result.crcFailures, 0, 'every page of a libogg file verifies against this CRC implementation');
  for (const page of result.pages) assert.equal(page.crcOk, true, 'page ' + page.index + ' checksum');
  assert.equal(result.summary.codec, 'opus');
  assert.equal(result.summary.channels, 2);
  assert.equal(result.summary.sampleRate, 48000);
  assert.equal(result.streams[0].preSkip, 312);
  assert.ok(Math.abs(result.summary.durationSeconds - 0.06) < 1e-12, 'the granule position minus pre-skip is 60 ms');
  assert.equal(result.pages[2].granule, 3192);
  assert.equal(result.pages[0].payloadBytes, 19, 'the identification header is alone on the first page');
  assert.equal(result.streams[0].packets, 4);
  assert.equal(result.summary.pageCount, 3);
}

// ---------- Catalog cases.
assert.equal(record.testCases.length, 24, 'the record ships twenty-four cases');
const attempt = (input) => {
  if (input.missing) return C.parse(undefined);
  if (input.alloc) return C.parse(new Uint8Array(input.alloc));
  const bytes = Buffer.from(input.hex, 'hex');
  assert.equal(bytes.length * 2, input.hex.length, 'the fixture is whole bytes');
  const array = u8(bytes);
  return input.call === 'identify' ? C.identify(array, 0, array.length) : C.parse(array);
};
let kinds = { golden: 0, boundary: 0, validation: 0 };
let checked = 0;
for (const testCase of record.testCases){
  kinds[testCase.kind] += 1;
  let result = null;
  let message = null;
  try { result = plain(attempt(testCase.input)); } catch (error){ message = error.message; }
  if (testCase.expectedError){
    assert.equal(message, testCase.expectedError, testCase.name);
    continue;
  }
  assert.equal(message, null, testCase.name + ' should compute: ' + message);
  for (const [target, expected] of Object.entries(testCase.expected)){
    const actual = pick(result, target);
    if (typeof expected === 'number' && typeof actual === 'number'){
      assert.ok(Math.abs(actual - expected) <= 1e-9 * Math.max(1, Math.abs(expected)),
        `${testCase.name}: ${target} ${actual} vs ${expected}`);
    } else {
      assert.equal(actual, expected, `${testCase.name}: ${target}`);
    }
    checked += 1;
  }
}
assert.deepEqual(kinds, { golden: 6, boundary: 6, validation: 12 }, 'case mix');
assert.ok(checked >= 100, 'the cases replay many fields: ' + checked);

// ---------- Counts the release ships.
assert.equal(catalog.tools.length, 3102, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2840, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Audio').length, 81, 'Audio count');

// ---------- Uniqueness.
const others = catalog.tools.filter((tool) => tool.slug !== slug);
assert.ok(!others.some((tool) => tool.name.toLowerCase() === record.name.toLowerCase()), 'the name is new');
const aliases = new Set(others.flatMap((tool) => (tool.aliases || []).map((alias) => alias.toLowerCase())));
for (const alias of record.aliases) assert.ok(!aliases.has(alias.toLowerCase()), 'alias reused: ' + alias);
const tagSets = new Set(others.map((tool) => (tool.tags || []).slice().sort().join('|')));
assert.ok(!tagSets.has(record.tags.slice().sort().join('|')), 'the tag set is reused');
for (const tool of others){
  const blob = (tool.slug + ' ' + tool.name + ' ' + (tool.aliases || []).join(' ')).toLowerCase();
  assert.ok(!/(?<![a-z])(ogg|opus|vorbis|theora)(?![a-z])/.test(blob), 'an Ogg concept already exists: ' + tool.slug);
}
const conversions = JSON.parse(fs.readFileSync(path.join(root, 'data/generated-conversion-tools.json'), 'utf8'));
assert.ok(JSON.stringify(conversions).indexOf(slug) === -1, 'not a conversion redirect');
const workbenches = JSON.parse(fs.readFileSync(path.join(root, 'data/formula-workbenches.json'), 'utf8'));
assert.ok(JSON.stringify(workbenches).indexOf(slug) === -1, 'not a formula workbench');

// ---------- The record itself.
assert.equal(record.category, 'Audio');
assert.equal(record.subcategory, 'Analysis & validation');
assert.equal(record.listed, true);
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.equal(record.reviewedAt, null);
assert.ok(record.method.length > 1500, 'the method is documented');
for (const term of ['RFC 3533', 'OggS', 'segment-table', 'lacing', '0x04c11db7', 'granule position', 'OpusHead', 'pre-skip']) {
  assert.ok(record.method.indexOf(term) > -1, 'the method names ' + term);
}
assert.ok(record.description.length > 140 && record.description.length < 400, 'the description is a summary');
assert.ok(record.sources.length >= 3, 'at least three sources');
for (const source of record.sources){
  assert.ok(/^https:\/\//.test(source.url), 'absolute https source: ' + source.url);
  assert.ok(source.title.length > 20, 'the source has a specific title');
}
assert.ok(record.sources.some((source) => source.url === 'https://www.rfc-editor.org/rfc/rfc3533'), 'RFC 3533 is cited');
assert.ok(record.sources.some((source) => source.url === 'https://www.rfc-editor.org/rfc/rfc7845'), 'RFC 7845 is cited');
assert.ok(!('testCaseCount' in record), 'testCaseCount belongs to tool-meta');

// ---------- Page contract.
const markupIds = [...html.matchAll(/\sid="([^"]+)"/g)].map((match) => match[1]);
assert.equal(new Set(markupIds).size, markupIds.length, 'no duplicate element ids');
const requestedIds = [...html.matchAll(/getElementById\(['"]([^'"]+)['"]\)/g)].map((match) => match[1]);
assert.ok(requestedIds.length >= 8, 'the page looks up its controls');
for (const id of requestedIds) assert.ok(markupIds.includes(id), 'script looks up a missing element id: ' + id);
for (const field of ['in-file', 'file-name', 'file-size', 'err', 'out', 'inspect', 'reset-button']){
  assert.ok(new RegExp(`id="${field}"`).test(html), 'present control: ' + field);
}
assert.ok(/<label class="drop" id="drop" for="in-file">/.test(html), 'the drop zone is a label for the file input');
assert.ok(/type="file" id="in-file" accept="[^"]*\.opus/.test(html), 'the input accepts Ogg audio');
assert.ok(/aria-live="polite"/.test(html), 'results are announced');
assert.ok(/role="alert"/.test(html), 'errors are announced');
assert.ok(/\/assets\/style\.css/.test(html), 'shared stylesheet');
assert.ok(/\/assets\/theme-init\.js/.test(html) && /\/assets\/app\.js/.test(html), 'shared scripts');
assert.ok(/<main\b/.test(html) && /<h1>/.test(html), 'landmark and heading');
assert.ok(/focus-visible/.test(html), 'keyboard focus is visible');
assert.ok(/overflow-wrap:anywhere/.test(html), 'long values wrap instead of clipping');
assert.ok(/\[hidden\]\{display:none!important\}/.test(html), 'hidden panels stay hidden');
assert.ok(/\.scroll\{overflow-x:auto/.test(html), 'wide tables scroll inside their own box');
assert.ok(!/class="back"/.test(html), 'the shell injects the breadcrumb');
assert.ok(!/fetch\s*\(|XMLHttpRequest|localStorage|sessionStorage|indexedDB|sendBeacon|new Function|eval\s*\(/.test(html),
  'no network, storage or dynamic evaluation');
assert.ok(!/https?:\/\//.test(html), 'no external URLs on the page');
assert.ok(!/<img\b/.test(html), 'no image is loaded');
assert.ok(!/[^\x00-\x7F]/.test(html), 'the page source stays ASCII');
assert.ok(/type="submit"/.test(html) && /type="button"/.test(html), 'buttons declare their type');
assert.ok(/file\.arrayBuffer\(\)/.test(html), 'the file is read as bytes');
assert.ok(/core\.parse\(state\.bytes\)/.test(html), 'the page hands the bytes to the core');
assert.ok(/file\.size > core\.LIMITS\.maxBytes/.test(html), 'the page refuses oversized files before reading them');
assert.ok(/Core\b|OggCore/.test(core) && /crc32/.test(core), 'the core carries the checksum');
assert.ok(!/Buffer|require\(/.test(core), 'the core uses no Node API');
