/* ext4 inode decoder: the little-endian field layout, mode and flag decoding,
   the timestamp epoch and nanosecond words, the extent tree root, fast symlinks
   and block pointers, checked against debugfs 1.47.2 output for real mke2fs
   images and against an independent inode writer for every boundary. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'ext4-inode-decoder';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* ext4-inode-core:start */';
const endMarker = '/* ext4-inode-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(core), 'the core stays free of DOM access');
const C = vm.runInThisContext('(function(){\n' + core + '\nreturn Ext4InodeCore;\n})')();

const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record exists');
const vectors = JSON.parse(fs.readFileSync(path.join(root, 'tests/fixtures/ext4_inode_vectors.json'), 'utf8'));

const plain = (value) => JSON.parse(JSON.stringify(value));
const inspect = (text) => plain(C.inspect(text));
const inspectBytes = (bytes) => plain(C.inspectBytes(bytes));
const failure = (text) => {
  try { inspect(text); } catch (error) { return error.message; }
  return null;
};
const hex = (buffer) => Buffer.from(buffer).toString('hex');
const bytes = (text) => Buffer.from(text, 'hex');
const rowOf = (report, label) => {
  const hit = report.rows.find((row) => row[0] === label);
  return hit ? hit[1] : null;
};
const commas = (value) => String(value).replace(/\B(?=(\d{3})+(?!\d))/g, ',');

// ---------- Parse the recorded debugfs stat output (the oracle) field by field.
function parseDebugfs(text) {
  const out = { times: {} };
  const header = text.match(/Inode: \d+\s+Type: (\S+)\s+Mode:\s+(\d+)\s+Flags:\s+0x([0-9a-f]+)/);
  assert.ok(header, 'debugfs header parsed');
  out.type = header[1];
  out.mode = parseInt(header[2], 8);
  out.flags = parseInt(header[3], 16);
  const gen = text.match(/Generation:\s+(\d+)\s+Version:\s+0x([0-9a-f]+)(?::([0-9a-f]+))?/);
  assert.ok(gen, 'generation parsed');
  out.generation = Number(gen[1]);
  out.version = gen[3] === undefined ? { low: parseInt(gen[2], 16), high: null } : { low: parseInt(gen[3], 16), high: parseInt(gen[2], 16) };
  const owner = text.match(/User:\s+(\d+)\s+Group:\s+(\d+)(?:\s+Project:\s+(\d+))?\s+Size:\s+(\d+)/);
  assert.ok(owner, 'owner parsed');
  out.uid = Number(owner[1]);
  out.gid = Number(owner[2]);
  out.projId = owner[3] === undefined ? null : Number(owner[3]);
  out.size = Number(owner[4]);
  const acl = text.match(/File ACL:\s+(\d+)/);
  out.acl = acl ? Number(acl[1]) : null;
  const links = text.match(/Links:\s+(\d+)\s+Blockcount:\s+(\d+)/);
  assert.ok(links, 'links parsed');
  out.links = Number(links[1]);
  out.blocks = Number(links[2]);
  const extra = text.match(/Size of extra inode fields:\s+(\d+)/);
  out.extraIsize = extra ? Number(extra[1]) : null;
  const csum = text.match(/Inode checksum:\s+0x([0-9a-f]+)/);
  out.checksum = csum ? parseInt(csum[1], 16) : null;
  const link = text.match(/Fast link dest: "(.*)"/);
  out.fastLink = link ? link[1] : null;
  const timeRe = /(?:^|\n)\s*(ctime|atime|mtime|crtime|dtime): 0x([0-9a-f]+)(?::\(?([0-9a-f]+)\)?)? -- (.*)/g;
  let m;
  while ((m = timeRe.exec(text)) !== null) {
    const lo = parseInt(m[2], 16);
    const extraWord = m[3] === undefined ? null : parseInt(m[3], 16);
    const signed = lo >= 0x80000000 ? lo - 4294967296 : lo;
    const epoch = extraWord === null ? 0 : extraWord & 3;
    const nanos = extraWord === null ? 0 : (extraWord >>> 2) & 0x3fffffff;
    out.times[m[1]] = { seconds: signed + epoch * 4294967296, nanos, extra: extraWord, date: m[4].trim() };
  }
  const extLine = text.match(/EXTENTS:\n(.*)/);
  if (extLine) {
    const items = extLine[1].trim().split(/,\s*/);
    out.extents = items.map((item) => {
      const pair = item.match(/^\(([^)]+)\):(\d+)$/);
      assert.ok(pair, 'extent token: ' + item);
      return { tag: pair[1], block: Number(pair[2]) };
    });
  }
  const blockLine = text.match(/(?:^|\n)BLOCKS:\n([\s\S]*?)(?:\nTOTAL:|\n\n|$)/);
  if (blockLine) {
    out.blocksList = blockLine[1].trim().split(/,\s*/).map((item) => {
      const pair = item.match(/^\(([^)]+)\):(\d+)$/);
      assert.ok(pair, 'block token: ' + item);
      return { tag: pair[1], block: Number(pair[2]) };
    });
  }
  return out;
}

function isoFromSeconds(seconds, nanos) {
  const date = new Date(seconds * 1000);
  const two = (n) => (n < 10 ? '0' : '') + n;
  let year = String(date.getUTCFullYear());
  while (year.length < 4) year = '0' + year;
  let text = `${year}-${two(date.getUTCMonth() + 1)}-${two(date.getUTCDate())} `
    + `${two(date.getUTCHours())}:${two(date.getUTCMinutes())}:${two(date.getUTCSeconds())}`;
  if (nanos) text += '.' + String(nanos).padStart(9, '0');
  return text + ' UTC';
}

const typeMap = { regular: 'Regular file', directory: 'Directory', symlink: 'Symbolic link' };

for (const [name, fixture] of Object.entries(vectors.fixtures)) {
  const report = inspect(fixture.hex);
  if (fixture.hex === '00'.repeat(fixture.hex.length / 2)) {
    assert.equal(report.headline, 'Unused inode', name + ': unused');
    assert.equal(report.blank, true, name + ': blank flag');
    continue;
  }
  const dbg = parseDebugfs(fixture.debugfs);
  assert.equal(report.headline, typeMap[dbg.type], name + ': type');
  assert.equal(report.mode, dbg.mode | (dbg.type === 'regular' ? 0x8000 : dbg.type === 'directory' ? 0x4000 : 0xa000), name + ': raw mode');
  assert.equal(report.modeOctal, '0' + (dbg.mode).toString(8), name + ': mode text matches debugfs');
  assert.equal(report.uid, dbg.uid, name + ': uid');
  assert.equal(report.gid, dbg.gid, name + ': gid');
  assert.equal(report.projId, dbg.projId, name + ': project id');
  assert.equal(report.size, dbg.size, name + ': size');
  assert.equal(report.links, dbg.links, name + ': links');
  assert.equal(report.blocksTotal, dbg.blocks, name + ': block count');
  assert.equal(report.flags, dbg.flags, name + ': flags');
  assert.equal(report.generation, dbg.generation, name + ': generation');
  assert.equal(report.versionOsd1, dbg.version.low, name + ': version low');
  if (dbg.version.high !== null) assert.equal(report.versionHi, dbg.version.high, name + ': version high');
  assert.equal(report.aclBlock, dbg.acl, name + ': file ACL block');
  assert.equal(report.extraIsize, dbg.extraIsize, name + ': extra isize');
  if (dbg.checksum !== null) assert.equal(report.checksum, dbg.checksum, name + ': checksum');
  assert.equal(report.blocksIsSectors, (dbg.flags & 0x40000) === 0, name + ': block unit');

  for (const field of ['mtime', 'ctime', 'atime']) {
    const t = dbg.times[field];
    assert.ok(t, name + ': debugfs time ' + field);
    assert.equal(report[field], t.seconds, name + ': ' + field + ' seconds');
    assert.equal(report[field + 'Nanos'], t.nanos, name + ': ' + field + ' nanos');
    assert.equal(report[field + 'Text'], isoFromSeconds(t.seconds, t.nanos), name + ': ' + field + ' text');
  }
  if (dbg.times.crtime) {
    assert.equal(report.crtime, dbg.times.crtime.seconds, name + ': crtime seconds');
    assert.equal(report.crtimeNanos, dbg.times.crtime.nanos, name + ': crtime nanos');
    assert.equal(rowOf(report, 'Created (crtime)'), isoFromSeconds(dbg.times.crtime.seconds, dbg.times.crtime.nanos), name + ': crtime row');
  } else if (report.extraIsize === null || report.extraIsize < 24) {
    assert.equal(report.crtime, null, name + ': crtime absent');
    assert.equal(rowOf(report, 'Created (crtime)'), null, name + ': no crtime row');
  }
  if (dbg.times.dtime) {
    assert.equal(report.dtime, dbg.times.dtime.seconds, name + ': dtime seconds');
    assert.equal(rowOf(report, 'Deleted (dtime)'), isoFromSeconds(dbg.times.dtime.seconds, 0), name + ': dtime row');
  } else {
    assert.equal(rowOf(report, 'Deleted (dtime)'), null, name + ': no dtime row');
  }
  if (dbg.fastLink !== null) {
    assert.equal(report.symlinkTarget, dbg.fastLink, name + ': fast symlink target');
    assert.equal(rowOf(report, 'Symlink target'), '"' + dbg.fastLink + '"', name + ': symlink row');
  }
  if (dbg.extents) {
    const header = report.extentItems[0];
    assert.ok(header.startsWith('header: magic 0xf30a'), name + ': extent header');
    if (header.includes('depth 0')) {
      assert.equal(report.extentItems.length, 1 + dbg.extents.length, name + ': extent count');
      dbg.extents.forEach((extent, index) => {
        assert.equal(report.extentItems[index + 1],
          `extent ${index}: logical block ${commas(extent.tag)}, 1 block, initialized, physical block ${commas(extent.block)}`,
          name + ': extent ' + index);
      });
    } else {
      const etb = dbg.extents.find((item) => item.tag === 'ETB0');
      assert.ok(etb, name + ': depth-1 ETB0 block');
      assert.ok(report.extentItems[1].includes('node at block ' + commas(etb.block)), name + ': index leaf block');
    }
  }
  if (dbg.blocksList) {
    const direct0 = dbg.blocksList.find((item) => item.tag === '0');
    if (direct0) {
      assert.ok(report.blockItems.includes('direct 0 -> block ' + commas(direct0.block)), name + ': direct block 0');
    }
    const ind = dbg.blocksList.find((item) => item.tag === 'IND');
    if (ind) {
      assert.ok(report.blockItems.includes('indirect (slot 12) -> block ' + commas(ind.block)), name + ': indirect pointer');
    }
    const dind = dbg.blocksList.find((item) => item.tag === 'DIND');
    if (dind) {
      assert.ok(report.blockItems.includes('double indirect (slot 13) -> block ' + commas(dind.block)), name + ': double indirect pointer');
    }
  }
}
assert.equal(Object.keys(vectors.fixtures).length, 13, 'thirteen recorded debugfs fixtures');

// ---------- Independent inode writer, from the documented offsets.
function buildInode(overrides = {}) {
  const length = overrides.length || 256;
  const b = Buffer.alloc(length, 0);
  const w16 = (off, v) => b.writeUInt16LE(v & 0xffff, off);
  const w32 = (off, v) => b.writeUInt32LE(v >>> 0, off);
  const o = {
    mode: 0x81a4, uid: 0, gid: 0, sizeLo: 0, sizeHi: 0, atime: 0, ctime: 0, mtime: 0,
    dtime: 0, links: 1, blocksLo: 0, blocksHi: 0, flags: 0, osd1: 0, generation: 0,
    aclLo: 0, aclHi: 0, extraIsize: 32, atimeExtra: 0, ctimeExtra: 0, mtimeExtra: 0,
    crtime: 0, crtimeExtra: 0, versionHi: 0, projid: 0, checksumLo: 0, checksumHi: 0,
    ...overrides
  };
  w16(0x00, o.mode);
  w16(0x02, o.uid & 0xffff); w16(0x18, o.gid & 0xffff);
  w32(0x04, o.sizeLo); w32(0x08, o.atime); w32(0x0c, o.ctime); w32(0x10, o.mtime); w32(0x14, o.dtime);
  w16(0x1a, o.links); w32(0x1c, o.blocksLo); w32(0x20, o.flags); w32(0x24, o.osd1);
  w32(0x64, o.generation); w32(0x68, o.aclLo); w32(0x6c, o.sizeHi);
  w16(0x74, o.blocksHi); w16(0x76, o.aclHi); w16(0x78, o.uid >> 16); w16(0x7a, o.gid >> 16);
  w16(0x7c, o.checksumLo);
  if (length >= 0x82) {
    w16(0x80, o.extraIsize); w16(0x82, o.checksumHi);
    w32(0x84, o.ctimeExtra); w32(0x88, o.mtimeExtra); w32(0x8c, o.atimeExtra);
    w32(0x90, o.crtime); w32(0x94, o.crtimeExtra);
    w32(0x98, o.versionHi); w32(0x9c, o.projid);
  }
  if (o.pointers) for (const [slot, value] of Object.entries(o.pointers)) w32(0x28 + Number(slot) * 4, value);
  if (o.blockBytes) Buffer.from(o.blockBytes, 'utf8').copy(b, 0x28);
  if (o.extent) {
    const h = o.extent.header;
    w16(0x28, h.magic); w16(0x2a, h.entries); w16(0x2c, h.max); w16(0x2e, h.depth); w32(0x30, h.gen);
    (o.extent.entries || []).forEach((entry, i) => {
      const base = 0x34 + i * 12;
      if (h.depth === 0) {
        w32(base, entry.logical); w16(base + 4, entry.len);
        w16(base + 6, entry.startHi || 0); w32(base + 8, entry.startLo);
      } else {
        w32(base, entry.logical); w32(base + 4, entry.leafLo); w16(base + 8, entry.leafHi || 0);
      }
    });
  }
  return hex(b);
}

// The recorded example is the shipped EXAMPLE constant.
const exampleHex = vectors.fixtures['ext4-file'].hex;
assert.ok(html.includes(exampleHex), 'the page ships the recorded hello.txt inode as its example');

// ---------- Synthetic boundaries.
{
  const r = inspect(buildInode({ atime: 0x80000000, atimeExtra: 1 | (123456789 << 2), mtime: 0xffffffff, mtimeExtra: 0 }));
  assert.equal(r.atime, 2147483648, 'epoch bit adds 2^32');
  assert.equal(r.atimeNanos, 123456789, 'nanoseconds live in the upper 30 bits');
  assert.equal(r.atimeText, '2038-01-19 03:14:08.123456789 UTC');
  assert.equal(r.mtime, -1, 'a 32-bit all-ones time is 1969-12-31 23:59:59');
  assert.equal(r.mtimeText, '1969-12-31 23:59:59 UTC');
  assert.equal(r.ctimeText, '1970-01-01 00:00:00 UTC');
}
{
  const r = inspect(buildInode({ mtime: 0xffffffff, mtimeExtra: 3 | (999999999 << 2) }));
  assert.equal(r.mtime, 12884901887);
  assert.equal(r.mtimeNanos, 999999999);
  assert.equal(r.mtimeText, '2378-04-22 19:24:47.999999999 UTC');
}
{
  const r = inspect(buildInode({ links: 0, dtime: 0 }));
  assert.deepEqual(r.warnings, ['Link count is 0 without a deletion time: this inode is unlinked or orphaned.']);
  const ok = inspect(buildInode({ links: 2, dtime: 5 }));
  assert.deepEqual(ok.warnings, ['dtime is set while the link count is above zero: on older ext2/3 filesystems i_dtime holds the next orphan-list inode, not a deletion time.']);
  assert.equal(rowOf(ok, 'Deleted (dtime)'), '1970-01-01 00:00:05 UTC');
}
{
  const r = inspect(buildInode({ flags: 0x200000, mode: 0x81a4 }));
  assert.ok(r.warnings[0].startsWith('EXT4_EA_INODE_FL is set:'));
  assert.equal(r.warnings.length, 1);
}
{
  const r = inspect(buildInode({ flags: 0x80000, sizeLo: 100, extent: { header: { magic: 0xf30a, entries: 1, max: 4, depth: 0, gen: 0 }, entries: [{ logical: 0, len: 32770, startLo: 100 }] } }));
  assert.equal(r.extentItems[1], 'extent 0: logical block 0, 2 blocks, uninitialized, physical block 100');
  const max = inspect(buildInode({ flags: 0x80000, extent: { header: { magic: 0xf30a, entries: 1, max: 4, depth: 0, gen: 0 }, entries: [{ logical: 0, len: 32768, startLo: 8 }] } }));
  assert.equal(max.extentItems[1], 'extent 0: logical block 0, 32,768 blocks, initialized, physical block 8');
}
{
  const r = inspect(buildInode({ flags: 0x80000, extent: { header: { magic: 0xf30a, entries: 5, max: 4, depth: 0, gen: 0 }, entries: [
    { logical: 0, len: 1, startLo: 10 }, { logical: 1, len: 1, startLo: 11 },
    { logical: 2, len: 1, startLo: 12 }, { logical: 3, len: 1, startLo: 13 }
  ] } }));
  assert.deepEqual(r.warnings, [
    'The extent header claims 5 entries but only 4 fit in the 60-byte i_block; the first 4 are decoded.',
    'eh_entries (5) is above eh_max (4).'
  ]);
  assert.equal(r.extentItems.length, 5, 'header plus the four decoded entries');
}
{
  const r = inspect(buildInode({ flags: 0x80000, extent: { header: { magic: 0xf30a, entries: 1, max: 4, depth: 2, gen: 7 }, entries: [{ logical: 0, leafLo: 1204, leafHi: 0 }] } }));
  assert.equal(r.extentItems[1], 'index 0: covers logical blocks from 0 -> node at block 1,204');
  assert.ok(r.notes[0].includes('depth 2'));
  const deep = inspect(buildInode({ flags: 0x80000, extent: { header: { magic: 0xf30a, entries: 0, max: 4, depth: 6, gen: 0 } } }));
  assert.ok(deep.warnings.includes('The extent tree depth is 6, above the documented maximum of 5.'));
}
{
  const r = inspect(buildInode({ sizeLo: 4096, blocksLo: 8, pointers: { 0: 0, 12: 48, 13: 51, 14: 0x12345678 } }));
  assert.deepEqual(r.blockItems, [
    'indirect (slot 12) -> block 48',
    'double indirect (slot 13) -> block 51',
    'triple indirect (slot 14) -> block 305,419,896'
  ]);
  const hole = inspect(buildInode({ sizeLo: 4096 }));
  assert.deepEqual(hole.notes, ['The size is 4,096 bytes but no block pointers are set: the file may be all holes.']);
  const decoy = inspect(buildInode({ pointers: { 0: 0x1234f30a } }));
  assert.ok(decoy.notes.includes('i_block begins with the extent magic 0xF30A, but the extents flag is not set; the pointer list is read instead.'));
}
{
  const sixty = 'a'.repeat(60);
  const r = inspect(buildInode({ mode: 0xa1ff, sizeLo: 60, blocksLo: 0, flags: 0, blockBytes: sixty }));
  assert.equal(r.symlinkTarget, sixty, 'a 60-byte target fits the inline area');
  assert.deepEqual(r.warnings, []);
  const long = inspect(buildInode({ mode: 0xa1ff, sizeLo: 70, blocksLo: 0, flags: 0, blockBytes: sixty }));
  assert.equal(long.symlinkTarget, sixty, 'a longer size still shows the 60 inline bytes');
  assert.deepEqual(long.warnings, ['The symbolic link size (70 bytes) exceeds the 60-byte inline target area while i_blocks is 0.']);
}
{
  const r = inspect(buildInode({ length: 128, mode: 0x81a4, uid: 5, gid: 6, sizeLo: 17, blocksLo: 8, pointers: { 0: 45 } }));
  assert.equal(r.extraIsize, null, '128-byte record has no extra field');
  assert.equal(r.projId, null);
  assert.equal(r.crtime, null);
  assert.equal(rowOf(r, 'Extra inode size'), 'not present (128-byte record)');
  assert.equal(rowOf(r, 'Created (crtime)'), null);
  assert.equal(rowOf(r, 'Checksum'), '0x00000000');
}
{
  // extra words are ignored when they lie past i_extra_isize.
  const r = inspect(buildInode({ extraIsize: 8, crtime: 1768478400, crtimeExtra: 123, projid: 99, versionHi: 7, mtime: 0, mtimeExtra: 123456789 << 2 }));
  assert.equal(r.mtimeNanos, 0, 'mtime extra at 0x88 needs extra_isize 12');
  assert.equal(r.atimeNanos, 0);
  assert.equal(r.crtime, null, 'crtime needs extra_isize 24');
  assert.equal(r.projId, null);
  assert.equal(r.versionHi, null, 'version_hi at 0x98 needs extra_isize 28');
}
{
  const r = inspect(buildInode({ extraIsize: 28, crtime: 1768478400, crtimeExtra: 1 | (500 << 2), versionHi: 7, projid: 99 }));
  assert.equal(r.crtime, 1768478400 + 4294967296, 'crtime epoch bit adds 2^32');
  assert.equal(r.crtimeNanos, 500);
  assert.equal(r.versionHi, 7);
  assert.equal(r.projId, null, 'projid at 0x9C needs extra_isize 32');
  assert.equal(r.versionText, '0x00000007:00000000');
}
{
  const r = inspect(buildInode({ uid: 3, gid: 4, aclLo: 0x89abcdef, aclHi: 2, checksumLo: 0xbeef, checksumHi: 0x1234 }));
  assert.equal(r.aclBlock, 0x289abcdef, 'ACL block combines the high 16 bits');
  assert.equal(rowOf(r, 'File ACL block'), '10,899,672,559');
  assert.equal(r.checksum, 0x1234beef, 'checksum high half');
  assert.equal(rowOf(r, 'Checksum'), '0x1234beef');
}
{
  const r = inspect(buildInode({ flags: 0x80000, sizeLo: 17 }));
  assert.equal(r.blockHeading, 'Extent tree');
  const inline = inspect(buildInode({ flags: 0x10000000 | 0x80000 }));
  assert.equal(inline.blockHeading, 'Inline data');
  assert.ok(inline.warnings.includes('Both the extents and inline_data flags are set; i_block cannot be both an extent tree and inline data.'));
}
{
  const r = inspect(buildInode({ flags: 0x40000, blocksLo: 0xffffffff, blocksHi: 0xffff }));
  assert.equal(r.blocksTotal, 0xffffffff + 0xffff * 4294967296);
  assert.equal(r.blocksIsSectors, false);
}

// ---------- Refusals.
assert.equal(failure(''), 'Paste an ext4 inode record as hexadecimal: 128 bytes (256 hex digits) for an ext2 inode or 256 bytes (512 hex digits) for an ext4 inode.');
assert.equal(failure('   \n  '), 'Paste an ext4 inode record as hexadecimal: 128 bytes (256 hex digits) for an ext2 inode or 256 bytes (512 hex digits) for an ext4 inode.');
assert.equal(failure('zz'), '"zz" is not hexadecimal; paste the hex bytes only.');
assert.equal(failure('213'), 'The hex digits must come in pairs; "213" has an odd count.');
assert.equal(failure('ab'.repeat(127)), 'An ext4 inode record is at least 128 bytes (256 hex digits); 127 bytes were given.');
assert.equal(failure('ab'.repeat(4097)), 'Inode records are read from up to 4096 bytes; more were pasted.');
assert.equal(failure('0a'), 'An ext4 inode record is at least 128 bytes (256 hex digits); 1 byte was given.');
assert.equal(failure('0x'), 'Paste an ext4 inode record as hexadecimal: 128 bytes (256 hex digits) for an ext2 inode or 256 bytes (512 hex digits) for an ext4 inode.');
{
  const spaced = exampleHex.match(/../g).join(' ');
  assert.equal(inspect(spaced).size, 17, 'spaced hex accepted');
  assert.equal(inspect('0x' + spaced.replace(/ /g, ',0x')).size, 17, '0x prefixes and commas accepted');
  assert.equal(inspect(exampleHex.toUpperCase()).size, 17, 'uppercase accepted');
  assert.equal(inspect(exampleHex.match(/.{1,64}/g).join('\n')).size, 17, 'line breaks accepted');
}

// ---------- Catalog replay.
const lookup = (report, key) => {
  if (key === 'errors') return report.errors;
  if (key === 'warnings') return report.warnings;
  if (key === 'notes') return report.notes;
  if (key.startsWith('row:')) return rowOf(report, key.slice(4));
  return report[key];
};
const counts = { golden: 0, boundary: 0, validation: 0 };
for (const testCase of record.testCases) {
  counts[testCase.kind] += 1;
  if (testCase.kind === 'validation' && testCase.expectedError !== undefined) {
    assert.equal(failure(testCase.input.hex), testCase.expectedError, testCase.name + ': refusal text');
    continue;
  }
  const report = inspect(testCase.input.hex);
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
assert.equal(record.category, 'System', 'category');
assert.equal(record.subcategory, 'Analysis & validation', 'subcategory');
assert.equal(record.listed, true, 'listed');
assert.equal(record.risk, 'low', 'risk');
assert.equal(record.maturity, 'draft', 'maturity');
assert.equal(record.reviewedAt, null, 'unreviewed');
assert.equal(record.added, '2026-12-20T06:05:00Z', 'added date');
assert.equal(record.sources.length, 3, 'three citations');
assert.deepEqual(record.sources.map((source) => source.url), [
  'https://docs.kernel.org/filesystems/ext4/inodes.html',
  'https://docs.kernel.org/filesystems/ext4/ifork.html',
  'https://man7.org/linux/man-pages/man8/debugfs.8.html'
], 'source URLs');
for (const source of record.sources) assert.ok(source.title.length > 20, 'source title is specific');
assert.ok(record.method.length > 900, 'method text');
assert.ok(record.description.length > 150, 'description');
assert.ok(record.guidance.length < 520, 'guidance stays short');
assert.equal(record.aliases.length, new Set(record.aliases.map((alias) => alias.toLowerCase())).size, 'aliases are distinct');
for (const tag of ['system', 'ext4', 'inode', 'filesystem', 'ext2', 'ext3', 'extent-tree', 'decoder', 'analysis-validation']) {
  assert.ok(record.tags.includes(tag), 'tag: ' + tag);
}
assert.equal(html.includes('id="ext4-inode-form"'), true, 'the form has an id');
assert.equal(/<button(?![^>]*\btype=)/.test(html), false, 'every button carries a type');
const ids = [...html.matchAll(/\sid="([^"]+)"/g)].map((match) => match[1]);
assert.equal(new Set(ids).size, ids.length, 'ids are unique');
assert.ok(!/https?:\/\/(?!www\.w3\.org\/2000\/svg)/.test(html), 'no off-site URLs in the page');
assert.ok(html.includes('novalidate'), 'the form is novalidate');
assert.ok(/<label[^>]*for="hex"/.test(html), 'the textarea is labelled');
assert.ok(html.includes('aria-live="polite"'), 'results are announced');
assert.ok(html.includes('role="alert"'), 'errors are announced');
assert.ok(html.includes('min-height:44px'), 'the buttons keep a 44 px target');
assert.ok(/Ctrl\+Enter/.test(html), 'the shortcut is documented');
assert.ok(/event\.ctrlKey \|\| event\.metaKey/.test(html), 'the shortcut is wired');
assert.ok(html.includes('id="example"'), 'the example button exists');
assert.ok(html.includes('tool-sources li,.tool-sources a{overflow-wrap:anywhere}'), 'source titles wrap');
assert.ok(!/form\.action|fetch\(|XMLHttpRequest/.test(html), 'the page never sends the record');
assert.ok(!/innerHTML|outerHTML|document\.write/.test(html), 'the page builds no HTML strings');

// Growth pins for this cycle.
assert.equal(catalog.tools.length, 3150, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2888, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'System').length, 84, 'System count');

console.log(`${slug}: ${record.testCases.length} catalog cases, ${Object.keys(vectors.fixtures).length} debugfs fixtures, synthetic layouts, defects and page contract ok`);
