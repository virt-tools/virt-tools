/* ELF header inspector: the identification block, the class-dependent header,
   the program header table, the section header table, the extended numbering
   rules, readelf-derived fixtures, defects, catalog replay and the page. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'elf-header-inspector';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* elf-header-core:start */';
const endMarker = '/* elf-header-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(core), 'the core stays free of DOM access');
const C = vm.runInThisContext('(function(){\n' + core + '\nreturn ElfHeaderCore;\n})')();

const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record exists');
const vectors = JSON.parse(fs.readFileSync(path.join(root, 'tests/fixtures/elf_header_vectors.json'), 'utf8'));

const plain = (value) => JSON.parse(JSON.stringify(value));
const inspect = (text) => plain(C.inspect(text));
const failure = (text) => {
  try { inspect(text); } catch (error) { return error.message; }
  return null;
};
const warnings = (report) => report.warnings.join(' | ');
const notes = (report) => report.notes.join(' | ');
const toHex = (buffer) => buffer.toString('hex');

// ---------- The file the page ships as its example.
const exampleMatch = html.match(/var EXAMPLE = "([0-9a-f]+)"/);
assert.ok(exampleMatch, 'the page ships an example');
const EXAMPLE = exampleMatch[1];
assert.equal(EXAMPLE, vectors.example, 'example bytes');
assert.equal(toHex(Buffer.from(EXAMPLE, 'hex')), EXAMPLE, 'the example is whole bytes');

const sample = inspect(EXAMPLE);
assert.equal(sample.byteCount, 520, 'example byte count');
assert.equal(sample.class, 'ELF64', 'example class');
assert.equal(sample.bits, 64, 'example width');
assert.equal(sample.endian, 'little-endian', 'example byte order');
assert.equal(sample.type, 2, 'example type');
assert.equal(sample.machine, 62, 'example machine');
assert.equal(sample.version, 1, 'example header version');
assert.equal(sample.entry.hex, '0x00000000004000d0', 'example entry point');
assert.equal(sample.entry.n, 0x4000d0, 'entry point value');
assert.equal(sample.phoff.n, 64, 'program header offset');
assert.equal(sample.shoff.n, 264, 'section header offset');
assert.equal(sample.realPhnum, 2, 'two program headers');
assert.equal(sample.realShnum, 4, 'four sections');
assert.equal(sample.realShstrndx, 3, 'the string table is section 3');
assert.equal(sample.segmentCount, 2, 'two segments read');
assert.equal(sample.sectionCount, 4, 'four sections read');
assert.equal(sample.warningCount, 0, 'the example is clean');
assert.equal(sample.noteCount, 0, 'the example raises no note');
assert.equal(sample.headline, 'ELF64 executable', 'example headline');
assert.equal(sample.subline, 'AMD x86-64, little-endian, 1 loadable segment, 4 sections', 'example subline');

const load = sample.segments[0];
assert.equal(load.typeName, 'PT_LOAD', 'first segment is loadable');
assert.equal(load.flagsText, 'RX', 'loadable segment is readable and executable');
assert.equal(load.vaddr, '0x0000000000400000', 'load address');
assert.equal(load.filesz, 520, 'loadable file size');
assert.equal(load.memsz, 520, 'loadable memory size');
assert.equal(load.align, '0x0000000000001000', 'page alignment');

const interp = sample.segments[1];
assert.equal(interp.typeName, 'PT_INTERP', 'second segment is the interpreter');
assert.equal(interp.interp, '/lib64/ld-linux-x86-64.so.2', 'the interpreter path is read');
assert.equal(sample.interp, '/lib64/ld-linux-x86-64.so.2', 'the report carries the interpreter');

assert.deepEqual(sample.sections.map((section) => section.name), ['', '.interp', '.text', '.shstrtab'], 'section names');
assert.equal(sample.sections[2].typeName, 'PROGBITS', 'the text section type');
assert.equal(sample.sections[2].flagsText, 'AX', 'the text section is allocated and executable');
assert.equal(sample.sections[2].addr, '0x00000000004000d0', 'the text address');
assert.equal(sample.sections[2].offset, '0x00000000000000d0', 'the text file offset');
assert.equal(sample.sections[2].size, 12, 'the text size');
assert.equal(sample.sections[2].addralign, '0x0000000000000010', 'the text alignment');
assert.equal(sample.sections[3].flagsText, '-', 'the string table carries no flag');
assert.equal(sample.rows.find((row) => row[0] === 'Section name table')[1], 'section 3 (.shstrtab)', 'name table row');

// ---------- readelf agreed with every field of these fixtures (see docs in the
// catalog method): the header, each program header and each section header.
const FIXTURE_WARNINGS = { badshstrndx64: 1, badloads64: 2, noff64: 1 };
for (const [name, fixture] of Object.entries(vectors.fixtures)) {
  const report = inspect(fixture.hex);
  const ref = fixture.readelf;
  assert.equal(report.byteCount, fixture.bytes, name + ': byte count');
  assert.equal(report.class, ref.class, name + ': class');
  assert.equal(report.endian === 'big-endian', ref.bigEndian, name + ': byte order');
  assert.equal(report.type, { NONE: 0, REL: 1, EXEC: 2, DYN: 3, CORE: 4 }[ref.type], name + ': type');
  assert.equal(report.machine, ref.machine, name + ': machine');
  assert.equal(report.version, ref.version, name + ': version');
  assert.equal(report.entry.n, ref.entry, name + ': entry');
  assert.equal(report.phoff.n, ref.phoff, name + ': phoff');
  assert.equal(report.shoff.n, ref.shoff, name + ': shoff');
  assert.equal(report.flags, ref.flags, name + ': e_flags');
  assert.equal(report.ehsize, ref.ehsize, name + ': e_ehsize');
  assert.equal(report.phentsize, ref.phentsize, name + ': e_phentsize');
  assert.equal(report.phnum, ref.phnum, name + ': e_phnum');
  assert.equal(report.shentsize, ref.shentsize, name + ': e_shentsize');
  assert.equal(report.shnum, ref.shnum, name + ': e_shnum');
  assert.equal(report.shstrndx, ref.shstrndx, name + ': e_shstrndx');
  assert.equal(report.abiVersion, ref.abiVersion, name + ': ABI version');
  assert.equal(report.segments.length, ref.segments.length, name + ': segment count');
  ref.segments.forEach((segment, index) => {
    const got = report.segments[index];
    const label = name + ': segment ' + index;
    assert.equal(got.typeName, segment.type, label + ' type');
    assert.equal(parseInt(got.offset, 16), segment.offset, label + ' offset');
    assert.equal(parseInt(got.vaddr, 16), segment.vaddr, label + ' vaddr');
    assert.equal(parseInt(got.paddr, 16), segment.paddr, label + ' paddr');
    assert.equal(got.filesz, segment.filesz, label + ' filesz');
    assert.equal(got.memsz, segment.memsz, label + ' memsz');
    assert.equal(got.flags, segment.flags, label + ' flags');
    assert.equal(parseInt(got.align, 16), segment.align, label + ' align');
  });
  assert.equal(report.sections.length, ref.sections.length, name + ': section count');
  ref.sections.forEach((section, index) => {
    const got = report.sections[index];
    const label = name + ': section ' + index;
    assert.equal(got.name || '', section.name === '<no-strings>' ? '' : section.name, label + ' name');
    assert.equal(got.typeName, section.type, label + ' type');
    assert.equal(parseInt(got.addr, 16), section.addr, label + ' addr');
    assert.equal(parseInt(got.offset, 16), section.offset, label + ' offset');
    assert.equal(got.size, section.size, label + ' size');
    assert.equal(parseInt(got.entsize, 16), section.entsize, label + ' entsize');
    assert.equal(got.flags, section.flags, label + ' flags');
    assert.equal(got.link, section.link, label + ' link');
    assert.equal(got.info, section.info, label + ' info');
    assert.equal(parseInt(got.addralign, 16), section.align, label + ' align');
  });
  assert.equal(report.warningCount, FIXTURE_WARNINGS[name] || 0, name + ': warnings, saw ' + warnings(report));
}

// ---------- Extended numbering and the defects a header can carry.
const extended = inspect(vectors.fixtures.extended64.hex);
assert.equal(extended.phnum, 0xffff, 'the raw program-header count is PN_XNUM');
assert.equal(extended.realPhnum, 1, 'the real count comes from sh_info of section 0');
assert.equal(extended.shnum, 0, 'the raw section count is zero');
assert.equal(extended.realShnum, 3, 'the real count comes from sh_size of section 0');
assert.equal(extended.shstrndx, 0xffff, 'the raw index is SHN_XINDEX');
assert.equal(extended.realShstrndx, 2, 'the real index comes from sh_link of section 0');
assert.deepEqual(extended.extended, ['e_phnum', 'e_shnum', 'e_shstrndx'], 'all three extensions are reported');
assert.match(notes(extended), /extended numbering rules/);

const noSections = inspect(vectors.fixtures.nosections64.hex);
assert.equal(noSections.sectionCount, 0, 'no sections without a section table');
assert.match(notes(noSections), /no section header table/);
assert.equal(noSections.rows.find((row) => row[0] === 'Section headers')[1], 'none', 'no section row');

const badIndex = inspect(vectors.fixtures.badshstrndx64.hex);
assert.match(warnings(badIndex), /e_shstrndx points at section 7, which is outside the section header table/);
assert.equal(badIndex.sections[1].name, null, 'no names are invented');

const badLoads = inspect(vectors.fixtures.badloads64.hex);
assert.match(warnings(badLoads), /p_filesz 400 above p_memsz 100/);
assert.match(warnings(badLoads), /PT_LOAD segments are out of order/);

const noTable = inspect(vectors.fixtures.noff64.hex);
assert.match(warnings(noTable), /The section count is 3 but e_shoff is 0/);

const headerOnly = inspect(EXAMPLE.slice(0, 128));
assert.equal(headerOnly.segmentCount, 0, 'no segments without the table');
assert.equal(headerOnly.sectionCount, 0, 'no sections without the table');
assert.equal(headerOnly.warningCount, 0, 'a short paste is not a defect');
assert.match(notes(headerOnly), /The program header table starts at byte 0x0000000000000040, beyond the 64 bytes pasted/);
assert.match(notes(headerOnly), /The section header table starts at byte 0x0000000000000108, beyond the 64 bytes pasted/);

const midTable = inspect(EXAMPLE.slice(0, 296));
assert.equal(midTable.segmentCount, 1, 'the complete program header is read');
assert.equal(midTable.outsideSegments, 1, 'the cut one is counted');
assert.match(notes(midTable), /1 of 2 program headers lie outside the pasted bytes/);

// Field-level mutations, all applied to the shipped example.
const patchByte = (hex, offset, value) => {
  const buffer = Buffer.from(hex, 'hex');
  buffer[offset] = value;
  return toHex(buffer);
};
const patchU16 = (hex, offset, value) => {
  const buffer = Buffer.from(hex, 'hex');
  buffer.writeUInt16LE(value, offset);
  return toHex(buffer);
};
const patchU32 = (hex, offset, value) => {
  const buffer = Buffer.from(hex, 'hex');
  buffer.writeUInt32LE(value, offset);
  return toHex(buffer);
};
const patchU64 = (hex, offset, value) => {
  const buffer = Buffer.from(hex, 'hex');
  buffer.writeBigUInt64LE(BigInt(value), offset);
  return toHex(buffer);
};

assert.match(warnings(inspect(patchU16(EXAMPLE, 52, 40))), /e_ehsize declares 40 bytes; an ELF64 header is 64 bytes/);
assert.match(warnings(inspect(patchU16(EXAMPLE, 54, 32))), /e_phentsize declares 32 bytes per program header; an ELF64 program header is 56 bytes/);
assert.match(warnings(inspect(patchU16(EXAMPLE, 58, 32))), /e_shentsize declares 32 bytes per section header; an ELF64 section header is 64 bytes/);
assert.match(warnings(inspect(patchU32(EXAMPLE, 20, 2))), /The header version e_version reads 2; the current ELF version is 1/);
assert.match(warnings(inspect(patchByte(EXAMPLE, 6, 0))), /EI_VERSION reads 0; the current ELF version is 1/);
assert.match(warnings(inspect(patchByte(EXAMPLE, 9, 0x41))), /The identification pad bytes \(EI_PAD, offsets 9 to 15\) must be zero; byte 9 reads 41/);
assert.match(warnings(inspect(patchU64(EXAMPLE, 32, 0))), /e_phnum is 2 but e_phoff is 0/);
assert.match(warnings(inspect(patchU16(EXAMPLE, 56, 0))), /e_phoff points at byte 0x0000000000000040 but e_phnum is 0/);
assert.match(warnings(inspect(patchU64(EXAMPLE, 64 + 48, 4099))), /Program header 0 declares p_align 0x0000000000001003, which is not a power of two/);

const shortTable = patchU64(EXAMPLE, 264 + 3 * 64 + 32, 1); // .shstrtab sh_size = 1
const shortNames = inspect(shortTable);
assert.match(warnings(shortNames), /Section 1 names byte 1 of a string table that is only 1 byte long/);
assert.equal(shortNames.sections[1].name, null, 'an out-of-range name is not read');

const cutInterp = inspect(patchU64(EXAMPLE, 64 + 56 + 32, 10)); // p_filesz of PT_INTERP
assert.equal(cutInterp.segments[1].interp, '/lib64/ld-', 'only the declared bytes are read');
assert.match(warnings(cutInterp), /The PT_INTERP string at byte .* is not NUL-terminated inside its segment/);

const noNameTable = inspect(patchU16(EXAMPLE, 62, 0));
assert.match(notes(noNameTable), /e_shstrndx is 0 \(SHN_UNDEF\), so the file carries no section name string table/);
assert.equal(noNameTable.sections.length, 4, 'the sections are still listed');
assert.equal(noNameTable.sections[1].name, null, 'without a table there are no names');

// A zero-length PT_INTERP string and an unknown machine still render.
const unknownMachine = inspect(patchU16(EXAMPLE, 18, 999));
assert.equal(unknownMachine.rows.find((row) => row[0] === 'Machine')[1], 'e_machine 999 (999) - unrecognised machine', 'unknown machine');

// ---------- Hex input forms.
assert.equal(inspect(EXAMPLE.replace(/(..)/g, '$1 ')).headline, 'ELF64 executable', 'space-separated hex');
assert.equal(inspect(EXAMPLE.replace(/(.{64})/g, '$1\n')).headline, 'ELF64 executable', 'line-wrapped hex');
assert.equal(inspect(EXAMPLE.match(/.{2}/g).join('0x')).headline, 'ELF64 executable', '0x-prefixed bytes');
assert.equal(inspect(EXAMPLE.match(/.{2}/g).join(':')).headline, 'ELF64 executable', 'colon-separated hex');
assert.equal(inspect(EXAMPLE.match(/.{2}/g).join(', ')).headline, 'ELF64 executable', 'comma-separated hex');

// ---------- Refusals.
assert.equal(failure(''), 'Paste the bytes of an ELF file as hexadecimal: the file starts with 7f 45 4c 46.');
assert.equal(failure('   \n  '), 'Paste the bytes of an ELF file as hexadecimal: the file starts with 7f 45 4c 46.');
assert.equal(failure('hello'), '"hello" is not hexadecimal; paste the hex bytes only.');
assert.equal(failure('7f 45 4c 46 02 0'), 'The hex digits must come in pairs; "0" has an odd count.');
assert.equal(failure('000102030405060708090a0b0c0d0e0f'), 'The first four bytes must be 7f 45 4c 46 (\\x7fELF); they read 00 01 02 03.');
assert.equal(failure('7f454c46000101000000000000000000'), 'EI_CLASS reads 0; only 1 (ELF32) and 2 (ELF64) are defined.');
assert.equal(failure('7f454c46020001000000000000000000'), 'EI_DATA reads 0; only 1 (little-endian) and 2 (big-endian) are defined.');
assert.equal(failure('7f454c46020101000000000000000000'), 'A 64-bit ELF header needs 64 bytes; 16 were given.');
assert.equal(failure(vectors.fixtures.rel32.hex.slice(0, 80)), 'A 32-bit ELF header needs 52 bytes; 40 were given.');
assert.equal(failure('7f'), 'An ELF identification block needs 16 bytes; 1 were given.');
assert.equal(C.MAX_BYTES, 4194304, 'byte ceiling');
assert.equal(C.FILE_LIMIT, 4194304, 'file read ceiling');

// ---------- Catalog replay.
const lookup = (report, key) => (key === 'entry' || key === 'phoff' || key === 'shoff' ? report[key].hex : report[key]);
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
assert.equal(record.added, '2026-12-13T09:55:00Z', 'added date');
assert.equal(record.sources.length, 1, 'one citation');
assert.equal(record.sources[0].url, 'https://man7.org/linux/man-pages/man5/elf.5.html', 'the ELF manual page is cited');
assert.ok(record.method.length > 900, 'method text');
assert.ok(record.description.length > 150, 'description');
assert.equal(record.aliases.length, new Set(record.aliases.map((alias) => alias.toLowerCase())).size, 'aliases are distinct');
for (const tag of ['encoding', 'file-format', 'elf', 'binary', 'analysis-validation']) {
  assert.ok(record.tags.includes(tag), 'tag: ' + tag);
}
assert.equal(html.includes('id="elf-form"'), true, 'the form has an id');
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
assert.equal(catalog.tools.length, 3134, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2872, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Encoding').length, 82, 'Encoding count');

console.log(`${slug}: ${record.testCases.length} catalog cases, ${Object.keys(vectors.fixtures).length} readelf fixtures, `
  + 'mutations, refusals and page contract ok');
