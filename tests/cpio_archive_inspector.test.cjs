/* cpio archive inspector: the newc, crc, odc and old binary header layouts,
   four-byte and two-byte padding, namesize including its NUL, the crc checksum,
   the TRAILER!!! member, the GNU cpio 2.15 oracle under tests/fixtures, every
   catalog case and the page contract. The writer below builds archives from
   the FreeBSD cpio(5) layouts, not from the page's core. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'cpio-archive-inspector';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* cpio-archive-core:start */';
const endMarker = '/* cpio-archive-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(core), 'the core stays free of DOM access');
const C = vm.runInThisContext('(function(){\n' + core + '\nreturn CpioArchiveCore;\n})')();

const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record exists');
const vectors = JSON.parse(fs.readFileSync(path.join(root, 'tests/fixtures/cpio_archive_vectors.json'), 'utf8'));

const plain = (value) => JSON.parse(JSON.stringify(value));
const inspect = (text) => plain(C.inspect(text));
const failure = (text) => {
  try { inspect(text); } catch (error) { return error.message; }
  return null;
};
const hex = (buffer) => Buffer.from(buffer).toString('hex');

// ---------- Independent writers from the cpio(5) struct layouts.
const S_IFREG = 0o100000, S_IFDIR = 0o040000, S_IFLNK = 0o120000;
const S_IFCHR = 0o020000, S_IFBLK = 0o060000, S_IFIFO = 0o010000, S_IFSOCK = 0o140000;

function padTo(buf, unit) {
  const rest = buf.length % unit;
  return rest === 0 ? buf : Buffer.concat([buf, Buffer.alloc(unit - rest, 0)]);
}
function oct(value, width) {
  const text = value.toString(8);
  assert.ok(text.length <= width, 'octal field overflow: ' + value);
  return text.padStart(width, '0');
}
function hx(value, width) {
  const text = value.toString(16).toUpperCase();
  assert.ok(text.length <= width, 'hex field overflow: ' + value);
  return text.padStart(width, '0');
}
function newc(entries, options = {}) {
  const magic = options.magic || '070701';
  const parts = [];
  entries.forEach((e, index) => {
    if (options.zerosBefore && options.zerosBefore[index]) parts.push(Buffer.alloc(options.zerosBefore[index], 0));
    const name = e.rawName !== undefined ? Buffer.from(e.rawName, 'latin1') : Buffer.from(e.name + '\0', 'latin1');
    const data = Buffer.from(e.data || []);
    const check = options.magic === '070702' ? (e.check === undefined ? sumBytes(data) : e.check) : (e.check || 0);
    const header = magic
      + hx(e.ino || 1, 8) + hx(e.mode, 8) + hx(e.uid === undefined ? 1000 : e.uid, 8) + hx(e.gid === undefined ? 1000 : e.gid, 8)
      + hx(e.nlink || 1, 8) + hx(e.mtime === undefined ? 1700000000 : e.mtime, 8) + hx(data.length, 8)
      + hx(e.devmajor === undefined ? 8 : e.devmajor, 8) + hx(e.devminor === undefined ? 1 : e.devminor, 8)
      + hx(e.rdevmajor || 0, 8) + hx(e.rdevminor || 0, 8) + hx(name.length, 8) + hx(check, 8);
    assert.equal(header.length, 110, 'newc header length');
    parts.push(padTo(Buffer.concat([Buffer.from(header, 'ascii'), name]), 4));
    parts.push(padTo(data, 4));
  });
  if (options.trailer !== false) {
    const trailerData = Buffer.from(options.trailerData || []);
    const tname = Buffer.from('TRAILER!!!\0', 'latin1');
    const header = magic
      + hx(0, 8) + hx(0, 8) + hx(0, 8) + hx(0, 8) + hx(1, 8) + hx(0, 8) + hx(trailerData.length, 8)
      + hx(0, 8) + hx(0, 8) + hx(0, 8) + hx(0, 8) + hx(tname.length, 8) + hx(0, 8);
    parts.push(padTo(Buffer.concat([Buffer.from(header, 'ascii'), tname]), 4));
    parts.push(padTo(trailerData, 4));
  }
  if (options.blockPad) parts.push(Buffer.alloc((options.blockPad - Buffer.concat(parts).length % options.blockPad) % options.blockPad, 0));
  return Buffer.concat(parts);
}
function odc(entries, options = {}) {
  const parts = [];
  entries.forEach((e) => {
    const name = Buffer.from(e.name + '\0', 'latin1');
    const data = Buffer.from(e.data || []);
    const header = '070707'
      + oct(e.dev === undefined ? 0o04001 : e.dev, 6) + oct(e.ino || 1, 6) + oct(e.mode, 6)
      + oct(e.uid === undefined ? 1000 : e.uid, 6) + oct(e.gid === undefined ? 1000 : e.gid, 6)
      + oct(e.nlink || 1, 6) + oct(e.rdev || 0, 6) + oct(e.mtime === undefined ? 1700000000 : e.mtime, 11)
      + oct(name.length, 6) + oct(data.length, 11);
    assert.equal(header.length, 76, 'odc header length');
    parts.push(Buffer.from(header, 'ascii'), name, data);
  });
  if (options.trailer !== false) {
    const tname = Buffer.from('TRAILER!!!\0', 'latin1');
    const header = '070707' + oct(0, 6) + oct(0, 6) + oct(0, 6) + oct(0, 6) + oct(0, 6) + oct(1, 6)
      + oct(0, 6) + oct(0, 11) + oct(tname.length, 6) + oct(0, 11);
    parts.push(Buffer.from(header, 'ascii'), tname);
  }
  if (options.blockPad) {
    const joined = Buffer.concat(parts);
    parts.push(Buffer.alloc((options.blockPad - joined.length % options.blockPad) % options.blockPad, 0));
  }
  return Buffer.concat(parts);
}
function sumBytes(data) {
  let total = 0;
  for (const byte of data) total = (total + byte) >>> 0;
  return total;
}
function binary(entries, options = {}) {
  const big = !!options.big;
  const w16 = (value) => {
    const hi = (value >> 8) & 0xff, lo = value & 0xff;
    return Buffer.from(big ? [hi, lo] : [lo, hi]);
  };
  const header = (e, nameLen, dataLen) => {
    const mtime = e.mtime === undefined ? 1700000000 : e.mtime;
    return Buffer.concat([
      w16(options.magic === undefined ? 0o070707 : options.magic), w16(e.dev === undefined ? 0o04001 : e.dev),
      w16(e.ino || 1), w16(e.mode), w16(e.uid === undefined ? 1000 : e.uid), w16(e.gid === undefined ? 1000 : e.gid),
      w16(e.nlink || 1), w16(e.rdev || 0), w16((mtime >>> 16) & 0xffff), w16(mtime & 0xffff),
      w16(nameLen), w16((dataLen >>> 16) & 0xffff), w16(dataLen & 0xffff)
    ]);
  };
  const parts = [];
  entries.forEach((e) => {
    const name = Buffer.from(e.name + '\0', 'latin1');
    const data = Buffer.from(e.data || []);
    parts.push(header(e, name.length, data.length), padTo(name, 2), padTo(data, 2));
  });
  if (options.trailer !== false) {
    const tname = Buffer.from('TRAILER!!!\0', 'latin1');
    parts.push(header({ mode: 0, nlink: 1, mtime: 0, ino: 0 }, tname.length, 0), padTo(tname, 2));
  }
  if (options.blockPad) {
    const joined = Buffer.concat(parts);
    parts.push(Buffer.alloc((options.blockPad - joined.length % options.blockPad) % options.blockPad, 0));
  }
  return Buffer.concat(parts);
}

// ---------- The shipped example.
const exampleMatch = html.match(/var EXAMPLE = "([0-9a-f]+)"/);
assert.ok(exampleMatch, 'the page ships an example');
assert.equal(exampleMatch[1], vectors.example, 'example hex matches the fixture');
const sample = inspect(exampleMatch[1]);
assert.equal(sample.byteCount, 620, 'example size');
assert.equal(sample.format, 'newc', 'format');
assert.equal(sample.formatText, 'SVR4 newc (070701)', 'format text');
assert.equal(sample.headline, 'SVR4 newc (070701)', 'headline');
assert.equal(sample.subline, '4 members \u00b7 no checksums \u00b7 620 bytes', 'subline');
assert.equal(sample.memberCount, 4, 'four members');
assert.equal(sample.trailerFound, true, 'trailer found');
assert.equal(sample.trailerOffset, 496, 'trailer offset');
assert.equal(sample.padBytes, 0, 'example has no block padding');
assert.equal(sample.valid, true, 'example is valid');
assert.deepEqual(sample.members.map((m) => m.name), ['.', 'a.txt', 'link.txt', 'odd.bin'], 'names');
assert.deepEqual(sample.members.map((m) => m.size), [0, 13, 5, 3], 'sizes');
assert.deepEqual(sample.members.map((m) => m.kind), ['dir', 'file', 'symlink', 'file'], 'kinds');
assert.deepEqual(sample.members.map((m) => m.modeText), ['0755 (rwxr-xr-x)', '0644 (rw-r--r--)', '0777 (rwxrwxrwx)', '0600 (rw-------)'], 'modes');
assert.deepEqual(sample.members.map((m) => m.offset), [0, 112, 244, 372], 'header offsets');
assert.deepEqual(sample.members.map((m) => m.dataOffset), [112, 228, 364, 492], 'data offsets');
assert.equal(sample.members[0].nlink, 2, 'directory links');
assert.equal(sample.members[0].devText, '8:1', 'device number');
assert.equal(sample.members[0].mtimeText, '2023-11-14 22:13:20 UTC', 'timestamp text');
assert.equal(sample.members[2].linkTarget, 'a.txt', 'symlink target');
assert.deepEqual(sample.rows, [
  ['Format', 'SVR4 newc (070701)'],
  ['Members', '4'],
  ['Archive size', '620 bytes'],
  ['Checksums', 'not stored (newc check field is zero)'],
  ['Trailer', 'at byte 496']
], 'summary rows');
assert.deepEqual(sample.errors, [], 'example has no errors');
assert.deepEqual(sample.warnings, [], 'example has no warnings');
assert.deepEqual(sample.notes, [], 'example has no notes');
const exampleBytes = Buffer.from(exampleMatch[1], 'hex');
const truncatedExample = inspect(hex(exampleBytes.subarray(0, exampleBytes.length - 8)));
assert.equal(truncatedExample.valid, false, 'a truncated example is invalid');
assert.equal(C.MAX_BYTES, 1048576, 'byte ceiling');
assert.equal(C.FILE_LIMIT, 1048576, 'file read ceiling');
assert.equal(plain(C.inspectBytes(C.parseHex(vectors.example))).headline, 'SVR4 newc (070701)', 'inspectBytes agrees');

// ---------- The GNU cpio 2.15 oracle: every fixture compared with cpio -itv.
const ITV = /^(\S+)\s+(\d+)\s+(\d+)\s+(\d+)\s+(\d+)\s+[A-Z][a-z]{2}\s+\d+\s+(?:\d{2}:\d{2}| +\d{4})\s+(.*)$/;
const fixtureNames = ['sample.newc.cpio', 'sample.crc.cpio', 'sample.odc.cpio', 'sample.bin.cpio', 'hardlinks.newc.cpio'];
for (const name of fixtureNames) {
  const fixture = vectors.fixtures[name];
  assert.ok(fixture, 'fixture exists: ' + name);
  const report = inspect(fixture.hex);
  assert.equal(report.valid, true, name + ': valid');
  assert.deepEqual(report.errors, [], name + ': no errors');
  assert.deepEqual(report.warnings, [], name + ': no warnings');
  assert.equal(report.members.length, fixture.itv.length, name + ': member count matches cpio -it');
  fixture.itv.forEach((line, index) => {
    const match = ITV.exec(line);
    assert.ok(match, name + ': cpio -itv line parses: ' + line);
    const item = report.members[index];
    const rest = match[6];
    assert.equal(item.name, rest.split(' -> ')[0], name + ': name ' + index);
    assert.equal(item.size, Number(match[5]), name + ': size ' + index);
    assert.equal(item.uid, Number(match[3]), name + ': uid ' + index);
    assert.equal(item.gid, Number(match[4]), name + ': gid ' + index);
    assert.equal(item.nlink, Number(match[2]), name + ': nlink ' + index);
    assert.equal(item.modeText.slice(-10, -1), match[1].slice(1), name + ': permissions ' + index);
    if (match[1][0] === 'l') assert.equal(item.linkTarget, rest.split(' -> ')[1], name + ': link target ' + index);
    else if (match[1][0] === 'd') assert.ok(item.kindText.startsWith('directory'), name + ': directory ' + index);
  });
  assert.equal(report.format, fixture.format === 'bin' ? 'bin-le' : fixture.format, name + ': format id');
}
assert.equal(inspect(vectors.fixtures['sample.newc.cpio'].hex).formatText, 'SVR4 newc (070701)', 'newc fixture format');
assert.equal(inspect(vectors.fixtures['sample.crc.cpio'].hex).checksumStatus, 'ok', 'crc fixture checksums ok');
assert.equal(inspect(vectors.fixtures['sample.crc.cpio'].hex).checksumSkipped, 1, 'crc fixture skips the symlink check');
assert.equal(inspect(vectors.fixtures['sample.crc.cpio'].hex).rows[3][1], 'all 6 match, 1 skipped', 'crc fixture checksum row');
assert.equal(inspect(vectors.fixtures['sample.odc.cpio'].hex).formatText, 'POSIX odc (070707)', 'odc fixture format');
assert.equal(inspect(vectors.fixtures['sample.bin.cpio'].hex).formatText, 'Binary (little-endian)', 'binary fixture format');
assert.equal(inspect(vectors.fixtures['sample.bin.cpio'].hex).byteCount, 512, 'binary fixture size');
const hardReport = inspect(vectors.fixtures['hardlinks.newc.cpio'].hex);
assert.deepEqual(hardReport.members.map((m) => m.ino), [hardReport.members[0].ino, hardReport.members[0].ino], 'hard links share the inode');
assert.ok(hardReport.notes.some((note) => /share inode/.test(note)), 'hard links are noted');
assert.equal(hardReport.members[0].size + hardReport.members[1].size, 15, 'GNU stores the data on the last link only');

// ---------- Synthetic archives, written from the layouts by this test.
{
  // crc checksum verified, tampered byte flagged
  const archive = newc([
    { name: 'a.txt', mode: S_IFREG | 0o644, data: Buffer.from('hello, world\n') },
    { name: 'b.bin', mode: S_IFREG | 0o600, mtime: 1700000002, data: Buffer.from([0, 1, 2, 3]) }
  ], { magic: '070702', blockPad: 512 });
  const report = inspect(hex(archive));
  assert.equal(report.format, 'crc');
  assert.equal(report.checksumStatus, 'ok');
  assert.equal(report.checksumCount, 2);
  assert.deepEqual(report.members.map((m) => m.check), [1170, 6]);
  assert.deepEqual(report.members.map((m) => m.checkComputed), [1170, 6]);
  assert.equal(report.rows[3][1], 'all 2 match');
  assert.equal(report.byteCount, 512, 'block padded to a 512-byte block');
  assert.equal(report.padBytes, 136, 'block padding after the trailer');
  const tampered = Buffer.from(archive);
  tampered[tampered.indexOf('hello, world')] = 'H'.charCodeAt(0);
  const bad = inspect(hex(tampered));
  assert.equal(bad.valid, true, 'a checksum mismatch is not a structural error');
  assert.equal(bad.checksumStatus, 'bad');
  assert.deepEqual(bad.checksumBad, ['a.txt']);
  assert.equal(bad.rows[3][1], '1 of 2 mismatch');
  assert.equal(bad.members[0].checkStatus, 'bad');
  assert.ok(bad.subline.includes('1 checksum mismatch'), 'subline reports the mismatch');
  assert.equal(bad.members[0].checkComputed, sumBytes(Buffer.from('Hello, world\n')));
}
{
  // odc fields are octal, no padding at all
  const archive = odc([
    { name: '.', mode: S_IFDIR | 0o755, ino: 100, nlink: 2 },
    { name: 'a.txt', mode: S_IFREG | 0o640, ino: 101, data: Buffer.from('odd') },
    { name: 'dir/z.txt', mode: S_IFREG | 0o644, ino: 102, mtime: 0, data: Buffer.from('z') }
  ]);
  const report = inspect(hex(archive));
  assert.equal(report.format, 'odc');
  assert.deepEqual(report.members.map((m) => m.name), ['.', 'a.txt', 'dir/z.txt']);
  assert.deepEqual(report.members.map((m) => m.offset), [0, 78, 163]);
  assert.deepEqual(report.members.map((m) => m.dataOffset), [78, 160, 249]);
  assert.deepEqual(report.members.map((m) => m.size), [0, 3, 1]);
  assert.equal(report.members[2].mtimeText, '1970-01-01 00:00:00 UTC');
  assert.equal(report.members[1].devText, '8:1', 'odc dev high byte major');
  assert.equal(report.valid, true);
  assert.deepEqual(report.warnings, []);
}
for (const big of [false, true]) {
  const archive = binary([
    { name: 'a.txt', mode: S_IFREG | 0o644, ino: 7, data: Buffer.from('hi') },
    { name: 'odd', mode: S_IFREG | 0o600, ino: 8, mtime: 0, data: Buffer.from('x') }
  ], { big, blockPad: 512 });
  const report = inspect(hex(archive));
  assert.equal(report.format, big ? 'bin-be' : 'bin-le');
  assert.equal(report.formatText, big ? 'Binary (big-endian)' : 'Binary (little-endian)');
  assert.deepEqual(report.members.map((m) => m.name), ['a.txt', 'odd']);
  assert.deepEqual(report.members.map((m) => m.offset), [0, 34]);
  assert.deepEqual(report.members.map((m) => m.dataOffset), [32, 64]);
  assert.deepEqual(report.members.map((m) => m.size), [2, 1]);
  assert.equal(report.members[0].mtimeText, '2023-11-14 22:13:20 UTC');
  assert.equal(report.members[1].mtimeText, '1970-01-01 00:00:00 UTC');
  assert.equal(report.valid, true);
}
{
  // 32-bit mtime and filesize fields are high word first in the binary format
  const archive = binary([{ name: 't', mode: S_IFREG | 0o644, mtime: 0x6553F100, data: Buffer.from('') }], { big: true });
  const report = inspect(hex(archive));
  assert.equal(report.members[0].mtime, 0x6553F100, 'two-word mtime high word first');
  assert.equal(report.members[0].mtimeText, '2023-11-14 22:13:20 UTC');
  // 32-bit filesize: a tiny data field with a high word would be past the input
  const bigSize = Buffer.from(archive);
  bigSize.writeUInt16BE(1, 22);
  const refused = inspect(hex(bigSize));
  assert.equal(refused.valid, false, 'a filesize past the input is an error');
  assert.ok(/declares 65536 bytes/.test(refused.errors[0]), 'filesize is two words: ' + refused.errors[0]);
}
{
  // every four-byte padding step for the name and the data
  const archive = newc([
    { name: 'a', mode: S_IFREG | 0o644, ino: 1, data: Buffer.from('1') },
    { name: 'ab', mode: S_IFREG | 0o644, ino: 2, data: Buffer.from('12') },
    { name: 'abc', mode: S_IFREG | 0o644, ino: 3, data: Buffer.from('123') },
    { name: 'abcd', mode: S_IFREG | 0o644, ino: 4, data: Buffer.from('1234') }
  ]);
  const report = inspect(hex(archive));
  assert.deepEqual(report.members.map((m) => m.offset), [0, 116, 236, 356]);
  assert.deepEqual(report.members.map((m) => m.dataOffset), [112, 232, 352, 472]);
  assert.deepEqual(report.members.map((m) => m.size), [1, 2, 3, 4]);
  assert.deepEqual(report.warnings, []);
  for (const m of report.members) assert.equal(m.dataOffset % 4, 0, 'data starts on a four-byte boundary');
}
{
  // initramfs-style zero padding between members is skipped with a note
  const archive = newc([
    { name: 'a.txt', mode: S_IFREG | 0o644, ino: 1, data: Buffer.from('a') },
    { name: 'b.txt', mode: S_IFREG | 0o644, ino: 2, data: Buffer.from('bb') }
  ], { zerosBefore: { 1: 8 } });
  const report = inspect(hex(archive));
  assert.equal(report.valid, true);
  assert.deepEqual(report.members.map((m) => m.name), ['a.txt', 'b.txt']);
  assert.deepEqual(report.members.map((m) => m.offset), [0, 128]);
  assert.deepEqual(report.notes, ['8 zero padding bytes before the member at byte 128.']);
  assert.deepEqual(report.warnings, []);
}
{
  // namesize may include extra NUL bytes; a name without a NUL is a warning
  const paddedName = newc([{ rawName: 'a.txt\0\0', mode: S_IFREG | 0o644, data: Buffer.from('abc') }]);
  const paddedReport = inspect(hex(paddedName));
  assert.equal(paddedReport.valid, true);
  assert.equal(paddedReport.members[0].name, 'a.txt');
  assert.equal(paddedReport.members[0].nameSize, 7);
  assert.deepEqual(paddedReport.warnings, []);
  const unterminated = newc([{ rawName: 'abcd', mode: S_IFREG | 0o644, data: Buffer.from('') }]);
  const unterminatedReport = inspect(hex(unterminated));
  assert.equal(unterminatedReport.valid, true);
  assert.equal(unterminatedReport.members[0].name, 'abcd');
  assert.deepEqual(unterminatedReport.warnings, ['The name of the member at byte 0 is not NUL-terminated within its 4 bytes.']);
}
{
  // file types come from the mode bits
  const archive = newc([
    { name: 'dev/null', mode: S_IFCHR | 0o666, ino: 1, rdevmajor: 1, rdevminor: 3 },
    { name: 'dev/sda', mode: S_IFBLK | 0o660, ino: 2, gid: 6, rdevmajor: 8, rdevminor: 0 },
    { name: 'run/fifo', mode: S_IFIFO | 0o600, ino: 3 },
    { name: 'run/sock', mode: S_IFSOCK | 0o755, ino: 4 }
  ]);
  const report = inspect(hex(archive));
  assert.deepEqual(report.members.map((m) => m.kind), ['char', 'block', 'fifo', 'socket']);
  assert.deepEqual(report.members.map((m) => m.kindText), [
    'character device 1:3', 'block device 8:0', 'FIFO (named pipe)', 'socket'
  ]);
  assert.deepEqual(report.members.map((m) => m.rdevText), ['1:3', '8:0', '0:0', '0:0']);
  assert.equal(report.members[1].gid, 6);
}
{
  // special mode bits
  const archive = newc([
    { name: 'a', mode: S_IFREG | 0o4755, ino: 1 },
    { name: 'b', mode: S_IFREG | 0o2644, ino: 2 },
    { name: 'c', mode: S_IFDIR | 0o1777, ino: 3 }
  ]);
  const report = inspect(hex(archive));
  assert.deepEqual(report.members.map((m) => m.modeText), ['4755 (rwsr-xr-x)', '2644 (rw-r-Sr--)', '1777 (rwxrwxrwt)']);
}
{
  // mtime boundaries
  const archive = newc([
    { name: 'epoch', mode: S_IFREG | 0o644, ino: 1, mtime: 0 },
    { name: 'max', mode: S_IFREG | 0o644, ino: 2, mtime: 4294967295 }
  ]);
  const report = inspect(hex(archive));
  assert.deepEqual(report.members.map((m) => m.mtimeText), ['1970-01-01 00:00:00 UTC', '2106-02-07 06:28:15 UTC']);
}
{
  // a trailer-only archive
  const report = inspect(hex(newc([], { blockPad: 512 })));
  assert.equal(report.memberCount, 0);
  assert.equal(report.valid, true);
  assert.equal(report.trailerOffset, 0);
  assert.deepEqual(report.notes, ['The archive holds no members.']);
  assert.equal(report.subline, '0 members \u00b7 no checksums \u00b7 512 bytes');
  assert.equal(report.padBytes, 388, 'padding after the trailer');
}
{
  // duplicate names, shared inodes and non-zero bytes after the trailer
  const duplicate = newc([
    { name: 'same.txt', mode: S_IFREG | 0o644, ino: 1, data: Buffer.from('a') },
    { name: 'same.txt', mode: S_IFREG | 0o644, ino: 2, data: Buffer.from('b') }
  ]);
  const duplicateReport = inspect(hex(duplicate));
  assert.deepEqual(duplicateReport.notes, ['The name "same.txt" is used by 2 members.']);
  assert.equal(duplicateReport.valid, true);
  const links = newc([
    { name: 'one', mode: S_IFREG | 0o644, ino: 55, nlink: 2, data: Buffer.alloc(0) },
    { name: 'two', mode: S_IFREG | 0o644, ino: 55, nlink: 2, data: Buffer.from('shared') }
  ]);
  const linksReport = inspect(hex(links));
  assert.deepEqual(linksReport.notes, ['The members "one" and "two" share inode 55.']);
  const junk = newc([{ name: 'a.txt', mode: S_IFREG | 0o644, ino: 1, data: Buffer.from('a') }], { blockPad: 512 });
  const withJunk = Buffer.from(junk);
  withJunk[withJunk.length - 1] = 0xde;
  const junkReport = inspect(hex(withJunk));
  assert.equal(junkReport.valid, true);
  assert.equal(junkReport.trailingJunk, 1, 'one non-zero byte after the trailer');
  assert.deepEqual(junkReport.warnings, ['1 non-zero byte follows the trailer at byte ' + (junk.length - 1) + '.']);
}
{
  // crc symlink with a zero check is skipped; with a real sum it is verified
  const skipped = newc([
    { name: 'a.txt', mode: S_IFREG | 0o644, ino: 1, data: Buffer.from('target') },
    { name: 'link', mode: S_IFLNK | 0o777, ino: 2, data: Buffer.from('a.txt'), check: 0 }
  ], { magic: '070702' });
  const skippedReport = inspect(hex(skipped));
  assert.deepEqual(skippedReport.members.map((m) => m.checkStatus), ['ok', 'skipped']);
  assert.equal(skippedReport.checksumStatus, 'ok');
  assert.equal(skippedReport.checksumSkipped, 1);
  assert.equal(skippedReport.rows[3][1], 'all 1 match, 1 skipped');
  assert.ok(skippedReport.subline.includes('checksums ok (links skipped)'));
  const checked = newc([
    { name: 'a.txt', mode: S_IFREG | 0o644, ino: 1, data: Buffer.from('target') },
    { name: 'link', mode: S_IFLNK | 0o777, ino: 2, data: Buffer.from('a.txt') }
  ], { magic: '070702' });
  const checkedReport = inspect(hex(checked));
  assert.deepEqual(checkedReport.members.map((m) => m.checkStatus), ['ok', 'ok']);
  assert.equal(checkedReport.members[1].check, sumBytes(Buffer.from('a.txt')));
}
{
  // structural defects and warnings
  const missingTrailer = inspect(hex(newc([{ name: 'a.txt', mode: S_IFREG | 0o644, ino: 1, data: Buffer.from('a') }], { trailer: false })));
  assert.equal(missingTrailer.valid, false);
  assert.deepEqual(missingTrailer.errors, ['The archive ends at byte 120 without a TRAILER!!! member.']);
  assert.equal(missingTrailer.rows[4][1], 'missing');
  const cutData = newc([{ name: 'a.txt', mode: S_IFREG | 0o644, ino: 1, data: Buffer.from('hello, world\n') }]);
  const cutReport = inspect(hex(cutData.subarray(0, 120)));
  assert.equal(cutReport.valid, false);
  assert.deepEqual(cutReport.errors, ['Member "a.txt" declares 13 bytes of data at offset 116, but the input ends at byte 120.']);
  assert.equal(cutReport.members[0].stored, false);
  const cutTrailer = inspect(hex(cutData.subarray(0, cutData.length - 20)));
  assert.deepEqual(cutTrailer.errors, ['Only 104 bytes remain at offset 132; a newc header needs 110.']);
  const nzCheck = inspect(hex(newc([{ name: 'a.txt', mode: S_IFREG | 0o644, ino: 1, data: Buffer.from('a'), check: 7 }])));
  assert.equal(nzCheck.valid, true);
  assert.deepEqual(nzCheck.warnings, ['The check field of "a.txt" is 7 in a newc archive; only the crc format stores a checksum.']);
  assert.equal(nzCheck.members[0].checkStatus, 'unused');
  const trailerData = inspect(hex(newc([{ name: 'a.txt', mode: S_IFREG | 0o644, ino: 1, data: Buffer.from('a') }], { trailerData: Buffer.from('abcd') })));
  assert.equal(trailerData.valid, true);
  assert.equal(trailerData.trailerDataSize, 4);
  assert.deepEqual(trailerData.warnings, ['The TRAILER!!! member declares 4 bytes of data.']);
  assert.equal(trailerData.rows[4][1], 'at byte 120, 4 bytes of data');
  const emptyName = newc([{ rawName: '\0', mode: S_IFREG | 0o644, ino: 1 }]);
  const emptyNameReport = inspect(hex(emptyName));
  assert.equal(emptyNameReport.valid, false);
  assert.deepEqual(emptyNameReport.errors, ['Member header at byte 0 has an empty name.']);
  assert.equal(emptyNameReport.members[0].name, '(unnamed)');
  const badPad = Buffer.from(newc([{ name: 'ab', mode: S_IFREG | 0o644, ino: 1, data: Buffer.from('a') }]));
  badPad[114] = 0x55;
  const badPadReport = inspect(hex(badPad));
  assert.equal(badPadReport.valid, true);
  assert.deepEqual(badPadReport.warnings, ['The padding after the name "ab" at byte 113 is not zero.']);
  assert.equal(badPadReport.members[0].name, 'ab');
  const badMagic = Buffer.from(newc([
    { name: 'a.txt', mode: S_IFREG | 0o644, ino: 1, data: Buffer.from('a') },
    { name: 'b.txt', mode: S_IFREG | 0o644, ino: 2, data: Buffer.from('b') }
  ]));
  const secondOffset = badMagic.indexOf(Buffer.from('070701', 'ascii'), 1);
  assert.equal(secondOffset, 120, 'second header offset');
  badMagic.write('070799', secondOffset, 'ascii');
  const badMagicReport = inspect(hex(badMagic));
  assert.equal(badMagicReport.valid, false);
  assert.deepEqual(badMagicReport.errors, ['A newc header at byte 120 starts with "070799" instead of 070701.']);
  const badField = Buffer.from('070701' + 'zzzzzzzz' + hx(S_IFREG | 0o644, 8).repeat(12), 'ascii');
  assert.deepEqual(inspect(hex(badField)).errors, ['The ino field at byte 0 is "zzzzzzzz", not 8 hexadecimal digits.']);
  const zeroName = Buffer.from('070701' + hx(1, 8) + hx(S_IFREG | 0o644, 8) + hx(1000, 8) + hx(1000, 8)
    + hx(1, 8) + hx(1700000000, 8) + hx(0, 8) + hx(8, 8) + hx(1, 8) + hx(0, 8) + hx(0, 8) + hx(0, 8) + hx(0, 8), 'ascii');
  assert.deepEqual(inspect(hex(zeroName)).errors, ['The namesize field at byte 0 is zero; a name needs at least its NUL byte.']);
  const shortName = Buffer.from('070701' + hx(1, 8) + hx(S_IFREG | 0o644, 8) + hx(1000, 8) + hx(1000, 8)
    + hx(1, 8) + hx(1700000000, 8) + hx(0, 8) + hx(8, 8) + hx(1, 8) + hx(0, 8) + hx(0, 8) + hx(40, 8) + hx(0, 8) + 'short', 'ascii');
  assert.deepEqual(inspect(hex(shortName)).errors, ['The member name at byte 0 declares 40 bytes, but the input ends at byte 115.']);
  const odcBad = Buffer.from('070707' + 'zzzzzz' + oct(1, 6) + oct(S_IFREG | 0o644, 6) + oct(1000, 6) + oct(1000, 6)
    + oct(1, 6) + oct(0, 6) + oct(1700000000, 11) + oct(4, 6) + oct(0, 11), 'ascii');
  assert.deepEqual(inspect(hex(odcBad)).errors, ['The dev field at byte 0 is "zzzzzz", not octal.']);
  const shortOdc = inspect(hex(Buffer.from('0707070000', 'ascii')));
  assert.deepEqual(shortOdc.errors, ['Only 10 bytes remain at offset 0; an odc header needs 76.']);
  const shortBinary = inspect(hex(Buffer.from([0xc7, 0x71])));
  assert.deepEqual(shortBinary.errors, ['Only 2 bytes remain at offset 0; a binary header needs 26.']);
  const badBinary = Buffer.from(binary([{ name: 'a', mode: S_IFREG | 0o644, ino: 1, data: Buffer.from('a') }], { trailer: false }));
  const badSecond = Buffer.concat([badBinary, Buffer.from([0x55, 0x66]), Buffer.alloc(24, 0)]);
  assert.deepEqual(inspect(hex(badSecond)).errors, ['A binary header at byte 30 starts with word 0x6655 instead of the 0x71c7 magic.']);
}

// ---------- parseHex separators and refusals.
assert.deepEqual(Array.from(C.parseHex('0x30 0x37,30:37;30|31')), [0x30, 0x37, 0x30, 0x37, 0x30, 0x31], 'separators and 0x prefixes accepted');
assert.deepEqual(Array.from(C.parseHex('30 37 30 37\n30 31')), [0x30, 0x37, 0x30, 0x37, 0x30, 0x31], 'newlines accepted');
assert.equal(failure(''), 'Paste the bytes of a cpio archive as hexadecimal: it starts with 070701, 070702 or 070707 (newc, crc, odc) or c7 71 (binary).');
assert.equal(failure('   \n  '), 'Paste the bytes of a cpio archive as hexadecimal: it starts with 070701, 070702 or 070707 (newc, crc, odc) or c7 71 (binary).');
assert.equal(failure('0x'), 'Paste the bytes of a cpio archive as hexadecimal: it starts with 070701, 070702 or 070707 (newc, crc, odc) or c7 71 (binary).');
assert.equal(failure('zz'), '"zz" is not hexadecimal; paste the hex bytes only.');
assert.equal(failure('07 0g 01'), '"0g" is not hexadecimal; paste the hex bytes only.');
assert.equal(failure('07070'), 'The hex digits must come in pairs; "07070" has an odd count.');
assert.equal(failure('0707010'), 'The hex digits must come in pairs; "0707010" has an odd count.');
assert.equal(failure(hex(Buffer.from('hello123'))),
  'Not a cpio archive: expected 070701, 070702 or 070707 (ASCII) or c7 71 / 71 c7 (binary) at the start.');
assert.equal(failure('0000'), 'Not a cpio archive: expected 070701, 070702 or 070707 (ASCII) or c7 71 / 71 c7 (binary) at the start.');
assert.equal(failure('7171'), 'Not a cpio archive: expected 070701, 070702 or 070707 (ASCII) or c7 71 / 71 c7 (binary) at the start.');
assert.equal(failure('00'), 'A cpio archive starts with a header; 1 byte was given.');
assert.equal(failure('ff'), 'A cpio archive starts with a header; 1 byte was given.');
assert.deepEqual(inspect(hex(Buffer.from('070701', 'ascii'))).errors, ['Only 6 bytes remain at offset 0; a newc header needs 110.']);

// ---------- Random round trips written by this test's own writers.
{
  let seed = 0x1234abcd;
  function rnd() {
    seed = (Math.imul(seed, 1103515245) + 12345) >>> 0;
    return seed / 4294967296;
  }
  function rint(n) { return Math.floor(rnd() * n); }
  const kinds = [
    [S_IFREG | 0o644, 'file'], [S_IFDIR | 0o755, 'dir'], [S_IFLNK | 0o777, 'symlink'],
    [S_IFCHR | 0o600, 'char'], [S_IFBLK | 0o600, 'block'], [S_IFIFO | 0o600, 'fifo'], [S_IFSOCK | 0o755, 'socket']
  ];
  function randomEntries(count) {
    const entries = [];
    for (let i = 0; i < count; i += 1) {
      const [mode, kind] = kinds[rint(kinds.length)];
      const size = kind === 'file' || kind === 'symlink' ? 1 + rint(9) : 0;
      const data = Buffer.alloc(size);
      for (let b = 0; b < size; b += 1) data[b] = 33 + (kind === 'symlink' ? 0 : rint(90));
      if (kind === 'symlink') data.fill(0x61);
      entries.push({
        name: 'n' + i + (rnd() < 0.5 ? '.txt' : '.bin'),
        mode, ino: 100 + i, nlink: kind === 'dir' ? 2 : 1,
        mtime: rint(2000000000), data, rdevmajor: kind === 'char' || kind === 'block' ? rint(200) : 0,
        rdevminor: kind === 'char' || kind === 'block' ? rint(200) : 0,
        dev: 0o04001
      });
    }
    return entries;
  }
  for (let round = 0; round < 120; round += 1) {
    const entries = randomEntries(1 + rint(5));
    const which = round % 4;
    const archive = which === 0 ? newc(entries)
      : which === 1 ? newc(entries, { magic: '070702' })
      : which === 2 ? odc(entries)
      : binary(entries, { big: rnd() < 0.5 });
    const report = inspect(hex(archive));
    assert.equal(report.valid, true, 'random archive ' + round + ' is valid');
    assert.deepEqual(report.errors, [], 'random archive ' + round + ' has no errors');
    assert.equal(report.members.length, entries.length, 'random archive ' + round + ' member count');
    entries.forEach((entry, index) => {
      const item = report.members[index];
      const expectedKind = kinds.find(([mode]) => mode === entry.mode)[1];
      assert.equal(item.name, entry.name, 'random ' + round + ' name ' + index);
      assert.equal(item.kind, expectedKind, 'random ' + round + ' kind ' + index);
      assert.equal(item.size, entry.data.length, 'random ' + round + ' size ' + index);
      assert.equal(item.mtime, entry.mtime, 'random ' + round + ' mtime ' + index);
      assert.equal(item.ino, entry.ino, 'random ' + round + ' ino ' + index);
      if (which === 1 && expectedKind === 'file') assert.equal(item.checkStatus, 'ok', 'random crc check');
      if (which === 0 || which === 1) assert.equal(item.dataOffset % 4, 0, 'newc data alignment');
      else if (which === 3) assert.equal(item.dataOffset % 2, 0, 'binary data alignment');
    });
  }
}

// ---------- Catalog replay.
const lookup = (report, key) => {
  if (key === 'memberNames') return report.members.map((item) => item.name);
  if (key === 'memberSizes') return report.members.map((item) => item.size);
  if (key === 'memberModes') return report.members.map((item) => item.modeText);
  if (key === 'memberKinds') return report.members.map((item) => item.kind);
  if (key === 'memberKindTexts') return report.members.map((item) => item.kindText);
  if (key === 'memberOffsets') return report.members.map((item) => item.offset);
  if (key === 'memberDataOffsets') return report.members.map((item) => item.dataOffset);
  if (key === 'memberMtimes') return report.members.map((item) => item.mtimeText);
  if (key === 'memberUids') return report.members.map((item) => item.uid);
  if (key === 'memberGids') return report.members.map((item) => item.gid);
  if (key === 'memberNlinks') return report.members.map((item) => item.nlink);
  if (key === 'memberInos') return report.members.map((item) => item.ino);
  if (key === 'memberDevTexts') return report.members.map((item) => item.devText);
  if (key === 'memberRdevTexts') return report.members.map((item) => item.rdevText);
  if (key === 'memberLinkTargets') return report.members.map((item) => item.linkTarget);
  if (key === 'memberCheckStatuses') return report.members.map((item) => item.checkStatus);
  if (key === 'memberChecks') return report.members.map((item) => item.check);
  if (key === 'checksumRow') return report.rows[3][1];
  if (key === 'trailerRow') return report.rows[4][1];
  if (key === 'formatRow') return report.rows[0][1];
  return report[key];
};
const counts = { golden: 0, boundary: 0, validation: 0 };
let replayedFields = 0;
for (const testCase of record.testCases) {
  counts[testCase.kind] += 1;
  if (testCase.kind === 'validation' && testCase.expectedError !== undefined) {
    assert.equal(failure(testCase.input.text), testCase.expectedError, testCase.name + ': refusal text');
    replayedFields += 1;
    continue;
  }
  const report = inspect(testCase.input.text);
  for (const [key, expected] of Object.entries(testCase.expected)) {
    const actual = lookup(report, key);
    if (Array.isArray(expected)) assert.deepEqual(actual, expected, testCase.name + ': ' + key);
    else assert.equal(actual, expected, testCase.name + ': ' + key);
    replayedFields += 1;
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
assert.equal(record.added, '2026-12-21T23:58:00Z', 'added date');
assert.equal(record.sources.length, 4, 'four citations');
assert.deepEqual(record.sources.map((source) => source.url), [
  'https://man.freebsd.org/cgi/man.cgi?query=cpio&sektion=5&format=html',
  'https://docs.kernel.org/driver-api/early-userspace/buffer-format.html',
  'https://www.gnu.org/software/cpio/manual/cpio.html',
  'https://en.wikipedia.org/wiki/Cpio'
], 'source URLs');
for (const source of record.sources) assert.ok(source.title.length > 20, 'source title is specific');
assert.ok(record.method.length > 900, 'method text');
assert.ok(record.description.length > 150, 'description');
assert.ok(record.guidance.length < 520, 'guidance stays short');
assert.equal(record.aliases.length, new Set(record.aliases.map((alias) => alias.toLowerCase())).size, 'aliases are distinct');
for (const tag of ['encoding', 'file-format', 'archive', 'cpio', 'initramfs', 'analysis-validation']) {
  assert.ok(record.tags.includes(tag), 'tag: ' + tag);
}
assert.equal(html.includes('id="cpio-form"'), true, 'the form has an id');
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
assert.equal(catalog.tools.length, 3164, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2902, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Encoding').length, 83, 'Encoding count');

console.log(`${slug}: ${record.testCases.length} catalog cases (${replayedFields} fields), ` +
  `${fixtureNames.length} GNU cpio fixtures, synthetic layouts, 120 random round trips and page contract ok`);
