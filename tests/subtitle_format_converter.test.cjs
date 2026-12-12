/* Subtitle format converter: catalog replay, an independent line-scanner reference
   for both directions, randomised round trips, refusals and the page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'subtitle-format-converter';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* subtitle-format-core:start */';
const endMarker = '/* subtitle-format-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(core), 'the core stays free of DOM access');

const sandbox = { module: {}, TextEncoder };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = SubtitleFormatCore;', sandbox);
const C = sandbox.module.exports;

const plain = (value) => JSON.parse(JSON.stringify(value));
const run = (input) => plain(C.convert(input));
const failure = (input) => {
  try { run(input); } catch (error) { return error.message; }
  return null;
};

// ---- Exported contract.
assert.deepEqual(plain(C.TARGETS), ['vtt', 'srt']);
assert.equal(C.LIMITS.maxChars, 2000000);
assert.equal(C.LIMITS.maxCues, 5000);
assert.deepEqual(plain(Object.keys(C)).sort(),
  ['EXTENSIONS', 'LABELS', 'LIMITS', 'MESSAGES', 'TARGETS', 'byteLength', 'convert', 'detect',
    'parseTimingLine', 'srtTime', 'vttTime']);

// ---- Independent reference: a sequential line scanner that splits the timing
// line with indexOf and parses timestamps by slicing, so it shares neither the
// regex grammar nor the block splitting of the page.
const pad = (value, width) => String(value).padStart(width, '0');

function refTime(s, comma) {
  const sep = comma ? ',' : '.';
  const cut = s.lastIndexOf(sep);
  if (cut === -1 || cut !== s.length - 4) return null;
  const frac = s.slice(cut + 1);
  if (!/^\d{3}$/.test(frac)) return null;
  const hms = s.slice(0, cut).split(':');
  let hours;
  let minutes;
  let seconds;
  if (hms.length === 3) [hours, minutes, seconds] = hms;
  else if (hms.length === 2 && !comma) { hours = '0'; [minutes, seconds] = hms; }
  else return null;
  if (!/^\d{1,}$/.test(hours) || !/^\d{2}$/.test(minutes) || !/^\d{2}$/.test(seconds)) return null;
  if (Number(minutes) > 59 || Number(seconds) > 59) return null;
  return ((Number(hours) * 60 + Number(minutes)) * 60 + Number(seconds)) * 1000 + Number(frac);
}

function refStamp(ms, comma) {
  const hours = Math.floor(ms / 3600000);
  const minutes = Math.floor(ms / 60000) % 60;
  const seconds = Math.floor(ms / 1000) % 60;
  return pad(hours, 2) + ':' + pad(minutes, 2) + ':' + pad(seconds, 2)
    + (comma ? ',' : '.') + pad(ms % 1000, 3);
}

function refBlocks(text) {
  const blocks = [];
  let current = [];
  for (const line of text.split('\n')) {
    if (line.trim() === '') {
      if (current.length) { blocks.push(current); current = []; }
    } else {
      current.push(line);
    }
  }
  if (current.length) blocks.push(current);
  return blocks;
}

function refDetect(text) {
  if (/^WEBVTT([ \t]|$)/.test(text.split('\n')[0].trim())) return 'vtt';
  for (const line of text.split('\n')) {
    if (line.indexOf('-->') === -1) continue;
    if (/,(\d{3})([ \t]*-->)/.test(line)) return 'srt';
    if (/\.(\d{3})([ \t]*-->)/.test(line)) return 'vtt';
  }
  return null;
}

function refConvert(input) {
  let text = input.text.replace(/\r\n?/g, '\n');
  if (text.charCodeAt(0) === 0xFEFF) text = text.slice(1);
  const source = refDetect(text);
  const target = input.target;
  let body = text;
  let headerText = false;
  if (source === 'vtt') {
    const lines = body.split('\n');
    headerText = lines[0].trim().slice('WEBVTT'.length).trim() !== '';
    body = lines.slice(1).join('\n');
  }
  const comma = (format) => format === 'srt';
  const cues = [];
  const counts = { comments: 0, styles: 0, regions: 0, settings: 0, identifiers: 0, numbers: 0 };
  for (const lines of refBlocks(body)) {
    if (source === 'vtt' && /^(NOTE|STYLE|REGION)([ \t]|$)/.test(lines[0])) {
      if (lines[0].startsWith('NOTE')) counts.comments += 1;
      else if (lines[0].startsWith('STYLE')) counts.styles += 1;
      else counts.regions += 1;
      continue;
    }
    let timingLine;
    let cueLines;
    if (lines[0].indexOf('-->') !== -1) { timingLine = lines[0]; cueLines = lines.slice(1); }
    else if (lines[1] !== undefined && lines[1].indexOf('-->') !== -1) {
      timingLine = lines[1];
      cueLines = lines.slice(2);
      if (/^\d{1,}$/.test(lines[0].trim())) counts.numbers += 1;
      else counts.identifiers += 1;
    }
    const arrow = timingLine.indexOf('-->');
    const startRaw = timingLine.slice(0, arrow).trim();
    let tail = timingLine.slice(arrow + 3).trim();
    let settings = '';
    if (source === 'vtt') {
      const space = tail.search(/[ \t]/);
      if (space !== -1) { settings = tail.slice(space).trim(); tail = tail.slice(0, space); }
    }
    if (settings !== '') counts.settings += 1;
    const s = refTime(startRaw, comma(source));
    const e = refTime(tail, comma(source));
    cues.push({ start: s, end: e, text: cueLines.join('\n') });
  }
  const out = [];
  if (target === 'vtt') {
    for (const cue of cues) out.push(refStamp(cue.start, false) + ' --> ' + refStamp(cue.end, false) + '\n' + cue.text.replaceAll('-->', '--&gt;'));
    return { output: 'WEBVTT\n\n' + out.join('\n\n') + '\n', cues: cues.length,
      commentsDropped: counts.comments, stylesDropped: counts.styles, regionsDropped: counts.regions,
      settingsDropped: counts.settings, identifiersDropped: counts.identifiers,
      numbersDropped: counts.numbers, headerTextDropped: headerText };
  }
  for (let index = 0; index < cues.length; index += 1) {
    out.push((index + 1) + '\n' + refStamp(cues[index].start, true) + ' --> '
      + refStamp(cues[index].end, true) + '\n' + cues[index].text.replaceAll('--&gt;', '-->'));
  }
  return { output: out.join('\n\n') + '\n', cues: cues.length,
    commentsDropped: counts.comments, stylesDropped: counts.styles, regionsDropped: counts.regions,
    settingsDropped: counts.settings, identifiersDropped: counts.identifiers,
    numbersDropped: counts.numbers, headerTextDropped: headerText };
}

// ---- The named cases in the catalog, replayed through the reference.
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record missing');
assert.equal(record.testCases.length, 20, '20 catalog cases');
assert.equal(record.testCases.filter((entry) => entry.kind === 'golden').length, 10);
assert.equal(record.testCases.filter((entry) => entry.kind === 'boundary').length, 4);
assert.equal(record.testCases.filter((entry) => entry.kind === 'validation').length, 6);

let rehearsed = 0;
for (const testCase of record.testCases) {
  const { text, target } = testCase.input;
  if (testCase.expected.error) {
    assert.equal(failure({ text, target }), testCase.expected.error, 'refusal: ' + testCase.name);
    continue;
  }
  const result = run({ text, target });
  const expected = refConvert({ text, target });
  for (const key of ['output', 'cues', 'commentsDropped', 'stylesDropped', 'regionsDropped',
    'settingsDropped', 'identifiersDropped', 'numbersDropped', 'headerTextDropped']) {
    assert.equal(result[key], expected[key], testCase.name + ' ' + key);
    assert.equal(result[key], testCase.expected[key], 'catalog expectation ' + testCase.name + ' ' + key);
  }
  assert.equal(result.bytesOut, Buffer.byteLength(result.output, 'utf8'), 'byte count ' + testCase.name);
  assert.equal(result.bytesIn, Buffer.byteLength(text, 'utf8'), 'input bytes ' + testCase.name);
  rehearsed += 1;
}
assert.equal(rehearsed, 14, 'fourteen catalog cases are replayed');

// ---- Named behaviours worth stating in prose.
const basic = run({ text: '1\n00:00:01,000 --> 00:00:04,000\nHi.\n', target: 'vtt' });
assert.equal(basic.output, 'WEBVTT\n\n00:00:01.000 --> 00:00:04.000\nHi.\n');
assert.equal(basic.source, 'srt');
assert.equal(basic.extension, '.vtt');
assert.equal(basic.numbersDropped, 1);
assert.equal(basic.identifiersDropped, 0);
assert.equal(C.srtTime(3723004), '01:02:03,004');
assert.equal(C.vttTime(3723004), '01:02:03.004');
assert.equal(C.srtTime(360000000), '100:00:00,000', 'hours past 99 are not truncated');
assert.equal(C.srtTime(999), '00:00:00,999');
assert.equal(C.detect('WEBVTT\n\n00:01.000 --> 00:02.000\nHi.\n'), 'vtt');
assert.equal(C.detect('1\n00:00:01,000 --> 00:00:02,000\nHi.\n'), 'srt');
assert.equal(C.detect('plain words'), null);

// A SubRip sequence number is kept out of WebVTT, and WebVTT identifiers are counted when lost.
const numbered = run({ text: '42\n00:00:01,000 --> 00:00:02,000\nHi.\n', target: 'vtt' });
assert.equal(numbered.output, 'WEBVTT\n\n00:00:01.000 --> 00:00:02.000\nHi.\n');
assert.equal(numbered.numbersDropped, 1);
const identified = run({ text: 'WEBVTT\n\nchapter-1\n00:01.000 --> 00:02.000\nHi.\n', target: 'srt' });
assert.equal(identified.identifiersDropped, 1);
assert.equal(identified.output, '1\n00:00:01,000 --> 00:00:02,000\nHi.\n');

// A note block that contains an arrow is still a comment, not a cue.
const noteArrow = run({ text: 'WEBVTT\n\nNOTE 00:01.000 --> 00:02.000 is the first cue\n\n00:03.000 --> 00:04.000\nReal cue.\n', target: 'srt' });
assert.equal(noteArrow.cues, 1);
assert.equal(noteArrow.commentsDropped, 1);
assert.equal(noteArrow.output, '1\n00:00:03,000 --> 00:00:04,000\nReal cue.\n');

// ---- Refusals stay specific.
assert.equal(failure({ text: '   ', target: 'vtt' }), 'Paste the subtitle text you want to convert.');
assert.equal(failure({ text: 'plain words', target: 'vtt' }),
  'No subtitle cues were found. Paste SubRip or WebVTT text with a timing line such as 00:00:01,000 --> 00:00:04,000.');
assert.equal(failure({ text: '1\n00:00:01,000 --> 00:00:02,000\nHi.\n', target: 'ass' }),
  'Choose the format to write: WebVTT or SubRip.');
assert.equal(failure({ text: '1\n00:00:01,000 --> 00:00:01,000\nHi.\n', target: 'vtt' }),
  'Cue 1 ends at or before it starts.');
assert.equal(failure({ text: '1\n00:00:01,000 --> 00:00:02,000\n\n2\n00:00:03,000 --> 00:00:04,000\nHi.\n', target: 'vtt' }),
  'Cue 1 has no subtitle text.');
assert.equal(failure({ text: '1\n00:00:01,000 --> 00:00:02,000\nHi.\n\n2\n00:00:03,00 --> 00:00:04,000\nBad.\n', target: 'vtt' }),
  'Block 2 has a timing line that is not valid subtitle timing: 00:00:03,00 --> 00:00:04,000');
assert.equal(failure({ text: '1\n00:00:01,000 --> 00:00:02,000\nHi.\n\n2\n00:00:03.000 --> 00:00:04.000\nBad.\n', target: 'vtt' }),
  'The SubRip timing line must use a comma before the milliseconds.');
assert.equal(failure({ text: '1\n00:00:01,000 --> 00:00:02,000\nHi.\n', target: 'srt' }),
  'The text is already SubRip. Choose WebVTT (.vtt) as the target.');

// ---- The caps are inclusive and the message names the limit.
const many = Array.from({ length: 5000 }, (_, index) => (index + 1) + '\n00:00:01,000 --> 00:00:02,000\nCue.\n');
const atCueCap = run({ text: many.join('\n'), target: 'vtt' });
assert.equal(atCueCap.cues, 5000);
assert.equal(failure({ text: many.join('\n') + '\n5001\n00:00:01,000 --> 00:00:02,000\nCue.\n', target: 'vtt' }),
  'That is more than 5,000 cues; convert a smaller subtitle file.');
assert.equal(failure({ text: 'x'.repeat(2000001), target: 'vtt' }),
  'That is more than 2,000,000 characters; convert a smaller subtitle file.');

// ---- Randomised agreement, both directions, and a lossless round trip.
let seed = 20261202;
const random = () => {
  seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
  return seed / 4294967296;
};
const words = ['the', 'quick', 'fox', '\u00e9t\u00e9', '\u4e2d\u6587', 'line', 'two', 'A --> B', '<i>styled</i>', '42'];
const textLine = () => {
  const count = 1 + Math.floor(random() * 4);
  const parts = [];
  for (let index = 0; index < count; index += 1) parts.push(words[Math.floor(random() * words.length)]);
  return parts.join(' ');
};
const stamp = (ms, comma) => {
  const hours = Math.floor(ms / 3600000);
  return pad(hours, 2) + ':' + pad(Math.floor(ms / 60000) % 60, 2) + ':'
    + pad(Math.floor(ms / 1000) % 60, 2) + (comma ? ',' : '.') + pad(ms % 1000, 3);
};
for (let trial = 0; trial < 150; trial += 1) {
  const cueCount = 1 + Math.floor(random() * 5);
  const cues = [];
  let clock = Math.floor(random() * 5000);
  for (let index = 0; index < cueCount; index += 1) {
    const start = clock;
    const length = 1 + Math.floor(random() * 9000);
    cues.push({ start, end: start + length, text: textLine() });
    clock = start + length + Math.floor(random() * 3000);
  }
  const srt = cues.map((cue, index) => (index + 1) + '\n' + stamp(cue.start, true) + ' --> '
    + stamp(cue.end, true) + '\n' + cue.text).join('\n\n') + '\n';
  const vtt = 'WEBVTT\n\n' + cues.map((cue) => stamp(cue.start, false) + ' --> '
    + stamp(cue.end, false) + '\n' + cue.text.replaceAll('-->', '--&gt;')).join('\n\n') + '\n';

  const srtToVtt = run({ text: srt, target: 'vtt' });
  const refVtt = refConvert({ text: srt, target: 'vtt' });
  assert.equal(srtToVtt.output, refVtt.output, 'srt->vtt output, trial ' + trial);
  assert.equal(srtToVtt.numbersDropped, cueCount, 'sequence numbers dropped');
  assert.equal(srtToVtt.output, vtt, 'canonical WebVTT, trial ' + trial);

  const vttToSrt = run({ text: vtt, target: 'srt' });
  const refSrt = refConvert({ text: vtt, target: 'srt' });
  assert.equal(vttToSrt.output, refSrt.output, 'vtt->srt output, trial ' + trial);
  assert.equal(vttToSrt.output, srt, 'canonical SubRip, trial ' + trial);

  // SRT -> VTT -> SRT is the identity on canonical SubRip.
  assert.equal(run({ text: srtToVtt.output, target: 'srt' }).output, srt,
    'round trip through WebVTT, trial ' + trial);
  // Rewriting the target format is refused rather than silently renumbered.
  assert.equal(failure({ text: srtToVtt.output, target: 'vtt' }),
    'The text is already WebVTT. Choose SubRip (.srt) as the target.');
}

// ---- Randomised WebVTT with identifiers, settings, notes and short timestamps.
for (let trial = 0; trial < 80; trial += 1) {
  const cueCount = 1 + Math.floor(random() * 4);
  const blocks = [];
  const cues = [];
  let clock = Math.floor(random() * 5000);
  for (let index = 0; index < cueCount; index += 1) {
    const start = clock;
    const length = 1 + Math.floor(random() * 9000);
    const end = start + length;
    const text = textLine();
    cues.push({ start, end, text });
    const useHours = start >= 3600000 || random() < 0.5;
    const short = (ms) => (useHours ? stamp(ms, false) : pad(Math.floor(ms / 60000) % 60, 2)
      + ':' + pad(Math.floor(ms / 1000) % 60, 2) + '.' + pad(ms % 1000, 3));
    const identifier = random() < 0.4 ? 'cue-' + trial + '-' + index + '\n' : '';
    const settings = random() < 0.4 ? ' align:start position:' + (10 + Math.floor(random() * 80)) + '%' : '';
    blocks.push(identifier + short(start) + ' --> ' + short(end) + settings + '\n' + text);
    clock = end + Math.floor(random() * 3000);
  }
  if (random() < 0.5) blocks.splice(1, 0, 'NOTE generated comment ' + trial);
  const vtt = 'WEBVTT' + (random() < 0.3 ? ' - trial ' + trial : '') + '\n\n' + blocks.join('\n\n') + '\n';
  const result = run({ text: vtt, target: 'srt' });
  const ref = refConvert({ text: vtt, target: 'srt' });
  assert.equal(result.output, ref.output, 'generated vtt->srt, trial ' + trial);
  assert.equal(result.cues, cueCount, 'generated cue count, trial ' + trial);
  assert.equal(result.settingsDropped, ref.settingsDropped, 'generated settings count, trial ' + trial);
  assert.equal(result.identifiersDropped, ref.identifiersDropped, 'generated identifier count, trial ' + trial);
  assert.equal(result.output.split('\n')[0], '1', 'SubRip numbering starts at one');
  assert.ok(!/\.\d{3} -->/.test(result.output), 'SubRip output never carries a period separator');
  const back = run({ text: result.output, target: 'vtt' });
  assert.ok(!/,\d{3} -->/.test(back.output), 'WebVTT output never carries a comma separator');
  assert.equal(run({ text: back.output, target: 'srt' }).output, result.output,
    'generated round trip, trial ' + trial);
}

// ---- Catalog metadata and the category this tool joins.
assert.equal(catalog.tools.filter((tool) => tool.slug === slug).length, 1, 'the slug appears once');
assert.equal(record.name, 'Subtitle Format Converter');
assert.equal(record.category, 'Video');
assert.equal(record.subcategory, 'Conversion');
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.equal(record.reviewedAt, null);
assert.equal(record.listed, true);
assert.equal(record.sources.length, 2, 'both format references are cited');
for (const source of record.sources) {
  assert.ok(/^https:\/\//.test(source.url), 'source URL: ' + source.title);
}
assert.ok(record.sources.some((source) => source.url.includes('w3.org/TR/webvtt1')));
assert.ok(record.sources.some((source) => source.url.includes('wikipedia.org/wiki/SubRip')));
for (const tag of ['video', 'conversion', 'subtitles', 'captions', 'srt', 'vtt', 'accessibility']) {
  assert.ok(record.tags.includes(tag), 'tag present: ' + tag);
}

// ---- A slug, name or alias may live in one place only.
const names = new Map();
for (const tool of catalog.tools) {
  for (const value of [tool.name, ...(tool.aliases || [])]) {
    const key = value.toLowerCase();
    if (!names.has(key)) names.set(key, new Set());
    names.get(key).add(tool.slug);
  }
}
for (const value of [record.name, ...record.aliases]) {
  const owners = names.get(value.toLowerCase());
  assert.equal(owners.size, 1, 'name or alias belongs to one tool: ' + value);
  assert.ok(owners.has(slug), 'name or alias belongs to this tool: ' + value);
}
const aliases = record.aliases.map((value) => value.toLowerCase());
assert.equal(new Set(aliases).size, aliases.length, 'aliases are internally unique');

assert.equal(catalog.tools.length, 2910, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2648, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Video').length, 72, 'Video count');

// ---- Page contract: shared assets, labelled controls, no storage or network.
const markupIds = [...html.matchAll(/\sid="([^"]+)"/g)].map((match) => match[1]);
assert.equal(new Set(markupIds).size, markupIds.length, 'no duplicate element ids');
const requestedIds = [...html.matchAll(/getElementById\("([^"]+)"\)/g)].map((match) => match[1]);
assert.ok(requestedIds.length >= 9, 'the page looks up its controls');
for (const id of requestedIds) assert.ok(markupIds.includes(id), 'script looks up a missing element id: ' + id);
assert.ok(/<label for="text">/.test(html), 'the input textarea has a label');
assert.ok(/<label for="target">/.test(html), 'the target format has a label');
assert.ok(/<button type="submit" id="run">/.test(html), 'one submit button');
assert.ok(/<button type="button" id="copy"/.test(html), 'copy is a plain button');
assert.ok(/aria-live="polite"/.test(html), 'results are announced');
assert.ok(/role="alert"/.test(html), 'errors are announced');
assert.ok(/\/assets\/style\.css/.test(html), 'shared stylesheet');
assert.ok(/\/assets\/theme-init\.js/.test(html) && /\/assets\/app\.js/.test(html), 'shared scripts');
assert.ok(/<main>/.test(html) && /<h1>/.test(html), 'landmark and heading');
assert.ok(/min-height:44px/.test(html), 'controls keep a touch-sized target');
assert.ok(/focus-visible/.test(html), 'keyboard focus is visible');
assert.equal((html.match(/<form/g) || []).length, 1, 'one form');
assert.equal((html.match(/<h1>/g) || []).length, 1, 'one heading');
assert.equal((html.match(/<textarea/g) || []).length, 2, 'one input and one result');
assert.ok(!/fetch\s*\(|XMLHttpRequest|localStorage|sessionStorage|indexedDB|sendBeacon|new Function|eval\s*\(/.test(html),
  'no network, storage or dynamic evaluation');
assert.ok(!/https?:\/\//.test(html), 'no external URLs');
assert.ok(!/<img\b|<iframe\b|@import/.test(html), 'no foreign assets');
assert.ok(!/innerHTML|outerHTML|insertAdjacentHTML/.test(html), 'the page never assigns raw HTML');
assert.ok(!/[^\x00-\x7F]/.test(html), 'the page source stays ASCII');

console.log('subtitle format converter: ' + rehearsed + ' catalog cases, 150 SubRip and 80 generated WebVTT round trips '
  + 'over both directions, refusals and page contract assertions');
