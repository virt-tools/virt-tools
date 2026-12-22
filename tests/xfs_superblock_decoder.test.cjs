/* XFS superblock decoder: the primary superblock at byte 0, the big-endian
   fs/xfs/libxfs/xfs_format.h layout (crc32c little-endian), version 4 and 5
   feature rules, geometry validation and every catalog case. The synthetic
   writer below builds superblocks from the documented offsets, not from the
   page's core; the fixtures under tests/fixtures are read back against
   xfs_db 6.13.0 (xfsprogs 6.13.0-2+deb13u1) `sb 0` / `p` output and libmagic. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'xfs-superblock-decoder';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* xfs-superblock-core:start */';
const endMarker = '/* xfs-superblock-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(core), 'the core stays free of DOM access');
const C = vm.runInThisContext('(function(){\n' + core + '\nreturn XfsSuperblockCore;\n})')();

const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record exists');
const vectors = JSON.parse(fs.readFileSync(path.join(root, 'tests/fixtures/xfs_superblock_vectors.json'), 'utf8'));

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
const uuidBytes = (text) => {
  const clean = text.replace(/-/g, '');
  assert.equal(clean.length, 32, 'uuid text');
  return Buffer.from(clean, 'hex');
};

// ---------- Independent crc32c (Castagnoli), XFS seed/XOR convention.
const CRC_POLY = 0x82f63b78;
const CRC_TABLE = (() => {
  const table = [];
  for (let i = 0; i < 256; i += 1) {
    let value = i;
    for (let k = 0; k < 8; k += 1) value = (value & 1) ? ((value >>> 1) ^ CRC_POLY) : (value >>> 1);
    table.push(value >>> 0);
  }
  return table;
})();
function crc32c(buffer, initial = 0xffffffff) {
  let crc = initial >>> 0;
  for (const byte of buffer) crc = ((crc >>> 8) ^ CRC_TABLE[(crc ^ byte) & 0xff]) >>> 0;
  return crc;
}
const hex32 = (value) => '0x' + (value >>> 0).toString(16).padStart(8, '0');
const swap32 = (value) => (((value & 0xff) << 24) | ((value & 0xff00) << 8)
  | ((value >>> 8) & 0xff00) | ((value >>> 24) & 0xff)) >>> 0;

// ---------- Independent superblock writer, from the documented offsets.
const NULLFSINO = 0xffffffffffffffffn;
function buildSb(overrides = {}) {
  const o = {
    blocksize: 4096, sectsize: 512, inodesize: 512, blocklog: 12, sectlog: 9, inodelog: 9,
    inopblog: 3, inopblock: 8, agblocks: 25600, agcount: 4, dblocks: 102400, agblklog: 15,
    rextsize: 1, rblocks: 0, rextents: 0, rextslog: 0, rbmblocks: 0, frextents: 0,
    imax_pct: 25, icount: 128, ifree: 126, fdblocks: 100000, logstart: 8, logblocks: 1024,
    rootino: 128, rbmino: NULLFSINO, rsumino: NULLFSINO, label: 'TESTVOL',
    uuid: '12345678-1234-5678-9abc-1234567890ab', versionnum: 0xb4a5,
    features2: 0x38a, bad_features2: 0x38a, ro_compat: 0x0f, incompat: 0x2b,
    compat: 0, log_incompat: 0, inoalignmt: 8, unit: 0, width: 0, dirblklog: 0,
    qflags: 0, flags: 0, shared_vn: 0, inprogress: 0, spino_align: 8,
    logsectlog: 0, logsectsize: 0, logsunit: 0, uquotino: NULLFSINO, gquotino: NULLFSINO,
    pquotino: NULLFSINO, lsn: 0, meta_uuid: null, patches: [], tamper: null, ...overrides
  };
  const b = Buffer.alloc(o.sectsize);
  const w8 = (off, v) => b.writeUInt8(v & 0xff, off);
  const w16 = (off, v) => b.writeUInt16BE(v & 0xffff, off);
  const w32 = (off, v) => b.writeUInt32BE(v >>> 0, off);
  const w64 = (off, v) => b.writeBigUInt64BE(BigInt(v), off);
  const text = (off, width, value) => {
    const raw = Buffer.from(value || '', 'utf8');
    assert.ok(raw.length <= width, 'text fits field');
    raw.copy(b, off);
  };
  w32(0x00, 0x58465342); w32(0x04, o.blocksize); w64(0x08, o.dblocks);
  w64(0x10, o.rblocks); w64(0x18, o.rextents);
  uuidBytes(o.uuid).copy(b, 0x20);
  w64(0x30, o.logstart); w64(0x38, o.rootino); w64(0x40, o.rbmino); w64(0x48, o.rsumino);
  w32(0x50, o.rextsize); w32(0x54, o.agblocks); w32(0x58, o.agcount);
  w32(0x5c, o.rbmblocks); w32(0x60, o.logblocks);
  w16(0x64, o.versionnum); w16(0x66, o.sectsize); w16(0x68, o.inodesize); w16(0x6a, o.inopblock);
  text(0x6c, 12, o.label);
  w8(0x78, o.blocklog); w8(0x79, o.sectlog); w8(0x7a, o.inodelog); w8(0x7b, o.inopblog);
  w8(0x7c, o.agblklog); w8(0x7d, o.rextslog); w8(0x7e, o.inprogress); w8(0x7f, o.imax_pct);
  w64(0x80, o.icount); w64(0x88, o.ifree); w64(0x90, o.fdblocks); w64(0x98, o.frextents);
  w64(0xa0, o.uquotino); w64(0xa8, o.gquotino); w16(0xb0, o.qflags);
  w8(0xb2, o.flags); w8(0xb3, o.shared_vn); w32(0xb4, o.inoalignmt);
  w32(0xb8, o.unit); w32(0xbc, o.width); w8(0xc0, o.dirblklog);
  w8(0xc1, o.logsectlog); w16(0xc2, o.logsectsize); w32(0xc4, o.logsunit);
  w32(0xc8, o.features2); w32(0xcc, o.bad_features2);
  if ((o.versionnum & 0xf) === 5) {
    w32(0xd0, o.compat); w32(0xd4, o.ro_compat); w32(0xd8, o.incompat); w32(0xdc, o.log_incompat);
    w32(0xe0, 0);
    w32(0xe4, o.spino_align); w64(0xe8, o.pquotino); w64(0xf0, o.lsn);
    uuidBytes(o.meta_uuid || o.uuid).copy(b, 0xf8);
  }
  for (const [off, kind, value] of o.patches) {
    if (kind === 'u8') w8(off, value);
    else if (kind === 'u16') w16(off, value);
    else if (kind === 'u64') w64(off, value);
    else w32(off, value);
  }
  if ((o.versionnum & 0xf) === 5) {
    // the checksum covers the whole sector with the crc field zeroed
    const crc = crc32c(b);
    b.writeUInt32LE((~crc) >>> 0, 0xe0);
  }
  if (o.tamper) o.tamper(b);
  return b;
}

// ---------- xfs_db 6.13 oracle parsing for the fixtures.
function parseOracle(text) {
  const map = new Map();
  for (const line of text.split('\n')) {
    const match = /^([a-z0-9_]+) = (.*)$/.exec(line);
    if (match) map.set(match[1], match[2]);
  }
  return map;
}
const oracleInt = (map, key) => {
  const raw = map.get(key);
  assert.ok(raw !== undefined, 'oracle field ' + key);
  if (raw === 'null') return null;
  return Number(raw.split(' ')[0]);
};
function oracleLabel(raw) {
  const match = /^"(.*)"$/.exec(raw);
  assert.ok(match, 'oracle fname quoted');
  return match[1].split('\\000')[0] || null;
}
const expectedFixtures = {
  'xfs-v5-4k': { version: 5, label: 'TESTVOL', uuid: '12345678-1234-5678-9abc-1234567890ab', length: 512 },
  'xfs-v5-1k': { version: 5, label: 'TINYBLK', uuid: '22345678-1234-5678-9abc-1234567890ac', length: 512 },
  'xfs-v5-4ksector': { version: 5, label: 'SECT4K', uuid: '32345678-1234-5678-9abc-1234567890ad', length: 4096 },
  'xfs-v4': { version: 4, label: 'V4VOL', uuid: '42345678-1234-5678-9abc-1234567890ae', length: 512 },
  'xfs-v5-metauuid': { version: 5, label: 'META', uuid: '52345678-1234-5678-9abc-1234567890af', length: 512 }
};
assert.deepEqual(Object.keys(vectors.fixtures).sort(), Object.keys(expectedFixtures).sort(), 'fixture list');
for (const [name, fixture] of Object.entries(vectors.fixtures)) {
  const expected = expectedFixtures[name];
  const oracle = parseOracle(fixture.xfsDb);
  const image = bytes(fixture.hex);
  assert.equal(image.length, expected.length, name + ': fixture length');
  const report = inspect(fixture.hex);
  assert.equal(report.byteCount, expected.length, name + ': byte count');
  assert.equal(report.superblockOffset, 0, name + ': superblock at byte 0');
  assert.equal(report.magic, 0x58465342, name + ': magic');
  assert.equal(report.magicHex, '0x58465342', name + ': magic text');
  assert.equal(report.version, oracleInt(oracle, 'versionnum') & 0xf, name + ': version');
  assert.equal(report.version, expected.version, name + ': expected version');
  assert.equal(report.versionnum, oracleInt(oracle, 'versionnum'), name + ': versionnum');
  assert.equal(report.label, oracleLabel(oracle.get('fname')), name + ': label');
  assert.equal(report.label, expected.label, name + ': expected label');
  assert.equal(report.uuid, oracle.get('uuid'), name + ': UUID');
  assert.equal(report.uuid, expected.uuid, name + ': expected UUID');
  assert.equal(report.blocksize, oracleInt(oracle, 'blocksize'), name + ': blocksize');
  assert.equal(report.blocklog, oracleInt(oracle, 'blocklog'), name + ': blocklog');
  assert.equal(report.sectsize, oracleInt(oracle, 'sectsize'), name + ': sectsize');
  assert.equal(report.sectlog, oracleInt(oracle, 'sectlog'), name + ': sectlog');
  assert.equal(report.inodesize, oracleInt(oracle, 'inodesize'), name + ': inodesize');
  assert.equal(report.inodelog, oracleInt(oracle, 'inodelog'), name + ': inodelog');
  assert.equal(report.inopblock, oracleInt(oracle, 'inopblock'), name + ': inopblock');
  assert.equal(report.inopblog, oracleInt(oracle, 'inopblog'), name + ': inopblog');
  assert.equal(report.dblocks, oracleInt(oracle, 'dblocks'), name + ': dblocks');
  assert.equal(report.rblocks, oracleInt(oracle, 'rblocks'), name + ': rblocks');
  assert.equal(report.rextents, oracleInt(oracle, 'rextents'), name + ': rextents');
  assert.equal(report.logstart, oracleInt(oracle, 'logstart'), name + ': logstart');
  assert.equal(report.rootino, oracleInt(oracle, 'rootino'), name + ': rootino');
  assert.equal(report.rbmino, oracleInt(oracle, 'rbmino'), name + ': rbmino');
  assert.equal(report.rsumino, oracleInt(oracle, 'rsumino'), name + ': rsumino');
  assert.equal(report.rextsize, oracleInt(oracle, 'rextsize'), name + ': rextsize');
  assert.equal(report.agblocks, oracleInt(oracle, 'agblocks'), name + ': agblocks');
  assert.equal(report.agcount, oracleInt(oracle, 'agcount'), name + ': agcount');
  assert.equal(report.rbmblocks, oracleInt(oracle, 'rbmblocks'), name + ': rbmblocks');
  assert.equal(report.logblocks, oracleInt(oracle, 'logblocks'), name + ': logblocks');
  assert.equal(report.agblklog, oracleInt(oracle, 'agblklog'), name + ': agblklog');
  assert.equal(report.rextslog, oracleInt(oracle, 'rextslog'), name + ': rextslog');
  assert.equal(report.inprogress, oracleInt(oracle, 'inprogress'), name + ': inprogress');
  assert.equal(report.imaxPct, oracleInt(oracle, 'imax_pct'), name + ': imax_pct');
  assert.equal(report.icount, oracleInt(oracle, 'icount'), name + ': icount');
  assert.equal(report.ifree, oracleInt(oracle, 'ifree'), name + ': ifree');
  assert.equal(report.fdblocks, oracleInt(oracle, 'fdblocks'), name + ': fdblocks');
  assert.equal(report.frextents, oracleInt(oracle, 'frextents'), name + ': frextents');
  assert.equal(report.qflags, oracleInt(oracle, 'qflags'), name + ': qflags');
  assert.equal(report.flags, oracleInt(oracle, 'flags'), name + ': flags');
  assert.equal(report.sharedVn, oracleInt(oracle, 'shared_vn'), name + ': shared_vn');
  assert.equal(report.inoalignmt, oracleInt(oracle, 'inoalignmt'), name + ': inoalignmt');
  assert.equal(report.unit, oracleInt(oracle, 'unit'), name + ': unit');
  assert.equal(report.width, oracleInt(oracle, 'width'), name + ': width');
  assert.equal(report.dirblklog, oracleInt(oracle, 'dirblklog'), name + ': dirblklog');
  assert.equal(report.logsectlog, oracleInt(oracle, 'logsectlog'), name + ': logsectlog');
  assert.equal(report.logsectsize, oracleInt(oracle, 'logsectsize'), name + ': logsectsize');
  assert.equal(report.logsunit, oracleInt(oracle, 'logsunit'), name + ': logsunit');
  assert.equal(report.features2, oracleInt(oracle, 'features2'), name + ': features2');
  assert.equal(report.badFeatures2, oracleInt(oracle, 'bad_features2'), name + ': bad_features2');
  assert.equal(report.featuresCompat, oracleInt(oracle, 'features_compat'), name + ': features_compat');
  assert.equal(report.featuresRoCompat, oracleInt(oracle, 'features_ro_compat'), name + ': features_ro_compat');
  assert.equal(report.featuresIncompat, oracleInt(oracle, 'features_incompat'), name + ': features_incompat');
  assert.equal(report.featuresLogIncompat, oracleInt(oracle, 'features_log_incompat'), name + ': features_log_incompat');
  assert.equal(report.uquotino, oracleInt(oracle, 'uquotino'), name + ': uquotino');
  assert.equal(report.gquotino, oracleInt(oracle, 'gquotino'), name + ': gquotino');
  if (expected.version === 5) {
    assert.equal(report.spinoAlign, oracleInt(oracle, 'spino_align'), name + ': spino_align');
    assert.equal(report.pquotino, oracleInt(oracle, 'pquotino'), name + ': pquotino');
    assert.equal(report.metaUuid, oracle.get('meta_uuid'), name + ': meta_uuid');
    assert.equal(report.checksumStored, oracleInt(oracle, 'crc'), name + ': stored crc');
    assert.match(oracle.get('crc'), /\(correct\)$/, name + ': xfs_db verified the crc');
    assert.equal(report.checksumStatus, 'valid', name + ': checksum status');
    assert.equal(report.checksumText, hex32(oracleInt(oracle, 'crc')) + ' (valid)', name + ': checksum text');
    // Independent crc32c over the sector with the checksum field zeroed.
    const sector = Buffer.from(image.subarray(0, report.sectsize));
    sector.writeUInt32LE(0, 0xe0);
    const expectedStored = (~crc32c(sector)) >>> 0;
    assert.equal(report.checksumComputed, swap32(expectedStored), name + ': independent crc32c');
    assert.equal(report.checksumStored, swap32(expectedStored), name + ': stored field matches');
  } else {
    assert.equal(report.spinoAlign, 0, name + ': no sparse alignment in v4');
    assert.equal(report.pquotino, null, name + ': no project quota inode in v4');
    assert.equal(report.metaUuid, null, name + ': no metadata UUID in v4');
    assert.equal(report.checksumStatus, 'not-used', name + ': v4 checksum unused');
    assert.equal(report.checksumText, 'not used (version 4 has no metadata checksums)', name + ': v4 checksum text');
    assert.equal(oracle.get('crc'), '0 (unchecked)', name + ': xfs_db leaves v4 crc unchecked');
  }
  assert.equal(report.valid, true, name + ': valid');
  assert.deepEqual(report.errors, [], name + ': no errors');
  assert.deepEqual(report.warnings, [], name + ': no warnings');
  assert.deepEqual(report.notes, [], name + ': no notes');
  // libmagic independently identifies the layout.
  const fileMatch = /SGI XFS filesystem data \(blksz (\d+), inosz (\d+), v2 dirs\)/.exec(fixture.file);
  assert.ok(fileMatch, name + ': libmagic output');
  assert.equal(Number(fileMatch[1]), report.blocksize, name + ': libmagic blocksize');
  assert.equal(Number(fileMatch[2]), report.inodesize, name + ': libmagic inode size');
  // 16-bit/32-bit field encodings are big-endian; the crc field alone is little-endian.
  assert.equal(image.readUInt32BE(0), 0x58465342, name + ': big-endian magic bytes');
  assert.equal(image.readUInt32BE(0x04), report.blocksize, name + ': big-endian blocksize bytes');
}

// ---------- Synthetic layouts and decode behaviour.
{
  const report = inspect(hex(buildSb()));
  assert.equal(report.headline, 'XFS v5 filesystem');
  assert.equal(report.subline, 'TESTVOL \u00b7 12345678-1234-5678-9abc-1234567890ab \u00b7 400 MiB \u00b7 v5, CRC');
  assert.equal(report.versionText, '5 (v5, CRC enabled)');
  assert.equal(rowOf(report, 'Block size'), '4096 bytes (4 KiB)');
  assert.equal(rowOf(report, 'Sector size'), '512 bytes (512 B)');
  assert.equal(rowOf(report, 'Inode size'), '512 bytes (8 per block)');
  assert.equal(rowOf(report, 'Capacity'), '400 MiB (102,400 blocks)');
  assert.equal(rowOf(report, 'Allocation groups'), '4 \u00d7 25,600 blocks (100 MiB each)');
  assert.equal(rowOf(report, 'Free blocks'), '100,000 of 102,400 (97.7% free)');
  assert.equal(rowOf(report, 'Inodes'), '128 allocated, 126 free (98.4% free)');
  assert.equal(rowOf(report, 'Realtime'), 'none');
  assert.equal(rowOf(report, 'Journal'), 'internal at block 8, 1,024 blocks (4 MiB)');
  assert.equal(rowOf(report, 'Root inode'), '128');
  assert.equal(rowOf(report, 'Maximum inode space'), '25%');
  assert.equal(rowOf(report, 'Sparse inode alignment'), '8 blocks');
  assert.equal(rowOf(report, 'Checksum'), '0x2293d24e (valid)');
  assert.equal(rowOf(report, 'Metadata UUID'), null, 'no metadata UUID row when the feature is off');
  assert.equal(rowOf(report, 'Quota flags'), null);
  assert.equal(rowOf(report, 'Quota inodes'), null);
  assert.equal(rowOf(report, 'Stripe unit and width'), null);
  assert.equal(rowOf(report, 'Directory block size'), null);
  assert.deepEqual(report.featureNamesVersion, ['nlink', 'align', 'logv2', 'extflg', 'dirv2', 'morebits']);
  assert.deepEqual(report.featureNames2, ['lazysbcount', 'attr2', 'projid32', 'crc', 'ftype']);
  assert.deepEqual(report.featureNamesRoCompat, ['finobt', 'rmapbt', 'reflink', 'inobtcnt']);
  assert.deepEqual(report.featureNamesIncompat, ['ftype', 'spinodes', 'bigtime', 'nrext64']);
  assert.deepEqual(report.featureNamesLogIncompat, []);
  assert.deepEqual(report.featureNamesCompat, []);
  assert.equal(report.checksumStatus, 'valid');
}
{
  const report = inspect(hex(buildSb({ label: 'TWELVECHARS1' })));
  assert.equal(report.label, 'TWELVECHARS1', 'a full 12-byte label needs no terminator');
  assert.equal(inspect(hex(buildSb({ label: 'AB' }))).label, 'AB');
  const control = buildSb({ label: 'AB' });
  control[0x6c] = 0x41; control[0x6d] = 0x01; control[0x6e] = 0x42; control[0x6f] = 0x00;
  assert.equal(inspect(hex(control)).label, 'A\ufffdB', 'control characters become replacement marks');
  assert.equal(inspect(hex(buildSb({ label: 'AB\ufffdCD' }))).label, 'AB\ufffdCD');
  assert.equal(inspect(hex(buildSb({ label: 'A\u00e9B' }))).label, 'A\u00e9B', 'UTF-8 label');
}
{
  const report = inspect(hex(buildSb({ versionnum: 0xb4a4, features2: 0x8a, bad_features2: 0x8a,
    inodesize: 256, inodelog: 8, inopblock: 16, inopblog: 4, inoalignmt: 4, spino_align: 0,
    patches: [[0xd0, 'u32', 0xdeadbeef], [0xd4, 'u32', 0xffffffff], [0xd8, 'u32', 0xffffffff],
      [0xe0, 'u32', 0x12345678], [0xf8, 'u32', 0x11111111]] })));
  assert.equal(report.version, 4);
  assert.equal(report.valid, true, 'v4 ignores the v5-only fields');
  assert.equal(report.featuresCompat, 0);
  assert.equal(report.featuresIncompat, 0);
  assert.equal(report.checksumStatus, 'not-used');
  assert.equal(report.metaUuid, null);
  assert.equal(rowOf(report, 'Metadata UUID'), null);
  assert.deepEqual(report.errors, []);
}
{
  const report = inspect(hex(buildSb({ versionnum: 0xb5a5, unit: 8, width: 32, dirblklog: 1,
    label: 'STRIPED' })));
  assert.equal(report.valid, true);
  assert.equal(rowOf(report, 'Stripe unit and width'), '8 / 32 blocks (32 KiB / 128 KiB)');
  assert.equal(rowOf(report, 'Directory block size'), '8192 bytes (8 KiB)');
}
{
  const report = inspect(hex(buildSb({ label: 'QUOTA', qflags: 0x41, uquotino: 128n, gquotino: 0n })));
  assert.equal(report.valid, true);
  assert.deepEqual(report.quotaFlagNames, ['user accounting', 'group accounting']);
  assert.equal(rowOf(report, 'Quota flags'), 'user accounting group accounting');
  assert.equal(rowOf(report, 'Quota inodes'), 'user 128, group none, project none');
}
{
  const report = inspect(hex(buildSb({ qflags: 0x800 })));
  assert.equal(report.valid, true);
  assert.deepEqual(report.warnings, ['Quota flags contain undefined bits 0x0800.']);
}
{
  const report = inspect(hex(buildSb({ logstart: 0 })));
  assert.equal(rowOf(report, 'Journal'), 'external log device (1,024 blocks, 4 MiB)');
  assert.equal(report.valid, true);
}
{
  const report = inspect(hex(buildSb({ logstart: 8, logblocks: 1024, lsn: 0x0000000100000002n })));
  assert.equal(report.lsnHi, 1);
  assert.equal(report.lsnLo, 2);
  assert.equal(rowOf(report, 'Log sequence'), '0x0000000100000002');
}
{
  const report = inspect(hex(buildSb({ compat: 0x2, ro_compat: 0x10, incompat: 0x22b })));
  assert.equal(report.valid, false);
  assert.deepEqual(report.warnings, [
    'Compatible feature bits 0x00000002 are not described by this decoder; a newer kernel is recommended.',
    'Read-only compatible feature bits 0x00000010 are not described; a kernel that does not know them can only mount the filesystem read-only.'
  ]);
  assert.deepEqual(report.errors, [
    'Incompatible feature bits 0x00000200 are not described; a kernel that does not know them refuses to mount the filesystem.'
  ]);
  assert.ok(report.featureNamesCompat.length === 0, 'unknown compat bits have no name');
}
{
  const report = inspect(hex(buildSb({ log_incompat: 0x2 })));
  assert.equal(report.valid, false);
  assert.deepEqual(report.errors, ['Log incompatible feature bits 0x00000002 are not described; the journal cannot be recovered by a kernel that does not know them.']);
}
{
  const report = inspect(hex(buildSb({ flags: 0x02, bad_features2: 0x38b, inprogress: 1 })));
  assert.equal(report.valid, true, 'unknown flag bits are a warning only, checksum still valid');
  assert.deepEqual(report.warnings, [
    'The superblock marks filesystem creation as in progress (inprogress is 1); mkfs did not finish.',
    'The bad_features2 copy (0x0000038b) differs from features2 (0x0000038a); features2 is authoritative.',
    'Unknown superblock flag bits 0x00000002 are set.'
  ]);
  assert.deepEqual(report.notes, []);
}
{
  const report = inspect(hex(buildSb({ flags: 0x01 })));
  assert.equal(report.valid, true);
  assert.deepEqual(report.notes, ['The superblock read-only flag is set; only read-only mounts are allowed.']);
  assert.deepEqual(report.warnings, []);
}
{
  const report = inspect(hex(buildSb({ patches: [[0x80, 'u64', 0x0020000000000000n]] })));
  assert.equal(report.valid, true);
  assert.deepEqual(report.warnings, ['One or more 64-bit counters exceed 9,007,199,254,740,991 and are shown approximately.']);
}
{
  const report = inspect(hex(buildSb({ versionnum: 0xb4a5, features2: 0x28a, bad_features2: 0x28a })));
  assert.equal(report.valid, false);
  assert.deepEqual(report.errors, ['Version 5 requires the lazysbcount, attr2, projid32 and crc features2 bits.']);
  assert.ok(report.featureNames2.every((name) => name !== 'crc'), 'crc feature absent from names');
}
{
  const report = inspect(hex(buildSb({ spino_align: 4 })));
  assert.equal(report.valid, true);
  assert.equal(rowOf(report, 'Sparse inode alignment'), '4 blocks');
}
{
  const report = inspect(hex(buildSb({ rblocks: 65536, rextsize: 1, rextents: 65536, rextslog: 16,
    rbmblocks: 8, frextents: 60000, rbmino: 129n, rsumino: 130n })));
  assert.equal(report.valid, true);
  assert.equal(rowOf(report, 'Realtime'), '65,536 blocks in 65,536 extents of 1 block');
  assert.equal(report.rblocks, 65536);
  assert.equal(report.rextents, 65536);
  assert.equal(report.rextslog, 16);
}
{
  const report = inspect(hex(buildSb({ rblocks: 4096, rextsize: 4, rextents: 1024, rextslog: 10,
    rbmblocks: 1, frextents: 1000, rbmino: 129n, rsumino: 130n })));
  assert.equal(report.valid, true);
  assert.equal(rowOf(report, 'Realtime'), '4,096 blocks in 1,024 extents of 4 blocks');
}
{
  const report = inspect(hex(buildSb({ versionnum: 0xb4a4 & ~0x8000, features2: 0x8a, bad_features2: 0x8a,
    inodesize: 256, inodelog: 8, inopblock: 16, inopblog: 4, inoalignmt: 4, spino_align: 0 })));
  assert.equal(report.valid, true);
  assert.deepEqual(report.warnings, ['features2 is non-zero without the morebits flag and is ignored.']);
}
{
  // 32768-byte sectors are the maximum the field allows.
  const big = buildSb({ sectsize: 32768, sectlog: 15, blocksize: 65536, blocklog: 16,
    inodesize: 2048, inodelog: 11, inopblock: 32, inopblog: 5, inoalignmt: 2, spino_align: 2,
    agblocks: 1024, agblklog: 10, agcount: 2, dblocks: 2048, logblocks: 512, fdblocks: 1500,
    icount: 64, ifree: 60, label: 'MAXSECT' });
  assert.equal(big.length, 32768);
  const report = inspectBytes(big);
  assert.equal(report.valid, true);
  assert.equal(report.sectsize, 32768);
  assert.equal(report.checksumStatus, 'valid');
  assert.equal(rowOf(report, 'Sector size'), '32768 bytes (32 KiB)');
}

// ---------- Refusals and offset detection.
const EMPTY_MSG = 'Paste an XFS superblock as hexadecimal: at least 512 bytes (1024 hex digits), or an image prefix of up to 32768 bytes.';
assert.equal(failure(''), EMPTY_MSG);
assert.equal(failure('   \n  '), EMPTY_MSG);
assert.equal(failure('zz'), '"zz" is not hexadecimal; paste the hex bytes only.');
assert.equal(failure('213'), 'The hex digits must come in pairs; "213" has an odd count.');
assert.equal(failure('ab'.repeat(32769)), 'Superblocks are read from up to 32768 bytes; more were pasted. Load the file instead.');
assert.equal(failure('00'.repeat(511)), 'An XFS superblock is at least 512 bytes; 511 bytes were given.');
assert.equal(failure('00'.repeat(512)),
  'No XFS superblock found: the big-endian magic 0x58465342 (bytes 58 46 53 42, "XFSB") must sit at byte 0.');
{
  const sb4k = buildSb({ sectsize: 4096, sectlog: 12, inodesize: 1024, inodelog: 10, inopblock: 4, inopblog: 2,
    inoalignmt: 16, agblocks: 32768, agcount: 4, dblocks: 131072, logstart: 16, fdblocks: 130000,
    icount: 256, ifree: 250 });
  assert.equal(failure(sb4k.subarray(0, 512).toString('hex')),
    'A 4096-byte sector superblock needs 4096 bytes; 512 were given.');
  assert.equal(inspectBytes(sb4k).valid, true);
}
{
  const spaced = hex(buildSb()).match(/../g).join(' ');
  const commasText = '0x' + spaced.replace(/ /g, ',0x');
  assert.equal(inspect(commasText).label, 'TESTVOL', 'separators and 0x prefixes accepted');
  assert.equal(inspect(spaced.toUpperCase()).label, 'TESTVOL', 'uppercase accepted');
  assert.equal(inspect(hex(buildSb()).match(/.{1,32}/g).join('\n')).label, 'TESTVOL', 'line breaks accepted');
  const prefixed = '0x' + hex(buildSb());
  assert.equal(inspect(prefixed).label, 'TESTVOL', 'a single 0x prefix accepted');
}

// ---------- Every refusal message the page can produce.
{
  const cases = [
    [{ versionnum: 0xb4a3, features2: 0, bad_features2: 0 }, ['Superblock version 3 is not supported; only version 4 and version 5 superblocks are decoded.']],
    [{ versionnum: 0xb4a5 | 0x0200 }, ['The shared superblock bit (0x0200) is set; the shared-filesystem format is not supported.']],
    [{ versionnum: 0x34a5 }, ['Version 5 requires the nlink, align, logv2, extflg, dirv2 and morebits flags.']],
    [{ features2: 0x39a, bad_features2: 0x39a }, ['features2 contains undefined bits 0x00000010.']],
    [{ features2: 0x28a, bad_features2: 0x28a }, ['Version 5 requires the lazysbcount, attr2, projid32 and crc features2 bits.']],
    [{ versionnum: 0xb4a4, features2: 0x8a, bad_features2: 0x8a, inodesize: 256, inodelog: 8, inopblock: 16, inopblog: 4, inoalignmt: 4, spino_align: 0 }, []],
    [{ versionnum: 0x94a4, features2: 0x8a, bad_features2: 0x8a, inodesize: 256, inodelog: 8, inopblock: 16, inopblog: 4, inoalignmt: 4, spino_align: 0 }, ['Version 4 requires the dirv2 and extflg flags.']],
    [{ versionnum: 0xb4a4, features2: 0x8a, bad_features2: 0x8a, inodesize: 256, inodelog: 8, inopblock: 16, inopblog: 4, inoalignmt: 4, spino_align: 0, blocksize: 512, blocklog: 11 }, ['The block size field (512 bytes) and its exponent (11) do not describe a 512 to 65536 byte power of two.']],
    [{ blocklog: 11 }, ['The block size field (4096 bytes) and its exponent (11) do not describe a 512 to 65536 byte power of two.']],
    [{ blocksize: 512, blocklog: 9, inopblock: 1, inopblog: 0, inoalignmt: 64, spino_align: 8, rextsize: 8, agblocks: 32768, agblklog: 15, agcount: 4, dblocks: 131072, fdblocks: 100000 }, ['A version 5 superblock needs a block size of at least 1024 bytes.']],
    [{ sectlog: 10 }, ['The sector size field (512 bytes) and its exponent (10) do not describe a 512 to 32768 byte power of two.']],
    [{ inodelog: 10 }, ['The inode size field (512 bytes) and its exponent (10) do not describe a 256 to 2048 byte power of two.']],
    [{ inopblock: 16 }, ['The inodes-per-block field (16) and exponent (3) do not match a 4096-byte block with 512-byte inodes.']],
    [{ agblocks: 0 }, ['The allocation group block count (agblocks) is zero.']],
    [{ agblocks: 1024, agblklog: 10, agcount: 1, dblocks: 1024, fdblocks: 1000, logblocks: 100 }, ['Each allocation group is 4194304 bytes; XFS requires 16 MiB to 1 TiB.']],
    [{ agblklog: 16 }, ['The agblklog field (16) does not match the allocation group size (25,600 blocks).']],
    [{ dblocks: 0, fdblocks: 0 }, ['The superblock reports zero data blocks.']],
    [{ agcount: 3 }, ['The data block count (102,400) and allocation group size (25,600) imply 4 allocation groups, not 3.']],
    [{ agcount: 3, dblocks: 51232, fdblocks: 50000 }, ['The last allocation group has 32 blocks; XFS requires at least 64 blocks in the final group.']],
    [{ fdblocks: 102401 }, ['Free data blocks (102,401) exceed the data block count (102,400).']],
    [{ ifree: 129 }, ['Free inodes (129) exceed the allocated inode count (128).']],
    [{ imax_pct: 101 }, ['The maximum inode percentage (101) is above 100.']],
    [{ shared_vn: 1 }, ['The shared filesystem version (1) must be 0.']],
    [{ versionnum: 0xb5a5, unit: 8, width: 0 }, ['The stripe unit is set but the stripe width is zero.']],
    [{ versionnum: 0xb5a5, unit: 0, width: 8 }, ['The stripe width is set but the stripe unit is zero.', 'The stripe-alignment flag (dalign) is set without a stripe unit.']],
    [{ versionnum: 0xb5a5, unit: 8, width: 30 }, ['The stripe width (30 blocks) is not a multiple of the stripe unit (8 blocks).']],
    [{ versionnum: 0xb5a5, unit: 0, width: 0 }, ['The stripe-alignment flag (dalign) is set without a stripe unit.']],
    [{ unit: 8, width: 8 }, ['The stripe unit is set without the stripe-alignment flag (dalign).']],
    [{ spino_align: 3 }, ['The sparse inode alignment (3) must be a factor of the inode alignment (8).']],
    [{ incompat: 0x29, spino_align: 8 }, ['Sparse inode alignment (8) is set without the sparse-inodes feature.']],
    [{ incompat: 0x2b, inoalignmt: 4, spino_align: 4 }, ['With sparse inodes the inode alignment (4) must equal the inode chunk size (8 blocks).']],
    [{ incompat: 0x22b }, ['Incompatible feature bits 0x00000200 are not described; a kernel that does not know them refuses to mount the filesystem.']],
    [{ qflags: 0x10 }, ['Version 5 superblocks use separate group and project quota flags; the older other-quota flags (0x0010) are not valid.']],
    [{ versionnum: 0xb4a4, features2: 0x8a, bad_features2: 0x8a, inodesize: 256, inodelog: 8, inopblock: 16, inopblog: 4, inoalignmt: 4, spino_align: 0, qflags: 0x40 }, ['Version 4 superblocks do not support the separate group and project quota flags (0x0040).']],
    [{ rextsize: 0 }, ['The realtime extent size (0 blocks) must cover 4 KiB to 1 GiB.']],
    [{ rextents: 5 }, ['There are no realtime blocks but the realtime extent, bitmap or free counters are non-zero.']],
    [{ rblocks: 100, rextsize: 4, rextents: 25, rextslog: 5 }, ['The realtime extent exponent (5) does not match the extent count (25).']],
    [{ rblocks: 100, rextsize: 4, rextents: 24, rextslog: 4 }, ['The realtime extent count (24) does not match the realtime block count (100) divided by the extent size (4).']],
    [{ logblocks: 0 }, [], ['The superblock records no journal blocks.']],
    [{ logstart: 102000, logblocks: 1024 }, ['The internal journal starts at block 102,000 and runs past the 102,400 data blocks.']],
    [{ logsunit: 5000 }, ['The log stripe unit (5000 bytes) is not a multiple of the block size (4096 bytes).']],
    [{ versionnum: 0xb4a5 | 0x0800, logsectsize: 512, logsectlog: 10 }, ['The log sector size (512 bytes) and its exponent (10) do not match.']],
    [{ logsectsize: 512 }, ['The log sector size fields are set without the sector flag.']]
  ];
  for (const [over, errors, warnings] of cases) {
    if (errors === null) continue;
    const report = inspect(hex(buildSb(over)));
    if (errors.length === 0 && warnings === undefined) {
      assert.equal(report.valid, true, JSON.stringify(over) + ' should be valid');
      continue;
    }
    assert.deepEqual(report.errors, errors, JSON.stringify(over) + ' errors');
    if (warnings !== undefined) assert.deepEqual(report.warnings, warnings, JSON.stringify(over) + ' warnings');
  }
}
{
  const bad = buildSb();
  bad[0xe8] ^= 0xff;
  const report = inspect(hex(bad));
  assert.equal(report.valid, false);
  assert.equal(report.checksumStatus, 'mismatch');
  assert.match(report.checksumText, /^0x2293d24e \(mismatch, computed 0x[0-9a-f]{8}\)$/);
  assert.deepEqual(report.errors, ['The metadata checksum ' + hex32(report.checksumStored) + ' does not match the computed crc32c '
    + hex32(report.checksumComputed) + '; the superblock is corrupt or was edited.']);
  // A changed stored crc field is caught the same way.
  const stored = buildSb();
  stored.writeUInt32LE(stored.readUInt32LE(0xe0) ^ 1, 0xe0);
  assert.equal(inspect(hex(stored)).checksumStatus, 'mismatch');
}
{
  // A single-bit flip inside the checksummed sector must fail the checksum.
  const base = buildSb();
  const offsets = [];
  for (let off = 0x6c; off < 0x78; off += 3) offsets.push(off);
  for (let off = 0x108; off < 512; off += 37) offsets.push(off);
  for (const off of offsets) {
    const copy = Buffer.from(base);
    copy[off] ^= 0x01;
    const report = inspectBytes(copy);
    assert.equal(report.valid, false, 'flip at ' + off + ' is detected');
    assert.equal(report.checksumStatus, 'mismatch', 'flip at ' + off + ' reports mismatch');
  }
}
{
  // The checksum must cover sectsize bytes, not just the structure or the sector minimum.
  const sector4k = buildSb({ sectsize: 4096, sectlog: 12, inodesize: 1024, inodelog: 10,
    inopblock: 4, inopblog: 2, inoalignmt: 16, agblocks: 32768, agcount: 4, dblocks: 131072,
    logstart: 16, fdblocks: 130000, icount: 256, ifree: 250 });
  const trailing = Buffer.from(sector4k);
  trailing[4000] ^= 1;
  assert.equal(inspectBytes(trailing).checksumStatus, 'mismatch', 'padding inside the sector is covered');
}

// ---------- Catalog replay.
const lookup = (report, key) => {
  if (key.startsWith('row:')) return rowOf(report, key.slice(4));
  return report[key] === undefined ? null : report[key];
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
assert.ok(counts.validation >= 20, 'at least twenty validation cases');
assert.equal(counts.golden, 10, 'golden case count');
assert.equal(counts.boundary, 10, 'boundary case count');
assert.equal(counts.validation, 36, 'validation case count');
assert.equal(record.testCases.length, counts.golden + counts.boundary + counts.validation, 'case kinds cover every case');

// ---------- Page contract and catalog metadata.
assert.equal(record.category, 'System', 'category');
assert.equal(record.subcategory, 'Analysis & validation', 'subcategory');
assert.equal(record.listed, true, 'listed');
assert.equal(record.risk, 'low', 'risk');
assert.equal(record.maturity, 'draft', 'maturity');
assert.equal(record.reviewedAt, null, 'unreviewed');
assert.equal(record.added, '2026-12-21T17:40:00Z', 'added date');
assert.equal(record.sources.length, 4, 'four citations');
assert.deepEqual(record.sources.map((source) => source.url), [
  'https://codebrowser.dev/linux/linux/fs/xfs/libxfs/xfs_format.h.html',
  'https://codebrowser.dev/linux/linux/fs/xfs/libxfs/xfs_sb.c.html',
  'https://man7.org/linux/man-pages/man8/mkfs.xfs.8.html',
  'https://man7.org/linux/man-pages/man8/xfs_db.8.html'
], 'source URLs');
for (const source of record.sources) assert.ok(source.title.length > 20, 'source title is specific');
assert.ok(record.method.length > 900, 'method text');
assert.ok(record.description.length > 150, 'description');
assert.ok(record.guidance.length < 520, 'guidance stays short');
assert.equal(record.aliases.length, new Set(record.aliases.map((alias) => alias.toLowerCase())).size, 'aliases are distinct');
for (const tag of ['system', 'xfs', 'superblock', 'filesystem', 'decoder', 'crc32c', 'on-disk-format', 'analysis-validation']) {
  assert.ok(record.tags.includes(tag), 'tag: ' + tag);
}
assert.equal(html.includes('id="xfs-sb-form"'), true, 'the form has an id');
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
const exampleHex = /var EXAMPLE = "([0-9a-f]+)";/.exec(html);
assert.ok(exampleHex, 'the example hex is embedded');
assert.equal(inspect(exampleHex[1]).label, 'TESTVOL', 'the example is the shipped v5 fixture');

// Growth pins for this cycle.
assert.equal(catalog.tools.length, 3159, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2897, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'System').length, 85, 'System count');

console.log(`${slug}: ${record.testCases.length} catalog cases, ${Object.keys(vectors.fixtures).length} xfs_db fixtures, synthetic layouts, checksum, refusals and page contract ok`);
