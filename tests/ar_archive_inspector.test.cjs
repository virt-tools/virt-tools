/* ar archive inspector: the global magic, the 60-byte member header, GNU long
   names and symbol indexes, the 64-bit /SYM64/ variant, BSD #1/ names, thin
   archives, Debian package detection, defects, the ar(1) oracle under
   tests/fixtures, every catalog case and the page contract. The synthetic
   builder below writes archives from the documented byte layout, not from the
   page's core. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'ar-archive-inspector';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* ar-archive-core:start */';
const endMarker = '/* ar-archive-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(core), 'the core stays free of DOM access');
const C = vm.runInThisContext('(function(){\n' + core + '\nreturn ArArchiveCore;\n})')();

const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record exists');
const vectors = JSON.parse(fs.readFileSync(path.join(root, 'tests/fixtures/ar_archive_vectors.json'), 'utf8'));

const plain = (value) => JSON.parse(JSON.stringify(value));
const inspect = (text) => plain(C.inspect(text));
const inspectBytes = (bytes) => plain(C.inspectBytes(bytes));
const failure = (text) => {
  try { inspect(text); } catch (error) { return error.message; }
  return null;
};
const hex = (buffer) => Buffer.from(buffer).toString('hex');
const bytes = (text) => Buffer.from(text, 'hex');

// ---------- An independent writer, built from the documented 60-byte layout.
function field(text, width) {
  const raw = Buffer.from(text, 'ascii');
  assert.ok(raw.length <= width, 'field too wide: ' + text);
  return Buffer.concat([raw, Buffer.alloc(width - raw.length, 0x20)]);
}
function header(nameField, size, options = {}) {
  return Buffer.concat([
    field(nameField, 16),
    field(String(options.date == null ? 0 : options.date), 12),
    field(String(options.uid == null ? 0 : options.uid), 6),
    field(String(options.gid == null ? 0 : options.gid), 6),
    field(options.mode == null ? '644' : options.mode, 8),
    field(String(size), 10),
    options.trailer || Buffer.from([0x60, 0x0a])
  ]);
}
function member(nameField, data, options = {}) {
  const payload = Buffer.from(data);
  const size = options.declared == null ? payload.length : options.declared;
  const parts = [header(nameField, size, options), payload];
  if (options.pad !== false && payload.length % 2 === 1) parts.push(Buffer.from([0x0a]));
  return Buffer.concat(parts);
}
function gnu(...parts) {
  return Buffer.concat([Buffer.from('!<arch>\n', 'ascii'), ...parts]);
}
function thin(...parts) {
  return Buffer.concat([Buffer.from('!<thin>\n', 'ascii'), ...parts]);
}
function symtab(names, offsets, width = 4) {
  const head = Buffer.alloc(width * (1 + offsets.length));
  head.writeUInt32BE(names.length, 0);
  if (width === 4) {
    offsets.forEach((value, index) => head.writeUInt32BE(value, 4 + index * 4));
  } else {
    offsets.forEach((value) => {
      head.writeUInt32BE(0, 8 + offsets.indexOf(value) * 8);
      head.writeUInt32BE(value >>> 0, 12 + offsets.indexOf(value) * 8);
    });
  }
  return Buffer.concat([head, ...names.map((name) => Buffer.from(name + '\0', 'utf8'))]);
}

// ---------- The example the page ships.
const exampleMatch = html.match(/var EXAMPLE = "([0-9a-f]+)"/);
assert.ok(exampleMatch, 'the page ships an example');
assert.equal(exampleMatch[1], vectors.example, 'example hex matches the fixture');
const sample = inspect(exampleMatch[1]);
assert.equal(sample.byteCount, 318, 'example size');
assert.equal(sample.thin, false, 'not thin');
assert.equal(sample.magicText, '!<arch>', 'magic text');
assert.equal(sample.layout, 'gnu', 'GNU layout');
assert.equal(sample.layoutText, 'SVR4/GNU (System V)', 'layout text');
assert.equal(sample.headline, 'Static library', 'example headline');
assert.equal(sample.subline, '2 members and 2 special members \u00b7 1 symbol \u00b7 318 bytes', 'example subline');
assert.equal(sample.memberCount, 2, 'two members');
assert.equal(sample.specialCount, 2, 'two specials');
assert.equal(sample.longNameCount, 1, 'one long name');
assert.equal(sample.longNameBytes, 22, 'long-name table bytes');
assert.equal(sample.symbolMode, 'symbols', 'symbol mode');
assert.equal(sample.symbolCount, 1, 'one symbol');
assert.equal(sample.symbols[0].name, 'greet', 'symbol name');
assert.equal(sample.symbols[0].offset, 164, 'symbol target offset');
assert.equal(sample.symbols[0].member, 'obj.o', 'symbol maps to the member');
assert.equal(sample.members[0].name, 'obj.o', 'first member');
assert.equal(sample.members[0].kind, 'elf-object', 'ELF relocatable');
assert.equal(sample.members[0].kindText, 'ELF relocatable object (64-bit)', 'ELF kind text');
assert.equal(sample.members[0].size, 20, 'fake ELF size');
assert.equal(sample.members[0].modeText, '0644 (rw-r--r--)', 'mode text');
assert.equal(sample.members[0].mtimeText, '2023-11-14 22:13:20 UTC', 'timestamp text');
assert.equal(sample.members[0].offset, 164, 'first member header offset');
assert.equal(sample.members[0].uid, 1000, 'uid');
assert.equal(sample.members[0].gid, 1000, 'gid');
assert.equal(sample.members[1].name, 'greeting_message.txt', 'long member name');
assert.equal(sample.members[1].nameKind, 'long', 'resolved through //');
assert.equal(sample.members[1].kind, 'text', 'second member is text');
assert.equal(sample.members[1].offset, 244, 'second member header offset');
assert.equal(sample.members[1].sizeText, '13 bytes', 'size text');
assert.equal(sample.specials[0].kind, 'symbols', 'first special is the symbol index');
assert.equal(sample.specials[0].offset, 8, 'symbol index offset');
assert.equal(sample.specials[0].size, 14, 'symbol index size');
assert.equal(sample.specials[1].kind, 'longnames', 'second special is the long-name table');
assert.equal(sample.errors.length, 0, 'example has no errors');
assert.equal(sample.warnings.length, 0, 'example has no warnings');
assert.equal(sample.notes.length, 0, 'example has no notes');
assert.equal(sample.valid, true, 'example is valid');
assert.equal(sample.errorCount, 0, 'error count');
assert.equal(sample.warningCount, 0, 'warning count');
assert.deepEqual(sample.rows[0], ['Format', 'SVR4/GNU (System V)'], 'format row');
assert.deepEqual(sample.rows[1], ['Members', '2'], 'members row');
assert.deepEqual(sample.rows[3], ['Symbol index', '1 symbol, 32-bit offsets'], 'symbol row');
assert.deepEqual(sample.rows[4], ['Long-name table', '1 entry, 22 bytes'], 'long-name row');
assert.equal(inspectBytes(Uint8Array.from(C.parseHex(vectors.example))).headline, 'Static library', 'inspectBytes agrees');
assert.equal(C.MAX_BYTES, 1048576, 'byte ceiling');
assert.equal(C.FILE_LIMIT, 1048576, 'file read ceiling');

// ---------- The GNU ar 2.44 oracle: every fixture compared with ar t / ar tv.
const AR_TV = /^(\S+)\s+(\d+)\/(\d+)\s+(\d+)\s+([A-Z][a-z]{2} +\d+ \d\d:\d\d \d{4})\s+(.*)$/;
const expectations = {
  'basic.a': { headline: 'ar archive', layout: 'gnu', thin: false, names: ['a.txt', 'b.txt', 'odd.bin', 'empty.txt'] },
  'symbols.a': { headline: 'Static library', layout: 'gnu', thin: false, names: ['obj.o', 'a.txt'] },
  'names.a': { headline: 'ar archive', layout: 'gnu', thin: false,
    names: ['fifteen_chars.a', 'sixteen_chars.ab', 'longfilename_abcdef.txt', 'sp ace name.txt'] },
  'thin.a': { headline: 'Thin archive', layout: 'gnu', thin: true, names: ['obj.o', 'a.txt', 'longfilename_abcdef.txt'] },
  'bsd.a': { headline: 'ar archive', layout: 'bsd', thin: false, names: ['short.o', 'A fairly long member name.o'] },
  'sample.deb': { headline: 'Debian package', layout: 'gnu', thin: false, names: ['debian-binary', 'control.tar.xz', 'data.tar.xz'] }
};
for (const [file, expected] of Object.entries(expectations)) {
  const fixture = vectors.fixtures[file];
  const report = inspect(fixture.hex);
  assert.equal(report.headline, expected.headline, file + ': headline');
  assert.equal(report.layout, expected.layout, file + ': layout');
  assert.equal(report.thin, expected.thin, file + ': thin');
  assert.equal(report.valid, true, file + ': valid');
  assert.equal(report.errors.length, 0, file + ': no errors');
  assert.equal(report.warnings.length, 0, file + ': no warnings');
  assert.equal(report.memberCount, fixture.ar_t.length, file + ': member count matches ar t');
  const names = report.members.map((item) => item.name);
  assert.equal(names.join('|'), expected.names.join('|'), file + ': member names');
  const oracle = fixture.ar_tv.map((line) => {
    const match = AR_TV.exec(line);
    assert.ok(match, file + ': ar tv line parses: ' + line);
    return match;
  });
  assert.equal(oracle.length, report.members.length, file + ': ar tv line count');
  for (let index = 0; index < oracle.length; index += 1) {
    const [, mode, uid, gid, size, , nameText] = oracle[index];
    const item = report.members[index];
    assert.equal(item.size, Number(size), file + ': size ' + nameText);
    assert.equal(item.modeText.slice(item.modeText.indexOf('(') + 1, -1), mode, file + ': mode ' + nameText);
    assert.equal(item.uid, Number(uid), file + ': uid ' + nameText);
    assert.equal(item.gid, Number(gid), file + ': gid ' + nameText);
    if (file !== 'names.a' || index < 3) {
      assert.equal(item.name, nameText, file + ': ar tv name ' + index);
    }
    assert.equal(item.offset % 2, 0, file + ': header at an even offset');
  }
}
// The GNU ar t output truncates the spaced name at "sp"; the header holds the full name.
assert.equal(vectors.fixtures['names.a'].ar_t[3], 'sp', 'ar t truncates the spaced name');
const namesReport = inspect(vectors.fixtures['names.a'].hex);
assert.equal(namesReport.members[3].rawName, 'sp ace name.txt/', '16-byte name field holds the spaced name with a slash');
assert.equal(namesReport.members[3].nameKind, 'short', 'the spaced name fits the name field');
assert.equal(namesReport.longNameCount, 2, 'two // entries');
assert.equal(namesReport.members[1].nameKind, 'long', 'the 16-character name needs //');
assert.equal(namesReport.members[1].name, 'sixteen_chars.ab', '16-character name resolved');

const symbolReport = inspect(vectors.fixtures['symbols.a'].hex);
assert.equal(symbolReport.symbolMode, 'symbols');
assert.equal(symbolReport.symbolCount, 2);
assert.deepEqual(symbolReport.symbols.map((item) => item.name), ['foo', 'bar'], 'symbols match nm order');
assert.deepEqual(symbolReport.symbols.map((item) => item.member), ['obj.o', 'obj.o'], 'both symbols map to obj.o');
assert.equal(symbolReport.members[0].kind, 'elf-object', 'real ELF object recognised');
assert.equal(symbolReport.members[0].size, 1296, 'real ELF object size');

const thinReport = inspect(vectors.fixtures['thin.a'].hex);
assert.deepEqual(thinReport.members.map((item) => item.kind), ['external', 'external', 'external'], 'thin members are external');
assert.deepEqual(thinReport.members.map((item) => item.stored), [false, false, false], 'thin members carry no data');
assert.deepEqual(thinReport.members.map((item) => item.offset), [188, 248, 308], 'thin header offsets');
assert.deepEqual(thinReport.symbols.map((item) => item.member), ['obj.o', 'obj.o'], 'thin symbols resolve');
assert.equal(thinReport.longNameCount, 3, 'thin // holds all three names');
assert.equal(thinReport.longNameBytes, 40, 'thin // byte count');

const bsdReport = inspect(vectors.fixtures['bsd.a'].hex);
assert.equal(bsdReport.layoutText, 'BSD extended names', 'BSD layout text');
assert.equal(bsdReport.members[0].rawName, 'short.o', 'BSD direct name');
assert.equal(bsdReport.members[0].nameKind, 'direct', 'BSD direct name kind');
assert.equal(bsdReport.members[1].rawName, '#1/27', 'BSD extended name field');
assert.equal(bsdReport.members[1].nameKind, 'bsd', 'BSD extended name kind');
assert.deepEqual(bsdReport.members.map((item) => item.modeText), ['100644 (rw-r--r--)', '100600 (rw-------)'], 'BSD modes');
assert.deepEqual(bsdReport.members.map((item) => item.size), [5, 3], 'BSD content sizes exclude the name');

const debReport = inspect(vectors.fixtures['sample.deb'].hex);
assert.deepEqual(debReport.members.map((item) => item.kind), ['text', 'xz', 'xz'], 'Debian member kinds');
assert.equal(debReport.specialCount, 0, 'a .deb has no special members');
assert.equal(debReport.symbolMode, null, 'a .deb has no symbol index');

// ---------- Synthetic archives, written from the layout by this test.
{
  const odd = gnu(member('odd.bin/', Buffer.from([0, 1, 2])), member('even.txt/', Buffer.from('abcd')));
  const report = inspect(hex(odd));
  assert.equal(report.valid, true);
  assert.deepEqual(report.members.map((item) => item.offset), [8, 72], 'padded member offsets');
  assert.deepEqual(report.members.map((item) => item.size), [3, 4], 'sizes exclude the pad');
  assert.deepEqual(report.members.map((item) => item.kind), ['binary', 'text'], 'content sniffing');
  assert.deepEqual(report.warnings, [], 'pad byte 0x0a accepted');
  assert.equal(odd.length, 8 + 60 + 3 + 1 + 60 + 4, 'archive length');
}
{
  const long = gnu(
    member('//', Buffer.from('sixteen_chars.ab/\nlongfilename_abcdef.txt/\n')),
    member('fifteen_chars.a/', Buffer.from('15')),
    member('/0', Buffer.from('16')),
    member('/18', Buffer.from('long'))
  );
  const report = inspect(hex(long));
  assert.deepEqual(report.members.map((item) => item.name), ['fifteen_chars.a', 'sixteen_chars.ab', 'longfilename_abcdef.txt']);
  assert.deepEqual(report.members.map((item) => item.nameKind), ['short', 'long', 'long'], 'name kinds');
  assert.equal(report.longNameCount, 2, '// entries');
  assert.equal(report.longNameBytes, 43, '// bytes');
  assert.deepEqual(report.members.map((item) => item.offset), [112, 174, 236], 'offsets after the 43-byte table plus pad');
  assert.deepEqual(report.warnings, [], 'an exact /-newline table needs no warning');
}
{
  const wide = Buffer.concat([Buffer.alloc(8, 0), Buffer.alloc(8, 0), Buffer.from('wide\0', 'ascii')]);
  wide.writeUInt32BE(1, 4);      // 64-bit count = 1
  wide.writeUInt32BE(90, 12);    // 64-bit offset = 90
  assert.equal(wide.length, 21, '64-bit symbol table length');
  const archive = gnu(member('/SYM64/', wide), member('wide.o/', Buffer.from('abcd')));
  const report = inspect(hex(archive));
  assert.equal(report.symbolMode, 'sym64');
  assert.equal(report.symbolCount, 1);
  assert.deepEqual(report.symbols.map((item) => item.name), ['wide']);
  assert.deepEqual(report.symbols.map((item) => item.offset), [90]);
  assert.deepEqual(report.symbols.map((item) => item.member), ['wide.o']);
  assert.deepEqual(report.rows[3], ['Symbol index', '1 symbol, 64-bit offsets']);
  assert.equal(report.headline, 'Static library');
}
{
  const table = Buffer.from('alpha.o/\nbeta.txt/\n');
  const archive = thin(
    member('//', table),
    header('/0', 100),
    header('/9', 5)
  );
  const report = inspect(hex(archive));
  assert.equal(report.thin, true);
  assert.equal(report.headline, 'Thin archive');
  assert.deepEqual(report.members.map((item) => item.name), ['alpha.o', 'beta.txt']);
  assert.deepEqual(report.members.map((item) => item.size), [100, 5]);
  assert.deepEqual(report.members.map((item) => item.offset), [88, 148], 'thin headers follow the padded table directly');
  assert.deepEqual(report.members.map((item) => item.kind), ['external', 'external']);
  assert.equal(report.valid, true);
}
{
  const bsd = Buffer.concat([
    Buffer.from('!<arch>\n', 'ascii'),
    header('#1/10', 17, { date: 1700000000, uid: 501, gid: 20, mode: '100644' }),
    Buffer.from('name.txt\0\0payload', 'ascii'),
    Buffer.from([0x0a])
  ]);
  const report = inspect(hex(bsd));
  assert.equal(report.layout, 'bsd');
  assert.equal(report.members[0].name, 'name.txt', 'NUL-padded BSD name trimmed');
  assert.equal(report.members[0].rawName, '#1/10');
  assert.equal(report.members[0].nameKind, 'bsd');
  assert.equal(report.members[0].size, 7, 'content size excludes the 10-byte name area');
  assert.equal(report.members[0].kind, 'text');
  assert.deepEqual(report.rows[0], ['Format', 'BSD extended names']);
  assert.equal(report.valid, true);
}
{
  const archive = gnu(member('one.bin/', Buffer.from('x'), { mode: '4755' }),
    member('two.bin', Buffer.from('y'), { mode: '1777' }),
    member('late.txt', Buffer.from('z'), { date: 2147483647, mode: '2755' }));
  const report = inspect(hex(archive));
  assert.deepEqual(report.members.map((item) => item.modeText),
    ['4755 (rwsr-xr-x)', '1777 (rwxrwxrwt)', '2755 (rwxr-sr-x)'], 'special mode bits');
  assert.equal(report.members[2].mtimeText, '2038-01-19 03:14:07 UTC', '32-bit time limit');
  assert.equal(report.valid, true);
}
{
  const empty = Buffer.from('!<arch>\n', 'ascii');
  const report = inspect(hex(empty));
  assert.equal(report.headline, 'Empty archive');
  assert.equal(report.memberCount, 0);
  assert.deepEqual(report.notes, ['The archive holds no members.']);
  assert.equal(report.valid, true);
  assert.equal(report.subline, '0 members \u00b7 no symbol index \u00b7 8 bytes');
}
{
  const utf = Buffer.from('donn\u00e9es_longues.txt', 'utf8');
  const table = Buffer.concat([utf, Buffer.from('/\n', 'ascii')]);
  const archive = gnu(member('//', table), member('/0', Buffer.from('x')));
  const report = inspect(hex(archive));
  assert.equal(report.members[0].name, 'donn\u00e9es_longues.txt', 'UTF-8 long name');
  assert.equal(report.longNameBytes, utf.length + 2);
  assert.equal(report.valid, true);
}
{
  const dupe = gnu(member('dup.txt/', Buffer.from('a')), member('dup.txt/', Buffer.from('b')));
  const report = inspect(hex(dupe));
  assert.deepEqual(report.notes, ['The name "dup.txt" is used by 2 members.'], 'duplicate-name note');
  assert.equal(report.valid, true);
  assert.deepEqual(report.members.map((item) => item.offset), [8, 70], 'duplicate members both listed');
}
{
  const zero = gnu(member('/', Buffer.from([0, 0, 0, 0])), member('one.txt/', Buffer.from('x')));
  const report = inspect(hex(zero));
  assert.equal(report.symbolMode, 'symbols');
  assert.equal(report.symbolCount, 0);
  assert.deepEqual(report.symbols, []);
  assert.equal(report.headline, 'Static library');
  assert.equal(report.valid, true);
  assert.deepEqual(report.warnings, []);
}

// ---------- Defects and their exact wording.
{
  const badTrailer = Buffer.concat([
    Buffer.from('!<arch>\n', 'ascii'),
    header('ok.txt/', 2, { trailer: Buffer.from([0x60, 0x21]) }),
    Buffer.from('hi', 'ascii')
  ]);
  const report = inspect(hex(badTrailer));
  assert.equal(report.valid, false);
  assert.equal(report.errorCount, 1);
  assert.deepEqual(report.errors, ['Member header at byte 8 ends with 60 21 instead of the 60 0A trailer.']);
  assert.deepEqual(report.members.map((item) => item.name), ['ok.txt'], 'the member still decodes');
}
{
  const badSize = gnu(Buffer.concat([
    field('bad-size.txt/', 16), field('0', 12), field('0', 6), field('0', 6), field('644', 8),
    field('12x', 10), Buffer.from([0x60, 0x0a]), Buffer.from('hi', 'ascii')
  ]));
  const report = inspect(hex(badSize));
  assert.equal(report.valid, false);
  assert.equal(report.memberCount, 0);
  assert.deepEqual(report.errors, ['Member header at byte 8 has a size field "12x" that is not decimal.']);
}
{
  const badMode = gnu(member('odd.bin/', Buffer.from('x'), { mode: '64x' }));
  const report = inspect(hex(badMode));
  assert.equal(report.valid, false);
  assert.deepEqual(report.errors, ['Member header at byte 8 has a mode field "64x" that is not octal.']);
  assert.equal(report.members[0].mode, null);
  assert.equal(report.members[0].modeText, 'unreadable');
  assert.equal(report.members[0].name, 'odd.bin');
}
{
  const truncated = gnu(member('cut.bin/', Buffer.from('abcd'), { declared: 100 }));
  const report = inspect(hex(truncated));
  assert.equal(report.valid, false);
  assert.deepEqual(report.errors, ['Member "cut.bin" declares 100 bytes of data at offset 68, but the input ends at byte 72.']);
  assert.deepEqual(report.members.map((item) => item.name), ['cut.bin']);
  assert.equal(report.members[0].size, 100, 'declared size kept');
}
{
  const missingTable = gnu(member('/5', Buffer.from('hi')));
  const report = inspect(hex(missingTable));
  assert.equal(report.valid, false);
  assert.deepEqual(report.errors, ['Long-name offset 5 for the member at byte 8 appears before the // table.']);
  assert.deepEqual(report.members.map((item) => item.name), ['(unresolved)']);
}
{
  const wrongOffset = gnu(member('//', Buffer.from('abc/\n')), member('/9', Buffer.from('hi')));
  const report = inspect(hex(wrongOffset));
  assert.equal(report.valid, false);
  assert.deepEqual(report.errors, ['Long-name offset 9 for the member at byte 74 does not match an entry in the // table.']);
}
{
  const unterminated = gnu(member('//', Buffer.from('abc/\nzzz')), member('/5', Buffer.from('hi')));
  const report = inspect(hex(unterminated));
  assert.deepEqual(report.warnings, ['The long-name table does not end with a slash and newline.']);
  assert.equal(report.members[0].name, 'zzz');
  assert.equal(report.longNameCount, 2);
  assert.equal(report.valid, true);
}
{
  const emptyName = gnu(member('', Buffer.from('hi')));
  const report = inspect(hex(emptyName));
  assert.equal(report.valid, false);
  assert.deepEqual(report.errors, ['Member header at byte 8 has an empty name field.']);
  assert.deepEqual(report.members.map((item) => item.name), ['(unnamed)']);
}
{
  const noPad = gnu(member('odd.bin/', Buffer.from('xyz'), { pad: false }));
  const report = inspect(hex(noPad));
  assert.equal(report.valid, true);
  assert.deepEqual(report.warnings, ['The pad byte after "odd.bin" is missing at the end of the input.']);
  assert.equal(report.warningCount, 1);
}
{
  const badPad = gnu(
    member('one.bin/', Buffer.from('x'), { pad: false }), Buffer.from([0]), member('two.bin/', Buffer.from('yz'))
  );
  const report = inspect(hex(badPad));
  assert.equal(report.valid, true);
  assert.deepEqual(report.warnings, ['The pad byte after "one.bin" is 0x00, not the usual 0x0a.']);
  assert.deepEqual(report.members.map((item) => item.name), ['one.bin', 'two.bin']);
}
{
  const shortSym = gnu(member('/', Buffer.from([0, 0])));
  const report = inspect(hex(shortSym));
  assert.equal(report.valid, false);
  assert.equal(report.symbolMode, 'symbols');
  assert.equal(report.symbolCount, null);
  assert.deepEqual(report.errors, ['The symbol table at byte 8 is 2 bytes long; it needs at least 4 bytes for its count.']);
}
{
  const bigSym = gnu(member('/', Buffer.from([0, 0, 0, 3])));
  const report = inspect(hex(bigSym));
  assert.equal(report.valid, false);
  assert.equal(report.symbolCount, 3);
  assert.deepEqual(report.symbols, []);
  assert.deepEqual(report.errors, ['The symbol table declares 3 symbols, which needs 16 bytes, but the member is 4 bytes long.']);
}
{
  const partialTable = Buffer.concat([
    Buffer.from([0, 0, 0, 2]), Buffer.from([0, 0, 0, 8, 0, 0, 0, 8]), Buffer.from('only\0', 'ascii')
  ]);
  const partialSym = gnu(member('/', partialTable), member('a.txt/', Buffer.from('x')));
  const report = inspect(hex(partialSym));
  assert.equal(report.valid, false);
  assert.deepEqual(report.errors, ['The symbol table declares 2 symbols but only 1 names fit before the member ends.']);
  assert.deepEqual(report.symbols.map((item) => item.name), ['only']);
}
{
  const straySymbol = gnu(member('/', symtab(['ghost'], [999])), member('real.o/', Buffer.from('abcd')));
  const report = inspect(hex(straySymbol));
  assert.equal(report.valid, true);
  assert.deepEqual(report.warnings, ['1 symbol offset does not point at a member header (first at byte 999).']);
  assert.deepEqual(report.symbols.map((item) => item.member), [null]);
}
{
  const badBsd = gnu(member('#1/12', Buffer.from('abcd')));
  const report = inspect(hex(badBsd));
  assert.equal(report.valid, false);
  assert.deepEqual(report.errors, ['Member header at byte 8 declares a #1/12 name, but the member is only 4 bytes long.']);
  assert.deepEqual(report.members.map((item) => item.name), ['(unreadable name)']);
}
{
  const trailing = Buffer.concat([gnu(member('a.txt/', Buffer.from('hi'))), Buffer.from([0x00])]);
  const report = inspect(hex(trailing));
  assert.equal(report.valid, false);
  assert.deepEqual(report.errors, ['Only 1 byte remains at offset 70; a member header needs 60.']);
}
{
  const bsdSymdef = gnu(member('#1/9', Buffer.concat([Buffer.from('__.SYMDEF', 'ascii'), Buffer.from([0, 0, 0, 0])])));
  const report = inspect(hex(bsdSymdef));
  assert.equal(report.specialCount, 1, 'BSD __.SYMDEF is a special member');
  assert.equal(report.specials[0].kind, 'bsd-symbols');
  assert.equal(report.symbolMode, 'bsd');
  assert.equal(report.symbolCount, null);
  assert.equal(report.memberCount, 0);
  assert.equal(report.headline, 'ar archive');
  assert.equal(report.valid, true);
}
{
  const twoTables = gnu(member('/', symtab(['a'], [8])), member('/', symtab(['b'], [8])), member('a.o/', Buffer.from('x')));
  const report = inspect(hex(twoTables));
  assert.ok(report.warnings.includes('A second symbol index appears at byte 78.'), 'second index warning');
  assert.deepEqual(report.symbols.map((item) => item.name), ['b'], 'the later index wins');
}
{
  const truncatedFixture = inspect(vectors.example.slice(0, -8));
  assert.equal(truncatedFixture.valid, false);
  assert.equal(truncatedFixture.errors.length, 1);
  assert.ok(truncatedFixture.errors[0].startsWith('Member "greeting_message.txt" declares 13 bytes of data at offset 304'),
    'truncation message names the member and offset');
}

// ---------- parseHex separators and refusals.
assert.deepEqual(Array.from(C.parseHex('0x21 0x3c,61:72;63|68 3e 0a')),
  [0x21, 0x3c, 0x61, 0x72, 0x63, 0x68, 0x3e, 0x0a], 'separators and 0x prefixes accepted');
assert.deepEqual(Array.from(C.parseHex('21 3C 61 72\n63 68 3e 0a')), [0x21, 0x3c, 0x61, 0x72, 0x63, 0x68, 0x3e, 0x0a], 'case and newlines accepted');
assert.equal(failure(''), 'Paste the bytes of an ar archive as hexadecimal: the file starts with 21 3c 61 72 63 68 3e 0a (that is !<arch>).');
assert.equal(failure('   \n  '), 'Paste the bytes of an ar archive as hexadecimal: the file starts with 21 3c 61 72 63 68 3e 0a (that is !<arch>).');
assert.equal(failure('zz'), '"zz" is not hexadecimal; paste the hex bytes only.');
assert.equal(failure('213'), 'The hex digits must come in pairs; "213" has an odd count.');
assert.equal(failure('0a0b'), 'An ar archive starts with an eight-byte magic string; 2 bytes were given.');
assert.equal(failure(Buffer.from('hello123', 'ascii').toString('hex')),
  'Not an ar archive: the first eight bytes must be !<arch> or !<thin> (21 3c 61 72 63 68 3e 0a or 21 3c 74 68 69 6e 3e 0a).');
assert.equal(failure('!<arch>x'), '"!<arch>x" is not hexadecimal; paste the hex bytes only.');

// ---------- Catalog replay.
const lookup = (report, key) => {
  if (key === 'memberNames') return report.members.map((item) => item.name);
  if (key === 'memberSizes') return report.members.map((item) => item.size);
  if (key === 'memberModes') return report.members.map((item) => item.mode);
  if (key === 'memberModeTexts') return report.members.map((item) => item.modeText);
  if (key === 'memberKinds') return report.members.map((item) => item.kind);
  if (key === 'memberKindTexts') return report.members.map((item) => item.kindText);
  if (key === 'memberOffsets') return report.members.map((item) => item.offset);
  if (key === 'memberNameKinds') return report.members.map((item) => item.nameKind);
  if (key === 'rawNames') return report.members.map((item) => item.rawName);
  if (key === 'memberMtimes') return report.members.map((item) => item.mtime);
  if (key === 'memberMtimeTexts') return report.members.map((item) => item.mtimeText);
  if (key === 'symbolNames') return report.symbols.map((item) => item.name);
  if (key === 'symbolMembers') return report.symbols.map((item) => item.member);
  if (key === 'symbolRow') return report.rows.find((row) => row[0] === 'Symbol index')[1];
  if (key === 'errors') return report.errors;
  if (key === 'warnings') return report.warnings;
  if (key === 'notes') return report.notes;
  return report[key];
};
const counts = { golden: 0, boundary: 0, validation: 0 };
for (const testCase of record.testCases) {
  counts[testCase.kind] += 1;
  if (testCase.kind === 'validation' && testCase.expectedError !== undefined) {
    assert.equal(failure(testCase.input.text), testCase.expectedError, testCase.name + ': refusal text');
    continue;
  }
  const report = inspect(testCase.input.text);
  for (const [key, expected] of Object.entries(testCase.expected)) {
    const actual = lookup(report, key);
    if (Array.isArray(expected)) assert.deepEqual(actual, expected, testCase.name + ': ' + key);
    else assert.equal(actual, expected, testCase.name + ': ' + key);
  }
}
assert.ok(counts.golden >= 8, 'at least eight golden cases');
assert.ok(counts.boundary >= 8, 'at least eight boundary cases');
assert.ok(counts.validation >= 12, 'at least twelve validation cases');
assert.equal(record.testCases.length, counts.golden + counts.boundary + counts.validation, 'case kinds cover every case');

// ---------- Page contract and catalog metadata.
assert.equal(record.category, 'Encoding', 'category');
assert.equal(record.subcategory, 'Analysis & validation', 'subcategory');
assert.equal(record.listed, true, 'listed');
assert.equal(record.risk, 'low', 'risk');
assert.equal(record.maturity, 'draft', 'maturity');
assert.equal(record.reviewedAt, null, 'unreviewed');
assert.equal(record.added, '2026-12-19T14:40:00Z', 'added date');
assert.equal(record.sources.length, 4, 'four citations');
assert.deepEqual(record.sources.map((source) => source.url), [
  'https://man7.org/linux/man-pages/man1/ar.1p.html',
  'https://man.freebsd.org/cgi/man.cgi?query=ar&sektion=5&format=html',
  'https://en.wikipedia.org/wiki/Ar_(Unix)',
  'https://fileformats.org/code/program/a/gnu/'
], 'source URLs');
for (const source of record.sources) assert.ok(source.title.length > 20, 'source title is specific');
assert.ok(record.method.length > 900, 'method text');
assert.ok(record.description.length > 150, 'description');
assert.ok(record.guidance.length < 520, 'guidance stays short');
assert.equal(record.aliases.length, new Set(record.aliases.map((alias) => alias.toLowerCase())).size, 'aliases are distinct');
for (const tag of ['encoding', 'file-format', 'archive', 'ar', 'static-library', 'analysis-validation']) {
  assert.ok(record.tags.includes(tag), 'tag: ' + tag);
}
assert.equal(html.includes('id="ar-form"'), true, 'the form has an id');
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
assert.ok(html.includes('tool-sources li,.tool-sources a{overflow-wrap:anywhere}'), 'source titles wrap');
assert.ok(!/form\.action|fetch\(|XMLHttpRequest/.test(html), 'the page never sends the file');
assert.ok(!/innerHTML|outerHTML|document\.write/.test(html), 'the page builds no HTML strings');

// Growth pins for this cycle.
assert.equal(catalog.tools.length, 3131, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2869, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Encoding').length, 82, 'Encoding count');

console.log(`${slug}: ${record.testCases.length} catalog cases, ${Object.keys(vectors.fixtures).length} ar fixtures, ` + 'synthetic layouts, defects and page contract ok');
