/* FLV Tag Inspector: the header and tag framing read back by an independent
   builder, the sequence-parameter-set arithmetic written out from the field
   order, the AMF script records, the refusals, the catalog cases and the page
   contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'flv-tag-inspector';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record exists');

const startMarker = '/* flvcore:start */';
const endMarker = '/* flvcore:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(core), 'the core stays free of DOM access');
const sandbox = {
  Math, Number, String, Object, JSON, Uint8Array, Array, Error, isFinite, RegExp, parseInt,
  DataView, ArrayBuffer, module: {},
};
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = FlvCore;', sandbox);
const C = sandbox.module.exports;

const plain = (value) => JSON.parse(JSON.stringify(value));
const pick = (object, dotted) => dotted.split('.').reduce((value, key) => (value == null ? value : value[key]), object);
const failure = (input) => {
  try { C.parse(input); } catch (error) { return error.message; }
  return null;
};

// ---------- Exported contract.
assert.deepEqual(Object.keys(C).sort(),
  ['AUDIO_FORMATS', 'AVC_PROFILES', 'ERRORS', 'FRAME_TYPES', 'LIMITS', 'TAG_TYPES', 'VIDEO_CODECS', 'parse', 'parseSps']);
assert.equal(C.LIMITS.maxBytes, 67108864, 'the cap is 64 MB');
assert.equal(C.LIMITS.shownTags, 200, 'the table shows two hundred tags');

// ---------- A bit writer, so an SPS is built from the field order rather than copied.
function bitWriter(){
  const bytes = [];
  let value = 0;
  let used = 0;
  return {
    write(bits, count){
      for (let i = count - 1; i >= 0; i -= 1){
        value = (value << 1) | ((bits >> i) & 1);
        used += 1;
        if (used === 8){ bytes.push(value & 0xff); value = 0; used = 0; }
      }
    },
    ue(number){
      const binary = (number + 1).toString(2);
      this.write(0, binary.length - 1);
      for (const digit of binary) this.write(Number(digit), 1);
    },
    se(number){
      this.ue(number > 0 ? number * 2 - 1 : -number * 2);
    },
    finish(){
      if (used > 0) bytes.push((value << (8 - used)) & 0xff);
      return bytes;
    },
  };
}

function emulationPrevent(bytes){
  const out = [];
  let zeros = 0;
  for (const byte of bytes){
    if (zeros >= 2 && byte <= 0x03){ out.push(0x03); zeros = 0; }
    out.push(byte);
    zeros = byte === 0 ? zeros + 1 : 0;
  }
  return out;
}

// Writes the fields of a sequence parameter set in the order the standard lists them.
function makeSps({ profile = 66, compatibility = 0, level = 30, chroma = 1, widthMbs = 20, heightMapUnits = 15,
  frameMbsOnly = 1, crop = [0, 0, 0, 0] } = {}){
  const bits = bitWriter();
  bits.write(profile, 8);
  bits.write(compatibility, 8);
  bits.write(level, 8);
  bits.ue(0);
  if ([100, 110, 122, 244].includes(profile)){
    bits.ue(chroma);
    if (chroma === 3) bits.write(0, 1);
    bits.ue(0);
    bits.ue(0);
    bits.write(0, 1);
    bits.write(0, 1);
  }
  bits.ue(0);
  bits.ue(0);
  bits.ue(0);
  bits.ue(0);
  bits.write(1, 1);
  bits.ue(widthMbs - 1);
  bits.ue(heightMapUnits - 1);
  bits.write(frameMbsOnly, 1);
  if (frameMbsOnly === 0) bits.write(0, 1);
  bits.write(1, 1);
  const cropped = crop.some((value) => value !== 0);
  bits.write(cropped ? 1 : 0, 1);
  if (cropped) for (const offset of crop) bits.ue(offset);
  bits.write(0, 1);
  bits.write(0x80, 8);
  const payload = emulationPrevent(bits.finish());
  return { bytes: [0x67, ...payload], payload };
}

function makeConfig(sps, { lengthSize = 4, ppsCount = 1 } = {}){
  const out = [1, sps.bytes[1], sps.bytes[2], sps.bytes[3], 0xfc | (lengthSize - 1), 0xe0 | 1];
  out.push((sps.bytes.length >> 8) & 0xff, sps.bytes.length & 0xff);
  for (const byte of sps.bytes) out.push(byte);
  out.push(ppsCount, 0x00, 0x02, 0x68, 0xee, 0x3c, 0x80);
  return out;
}

// ---------- An independent FLV writer, built from Annex E field by field.
function flvHeader(flags = 0x05){
  return [0x46, 0x4c, 0x56, 0x01, flags, 0, 0, 0, 9];
}

function bigEndian(value, width){
  const out = [];
  for (let i = width - 1; i >= 0; i -= 1) out.push((value >> (i * 8)) & 0xff);
  return out;
}

function tagBytes(type, payload, { timestamp = 0, streamId = 0, filter = 0, previous } = {}){
  const out = [(type & 0x1f) | (filter << 5)];
  out.push(...bigEndian(payload.length, 3));
  out.push(...bigEndian(timestamp & 0xffffff, 3));
  out.push((timestamp >> 24) & 0xff);
  out.push(...bigEndian(streamId, 3));
  out.push(...payload);
  out.push(...bigEndian(previous === undefined ? payload.length + 11 : previous, 4));
  return out;
}

function amfString(text){
  const raw = Buffer.from(text, 'utf8');
  return [0x02, (raw.length >> 8) & 0xff, raw.length & 0xff, ...raw];
}

function amfNumber(value){
  const buffer = Buffer.alloc(8);
  buffer.writeDoubleBE(value, 0);
  return [0x00, ...buffer];
}

function amfBool(value){
  return [0x01, value ? 1 : 0];
}

function amfEcma(pairs){
  const out = [0x08, ...bigEndian(pairs.length, 4)];
  for (const [name, value] of pairs) out.push(...amfString(name).slice(1), ...value);
  return [...out, 0x00, 0x00, 0x09];
}

function scriptTag(pairs, name = 'onMetaData'){
  return tagBytes(18, [...amfString(name), ...amfEcma(pairs)]);
}

function file(parts){
  return new Uint8Array([...flvHeader(), 0, 0, 0, 0, ...parts.flat()]);
}

// ---------- Header and framing.
const sps = makeSps();
const config = makeConfig(sps);
const basic = file([
  scriptTag([['duration', amfNumber(2)], ['width', amfNumber(320)], ['stereo', amfBool(true)]]),
  tagBytes(9, [0x17, 0x00, 0, 0, 0, ...config], { timestamp: 0 }),
  tagBytes(9, [0x27, 0x01, 0, 0, 0, 0, 0, 0, 3, 0x41, 0x9a, 0x22], { timestamp: 66 }),
  tagBytes(8, [0x2f, 0x01, 0x11, 0x22], { timestamp: 23 }),
]);
const parsed = C.parse(basic);
assert.equal(parsed.header.signature, 'FLV');
assert.equal(parsed.header.version, 1);
assert.equal(parsed.header.dataOffset, 9);
assert.equal(parsed.header.hasAudio, true);
assert.equal(parsed.header.hasVideo, true);
assert.equal(parsed.summary.previousTagSize0, 0, 'the first previous-tag size is read');
assert.equal(parsed.summary.tagCount, 4);
assert.deepEqual(plain(parsed.tags.map((tag) => tag.type)), [18, 9, 9, 8]);
assert.deepEqual(plain(parsed.tags.map((tag) => tag.timestamp)), [0, 0, 66, 23]);
for (const tag of parsed.tags){
  assert.equal(tag.previousTagSize, tag.dataSize + 11, 'the back-pointer matches the tag size');
  assert.equal(tag.previousOk, true);
  assert.equal(tag.streamId, 0);
}
assert.equal(parsed.summary.width, 320, 'the SPS gives the width');
assert.equal(parsed.summary.height, 240, 'the SPS gives the height');
assert.equal(parsed.summary.keyframes, 1);
assert.equal(parsed.summary.metadataKeyCount, 3);
assert.deepEqual(plain(parsed.metadata), { duration: 2, width: 320, stereo: true });
assert.equal(parsed.summary.durationSeconds, 2);
assert.equal(parsed.summary.durationSource, 'metadata');
assert.equal(parsed.metadataRows.find((row) => row.key === 'stereo').value, 'true');
assert.equal(parsed.tags[2].video.naluCount, 1, 'one length-prefixed NALU');
assert.equal(parsed.tags[2].video.codecLabel, 'AVC (H.264)');
assert.equal(parsed.tags[3].audio.channels, 2, 'the stereo bit sets two channels');
assert.equal(parsed.tags[3].audio.rateLabel, '44 kHz');
assert.equal(parsed.warningCount, 0);

// ---------- The sequence parameter set arithmetic, from the standard's formulas.
// 21 macroblocks are 336 pixels and 16 map units are 256 lines; 4:2:0 crops in
// two-pixel units, so seven columns each side take 14 off each axis.
const cropped = makeSps({ widthMbs: 21, heightMapUnits: 16, crop: [0, 7, 0, 7] });
const croppedSps = C.parseSps(new Uint8Array(cropped.bytes), 1, cropped.bytes.length);
assert.equal(croppedSps.width, 322);
assert.equal(croppedSps.height, 242);
assert.equal(croppedSps.chromaFormat, 1);
// 1080 lines on an interlaced-capable frame of 17 map units would need the
// frame_mbs_only flag; progressive 68 units are 1088 lines and the four-line
// bottom crop brings them to 1080.
const hd = makeSps({ widthMbs: 120, heightMapUnits: 68, crop: [0, 0, 0, 4] });
const hdSps = C.parseSps(new Uint8Array(hd.bytes), 1, hd.bytes.length);
assert.equal(hdSps.width, 1920);
assert.equal(hdSps.height, 1080);
assert.equal(hdSps.codecString, 'avc1.42001E', 'RFC 6381 hex from profile, compatibility and level');
const constrained = makeSps({ compatibility: 0xc0, level: 31, widthMbs: 20, heightMapUnits: 15 });
const constrainedSps = C.parseSps(new Uint8Array(constrained.bytes), 1, constrained.bytes.length);
assert.equal(constrainedSps.codecString, 'avc1.42C01F', 'the constraint flags keep their byte');
assert.equal(constrainedSps.profileLabel, 'Baseline');
// 4:4:4 crops in one-pixel units on both axes.
const full = makeSps({ profile: 244, chroma: 3, widthMbs: 20, heightMapUnits: 15, crop: [1, 1, 1, 1] });
const fullSps = C.parseSps(new Uint8Array(full.bytes), 1, full.bytes.length);
assert.equal(fullSps.chromaFormat, 3);
assert.equal(fullSps.width, 318);
assert.equal(fullSps.height, 238);
assert.equal(fullSps.profileLabel, 'High 4:4:4 Predictive');
// 4:2:2 keeps the two-pixel horizontal unit but crops one line at a time.
const prof422 = makeSps({ profile: 122, chroma: 2, widthMbs: 20, heightMapUnits: 15, crop: [0, 2, 0, 1] });
const sps422 = C.parseSps(new Uint8Array(prof422.bytes), 1, prof422.bytes.length);
assert.equal(sps422.width, 316);
assert.equal(sps422.height, 239);

// ---------- Timestamps, stream IDs and back-pointers.
const extended = file([tagBytes(9, [0x17, 0x00, 0, 0, 0, ...config], { timestamp: 0x01234567 })]);
assert.equal(C.parse(extended).tags[0].timestamp, 0x01234567, 'the eighth byte is the high timestamp byte');
const streamId = file([tagBytes(9, [0x17, 0x00, 0, 0, 0, ...config], { streamId: 7 })]);
assert.equal(C.parse(streamId).tags[0].streamId, 7);
assert.match(C.parse(streamId).warnings[0], /stream ID 7/);
const mismatched = file([tagBytes(9, [0x17, 0x00, 0, 0, 0, ...config], { previous: 12 })]);
const bad = C.parse(mismatched);
assert.equal(bad.tags[0].previousOk, false);
assert.equal(bad.tags[0].previousTagSize, 12);
assert.equal(bad.warningCount, 1);
// A tag with a zero-byte payload still steps forward by its back-pointer.
const emptyTag = file([tagBytes(9, [])]);
assert.equal(C.parse(emptyTag).tags.length, 1, 'an empty payload is a tag');

// ---------- Audio and video tag headers.
const audioCases = C.parse(file([
  tagBytes(8, [0x2a, 0x00]),
  tagBytes(8, [0xaf, 0x01, 0x00]),
  tagBytes(8, [0x8f, 0x00]),
  tagBytes(8, [0x00, 0x00]),
]));
assert.equal(audioCases.tags[0].audio.formatLabel, 'MP3');
assert.equal(audioCases.tags[0].audio.rateLabel, '22 kHz');
assert.equal(audioCases.tags[0].audio.channels, 1);
assert.equal(audioCases.tags[1].audio.aacPacketType, 1, 'AAC raw frame');
assert.equal(audioCases.tags[2].audio.formatLabel, 'G.711 mu-law');
assert.equal(audioCases.tags[3].audio.formatLabel, 'Linear PCM, platform endian');
assert.equal(audioCases.summary.audioFormatLabel, 'MP3', 'the first audio tag names the stream');
const videoCases = C.parse(file([
  tagBytes(9, [0x12, 0x00]),
  tagBytes(9, [0x25, 0x00]),
  tagBytes(9, [0x46, 0x00]),
]));
assert.equal(videoCases.tags[0].video.frameTypeLabel, 'Key frame');
assert.equal(videoCases.tags[0].video.codecLabel, 'Sorenson H.263');
assert.equal(videoCases.tags[1].video.codecLabel, 'On2 VP6 with alpha');
assert.equal(videoCases.tags[1].keyframe, false);
assert.equal(videoCases.tags[2].video.codecLabel, 'Screen video v2');
assert.equal(videoCases.summary.keyframes, 1);

// ---------- Script data.
const nested = C.parse(file([tagBytes(18, [...amfString('onMetaData'), 0x08, 0, 0, 0, 2,
  ...amfString('duration').slice(1), ...amfNumber(1.5),
  ...amfString('tags').slice(1), 0x03, ...amfString('encoder').slice(1), ...amfString('x264'),
  0x00, 0x00, 0x09, 0x00, 0x00, 0x09])]));
assert.equal(nested.summary.metadataKeyCount, 2);
assert.equal(nested.summary.durationSeconds, 1.5);
assert.equal(nested.metadataRows.find((row) => row.key === 'tags').value, '{object}');
assert.equal(nested.summary.durationSource, 'metadata');
const stringValue = C.parse(file([tagBytes(18, [...amfString('onMetaData'), 0x08, 0, 0, 0, 1,
  ...amfString('creationdate').slice(1), ...amfString('2024-01-01'), 0x00, 0x00, 0x09])]));
assert.equal(stringValue.metadataRows[0].value, '2024-01-01');
assert.equal(stringValue.summary.durationSeconds, 0, 'no duration leaves the timestamps to speak');
assert.equal(stringValue.summary.durationSource, 'timestamps');
const broken = C.parse(file([tagBytes(18, [...amfString('onMetaData'), 0x63, 0x00])]));
assert.match(broken.tags[0].script.error, /unsupported AMF type 99/);
assert.equal(broken.summary.metadataKeyCount, 0);
assert.equal(broken.warningCount, 0, 'a bad script record is reported on the tag, not as a file warning');

// ---------- Truncation, filters and reserved types.
const whole = file([tagBytes(9, [0x17, 0x00, 0, 0, 0, ...config])]);
const cut = whole.slice(0, whole.length - 3);
const truncated = C.parse(cut);
assert.equal(truncated.summary.truncated, true);
assert.equal(truncated.tags.length, 1);
assert.equal(truncated.tags[0].truncated, true, 'the last tag is cut off');
assert.equal(truncated.tags[0].previousTagSize, null);
assert.equal(truncated.summary.width, 320, 'the header still decodes inside a cut tag');
const filtered = C.parse(file([tagBytes(9, [0x17, 0x00, 0, 0, 0, ...config], { filter: 1 })]));
assert.equal(filtered.tags[0].filter, 1);
assert.equal(filtered.tags[0].detail, 'encrypted');
assert.equal(filtered.summary.videoCodecLabel, null, 'a filtered payload is not decoded');
assert.match(filtered.warnings[0], /filter bit/);
const reserved = C.parse(file([tagBytes(31, [0x00, 0x01])]));
assert.equal(reserved.tags[0].typeLabel, 'Type 31');
assert.equal(reserved.summary.otherTags, 1);
assert.equal(reserved.summary.videoTags, 0);

// ---------- Refusals.
assert.equal(failure(undefined), C.ERRORS.input);
assert.equal(failure(new Uint8Array(0)), C.ERRORS.empty);
assert.equal(failure(new Uint8Array(67108865)), C.ERRORS.size);
assert.equal(failure(new Uint8Array([0x46, 0x4c, 0x56, 1, 5, 0, 0, 0])), C.ERRORS.short);
assert.equal(failure(new Uint8Array([0x46, 0x4c, 0x41, 1, 5, 0, 0, 0, 9])), C.ERRORS.signature);
assert.equal(failure(new Uint8Array([0x46, 0x4c, 0x56, 1, 5, 0, 0, 0, 8])), C.ERRORS.offsetLow);
assert.equal(failure(new Uint8Array([0x46, 0x4c, 0x56, 1, 5, 0, 0, 0, 40])), C.ERRORS.offsetHigh);
assert.equal(failure(new Uint8Array([0x46, 0x4c, 0x56, 1, 5, 0, 0, 1, 0, 0])), C.ERRORS.offsetHigh,
  'a data offset of 256 in a ten-byte input is refused');
assert.equal(failure(new Uint8Array([0x46, 0x4c, 0x56])), C.ERRORS.short);

// ---------- Catalog fixtures replay through the page core.
assert.equal(record.testCases.length, 26, 'the record ships twenty-six cases');
const attempt = (input) => {
  if (input.missing) return C.parse(undefined);
  if (input.alloc) return C.parse(new Uint8Array(input.alloc));
  const bytes = Buffer.from(input.hex, 'hex');
  assert.equal(bytes.length * 2, input.hex.length, 'the fixture is whole bytes');
  return C.parse(new Uint8Array(bytes));
};
const kinds = { golden: 0, boundary: 0, validation: 0 };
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
      assert.deepEqual(actual, expected, `${testCase.name}: ${target}`);
    }
    checked += 1;
  }
}
assert.deepEqual(kinds, { golden: 6, boundary: 6, validation: 14 }, 'case mix');
assert.ok(checked >= 60, 'the cases replay many fields: ' + checked);

// ---------- Counts the release ships.
assert.equal(catalog.tools.length, 3107, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2845, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Video').length, 79, 'Video count');

// ---------- Uniqueness.
const others = catalog.tools.filter((tool) => tool.slug !== slug);
assert.ok(!others.some((tool) => tool.name.toLowerCase() === record.name.toLowerCase()), 'the name is new');
const aliases = new Set(others.flatMap((tool) => (tool.aliases || []).map((alias) => alias.toLowerCase())));
for (const alias of record.aliases) assert.ok(!aliases.has(alias.toLowerCase()), 'alias reused: ' + alias);
const tagSets = new Set(others.map((tool) => (tool.tags || []).slice().sort().join('|')));
assert.ok(!tagSets.has(record.tags.slice().sort().join('|')), 'the tag set is reused');
for (const tool of others){
  const blob = (tool.slug + ' ' + tool.name + ' ' + (tool.aliases || []).join(' ')).toLowerCase();
  assert.ok(!/(?<![a-z])(flv|mpeg-ts-tag|onmetadata|amf0)(?![a-z])/.test(blob), 'an FLV concept already exists: ' + tool.slug);
}
const conversions = JSON.parse(fs.readFileSync(path.join(root, 'data/generated-conversion-tools.json'), 'utf8'));
assert.ok(JSON.stringify(conversions).indexOf(slug) === -1, 'not a conversion redirect');
const workbenches = JSON.parse(fs.readFileSync(path.join(root, 'data/formula-workbenches.json'), 'utf8'));
assert.ok(JSON.stringify(workbenches).indexOf(slug) === -1, 'not a formula workbench');
const pageDirs = fs.readdirSync(path.join(root, 'frontend', 'tools'), { withFileTypes: true })
  .filter((entry) => entry.isDirectory()).length;
assert.equal(pageDirs, 2845, 'one page per listed tool');

// ---------- The record itself.
assert.equal(record.category, 'Video');
assert.equal(record.subcategory, 'Analysis & validation');
assert.equal(record.listed, true);
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.equal(record.reviewedAt, null);
assert.ok(record.method.length > 1500, 'the method is documented');
for (const term of ['previous-tag size', 'SoundFormat', 'AVCDecoderConfigurationRecord', 'sequence parameter',
  'pic_width_in_mbs_minus1', 'frame-cropping', 'emulation-prevention', 'onMetaData', 'Action Message Format', 'avc1.']){
  assert.ok(record.method.indexOf(term) > -1, 'the method names ' + term);
}
assert.ok(record.description.length > 140 && record.description.length < 400, 'the description is a summary');
assert.ok(record.sources.length >= 3, 'at least three sources');
for (const source of record.sources){
  assert.ok(/^https:\/\//.test(source.url), 'absolute https source: ' + source.url);
  assert.ok(source.title.length > 20, 'the source has a specific title');
}
assert.ok(record.sources.some((source) => source.url === 'https://download.macromedia.com/f4v/video_file_format_spec_v10_1.pdf'),
  'the FLV specification is cited');
assert.ok(record.sources.some((source) => source.url === 'https://www.rfc-editor.org/rfc/rfc6381.txt'),
  'RFC 6381 is cited for the codec string');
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
assert.ok(/type="file" id="in-file" accept="[^"]*\.flv/.test(html), 'the input accepts FLV files');
assert.ok(/aria-live="polite"/.test(html), 'results are announced');
assert.ok(/role="alert"/.test(html), 'errors are announced');
assert.ok(/\/assets\/style\.css/.test(html), 'shared stylesheet');
assert.ok(/\/assets\/theme-init\.js/.test(html) && /\/assets\/app\.js/.test(html), 'shared scripts');
assert.ok(/<main\b/.test(html) && /<h1>/.test(html), 'landmark and heading');
assert.ok(/focus-visible/.test(html), 'keyboard focus is visible');
assert.ok(/overflow-wrap:anywhere/.test(html), 'long values wrap instead of clipping');
assert.ok(/\[hidden\]\{display:none!important\}/.test(html), 'hidden panels stay hidden');
assert.ok(/\.scroll\{overflow-x:auto/.test(html), 'wide tables scroll inside their own box');
assert.ok(!/fetch\s*\(|XMLHttpRequest|localStorage|sessionStorage|indexedDB|sendBeacon|new Function|eval\s*\(/.test(html),
  'no network, storage or dynamic evaluation');
assert.ok(!/https?:\/\//.test(html), 'no external URLs on the page');
assert.ok(!/<img\b/.test(html), 'no image is loaded');
assert.ok(!/[^\x00-\x7F]/.test(html), 'the page source stays ASCII');
assert.ok(/type="submit"/.test(html) && /type="button"/.test(html), 'buttons declare their type');
assert.ok(/file\.arrayBuffer\(\)/.test(html), 'the file is read as bytes');
assert.ok(/core\.parse\(state\.bytes\)/.test(html), 'the page hands the bytes to the core');
assert.ok(/file\.size > core\.LIMITS\.maxBytes/.test(html), 'the page refuses oversized files before reading them');
assert.ok(/FlvCore/.test(core) && /readScript/.test(core), 'the core walks the tags and the script data');
assert.ok(!/(?<![A-Za-z])Buffer|require\(/.test(core), 'the core uses no Node API');

console.log('flv tag inspector: ok');
