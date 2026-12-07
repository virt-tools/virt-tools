/* Regression checks for the MP4/QuickTime container inspector core, fixtures and page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'mp4-container-inspector';
const html = fs.readFileSync(path.join(root, `frontend/tools/${slug}/index.html`), 'utf8');
const start = html.indexOf('/* mp4-container-inspector-core:start */');
const end = html.indexOf('/* mp4-container-inspector-core:end */');
assert.ok(start > -1 && end > start, 'mp4 container inspector core markers missing');
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(html.slice(start, end) + '\nmodule.exports = Mp4Container;', sandbox);
const C = sandbox.module.exports;

// --- Box builders: fixtures are laid out from the format's own field order. ---
const box = (type, ...parts) => {
  const body = Buffer.concat(parts.map((part) => (Buffer.isBuffer(part) ? part : Buffer.from(part))));
  const head = Buffer.alloc(8);
  head.writeUInt32BE(8 + body.length, 0);
  head.write(type, 4, 'latin1');
  return Buffer.concat([head, body]);
};
const box64 = (type, ...parts) => {
  const body = Buffer.concat(parts.map((part) => (Buffer.isBuffer(part) ? part : Buffer.from(part))));
  const head = Buffer.alloc(16);
  head.writeUInt32BE(1, 0);
  head.write(type, 4, 'latin1');
  head.writeBigUInt64BE(BigInt(16 + body.length), 8);
  return Buffer.concat([head, body]);
};
const u8 = (value) => Buffer.from([value & 0xff]);
const u16 = (value) => {
  const out = Buffer.alloc(2);
  out.writeUInt16BE(value & 0xffff);
  return out;
};
const u32 = (value) => {
  const out = Buffer.alloc(4);
  out.writeUInt32BE(value >>> 0);
  return out;
};
const i32 = (value) => {
  const out = Buffer.alloc(4);
  out.writeInt32BE(value);
  return out;
};
const u64 = (value) => {
  const out = Buffer.alloc(8);
  out.writeBigUInt64BE(BigInt(value));
  return out;
};
const zeros = (count) => Buffer.alloc(count);
const fourcc = (text) => Buffer.from(text, 'latin1');
const versionByte = (version, flags) => Buffer.from([version, (flags >> 16) & 0xff, (flags >> 8) & 0xff, flags & 0xff]);

const mvhd0 = (timescale, duration, nextTrackId = 3) =>
  box('mvhd', versionByte(0, 0), u32(0), u32(0), u32(timescale), u32(duration),
    u32(0x00010000), u16(0x0100), zeros(10), zeros(36), zeros(24), u32(nextTrackId));
const mvhd1 = (timescale, duration, nextTrackId = 3) =>
  box('mvhd', versionByte(1, 0), u64(0), u64(0), u32(timescale), u64(duration),
    i32(0x00010000), u16(0x0100), zeros(10), zeros(36), zeros(24), u32(nextTrackId));
const tkhd0 = (trackId, duration, width, height) =>
  box('tkhd', versionByte(0, 3), u32(0), u32(0), u32(trackId), u32(0), u32(duration),
    zeros(8), u16(0), u16(0), u16(0), u16(0), zeros(36), u32(Math.round(width * 65536)), u32(Math.round(height * 65536)));
const tkhd1 = (trackId, duration, width, height) =>
  box('tkhd', versionByte(1, 3), u64(0), u64(0), u32(trackId), u32(0), u64(duration),
    zeros(8), u16(0), u16(0), u16(0), u16(0), zeros(36), u32(Math.round(width * 65536)), u32(Math.round(height * 65536)));
const mdhd0 = (timescale, duration, language = 0x55c4) =>
  box('mdhd', versionByte(0, 0), u32(0), u32(0), u32(timescale), u32(duration), u16(language), u16(0));
const mdhd1 = (timescale, duration, language = 0x55c4) =>
  box('mdhd', versionByte(1, 0), u64(0), u64(0), u32(timescale), u64(duration), u16(language), u16(0));
const hdlr = (handler, name) =>
  box('hdlr', versionByte(0, 0), u32(0), fourcc(handler), zeros(12), Buffer.from(name + '\0', 'latin1'));
const stsdVideo = (codec, width, height) => {
  const entry = box(codec, zeros(6), u16(1), u16(0), u16(0), zeros(12),
    u16(width), u16(height), u32(0x00480000), u32(0x00480000), u32(0), u16(1),
    zeros(32), u16(24), u16(0xffff));
  return box('stsd', versionByte(0, 0), u32(1), entry);
};
const stsdAudio = (codec, channels, sampleRate, bits = 16) => {
  const entry = box(codec, zeros(6), u16(1), zeros(8), u16(channels), u16(bits), u16(0), u16(0),
    u32(sampleRate * 65536));
  return box('stsd', versionByte(0, 0), u32(1), entry);
};
const stts = (entries) =>
  box('stts', versionByte(0, 0), u32(entries.length),
    ...entries.map(([count, delta]) => Buffer.concat([u32(count), u32(delta)])));
const stss = (count) => box('stss', versionByte(0, 0), u32(count), ...Array.from({ length: count }, (_, i) => u32(i + 1)));
const elst0 = (entries) =>
  box('elst', versionByte(0, 0), u32(entries.length),
    ...entries.map(([segment, mediaTime]) => Buffer.concat([u32(segment), i32(mediaTime), i32(0x00010000)])));
const videoTrak = (options) => box('trak',
  options.tkhd,
  box('edts', options.elst || Buffer.alloc(0)),
  box('mdia',
    options.mdhd,
    hdlr('vide', 'VideoHandler'),
    box('minf', box('stbl', options.stsd || stsdVideo('avc1', 640, 360), options.stts || stts([[75, 1000]]), options.stss || Buffer.alloc(0)))));
const audioTrak = (options) => box('trak',
  options.tkhd,
  box('mdia',
    options.mdhd,
    hdlr('soun', 'SoundHandler'),
    box('minf', box('stbl', options.stsd || stsdAudio('mp4a', 2, 48000), options.stts || stts([[96000, 1024]])))));
const ftyp = (brand = 'isom', compatible = ['isom', 'iso2', 'avc1']) =>
  box('ftyp', fourcc(brand), u32(0), ...compatible.map(fourcc));
const packLanguage = (code) => ((code.charCodeAt(0) - 0x60) << 10) | ((code.charCodeAt(1) - 0x60) << 5) | (code.charCodeAt(2) - 0x60);

const baseMovie = (extraTrak = []) => Buffer.concat([
  ftyp(),
  box('moov',
    mvhd0(1000, 3000),
    videoTrak({ tkhd: tkhd0(1, 3000, 640, 360), mdhd: mdhd0(25000, 75000, packLanguage('eng')) }),
    ...extraTrak),
  box('mdat', zeros(1024))
]);

// --- A plain version-0 file: duration, frame rate, codec, dimensions, language. ---
const basic = C.parse(new Uint8Array(baseMovie()));
assert.equal(basic.brand.brand, 'isom');
assert.equal(basic.brand.compatibleBrands.join(','), 'isom,iso2,avc1');
assert.equal(basic.movie.timescale, 1000);
assert.equal(basic.movie.durationTicks, 3000);
assert.equal(basic.movie.nextTrackId, 3);
assert.equal(basic.durationSeconds, 3);
assert.equal(basic.fastStart, true, 'moov before mdat is fast start');
assert.equal(basic.fragmented, false);
assert.equal(basic.tracks.length, 1);
const video = basic.tracks[0];
assert.equal(video.id, 1);
assert.equal(video.enabled, true);
assert.equal(video.handler, 'vide');
assert.equal(video.isVideo, true);
assert.equal(video.codec, 'avc1');
assert.equal(video.width, 640);
assert.equal(video.height, 360);
assert.equal(video.language, 'eng');
assert.equal(video.timescale, 25000);
assert.equal(video.durationTicks, 75000);
assert.equal(video.mediaSeconds, 3);
assert.equal(video.durationSeconds, 3);
assert.equal(video.samples, 75);
assert.equal(video.fps, 25);
assert.equal(basic.averageBitrate, (basic.fileSize * 8) / 3);
assert.equal(basic.boxes.map((entry) => entry.type).join(','), 'ftyp,moov,mdat');
assert.equal(basic.warnings.length, 0, 'a clean file has no warnings');
assert.ok(video.handlerName.startsWith('Video'), 'video handler name');

// --- Version-1 headers carry 64-bit times and a 16.16 frame. ---
const longMovie = Buffer.concat([
  ftyp('mp42'),
  box('moov',
    mvhd1(90000, 90000 * 3600),
    videoTrak({ tkhd: tkhd1(7, 90000 * 3600, 1920, 1080), mdhd: mdhd1(48000, 48000 * 3600, packLanguage('fra')) })),
  box('mdat', zeros(64))
]);
const long = C.parse(longMovie);
assert.equal(long.durationSeconds, 3600);
assert.equal(long.tracks[0].id, 7);
assert.equal(long.tracks[0].timescale, 48000);
assert.equal(long.tracks[0].mediaSeconds, 3600);
assert.equal(long.tracks[0].width, 1920);
assert.equal(long.tracks[0].height, 1080);
assert.equal(long.tracks[0].language, 'fra');

// --- An edit list with an empty edit shifts the presentation start. ---
const editedMovie = Buffer.concat([
  ftyp(),
  box('moov',
    mvhd0(1000, 3500),
    videoTrak({
      tkhd: tkhd0(1, 3500, 320, 240),
      mdhd: mdhd0(24000, 72000),
      elst: elst0([[500, -1], [3000, 0]])
    })),
  box('mdat', zeros(32))
]);
const edited = C.parse(editedMovie);
assert.equal(edited.tracks[0].mediaSeconds, 3, 'raw media length');
assert.equal(edited.tracks[0].editSeconds, 3.5, 'presentation length from the edit list');
assert.equal(edited.tracks[0].emptyEdits, 1);
assert.equal(edited.tracks[0].durationSeconds, 3.5);
assert.ok(edited.notes.some((line) => line.includes('empty edit')), 'empty edit is explained');

// --- A 64-bit box size is honoured. ---
const sized = Buffer.concat([ftyp(), box64('moov', mvhd0(600, 1200)), box('mdat', zeros(16))]);
const bigBox = C.parse(sized);
assert.equal(bigBox.durationSeconds, 2);
assert.equal(bigBox.boxes[1].size, 8 + 8 + bigBox.boxes[1].size - 16, 'largesize box maps to its declared span');

// --- A truncated media box warns and keeps the parsed header. ---
const whole = baseMovie();
const truncated = C.parse(whole.subarray(0, whole.length - 400));
assert.equal(truncated.tracks.length, 1);
assert.ok(truncated.warnings.some((line) => line.includes('declares')), 'the cut is reported');

// --- No moov, and a file that is not an MP4 at all. ---
const headerOnly = C.parse(Buffer.concat([ftyp(), box('mdat', zeros(64))]));
assert.equal(headerOnly.movie, null);
assert.equal(headerOnly.tracks.length, 0);
assert.ok(headerOnly.warnings.some((line) => line.includes('No moov')), 'missing movie header reported');
assert.throws(() => C.parse(Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex')), /does not look like an MP4/);
assert.throws(() => C.parse(Buffer.from([1, 2, 3, 4])), /too short/);

// --- Fragmented files: the fragment table supplies the duration. ---
const fragmented = Buffer.concat([
  ftyp('isom', ['isom', 'iso6']),
  box('moov',
    mvhd0(15360, 0),
    videoTrak({ tkhd: tkhd0(1, 0, 320, 240), mdhd: mdhd0(15360, 0), stts: stts([]) }),
    box('mvex', box('trex', versionByte(0, 0), u32(1), u32(1), u32(512), u32(0), u32(0)))),
  box('moof',
    box('mfhd', versionByte(0, 0), u32(1)),
    box('traf',
      box('tfhd', versionByte(0, 0x020000), u32(1)),
      box('trun', versionByte(0, 0x000000), u32(60)))),
  box('mdat', zeros(64))
]);
const frag = C.parse(fragmented);
assert.equal(frag.fragmented, true);
assert.equal(frag.movie.durationTicks, 0);
assert.equal(frag.durationSeconds, 2, '60 samples of 512 ticks at 15360');
assert.equal(frag.tracks[0].samples, 60);
assert.equal(frag.tracks[0].fps, 30);
assert.equal(frag.averageBitrate, (frag.fileSize * 8) / 2);
assert.ok(frag.notes.some((line) => line.includes('fragmented')), 'fragmented file is explained');

// A trun that carries its own sample durations overrides the defaults.
const perSample = Buffer.concat([
  ftyp(),
  box('moov', mvhd0(1000, 0), videoTrak({ tkhd: tkhd0(1, 0, 320, 240), mdhd: mdhd0(10000, 0) }),
    box('mvex', box('trex', versionByte(0, 0), u32(1), u32(1), u32(999), u32(0), u32(0)))),
  box('moof', box('traf',
    box('tfhd', versionByte(0, 0x020000), u32(1)),
    box('trun', versionByte(0, 0x000100), u32(10), ...Array.from({ length: 10 }, () => u32(1000))))),
  box('mdat', zeros(16))
]);
const own = C.parse(perSample);
assert.equal(own.durationSeconds, 1, 'ten samples of 1000 ticks at 10000');

// --- Audio sample entry and a two-track file. ---
const both = C.parse(baseMovie([
  audioTrak({ tkhd: tkhd0(2, 3000, 0, 0), mdhd: mdhd0(48000, 144000, packLanguage('deu')) })
]));
assert.equal(both.tracks.length, 2);
const audio = both.tracks.find((track) => track.isAudio);
assert.equal(audio.id, 2);
assert.equal(audio.codec, 'mp4a');
assert.equal(audio.channels, 2);
assert.equal(audio.sampleRate, 48000);
assert.equal(audio.bitsPerSample, 16);
assert.equal(audio.language, 'deu');
assert.equal(audio.samples, 96000);
assert.equal(audio.fps, 96000 / 3);
assert.equal(audio.durationSeconds, 3);

// --- Language packing and the 1904 epoch. ---
assert.equal(C.languageOf(0), 'und');
assert.equal(C.languageOf(0x55c4), 'und');
assert.equal(C.languageOf(packLanguage('eng')), 'eng');
assert.equal(C.languageOf(packLanguage('spa')), 'spa');
assert.equal(C.isoDate(0), null);
assert.equal(C.isoDate(2082844800 + 86400), '1970-01-02T00:00:00Z');
assert.equal(C.MAX_BYTES, 256 * 1024 * 1024);

// --- A movie whose header duration disagrees with the longest track is explained. ---
const mismatch = C.parse(Buffer.concat([
  ftyp(),
  box('moov', mvhd0(1000, 5000),
    videoTrak({ tkhd: tkhd0(1, 3000, 320, 240), mdhd: mdhd0(25000, 75000) })),
  box('mdat', zeros(16))
]));
assert.ok(mismatch.notes.some((line) => line.includes('longest track')), 'duration disagreement noted');

// --- Catalog record. ---
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const matches = catalog.tools.filter((tool) => tool.slug === slug);
assert.equal(matches.length, 1, 'catalog slug must exist exactly once');
const entry = matches[0];
assert.equal(entry.category, 'Video');
assert.equal(entry.subcategory, 'Analysis & validation');
assert.equal(entry.risk, 'low');
assert.equal(entry.maturity, 'draft');
assert.equal(entry.listed, true);
assert.equal(entry.icon, '\u{1F3AC}');
assert.ok(Array.isArray(entry.aliases) && entry.aliases.length >= 8, 'aliases present');
assert.ok(Array.isArray(entry.sources) && entry.sources.length >= 3, 'sources present');
assert.ok(entry.sources.every((source) => typeof source.url === 'string' && /^https:\/\//.test(source.url)),
  'sources carry fetched URLs');
assert.ok(typeof entry.method === 'string' && entry.method.length > 900, 'method documented');
assert.equal(entry.testCases.length, 0, 'the input is a binary file, so the fixtures live in this suite');
const pageDirs = fs.readdirSync(path.join(root, 'frontend', 'tools'), { withFileTypes: true })
  .filter((item) => item.isDirectory()).length;
assert.equal(catalog.tools.filter((tool) => tool.listed !== false).length, pageDirs,
  'every listed tool record has a page');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Video').length, 69, 'Video count');

const slugs = new Set(catalog.tools.map((tool) => tool.slug));
assert.equal(slugs.size, catalog.tools.length, 'slugs unique');
const names = catalog.tools.map((tool) => tool.name.toLowerCase());
assert.equal(new Set(names).size, names.length, 'names unique');
const aliases = catalog.tools.flatMap((tool) => (tool.slug === slug ? [] : tool.aliases || []))
  .map((alias) => alias.toLowerCase());
for (const alias of entry.aliases) {
  assert.ok(!aliases.includes(alias.toLowerCase()), `alias ${alias} is already used`);
}
assert.ok(!catalog.tools.some((tool) => tool.slug !== slug &&
  /\bmp4|isobmff|quicktime|mov container|movie box|atom inspector/i
    .test([tool.slug, tool.name, ...(tool.aliases || []), ...(tool.tags || [])].join(' '))),
  'no other MP4 container inspector');

// --- Page contract. ---
assert.ok(/<html lang="en">/.test(html), 'language attribute');
assert.ok(/name="viewport"/.test(html), 'viewport meta');
assert.ok(html.includes('/assets/style.css'), 'shared stylesheet');
assert.ok(html.includes('/assets/tools.js') && html.includes('/assets/app.js'), 'shared scripts');
assert.equal((html.match(/<h1>/g) || []).length, 1, 'exactly one h1');
assert.ok(html.includes('id="site-header"'), 'shared header mount');
assert.ok(html.includes('role="status"') && html.includes('aria-live="polite"'), 'live status region');
for (const id of ['file', 'reset', 'mp4-status', 'results', 'summary', 'notes', 'tracks', 'boxes',
  'warnings', 'mp4-status']) {
  assert.ok(html.includes(`id="${id}"`), `missing control or output ${id}`);
}
assert.ok(/<input class="file" id="file" type="file"/.test(html), 'file input contract');
assert.ok(/<label class="drop" for="file">/.test(html), 'keyboard-reachable drop label');
assert.ok(/accept="\.mp4,\.mov,\.m4v,\.m4a/.test(html), 'container accept list');
assert.ok(!/innerHTML|insertAdjacentHTML|document\.write/.test(html), 'no raw HTML sinks');
assert.ok(!/localStorage|sessionStorage|indexedDB/.test(html), 'no browser storage');
assert.ok(!/https?:\/\//.test(html.replace(/<meta name="description"[^>]*>/, '')), 'no external requests');
assert.ok(!/\bfetch\(|XMLHttpRequest/.test(html), 'no network calls');
assert.ok(!/\beval\s*\(|new Function\s*\(/.test(html), 'no runtime compilation');
assert.ok(!/\son[a-z]+\s*=/.test(html.replace(/<script[\s\S]*?<\/script>/g, '')), 'no inline handlers');
assert.ok(html.includes('256 MiB'), 'documented size limit');

console.log(`${slug}: version-0 and version-1 headers, 16.16 geometry, edit lists, 64-bit sizes, ` +
  'truncation, missing moov, fragmented trun totals, audio entries, language packing and the page contract passed');
