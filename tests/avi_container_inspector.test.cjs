/* AVI Container Inspector: the RIFF chunk layout read back by an independent
   builder, the stream and index arithmetic of a real ffmpeg file, the refusals,
   the catalog cases and the page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'avi-container-inspector';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record exists');

const startMarker = '/* avicore:start */';
const endMarker = '/* avicore:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(core), 'the core stays free of DOM access');
const sandbox = { Math, Number, String, Object, JSON, Uint8Array, Array, Error, isFinite, RegExp, parseInt, module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = AviCore;', sandbox);
const C = sandbox.module.exports;

const u8 = (buffer) => new Uint8Array(buffer);
const plain = (value) => JSON.parse(JSON.stringify(value));
const pick = (object, dotted) => dotted.split('.').reduce((value, key) => (value == null ? value : value[key]), object);
const failure = (input) => {
  try { C.parse(input); } catch (error) { return error.message; }
  return null;
};

// ---------- Exported contract.
assert.deepEqual(Object.keys(C).sort(), ['AUDIO_FORMATS', 'ERRORS', 'LIMITS', 'STREAM_TYPES', 'VIDEO_CODECS', 'fourcc', 'hex32', 'parse', 'readChunk']);

// ---------- An independent RIFF builder, written from the AVI RIFF reference.
function chunk(id, payload){
  const head = Buffer.alloc(8);
  head.write(id, 0, 'latin1');
  head.writeUInt32LE(payload.length, 4);
  const pad = payload.length % 2 ? Buffer.alloc(1) : Buffer.alloc(0);
  return Buffer.concat([head, payload, pad]);
}
function list(type, ...children){
  const body = Buffer.concat([Buffer.from(type, 'latin1'), ...children]);
  return chunk('LIST', body);
}
function riff(form, ...children){
  const body = Buffer.concat([Buffer.from(form, 'latin1'), ...children]);
  const head = Buffer.alloc(8);
  head.write('RIFF', 0, 'latin1');
  head.writeUInt32LE(body.length, 4);
  return Buffer.concat([head, body]);
}
function avih({ micro = 40000, flags = 0x10, frames = 2, streams = 1, width = 64, height = 48 } = {}){
  const b = Buffer.alloc(56);
  b.writeUInt32LE(micro, 0);
  b.writeUInt32LE(1000, 4);
  b.writeUInt32LE(0, 8);
  b.writeUInt32LE(flags, 12);
  b.writeUInt32LE(frames, 16);
  b.writeUInt32LE(0, 20);
  b.writeUInt32LE(streams, 24);
  b.writeUInt32LE(4096, 28);
  b.writeUInt32LE(width, 32);
  b.writeUInt32LE(height, 36);
  return chunk('avih', b);
}
function strh(type, handler, { scale = 1, rate = 25, length = 2, sampleSize = 0 } = {}){
  const b = Buffer.alloc(56);
  b.write(type, 0, 'latin1');
  b.write(handler, 4, 'latin1');
  b.writeUInt32LE(scale, 20);
  b.writeUInt32LE(rate, 24);
  b.writeUInt32LE(length, 32);
  b.writeUInt32LE(sampleSize, 44);
  return chunk('strh', b);
}
function strfVideo(width, height, fourcc = 'FMP4', bits = 24){
  const b = Buffer.alloc(40);
  b.writeUInt32LE(40, 0);
  b.writeInt32LE(width, 4);
  b.writeInt32LE(height, 8);
  b.writeUInt16LE(1, 12);
  b.writeUInt16LE(bits, 14);
  b.write(fourcc, 16, 'latin1');
  return chunk('strf', b);
}
function idx1(entries){
  const parts = entries.map(([id, flags, offset, size]) => {
    const b = Buffer.alloc(16);
    b.write(id, 0, 'latin1');
    b.writeUInt32LE(flags, 4);
    b.writeUInt32LE(offset, 8);
    b.writeUInt32LE(size, 12);
    return b;
  });
  return chunk('idx1', Buffer.concat(parts));
}

// ---------- A hand-built file: geometry, index span and pad bytes.
{
  const built = riff('AVI ',
    list('hdrl', avih({ frames: 2, width: 64, height: 48 }),
      list('strl', strh('vids', 'MJPG', { length: 2, rate: 25 }), strfVideo(64, 48, 'MJPG'))),
    list('movi', chunk('00dc', Buffer.alloc(7, 7)), chunk('00dc', Buffer.alloc(9, 9))),
    idx1([['00dc', 0x10, 4, 7], ['00dc', 0, 20, 9]]));
  const result = plain(C.parse(u8(built)));
  assert.equal(result.formType, 'AVI ');
  assert.equal(result.header.width, 64, 'the main header size');
  assert.equal(result.summary.codecLabel, 'Motion JPEG', 'MJPG is spelled out');
  assert.equal(result.summary.fps, 25);
  assert.equal(result.summary.durationSeconds, 0.08, 'two frames at 25 fps');
  assert.equal(result.movi.chunkCount, 2, 'both data chunks are counted');
  assert.equal(result.movi.bytes, 16, 'chunk payload bytes add up');
  assert.deepEqual(result.index.byStream['0'], { entries: 2, keyframes: 1, bytes: 16 }, 'per-stream index totals');
  assert.equal(result.index.firstOffset, 4, 'the first index offset is relative to the movi fourcc');
  assert.equal(result.index.outside, 0, 'both entries stay inside the movi list');
  assert.equal(result.warningCount, 0, 'a coherent file warns about nothing');

  // A 'rec ' group inside movi is a record, not a data chunk.
  const grouped = riff('AVI ',
    list('hdrl', avih({ frames: 2 }), list('strl', strh('vids', 'FMP4'), strfVideo(64, 48))),
    list('movi', list('rec ', chunk('00dc', Buffer.alloc(6)), chunk('00dc', Buffer.alloc(6)))),
    idx1([['00dc', 0x10, 4, 6], ['00dc', 0, 18, 6]]));
  const rec = plain(C.parse(u8(grouped)));
  assert.equal(rec.movi.chunkCount, 2, 'chunks inside a rec group are found');
  assert.equal(rec.movi.records, 1, 'the rec list is counted once');
  assert.equal(rec.index.entries, 2);

  // An OpenDML super-index names its entry count and chunk id.
  const superIndex = Buffer.alloc(24);
  superIndex.writeUInt16LE(4, 0);
  superIndex[2] = 0;
  superIndex[3] = 0;
  superIndex.writeUInt32LE(2, 4);
  superIndex.write('00dc', 8, 'latin1');
  const withIndex = riff('AVI ',
    list('hdrl', avih({ frames: 2 }), list('strl', strh('vids', 'FMP4'), strfVideo(64, 48))),
    list('movi', chunk('00dc', Buffer.alloc(6)), chunk('00dc', Buffer.alloc(6))),
    chunk('indx', superIndex));
  const parsed = plain(C.parse(u8(withIndex)));
  assert.deepEqual(parsed.index.superIndex, { longsPerEntry: 4, subType: 0, indexType: 0, entriesInUse: 2, chunkId: '00dc' });
  assert.equal(parsed.index.present, false, 'a super-index is not an idx1 entry list');

  // An OpenDML file continues with a second RIFF chunk after the first one ends.
  const first = riff('AVI ',
    list('hdrl', avih({ frames: 2 }), list('strl', strh('vids', 'FMP4'), strfVideo(64, 48))),
    list('movi', chunk('00dc', Buffer.alloc(6)), chunk('00dc', Buffer.alloc(6))));
  const continuation = riff('AVIX', list('movi', chunk('00dc', Buffer.alloc(6)), chunk('00dc', Buffer.alloc(6))));
  const chained = plain(C.parse(u8(Buffer.concat([first, continuation]))));
  assert.equal(chained.movi.chunkCount, 4, 'the chunks of the second RIFF chunk are read too');
  assert.equal(chained.movi.lists, 2, 'both movi lists are found');
  assert.ok(!chained.warnings.some((text) => text.indexOf('follow the end of the RIFF chunk') > -1),
    'a RIFF continuation is not reported as trailing bytes');
}

// ---------- Truncated chunks stop the walk instead of running past the file.
{
  const built = riff('AVI ',
    list('hdrl', avih({ frames: 1 }), list('strl', strh('vids', 'FMP4'), strfVideo(64, 48))),
    list('movi', chunk('00dc', Buffer.alloc(8))),
    idx1([['00dc', 0x10, 4, 8]]));
  const cut = u8(built.subarray(0, built.length - 12));
  const result = plain(C.parse(cut));
  assert.ok(result.warningCount > 0, 'a cut file is reported');
  assert.equal(result.chunkCount, 3, 'the chunks before the cut are still listed');
  assert.equal(result.chunks[2].truncated, true, 'the cut index chunk is marked truncated');
}

// ---------- A real file written by ffmpeg: 32x32 MPEG-4, three frames at 5 fps.
{
  const fixture = Buffer.from(
    'UklGRpICAABBVkkgTElTVAwBAABoZHJsYXZpaDgAAABADQMAqGEAAAAAAAAQCQAAAwAAAAAAAA' +
    'ABAAAAAAAQACAAAAAgAAAAAAAAAAAAAAAAAAAAAAAAAExJU1TAAAAAc3RybHN0cmg4AAAAdmlk' +
    'c0ZNUDQAAAAAAAAAAAAAAAABAAAABQAAAAAAAAADAAAA2AAAAP////8AAAAAAAAAACAAIABzdH' +
    'JmKAAAACgAAAAgAAAAIAAAAAEAGABGTVA0AAwAAAAAAAAAAAAAAAAAAAAAAAB2cHJwRAAAAAAA' +
    'AAAAAAAABQAAACAAAAAgAAAAAQABACAAAAAgAAAAAQAAACAAAAAgAAAAIAAAACAAAAAAAAAAAA' +
    'AAAAAAAAAAAAAATElTVBoAAABJTkZPSVNGVA0AAABMYXZmNjMuMS4xMDEAAExJU1QYAQAAbW92' +
    'aTAwZGPYAAAAAAABsAEAAAG1iRMAAAEAAAABIADEjYgALQEEBBRDAAABskxhdmM2My4xLjEwMQ' +
    'AAAbMAEAcAAAG2EY+2VV6o4bJr9mIZKUw+MP7dZb6gqgZTsBx8h4hHm9qI/2cHHAKlqklUTkGj' +
    'Z327UdtKaf6tqxeDZCKr8QiuZNm5UTwibkJu3g44BUtUkqheDR8AAN82vs4yyGvRj2wKhf4hLN' +
    'saKjUatJjG2s50tCpZz5Z0qvlJKNwobGXiEVZeTbUUOlmm4Kzus5KQi3/7bytKBO7coeKIpnlK' +
    '4OMvMDBkYxAAAAAAAAG2U8fOAADfDjJxqxkzMDBkYxQAAAAAAAG2VYfOAADfMckPBU7enCY852' +
    'lkeDEwAAAAMDBkYxAAAAAEAAAA2AAAADAwZGMAAAAA5AAAABAAAAAwMGRjAAAAAPwAAAAUAAAA', 'base64');

  const result = plain(C.parse(u8(fixture)));
  assert.equal(result.fileSize, fixture.length, 'the fixture is whole');
  assert.equal(result.formType, 'AVI ');
  assert.equal(result.summary.codecLabel, 'MPEG-4 Part 2');
  assert.equal(result.summary.width, 32);
  assert.equal(result.summary.height, 32);
  assert.equal(result.summary.fps, 5);
  assert.equal(result.summary.frameCount, 3);
  assert.equal(result.summary.durationSeconds, 0.6);
  assert.equal(result.index.entries, 3);
  assert.equal(result.movi.chunkCount, 3);
  assert.equal(result.streams[0].compression, 'FMP4');
}

// ---------- Catalog cases.
assert.equal(record.testCases.length, 24, 'the record ships twenty-four cases');
const attempt = (input) => {
  if (input.missing) return C.parse(undefined);
  if (input.alloc) return C.parse(new Uint8Array(input.alloc));
  const bytes = Buffer.from(input.hex, 'hex');
  assert.equal(bytes.length * 2, input.hex.length, 'the fixture is whole bytes');
  return C.parse(u8(bytes));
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
      assert.deepEqual(actual, expected, `${testCase.name}: ${target}`);
    }
    checked += 1;
  }
}
assert.deepEqual(kinds, { golden: 6, boundary: 6, validation: 12 }, 'case mix');
assert.ok(checked >= 80, 'the cases replay many fields: ' + checked);

// ---------- Counts the release ships.
assert.equal(catalog.tools.length, 3072, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2810, 'public tools');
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
  assert.ok(!/(?<![a-z])(avi|riff|idx1)(?![a-z])/.test(blob), 'an AVI concept already exists: ' + tool.slug);
}
const conversions = JSON.parse(fs.readFileSync(path.join(root, 'data/generated-conversion-tools.json'), 'utf8'));
assert.ok(JSON.stringify(conversions).indexOf(slug) === -1, 'not a conversion redirect');
const workbenches = JSON.parse(fs.readFileSync(path.join(root, 'data/formula-workbenches.json'), 'utf8'));
assert.ok(JSON.stringify(workbenches).indexOf(slug) === -1, 'not a formula workbench');

// ---------- The record itself.
assert.equal(record.category, 'Video');
assert.equal(record.subcategory, 'Analysis & validation');
assert.equal(record.listed, true);
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.equal(record.reviewedAt, null);
assert.ok(record.method.length > 1500, 'the method is documented');
for (const term of ['RIFF', 'avih', 'strh', 'strf', 'movi', 'idx1', 'AVIIF_KEYFRAME', 'BITMAPINFOHEADER', 'WAVEFORMATEX']) {
  assert.ok(record.method.indexOf(term) > -1, 'the method names ' + term);
}
assert.ok(record.description.length > 140 && record.description.length < 400, 'the description is a summary');
assert.ok(record.sources.length >= 3, 'at least three sources');
for (const source of record.sources){
  assert.ok(/^https:\/\//.test(source.url), 'absolute https source: ' + source.url);
  assert.ok(source.title.length > 20, 'the source has a specific title');
}
assert.ok(record.sources.some((source) => source.url === 'https://learn.microsoft.com/en-us/windows/win32/directshow/avi-riff-file-reference'), 'the AVI RIFF reference is cited');
assert.ok(record.sources.some((source) => source.url === 'https://learn.microsoft.com/en-us/previous-versions/windows/desktop/api/aviriff/ns-aviriff-avioldindex'), 'the AVIOLDINDEX structure is cited');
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
assert.ok(/type="file" id="in-file" accept="[^"]*\.avi/.test(html), 'the input accepts AVI files');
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
assert.ok(/AviCore/.test(core) && /readChunk/.test(core), 'the core walks the chunks');
assert.ok(!/(?<![A-Za-z])Buffer|require\(/.test(core), 'the core uses no Node API');
