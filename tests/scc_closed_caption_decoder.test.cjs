/* SCC closed caption decoder: the timecode and parity rules, the CEA-608
   control codes, the two screen banks, pop-on and roll-up cues, the character
   sets agreed with FFmpeg's EIA-608 decoder, the catalog replay and the page
   contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'scc-closed-caption-decoder';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* scc-core:start */';
const endMarker = '/* scc-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(core), 'the core stays free of DOM access');
assert.ok(!/fetch\(|XMLHttpRequest|WebSocket|sendBeacon|eval\(|new Function/.test(core), 'the core never leaves the browser');
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = SccCore;', sandbox);
const C = sandbox.module.exports;
const plain = (value) => JSON.parse(JSON.stringify(value));

const parity = (byte) => (byte.toString(2).split('1').length - 1) % 2 ? byte : byte | 0x80;
const w = (hi, lo) => parity(hi).toString(16).padStart(2, '0') + parity(lo).toString(16).padStart(2, '0');
const words = (text) => {
  const out = [];
  for (let i = 0; i < text.length; i += 2) out.push(w(text.charCodeAt(i), i + 1 < text.length ? text.charCodeAt(i + 1) : 0x00));
  return out;
};
const file = (rows) => 'Scenarist_SCC V1.0\n\n' + rows.join('\n\n') + '\n';
const ENM = [w(0x14, 0x2e), w(0x14, 0x2e)];
const RCL = [w(0x14, 0x20), w(0x14, 0x20)];
const EOC = [w(0x14, 0x2f), w(0x14, 0x2f)];
const EDM = [w(0x14, 0x2c), w(0x14, 0x2c)];
const CR = w(0x14, 0x2d);
const read = (value) => plain(C.decode(value));
const failure = (value) => {
  try { read(value); } catch (error) { return error.message; }
  return null;
};
const textsOf = (result) => result.cues.map((cue) => cue.rows.map((row) => row.text).join(' / '));
const rowsOf = (result) => result.cues.map((cue) => cue.rows.map((row) => row.row));

// ---- Odd parity: the top bit makes every byte's bit count odd.
assert.equal(C.parityOk(0x94), true, '0x94 carries odd parity');
assert.equal(C.parityOk(0x14), false, '0x14 has an even bit count');
assert.equal(C.parityOk(0x2c), true, 'a seven-bit byte can be odd on its own');
assert.equal(parity(0x14), 0x94, 'the parity helper sets the high bit');
assert.equal(C.charFor('basic', 0x41), 'A');
assert.equal(C.charFor('basic', 0x2a), '\u00e1', '0x2a is a-acute, not an asterisk');
assert.equal(C.charFor('basic', 0x7f), '\u2588', '0x7f is a solid block');
assert.equal(C.charFor('special', 0x37), '\u266a', 'the special set carries the music note');
assert.equal(C.charFor('sf', 0x20), '\u00c1', 'the Spanish set starts at A-acute');
assert.equal(C.charFor('pg', 0x34), '\u00df', 'the German set carries sharp s');

// ---- Timecode: 29.97 with and without the drop-frame rule.
assert.equal(C.framesFromParts(0, 0, 1, 0, false), 30);
assert.equal(C.framesFromParts(0, 1, 0, 2, true), 1800, '00:01:00;02 is frame 1800');
assert.equal(C.framesFromParts(0, 10, 0, 0, true), 17982, 'ten minutes hold 17982 frames');
assert.equal(C.timecodeFromFrames(1800, true), '00:01:00;02');
assert.equal(C.timecodeFromFrames(17982, true), '00:10:00;00');
assert.equal(C.timecodeFromFrames(30, false), '00:00:01:00');
assert.equal(C.timecodeFromFrames(0, false), '00:00:00:00');
assert.equal(C.timecodeFromFrames(107892, true), '01:00:00;00');
assert.ok(Math.abs(C.secondsFromFrames(30) - 1.001) < 1e-9, 'thirty frames are 1.001 seconds');

// ---- Two pop-on captions: the bank swap, a row and a colour.
const POPON = file([
  '00:00:01:00\t' + [...ENM, ...RCL, w(0x11, 0x40), ...words('VIRTUAL TOOLS'), ...EOC].join(' '),
  '00:00:03:12\t' + [...ENM, ...RCL, w(0x12, 0x4a), ...words('SCC CAPTIONS DECODED '), w(0x11, 0x37), ...EOC].join(' '),
  '00:00:06:00\t' + EDM.join(' ')
]);
const popon = read(POPON);
assert.equal(popon.cues.length, 2, 'two captions');
assert.equal(popon.stats.words, 35, 'thirty-five words');
assert.equal(popon.stats.parityErrors, 0);
assert.deepEqual(popon.warnings, []);
assert.deepEqual(popon.cues.map((cue) => [cue.startTimecode, cue.endTimecode]),
  [['00:00:01:00', '00:00:03:12'], ['00:00:03:12', '00:00:06:00']]);
assert.deepEqual(textsOf(popon), ['VIRTUAL TOOLS', 'SCC CAPTIONS DECODED \u266a']);
assert.deepEqual(rowsOf(popon), [[1], [3]]);
assert.deepEqual(popon.cues[1].rows[0].styles, ['yellow'], 'the second caption is yellow');
assert.equal(popon.stats.commands.RCL, 2, 'the doubled command counts once per line');
assert.equal(popon.stats.commands.EOC, 2);
assert.equal(popon.stats.commands.EDM, 1);
assert.ok(Math.abs(popon.cues[0].duration - (102 - 30) * 1001 / 30000) < 1e-9, 'the cue runs between its two timecodes');

// ---- Pop-on text is invisible until End of Caption swaps the banks.
const loading = read(file(['00:00:01:00\t' + [...RCL, w(0x11, 0x40), ...words('HIDDEN')].join(' ')]));
assert.equal(loading.cues.length, 0, 'a caption still loading is not on screen');
const swapped = read(file(['00:00:01:00\t' + [...RCL, w(0x11, 0x40), ...words('SHOWN'), ...EOC].join(' ')]));
assert.deepEqual(textsOf(swapped), ['SHOWN']);

// ---- Preamble Address Codes: every row, and the attribute table.
const rowFor = (hi, lo) => {
  const result = read(file(['00:00:01:00\t' + [w(hi, lo), ...words('X')].join(' ')]));
  return result.cues.length ? result.cues[0].rows[0].row : null;
};
assert.equal(rowFor(0x11, 0x40), 1, 'row 1');
assert.equal(rowFor(0x11, 0x60), 2, 'row 2');
assert.equal(rowFor(0x12, 0x40), 3, 'row 3');
assert.equal(rowFor(0x12, 0x7f), 4, 'row 4');
assert.equal(rowFor(0x15, 0x40), 5, 'row 5');
assert.equal(rowFor(0x15, 0x60), 6, 'row 6');
assert.equal(rowFor(0x16, 0x40), 7, 'row 7');
assert.equal(rowFor(0x16, 0x60), 8, 'row 8');
assert.equal(rowFor(0x17, 0x40), 9, 'row 9');
assert.equal(rowFor(0x17, 0x60), 10, 'row 10');
assert.equal(rowFor(0x10, 0x40), 11, 'row 11');
assert.equal(rowFor(0x13, 0x40), 12, 'row 12');
assert.equal(rowFor(0x13, 0x60), 13, 'row 13');
assert.equal(rowFor(0x14, 0x40), 14, 'row 14');
assert.equal(rowFor(0x14, 0x60), 15, 'row 15');
const invalidPac = read(file(['00:00:01:00\t' + [w(0x10, 0x60), ...words('X')].join(' ')]));
assert.equal(invalidPac.cues[0].rows[0].row, 11, 'an unassigned code leaves the cursor on its default row');
assert.match(invalidPac.warnings[0], /is not a code CEA-608 assigns/);

const attribute = (hi, lo) => {
  const result = read(file(['00:00:01:00\t' + [w(hi, lo), ...words('X')].join(' ')]));
  return result.cues[0].rows[0];
};
assert.deepEqual(attribute(0x11, 0x40).styles, [], 'white without underline');
assert.deepEqual(attribute(0x11, 0x41).styles, ['underline']);
assert.deepEqual(attribute(0x11, 0x44).styles, ['blue']);
assert.deepEqual(attribute(0x11, 0x4e).styles, ['italics']);
assert.deepEqual(attribute(0x11, 0x4f).styles, ['underline', 'italics']);
assert.equal(attribute(0x11, 0x52).text, '    X', 'a PAC at index 18 indents four columns');
assert.equal(attribute(0x11, 0x5e).text.trimStart(), 'X', 'the text itself follows the indent');
assert.equal(attribute(0x11, 0x5e).text.length, 29, 'a PAC at index 30 indents 28 columns');

// ---- Mid-row codes restyle the text that follows; tab offsets move the cursor.
const midrow = read(file(['00:00:01:00\t' + [...RCL, w(0x11, 0x40), ...words('A'), w(0x11, 0x2a), ...words('B'), ...EOC].join(' ')]));
assert.equal(midrow.cues[0].rows[0].text, 'A B');
assert.deepEqual(midrow.cues[0].rows[0].styles, ['yellow'], 'the mid-row code turns the rest yellow');
assert.equal(midrow.stats.commands['mid-row'], 1);
const tabbed = read(file(['00:00:01:00\t' + [...RCL, w(0x11, 0x40), ...words('AB'), w(0x17, 0x23), ...words('C'), ...EOC].join(' ')]));
assert.equal(tabbed.cues[0].rows[0].text, 'AB   C', 'a tab offset of three moves three columns');

// ---- Roll-up: the window keeps its rows and each carriage return pushes up.
const ROLL = file([
  '00:00:01:00\t' + [w(0x14, 0x25), w(0x14, 0x25), w(0x14, 0x60), ...words('FIRST LINE'), CR].join(' '),
  '00:00:02:00\t' + [w(0x14, 0x60), ...words('SECOND LINE'), CR].join(' '),
  '00:00:03:00\t' + EDM.join(' ')
]);
const roll = read(ROLL);
assert.equal(roll.cues.length, 2, 'two roll-up cues');
assert.deepEqual(textsOf(roll), ['FIRST LINE', 'SECOND LINE']);
assert.deepEqual(rowsOf(roll), [[14], [14]], 'the carriage return lifts each line one row');
assert.deepEqual(roll.cues.map((cue) => [cue.startTimecode, cue.endTimecode]),
  [['00:00:01:00', '00:00:02:00'], ['00:00:02:00', '00:00:03:00']]);
assert.equal(roll.stats.commands.RU2, 1);
assert.equal(roll.stats.commands.CR, 2);

// ---- Special and extended characters, agreed with FFmpeg's decoder.
const CHARS = file([
  '00:00:01:00\t' + [...ENM, ...RCL, w(0x13, 0x40), ...words('SET '), w(0x11, 0x30), w(0x11, 0x37), w(0x12, 0x20), w(0x12, 0x22), ...EOC].join(' '),
  '00:00:04:00\t' + EDM.join(' ')
]);
const chars = read(CHARS);
assert.deepEqual(textsOf(chars), ['SET \u00ae\u00d3'], 'a two-byte character is written over the cell it backs onto');

// ---- Drop-frame timecodes survive the round trip.
const DF = file([
  '00:01:00;02\t' + [...ENM, ...RCL, w(0x11, 0x40), ...words('FIRST CAPTION'), ...EOC].join(' '),
  '00:02:00;02\t' + EDM.join(' ')
]);
const df = read(DF);
assert.equal(df.dropFrame, true);
assert.deepEqual(df.cues.map((cue) => [cue.startTimecode, cue.endTimecode]), [['00:01:00;02', '00:02:00;02']]);
assert.deepEqual(textsOf(df), ['FIRST CAPTION']);

// ---- Faults: parity, unknown codes, a timecode that runs backwards, mixed separators.
const parityFault = read(file(['00:00:01:00\t' + [w(0x14, 0x20), w(0x14, 0x20), w(0x11, 0x40), '4120', w(0x11, 0x40)].join(' ')]));
assert.equal(parityFault.stats.parityErrors, 1, 'one word fails parity');
assert.equal(parityFault.warnings.length, 1);
assert.match(parityFault.warnings[0], /fails odd parity/);
const unknown = read(file(['00:00:01:00\t' + [w(0x16, 0x22)].join(' ')]));
assert.equal(unknown.stats.unknownCodes, 1, '0x16 0x22 is no CEA-608 code');
assert.match(unknown.warnings[0], /is not a code CEA-608 assigns/);
const backwards = read(file(['00:00:02:00\t' + EDM.join(' '), '00:00:01:00\t' + EDM.join(' ')]));
assert.ok(backwards.warnings.some((line) => /runs before the line above/.test(line)), 'a backwards timecode is reported');
const mixed = read(file(['00:00:01:00\t' + EDM.join(' '), '00:00:02;00\t' + EDM.join(' ')]));
assert.ok(mixed.warnings.some((line) => /switches between/.test(line)), 'mixed separators are reported');

// ---- Refusals name the line and the field that is wrong.
const refusals = [
  { input: '', error: 'Paste a Scenarist SCC file first.' },
  { input: '   \n\t ', error: 'Paste a Scenarist SCC file first.' },
  { input: 'SCENARIST_SCC V1.0\n\n00:00:01:00\t9420 9420\n',
    error: 'The first line must read "Scenarist_SCC V1.0"; this input starts with "SCENARIST_SCC V1.0".' },
  { input: 'Scenarist_SCC V1.0\n\n00:00:01:00\t942 9420\n',
    error: 'Line 3: "942" is not a caption word; each word is exactly four hex digits (two bytes).' },
  { input: 'Scenarist_SCC V1.0\n\n00:00:01:00\t94zz 9420\n',
    error: 'Line 3: "94zz" is not a caption word; each word is exactly four hex digits (two bytes).' },
  { input: 'Scenarist_SCC V1.0\n\n00:00:01:30\t9420 9420\n',
    error: 'Line 3: frame 30 is outside 00-29; SCC timecode runs at 29.97 frames per second.' },
  { input: 'Scenarist_SCC V1.0\n\n00:60:01:00\t9420 9420\n',
    error: 'Line 3: 60:01 is not a valid minute and second; both run from 00 to 59.' },
  { input: 'Scenarist_SCC V1.0\n\n00:00:01:00\n',
    error: 'Line 3: the timecode has no caption words after it.' },
  { input: 'Scenarist_SCC V1.0\n\nhello\n',
    error: 'Line 3: "hello" is not a timecode followed by caption words (HH:MM:SS:FF, or HH:MM:SS;FF for drop-frame).' },
  { input: 'Scenarist_SCC V1.0\n',
    error: 'No caption lines follow the Scenarist_SCC V1.0 header; add at least one timecode line.' },
];
refusals.forEach((entry, index) => {
  assert.equal(failure(entry.input), entry.error, 'refusal ' + index);
});

// ---- The catalog record and every case it carries.
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'the catalog carries the tool');
assert.equal(record.name, 'SCC Closed Caption Decoder');
assert.equal(record.category, 'Video');
assert.equal(record.subcategory, 'Analysis & validation');
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.equal(record.listed, true);
assert.ok(record.description.length > 120, 'the description explains the tool');
assert.match(record.method, /29\.97/);
assert.match(record.method, /FFmpeg/);
assert.equal(record.sources.length, 2, 'two sources');
record.sources.forEach((source) => assert.match(source.url, /^https:\/\//, 'sources are absolute https links'));
assert.ok(record.sources.some((source) => /SCC_FORMAT/.test(source.url)), 'the format is documented');
assert.ok(record.sources.some((source) => /ccaption_dec\.c/.test(source.url)), 'the decoder model is cited');
assert.ok(record.testCases.length >= 10, 'the record carries the cases');
assert.ok(record.testCases.some((testCase) => testCase.kind === 'validation'), 'refusals are pinned');
assert.ok(record.testCases.some((testCase) => testCase.kind === 'golden'), 'goldens are pinned');

const fields = {
  cues: (result) => result.cues.length,
  startTimecodes: (result) => result.cues.map((cue) => cue.startTimecode),
  endTimecodes: (result) => result.cues.map((cue) => cue.endTimecode),
  texts: (result) => textsOf(result),
  rows: (result) => rowsOf(result),
  styles: (result) => result.cues.map((cue) => cue.rows.flatMap((row) => row.styles)),
  parityErrors: (result) => result.stats.parityErrors,
  warnings: (result) => result.warnings.length,
  dropFrame: (result) => result.dropFrame,
};
record.testCases.forEach((testCase) => {
  if (testCase.expectedError) {
    assert.equal(failure(testCase.input.scc), testCase.expectedError, testCase.name);
    return;
  }
  const result = read(testCase.input.scc);
  Object.keys(testCase.expected).forEach((key) => {
    if (key === 'commands') {
      Object.keys(testCase.expected.commands).forEach((name) => {
        assert.equal(result.stats.commands[name], testCase.expected.commands[name], testCase.name + ' - ' + name);
      });
      return;
    }
    assert.ok(fields[key], 'unknown expected field ' + key);
    assert.deepEqual(fields[key](result), testCase.expected[key], testCase.name + ' - ' + key);
  });
});

// ---- The page contract: one self-contained page, the shared shell, no remote assets.
assert.match(html, /<title>SCC Closed Caption Decoder &mdash; Virtual Tools<\/title>/, 'the title');
assert.match(html, /<meta name="description" content="Decode a Scenarist SCC file/, 'the description meta');
assert.match(html, /<div id="site-header"><\/div>/, 'the shared header');
assert.match(html, /<script src="\/assets\/app\.js"><\/script>/, 'the shared shell script');
assert.match(html, /<link rel="stylesheet" href="\/assets\/style\.css">/, 'the shared stylesheet');
assert.match(html, /<label for="scc">/, 'the caption field is labelled');
assert.ok(!/<script src="(?!\/assets\/)/.test(html), 'only local scripts');
assert.ok(!/innerHTML/.test(html), 'the page builds its output without innerHTML');
assert.match(html, /id="err" role="alert"/, 'the error line is announced');
assert.match(html, /id="status" role="status"/, 'the summary line is announced');
assert.match(html, /\.table-scroll\{overflow-x:auto/, 'the table scrolls instead of overflowing');
assert.match(html, /@media \(max-width:640px\)/, 'a small-screen rule');
assert.match(html, /event\.key === "Enter"/, 'Ctrl+Enter submits');
assert.equal(catalog.tools.length, 3024, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2762, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Video').length, 77, 'Video count');
console.log('scc-closed-caption-decoder: ' + record.testCases.length + ' catalog cases and the core invariants pass');
