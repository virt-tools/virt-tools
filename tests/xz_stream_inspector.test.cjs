/* xz stream inspector: the .xz stream header, blocks, filter chains, index,
   footer and stream padding against real xz 5.8.1 fixtures checked with
   `xz --robot --list -vv`, a builder oracle over synthetic streams, defect
   messages, catalog replay and the page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'xz-stream-inspector';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* xz-stream-core:start */';
const endMarker = '/* xz-stream-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(core), 'the core stays free of DOM access');
const C = vm.runInThisContext('(function(){\n' + core + '\nreturn XzStreamCore;\n})')();

const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record exists');

const plain = (value) => JSON.parse(JSON.stringify(value));
const inspect = (text) => plain(C.inspect({ text }));
const failure = (text) => {
  try { inspect(text); } catch (error) { return error.message; }
  return null;
};
const levels = (report, level) => report.problems.filter((entry) => entry.level === level);
const messages = (report) => report.problems.map((entry) => entry.text).join(' | ');

// ---------- The stream the page ships as its example.
const exampleMatch = html.match(/var EXAMPLE = "([0-9a-f]+)"/);
assert.ok(exampleMatch, 'the page ships an example');
const EXAMPLE = exampleMatch[1];
assert.equal(EXAMPLE, 'fd377a585a0000016922de3604c01e1a210116000000000000000000fc9c2df701001968656c6c6f20787a2073747265616d20696e73706563746f720a0000007df1af510001361a24ddf8549042990d010000000001595a', 'example bytes');

const sample = inspect(EXAMPLE);
assert.equal(sample.byteCount, 88, 'example byte count');
assert.equal(sample.totals.streams, 1, 'example stream count');
assert.equal(sample.totals.blocks, 1, 'example block count');
assert.equal(sample.totals.compressed, 30, 'example compressed data bytes');
assert.equal(sample.totals.uncompressed, 26, 'example uncompressed bytes');
assert.equal(sample.totals.checks.join(','), 'CRC32', 'example check type');
assert.equal(sample.totals.padding, 0, 'example has no stream padding');
assert.equal(sample.streams[0].offset, 0, 'example starts at byte 0');
assert.equal(sample.streams[0].flags1, 0x01, 'example stream flags');
assert.equal(sample.streams[0].indexOffset, 68, 'example index offset');
assert.equal(sample.streams[0].indexSize, 8, 'example index size');
assert.equal(sample.streams[0].blocks[0].headerSize, 20, 'example block header size');
assert.equal(sample.streams[0].blocks[0].offset, 12, 'example block offset');
assert.equal(sample.streams[0].blocks[0].filters.length, 1, 'one filter');
assert.equal(sample.streams[0].blocks[0].filters[0].name, 'LZMA2', 'LZMA2 filter');
assert.equal(sample.streams[0].blocks[0].filters[0].dictSize, 8388608, 'LZMA2 dictionary size');
assert.equal(sample.streams[0].blocks[0].declaredCompressed, 30, 'declared compressed size');
assert.equal(sample.streams[0].blocks[0].declaredUncompressed, 26, 'declared uncompressed size');
assert.equal(sample.streams[0].blocks[0].paddingBytes, 2, 'block padding');
assert.equal(sample.streams[0].blocks[0].checkHex, '7d f1 af 51', 'check field bytes');
assert.equal(sample.streams[0].blocks[0].checkOffset, 64, 'check offset');
assert.equal(sample.streams[0].headerCrcOk, true, 'header CRC');
assert.equal(sample.streams[0].indexCrcOk, true, 'index CRC');
assert.equal(sample.streams[0].footerCrcOk, true, 'footer CRC');
assert.equal(sample.errorCount, 0, 'the example is clean');
assert.equal(sample.warningCount, 0, 'the example raises no warning');
assert.equal(sample.valid, true, 'the example is valid');

// ---------- Streams written by xz 5.8.1, numbers taken from `xz --robot --list -vv`.
const REAL = [
  {
    name: 'hello, CRC32 check',
    hex: 'fd377a585a0000016922de3604c01e1a210116000000000000000000fc9c2df701001968656c6c6f20787a2073747265616d20696e73706563746f720a0000007df1af510001361a24ddf8549042990d010000000001595a',
    bytes: 88, blocks: 1, compressed: 30, uncompressed: 26, check: 'CRC32', checkSize: 4,
    blockOffset: 12, headerSize: 20, total: 56, unpadded: 54, checkHex: '7d f1 af 51',
  },
  {
    name: 'hello, CRC64 check',
    hex: 'fd377a585a000004e6d6b44604c01e1a210116000000000000000000fc9c2df701001968656c6c6f20787a2073747265616d20696e73706563746f720a000000e516badde37d074d00013a1a28924df81fb6f37d010000000004595a',
    bytes: 92, blocks: 1, compressed: 30, uncompressed: 26, check: 'CRC64', checkSize: 8,
    blockOffset: 12, headerSize: 20, total: 60, unpadded: 58, checkHex: 'e5 16 ba dd e3 7d 07 4d',
  },
  {
    name: 'hello, SHA-256 check',
    hex: 'fd377a585a00000ae1fb0ca104c01e1a210116000000000000000000fc9c2df701001968656c6c6f20787a2073747265616d20696e73706563746f720a000000732c0ca1137239b7ec05682cad1cf89062a58c6e42ecc4143b03e53f423f46210001521a87736955189b4b9a01000000000a595a',
    bytes: 116, blocks: 1, compressed: 30, uncompressed: 26, check: 'SHA-256', checkSize: 32,
    blockOffset: 12, headerSize: 20, total: 84, unpadded: 82,
    checkHex: '73 2c 0c a1 13 72 39 b7 ec 05 68 2c ad 1c f8 90 62 a5 8c 6e 42 ec c4 14 3b 03 e5 3f 42 3f 46 21',
  },
  {
    name: 'hello, no check',
    hex: 'fd377a585a000000ff12d94104c01e1a210116000000000000000000fc9c2df701001968656c6c6f20787a2073747265616d20696e73706563746f720a0000000001321a2018943006729e7a010000000000595a',
    bytes: 84, blocks: 1, compressed: 30, uncompressed: 26, check: 'None', checkSize: 0,
    blockOffset: 12, headerSize: 20, total: 52, unpadded: 50, checkHex: '',
  },
  {
    name: 'tiny 4 KiB LZMA2 dictionary fixture built by xz',
    hex: 'fd377a585a000004e6d6b44603c01e1a21010000000000002728c03e01001968656c6c6f20787a2073747265616d20696e73706563746f720a000000e516badde37d074d0001361a24ddf8541fb6f37d010000000004595a',
    bytes: 88, blocks: 1, compressed: 30, uncompressed: 26, check: 'CRC64', checkSize: 8,
    blockOffset: 12, headerSize: 16, total: 56, unpadded: 54, checkHex: 'e5 16 ba dd e3 7d 07 4d', dictSize: 4096,
  },
  {
    name: 'multi-block CRC32 stream (4 blocks, 1024/1024/1024/528)',
    hex: 'fd377a585a0000016922de3603c0408008210116000000001aa7decbe003ff00385d002a1a08a2032566f14b78c5a205ff2ee6d9d2201aad34f8e21de84136fadc0669bb3ce410342709ebb366e3ed3798ed92add52740d404e700002e29036203c04180082101160000000024cc1c24e003ff00395d00101b0827de5a82b28f0396ebedc1f58d02df2a259404c3d1a874b646e8b89f723e6e32029fda0bf7850fafac95143a2aa038a161d8ecdf1b00000000003d6e4a6a03c0408008210116000000001aa7decbe003ff00385d00381cc005f24b41f16bb545c949ee996eeaaa0b6edcd9cb53c670f7086275e4d36295d79a723c06e75a68d156103f2ee2a31f2c29823a3e0000ef091ffe03c03d9004210116000000000cfe0633e0020f00355d00379dc9fb0f68e9451434d9231d7de96d02c3dfea5712ec3a58c6e9be512d6f135ba28987f292389a969d0b9540eba71a67150000000000000063dd46c80004548008558008548008519004000086d921a023d3545d040000000001595a',
    bytes: 384, blocks: 4, compressed: 254, uncompressed: 3600, check: 'CRC32', checkSize: 4,
    blockOffsets: [12, 96, 184, 268], blockTotals: [84, 88, 84, 84], blockComp: [64, 65, 64, 61], blockUncomp: [1024, 1024, 1024, 528],
  },
  {
    name: 'multi-block SHA-256 stream (4 blocks, 496 bytes)',
    hex: 'fd377a585a00000ae1fb0ca103c0408008210116000000001aa7decbe003ff00385d002a1a08a2032566f14b78c5a205ff2ee6d9d2201aad34f8e21de84136fadc0669bb3ce410342709ebb366e3ed3798ed92add52740d404e700001ded1b8b4bf05717f6bd37b034a2a50c2fc6a85e3a5dd843e6f1b5133c9a82a503c04180082101160000000024cc1c24e003ff00395d00101b0827de5a82b28f0396ebedc1f58d02df2a259404c3d1a874b646e8b89f723e6e32029fda0bf7850fafac95143a2aa038a161d8ecdf1b00000000006d8ede6c9d6e2b0e4b43e6e22e1ea1b1fa2f6806280c0c8cc49326be46ba4b9c03c0408008210116000000001aa7decbe003ff00385d00381cc005f24b41f16bb545c949ee996eeaaa0b6edcd9cb53c670f7086275e4d36295d79a723c06e75a68d156103f2ee2a31f2c29823a3e0000a31af3b71a4c97f4b7d729bf921ddf6720fa07251da2334f0bcd8bd62462596a03c03d9004210116000000000cfe0633e0020f00355d00379dc9fb0f68e9451434d9231d7de96d02c3dfea5712ec3a58c6e9be512d6f135ba28987f292389a969d0b9540eba71a671500000000000000c102b368f507d668495f51197e7963ad921a24660ab86d384759ba485f75895a00047080087180087080086d900400003beb415bab0a86ca04000000000a595a',
    bytes: 496, blocks: 4, compressed: 254, uncompressed: 3600, check: 'SHA-256', checkSize: 32,
    blockOffsets: [12, 124, 240, 352], blockTotals: [112, 116, 112, 112], blockComp: [64, 65, 64, 61], blockUncomp: [1024, 1024, 1024, 528],
  },
];

for (const fixture of REAL) {
  const report = inspect(fixture.hex);
  assert.equal(report.byteCount, fixture.bytes, fixture.name + ': byte count');
  assert.equal(report.totals.streams, 1, fixture.name + ': one stream');
  assert.equal(report.totals.blocks, fixture.blocks, fixture.name + ': block count');
  assert.equal(report.totals.compressed, fixture.compressed, fixture.name + ': compressed data bytes');
  assert.equal(report.totals.uncompressed, fixture.uncompressed, fixture.name + ': uncompressed bytes');
  assert.equal(report.totals.checks.join(','), fixture.check, fixture.name + ': check type');
  assert.equal(report.errorCount + report.warningCount, 0, fixture.name + ': no problems');
  assert.equal(report.valid, true, fixture.name + ': valid');
  const stream = report.streams[0];
  assert.equal(stream.checkSize, fixture.checkSize, fixture.name + ': check size');
  assert.equal(stream.offset, 0, fixture.name + ': stream starts at 0');
  assert.equal(stream.endOffset, fixture.bytes, fixture.name + ': stream ends at the file end');
  if (fixture.blockOffsets) {
    assert.equal(stream.blocks.map((block) => block.offset).join(','), fixture.blockOffsets.join(','), fixture.name + ': block offsets');
    assert.equal(stream.blocks.map((block) => block.totalSize).join(','), fixture.blockTotals.join(','), fixture.name + ': block totals');
    assert.equal(stream.blocks.map((block) => block.compressedSize).join(','), fixture.blockComp.join(','), fixture.name + ': compressed sizes');
    assert.equal(stream.blocks.map((block) => block.uncompressedSize).join(','), fixture.blockUncomp.join(','), fixture.name + ': uncompressed sizes');
  } else {
    const block = stream.blocks[0];
    assert.equal(block.offset, fixture.blockOffset, fixture.name + ': block offset');
    assert.equal(block.headerSize, fixture.headerSize, fixture.name + ': header size');
    assert.equal(block.totalSize, fixture.total, fixture.name + ': block total');
    assert.equal(block.unpaddedSize, fixture.unpadded, fixture.name + ': unpadded size');
    assert.equal(block.checkHex, fixture.checkHex, fixture.name + ': check bytes');
    if (fixture.dictSize) {
      assert.equal(block.filters[0].dictSize, fixture.dictSize, fixture.name + ': dictionary size');
    }
  }
}
const CHAINED = 'fd377a585a0000016922de3604c154901c03010121011600000000004ca1aa01e00e0f004c5d002a19fe2ba46144aa8469826ca382dfcdd0e47fa8ce1d1a4584b09db868c1961cd8f285f6917cf66418f8ea833fb8c9b261c02345272497790783cce7e0dbfed142ad702035ba082654b32a0000c0ae192c00016c901c000000cbd4aa773e300d8b020000000001595a';
const chained = inspect(CHAINED);
assert.equal(chained.totals.blocks, 1, 'delta fixture: one block');
assert.equal(chained.streams[0].blocks[0].filterText, 'Delta + LZMA2', 'delta fixture: filter chain');
assert.equal(chained.streams[0].blocks[0].filters[0].distance, 2, 'delta fixture: distance');
assert.equal(chained.streams[0].blocks[0].filters[1].dictSize, 8388608, 'delta fixture: dictionary');
assert.equal(chained.errorCount, 0, 'delta fixture: clean');

const x86Hex = 'fd377a585a0000016922de3604c1312d040021011600000000000000cba6b0c901002c54686520717569636b2062726f776e20666f78206a756d7073206f76657220746865206c617a7920646f672e2000000000bc05eb300001492d121de2449042990d010000000001595a';
const x86 = inspect(x86Hex);
assert.equal(x86.streams[0].blocks[0].filterText, 'x86 BCJ + LZMA2', 'x86 fixture: filter chain');
assert.equal(x86.streams[0].blocks[0].filters[0].propsSize, 0, 'x86 fixture: zero property bytes');
assert.equal(x86.totals.uncompressed, 45, 'x86 fixture: uncompressed size');
assert.equal(x86.errorCount, 0, 'x86 fixture: clean');

// xz --delta=dist=4 --x86 --lzma2=dict=64KiB: a three-filter chain.
const deltaX86Hex = 'fd377a585a0000016922de3604c256901c0301030400210108000000d2760529e00e0f004e5d002a1a08a2006f393b53617f6f707f4fe3e2fef1f69830d227139e8855311045074f8285a7071c7ea25ba81060359e035f4e2916d83f4ce944b3827b892fd0f07fd13f157ccdb349b747a09093ab00000000c0ae192c00016e901c000000c075623a3e300d8b020000000001595a';
const deltaX86 = inspect(deltaX86Hex);
assert.equal(deltaX86.byteCount, 148, 'delta+x86 fixture: byte count');
assert.equal(deltaX86.streams[0].blocks[0].filterText, 'Delta + x86 BCJ + LZMA2', 'delta+x86 fixture: three-filter chain');
assert.equal(deltaX86.streams[0].blocks[0].filters[0].distance, 4, 'delta+x86 fixture: delta distance');
assert.equal(deltaX86.streams[0].blocks[0].filters[1].propsSize, 0, 'delta+x86 fixture: x86 has no properties');
assert.equal(deltaX86.streams[0].blocks[0].filters[2].dictSize, 65536, 'delta+x86 fixture: 64 KiB dictionary');
assert.equal(deltaX86.totals.compressed, 86, 'delta+x86 fixture: compressed data');
assert.equal(deltaX86.totals.uncompressed, 3600, 'delta+x86 fixture: uncompressed size');
assert.equal(deltaX86.errorCount, 0, 'delta+x86 fixture: clean');

// ---------- Concatenated streams and stream padding.
const h32 = REAL[0].hex;
const h64 = REAL[1].hex;
const two = inspect(h32 + h64);
assert.equal(two.totals.streams, 2, 'two concatenated streams');
assert.equal(two.totals.blocks, 2, 'two blocks across streams');
assert.equal(two.totals.uncompressed, 52, 'total uncompressed');
assert.equal(two.totals.checks.join(','), 'CRC32,CRC64', 'check types in file order');
assert.equal(two.streams[0].offset, 0, 'first stream offset');
assert.equal(two.streams[1].offset, 88, 'second stream offset');
assert.equal(two.streams[0].paddingAfter, 0, 'no padding between streams');
assert.equal(two.errorCount, 0, 'concatenation is clean');

const padded = inspect(h32 + '00000000' + h64);
assert.equal(padded.totals.streams, 2, 'padded pair: two streams');
assert.equal(padded.totals.padding, 4, 'padded pair: four padding bytes');
assert.equal(padded.streams[0].paddingAfter, 4, 'padded pair: padding belongs to the first stream');
assert.equal(padded.streams[1].offset, 92, 'padded pair: second stream offset');
assert.equal(padded.errorCount, 0, 'padded pair is clean');

const trailing = inspect(h32 + '0000000000000000');
assert.equal(trailing.totals.streams, 1, 'trailing padding: one stream');
assert.equal(trailing.totals.padding, 8, 'trailing padding: eight bytes');
assert.equal(trailing.streams[0].paddingAfter, 8, 'trailing padding: attached to the last stream');
assert.equal(trailing.errorCount, 0, 'trailing padding is clean');

// ---------- A builder that writes valid .xz streams from the specification.
function le32(value) {
  return [value % 256, Math.floor(value / 256) % 256, Math.floor(value / 65536) % 256, Math.floor(value / 16777216) % 256];
}
function varintBytes(value) {
  const out = [];
  let current = value;
  while (current >= 0x80) {
    out.push((current % 128) + 128);
    current = Math.floor(current / 128);
  }
  out.push(current);
  return out;
}
function hexOf(bytes) {
  return bytes.map((byte) => (byte < 16 ? '0' : '') + byte.toString(16)).join('');
}
function round4(value) {
  return Math.ceil(value / 4) * 4;
}
function buildStream(options = {}) {
  const o = Object.assign({ checkId: 1, blocks: [{ data: [0x41, 0x42, 0x43], uncompressed: 3 }], streamHigh: 0, trailingPadding: 0 }, options);
  const checkSize = C.CHECK_INFO[o.checkId].size;
  const flags1 = (o.checkId & 0x0f) | o.streamHigh;
  const bytes = [0xfd, 0x37, 0x7a, 0x58, 0x5a, 0x00, 0x00, flags1];
  bytes.push(...le32(C.crc32([0x00, flags1], 0, 2)));
  const expect = { blocks: [], compressed: 0, uncompressed: 0, checkId: o.checkId, checkSize };
  for (const spec of o.blocks) {
    const filters = spec.filters || [{ id: 0x21, props: [0x16] }];
    const data = spec.data || [1, 2, 3];
    const uncompressed = spec.uncompressed === undefined ? data.length : spec.uncompressed;
    const includeComp = spec.includeComp !== false;
    const includeUncomp = spec.includeUncomp !== false;
    const fields = [];
    if (includeComp) fields.push(...varintBytes(spec.declaredComp === undefined ? data.length : spec.declaredComp));
    if (includeUncomp) fields.push(...varintBytes(spec.declaredUncomp === undefined ? uncompressed : spec.declaredUncomp));
    for (const filter of filters) {
      fields.push(...varintBytes(filter.id), ...varintBytes(filter.props.length), ...filter.props);
    }
    const headerSize = Math.max(8, round4(2 + fields.length + 4));
    const body = [
      headerSize / 4 - 1,
      ((filters.length - 1) & 0x03) | (includeComp ? 0x40 : 0) | (includeUncomp ? 0x80 : 0) | (spec.extraFlags || 0),
      ...fields,
    ];
    while (body.length < headerSize - 4) body.push(spec.headerPadByte || 0);
    const header = [...body, ...le32(C.crc32(body, 0, body.length))];
    const unpadded = headerSize + data.length + checkSize;
    const total = round4(unpadded);
    const offset = bytes.length;
    bytes.push(...header, ...data);
    const padLen = total - unpadded;
    for (let index = 0; index < padLen; index += 1) bytes.push(spec.blockPadByte || 0);
    for (let index = 0; index < checkSize; index += 1) bytes.push((0x90 + index) & 0xff);
    expect.blocks.push({
      offset, headerSize, total, unpadded, compressed: data.length, uncompressed,
      filters: filters.map((filter) => filter.id), padding: padLen,
      checkHex: Array.from({ length: checkSize }, (_, index) => (0x90 + index).toString(16)).map((text) => (text.length < 2 ? '0' + text : text)).join(' '),
    });
    expect.compressed += data.length;
    expect.uncompressed += uncompressed;
  }
  const indexBody = [0x00, ...varintBytes(expect.blocks.length)];
  for (const block of expect.blocks) indexBody.push(...varintBytes(block.unpadded), ...varintBytes(block.uncompressed));
  while (indexBody.length % 4 !== 0) indexBody.push(o.indexPadByte || 0);
  const index = [...indexBody, ...le32(C.crc32(indexBody, 0, indexBody.length))];
  expect.indexSize = index.length;
  expect.indexOffset = bytes.length;
  bytes.push(...index);
  const backward = index.length / 4 - 1;
  const footerFields = [...le32(backward), 0x00, flags1];
  const footer = [...le32(C.crc32(footerFields, 0, footerFields.length)), ...footerFields, 0x59, 0x5a];
  bytes.push(...footer);
  for (let index2 = 0; index2 < o.trailingPadding; index2 += 1) bytes.push(0);
  expect.bytes = bytes.length;
  expect.flags1 = flags1;
  expect.padding = o.trailingPadding;
  return { hex: hexOf(bytes), bytes, expect };
}

// Builder variants that must parse cleanly.
const variants = [
  { name: 'CRC32, one block', options: { checkId: 1 } },
  { name: 'CRC64, one block', options: { checkId: 4 } },
  { name: 'SHA-256, one block', options: { checkId: 10 } },
  { name: 'no check', options: { checkId: 0 } },
  { name: 'no blocks', options: { checkId: 1, blocks: [] } },
  { name: 'size fields omitted', options: { blocks: [{ data: [1, 2, 3, 4, 5], uncompressed: 5, includeComp: false, includeUncomp: false }] } },
  { name: 'multi-byte size fields', options: { blocks: [{ data: new Array(200).fill(0x5a), uncompressed: 70000 }] } },
  { name: 'three blocks of different checks', options: { checkId: 4, blocks: [
    { data: [1, 2, 3], uncompressed: 3 },
    { data: new Array(130).fill(7), uncompressed: 131 },
    { data: [9], uncompressed: 500 },
  ] } },
  { name: 'delta filter', options: { blocks: [{ data: [1, 2, 3], uncompressed: 3, filters: [{ id: 0x03, props: [0] }, { id: 0x21, props: [0] }] }] } },
  { name: 'delta distance 256', options: { blocks: [{ data: [1, 2, 3], uncompressed: 3, filters: [{ id: 0x03, props: [0xff] }, { id: 0x21, props: [40] }] }] } },
  { name: 'x86 BCJ without properties', options: { blocks: [{ data: [1, 2, 3], uncompressed: 3, filters: [{ id: 0x04, props: [] }, { id: 0x21, props: [22] }] }] } },
  { name: 'PowerPC BCJ with an aligned start offset', options: { blocks: [{ data: [1, 2, 3], uncompressed: 3, filters: [{ id: 0x05, props: [...le32(8)] }, { id: 0x21, props: [22] }] }] } },
  { name: 'ARM64 BCJ', options: { blocks: [{ data: [1, 2, 3], uncompressed: 3, filters: [{ id: 10, props: [...le32(4096)] }, { id: 0x21, props: [22] }] }] } },
  { name: 'RISC-V BCJ', options: { blocks: [{ data: [1, 2, 3], uncompressed: 3, filters: [{ id: 11, props: [...le32(2)] }, { id: 0x21, props: [22] }] }] } },
  { name: 'unknown filter ID', options: { blocks: [{ data: [1, 2, 3], uncompressed: 3, filters: [{ id: 0x77, props: [1, 2, 3] }, { id: 0x21, props: [22] }] }] } },
  { name: 'trailing stream padding', options: { trailingPadding: 12 } },
];
for (const variant of variants) {
  const built = buildStream(variant.options);
  const report = inspect(built.hex);
  assert.equal(report.byteCount, built.expect.bytes, variant.name + ': byte count');
  assert.equal(report.totals.streams, 1, variant.name + ': one stream');
  assert.equal(report.totals.blocks, built.expect.blocks.length, variant.name + ': block count');
  assert.equal(report.totals.compressed, built.expect.compressed, variant.name + ': compressed data');
  assert.equal(report.totals.uncompressed, built.expect.uncompressed, variant.name + ': uncompressed');
  assert.equal(report.totals.padding, variant.options.trailingPadding || 0, variant.name + ': stream padding');
  assert.equal(report.streams[0].checkSize, built.expect.checkSize, variant.name + ': check size');
  assert.equal(report.streams[0].indexOffset, built.expect.indexOffset, variant.name + ': index offset');
  assert.equal(report.streams[0].indexSize, built.expect.indexSize, variant.name + ': index size');
  assert.equal(report.errorCount, 0, variant.name + ': no error (' + messages(report) + ')');
  assert.equal(report.valid, true, variant.name + ': valid');
  for (let index = 0; index < built.expect.blocks.length; index += 1) {
    const want = built.expect.blocks[index];
    const got = report.streams[0].blocks[index];
    assert.equal(got.offset, want.offset, variant.name + ': block offset');
    assert.equal(got.headerSize, want.headerSize, variant.name + ': header size');
    assert.equal(got.totalSize, want.total, variant.name + ': total size');
    assert.equal(got.unpaddedSize, want.unpadded, variant.name + ': unpadded size');
    assert.equal(got.compressedSize, want.compressed, variant.name + ': compressed size');
    assert.equal(got.uncompressedSize, want.uncompressed, variant.name + ': uncompressed size');
    assert.equal(got.paddingBytes, want.padding, variant.name + ': block padding');
    assert.equal(got.checkHex, want.checkHex, variant.name + ': check bytes');
    assert.equal(got.filters.map((filter) => filter.id).join(','), want.filters.join(','), variant.name + ': filter IDs');
  }
}

// Filter property decoding.
const dicts = [[0, 4096], [1, 6144], [2, 8192], [22, 8388608], [39, 3221225472], [40, 4294967295]];
for (const [code, size] of dicts) {
  const built = buildStream({ blocks: [{ data: [1], uncompressed: 1, filters: [{ id: 0x21, props: [code] }] }] });
  const report = inspect(built.hex);
  assert.equal(report.streams[0].blocks[0].filters[0].dictSize, size, 'dictionary size for code ' + code);
  assert.equal(report.errorCount, 0, 'dictionary code ' + code + ' is accepted');
}
for (const filterId of [4, 5, 6, 7, 8, 9, 10, 11]) {
  const align = C.FILTER_INFO[filterId].align;
  const built = buildStream({ blocks: [{ data: [1], uncompressed: 1, filters: [{ id: filterId, props: [...le32(align * 3)] }, { id: 0x21, props: [22] }] }] });
  const report = inspect(built.hex);
  assert.equal(report.streams[0].blocks[0].filters[0].startOffset, align * 3, 'BCJ start offset for filter ' + filterId);
  assert.equal(report.errorCount, 0, 'BCJ filter ' + filterId + ' with an aligned offset');
}

// ---------- Randomised builder sweep: writer and reader must agree on every field.
let rngState = 0x9e3779b9;
function random() {
  rngState ^= rngState << 13; rngState >>>= 0;
  rngState ^= rngState >>> 17;
  rngState ^= rngState << 5; rngState >>>= 0;
  return rngState / 4294967296;
}
function pick(list) { return list[Math.floor(random() * list.length)]; }
const sweep = 120;
for (let trial = 0; trial < sweep; trial += 1) {
  const checkId = pick([0, 1, 4, 10]);
  const blockCount = Math.floor(random() * 4);
  const blocks = [];
  for (let index = 0; index < blockCount; index += 1) {
    const dataLength = 1 + Math.floor(random() * 260);
    const data = Array.from({ length: dataLength }, () => Math.floor(random() * 256));
    const filters = [{ id: 0x21, props: [pick([0, 1, 2, 20, 22, 24, 40])] }];
    if (random() < 0.4) {
      const frontId = pick([3, 4, 5, 7, 10, 11]);
      let props;
      if (frontId === 3) props = [Math.floor(random() * 256)];
      else {
        const align = C.FILTER_INFO[frontId].align;
        props = random() < 0.5 ? [] : le32(align * Math.floor(random() * 40));
      }
      filters.unshift({ id: frontId, props });
    }
    blocks.push({
      data,
      uncompressed: Math.floor(random() * 200000),
      filters,
      includeComp: random() < 0.7,
      includeUncomp: random() < 0.7,
    });
  }
  const built = buildStream({ checkId, blocks, trailingPadding: 4 * Math.floor(random() * 3) });
  const report = inspect(built.hex);
  assert.equal(report.totals.streams, 1, 'sweep stream count');
  assert.equal(report.totals.blocks, blockCount, 'sweep block count');
  assert.equal(report.errorCount, 0, 'sweep clean: ' + messages(report));
  assert.equal(report.valid, true, 'sweep valid');
  assert.equal(report.byteCount, built.expect.bytes, 'sweep byte count');
  assert.equal(report.totals.compressed, built.expect.compressed, 'sweep compressed');
  assert.equal(report.totals.uncompressed, built.expect.uncompressed, 'sweep uncompressed');
  assert.equal(report.totals.padding, built.expect.padding, 'sweep padding');
  for (let index = 0; index < blockCount; index += 1) {
    const want = built.expect.blocks[index];
    const got = report.streams[0].blocks[index];
    assert.equal(got.offset, want.offset, 'sweep block offset');
    assert.equal(got.headerSize, want.headerSize, 'sweep header size');
    assert.equal(got.totalSize, want.total, 'sweep total');
    assert.equal(got.compressedSize, want.compressed, 'sweep compressed size');
    assert.equal(got.uncompressedSize, want.uncompressed, 'sweep uncompressed size');
    assert.equal(got.paddingBytes, want.padding, 'sweep padding');
    assert.equal(got.checkHex, want.checkHex, 'sweep check bytes');
    assert.equal(got.filters.length, blocks[index].filters.length, 'sweep filter count');
    assert.equal(got.declaredCompressed === null, !blocks[index].includeComp, 'sweep compressed field presence');
    assert.equal(got.declaredUncompressed === null, !blocks[index].includeUncomp, 'sweep uncompressed field presence');
  }
}

// ---------- Defects the page names instead of swallowing.
function defect(name, source, pattern, expectErrors) {
  const report = inspect(typeof source === 'string' ? source : source.hex);
  assert.equal(report.valid, false, name + ': not valid');
  if (expectErrors !== undefined) assert.equal(report.errorCount, expectErrors, name + ': error count');
  assert.match(messages(report), pattern, name + ': message');
  return report;
}

const reservedCheck = inspect(buildStream({ checkId: 2 }).hex);
assert.equal(reservedCheck.valid, true, 'reserved check ID: still structurally valid');
assert.equal(reservedCheck.errorCount, 0, 'reserved check ID: no error');
assert.equal(reservedCheck.warningCount, 1, 'reserved check ID: one warning');
assert.match(messages(reservedCheck), /uses reserved check ID 2/, 'reserved check ID: message');
assert.equal(reservedCheck.streams[0].checkName, 'Reserved', 'reserved check name');
assert.equal(reservedCheck.streams[0].checkSize, 4, 'reserved check size');
assert.equal(reservedCheck.totals.checks.join(','), 'Reserved', 'reserved check in totals');

defect('reserved stream flag bits', buildStream({ streamHigh: 0x10 }), /stream flags set reserved bits/, 2);
defect('block header reserved flags', buildStream({ blocks: [{ data: [1], uncompressed: 1, extraFlags: 0x04 }] }), /reserved block-flag bits/, 1);
defect('block header padding byte', buildStream({ blocks: [{ data: [1], uncompressed: 1, headerPadByte: 0x7f }] }), /header padding byte at offset \d+ is 7f, not zero/, 1);
defect('block padding byte', buildStream({ blocks: [{ data: [1], uncompressed: 1, blockPadByte: 0x7f }], checkId: 1 }), /block padding byte at offset \d+ is 7f, not zero/, 1);
defect('LZMA2 before the end of the chain', buildStream({ blocks: [{ data: [1], uncompressed: 1, filters: [{ id: 0x21, props: [22] }, { id: 0x04, props: [] }] }] }), /allows it only as the last filter/, 1);
defect('LZMA2 dictionary code above 40', buildStream({ blocks: [{ data: [1], uncompressed: 1, filters: [{ id: 0x21, props: [41] }] }] }), /dictionary code 41, above the maximum of 40/, 1);
defect('LZMA2 reserved property bits', buildStream({ blocks: [{ data: [1], uncompressed: 1, filters: [{ id: 0x21, props: [0xc0] }] }] }), /reserved bits of the LZMA2 property byte/, 1);
defect('LZMA2 property length', buildStream({ blocks: [{ data: [1], uncompressed: 1, filters: [{ id: 0x21, props: [22, 0] }] }] }), /gives the LZMA2 filter 2 property bytes; it needs exactly one/, 1);
defect('Delta property length', buildStream({ blocks: [{ data: [1], uncompressed: 1, filters: [{ id: 0x03, props: [1, 2] }, { id: 0x21, props: [22] }] }] }), /gives the Delta filter 2 property bytes; it needs exactly one/, 1);
defect('BCJ unaligned start offset', buildStream({ blocks: [{ data: [1], uncompressed: 1, filters: [{ id: 0x05, props: [...le32(3)] }, { id: 0x21, props: [22] }] }] }), /not a multiple of its 4-byte alignment/, 1);
defect('BCJ property length', buildStream({ blocks: [{ data: [1], uncompressed: 1, filters: [{ id: 0x04, props: [0, 0, 0, 0, 0] }, { id: 0x21, props: [22] }] }] }), /takes zero or four/, 1);
defect('declared compressed size mismatch', buildStream({ blocks: [{ data: [1, 2, 3, 4], uncompressed: 4, declaredComp: 9 }] }), /header declares 9 compressed bytes but its index record leaves 4/, 1);
defect('declared uncompressed size mismatch', buildStream({ blocks: [{ data: [1, 2, 3, 4], uncompressed: 4, declaredUncomp: 7 }] }), /header declares 7 uncompressed bytes but its index record says 4/, 1);
defect('forbidden internal filter ID', buildStream({ blocks: [{ data: [1], uncompressed: 1, filters: [{ id: 4611686018427387904, props: [] }, { id: 0x21, props: [22] }] }] }), /reserves for implementation-internal use/, 1);

// Corrupted real streams.
const helloBytes = Buffer.from(h32, 'hex');
function mutated(edit) {
  const copy = Buffer.from(helloBytes);
  edit(copy);
  return copy.toString('hex');
}
defect('header CRC', mutated((bytes) => { bytes[8] ^= 0x01; }), /header CRC32 does not match/, 1);
defect('header flags differ', mutated((bytes) => { bytes[7] ^= 0x01; }), /header flags \(00\) differ from its footer flags \(01\)/, 2);
defect('index CRC', mutated((bytes) => { bytes[73] ^= 0x01; }), /index CRC32 does not match/, 1);
defect('footer CRC', mutated((bytes) => { bytes[76] ^= 0x01; }), /footer CRC32 does not match/, 1);
defect('footer magic', mutated((bytes) => { bytes[87] ^= 0xff; }), /does not end with the footer magic 59 5a/, 1);
defect('block header CRC', mutated((bytes) => { bytes[26] ^= 0x01; }), /block 1 header CRC32 does not match/, 2);
defect('index indicator', mutated((bytes) => { bytes[68] = 0xff; }), /does not open with the zero index indicator/, 1);
defect('block starts with the index indicator', mutated((bytes) => { bytes[12] = 0x00; }), /starts with the index indicator 0x00/, 1);
defect('trailing nonzero bytes', h32 + 'deadbeef', /does not end with the footer magic 59 5a/, 1);
defect('trailing two zero bytes', h32 + '0000', /Stream padding at offset 88 is 2 bytes; it must be a multiple of four/, 2);
const twoBytePad = inspect(h32 + '0000');
assert.equal(twoBytePad.errorCount, 2, 'two-byte padding trips the multiple-of-four check twice');
const cut = inspect(h32.slice(0, 60));
assert.equal(cut.truncated, true, 'a cut stream is flagged');
assert.equal(cut.totals.blocks, 0, 'a cut stream exposes no blocks');
assert.match(messages(cut), /does not end with the footer magic 59 5a/);
const headerOnly = inspect(h32.slice(0, 24));
assert.equal(headerOnly.truncated, true, 'a header-only paste is cut off');
const junkShort = inspect(h32 + 'dead');
assert.match(messages(junkShort), /must be a multiple of four bytes/);

// A truncated second stream leaves the file unfinished at the end, so the
// parser reports the incomplete stream and stops.
const partial = inspect(h32 + h64.slice(0, 40));
assert.equal(partial.totals.streams, 1, 'truncated concatenation: the incomplete stream is reported');
assert.equal(partial.valid, false, 'truncated concatenation is not valid');
assert.equal(partial.truncated, true, 'truncated concatenation is flagged as cut off');
assert.equal(partial.streams[0].valid, false, 'truncated concatenation: the cut stream is incomplete');

// ---------- Refusals.
assert.equal(failure(''), 'Paste the bytes of an xz file as hexadecimal: an .xz file starts with fd 37 7a 58 5a 00.');
assert.equal(failure('   \n  '), 'Paste the bytes of an xz file as hexadecimal: an .xz file starts with fd 37 7a 58 5a 00.');
assert.equal(failure('hello'), '"hello" is not hexadecimal; paste the hex bytes only.');
assert.equal(failure('fd 37 7a 58 5a 00 00 0'), 'The hex input has an odd number of digits (15); every byte needs two.');
assert.equal(failure('000102030405060708090a0b'), 'These bytes are not an .xz stream: they start 00 01 02 03 04 05, not fd 37 7a 58 5a 00.');
assert.equal(failure('fd377a58'), 'The paste is only 4 bytes; an .xz stream needs at least 12 bytes for its header and footer.');
assert.equal(failure('fd377a585a0000016922'), 'The paste is only 10 bytes; an .xz stream needs at least 12 bytes for its header and footer.');
assert.equal(C.MAX_BYTES, 262144, 'byte ceiling');
assert.equal(C.MAX_STREAMS, 64, 'stream ceiling');
assert.equal(C.MAX_BLOCKS, 100000, 'block ceiling');

// The byte ceiling is checked on the hex length, not the decoded array.
assert.match(failure('aa'.repeat(262145)), /reads up to 262,144 bytes/);
// hexdump -C columns and prefixed hex are accepted.
const hexdumpColumns = [
  '00000000  fd 37 7a 58 5a 00 00 01  69 22 de 36 04 c0 1e 1a  |.7zXZ...i".6....|',
  '00000010  21 01 16 00 00 00 00 00  00 00 00 00 00 fc 9c 2d  |!.............-|',
].join('\n');
assert.equal(inspect(hexdumpColumns).totals.streams, 1, 'hexdump column format');
assert.equal(inspect(h32.replace(/(..)/g, '0x$1 ').trim()).totals.blocks, 1, '0x-prefixed hex');
assert.equal(inspect(h32.match(/.{1,4}/g).join(' ')).totals.blocks, 1, 'grouped hex');

// ---------- Catalog replay.
const cases = { golden: 0, boundary: 0, validation: 0 };
for (const testCase of record.testCases) {
  cases[testCase.kind] += 1;
  if (testCase.kind === 'validation') {
    assert.equal(failure(testCase.input.text), testCase.expected.error, testCase.name + ': refusal text');
    continue;
  }
  const report = inspect(testCase.input.text);
  const firstStream = report.streams[0];
  const firstBlock = firstStream && firstStream.blocks[0];
  for (const [key, expected] of Object.entries(testCase.expected)) {
    const actual = key === 'streams' ? report.totals.streams
      : key === 'blocks' ? report.totals.blocks
        : key === 'compressed' ? report.totals.compressed
          : key === 'uncompressed' ? report.totals.uncompressed
            : key === 'byteCount' ? report.byteCount
              : key === 'padding' ? report.totals.padding
                : key === 'checks' ? report.totals.checks.join(',')
                  : key === 'check' ? (firstStream ? firstStream.checkName : null)
                    : key === 'filters' ? (firstBlock ? firstBlock.filterText : null)
                      : key === 'dictSize' ? (firstBlock && firstBlock.filters.find((filter) => filter.dictSize !== null) ? firstBlock.filters.find((filter) => filter.dictSize !== null).dictSize : null)
                        : key === 'blockOffsets' ? (firstStream ? firstStream.blocks.map((block) => block.offset).join(',') : null)
                          : key === 'compressedSizes' ? (firstStream ? firstStream.blocks.map((block) => block.compressedSize).join(',') : null)
                            : key === 'truncated' ? report.truncated
                              : key === 'errorCount' ? report.errorCount
                                : key === 'warningCount' ? report.warningCount
                                  : key === 'valid' ? report.valid
                                    : report[key];
    if (typeof expected === 'number' && key === 'ratio') {
      assert.ok(Math.abs(actual - expected) <= 1e-6, testCase.name + ': ' + key);
    } else {
      assert.equal(actual, expected, testCase.name + ': ' + key);
    }
  }
}
assert.ok(cases.golden >= 8, 'at least eight golden cases');
assert.ok(cases.boundary >= 6, 'at least six boundary cases');
assert.ok(cases.validation >= 4, 'at least four validation cases');

// ---------- Page contract and catalog metadata.
assert.equal(record.category, 'Encoding', 'category');
assert.equal(record.listed, true, 'listed');
assert.equal(record.risk, 'low', 'risk');
assert.equal(record.maturity, 'draft', 'maturity');
assert.ok(record.sources.length >= 1, 'a cited specification');
assert.ok(record.sources.every((source) => /^https:\/\//.test(source.url)), 'sources are https');
assert.ok(record.sources.some((source) => /xz-file-format/.test(source.url)), 'the format specification is cited');
assert.ok(record.method && record.method.length > 400, 'method text');
assert.ok(record.description.length > 100, 'description');
assert.ok(record.guidance && record.guidance.length > 80, 'guidance text');
assert.equal(record.aliases.length, new Set(record.aliases.map((alias) => alias.toLowerCase())).size, 'aliases are distinct');
assert.ok(record.aliases.includes('xz Stream Inspector'), 'alias present');
for (const tag of ['encoding', 'file-format', 'xz', 'analysis-validation']) {
  assert.ok(record.tags.includes(tag), 'tag: ' + tag);
}
assert.equal(html.includes('id="xz-form"'), true, 'the form has an id');
assert.equal(/<button(?![^>]*\btype=)/.test(html), false, 'every button carries a type');
const ids = [...html.matchAll(/\sid="([^"]+)"/g)].map((match) => match[1]);
assert.equal(new Set(ids).size, ids.length, 'ids are unique');
assert.ok(html.includes('[hidden]{display:none !important}'), 'hidden wins over the shared display rules');
assert.ok(!/https?:\/\/(?!www\.w3\.org\/2000\/svg)/.test(html), 'no off-site URLs in the page');
assert.ok(html.includes('novalidate'), 'the form is novalidate');
assert.ok(/<label[^>]*for="hex-text"/.test(html), 'the textarea is labelled');
assert.ok(/<label[^>]*for="file-input"/.test(html), 'the file input is labelled');
assert.ok(html.includes('aria-live="polite"'), 'results are announced');
assert.ok(/max-width:560px/.test(html), 'a narrow breakpoint is styled');

// Growth pins for this cycle.
assert.equal(catalog.tools.length, 3113, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2851, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Encoding').length, 82, 'Encoding count');

console.log(`${slug}: ${record.testCases.length} catalog cases, ${variants.length} builder variants, ${sweep} generated streams, refusals and page contract ok`);
