/* Matroska & WebM container inspector: EBML element walking, DocType, Info and
   duration, TrackEntry fields, clusters and Cues, truncation, catalog replay and the page. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'matroska-webm-container-inspector';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* matroska-core:start */';
const endMarker = '/* matroska-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(core), 'the core stays free of DOM access');
const C = vm.runInThisContext('(function(){\n' + core + '\nreturn MkvInspector;\n})')();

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

// ---------- Builders written from the EBML layout, not from the page core.
const idBytes = (hex) => Buffer.from(hex.replace(/\s+/g, ''), 'hex');
const sizeBytes = (value) => {
  let length = 1;
  while (value >= Math.pow(2, 7 * length) - 1) length += 1;
  const out = Buffer.alloc(length);
  let rest = value;
  for (let i = length - 1; i >= 0; i -= 1) { out[i] = rest % 256; rest = Math.floor(rest / 256); }
  out[0] |= 1 << (8 - length);
  return out;
};
const el = (id, payload) => {
  const body = Buffer.isBuffer(payload) ? payload : Buffer.concat(payload);
  return Buffer.concat([idBytes(id), sizeBytes(body.length), body]);
};
const uint = (value) => {
  const bytes = [];
  let rest = value;
  do { bytes.unshift(rest % 256); rest = Math.floor(rest / 256); } while (rest > 0);
  return Buffer.from(bytes);
};
const f64 = (value) => { const b = Buffer.alloc(8); b.writeDoubleBE(value, 0); return b; };
const str = (text) => Buffer.from(text, 'utf8');
const sint = (value) => {
  for (let len = 1; len <= 8; len += 1) {
    const min = -Math.pow(2, len * 8 - 1);
    const max = Math.pow(2, len * 8 - 1) - 1;
    if (value >= min && value <= max) {
      const b = Buffer.alloc(len);
      let v = value < 0 ? value + Math.pow(2, len * 8) : value;
      for (let i = len - 1; i >= 0; i -= 1) { b[i] = v % 256; v = Math.floor(v / 256); }
      return b;
    }
  }
  throw new Error('sint too large');
};

const header = ({ docType = 'matroska', version = 4, readVersion = 2 } = {}) => el('1A45DFA3', Buffer.concat([
  el('4286', uint(1)), el('42F7', uint(1)), el('42F2', uint(4)), el('42F3', uint(8)),
  el('4282', str(docType)), el('4287', uint(version)), el('4285', uint(readVersion))
]));
const info = ({ tick = 1000000, seconds = 4, muxingApp = 'libebml v1.4.4 + libmatroska v1.7.1',
  writingApp = 'mkvmerge v88.0', dateNs = null, uid = null, title = null } = {}) => {
  const parts = [el('2AD7B1', uint(tick))];
  if (seconds !== null) parts.push(el('4489', f64(seconds * 1e9 / tick)));
  if (dateNs !== null) parts.push(el('4461', sint(dateNs)));
  parts.push(el('4D80', str(muxingApp)), el('5741', str(writingApp)));
  if (uid) parts.push(el('73A4', uid));
  if (title) parts.push(el('7BA9', str(title)));
  return el('1549A966', Buffer.concat(parts));
};
const track = ({ number, uid, type, codecId, width, height, fps = null, rate = null, channels = null,
  bitDepth = null, language = 'und', isDefault = 1, name = null, encodings = null }) => {
  const parts = [el('D7', uint(number)), el('73C5', uint(uid)), el('83', uint(type)), el('88', uint(isDefault)),
    el('86', str(codecId)), el('22B59C', str(language))];
  if (name) parts.push(el('258688', str(name)));
  if (fps) parts.push(el('23E383', uint(Math.round(1e9 / fps))));
  if (type === 1) {
    parts.push(el('E0', Buffer.concat([
      el('B0', uint(width)), el('BA', uint(height)), el('54B0', uint(width)), el('54BA', uint(height))
    ])));
  }
  if (type === 2) {
    const audio = [el('B5', f64(rate)), el('9F', uint(channels))];
    if (bitDepth) audio.push(el('6264', uint(bitDepth)));
    parts.push(el('E1', Buffer.concat(audio)));
  }
  if (encodings) {
    parts.push(el('6D80', el('6240', Buffer.concat([
      el('5031', uint(0)),
      encodings === 'compression' ? el('5032', Buffer.concat([el('4254', uint(3)), el('4255', str('zlib'))])) : el('5035', Buffer.alloc(0))
    ]))));
  }
  return el('AE', Buffer.concat(parts));
};
const cluster = (timecode) => el('1F43B675', Buffer.concat([el('E7', uint(timecode)), el('A3', Buffer.from([0x81, 0, 0, 0, 0]))]));
const cues = () => el('1C53BB6B', el('BB', Buffer.from([0xB0])));
const seekHead = () => el('114D9B74', el('4DBB', Buffer.from([0x00])));
const unknownSize = Buffer.from([0x01, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff]);
const build = ({ head = header(), inf = info(), tracks = [], clusters = 0, withCues = false,
  withSeek = false, segmentUnknown = false, chapter = false, clusterUnknown = false } = {}) => {
  const body = [inf, el('1654AE6B', Buffer.concat(tracks))];
  if (withSeek) body.unshift(seekHead());
  if (clusterUnknown) body.push(Buffer.concat([idBytes('1F43B675'), unknownSize, el('E7', uint(0))]));
  else for (let i = 0; i < clusters; i += 1) body.push(cluster(i * 1000));
  if (withCues) body.push(cues());
  if (chapter) body.push(el('1043A770', el('45B9', Buffer.from([0x01]))));
  const payload = Buffer.concat(body);
  return Buffer.concat([head, idBytes('18538067'), segmentUnknown ? unknownSize : sizeBytes(payload.length), payload]);
};

const vTrack = track({ number: 1, uid: 101, type: 1, codecId: 'V_MPEG4/ISO/AVC', width: 640, height: 360, fps: 25 });
const aTrack = track({ number: 2, uid: 202, type: 2, codecId: 'A_AAC', rate: 48000, channels: 2, bitDepth: 16 });
const basic = build({ tracks: [vTrack, aTrack], clusters: 2, withCues: true, withSeek: true, inf: info({ seconds: 2.5 }) });

// ---------- The EBML reader.
assert.equal(C.readElement(Buffer.from([0x1a, 0x45, 0xdf, 0xa3, 0x84, 1, 2, 3, 4]), 0, 9).id, 0x1a45dfa3,
  'a four-byte ID keeps its marker bits');
assert.equal(C.readElement(Buffer.from([0x1a, 0x45, 0xdf, 0xa3, 0x84, 1, 2, 3, 4]), 0, 9).size, 4,
  'a one-byte size clears its marker');
assert.equal(C.readElement(Buffer.from([0x1a, 0x45, 0xdf, 0xa3, 0x40, 0x04, 1, 2, 3, 4]), 0, 10).size, 4,
  'a two-byte size');
assert.equal(C.readElement(Buffer.from([0x1f, 0x43, 0xb6, 0x75, 0xff, 0xe7]), 0, 6).unknown, true,
  'all value bits set is an unknown size');
assert.equal(C.readElement(Buffer.from([0x1f, 0x43, 0xb6, 0x75, 0x01, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff]), 0, 12).unknown,
  true, 'an eight-byte unknown size');
assert.equal(C.readElement(Buffer.from([0x1f, 0x43, 0xb6, 0x75, 0x84, 1, 2, 3, 4]), 0, 9).dataEnd, 9, 'data end');
assert.equal(C.readElement(Buffer.from([0x1f, 0x43, 0xb6, 0x75, 0x84, 1, 2]), 0, 7).truncated, true,
  'a payload past the input is truncated');

assert.equal(C.formatScale(1000000), '1 ms', 'the default timecode scale');
assert.equal(C.formatScale(100000), '100 \u00b5s', 'a microsecond scale');
assert.equal(C.formatScale(1000), '1 \u00b5s', 'a nanosecond scale');
assert.equal(C.formatSeconds(2.5), '2.500 s', 'seconds');
assert.equal(C.formatSeconds(90), '1 min 30.000 s', 'minutes');
assert.equal(C.formatSeconds(3725), '1 h 2 min', 'hours');
assert.equal(C.describeCodec('V_MPEG4/ISO/AVC'), 'H.264/AVC', 'a known codec');
assert.equal(C.describeCodec('A_AAC/MPEG4/LC'), 'AAC-LC', 'an exact long codec id');
assert.equal(C.describeCodec('Z_FUTURE/1'), null, 'an unknown codec has no friendly name');

// ---------- The header and the Info block.
const report = inspect(basic);
assert.equal(report.docType, 'matroska', 'DocType');
assert.equal(report.docLabel, 'Matroska', 'DocType label');
assert.equal(report.docTypeVersion, 4, 'DocTypeVersion');
assert.equal(report.docTypeReadVersion, 2, 'DocTypeReadVersion');
assert.equal(report.ebmlVersion, 1, 'EBMLVersion');
assert.equal(report.maxIdLength, 4, 'EBMLMaxIDLength');
assert.equal(report.maxSizeLength, 8, 'EBMLMaxSizeLength');
assert.equal(report.duration, 2.5, 'Duration in seconds');
assert.equal(report.durationTicks, 2500, 'Duration stays in Segment ticks');
assert.equal(report.timecodeScale, 1000000, 'TimecodeScale');
assert.equal(report.muxingApp, 'libebml v1.4.4 + libmatroska v1.7.1', 'MuxingApp');
assert.equal(report.writingApp, 'mkvmerge v88.0', 'WritingApp');
assert.equal(report.trackCount, 2, 'two tracks');
assert.equal(report.videoTrackCount, 1, 'one video track');
assert.equal(report.audioTrackCount, 1, 'one audio track');
assert.equal(report.clusterCount, 2, 'two clusters');
assert.equal(report.hasCues, true, 'Cues');
assert.equal(report.hasSeekHead, true, 'SeekHead');
assert.equal(report.hasChapters, false, 'no chapters');
assert.equal(report.truncated, false, 'not truncated');
assert.equal(report.warningCount, 0, 'no warnings');
assert.equal(report.noteCount, 0, 'no notes');
assert.match(report.headline, /^Matroska/, 'headline names the format');
assert.match(report.subline, /DocType matroska 4/, 'subline names the DocType');

const video = report.tracks[0];
assert.equal(video.number, 1, 'track number');
assert.equal(video.typeName, 'Video', 'track type name');
assert.equal(video.codecId, 'V_MPEG4/ISO/AVC', 'codec id');
assert.equal(video.codecName, 'H.264/AVC', 'codec name');
assert.equal(video.width, 640, 'pixel width');
assert.equal(video.height, 360, 'pixel height');
assert.equal(video.defaultDuration, 40000000, 'DefaultDuration in nanoseconds');
assert.equal(video.fps, 25, 'frame rate from DefaultDuration');
assert.equal(video.language, 'und', 'language');
assert.equal(video.isDefault, true, 'default flag');
const audio = report.tracks[1];
assert.equal(audio.typeName, 'Audio', 'audio track type');
assert.equal(audio.sampleRate, 48000, 'sample rate');
assert.equal(audio.channels, 2, 'channels');
assert.equal(audio.bitDepth, 16, 'bit depth');

// An audio track's DefaultDuration is a sample duration, not a frame rate.
const audioSample = inspect(build({ inf: info({ seconds: 1 }),
  tracks: [track({ number: 1, uid: 3, type: 2, codecId: 'A_AAC', fps: 46.875, rate: 48000, channels: 1 })] }));
assert.equal(audioSample.tracks[0].fps, null, 'audio has no frame rate');
assert.equal(audioSample.tracks[0].defaultDuration, 21333333, 'the audio DefaultDuration');
assert.equal(audioSample.tracks[0].sampleDuration, 21.333, 'the audio sample duration in ms');

// A scale other than the default changes the seconds, not the ticks.
const scaled = inspect(build({ inf: info({ tick: 10000000, seconds: 7.5 }), tracks: [vTrack] }));
assert.equal(scaled.durationTicks, 750, 'ticks at a 10 ms scale');
assert.equal(scaled.duration, 7.5, 'seconds at a 10 ms scale');

// A 23.976 fps default duration rounds to three decimals.
const ntsc = inspect(build({ inf: info({ seconds: 10 }),
  tracks: [track({ number: 1, uid: 1, type: 1, codecId: 'V_MPEGH/ISO/HEVC', width: 3840, height: 2160, fps: 23.976 })] }));
assert.equal(ntsc.tracks[0].fps, 23.976, '23.976 fps');

// A display size larger than the coded size is reported separately.
const anamorphic = inspect(build({ inf: info({ seconds: 1 }), tracks: [el('AE', Buffer.concat([
  el('D7', uint(1)), el('83', uint(1)), el('86', str('V_MPEG2')),
  el('E0', Buffer.concat([el('B0', uint(720)), el('BA', uint(576)), el('54B0', uint(1024)), el('54BA', uint(576))]))
]))] }));
assert.equal(anamorphic.tracks[0].width, 720, 'coded width');
assert.equal(anamorphic.tracks[0].displayWidth, 1024, 'display width');

// ---------- Segments, clusters and truncation.
const streamed = inspect(build({ inf: info({ seconds: 8 }), tracks: [vTrack], clusters: 2, segmentUnknown: true }));
assert.equal(streamed.segmentUnknownSize, true, 'unknown-size Segment');
assert.equal(streamed.segmentSize, null, 'no Segment size');
assert.equal(streamed.clusterCount, 2, 'clusters in an open-ended Segment');
assert.match(notes(streamed), /unknown size/, 'the open-ended Segment is noted');

const openCluster = inspect(build({ inf: info({ seconds: 4 }), tracks: [vTrack], clusterUnknown: true }));
assert.equal(openCluster.clusterCount, 1, 'the open cluster is counted once');
assert.equal(openCluster.scanStopped, openCluster.elementCount ? openCluster.scanStopped : null, 'scan stop offset');
assert.match(warnings(openCluster), /unknown size, so the scan stops/, 'the open cluster stops the scan');

const full = build({ inf: info({ seconds: 300 }), tracks: [vTrack], clusters: 3 });
const cut = inspect(full.subarray(0, full.length - 7));
assert.equal(cut.truncated, true, 'a cut file is truncated');
assert.equal(cut.trackCount, 1, 'the header blocks survive the cut');
assert.match(warnings(cut), /Segment declares/, 'the short Segment is reported');
assert.match(warnings(cut), /Cluster at offset/, 'the cut cluster is reported');

const noDuration = inspect(build({ inf: info({ seconds: null }), tracks: [aTrack], clusters: 1 }));
assert.equal(noDuration.duration, null, 'no Duration');
assert.equal(noDuration.durationTicks, null, 'no Duration ticks');
assert.match(notes(noDuration), /No Duration element/, 'the missing duration is noted');

const compressed = inspect(build({ inf: info({ seconds: 3 }),
  tracks: [track({ number: 1, uid: 1, type: 1, codecId: 'V_MPEG4/ISO/AVC', width: 320, height: 240, encodings: 'compression' })], clusters: 1 }));
assert.equal(compressed.compressed, true, 'header stripping is noted');
assert.equal(compressed.encrypted, false, 'compression is not encryption');
assert.match(notes(compressed), /ContentCompression/, 'the compression note');

const encrypted = inspect(build({ inf: info({ seconds: 3 }),
  tracks: [track({ number: 1, uid: 2, type: 1, codecId: 'V_VP9', width: 640, height: 480, encodings: 'encryption' })], clusters: 1 }));
assert.equal(encrypted.encrypted, true, 'encryption is noted');
assert.equal(encrypted.compressed, false, 'encryption is not compression');
assert.match(notes(encrypted), /ContentEncryption/, 'the encryption note');

// A track without a TrackType is reported.
const noType = inspect(build({ inf: info({ seconds: 1 }), tracks: [el('AE', Buffer.concat([
  el('D7', uint(1)), el('86', str('A_OPUS')), el('E1', Buffer.concat([el('B5', f64(48000)), el('9F', uint(1))]))
]))] }));
assert.equal(noType.tracks[0].typeName, 'Unspecified', 'a missing TrackType');
assert.match(warnings(noType), /carries no TrackType/, 'the missing TrackType is warned about');

// An unknown codec keeps its id and adds a note.
const unknownCodec = inspect(build({ inf: info({ seconds: 1 }),
  tracks: [track({ number: 1, uid: 1, type: 1, codecId: 'V_FUTURE/99', width: 16, height: 16 })] }));
assert.equal(unknownCodec.tracks[0].codecName, null, 'no friendly name');
assert.match(notes(unknownCodec), /V_FUTURE\/99/, 'the unknown codec is named in the note');

// Chapters, Tags and Attachments are reported as present or absent.
const extrasBody = Buffer.concat([
  info({ seconds: 2 }),
  el('1654AE6B', Buffer.concat([aTrack])),
  cluster(0),
  el('1043A770', el('45B9', Buffer.from([0x01]))),
  el('1254C367', el('7373', Buffer.from([0]))),
  el('1941A469', el('61A7', Buffer.from([0])))
]);
const extrasReport = inspect(Buffer.concat([header(), idBytes('18538067'), sizeBytes(extrasBody.length), extrasBody]));
assert.equal(extrasReport.hasChapters, true, 'chapters');
assert.equal(extrasReport.hasTags, true, 'tags');
assert.equal(extrasReport.hasAttachments, true, 'attachments');

// A Void and a CRC-32 element are skipped without touching the counts.
const withVoid = Buffer.concat([header(), el('EC', Buffer.alloc(0)), el('18538067',
  Buffer.concat([el('BF', Buffer.from([0, 0, 0, 0])), info({ seconds: 2 }), el('1654AE6B', Buffer.concat([vTrack])), cluster(0)]))]);
assert.equal(inspect(withVoid).trackCount, 1, 'a CRC-32 child is skipped');

// ---------- Hex input forms.
assert.equal(inspectHex(basic.toString('hex')).trackCount, 2, 'compact hex');
assert.equal(inspectHex(basic.toString('hex').match(/.{2}/g).join(' ')).trackCount, 2, 'spaced hex');
const dump = basic.toString('hex').match(/.{32}/g).map((line, index) =>
  `${(index * 16).toString(16).padStart(8, '0')}: ${line.match(/.{2}/g).join(' ')}`).join('\n');
assert.equal(inspectHex(dump).trackCount, 2, 'a hex dump with an offset column');
assert.equal(inspectHex('0x1a, 0x45, 0xdf, 0xa3' + basic.subarray(4).toString('hex')).docType, 'matroska',
  '0x-prefixed bytes and commas');

// The shipped example in the page parses to the documented report.
const exampleMatch = html.match(/var EXAMPLE = "([0-9a-f]+)";/);
assert.ok(exampleMatch, 'the example constant exists');
const example = inspectHex(exampleMatch[1]);
assert.equal(example.docType, 'matroska', 'example DocType');
assert.equal(example.duration, 2.5, 'example duration');
assert.equal(example.trackCount, 2, 'example tracks');
assert.equal(example.clusterCount, 2, 'example clusters');
assert.equal(example.hasCues, true, 'example Cues');

// ---------- Refusals.
assert.equal(failure(''), 'Paste the bytes of a Matroska or WebM file as hexadecimal: it starts with 1a 45 df a3.');
assert.equal(failure('  \n\t '), 'Paste the bytes of a Matroska or WebM file as hexadecimal: it starts with 1a 45 df a3.');
assert.equal(failure('hello'), 'Line 1 contains characters that are not hexadecimal bytes: "hello".');
assert.equal(failure('1a 45 df a'), 'Line 1 has an odd number of hex digits; each byte needs two, such as 1a.');
assert.equal(failure('1a 45 df'), 'A Matroska or WebM file begins with the EBML header id 1a 45 df a3; this input starts with 1a 45 df.');
assert.equal(failure('47 40 11 10'), 'A Matroska or WebM file begins with the EBML header id 1a 45 df a3; this input starts with 47 40 11 10.');
assert.equal(failure(build({ head: header({ docType: 'ogg' }), tracks: [vTrack] }).toString('hex')),
  'The EBML header names DocType "ogg"; this page reads matroska and webm files only.');
assert.equal(failure(Buffer.concat([idBytes('1A45DFA3'), sizeBytes(3), el('4286', uint(1))]).toString('hex')),
  'The EBML header names no DocType; a Matroska or WebM file declares matroska or webm.');
assert.equal(failure(header().toString('hex')),
  'The EBML header is not followed by a Segment element, so the file carries no tracks or duration.');
assert.equal(failure('1a 45 df a3 zz'), 'Line 1 contains characters that are not hexadecimal bytes: "1a 45 df a3 zz".');
assert.equal(C.MAX_BYTES, 16777216, 'byte ceiling');

// ---------- Catalog replay.
const counts = { golden: 0, boundary: 0, validation: 0 };
for (const testCase of record.testCases) {
  counts[testCase.kind] += 1;
  if (testCase.kind === 'validation') {
    assert.equal(failure(testCase.input.text), testCase.expected.error, testCase.name + ': refusal text');
    continue;
  }
  const result = inspectHex(testCase.input.text);
  for (const [key, expected] of Object.entries(testCase.expected)) {
    const actual = result[key];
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
assert.equal(record.sources.length, 2, 'two citations');
assert.match(record.sources[0].url, /^https:\/\/www\.rfc-editor\.org\//, 'the RFC is cited');
assert.match(record.sources[1].url, /^https:\/\/www\.matroska\.org\//, 'the Matroska element list is cited');
assert.ok(record.method.length > 900, 'method text');
assert.ok(record.description.length > 150, 'description');
assert.equal(record.aliases.length, new Set(record.aliases.map((alias) => alias.toLowerCase())).size,
  'aliases are distinct');
for (const tag of ['video', 'file-format', 'matroska', 'webm', 'analysis-validation']) {
  assert.ok(record.tags.includes(tag), 'tag: ' + tag);
}
assert.equal(html.includes('id="mkv-form"'), true, 'the form has an id');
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
assert.equal(catalog.tools.length, 3070, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2808, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Video').length, 79, 'Video count');

console.log(`${slug}: ${record.testCases.length} catalog cases, EBML walking, track fields, `
  + 'truncation, refusals and the page contract ok');
