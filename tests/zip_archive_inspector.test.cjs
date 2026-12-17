/* ZIP archive inspector: the end-of-central-directory record, the central
   directory, Zip64 records, local-header agreement, Python zipfile fixtures,
   defects, catalog replay and the page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'zip-archive-inspector';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* zip-archive-core:start */';
const endMarker = '/* zip-archive-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(core), 'the core stays free of DOM access');
const C = vm.runInThisContext('(function(){\n' + core + '\nreturn ZipArchiveCore;\n})')();

const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record exists');
const vectors = JSON.parse(fs.readFileSync(path.join(root, 'tests/fixtures/zip_archive_vectors.json'), 'utf8'));

const bytesOf = (hex) => new Uint8Array(Buffer.from(hex, 'hex'));
const plain = (value) => JSON.parse(JSON.stringify(value));
const inspect = (text) => plain(C.inspect(text));
const inspectBytes = (hex) => plain(C.inspectBytes(bytesOf(hex)));
const failure = (text) => {
  try { inspect(text); } catch (error) { return error.message; }
  return null;
};
const warnings = (report) => report.warnings.join(' | ');
const notes = (report) => report.notes.join(' | ');
const dosText = (stamp) => `${stamp[0]}-${String(stamp[1]).padStart(2, '0')}-${String(stamp[2]).padStart(2, '0')} `
  + `${String(stamp[3]).padStart(2, '0')}:${String(stamp[4]).padStart(2, '0')}:${String(stamp[5]).padStart(2, '0')}`;

// ---------- The file the page ships as its example.
const exampleMatch = html.match(/var EXAMPLE = "([0-9a-f]+)"/);
assert.ok(exampleMatch, 'the page ships an example');
const EXAMPLE = exampleMatch[1];
assert.equal(EXAMPLE, vectors.example, 'example bytes');
const sample = inspect(EXAMPLE);
assert.equal(sample.byteCount, 510, 'example byte count');
assert.equal(sample.headline, 'ZIP archive, 4 entries', 'example headline');
assert.equal(sample.subline, '510 bytes, deflated 3, stored 1, 107 B to 84 B (21% smaller)', 'example subline');
assert.equal(sample.comment, 'fixture: mixed archive', 'archive comment');
assert.equal(sample.commentBytes, 22, 'comment length');
assert.equal(sample.zip64, false, 'not Zip64');
assert.deepEqual(sample.entryNames, ['readme.txt', 'data/', 'data/values.csv', 'image.bin'], 'names');
assert.deepEqual(sample.entries.map((entry) => entry.methodName),
  ['deflated', 'deflated', 'deflated', 'stored'], 'methods');
assert.deepEqual(sample.entries.map((entry) => entry.crc),
  ['2ef1c38e', '00000000', '4ccd02ad', 'cecee288'], 'CRC-32 values');
assert.equal(sample.directoryCount, 1, 'one directory entry');
assert.equal(sample.entries[0].isDirectory, false, 'readme is not a directory');
assert.equal(sample.entries[1].isDirectory, true, 'data/ is a directory');
assert.equal(sample.entries[0].timeText, '2024-05-31 15:45:36', 'DOS timestamp');
assert.equal(sample.entries[3].timeText, '2024-01-02 03:04:06', 'odd second is floored by the DOS field');
assert.equal(sample.entries[0].neededText, '2.0', 'version needed');
assert.equal(sample.entries[0].madeByText, '2.0 UNIX', 'version made by');
assert.equal(sample.totalUncompressed, 107, 'total uncompressed');
assert.equal(sample.totalCompressed, 84, 'total compressed');
assert.equal(sample.warnings.length, 0, 'the example is clean: ' + warnings(sample));
assert.deepEqual(sample.notes, ['The archive carries a comment of 22 bytes: "fixture: mixed archive"'], 'one note');
assert.equal(sample.rows.find((row) => row[0] === 'Zip64')[1], 'no', 'zip64 row');
assert.equal(sample.rows.find((row) => row[0] === 'Disks')[1], 'single file', 'disk row');

// ---------- Python's zipfile read the same bytes; every field it lists must agree.
for (const [name, fixture] of Object.entries(vectors.fixtures)) {
  assert.match(fixture.file, /Zip archive data|data$/, name + ': file(1) identifies the fixture');
  const prepend = name === 'prepended' ? fixture.bytes - vectors.fixtures.mixed.bytes : 0;
  const report = inspectBytes(fixture.hex);
  assert.equal(report.byteCount, fixture.bytes, name + ': byte count');
  assert.equal(report.entryCount, fixture.entries.length, name + ': entry count');
  assert.equal(report.comment, fixture.comment, name + ': comment');
  assert.deepEqual(report.entryNames, fixture.entries.map((entry) => entry.name), name + ': names');
  fixture.entries.forEach((want, index) => {
    const got = report.entries[index];
    const label = name + ': entry ' + index;
    assert.equal(got.name, want.name, label + ' name');
    assert.equal(got.method, want.method, label + ' method');
    assert.equal(got.flags, want.flags, label + ' flags');
    assert.equal(got.crc, want.crc, label + ' CRC-32');
    assert.equal(got.compressed, want.compressed, label + ' compressed size');
    assert.equal(got.uncompressed, want.uncompressed, label + ' uncompressed size');
    assert.equal(got.offset + prepend, want.offset, label + ' local header offset');
    assert.equal(got.timeText, dosText(want.dateTime), label + ' DOS timestamp');
    assert.equal(got.localChecked, true, label + ' local header read');
    assert.equal(got.localName, want.name, label + ' local header name');
  });
}

// ---------- The shapes the page distinguishes.
const empty = inspectBytes(vectors.fixtures.empty.hex);
assert.equal(empty.headline, 'Empty ZIP archive', 'empty headline');
assert.equal(empty.subline, '22 bytes, no entries', 'empty subline');
assert.equal(empty.entryCount, 0, 'empty entry count');
assert.equal(empty.cdSize, 0, 'empty directory size');
assert.deepEqual(empty.notes, ['The central directory is empty, so the archive holds no files.'], 'empty note');
assert.equal(empty.warnings.length, 0, 'an empty archive is not a defect');

const zip64 = inspectBytes(vectors.fixtures.zip64.hex);
assert.equal(zip64.zip64, true, 'Zip64 detected');
assert.equal(zip64.zip64At, 159, 'Zip64 end record offset');
assert.equal(zip64.cdSize, 81, 'Zip64 directory size from the record');
assert.equal(zip64.cdOffset, 78, 'Zip64 directory offset from the record');
assert.equal(zip64.entries[0].compressed, 21, 'Zip64 compressed size from the extra field');
assert.equal(zip64.entries[0].uncompressed, 21, 'Zip64 uncompressed size from the extra field');
assert.equal(zip64.entries[0].offset, 0, 'Zip64 local offset from the extra field');
assert.deepEqual(zip64.entries[0].extraIds, ['0001'], 'Zip64 extra field id');
assert.equal(zip64.warnings.length, 0, 'the Zip64 fixture is clean: ' + warnings(zip64));

const prepended = inspectBytes(vectors.fixtures.prepended.hex);
assert.equal(prepended.prepended, 77, 'prepended prefix measured');
assert.equal(prepended.entries.length, 4, 'prepended entries read');
assert.equal(prepended.entries[0].localChecked, true, 'local header found behind the prefix');
assert.match(notes(prepended), /carries 77 bytes of prepended data/);
assert.match(prepended.entries[0].localNote, /local header at 0x00000000 \+ 77 prepended/);
assert.equal(prepended.warnings.length, 0, 'a prefix is not a defect: ' + warnings(prepended));

const methods = inspectBytes(vectors.fixtures.methods.hex);
assert.deepEqual(methods.entries.map((entry) => entry.methodName), ['bzip2', 'LZMA', 'stored'], 'methods');
assert.equal(methods.entries[1].flags, 0x0002, 'LZMA end-of-stream flag');
assert.equal(methods.entries[1].flagsText, 'OPTION_1', 'flag text');
assert.equal(methods.entries[0].neededText, '4.6', 'bzip2 needs 4.6');

const utf8 = inspectBytes(vectors.fixtures.utf8.hex);
assert.equal(utf8.entries[0].flagsText, 'UTF8_NAMES', 'UTF-8 name flag');
assert.equal(utf8.entries[0].name, 'caf\u00e9/na\u00efve.txt', 'non-ASCII name');
assert.equal(utf8.ratio, -18, 'a larger result is a negative ratio');

// ---------- Defects, one mutation each on the shipped example.
const EOCD = 0x1d2;
const CD = 0x00f3;
const mutate = (change) => {
  const buffer = Buffer.from(EXAMPLE, 'hex');
  change(buffer);
  return buffer;
};
const asHex = (buffer) => buffer.toString('hex');

assert.match(warnings(inspectBytes(asHex(mutate((b) => { b[CD] = 0x00; })))),
  /The central directory does not start with 50 4b 01 02 at 0x000000f3\./);
assert.match(warnings(inspectBytes(asHex(mutate((b) => { b[0x1e] = 0x52; })))),
  /The local header at 0x00000000 names "Readme.txt", the central directory says "readme.txt"\./);
assert.match(warnings(inspectBytes(asHex(mutate((b) => { b.writeUInt16LE(0, 8); })))),
  /The local header for readme\.txt uses method 0, the central directory says 8\./);
assert.match(warnings(inspectBytes(asHex(mutate((b) => { b.writeUInt32LE(0, 14); })))),
  /The central directory CRC-32 for readme\.txt is 2ef1c38e, the local header says 00000000\./);
assert.match(warnings(inspectBytes(asHex(mutate((b) => { b.writeUInt32LE(0xffffffff, CD + 20); })))),
  /Entry readme\.txt holds a 0xFFFFFFFF or 0xFFFF field but carries no Zip64 extra field 0x0001\./);
assert.match(warnings(inspectBytes(asHex(mutate((b) => { b.writeUInt32LE(9999, CD + 42); })))),
  /No local file header \(50 4b 03 04\) sits at 0x0000270f for readme\.txt, beyond the bytes read\./);
assert.match(warnings(inspectBytes(asHex(mutate((b) => { b.writeUInt32LE(0, CD + 12); b.writeUInt32LE(0, CD + 14); })))),
  /Entry readme\.txt records an impossible DOS date or time/);
assert.match(warnings(inspectBytes(asHex(mutate((b) => { b.writeUInt16LE(77, CD + 10); })))),
  /Entry readme\.txt uses compression method 77, which this table does not define\./);
assert.match(warnings(inspectBytes(asHex(mutate((b) => { b.writeUInt16LE(5, EOCD + 10); })))),
  /The end record declares 5 entries, but 4 central directory records were readable\./);
assert.match(warnings(inspectBytes(asHex(mutate((b) => { b.writeUInt16LE(1, EOCD + 4); })))),
  /The end record names disk 1 with the directory on disk 0; a multi-disk archive cannot be read as one file\./);
assert.match(warnings(inspectBytes(asHex(mutate((b) => { b.writeUInt16LE(0xffff, EOCD + 10); })))),
  /The end record uses Zip64 sentinel values but no Zip64 end record locator/);

const trailing = inspectBytes(asHex(mutate((b) => b)) + '6a756e6b21');
assert.match(notes(trailing), /5 bytes follow the end-of-central-directory record/);
assert.equal(trailing.entries.length, 4, 'trailing bytes do not hide the entries');

const encrypted = inspectBytes(asHex(mutate((b) => { b.writeUInt16LE(0x0001, CD + 8); })));
assert.equal(encrypted.encryptedCount, 1, 'encrypted entry counted');
assert.match(notes(encrypted), /1 entry is encrypted \(flags bit 0\)/);

const descriptor = inspectBytes(asHex(mutate((b) => { b.writeUInt16LE(0x0008, CD + 8); })));
assert.equal(descriptor.descriptorCount, 1, 'data descriptor counted');
assert.match(notes(descriptor), /1 entry defers its CRC and sizes to a data descriptor \(flags bit 3\)/);

// ---------- Hex input forms.
assert.equal(inspect(EXAMPLE.replace(/(..)/g, '$1 ')).headline, 'ZIP archive, 4 entries', 'space-separated');
assert.equal(inspect(EXAMPLE.replace(/(.{64})/g, '$1\n')).headline, 'ZIP archive, 4 entries', 'wrapped');
assert.equal(inspect(EXAMPLE.match(/.{2}/g).join('0x')).headline, 'ZIP archive, 4 entries', '0x-prefixed');
assert.equal(inspect(EXAMPLE.match(/.{2}/g).join(':')).headline, 'ZIP archive, 4 entries', 'colon-separated');

// ---------- Refusals beyond the catalog cases.
assert.equal(failure('   \n '),
  "Paste a ZIP archive's hex bytes: an entry header starts with 50 4b 03 04 and the index ends with 50 4b 05 06.");
assert.equal(failure('50 4b 0'), 'The hex digits must come in pairs; "0" has an odd count.');
assert.equal(failure('504b0304'), 'An end-of-central-directory record needs 22 bytes; 4 were given.');
assert.equal(C.MAX_HEX_BYTES, 1048576, 'hex ceiling');
assert.equal(C.FILE_LIMIT, 67108864, 'file read ceiling');
assert.ok(failure(vectors.example.slice(0, 400)).includes('No end-of-central-directory record (50 4b 05 06)'));

// ---------- Catalog replay.
const lookup = (report, key) => {
  if (key === 'entryNames') return report.entryNames;
  if (key === 'methods') return report.entries.map((entry) => entry.methodName);
  if (key === 'firstFlags') return report.entries[0].flags;
  if (key === 'firstCrc') return report.entries[0].crc;
  if (key === 'warningCount') return report.warnings.length;
  if (key === 'noteCount') return report.notes.length;
  return report[key];
};
const counts = { golden: 0, boundary: 0, validation: 0 };
for (const testCase of record.testCases) {
  counts[testCase.kind] += 1;
  if (testCase.kind === 'validation') {
    assert.equal(failure(testCase.input.text), testCase.expected.error, testCase.name + ': refusal text');
    continue;
  }
  const report = inspect(testCase.input.text);
  for (const [key, expected] of Object.entries(testCase.expected)) {
    const actual = lookup(report, key);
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

// ---------- Page contract and catalog metadata.
assert.equal(record.category, 'Encoding', 'category');
assert.equal(record.subcategory, 'Analysis & validation', 'subcategory');
assert.equal(record.listed, true, 'listed');
assert.equal(record.risk, 'low', 'risk');
assert.equal(record.maturity, 'draft', 'maturity');
assert.equal(record.reviewedAt, null, 'unreviewed');
assert.equal(record.added, '2026-12-15T17:58:00Z', 'added date');
assert.equal(record.sources.length, 1, 'one citation');
assert.equal(record.sources[0].url, 'https://pkware.cachefly.net/webdocs/casestudies/APPNOTE.TXT', 'APPNOTE is cited');
assert.match(record.sources[0].title, /APPNOTE\.TXT/, 'citation names the specification');
assert.ok(record.method.length > 900, 'method text');
assert.ok(record.description.length > 150, 'description');
assert.equal(record.aliases.length, new Set(record.aliases.map((alias) => alias.toLowerCase())).size, 'aliases are distinct');
for (const tag of ['encoding', 'file-format', 'zip', 'archive', 'binary', 'analysis-validation']) {
  assert.ok(record.tags.includes(tag), 'tag: ' + tag);
}
assert.equal(html.includes('id="zip-form"'), true, 'the form has an id');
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
assert.equal(catalog.tools.length, 3045, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2783, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Encoding').length, 79, 'Encoding count');

console.log(`${slug}: ${record.testCases.length} catalog cases, ${Object.keys(vectors.fixtures).length} zipfile fixtures, `
  + 'mutations, refusals and page contract ok');
