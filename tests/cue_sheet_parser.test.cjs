/* CUE sheet parser: the command reader, INDEX and pre-gap semantics, the
   per-file time base, the track plan and its commands, the refusals, the
   catalog replay and the page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'cue-sheet-parser';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* cue-sheet-core:start */';
const endMarker = '/* cue-sheet-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(core), 'the core stays free of DOM access');
assert.ok(!/fetch\(|XMLHttpRequest|WebSocket|sendBeacon|eval\(|new Function/.test(core), 'the core never leaves the browser');
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = CueSheetCore;', sandbox);
const C = sandbox.module.exports;
const plain = (value) => JSON.parse(JSON.stringify(value));
const read = (cue, length) => plain(C.read(cue, length == null ? {} : { length }));
const failure = (cue, length) => {
  try { read(cue, length); } catch (error) { return error.message; }
  return null;
};

// ---- The frame clock: 75 frames to a second, MM:SS:FF in and out.
assert.equal(C.FPS, 75, 'a CD second holds 75 frames');
assert.equal(C.parseTime('00:00:00', 'time'), 0, 'zero');
assert.equal(C.parseTime('00:02:00', 'time'), 150, 'two seconds');
assert.equal(C.parseTime('02:45:38', 'time'), 12413, 'minutes carry sixty seconds');
assert.equal(C.parseTime('07:58:74', 'time'), 35924, 'the last frame of a second');
assert.equal(C.parseTime('99:59:74', 'time'), 449999, 'the format ceiling');
assert.equal(C.parseTime('0:02:00', 'time'), 150, 'one digit minutes are read');
['00:00:75', '00:60:00', '100:00:00', '1:30', 'abc', '00:00'].forEach((value) => {
  assert.ok(failure('FILE "x.wav" WAVE\nTRACK 01 AUDIO\nINDEX 01 ' + value + '\n'), 'refused timecode ' + value);
});
assert.equal(C.formatMsf(0), '00:00:00');
assert.equal(C.formatMsf(150), '00:02:00');
assert.equal(C.formatMsf(12413), '02:45:38');
assert.equal(C.formatMsf(35924), '07:58:74');
assert.equal(C.formatMsf(12263), '02:43:38');
assert.equal(C.formatClock(75), '00:00:01.000');
assert.equal(C.formatClock(1), '00:00:00.013');
assert.equal(C.formatClock(12263), '00:02:43.507');
assert.equal(C.formatClock(35924), '00:07:58.987');

// ---- Names are made safe for a shell and a file system, extensions follow the source.
assert.equal(C.clean('Say "hi" now'), 'Say hi now');
assert.equal(C.clean('a/b:c*d'), 'a-b-c-d');
assert.equal(C.clean('  spaced   out  '), 'spaced out');
assert.equal(C.clean('x'.repeat(120)).length, 90);
assert.equal(C.extension('album.FLAC'), 'flac');
assert.equal(C.extension('rip.ape'), 'wav');
assert.equal(C.extension('image.bin'), 'wav');
assert.equal(C.extension('noextension'), 'wav');

// ---- The cue2toc example: an in-file pre-gap, a plain track and a silent pre-gap.
const EXAMPLE = 'PERFORMER "Uwe Froehn"\n' +
  'TITLE "Der Berg ruft"\n' +
  'CATALOG 1234567890123\n' +
  'FILE "uwe.froehn.wav" WAVE\n' +
  '  TRACK 01 AUDIO\n' +
  '    TITLE "Meine Mama ist die Beste"\n' +
  '    INDEX 00 00:00:00\n' +
  '    INDEX 01 00:02:00\n' +
  '  TRACK 02 AUDIO\n' +
  '    TITLE "Hoch oben im Tal"\n' +
  '    INDEX 01 02:45:38\n' +
  '  TRACK 03 AUDIO\n' +
  '    PREGAP 00:04:47\n' +
  '    INDEX 01 07:58:74\n';
const example = read(EXAMPLE);
assert.equal(example.album.performer, 'Uwe Froehn');
assert.equal(example.album.title, 'Der Berg ruft');
assert.equal(example.album.catalog, '1234567890123');
assert.equal(example.files.length, 1);
assert.equal(example.files[0].name, 'uwe.froehn.wav');
assert.equal(example.files[0].type, 'WAVE');
assert.equal(example.tracks.length, 3);
assert.deepEqual(example.tracks.map((track) => track.start), [150, 12413, 35924], 'INDEX 01 gives each start');
assert.deepEqual(example.tracks.map((track) => track.duration), [12263, 23511, null], 'the last track is left open');
assert.deepEqual(example.tracks.map((track) => track.pregap), [150, 0, 347], 'pre-gaps in frames');
assert.equal(example.tracks[0].pregapKind, 'in file', 'INDEX 00 is audio in the file');
assert.equal(example.tracks[2].pregapKind, 'silent, not in file', 'PREGAP is silence on the disc');
assert.equal(example.complete, false);
assert.equal(example.commands.length, 2, 'only tracks with a known end get a command');
assert.ok(example.warnings.some((text) => /Track 3 runs to the end/.test(text)), 'the open end is explained');
assert.equal(example.commands[0],
  'ffmpeg -i "uwe.froehn.wav" -ss 00:00:02.000 -t 00:02:43.507 -c copy "01 - Meine Mama ist die Beste.wav"',
  'the first command seeks to INDEX 01 and copies the exact length');
assert.equal(example.commands[1],
  'ffmpeg -i "uwe.froehn.wav" -ss 00:02:45.507 -t 00:05:13.480 -c copy "02 - Hoch oben im Tal.wav"',
  'the second command starts at 02:45:38');

const closed = read(EXAMPLE, '08:45:00');
assert.deepEqual(closed.tracks.map((track) => track.duration), [12263, 23511, 3451], 'the image length closes the last track');
assert.equal(closed.complete, true);
assert.equal(closed.knownFrames, 39225);
assert.equal(closed.commands.length, 3);
assert.equal(closed.commands[2],
  'ffmpeg -i "uwe.froehn.wav" -ss 00:07:58.987 -t 00:00:46.013 -c copy "03 - Track 03.wav"',
  'a track without a title falls back to its number');

// ---- A hidden track and a two second pre-gap, each in its own place.
const HIDDEN = 'TITLE "Silent Alarm"\n' +
  'PERFORMER "Bloc Party"\n' +
  'FILE "Silent Alarm.flac" WAVE\n' +
  '  TRACK 01 AUDIO\n' +
  '    TITLE "Like Eating Glass"\n' +
  '    INDEX 00 00:00:00\n' +
  '    INDEX 01 03:22:70\n' +
  '  TRACK 02 AUDIO\n' +
  '    TITLE "Helicopter"\n' +
  '    INDEX 00 07:42:69\n' +
  '    INDEX 01 07:44:69\n';
const hidden = read(HIDDEN, '10:02:00');
assert.deepEqual(hidden.tracks.map((track) => track.start), [15220, 34869]);
assert.deepEqual(hidden.tracks.map((track) => track.end), [34719, 45150], 'a track ends where the next pre-gap starts');
assert.deepEqual(hidden.tracks.map((track) => track.duration), [19499, 10281]);
assert.deepEqual(hidden.tracks.map((track) => track.pregap), [15220, 150]);
assert.equal(hidden.complete, true);
assert.equal(hidden.commands[0],
  'ffmpeg -i "Silent Alarm.flac" -ss 00:03:22.933 -t 00:04:19.987 -c copy "01 - Like Eating Glass.flac"');

// ---- Times are relative to their own FILE, so a per-track rip reads cleanly.
const MULTI = 'FILE "one.flac" WAVE\n' +
  '  TRACK 01 AUDIO\n' +
  '    TITLE "One"\n' +
  '    INDEX 01 00:00:00\n' +
  'FILE "two.flac" WAVE\n' +
  '  TRACK 01 AUDIO\n' +
  '    TITLE "Two"\n' +
  '    INDEX 01 00:00:00\n';
const multi = read(MULTI);
assert.equal(multi.files.length, 2);
assert.deepEqual(multi.files.map((file) => file.name), ['one.flac', 'two.flac']);
assert.deepEqual(multi.tracks.map((track) => track.start), [0, 0], 'each file restarts at zero');
assert.deepEqual(multi.tracks.map((track) => track.duration), [null, null]);
assert.equal(multi.commands.length, 0, 'an open end gives no command');
assert.equal(multi.warnings.length, 2);
assert.equal(failure(MULTI, '10:00:00'),
  'An image length only closes the last track of a one-file cue sheet; this sheet names 2 files, so leave it empty.');

// ---- Flags, ISRC, comments and track-level names are carried through.
const DETAILS = 'REM a comment\n' +
  '; another comment\n' +
  'FILE "x.bin" BINARY\n' +
  '  TRACK 01 MODE1/2352\n' +
  '    FLAGS DCP PRE\n' +
  '    ISRC ABCDE1234567\n' +
  '    PERFORMER "The Artist"\n' +
  '    INDEX 01 00:00:00\n' +
  '  TRACK 02 AUDIO\n' +
  '    INDEX 01 00:01:00\n';
const details = read(DETAILS, '00:02:00');
assert.equal(details.tracks[0].mode, 'MODE1/2352');
assert.deepEqual(details.tracks[0].flags, ['DCP', 'PRE']);
assert.equal(details.tracks[0].isrc, 'ABCDE1234567');
assert.equal(details.tracks[0].performer, 'The Artist');
assert.deepEqual(details.tracks.map((track) => track.duration), [75, 75]);
assert.equal(details.commands[0],
  'ffmpeg -i "x.bin" -ss 00:00:00.000 -t 00:00:01.000 -c copy "01 - Track 01.wav"');

// ---- Refusals name the field that is wrong.
const refusals = [
  { cue: '', error: 'Paste a cue sheet first.' },
  { cue: '   \n\t\n', error: 'Paste a cue sheet first.' },
  { cue: 'FILE "x.wav" WAVE\n', error: 'FILE "x.wav" is named on line 1 but no TRACK follows it, so there is nothing to cut.' },
  { cue: 'TRACK 01 AUDIO\nINDEX 01 00:00:00\n', error: 'Line 1: TRACK appears before any FILE command, so no file holds it.' },
  { cue: 'FILE "x.wav" WAVE\nTRACK 01 AUDIO\nINDEX 01 00:00:75\n',
    error: 'Line 3: INDEX 01 "00:00:75" has 75 frames; there are 75 frames to a second, numbered 0 to 74.' },
  { cue: 'FILE "x.wav" WAVE\nTRACK 01 AUDIO\nINDEX 01 00:60:00\n',
    error: 'Line 3: INDEX 01 "00:60:00" has 60 seconds; a minute holds only 0 to 59.' },
  { cue: 'FILE "x.wav" WAVE\nTRACK 01 AUDIO\nTITLE "No start"\n',
    error: 'Track 1 ("No start") has no INDEX 01, so its start is unknown.' },
  { cue: 'FILE "x.wav" WAVE\nTRACK 02 AUDIO\nINDEX 01 00:00:00\nTRACK 01 AUDIO\nINDEX 01 00:01:00\n',
    error: 'Line 4: track 1 follows track 2; track numbers must rise inside a file.' },
  { cue: 'FILE "x.wav" WAVE\nTRACK 00 AUDIO\nINDEX 01 00:00:00\n',
    error: 'Line 2: track number 0 is outside 1 to 99.' },
  { cue: 'FILE "x.wav" WAVE\nTRACK 01 AUDIO\nINDEX 01 00:05:00\nINDEX 00 00:06:00\n',
    error: 'Line 4: INDEX 00 comes after INDEX 01 inside track 1; index numbers must rise.' },
  { cue: 'FILE "x.wav" WAVE\nTRACK 01 AUDIO\nINDEX 00 00:00:00\nINDEX 01 00:02:00\nPREGAP 00:02:00\n',
    error: 'Line 5: track 1 carries both INDEX 00 and PREGAP; the format allows one or the other.' },
  { cue: 'FILE "x.wav" WAVE\nTRACK 01 AUDIO\nINDEX 01 00:00:30\nTRACK 02 AUDIO\nINDEX 01 00:00:10\n',
    error: 'Track 2 starts at 00:00:10, before track 1 at 00:00:30.' },
  { cue: 'FILE "x.wav" WAVE\nTRACK 01 AUDIO\nINDEX 01 00:10:00\n', length: '00:05:00',
    error: 'Track 1 starts at 00:10:00 but ends at 00:05:00; check the image length.' },
];
refusals.forEach((entry, index) => {
  assert.equal(failure(entry.cue, entry.length), entry.error, 'refusal ' + index);
});

// ---- The catalog record and every case it carries.
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'the catalog carries the tool');
assert.equal(record.name, 'CUE Sheet Parser');
assert.equal(record.category, 'Audio');
assert.equal(record.subcategory, 'Analysis & validation');
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.equal(record.listed, true);
assert.ok(record.description.length > 80, 'the description explains the tool');
assert.match(record.method, /INDEX 01/);
assert.match(record.method, /75 frames/);
assert.equal(record.sources.length, 1, 'one source');
assert.match(record.sources[0].url, /^https:\/\//, 'sources are absolute https links');
assert.ok(record.sources[0].title.length > 40, 'the title names the document');
assert.ok(record.testCases.length >= 12, 'the record carries the cases');

const fields = {
  trackCount: (result) => result.tracks.length,
  fileCount: (result) => result.files.length,
  starts: (result) => result.tracks.map((track) => track.start),
  durations: (result) => result.tracks.map((track) => track.duration),
  pregaps: (result) => result.tracks.map((track) => track.pregap),
  complete: (result) => result.complete,
  commands: (result) => result.commands.length,
  knownFrames: (result) => result.knownFrames,
  title: (result) => result.album.title,
  firstTitle: (result) => result.tracks[0].title,
  firstPerformer: (result) => result.tracks[0].performer,
  firstIsrc: (result) => result.tracks[0].isrc,
  firstMode: (result) => result.tracks[0].mode,
  firstFlags: (result) => result.tracks[0].flags,
  warnings: (result) => result.warnings.length,
};
record.testCases.forEach((testCase) => {
  if (testCase.expectedError) {
    assert.equal(failure(testCase.input.cue, testCase.input.length), testCase.expectedError, testCase.name);
    return;
  }
  const result = read(testCase.input.cue, testCase.input.length);
  Object.keys(testCase.expected).forEach((key) => {
    assert.ok(fields[key], 'unknown expected field ' + key);
    assert.deepEqual(fields[key](result), testCase.expected[key], testCase.name + ' - ' + key);
  });
});

// ---- The page contract: one self-contained page, the shared shell, no remote assets.
assert.match(html, /<title>CUE Sheet Parser &mdash; Virtual Tools<\/title>/, 'the title');
assert.match(html, /<meta name="description" content="Read a CD cue sheet/, 'the description meta');
assert.match(html, /<div id="site-header"><\/div>/, 'the shared header');
assert.match(html, /<script src="\/assets\/app\.js"><\/script>/, 'the shared shell script');
assert.match(html, /<link rel="stylesheet" href="\/assets\/style\.css">/, 'the shared stylesheet');
assert.match(html, /<label for="cue">/, 'the cue field is labelled');
assert.match(html, /<label for="length">/, 'the length field is labelled');
assert.ok(!/<script src="(?!\/assets\/)/.test(html), 'only local scripts');
assert.ok(!/innerHTML/.test(html), 'the page builds its output without innerHTML');
assert.match(html, /id="err" role="alert"/, 'the error line is announced');
assert.match(html, /id="status" role="status"/, 'the summary line is announced');
assert.match(html, /\.table-scroll\{overflow-x:auto/, 'the table scrolls instead of overflowing');
assert.match(html, /@media \(max-width:560px\)/, 'a small-screen rule');
assert.equal(catalog.tools.length, 2991, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2729, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Audio').length, 77, 'Audio count');
console.log('cue-sheet-parser: ' + record.testCases.length + ' catalog cases and the core invariants pass');
