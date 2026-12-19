/* bzip2 decompressor: the block grammar, the Huffman and move-to-front stage,
   the inverse Burrows-Wheeler transform, the second run-length stage, the CRCs,
   real libbz2 fixtures, refusals, the page contract and the growth pins. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const crypto = require('node:crypto');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'bzip2-decompressor';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* bzip2-core:start */';
const endMarker = '/* bzip2-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(core), 'the core stays free of DOM access');
const C = vm.runInThisContext('(function(){\n' + core + '\nreturn Bzip2Core;\n})')();

const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record exists');

const fixtures = JSON.parse(fs.readFileSync(path.join(root, 'tests/fixtures/bzip2_cases.json'), 'utf8'));
const fixture = (name) => {
  const entry = fixtures.find((item) => item.name === name);
  assert.ok(entry, 'fixture ' + name);
  return entry;
};
const sha256 = (buffer) => crypto.createHash('sha256').update(Buffer.from(buffer)).digest('hex');
const decode = (text) => C.decode({ text });
const failure = (text) => {
  try { C.decode({ text }); } catch (error) { return error.message; }
  return null;
};
const messages = (report) => report.problems.map((entry) => entry.text).join(' | ');

// ---------- The CRC the format specifies, with its published check value.
assert.equal(C.crc32(Buffer.from('123456789')), 0xfc891918, 'CRC-32/BZIP2 check value');

// ---------- The worked example in the format specification: banana at level 9.
const banana = fixture('banana');
assert.equal(banana.hex.length / 2, 39, 'the documented banana file is 39 bytes');
assert.equal(banana.hex.slice(8, 16), '31415926', 'the block magic follows BZh9');
assert.equal(banana.hex.slice(20, 28), 'efb6ec01', 'the documented block CRC');
const bananaReport = decode(banana.hex);
assert.equal(bananaReport.outputBytes, 6, 'banana decodes to six bytes');
assert.equal(bananaReport.text, 'banana', 'banana text');
assert.equal(bananaReport.blocks, 1, 'one block');
assert.equal(bananaReport.streams.length, 1, 'one stream');
const bananaBlock = bananaReport.blockRecords[0];
assert.equal(bananaBlock.origPtr, 3, 'the documented origin pointer');
assert.equal(bananaBlock.symbols, 3, 'three byte values in use');
assert.equal(bananaBlock.tables, 2, 'two Huffman tables');
assert.equal(bananaBlock.selectors, 1, 'one selector');
assert.equal(bananaBlock.crcStored, '0xefb6ec01', 'the stored block CRC');
assert.equal(bananaBlock.crcOk, true, 'the block CRC verifies');
assert.equal(bananaReport.streams[0].crcOk, true, 'the combined CRC verifies');
assert.equal(bananaReport.valid, true, 'the example is valid');

// ---------- Every fixture, decoded byte for byte from libbz2 output.
for (const entry of fixtures) {
  const report = decode(entry.hex);
  assert.equal(report.outputBytes, entry.decoded, entry.name + ': decoded size');
  assert.equal(report.crcFailed, 0, entry.name + ': no block CRC mismatch');
  assert.equal(report.streamCrcFailed, 0, entry.name + ': no combined CRC mismatch');
  if (entry.text !== undefined && entry.text !== null) {
    assert.equal(report.textKind, 'utf8', entry.name + ': text output');
    assert.equal(report.text, entry.text, entry.name + ': exact text');
  }
  if (!report.truncated) {
    assert.equal(sha256(report.output), entry.sha256, entry.name + ': exact bytes');
    assert.equal(report.valid, true, entry.name + ': valid');
  }
}

// ---------- Levels, block sizes and concatenation.
const level1 = decode(fixture('hello_level_1').hex);
const level9 = decode(fixture('hello_world').hex);
assert.equal(level1.streams[0].level, 1, 'a level-1 header');
assert.equal(level1.streams[0].blockLimit, 100000, 'level 1 block limit');
assert.equal(level9.streams[0].level, 9, 'a level-9 header');
assert.equal(level9.streams[0].blockLimit, 900000, 'level 9 block limit');
assert.equal(level1.outputBytes, level9.outputBytes, 'the same bytes decode at either level');

const twoBlocks = decode(fixture('two_blocks_level_1').hex);
assert.equal(twoBlocks.blocks, 2, 'a 167,200-byte file is two level-1 blocks');
assert.equal(twoBlocks.streams[0].blockCount, 2, 'both blocks belong to the one stream');
assert.equal(twoBlocks.blockRecords.length, 2, 'both blocks are reported');
assert.ok(twoBlocks.streams[0].blocks[0].codedBytes <= 100000, 'the first block respects the limit');
assert.ok(twoBlocks.streams[0].blocks[1].codedBytes <= 100000, 'the second block respects the limit');

const threeStreams = decode(fixture('three_streams').hex);
assert.equal(threeStreams.streams.length, 3, 'three concatenated streams');
assert.equal(threeStreams.blocks, 3, 'one block each');
assert.equal(threeStreams.outputBytes, 861, 'the concatenated output is the sum');
assert.ok(threeStreams.streams.every((stream) => stream.crcOk === true), 'every stream CRC verifies');
assert.equal(threeStreams.streams[0].offset, 0, 'the first stream starts at byte 0');
assert.ok(threeStreams.streams[1].offset > 0, 'the second stream follows the first');

// ---------- The inverse transform and the second run-length stage.
const runs = decode(fixture('run_of_259').hex);
assert.equal(runs.outputBytes, 262, 'a 259-byte run plus "end"');
assert.equal(runs.text, 'z'.repeat(259) + 'end', 'the run expands exactly');
const single = decode(fixture('single_symbol').hex);
assert.equal(single.outputBytes, 1000, 'a single-symbol alphabet');
assert.ok(single.blockRecords[0].symbols <= 4, 'only the repeated byte and its run counts are in use');
assert.ok(single.blockRecords[0].codedBytes <= 20, 'a thousand equal bytes fit in a few coded bytes');
assert.equal(single.text, 'a'.repeat(1000), 'the single symbol repeats');
const exactFour = decode(fixture('run_of_exactly_four').hex);
assert.equal(exactFour.outputBytes, 265, 'a four-byte run plus a 260-byte run');
assert.equal(exactFour.text, 'X' + 'Y'.repeat(4) + 'Z'.repeat(260), 'exactly four Y then the rest');
const allBytes = decode(fixture('all_byte_values').hex);
assert.equal(allBytes.blockRecords[0].symbols, 256, 'all 256 byte values in use');
assert.equal(allBytes.textKind, 'binary', 'a full byte range is not UTF-8 text');
assert.equal(allBytes.text, null, 'binary output is not rendered as text');

// ---------- The 8 MiB output ceiling.
const overCap = decode(fixture('twelve_megabytes').hex);
assert.equal(overCap.outputBytes, 12000000, 'the expansion size is known');
assert.equal(overCap.truncated, true, 'output past 8 MiB is cut');
assert.equal(overCap.keptBytes, C.MAX_OUTPUT, 'exactly the ceiling is kept');
assert.equal(overCap.keptBytes, 8388608, 'the ceiling is 8 MiB');
assert.equal(overCap.blockRecords[0].crcOk, null, 'a cut block is not compared');
assert.equal(overCap.streams[0].crcOk, null, 'a cut stream is not compared');
assert.match(messages(overCap), /stops at 8 MiB/);
assert.equal(overCap.valid, false, 'a truncated decode is not reported as valid');

// ---------- Hex input variants.
const xdd = ['00000000: 425a 6839 3141 5926 5359 efb6 ec01  BZh91AY&SY....',
  '00000010: 0000 0181 0030 0120 0030 cc0c 7a88 5e2e  .....0. .0..z.^.',
  '00000020: e48a 70a1 21df 6dd8 02                   ..p.!.m..'].join('\n');
assert.equal(decode(xdd).text, 'banana', 'xxd columns');
assert.equal(decode(banana.hex.replace(/(..)/g, '0x$1 ')).text, 'banana', 'prefixed hex');
assert.equal(decode('42 5a 68 39\n31 41 59 26\n53 59 ef b6\nec 01 00 00\n01 81 00 30\n01 20 00 30\ncc 0c 7a 88\n5e 2e e4 8a\n70 a1 21 df\n6d d8 02').text, 'banana', 'line-wrapped hex');

// ---------- The page example.
const exampleMatch = html.match(/var EXAMPLE = "([0-9a-f]+)"/);
assert.ok(exampleMatch, 'the page ships an example');
assert.equal(exampleMatch[1], fixture('page_example').hex, 'the example is the shipped fixture');
const example = decode(exampleMatch[1]);
assert.equal(example.text, 'bzip2 decompressor: paste a .bz2 file as hex and read its blocks, text and CRCs in the browser.\n'.repeat(2), 'the example text');
assert.equal(example.valid, true, 'the example is valid');

// ---------- Refusals.
assert.equal(failure(''), 'Paste the bytes of a bzip2 file as hexadecimal: a .bz2 file starts with 42 5a 68 ("BZh").');
assert.equal(failure('   \n '), 'Paste the bytes of a bzip2 file as hexadecimal: a .bz2 file starts with 42 5a 68 ("BZh").');
assert.equal(failure('zz'), '"zz" is not hexadecimal; paste the hex bytes only.');
assert.equal(failure(banana.hex.slice(0, -1)), 'The hex input has an odd number of digits (77); every byte needs two.');
assert.equal(failure('1f8b080000000000'), 'These bytes are not a bzip2 stream: they start 1f 8b 08 00, not 42 5a 68 ("BZh").');
assert.equal(failure('425a6830' + banana.hex.slice(8)), 'The fourth byte is 30, not a block-size digit; a bzip2 stream starts BZh1 to BZh9.');
assert.equal(failure('425a6841' + banana.hex.slice(8)), 'The fourth byte is 41, not a block-size digit; a bzip2 stream starts BZh1 to BZh9.');
assert.match(failure(banana.hex.slice(0, 16)), /ends in the middle of a \d+-bit field; the file is cut off/);
assert.match(failure(banana.hex.slice(0, 60)), /ends in the middle of a \d+-bit field; the file is cut off/);
assert.equal(failure('aa'.repeat(262145)), 'That is 262145 bytes of hex; this page reads up to 262,144 compressed bytes at a time.');
assert.equal(C.MAX_INPUT, 262144, 'input ceiling');

// A block magic that is not the block magic is named with its bit offset.
const corruptMagic = Buffer.from(banana.hex, 'hex');
corruptMagic[4] = 0x32;
assert.match(failure(corruptMagic.toString('hex')), /^At bit 32 the stream carries 0x324159265359 where the block magic 0x314159265359 or the end-of-stream magic 0x177245385090 belongs\.$/);

// Trailing bytes after a complete stream are a warning, not a failure.
const trailing = decode(banana.hex + '00112233');
assert.equal(trailing.text, 'banana', 'trailing bytes do not spoil the output');
assert.equal(trailing.outputBytes, 6, 'trailing bytes add no output');
assert.match(messages(trailing), /do not start another bzip2 stream/);
assert.equal(trailing.valid, true, 'a warning keeps the decode valid');

// ---------- Corruption is caught by the CRC or refused with a named message.
const corrupted = Buffer.from(fixture('hello_world').hex, 'hex');
corrupted[20] ^= 0x40;
let caught = false;
try {
  const report = decode(corrupted.toString('hex'));
  caught = report.crcFailed > 0 || report.problems.some((entry) => entry.level === 'error');
} catch (error) {
  caught = /[\s\S]+/.test(error.message);
}
assert.equal(caught, true, 'a flipped payload bit is never silently accepted');

// ---------- Catalog replay.
const cases = { golden: 0, boundary: 0, validation: 0 };
for (const testCase of record.testCases) {
  cases[testCase.kind] += 1;
  if (testCase.kind === 'validation') {
    assert.equal(failure(testCase.input.text), testCase.expected.error, testCase.name + ': refusal');
    continue;
  }
  const report = decode(testCase.input.text);
  for (const [key, expected] of Object.entries(testCase.expected)) {
    const actual = key === 'outputBytes' ? report.outputBytes
      : key === 'blocks' ? report.blocks
        : key === 'streams' ? report.streams.length
          : key === 'keptBytes' ? report.keptBytes
            : key === 'truncated' ? report.truncated
              : key === 'crcChecked' ? report.crcChecked
                : key === 'textKind' ? report.textKind
                  : key === 'level' ? report.streams[0].level
                    : key === 'text' ? report.text
                      : report[key];
    assert.equal(actual, expected, testCase.name + ': ' + key);
  }
}
assert.ok(cases.golden >= 6, 'at least six golden cases');
assert.ok(cases.boundary >= 4, 'at least four boundary cases');
assert.ok(cases.validation >= 5, 'at least five validation cases');

// ---------- Page contract and catalog metadata.
assert.equal(record.category, 'Encoding', 'category');
assert.equal(record.listed, true, 'listed');
assert.equal(record.risk, 'low', 'risk');
assert.equal(record.maturity, 'draft', 'maturity');
assert.ok(record.sources.length >= 2, 'two cited references');
assert.ok(record.sources.every((source) => /^https:\/\//.test(source.url)), 'sources are https');
assert.ok(record.method && record.method.length > 600, 'method text');
assert.ok(record.guidance && record.guidance.length > 120, 'guidance text');
assert.ok(record.description.length > 100, 'description');
assert.equal(record.aliases.length, new Set(record.aliases.map((alias) => alias.toLowerCase())).size, 'aliases are distinct');
assert.ok(record.aliases.includes('Bunzip2 Online'), 'alias present');
for (const tag of ['encoding', 'file-format', 'bzip2', 'compression', 'analysis-validation']) {
  assert.ok(record.tags.includes(tag), 'tag: ' + tag);
}
assert.equal(html.includes('id="bz2-form"'), true, 'the form has an id');
assert.equal(/<button(?![^>]*\btype=)/.test(html), false, 'every button carries a type');
const ids = [...html.matchAll(/\sid="([^"]+)"/g)].map((match) => match[1]);
assert.equal(new Set(ids).size, ids.length, 'ids are unique');
assert.ok(html.includes('[hidden]{display:none !important}'), 'hidden wins over the shared display rules');
assert.ok(!/https?:\/\/(?!www\.w3\.org\/2000\/svg)/.test(html), 'no off-site URLs in the page');
assert.ok(html.includes('novalidate'), 'the form is novalidate');
assert.ok(/<label[^>]*for="hex-text"/.test(html), 'the textarea is labelled');
assert.ok(/<label[^>]*for="file-input"/.test(html), 'the file input is labelled');
assert.ok(html.includes('aria-live="polite"'), 'results are announced');
assert.ok(html.includes('min-height:44px'), 'controls meet the touch target');

// Growth pins for this cycle.
assert.equal(catalog.tools.length, 3090, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2828, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Encoding').length, 81, 'Encoding count');

console.log(`${slug}: ${record.testCases.length} catalog cases, ${fixtures.length} libbz2 fixtures, refusals and page contract ok`);
