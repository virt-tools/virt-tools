/* Font container inspector: the sfnt offset table and its search parameters,
   the WOFF 1.0 and WOFF 2.0 headers, the table directory checks, the parser
   refusals, the catalog replay and the page contract. The builders below write
   the published byte layouts directly, so they are independent of the page core. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'font-container-inspector';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* font-container-core:start */';
const endMarker = '/* font-container-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(core), 'the core stays free of DOM access');
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = FontContainerCore;', sandbox);
const C = sandbox.module.exports;

const plain = (value) => JSON.parse(JSON.stringify(value));
const run = (text) => plain(C.inspect(text));
const failure = (text) => {
  try { run(text); } catch (error) { return error.message; }
  return null;
};
const hexstr = (bytes) => Array.from(bytes, (b) => (b < 16 ? '0' : '') + b.toString(16)).join(' ');

// Big-endian writers and the checksum the sfnt table record carries.
const u16 = (value) => { const b = Buffer.alloc(2); b.writeUInt16BE(value); return b; };
const u32 = (value) => { const b = Buffer.alloc(4); b.writeUInt32BE(value >>> 0); return b; };
const checksum = (payload) => {
  const padded = Buffer.concat([payload, Buffer.alloc((4 - payload.length % 4) % 4)]);
  let total = 0;
  for (let i = 0; i < padded.length; i += 4) total = (total + padded.readUInt32BE(i)) >>> 0;
  return total;
};
const params = (count) => {
  const es = Math.floor(Math.log2(count));
  const sr = 16 * 2 ** es;
  return { sr, es, rs: count * 16 - sr };
};
const pad4 = (payload) => Buffer.concat([payload, Buffer.alloc((4 - payload.length % 4) % 4)]);

// Build an sfnt from its 12-byte offset table and 16-byte table records.
const sfnt = (version, tables, directoryOnly = false) => {
  const { sr, es, rs } = params(tables.length);
  const head = Buffer.concat([version, u16(tables.length), u16(sr), u16(es), u16(rs)]);
  const records = [];
  const body = [];
  let cursor = 12 + 16 * tables.length;
  for (const [tag, payload] of tables) {
    records.push(Buffer.concat([Buffer.from(tag, 'latin1'), u32(checksum(payload)), u32(cursor), u32(payload.length)]));
    body.push(pad4(payload));
    cursor += pad4(payload).length;
  }
  return Buffer.concat([head].concat(records).concat(directoryOnly ? [] : body));
};

// Build a WOFF 1.0 container with every table stored uncompressed.
const woff = (tables, meta = null) => {
  const directorySize = 44 + 20 * tables.length;
  const entries = [];
  const body = [];
  let cursor = directorySize;
  for (const [tag, payload] of tables) {
    entries.push(Buffer.concat([Buffer.from(tag, 'latin1'), u32(cursor), u32(payload.length), u32(payload.length), u32(checksum(payload))]));
    body.push(pad4(payload));
    cursor += pad4(payload).length;
  }
  let metaBlock = Buffer.alloc(0);
  let metaOffset = 0;
  if (meta) {
    metaBlock = meta;
    metaOffset = cursor;
    body.push(metaBlock);
    cursor += metaBlock.length;
  }
  const totalSfnt = 12 + 16 * tables.length + body.reduce((sum, part) => sum + part.length, 0) - metaBlock.length;
  const head = Buffer.concat([
    Buffer.from('wOFF'), Buffer.from([0, 1, 0, 0]), u32(cursor), u16(tables.length), u16(0),
    u32(totalSfnt), u16(1), u16(0), u32(metaOffset), u32(metaBlock.length), u32(metaBlock.length), u32(0), u32(0)
  ]);
  assert.equal(head.length, 44, 'the WOFF header is 44 bytes');
  return Buffer.concat([head].concat(entries).concat(body));
};

const woff2 = (flavor, count, payload) => {
  const compressed = Buffer.concat([Buffer.from([0x8f, 0xa3]), payload]);
  const head = Buffer.concat([
    Buffer.from('wOF2'), flavor, u32(48 + compressed.length), u16(count), u16(0), u32(2048),
    u32(compressed.length), u16(1), u16(0), u32(0), u32(0), u32(0), u32(0), u32(0)
  ]);
  assert.equal(head.length, 48, 'the WOFF2 header is 48 bytes');
  return Buffer.concat([head, compressed]);
};

const ttc = (fonts) => {
  const offset = 12 + 4 * fonts.length;
  const offsets = [];
  let cursor = offset;
  for (const font of fonts) { offsets.push(cursor); cursor += font.length; }
  const head = Buffer.concat([Buffer.from('ttcf'), u16(1), u16(0), u32(fonts.length)].concat(offsets.map(u32)));
  return Buffer.concat([head].concat(fonts));
};

const head2 = Buffer.from('00010000' + '00000000', 'hex');
const cmap2 = Buffer.alloc(12);
const sfnt2 = sfnt(Buffer.from([0, 1, 0, 0]), [['head', head2], ['cmap', cmap2]]);
const sfnt1 = sfnt(Buffer.from('OTTO', 'latin1'), [['CFF ', Buffer.from('CFF!CFF!')]]);
const woff2tables = woff([['head', Buffer.alloc(20, 0x11)], ['name', Buffer.alloc(12, 0x4e)]]);

// ---- Constants.
assert.equal(C.MAX_BYTES, 524288);
assert.equal(C.FILE_LIMIT, 262144);
assert.equal(C.TABLE_NAMES.head, 'Font header');
assert.equal(C.TABLE_NAMES['OS/2'], 'OS/2 and Windows metrics');
assert.ok(C.DEFAULT_HEX.length > 40, 'the form ships a sample');
const shipped = run(C.DEFAULT_HEX);
assert.equal(shipped.format, 'SFNT');
assert.equal(shipped.numTables, 2);
assert.equal(shipped.coveredTables, 2);
assert.equal(shipped.warningCount, 0);
assert.equal(shipped.noteCount, 0);
assert.equal(html.match(/<textarea id="hex"[^>]*>([^<]*)<\/textarea>/)[1], C.DEFAULT_HEX, 'the page starts on its sample');

// ---- Offset-table search parameters follow the table count.
for (let count = 1; count <= 64; count += 1) {
  const expected = params(count);
  assert.deepEqual(plain(C.searchParams(count)), { searchRange: expected.sr, entrySelector: expected.es, rangeShift: expected.rs }, 'search parameters for ' + count);
}
assert.deepEqual(plain(C.searchParams(2)), { searchRange: 32, entrySelector: 1, rangeShift: 0 });
assert.deepEqual(plain(C.searchParams(3)), { searchRange: 32, entrySelector: 1, rangeShift: 16 });
assert.deepEqual(plain(C.searchParams(20)), { searchRange: 256, entrySelector: 4, rangeShift: 64 });
assert.deepEqual(plain(C.searchParams(21)), { searchRange: 256, entrySelector: 4, rangeShift: 80 });

// ---- A two-table TrueType sfnt.
const two = run(hexstr(sfnt2));
assert.equal(two.format, 'SFNT');
assert.equal(two.numTables, 2);
assert.equal(two.flavor, '0x00010000 - TrueType outlines');
assert.equal(two.searchRange, 32);
assert.equal(two.entrySelector, 1);
assert.equal(two.rangeShift, 0);
assert.deepEqual(two.tableTags, ['head', 'cmap']);
assert.equal(two.coveredTables, 2);
assert.equal(two.warningCount, 0);
assert.equal(two.noteCount, 0);
assert.equal(two.headline, '0x00010000 - TrueType outlines');
assert.equal(two.subline, '2 tables in an sfnt container');
assert.equal(two.directoryBytes, 44);
assert.equal(two.dataStart, 44);
assert.equal(two.tables[0].name, 'Font header');
assert.equal(two.tables[0].offset, 44);
assert.equal(two.tables[0].length, 8);
assert.equal(two.tables[0].checksum, checksum(head2));
assert.equal(two.tables[1].offset, 52);
assert.equal(two.tables[1].inside, true);
assert.equal(two.rows.find((row) => row[0] === 'Tables in paste')[1], '2 of 2');

// ---- A one-table CFF font: the smallest search parameters.
const one = run(hexstr(sfnt1));
assert.equal(one.flavor, 'OTTO - CFF outlines');
assert.deepEqual([one.searchRange, one.entrySelector, one.rangeShift], [16, 0, 0]);
assert.deepEqual(one.tableTags, ['CFF ']);
assert.equal(one.headline, 'OTTO - CFF outlines');

// ---- Header and directory only: the data blocks are outside the paste.
const bare = run(hexstr(sfnt2.subarray(0, 44)));
assert.equal(bare.coveredTables, 0);
assert.equal(bare.warningCount, 0);
assert.equal(bare.noteCount, 1);
assert.match(bare.notes[0], /2 of 2 table data blocks lie outside the pasted bytes/);

// ---- Separators and 0x prefixes read the same bytes.
const spaced = hexstr(sfnt2);
const messy = spaced.replace(/ /g, ': ');
assert.deepEqual(run(messy), two);
assert.deepEqual(run(spaced.replace(/ /g, '\n')), two);
assert.deepEqual(run(spaced.split(' ').map((pair) => '0x' + pair).join(', ')), two);

// ---- WOFF 1.0.
const w = run(hexstr(woff2tables));
assert.equal(w.format, 'WOFF');
assert.equal(w.version, '1.0');
assert.equal(w.numTables, 2);
assert.equal(w.declaredLength, woff2tables.length);
assert.equal(w.directoryBytes, 84);
assert.deepEqual(w.tableTags, ['head', 'name']);
assert.equal(w.coveredTables, 2);
assert.equal(w.warningCount, 0);
assert.equal(w.noteCount, 0);
assert.equal(w.headline, 'WOFF 1.0');
assert.equal(w.tables[0].compLength, 20);
assert.equal(w.tables[0].origLength, 20);
assert.ok(w.rows.some((row) => row[0] === 'SFNT size'));

// ---- WOFF with a metadata block.
const wm = run(hexstr(woff([['head', Buffer.alloc(16, 0x22)]], Buffer.from('<m/>'))));
assert.equal(wm.warningCount, 0);
assert.equal(wm.noteCount, 0);
const metaRow = wm.rows.find((row) => row[0] === 'Metadata block');
assert.ok(metaRow && /^4 bytes compressed, 4 uncompressed, at byte \d+$/.test(metaRow[1]), 'the metadata row names both lengths');
assert.equal(wm.coveredTables, 1);

// ---- WOFF reserved word, compressed length and declared length checks.
const reserved = Buffer.from(woff([['head', Buffer.alloc(8)]]));
reserved.writeUInt16BE(0x1234, 14);
const wr = run(hexstr(reserved));
assert.equal(wr.warningCount, 1);
assert.equal(wr.warnings[0], 'The WOFF reserved field must be zero; it reads 0x1234.');

const longComp = Buffer.from(woff([['head', Buffer.alloc(8)]]));
longComp.writeUInt32BE(99, 44 + 8);
const wc = run(hexstr(longComp));
assert.equal(wc.warningCount, 1);
assert.equal(wc.warnings[0], 'Table "head" declares 99 compressed bytes against 8 original bytes; WOFF stores a table that does not shrink uncompressed, with both lengths equal.');

const shortDeclared = Buffer.from(woff([['head', Buffer.alloc(8)]]));
shortDeclared.writeUInt32BE(12, 8);
const ws = run(hexstr(shortDeclared));
assert.equal(ws.warningCount, 1);
assert.equal(ws.warnings[0], 'The header declares 12 bytes, but ' + shortDeclared.length + ' were pasted.');

// ---- WOFF2: header only, because the directory is inside the Brotli stream.
const w2 = run(hexstr(woff2(Buffer.from('OTTO', 'latin1'), 6, Buffer.alloc(30))));
assert.equal(w2.format, 'WOFF2');
assert.equal(w2.version, '1.0');
assert.equal(w2.numTables, 6);
assert.equal(w2.headline, 'WOFF2 1.0');
assert.equal(w2.compressedSize, 32);
assert.deepEqual(w2.tableTags, []);
assert.equal(w2.warningCount, 0);
assert.equal(w2.noteCount, 1);
assert.match(w2.notes[0], /Brotli stream/);
assert.ok(w2.rows.some((row) => row[0] === 'Table directory' && /not readable/.test(row[1])));

// ---- A two-font collection.
const collection = run(hexstr(ttc([
  sfnt(Buffer.from([0, 1, 0, 0]), [['head', Buffer.alloc(12, 0x41)]]),
  sfnt(Buffer.from('OTTO', 'latin1'), [['CFF ', Buffer.alloc(16, 0x42)]])
])));
assert.equal(collection.format, 'TTC');
assert.equal(collection.version, '1.0');
assert.equal(collection.numTables, 2);
assert.equal(collection.headline, 'Font collection (2 fonts)');
assert.equal(collection.fonts.length, 2);
assert.equal(collection.fonts[0].flavor, '0x00010000 - TrueType outlines');
assert.equal(collection.fonts[0].numTables, 1);
assert.equal(collection.fonts[1].flavor, 'OTTO - CFF outlines');
assert.equal(collection.warningCount, 0);
assert.equal(collection.noteCount, 0);

// ---- Directory checks: search parameters, duplicate tags, alignment, overlap.
const wrongParams = Buffer.from(sfnt2);
wrongParams.writeUInt16BE(64, 6);
const wp = run(hexstr(wrongParams));
assert.equal(wp.warningCount, 1);
assert.equal(wp.warnings[0], 'The offset table says searchRange 64, entrySelector 1 and rangeShift 0, but 2 tables imply 32, 1 and 0.');

const duplicate = run(hexstr(sfnt(Buffer.from([0, 1, 0, 0]), [['head', Buffer.alloc(8)], ['head', Buffer.alloc(8)], ['cmap', Buffer.alloc(8)]])));
assert.equal(duplicate.warningCount, 1);
assert.equal(duplicate.warnings[0], 'Two table records use the tag "head"; a font has at most one table of each type.');

const unaligned = Buffer.from(sfnt2);
unaligned.writeUInt32BE(42, 12 + 8);
const ua = run(hexstr(unaligned));
assert.ok(ua.warnings.includes('Table "head" starts at byte 42, which is not a multiple of 4.'), 'unaligned offset is named');

const overlapping = Buffer.from(sfnt(Buffer.from([0, 1, 0, 0]), [['head', Buffer.alloc(40, 0x31)], ['cmap', Buffer.alloc(40, 0x32)]]));
overlapping.writeUInt32BE(44 + 16, 12 + 16 + 8);
const ov = run(hexstr(overlapping));
assert.ok(ov.warnings.includes('Tables "head" and "cmap" overlap: the first ends at byte 84, the second starts at 60.'), 'overlap is named');

// ---- The refusals.
assert.match(failure(''), /Paste the hex bytes of a font file/);
assert.equal(failure('00 01 00 0 00'), 'The hex digits must come in pairs; "0" has an odd count.');
assert.equal(failure('00 01 00 00 zz'), '"zz" is not hex; separate the bytes with spaces, colons or commas.');
assert.equal(failure('00 01 00 00 00 00 00 00'), 'A font container needs 12 bytes; 8 were pasted.');
assert.equal(failure('de ad be ef' + ' 00'.repeat(20)),
  'The first four bytes (0xdeadbeef) are not a font container signature: expected 00 01 00 00, OTTO, true, typ1, ttcf, wOFF or wOF2.');
assert.equal(failure(hexstr(Buffer.concat([Buffer.from([0, 1, 0, 0]), u16(0), u16(0), u16(0), u16(0)]))),
  'The offset table declares zero tables.');
assert.equal(failure(hexstr(Buffer.concat([Buffer.from([0, 1, 0, 0]), u16(4), u16(64), u16(2), u16(0), Buffer.alloc(16)]))),
  'The table directory of 4 tables needs 76 bytes; 28 were pasted.');
assert.equal(failure(hexstr(woff2tables.subarray(0, 30))), 'A WOFF header needs 44 bytes; 30 were pasted.');
assert.equal(failure(hexstr(woff2(Buffer.from('OTTO', 'latin1'), 6, Buffer.alloc(30)).subarray(0, 20))), 'A WOFF2 header needs 48 bytes; 20 were pasted.');
assert.equal(failure(hexstr(Buffer.concat([Buffer.from('ttcf'), u16(1), u16(0), u32(0)]))), 'The collection header declares zero fonts.');
assert.equal(failure(hexstr(Buffer.concat([Buffer.from('ttcf'), u16(1), u16(0), u32(2), u32(20)]))), 'The offset list of 2 fonts needs 20 bytes; 16 were pasted.');

// ---- The catalog record and its replay.
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'the catalog carries the record');
assert.equal(record.category, 'Developer');
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.equal(record.listed, true);
assert.equal(record.reviewedAt, null);
assert.ok(record.method.includes('searchRange'), 'method documents the offset table');
assert.ok(record.method.includes('Brotli'), 'method states the WOFF2 limit');
assert.ok(record.method.includes('browser'), 'method documents local execution');
assert.ok(record.description.length > 80, 'description is descriptive');
assert.ok(record.guidance.length < 520, 'guidance fits the banner');
assert.equal(record.sources.length, 3, 'three sources are cited');
assert.ok(record.sources.every((source) => /^https:\/\//.test(source.url)), 'sources carry fetched URLs');
assert.ok(record.sources.some((source) => /WOFF File Format 2\.0/.test(source.title)), 'the WOFF2 specification is cited');
assert.ok(record.sources.some((source) => /WOFF File Format 1\.0/.test(source.title)), 'the WOFF specification is cited');
assert.ok(record.sources.some((source) => /OpenType specification/.test(source.title)), 'the OpenType specification is cited');
const kinds = (kind) => record.testCases.filter((testCase) => testCase.kind === kind).length;
assert.equal(record.testCases.length, 13, 'catalog case count');
assert.equal(kinds('golden'), 4, 'four golden cases');
assert.equal(kinds('boundary'), 4, 'four boundary cases');
assert.equal(kinds('validation'), 5, 'five validation cases');
let checked = 0;
for (const testCase of record.testCases) {
  if (testCase.kind === 'validation') {
    assert.equal(failure(testCase.input.hex), testCase.expectedError, testCase.name);
    continue;
  }
  const actual = run(testCase.input.hex);
  for (const [key, expected] of Object.entries(testCase.expected)) {
    assert.deepEqual(actual[key], expected, testCase.name + ' ' + key);
    checked += 1;
  }
}

// The new record's slug, name and aliases must not collide with any other record.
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
assert.equal(new Set(record.aliases).size, record.aliases.length, 'aliases are internally unique');
assert.equal(new Set(record.tags).size, record.tags.length, 'tags are internally unique');
for (const tag of ['developer', 'fonts', 'woff', 'opentype', 'truetype']) {
  assert.ok(record.tags.includes(tag), 'new tag present: ' + tag);
}
assert.equal(catalog.tools.length, 2891, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2630, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Developer').length, 73, 'Developer count');

// ---- Page contract: shared assets, labelled controls, no storage or network.
const markupIds = [...html.matchAll(/\sid="([^"]+)"/g)].map((match) => match[1]);
assert.equal(new Set(markupIds).size, markupIds.length, 'ids are unique');
const requestedIds = [...html.matchAll(/getElementById\("([^"]+)"\)/g)].map((match) => match[1]);
for (const id of requestedIds) assert.ok(markupIds.includes(id), 'script id exists: ' + id);
assert.ok(/<label for="file">/.test(html), 'the file picker has a label');
assert.ok(/<label for="hex">/.test(html), 'the byte field has a label');
assert.ok(/<textarea id="hex"/.test(html), 'the bytes are pasted into a textarea');
assert.ok(/rows="4"/.test(html), 'the textarea starts at four rows');
assert.ok(/aria-live="polite"/.test(html), 'results are announced');
assert.ok(/role="alert"/.test(html), 'errors are announced');
assert.ok(/\/assets\/style\.css/.test(html), 'shared stylesheet');
assert.ok(/\/assets\/theme-init\.js/.test(html) && /\/assets\/app\.js/.test(html), 'shared scripts');
assert.ok(/<main>/.test(html) && /<h1>/.test(html), 'landmark and heading');
assert.ok(/min-height:44px/.test(html), 'controls keep a touch-sized target');
assert.ok(/focus-visible/.test(html), 'keyboard focus is visible');
assert.ok(/pre-wrap/.test(html), 'the pasted bytes wrap instead of clipping');
assert.ok(/ctrlKey \|\| event\.metaKey/.test(html), 'Ctrl+Enter reads a textarea');
assert.equal((html.match(/<textarea/g) || []).length, 1, 'one textarea');
assert.ok(/FileReader/.test(html) && /readAsArrayBuffer/.test(html), 'the file is read locally');
assert.ok(!/fetch\s*\(|XMLHttpRequest|localStorage|sessionStorage|indexedDB|sendBeacon|new Function|eval\s*\(/.test(html),
  'no network, storage or dynamic code');
assert.ok(!/https?:\/\//.test(html), 'no external URLs');
assert.ok(!/<img\b|<iframe\b|@import/.test(html), 'no foreign assets');
assert.ok(!/[^\x00-\x7F]/.test(html), 'the page source stays ASCII');

console.log('font-container-inspector: ' + Object.keys(C.TABLE_NAMES).length + ' named table tags, '
  + 'search parameters swept 1-64 tables, ' + record.testCases.length + ' catalog cases, ' + checked
  + ' replayed fields and the page contract pass');
