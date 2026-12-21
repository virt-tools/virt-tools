/* PE header inspector: the MZ stub and e_lfanew, the COFF header, the optional
   header for both widths, the section table and its permissions, the data
   directories, objdump-derived fixtures, defects, catalog replay and the page. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'pe-header-inspector';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* pe-header-core:start */';
const endMarker = '/* pe-header-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(core), 'the core stays free of DOM access');
const C = vm.runInThisContext('(function(){\n' + core + '\nreturn PeHeaderCore;\n})')();

const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record exists');
const vectors = JSON.parse(fs.readFileSync(path.join(root, 'tests/fixtures/pe_header_vectors.json'), 'utf8'));

const plain = (value) => JSON.parse(JSON.stringify(value));
const inspect = (text) => plain(C.inspect(text));
const failure = (text) => {
  try { inspect(text); } catch (error) { return error.message; }
  return null;
};
const warnings = (report) => report.warnings.join(' | ');
const notes = (report) => report.notes.join(' | ');

// ---------- The file the page ships as its example.
const exampleMatch = html.match(/var EXAMPLE = "([0-9a-f]+)"/);
assert.ok(exampleMatch, 'the page ships an example');
const EXAMPLE = exampleMatch[1];
assert.equal(EXAMPLE, vectors.example, 'example bytes');
const sample = inspect(EXAMPLE);
assert.equal(sample.byteCount, 2048, 'example byte count');
assert.equal(sample.headline, 'PE32+ console executable', 'example headline');
assert.equal(sample.subline, 'AMD64, 3 sections, image base 0x0000000140000000, entry 0x00001000', 'example subline');
assert.equal(sample.lfanew, 0x80, 'e_lfanew');
assert.equal(sample.magic, 0x20b, 'PE32+ magic');
assert.equal(sample.bits, 64, '64-bit width');
assert.equal(sample.machine, 0x8664, 'AMD64 machine');
assert.equal(sample.machineName, 'AMD64', 'machine name');
assert.equal(sample.sectionCount, 3, 'three sections');
assert.equal(sample.optionalSize, 240, 'PE32+ optional header size');
assert.equal(sample.linker, '14.29', 'linker version');
assert.equal(sample.stampText, '2024-05-31 15:45:36 UTC', 'build time');
assert.equal(sample.entry.hex, '0x00001000', 'entry point');
assert.equal(sample.entrySection, '.text', 'entry section');
assert.equal(sample.imageBase.hex, '0x0000000140000000', 'image base');
assert.equal(sample.sectionAlignment, 0x1000, 'section alignment');
assert.equal(sample.fileAlignment, 0x200, 'file alignment');
assert.equal(sample.sizeOfImage, 0x4000, 'size of image');
assert.equal(sample.sizeOfHeaders, 0x200, 'size of headers');
assert.equal(sample.subsystem, 3, 'console subsystem');
assert.equal(sample.subsystemName, 'Windows console', 'subsystem name');
assert.equal(sample.dllCharacteristics, 0x8160, 'DLL characteristics');
assert.equal(sample.dllCharacteristicsText, 'HIGH_ENTROPY_VA+DYNAMIC_BASE+NX_COMPAT+TERMINAL_SERVER_AWARE', 'DLL flags');
assert.equal(sample.characteristicsText, 'EXECUTABLE_IMAGE+LARGE_ADDRESS_AWARE', 'characteristics');
assert.equal(sample.rvaCount, 16, 'declared directories');
assert.deepEqual(sample.sections.map((section) => section.name), ['.text', '.rdata', '.data'], 'section names');
assert.deepEqual(sample.sections.map((section) => section.permission), ['R-X', 'R--', 'RW-'], 'section permissions');
assert.deepEqual(sample.sections.map((section) => section.kindText), ['code', 'data', 'data'], 'section kinds');
assert.equal(sample.sections[0].virtualAddress, 0x1000, 'text RVA');
assert.equal(sample.sections[0].rawPointer, 0x200, 'text file offset');
assert.equal(sample.sections[2].flagsText, 'CNT_INITIALIZED_DATA+MEM_READ+MEM_WRITE', 'writable data flags');
assert.deepEqual(sample.directories.map((entry) => entry.name),
  ['Import', 'Base relocation', 'Debug', 'Import address table'], 'data directories');
assert.equal(sample.directories[0].rva, '0x00002000', 'import directory RVA');
assert.equal(sample.directories[0].size, 0x28, 'import directory size');
assert.equal(sample.warnings.length, 0, 'the example is clean');
assert.deepEqual(sample.notes, ['CheckSum is 0, so the image carries no checksum.'], 'the example notes the missing checksum');
assert.equal(sample.rows.find((row) => row[0] === 'Entry point')[1], '0x00001000 (.text)', 'entry row');

// ---------- BFD's objdump read the same bytes; every field it prints must agree.
function objdumpFields(text) {
  assert.ok(text, 'objdump output is stored for this fixture');
  const field = (name) => {
    const match = text.match(new RegExp('^' + name + '\\t+([0-9a-f]+)', 'm'));
    return match ? parseInt(match[1], 16) : null;
  };
  const sections = [];
  const sectionLines = text.split('\n');
  const sectionStart = sectionLines.findIndex((line) => /^Sections:/.test(line));
  assert.ok(sectionStart >= 0, 'objdump lists sections');
  for (const line of sectionLines.slice(sectionStart)) {
    const match = line.match(/^\s+(\d{1,3})\s+(\S+)\s+([0-9a-f]{8,16})\s+([0-9a-f]{8,16})\s+([0-9a-f]{8,16})\s+([0-9a-f]{6,8})/);
    if (match && !/^0\d/.test(match[1])) {
      sections.push({
        index: Number(match[1]),
        name: match[2],
        size: parseInt(match[3], 16),
        vma: parseInt(match[4], 16),
        fileOffset: parseInt(match[6], 16)
      });
    }
    if (/^(SYMBOL TABLE|The Data Directory|The Function Table)/.test(line)) break;
  }
  const directories = [];
  for (const line of sectionLines) {
    const match = line.match(/^Entry ([0-9a-f]) ([0-9a-f]{8,16}) ([0-9a-f]{8,16})/);
    if (match) {
      directories.push({ index: parseInt(match[1], 16), rva: parseInt(match[2], 16), size: parseInt(match[3], 16) });
    }
  }
  const format = text.match(/file format (pei-[a-z0-9-]+)/)[1];
  const decimal = (name) => {
    const match = text.match(new RegExp('^' + name + '\\t+(\\d+)', 'm'));
    return match ? parseInt(match[1], 10) : null;
  };
  return {
    format,
    magic: field('Magic'),
    linkerMajor: decimal('MajorLinkerVersion'),
    linkerMinor: decimal('MinorLinkerVersion'),
    entry: field('AddressOfEntryPoint'),
    imageBase: field('ImageBase'),
    sectionAlignment: field('SectionAlignment'),
    fileAlignment: field('FileAlignment'),
    sizeOfImage: field('SizeOfImage'),
    sizeOfHeaders: field('SizeOfHeaders'),
    checksum: field('CheckSum'),
    subsystem: field('Subsystem'),
    dllCharacteristics: field('DllCharacteristics'),
    rvaCount: field('NumberOfRvaAndSizes'),
    sections,
    directories
  };
}

const REFUSED = new Set(['shortOpt']);
// BFD normalises the fields these fixtures deliberately break, so their
// reading is asserted through the warnings instead of the objdump oracle.
const ORACLE_SKIP = new Set(['badFileAlign', 'unalignedRaw', 'overlapRaw', 'rvaCount20']);
for (const [name, fixture] of Object.entries(vectors.fixtures)) {
  if (REFUSED.has(name)) {
    assert.ok(failure(fixture.hex), name + ': refused');
    continue;
  }
  if (ORACLE_SKIP.has(name)) {
    assert.ok(inspect(fixture.hex).sections.length > 0, name + ': the section table is read');
    continue;
  }
  const report = inspect(fixture.hex);
  const ref = objdumpFields(fixture.objdump);
  assert.equal(report.byteCount, fixture.bytes, name + ': byte count');
  assert.equal(ref.format, report.bits === 64 ? 'pei-x86-64' : 'pei-i386', name + ': objdump target');
  assert.equal(report.magic, ref.magic, name + ': magic');
  assert.equal(Number(report.linker.split('.')[0]), ref.linkerMajor, name + ': linker major');
  assert.equal(Number(report.linker.split('.')[1]), ref.linkerMinor, name + ': linker minor');
  assert.equal(report.entry.n, ref.entry, name + ': entry point');
  assert.equal(report.imageBase.n, ref.imageBase, name + ': image base');
  assert.equal(report.sectionAlignment, ref.sectionAlignment, name + ': section alignment');
  assert.equal(report.fileAlignment, ref.fileAlignment, name + ': file alignment');
  assert.equal(report.sizeOfImage, ref.sizeOfImage, name + ': size of image');
  assert.equal(report.sizeOfHeaders, ref.sizeOfHeaders, name + ': size of headers');
  assert.equal(report.checksum, ref.checksum, name + ': checksum');
  assert.equal(report.subsystem, ref.subsystem, name + ': subsystem');
  assert.equal(report.dllCharacteristics, ref.dllCharacteristics, name + ': DLL characteristics');
  assert.equal(report.rvaCount, ref.rvaCount, name + ': RVA count');
  assert.equal(report.sections.length, ref.sections.length, name + ': section count');
  ref.sections.forEach((section, index) => {
    const got = report.sections[index];
    const label = name + ': section ' + index;
    assert.equal(got.name, section.name, label + ' name');
    assert.equal(got.virtualSize, section.size, label + ' virtual size');
    assert.equal(report.imageBase.n + got.virtualAddress, section.vma, label + ' virtual address');
    assert.equal(got.rawPointer, section.fileOffset, label + ' file offset');
  });
  const refDirectories = ref.directories.filter((entry) => entry.rva || entry.size);
  assert.deepEqual(report.directories.map((entry) => entry.index), refDirectories.map((entry) => entry.index),
    name + ': directory indices');
  refDirectories.forEach((entry, index) => {
    assert.equal(parseInt(report.directories[index].rva, 16), entry.rva, name + ': directory ' + entry.index + ' RVA');
    assert.equal(report.directories[index].size, entry.size, name + ': directory ' + entry.index + ' size');
  });
}

// ---------- The shapes the page distinguishes.
const dll = inspect(vectors.fixtures.dll32.hex);
assert.equal(dll.headline, 'PE32 dynamic library', 'PE32 DLL headline');
assert.equal(dll.optionalSize, 224, 'PE32 optional header size');
assert.equal(dll.machineName, 'Intel 386', 'PE32 machine');
assert.equal(dll.imageBase.hex, '0x10000000', '32-bit image base');
assert.equal(dll.baseOfData, 0x2000, 'BaseOfData is read for PE32 only');
assert.equal(dll.characteristicsText, 'EXECUTABLE_IMAGE+32BIT_MACHINE+DLL', 'DLL characteristics');
assert.deepEqual(dll.directories.map((entry) => entry.name), ['Export', 'Import', 'Resource'], 'PE32 directories');

const driver = inspect(vectors.fixtures.driver64.hex);
assert.equal(driver.headline, 'PE32+ driver', 'native driver headline');
assert.equal(driver.subsystemName, 'native', 'native subsystem');

const empty = inspect(vectors.fixtures.noSections.hex);
assert.equal(empty.sectionCount, 0, 'no sections');
assert.equal(empty.sections.length, 0, 'no section rows');
assert.match(warnings(empty), /NumberOfSections is 0, so the image carries no sections/);
assert.equal(empty.rows.find((row) => row[0] === 'Data directories')[1], '16 declared, 0 with an address', 'no directories');

const tiny = inspect(vectors.fixtures.tiny64.hex);
assert.equal(tiny.headline, 'PE32+ console executable', 'one-section headline');
assert.equal(tiny.sections.length, 1, 'one section');
assert.equal(tiny.subline, 'AMD64, 1 section, image base 0x0000000140000000, entry 0x00001000', 'singular section');

// ---------- Defects, one per fixture.
assert.match(warnings(inspect(vectors.fixtures.entryInData.hex)), /AddressOfEntryPoint 0x00003000 lies in \.data, which is not executable/);
assert.match(warnings(inspect(vectors.fixtures.relocsStripped.hex)), /DYNAMIC_BASE asks for address randomisation, but RELOCS_STRIPPED/);
assert.match(warnings(inspect(vectors.fixtures.overlapRaw.hex)), /Sections \.text and \.data map overlapping raw bytes/);
assert.match(warnings(inspect(vectors.fixtures.unalignedRaw.hex)), /Section \.text starts at file offset 0x00000210, which is not a multiple of FileAlignment 0x00000200/);
assert.match(warnings(inspect(vectors.fixtures.unalignedVa.hex)), /Section \.text starts at RVA 0x00001010, which is not a multiple of SectionAlignment 0x00001000/);
assert.match(warnings(inspect(vectors.fixtures.badFileAlign.hex)), /FileAlignment is 0x00000300; it should be a power of two from 0x200 to 0x10000/);
assert.match(warnings(inspect(vectors.fixtures.rvaCount20.hex)), /NumberOfRvaAndSizes is 20; only the first 16 directories are defined/);

// Field-level mutations of the shipped example.
const patchByte = (offset, value) => {
  const buffer = Buffer.from(EXAMPLE, 'hex');
  buffer[offset] = value;
  return buffer.toString('hex');
};
const patchU16 = (offset, value) => {
  const buffer = Buffer.from(EXAMPLE, 'hex');
  buffer.writeUInt16LE(value, offset);
  return buffer.toString('hex');
};
const patchU32 = (offset, value) => {
  const buffer = Buffer.from(EXAMPLE, 'hex');
  buffer.writeUInt32LE(value, offset);
  return buffer.toString('hex');
};
const OPT = 0x98;
assert.match(warnings(inspect(patchU32(OPT + 32, 0x1234))), /SectionAlignment is 0x00001234, which is not a power of two/);
assert.match(warnings(inspect(patchU32(OPT + 32, 0x400))), /SectionAlignment is below a page, so FileAlignment 0x00000200 should equal it/);
assert.match(warnings(inspect(patchU32(OPT + 36, 0x2000))), /FileAlignment 0x00002000 is above SectionAlignment 0x00001000/);
assert.match(warnings(inspect(patchU16(0x84 + 2, 97))), /NumberOfSections is 97; the Windows loader accepts at most 96/);
assert.match(warnings(inspect(patchU32(OPT + 60, 0x100))), /SizeOfHeaders is 0x00000100, below the end of the section table at 0x00000200/);
assert.match(notes(inspect(patchU32(OPT + 16, 0))), /AddressOfEntryPoint is 0, so the image states no entry point/);
assert.match(notes(inspect(patchU32(OPT + 16, 0x9000))), /AddressOfEntryPoint 0x00009000 lies outside every section/);
assert.equal(failure(patchByte(0x80, 0x4e)), 'The signature at byte 0x0080 reads 4e 45 00 00 (NE, a 16-bit new executable), not the PE signature 50 45 00 00 (PE\\0\\0).');

// A paste that stops inside the section table names the cut, not a defect.
const headerOnly = inspect(EXAMPLE.slice(0, 0x200 * 2));
assert.equal(headerOnly.sections.length, 3, 'three section headers fit the 512-byte header block');
assert.equal(headerOnly.warnings.length, 0, 'a header-only paste is not a defect, saw ' + warnings(headerOnly));
assert.match(notes(headerOnly), /runs to file offset/);
const cutTable = inspect(EXAMPLE.slice(0, 0x1b0 * 2));
assert.equal(cutTable.sections.length, 1, 'one full section header before the cut');
assert.match(notes(cutTable), /2 of 3 section headers lie outside the 432 bytes pasted/);

// Hex input forms.
assert.equal(inspect(EXAMPLE.replace(/(..)/g, '$1 ')).headline, 'PE32+ console executable', 'space-separated hex');
assert.equal(inspect(EXAMPLE.replace(/(.{64})/g, '$1\n')).headline, 'PE32+ console executable', 'line-wrapped hex');
assert.equal(inspect(EXAMPLE.match(/.{2}/g).join('0x')).headline, 'PE32+ console executable', '0x-prefixed bytes');
assert.equal(inspect(EXAMPLE.match(/.{2}/g).join(':')).headline, 'PE32+ console executable', 'colon-separated hex');
assert.equal(inspect(EXAMPLE.match(/.{2}/g).join(', ')).headline, 'PE32+ console executable', 'comma-separated hex');

// ---------- Refusals.
assert.equal(failure(''), 'Paste the bytes of a PE image as hexadecimal: the file starts with 4d 5a (MZ).');
assert.equal(failure('   \n  '), 'Paste the bytes of a PE image as hexadecimal: the file starts with 4d 5a (MZ).');
assert.equal(failure('hello'), '"hello" is not hexadecimal; paste the hex bytes only.');
assert.equal(failure('4d 5a 0'), 'The hex digits must come in pairs; "0" has an odd count.');
assert.equal(failure('4d 5a'), 'A DOS header needs 64 bytes; 2 were given.');
assert.equal(failure('00'.repeat(64)),
  'The first two bytes must be 4d 5a (MZ); they read 00 00.');
assert.equal(failure(EXAMPLE.slice(0, 256)), 'e_lfanew points at byte 0x0080, beyond the 128 bytes given; paste the whole image header.');
assert.equal(failure(patchU16(0x98, 0x107)), 'The optional header magic reads 0x0107, the ROM image magic, which carries no PE directories.');
assert.equal(failure(patchU16(0x98, 0x999)), 'The optional header magic reads 0x0999; only 0x10b (PE32) and 0x20b (PE32+) are defined.');
assert.equal(failure(vectors.fixtures.shortOpt.hex),
  'SizeOfOptionalHeader declares 224 bytes, but a PE32+ optional header is 240 bytes.');
assert.equal(C.MAX_BYTES, 4194304, 'byte ceiling');
assert.equal(C.FILE_LIMIT, 4194304, 'file read ceiling');

// ---------- Catalog replay.
const lookup = (report, key) => {
  if (key === 'entry' || key === 'imageBase') return report[key].hex;
  if (key === 'sections') return report.sections.map((section) => section.name);
  if (key === 'permissions') return report.sections.map((section) => section.permission);
  if (key === 'directories') return report.directories.map((entry) => entry.name);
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
assert.equal(record.added, '2026-12-15T18:05:00Z', 'added date');
assert.equal(record.sources.length, 1, 'one citation');
assert.equal(record.sources[0].url, 'https://learn.microsoft.com/en-us/windows/win32/debug/pe-format', 'the PE format document is cited');
assert.ok(record.method.length > 900, 'method text');
assert.ok(record.description.length > 150, 'description');
assert.equal(record.aliases.length, new Set(record.aliases.map((alias) => alias.toLowerCase())).size, 'aliases are distinct');
for (const tag of ['encoding', 'file-format', 'pe', 'windows', 'binary', 'analysis-validation']) {
  assert.ok(record.tags.includes(tag), 'tag: ' + tag);
}
assert.equal(html.includes('id="pe-form"'), true, 'the form has an id');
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
assert.equal(catalog.tools.length, 3136, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2874, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Encoding').length, 82, 'Encoding count');

console.log(`${slug}: ${record.testCases.length} catalog cases, ${Object.keys(vectors.fixtures).length} objdump fixtures, `
  + 'mutations, refusals and page contract ok');
