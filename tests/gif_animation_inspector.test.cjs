/* GIF animation inspector: the block grammar, the screen descriptor and colour
   tables, frame timing and disposal, the loop count, sub-block traversal, the
   fault reporting, the catalog replay and the page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'gif-animation-inspector';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* gif-core:start */';
const endMarker = '/* gif-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(core), 'the core stays free of DOM access');
assert.ok(!/fetch\(|XMLHttpRequest|WebSocket|sendBeacon|eval\(|new Function/.test(core), 'the core never leaves the browser');
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = GifCore;', sandbox);
const C = sandbox.module.exports;
const plain = (value) => JSON.parse(JSON.stringify(value));

const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'the catalog carries the tool');
const hexOf = (name) => record.testCases.find((testCase) => testCase.name.includes(name)).input.hex;
const read = (hex) => plain(C.inspect(C.fromHex(hex)));
const failure = (hex) => {
  try { read(hex); } catch (error) { return error.message; }
  return null;
};
const warningsOf = (report) => report.warnings.join(' | ');

// ---- Hex and base64 input.
assert.deepEqual(Array.from(C.fromHex('47 49 46')), [0x47, 0x49, 0x46], 'spaces between bytes');
assert.deepEqual(Array.from(C.fromHex('47,49,46')), [0x47, 0x49, 0x46], 'commas between bytes');
assert.deepEqual(Array.from(C.fromHex('0x47\n0x49')), [0x47, 0x49], '0x prefixes and newlines');
assert.deepEqual(Array.from(C.fromHex('4749')), [0x47, 0x49], 'bare digits');
assert.equal(failure('474'), 'The hex has 3 digits, an odd number; every byte needs two.');
assert.equal(failure('47zz'), "The hex contains 'z', which is not a hex digit.");
assert.equal(failure('   '), 'Paste the GIF bytes as hex first, or open a .gif file.');
const still = hexOf('still GIF87a');
const stillBytes = C.fromHex(still);
assert.deepEqual(Array.from(C.fromBase64(Buffer.from(still, 'hex').toString('base64'))), Array.from(stillBytes),
  'base64 decodes to the same bytes');
assert.equal(failure.length, 1);
try { C.fromBase64('***'); assert.fail('bad base64'); } catch (error) {
  assert.match(error.message, /is not a base64 character/);
}

// ---- Refusals: the signature and the screen descriptor.
assert.equal(failure('474946383861'), 'Those bytes are not a GIF: the file starts with "GIF88a", not GIF87a or GIF89a.');
assert.equal(failure('474946'), 'A GIF starts with a 6-byte signature, so at least 6 bytes are needed; 3 were given.');
assert.equal(failure('474946383961'),
  'The signature is followed by a 7-byte logical screen descriptor; the file ends after 6 bytes.');
assert.equal(failure(''), 'Paste the GIF bytes as hex first, or open a .gif file.');

// ---- The screen descriptor and its colour table.
const stillReport = read(still);
assert.equal(stillReport.signature, 'GIF87a');
assert.equal(stillReport.version, '87a');
assert.equal(stillReport.screen.width, 4);
assert.equal(stillReport.screen.height, 4);
assert.equal(stillReport.screen.globalTable.entries, 2, 'a packed size of 0 means two entries');
assert.deepEqual(stillReport.screen.globalTable.colors, ['#000000', '#FFFFFF']);
assert.equal(stillReport.screen.backgroundIndex, 0);
assert.equal(stillReport.screen.aspectRatio, null, 'a zero aspect byte gives no ratio');
assert.equal(stillReport.headline, '4 x 4 GIF, 1 frame');
assert.equal(stillReport.subline, '1 image in 46 bytes; delay total 0.00 s; no loop count');

const sixteen = read(hexOf('sixteen-entry global table'));
assert.equal(sixteen.screen.globalTable.entries, 16, 'a packed size of 3 means sixteen entries');
assert.equal(sixteen.screen.globalTable.colors.length, 16);
assert.equal(sixteen.screen.globalTable.colors[5], '#502814', 'entry five is 80,40,20');
assert.equal(sixteen.frames[0].lzwMinCodeSize, 4);

// ---- A frame with no graphic control block keeps no timing of its own.
assert.equal(stillReport.frames.length, 1);
assert.equal(stillReport.frames[0].hasControl, false);
assert.equal(stillReport.frames[0].delay, 0);
assert.equal(stillReport.frames[0].disposalName, 'unspecified');
assert.match(warningsOf(stillReport), /has no graphic control extension/);
assert.equal(stillReport.extensions.graphicControl, 0);
assert.equal(stillReport.extensions.application, 0);
assert.equal(read(hexOf('no global table')).screen.globalTable, null, 'no global table is null, not zero');

// ---- Timing, disposal and the two screen banks.
const three = read(hexOf('three frames'));
assert.equal(three.frames.length, 3);
assert.deepEqual(three.frames.map((frame) => frame.delay), [10, 20, 30]);
assert.deepEqual(three.frames.map((frame) => frame.delaySeconds), [0.1, 0.2, 0.3]);
assert.deepEqual(three.frames.map((frame) => frame.disposal), [1, 1, 2]);
assert.equal(three.frames[2].disposalName, 'restore to background');
assert.equal(three.totals.delay, 60);
assert.equal(three.totals.durationText, '0.60 s');
assert.equal(three.totals.imageBytes, 147);
assert.equal(three.loop.count, 0);
assert.equal(three.loop.text, 'loops forever');
assert.deepEqual(three.comments, ['Made for virt.tools']);
assert.deepEqual(three.applicationIds, ['NETSCAPE2.0']);
assert.equal(three.warnings.length, 0);
assert.equal(C.DISPOSAL[3], 'restore to previous');
assert.equal(C.DISPOSAL[4], undefined, 'only four disposal methods are defined');
const reserved = read(hexOf('zero delay'));
assert.equal(reserved.frames[0].transparent, true, 'the transparency flag');
assert.equal(reserved.frames[0].transparentIndex, 1);
assert.equal(reserved.frames[0].disposalName, 'restore to background');

// ---- Loop counts.
assert.equal(read(hexOf('loop count of three')).loop.text, 'loops 3 times');
assert.equal(read(hexOf('loop count of three')).loop.count, 3);
assert.equal(three.loop.text, 'loops forever', 'a count of zero never ends');
assert.equal(stillReport.loop.count, null, 'no application block means no loop count');
assert.equal(stillReport.loop.text, 'no loop count');

// ---- Geometry and sub-blocks.
const past = read(hexOf('runs off the right'));
assert.equal(past.frames[0].left, 4);
assert.equal(past.frames[0].coversCanvas, false);
assert.match(warningsOf(past), /extends past the 8 x 8 screen/);
assert.equal(three.frames[0].coversCanvas, true);
assert.equal(three.frames[0].subBlocks, 1);
assert.equal(three.frames[0].dataBytes, 49, 'the packed sub-block size is read, not guessed');

// ---- Faults the inspector names.
assert.match(warningsOf(read(hexOf('without its trailer'))), /The trailer \(0x3B\) is missing/);
assert.match(warningsOf(read(hexOf('four bytes after the trailer'))), /4 bytes follow the trailer and are ignored/);
assert.match(warningsOf(read(hexOf('aspect ratio byte of 32'))), /pixels are not square/);
assert.equal(read(hexOf('aspect ratio byte of 32')).screen.aspectRatio, 0.734,
  '(32 + 15) / 64 rounds to 0.734');
assert.match(warningsOf(read(hexOf('LZW minimum code size of 1'))), /minimum code size of 1/);
assert.match(warningsOf(read(hexOf('graphic control block of three bytes'))), /declares 3 data bytes; it must be 4/);
assert.match(warningsOf(read(hexOf('extension label the format does not define'))), /The extension label 0x02/);
assert.match(warningsOf(read(hexOf('cut inside an image descriptor'))), /is cut short/);
assert.equal(read(hexOf('cut inside an image descriptor')).frames.length, 0);
assert.match(warningsOf(read(hexOf('GIF87a file that carries'))), /only GIF89a defines\./);
assert.match(warningsOf(read(hexOf('a still GIF87a frame'))), /has no graphic control extension/);

// ---- The catalog record.
assert.equal(record.name, 'GIF Animation Inspector');
assert.equal(record.category, 'Image');
assert.equal(record.subcategory, 'Analysis & validation');
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.equal(record.listed, true);
assert.equal(record.reviewedAt, null);
assert.equal(new Set(record.tags).size, record.tags.length, 'tags are unique');
assert.equal(new Set(record.aliases).size, record.aliases.length, 'aliases are unique');
for (const tag of record.tags) assert.equal(tag, tag.toLowerCase(), 'tag is lowercase: ' + tag);
assert.ok(record.description.length > 120, 'the description explains the tool');
assert.match(record.method, /LZW minimum code size/, 'the method names the code size byte');
assert.match(record.method, /NETSCAPE2\.0/, 'the method names the loop block');
assert.equal(record.sources.length, 1, 'one source');
assert.match(record.sources[0].url, /^https:\/\/www\.w3\.org\/Graphics\/GIF\/spec-gif89a\.txt$/,
  'the GIF89a specification is cited');
assert.ok(record.testCases.length >= 15, 'the record carries the cases');
assert.ok(record.testCases.some((testCase) => testCase.kind === 'golden'), 'goldens are pinned');
assert.ok(record.testCases.some((testCase) => testCase.kind === 'validation'), 'refusals are pinned');
assert.ok(record.testCases.some((testCase) => testCase.kind === 'boundary'), 'boundaries are pinned');

// ---- Catalog-wide uniqueness and the growth pins.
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
assert.equal(catalog.tools.length, 3046, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2784, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Image').length, 78, 'Image count');

// ---- Replay every catalog case.
function resolvePath(object, dotted) {
  let value = object;
  for (const part of dotted.split('.')) {
    if (value === undefined || value === null) return undefined;
    value = value[part];
  }
  return value;
}
let replayed = 0;
for (const testCase of record.testCases) {
  const expected = testCase.expected;
  if (expected.error !== undefined) {
    assert.equal(failure(testCase.input.hex), expected.error, testCase.name);
    replayed += 1;
    continue;
  }
  if (expected.errorIncludes !== undefined) {
    const message = failure(testCase.input.hex);
    assert.ok(message && message.includes(expected.errorIncludes), testCase.name + ': ' + message);
    replayed += 1;
    continue;
  }
  const report = read(testCase.input.hex);
  for (const [key, want] of Object.entries(expected)) {
    if (key === 'warningCount') {
      assert.equal(report.warnings.length, want, testCase.name + ': warning count');
    } else if (key === 'warningIncludes') {
      assert.ok(warningsOf(report).includes(want), testCase.name + ': warning ' + want);
    } else if (key === 'error' || key === 'errorIncludes') {
      throw new Error(testCase.name + ': unexpected error key ' + key);
    } else {
      assert.deepEqual(resolvePath(report, key), want, testCase.name + ': ' + key);
    }
  }
  replayed += 1;
}
assert.equal(replayed, record.testCases.length);

// ---- The page contract: one self-contained page, the shared shell, no remote assets.
assert.match(html, /<title>GIF Animation Inspector &mdash; Virtual Tools<\/title>/, 'the title');
assert.match(html, /<meta name="description" content="Read a GIF in the browser/, 'the description meta');
assert.match(html, /<div id="site-header"><\/div>/, 'the shared header');
assert.match(html, /<script src="\/assets\/app\.js"><\/script>/, 'the shared shell script');
assert.match(html, /<link rel="stylesheet" href="\/assets\/style\.css">/, 'the shared stylesheet');
assert.match(html, /<label for="hex">/, 'the byte field is labelled');
assert.match(html, /<input type="file" id="file"/, 'a local file picker');
assert.match(html, /aria-label="GIF file"/, 'the file picker is named');
assert.ok(!/<script src="(?!\/assets\/)/.test(html), 'only local scripts');
assert.ok(!/innerHTML/.test(html), 'the page builds its output without innerHTML');
assert.ok(!/on(click|change|paste|drop)=/i.test(html), 'no inline event handlers under the CSP');
assert.match(html, /id="err" role="alert"/, 'the error line is announced');
assert.match(html, /id="status" role="status"/, 'the summary line is announced');
assert.match(html, /\.table-scroll\{overflow-x:auto/, 'the tables scroll instead of overflowing');
assert.match(html, /@media \(max-width:640px\)/, 'a small-screen rule');
assert.match(html, /event\.key === "Enter"/, 'Ctrl+Enter inspects');
assert.match(html, /readAsArrayBuffer/, 'the file is read in the browser');
assert.ok(!/https?:\/\/(?!www\.w3\.org)/.test(html), 'no remote references in the page');
console.log('gif-animation-inspector: ' + record.testCases.length + ' catalog cases and the core invariants pass');
