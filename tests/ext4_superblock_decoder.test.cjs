/* ext4 superblock decoder: the magic at byte 1024, the little-endian field
   layout, feature flags, default mount options, timestamps, the metadata crc32c
   and every catalog case. The synthetic writer below builds superblocks from
   the documented offsets, not from the page's core; the fixtures under
   tests/fixtures are read back against dumpe2fs -h from e2fsprogs 1.47.2. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'ext4-superblock-decoder';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* ext4-superblock-core:start */';
const endMarker = '/* ext4-superblock-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(core), 'the core stays free of DOM access');
const C = vm.runInThisContext('(function(){\n' + core + '\nreturn Ext4SuperblockCore;\n})')();

const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record exists');
const vectors = JSON.parse(fs.readFileSync(path.join(root, 'tests/fixtures/ext4_superblock_vectors.json'), 'utf8'));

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

// ---------- Independent crc32c (Castagnoli), the checksum the kernel stores.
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

// ---------- Independent superblock writer, from the documented offsets.
function buildSb(overrides = {}) {
  const b = Buffer.alloc(1024);
  const w8 = (off, v) => b.writeUInt8(v & 0xff, off);
  const w16 = (off, v) => b.writeUInt16LE(v & 0xffff, off);
  const w32 = (off, v) => b.writeUInt32LE(v >>> 0, off);
  const uuid = (off, text) => {
    const clean = text.replace(/-/g, '');
    assert.equal(clean.length, 32, 'uuid text');
    Buffer.from(clean, 'hex').copy(b, off);
  };
  const text = (off, width, value) => {
    const raw = Buffer.from(value || '', 'utf8');
    assert.ok(raw.length <= width, 'text fits field');
    raw.copy(b, off);
  };
  const o = {
    inodesCount: 256, blocksCount: 1024, rBlocksCount: 128, freeBlocks: 512, freeInodes: 200,
    firstDataBlock: 0, logBlockSize: 2, logClusterSize: 2, blocksPerGroup: 8192,
    clustersPerGroup: 8192, inodesPerGroup: 256, mtime: 0, wtime: 0, mntCount: 0,
    maxMntCount: 0xffff, state: 1, errors: 1, minorRev: 0, lastCheck: 0, checkInterval: 0,
    creatorOs: 0, revLevel: 1, firstIno: 11, inodeSize: 256, blockGroupNr: 0,
    compat: 0, incompat: 0, roCompat: 0,
    uuid: '00112233-4455-6677-8899-aabbccddeeff', label: 'SYNTH', lastMounted: '',
    journalUuid: '00000000-0000-0000-0000-000000000000', journalInum: 0, journalDev: 0,
    lastOrphan: 0, descSize: 32, defaultMountOpts: 0, firstMetaBg: 0, mkfsTime: 0,
    blocksHi: 0, rBlocksHi: 0, freeBlocksHi: 0, minExtraIsize: 32, wantExtraIsize: 32,
    flags: 1, raidStride: 0, raidStripeWidth: 0, logGroupsPerFlex: 0, checksumType: 0,
    checksumSeed: 0, raidStrideField: null, orphanFileInum: 0, mtimeHi: 0, wtimeHi: 0,
    mkfsTimeHi: 0, lastCheckHi: 0, ...overrides
  };
  w32(0x00, o.inodesCount); w32(0x04, o.blocksCount); w32(0x08, o.rBlocksCount);
  w32(0x0c, o.freeBlocks); w32(0x10, o.freeInodes); w32(0x14, o.firstDataBlock);
  w32(0x18, o.logBlockSize); w32(0x1c, o.logClusterSize); w32(0x20, o.blocksPerGroup);
  w32(0x24, o.clustersPerGroup); w32(0x28, o.inodesPerGroup); w32(0x2c, o.mtime);
  w32(0x30, o.wtime); w16(0x34, o.mntCount); w16(0x36, o.maxMntCount);
  w16(0x38, 0xef53); w16(0x3a, o.state); w16(0x3c, o.errors); w16(0x3e, o.minorRev);
  w32(0x40, o.lastCheck); w32(0x44, o.checkInterval); w32(0x48, o.creatorOs);
  w32(0x4c, o.revLevel); w16(0x50, 0); w16(0x52, 0); w32(0x54, o.firstIno);
  w16(0x58, o.inodeSize); w16(0x5a, o.blockGroupNr);
  w32(0x5c, o.compat); w32(0x60, o.incompat); w32(0x64, o.roCompat);
  uuid(0x68, o.uuid); text(0x78, 16, o.label); text(0x88, 64, o.lastMounted);
  uuid(0xd0, o.journalUuid); w32(0xe0, o.journalInum); w32(0xe4, o.journalDev);
  w32(0xe8, o.lastOrphan); w8(0xfd, 1); w16(0xfe, o.descSize); w32(0x100, o.defaultMountOpts);
  w32(0x104, o.firstMetaBg); w32(0x108, o.mkfsTime); w32(0x150, o.blocksHi);
  w32(0x154, o.rBlocksHi); w32(0x158, o.freeBlocksHi); w16(0x15c, o.minExtraIsize);
  w16(0x15e, o.wantExtraIsize); w32(0x160, o.flags); w16(0x164, o.raidStrideField == null ? o.raidStride : o.raidStrideField);
  w32(0x170, o.raidStripeWidth); w8(0x174, o.logGroupsPerFlex); w8(0x175, o.checksumType);
  w32(0x270, o.checksumSeed); w8(0x274, o.wtimeHi); w8(0x275, o.mtimeHi);
  w8(0x276, o.mkfsTimeHi); w8(0x277, o.lastCheckHi); w32(0x280, o.orphanFileInum);
  if (o.patches) for (const [off, kind, value] of o.patches) {
    if (kind === 'u8') w8(off, value);
    else if (kind === 'u16') w16(off, value);
    else w32(off, value);
  }
  if (o.metadataCsum) {
    w32(0x64, (o.roCompat | 0x400) >>> 0);
    if (o.checksumTypeSet !== false) w8(0x175, 1);
    w32(0x3fc, crc32c(b.subarray(0, 1020)));
  }
  return b;
}

// ---------- dumpe2fs -h oracle helpers.
function parseDumpe2fs(text) {
  const map = new Map();
  for (const line of text.split('\n')) {
    const match = /^([^:]+):\s*(.*)$/.exec(line);
    if (match && !map.has(match[1].trim())) map.set(match[1].trim(), match[2].trim());
  }
  return map;
}
const intOf = (text) => Number(String(text).replace(/,/g, ''));
const expectLines = {
  'ext4-default.img': { type: 'ext4', label: 'TESTVOL', notes: 0, checksumStatus: 'valid' },
  'ext2.img': { type: 'ext2', label: 'EXT2VOL', notes: 0, checksumStatus: 'not-used' },
  'ext2-rev0.img': { type: 'ext2', label: 'REV0VOL', notes: 1, checksumStatus: 'not-used' },
  'ext3.img': { type: 'ext3', label: 'EXT3VOL', notes: 0, checksumStatus: 'not-used' },
  'ext4-1k.img': { type: 'ext4', label: 'TINYBLK', notes: 0, checksumStatus: 'valid' },
  'ext4-bigalloc.img': { type: 'ext4', label: 'BIGALLOC', notes: 0, checksumStatus: 'valid' },
  'ext4-nocsum.img': { type: 'ext4', label: 'NOCSUM', notes: 0, checksumStatus: 'not-used' },
  'ext4-stride.img': { type: 'ext4', label: 'STRIDED', notes: 0, checksumStatus: 'valid' },
  'ext4-5t.img': { type: 'ext4', label: 'BIGVOL', notes: 0, checksumStatus: 'valid' },
  'ext4-mountopts.img': { type: 'ext4', label: 'TESTVOL', notes: 0, checksumStatus: 'valid' },
  'stable.img': { type: 'ext4', label: 'STABLE', notes: 0, checksumStatus: 'valid' }
};
assert.deepEqual(Object.keys(vectors.fixtures).sort(), Object.keys(expectLines).sort(), 'fixture list');
for (const [name, fixture] of Object.entries(vectors.fixtures)) {
  const expected = expectLines[name];
  const oracle = parseDumpe2fs(fixture.dumpe2fs);
  const image = bytes(fixture.hex);
  assert.equal(image.length, 2048, name + ': fixture prefix is 2048 bytes');
  const sb = image.subarray(1024, 2048);
  const report = inspect(fixture.hex);
  assert.equal(report.superblockOffset, 1024, name + ': superblock located at byte 1024');
  assert.equal(report.byteCount, 2048, name + ': byte count');
  assert.equal(report.magic, 0xef53, name + ': magic');
  assert.equal(report.magicHex, '0x0000ef53', name + ': magic text');
  assert.equal(report.fsType, expected.type, name + ': inferred type');
  assert.equal(report.headline, expected.type + ' filesystem', name + ': headline');
  assert.equal(report.valid, true, name + ': valid');
  assert.deepEqual(report.errors, [], name + ': no errors');
  assert.deepEqual(report.warnings, [], name + ': no warnings');
  assert.equal(report.notes.length, expected.notes, name + ': note count');
  assert.equal(report.label, expected.label, name + ': label');
  assert.equal(report.label, oracle.get('Filesystem volume name'), name + ': oracle label');
  assert.equal(report.uuid, oracle.get('Filesystem UUID'), name + ': UUID');
  assert.equal(report.featuresText, oracle.get('Filesystem features'), name + ': feature names match dumpe2fs');
  assert.equal(report.revText, oracle.get('Filesystem revision #'), name + ': revision text');
  assert.equal(report.defaultMountOptsText, oracle.get('Default mount options'), name + ': mount options text');
  assert.equal(report.stateText, oracle.get('Filesystem state'), name + ': state text');
  assert.equal(report.errorsBehavior, oracle.get('Errors behavior'), name + ': errors behaviour');
  assert.equal(report.creatorOs, oracle.get('Filesystem OS type'), name + ': creator OS');
  assert.equal(report.inodesCount, intOf(oracle.get('Inode count')), name + ': inode count');
  assert.equal(report.blocksCount, intOf(oracle.get('Block count')), name + ': block count');
  assert.equal(report.reservedBlocks, intOf(oracle.get('Reserved block count')), name + ': reserved blocks');
  assert.equal(report.freeBlocks, intOf(oracle.get('Free blocks')), name + ': free blocks');
  assert.equal(report.freeInodes, intOf(oracle.get('Free inodes')), name + ': free inodes');
  assert.equal(report.firstDataBlock, intOf(oracle.get('First block')), name + ': first data block');
  assert.equal(report.blockSize, intOf(oracle.get('Block size')), name + ': block size');
  assert.equal(report.blocksPerGroup, intOf(oracle.get('Blocks per group')), name + ': blocks per group');
  assert.equal(report.inodesPerGroup, intOf(oracle.get('Inodes per group')), name + ': inodes per group');
  if (oracle.has('Group descriptor size')) {
    assert.equal(report.descSize, intOf(oracle.get('Group descriptor size')), name + ': descriptor size');
  } else {
    assert.equal(report.descSize, 32, name + ': default descriptor size');
  }
  if (oracle.has('Reserved GDT blocks')) {
    assert.equal(report.reservedGdtBlocks, intOf(oracle.get('Reserved GDT blocks')), name + ': reserved GDT blocks');
  }
  if (oracle.has('Inode size')) {
    assert.equal(report.inodeSize, intOf(oracle.get('Inode size')), name + ': inode size');
  } else {
    assert.equal(report.revLevel, 0, name + ': revision 0 omits inode size');
    assert.equal(report.inodeSize, 128, name + ': revision 0 inode size');
    assert.equal(report.firstIno, 11, name + ': revision 0 first inode');
  }
  if (oracle.has('Journal inode')) {
    assert.equal(report.journalInum, intOf(oracle.get('Journal inode')), name + ': journal inode');
    assert.equal(report.hasJournal, true, name + ': journal feature');
  } else {
    assert.equal(report.journalInum, 0, name + ': no journal inode');
  }
  assert.equal(report.mntCount, intOf(oracle.get('Mount count')), name + ': mount count');
  assert.equal(report.maxMntCount, intOf(oracle.get('Maximum mount count')), name + ': maximum mount count');
  assert.equal(report.maxMntCount, -1, name + ': fixtures carry the unlimited maximum');
  assert.equal(report.checkInterval, intOf(String(oracle.get('Check interval')).split(' ')[0]), name + ': check interval');
  if (oracle.has('Cluster size')) assert.equal(report.clusterSize, intOf(oracle.get('Cluster size')), name + ': cluster size');
  else assert.equal(report.clusterSize, null, name + ': no cluster size');
  if (oracle.has('Flex block group size')) {
    assert.equal(report.flexGroupSize, intOf(oracle.get('Flex block group size')), name + ': flex group size');
  } else {
    assert.equal(report.flexGroupSize, null, name + ': no flex group size');
  }
  if (oracle.has('RAID stride')) assert.equal(report.raidStride, intOf(oracle.get('RAID stride')), name + ': RAID stride');
  else assert.equal(report.raidStride, 0, name + ': no RAID stride');
  if (oracle.has('RAID stripe width')) assert.equal(report.raidStripeWidth, intOf(oracle.get('RAID stripe width')), name + ': RAID stripe width');
  else assert.equal(report.raidStripeWidth, 0, name + ': no RAID stripe width');
  if (oracle.has('Orphan file inode')) {
    assert.equal(report.orphanFileInum, intOf(oracle.get('Orphan file inode')), name + ': orphan file inode');
  } else {
    assert.equal(report.orphanFileInum, 0, name + ': no orphan file inode');
  }
  assert.equal(report.mkfsTime, vectors.fake_time, name + ': mkfs time');
  assert.equal(report.writeTime, vectors.fake_time, name + ': write time');
  assert.equal(report.lastCheck, vectors.fake_time, name + ': last check time');
  assert.equal(report.mountTime, 0, name + ': never mounted');
  assert.equal(report.mkfsTimeText, '2026-01-15 12:00:00 UTC', name + ': created text');
  assert.equal(report.writeTimeText, '2026-01-15 12:00:00 UTC', name + ': written text');
  assert.equal(report.mountTimeText, 'not set', name + ': mount text');
  assert.equal(report.lastCheckText, '2026-01-15 12:00:00 UTC', name + ': checked text');
  assert.equal(report.checksumStatus, expected.checksumStatus, name + ': checksum status');
  assert.equal(report.checksumTypeText, oracle.has('Checksum type') ? oracle.get('Checksum type') : 'none', name + ': checksum type');
  assert.equal(report.checksumComputed, crc32c(sb.subarray(0, 1020)), name + ': core crc32c agrees with the test');
  if (oracle.has('Checksum')) {
    assert.equal(report.checksumStored, parseInt(oracle.get('Checksum'), 16), name + ': stored checksum');
    assert.equal(report.checksumComputed, report.checksumStored, name + ': crc32c matches dumpe2fs');
    assert.equal(report.checksumText, hex32(report.checksumStored) + ' (valid)', name + ': checksum text');
  }
  if (oracle.has('Checksum seed')) {
    assert.equal(report.checksumSeed, parseInt(oracle.get('Checksum seed'), 16), name + ': checksum seed');
    assert.equal(rowOf(report, 'Checksum seed'), hex32(report.checksumSeed), name + ': seed row');
  }
  if (oracle.has('Checksum seed') === false) assert.equal(rowOf(report, 'Checksum seed'), null, name + ': no seed row');
  assert.equal(report.sizeBytes, report.blockSize * report.blocksCount, name + ': size bytes');
  assert.equal(rowOf(report, 'Capacity'), report.sizeText + ' (' + commas(report.blocksCount) + ' blocks)', name + ': capacity row');
  assert.equal(rowOf(report, 'Journal'), report.journalInum ? 'inode ' + report.journalInum : 'none', name + ': journal row');
  assert.equal(rowOf(report, 'Mount count'), '0 of -1 (no limit)', name + ': mount count row');
  if (name === 'ext4-default.img') {
    assert.equal(report.sizeText, '128 MiB', 'default size text');
    assert.equal(report.subline, 'TESTVOL \u00b7 12345678-1234-5678-9abc-1234567890ab \u00b7 128 MiB \u00b7 clean', 'default subline');
    assert.equal(rowOf(report, 'Free blocks'), '26,567 of 32,768 (81.1% free)', 'default free blocks row');
    assert.equal(rowOf(report, 'Free inodes'), '32,756 of 32,768 (99.96% free)', 'default free inodes row');
    assert.equal(rowOf(report, 'Checksum'), '0x7b994f68 (valid)', 'default checksum row');
  }
  if (name === 'ext4-1k.img') {
    assert.equal(report.blockSizeText, '1024 bytes (1 KiB)', '1k block text');
    assert.equal(report.firstDataBlock, 1, '1k first data block');
  }
  if (name === 'ext4-bigalloc.img') {
    assert.equal(report.bigalloc, true, 'bigalloc flag');
    assert.equal(report.clusterSizeText, '16384 bytes (16 KiB)', 'cluster text');
    assert.equal(report.blocksPerGroup, 131072, 'bigalloc blocks per group');
    assert.equal(report.clustersPerGroup, 32768, 'bigalloc clusters per group');
  }
  if (name === 'ext4-5t.img') {
    assert.equal(report.sizeText, '5 TiB', '5T size text');
    assert.equal(report.blocksCount, 1342177280, '5T block count');
    assert.equal(rowOf(report, 'Free inodes'), '167,772,148 of 167,772,160 (> 99.99% free)', 'tiny free-inode share');
  }
  if (name === 'ext4-mountopts.img') {
    assert.equal(report.defaultMountOptsText, 'journal_data_writeback bsdgroups user_xattr acl uid16 discard', 'mount options');
    assert.equal(report.defaultMountOptNames.length, 6, 'six mount option names');
  }
  if (name === 'ext4-stride.img') {
    assert.equal(rowOf(report, 'RAID stride'), '16 blocks', 'stride row');
    assert.equal(rowOf(report, 'RAID stripe width'), '96 blocks', 'stripe row');
  }
  if (name === 'ext2-rev0.img') {
    assert.equal(report.revText, '0 (original)', 'rev 0 text');
    assert.equal(report.featuresText, '(none)', 'rev 0 features');
    assert.equal(report.defaultMountOptsText, '(none)', 'rev 0 mount options');
    assert.deepEqual(report.notes, ['Revision 0 (original format): no feature flags, a 128-byte inode size and first inode 11 are implied.'], 'rev 0 note');
  }
  if (name === 'stable.img') {
    assert.ok(Array.from(report.featureNamesCompat).includes('stable_inodes'), 'stable_inodes feature decoded');
  }
}

// ---------- The example the page ships is the default fixture's superblock.
const exampleMatch = html.match(/var EXAMPLE = "([0-9a-f]+)"/);
assert.ok(exampleMatch, 'the page ships an example');
assert.equal(exampleMatch[1], vectors.example, 'example hex matches the fixture');
assert.equal(exampleMatch[1].length, 2048, 'example is a 1024-byte superblock');
const sample = inspect(exampleMatch[1]);
assert.equal(sample.superblockOffset, 0, 'example starts at the superblock');
assert.equal(sample.headline, 'ext4 filesystem', 'example headline');
assert.equal(sample.subline, 'TESTVOL \u00b7 12345678-1234-5678-9abc-1234567890ab \u00b7 128 MiB \u00b7 clean', 'example subline');
assert.equal(sample.checksumStatus, 'valid', 'example checksum');
assert.equal(sample.errors.length + sample.warnings.length + sample.notes.length, 0, 'example is clean');
assert.equal(C.SUPERBLOCK_SIZE, 1024, 'superblock size');
assert.equal(C.SUPERBLOCK_OFFSET, 1024, 'superblock offset');
assert.equal(C.MAX_BYTES, 4096, 'paste ceiling');
assert.equal(C.FILE_LIMIT, 2048, 'file read ceiling');
assert.equal(inspectBytes(Uint8Array.from(C.parseHex(vectors.example))).headline, 'ext4 filesystem', 'inspectBytes agrees');

// ---------- Synthetic superblocks built by this test.
{
  const base = inspect(hex(buildSb()));
  assert.equal(base.superblockOffset, 0, 'synthetic starts at the superblock');
  assert.equal(base.fsType, 'ext2', 'minimal synthetic is ext2');
  assert.equal(base.headline, 'ext2 filesystem');
  assert.equal(base.label, 'SYNTH');
  assert.equal(base.stateText, 'clean');
  assert.equal(base.journalInum, 0);
  assert.equal(rowOf(base, 'Journal'), 'none');
  assert.equal(base.checksumStatus, 'not-used');
  assert.equal(rowOf(base, 'Checksum'), 'not used (no metadata_csum feature)');
  assert.equal(base.blockSize, 4096);
  assert.equal(base.sizeText, '4 MiB');
  assert.equal(rowOf(base, 'Capacity'), '4 MiB (1,024 blocks)');
  assert.equal(rowOf(base, 'Mount count'), '0 of -1 (no limit)');
  assert.equal(base.valid, true);
  assert.deepEqual(base.errors, []);
  assert.deepEqual(base.warnings, []);
  assert.deepEqual(base.notes, []);
}
{
  const clean = buildSb({ label: 'label_with_16chr' });
  assert.equal(clean.subarray(0x78, 0x88).toString('utf8'), 'label_with_16chr', 'label fills 16 bytes');
  const report = inspect(hex(clean));
  assert.equal(report.label, 'label_with_16chr', '16-character label without a NUL decodes');
  assert.equal(rowOf(report, 'Label'), 'label_with_16chr');
}
{
  const unnamed = inspect(hex(buildSb({ label: '' })));
  assert.equal(unnamed.label, null);
  assert.equal(rowOf(unnamed, 'Label'), 'none');
  assert.ok(unnamed.subline.startsWith('no label \u00b7 '), 'subline says no label');
}
{
  const utf = buildSb({ label: '' });
  Buffer.from('donn\u00e9es', 'utf8').copy(utf, 0x78);
  utf.writeUInt8(0, 0x78 + Buffer.byteLength('donn\u00e9es', 'utf8'));
  assert.equal(inspect(hex(utf)).label, 'donn\u00e9es', 'raw utf-8 label decodes');
}
{
  const report = inspect(hex(buildSb({ lastMounted: '/mnt/data' })));
  assert.equal(report.lastMounted, '/mnt/data');
  assert.equal(rowOf(report, 'Last mounted on'), '/mnt/data');
}
{
  const report = inspect(hex(buildSb({ lastMounted: '' })));
  assert.equal(report.lastMounted, null);
  assert.equal(rowOf(report, 'Last mounted on'), null, 'last mounted row hidden when empty');
}
{
  const states = [
    [0, 'not clean', ['The filesystem is not marked cleanly unmounted; run fsck before mounting it read-write.']],
    [1, 'clean', []],
    [2, 'not clean with errors', [
      'The state field marks errors detected on this filesystem.',
      'The filesystem is not marked cleanly unmounted; run fsck before mounting it read-write.'
    ]],
    [3, 'clean with errors', ['The state field marks errors detected on this filesystem.']],
    [4, 'not clean (orphans being recovered)', [
      'Orphan inodes are marked for recovery; the filesystem was not cleanly unmounted.',
      'The filesystem is not marked cleanly unmounted; run fsck before mounting it read-write.'
    ]],
    [7, 'clean with errors (orphans being recovered)', [
      'The state field marks errors detected on this filesystem.',
      'Orphan inodes are marked for recovery; the filesystem was not cleanly unmounted.'
    ]]
  ];
  for (const [bits, text, warnings] of states) {
    const report = inspect(hex(buildSb({ state: bits })));
    assert.equal(report.stateText, text, 'state ' + bits + ' text');
    assert.deepEqual(report.warnings, warnings, 'state ' + bits + ' warnings');
    assert.equal(report.valid, true, 'state ' + bits + ' is still readable');
  }
}
{
  assert.equal(inspect(hex(buildSb({ errors: 1 }))).errorsBehavior, 'Continue');
  assert.equal(inspect(hex(buildSb({ errors: 2 }))).errorsBehavior, 'Remount read-only');
  assert.equal(inspect(hex(buildSb({ errors: 3 }))).errorsBehavior, 'Panic');
  assert.equal(inspect(hex(buildSb({ errors: 9 }))).errorsBehavior, 'Unknown (9)');
  assert.equal(inspect(hex(buildSb({ creatorOs: 3 }))).creatorOs, 'FreeBSD');
  assert.equal(inspect(hex(buildSb({ creatorOs: 4 }))).creatorOs, 'Lites');
  assert.equal(inspect(hex(buildSb({ creatorOs: 9 }))).creatorOs, 'Unknown (9)');
  assert.equal(inspect(hex(buildSb({ revLevel: 2 }))).revText, '2 (unknown)');
}
{
  const report = inspect(hex(buildSb({ logBlockSize: 7 })));
  assert.equal(report.valid, false);
  assert.equal(report.blockSize, null);
  assert.equal(report.blockSizeText, 'unreadable');
  assert.equal(report.sizeText, 'unreadable');
  assert.equal(rowOf(report, 'Block size'), 'unreadable');
  assert.deepEqual(report.errors, ['The block-size exponent 7 is outside 0-6; block sizes range from 1024 to 65536 bytes.']);
}
{
  const report = inspect(hex(buildSb({ roCompat: 0x200, logClusterSize: 7, blocksPerGroup: 32768, clustersPerGroup: 8192 })));
  assert.equal(report.valid, false);
  assert.equal(report.clusterSize, null);
  assert.equal(report.clusterSizeText, null);
  assert.equal(rowOf(report, 'Cluster size'), null);
  assert.deepEqual(report.errors, ['The cluster-size exponent 7 is outside 0-6; cluster sizes range from 1024 to 65536 bytes.']);
}
{
  const report = inspect(hex(buildSb({ blocksCount: 2048, freeBlocks: 2049 })));
  assert.equal(report.valid, false);
  assert.deepEqual(report.errors, ['Free blocks (2,049) exceed the block count (2,048).']);
  assert.equal(report.freeBlocks, 2049, 'the decoded value is still shown');
}
{
  const report = inspect(hex(buildSb({ inodesCount: 250, freeInodes: 251 })));
  assert.equal(report.valid, false);
  assert.deepEqual(report.errors, ['Free inodes (251) exceed the inode count (250).']);
}
{
  const report = inspect(hex(buildSb({ blocksPerGroup: 0, inodesPerGroup: 0 })));
  assert.equal(report.valid, false);
  assert.deepEqual(report.errors, ['Blocks per group is zero.', 'Inodes per group is zero.']);
}
{
  const report = inspect(hex(buildSb({ blocksCount: 0, freeBlocks: 0 })));
  assert.equal(report.valid, false);
  assert.deepEqual(report.errors, ['The superblock reports zero blocks.']);
  assert.equal(report.sizeText, '0 B');
}
{
  const report = inspect(hex(buildSb({ inodeSize: 0 })));
  assert.equal(report.valid, false);
  assert.deepEqual(report.errors, ['The inode size field is zero in a dynamic-revision superblock.']);
  const small = inspect(hex(buildSb({ inodeSize: 64 })));
  assert.equal(small.valid, false);
  assert.deepEqual(small.errors, ['The inode size 64 is smaller than the 128-byte minimum.']);
}
{
  const report = inspect(hex(buildSb({ blocksHi: 1, freeBlocksHi: 2, rBlocksHi: 3 })));
  assert.equal(report.blocksCount, 1024, 'hi fields ignored without the 64-bit feature');
  assert.equal(report.freeBlocks, 512);
  assert.equal(report.reservedBlocks, 128);
  assert.deepEqual(report.warnings, ['The 64-bit feature is not set but the high block-count fields are non-zero; they are ignored.']);
}
{
  const report = inspect(hex(buildSb({
    incompat: 0x80, descSize: 64, blocksHi: 1, blocksCount: 100, freeBlocksHi: 1, freeBlocks: 50,
    rBlocksHi: 0, rBlocksCount: 10, logClusterSize: 2
  })));
  assert.equal(report.blocksCount, 4294967396, '64-bit block count combines hi and lo');
  assert.equal(report.freeBlocks, 4294967346, '64-bit free block count combines hi and lo');
  assert.equal(report.reservedBlocks, 10, 'reserved hi is zero');
  assert.equal(report.descSize, 64);
  assert.equal(report.fsType, 'ext4', '64bit marks ext4');
  assert.equal(report.valid, true);
  assert.equal(report.sizeBytes, 4294967396 * 4096, 'size multiplies the 64-bit count');
  assert.equal(report.sizeText, '16 TiB');
  assert.equal(report.warnings.length, 0);
}
{
  const report = inspect(hex(buildSb({ incompat: 0x80, descSize: 16 })));
  assert.equal(report.valid, true);
  assert.deepEqual(report.warnings, ['The 64-bit feature is set but the group descriptor size is 16 bytes.']);
}
{
  const report = inspect(hex(buildSb({ compat: 0x4 })));
  assert.equal(report.fsType, 'ext3', 'journal without ext4 features is ext3');
  assert.equal(report.hasJournal, true);
  assert.equal(rowOf(report, 'Journal'), 'unset');
  assert.deepEqual(report.warnings, ['has_journal is set but the superblock records no journal inode or device.']);
}
{
  const report = inspect(hex(buildSb({ compat: 0x4, journalDev: 2050 })));
  assert.equal(rowOf(report, 'Journal'), 'device 2050');
  assert.deepEqual(report.warnings, []);
}
{
  const report = inspect(hex(buildSb({ compat: 0x3c, incompat: 0x2, roCompat: 0x3 })));
  assert.equal(report.fsType, 'ext3', 'ext3 feature set');
  assert.equal(report.featuresText, 'has_journal ext_attr resize_inode dir_index filetype sparse_super large_file');
  assert.equal(report.valid, true);
}
{
  // Feature classification with every ext4-only marker stripped.
  assert.equal(inspect(hex(buildSb({ compat: 0x4, incompat: 0x2, roCompat: 0x3 }))).fsType, 'ext3');
  assert.equal(inspect(hex(buildSb({ compat: 0x38, incompat: 0x2, roCompat: 0x3 }))).fsType, 'ext2');
  assert.equal(inspect(hex(buildSb({ incompat: 0x40 }))).fsType, 'ext4', 'extent alone means ext4');
  assert.equal(inspect(hex(buildSb({ incompat: 0x2, compat: 0x4, roCompat: 0x8 }))).fsType, 'ext4', 'huge_file means ext4');
  assert.equal(inspect(hex(buildSb({ compat: 0x200, incompat: 0x2 }))).fsType, 'ext4', 'sparse_super2 means ext4');
  assert.equal(inspect(hex(buildSb({ compat: 0x800, incompat: 0x2 }))).fsType, 'ext4', 'stable_inodes means ext4');
  assert.equal(inspect(hex(buildSb({ compat: 0x1000, incompat: 0x2 }))).fsType, 'ext4', 'orphan_file means ext4');
}
{
  const report = inspect(hex(buildSb({ incompat: 0x80000000 })));
  assert.equal(report.unknownIncompat, 0x80000000);
  assert.equal(report.valid, true);
  assert.deepEqual(report.warnings, [
    'Incompatible feature bitmask 0x80000000 is not described by this decoder; a kernel that does not know it refuses to mount the filesystem.'
  ]);
}
{
  const report = inspect(hex(buildSb({ roCompat: 0x20000000 })));
  assert.equal(report.unknownRoCompat, 0x20000000);
  assert.deepEqual(report.warnings, [
    'Read-only compatible feature bitmask 0x20000000 is not described by this decoder; the filesystem can still be mounted read-only.'
  ]);
}
{
  const report = inspect(hex(buildSb({ compat: 0x40000000 })));
  assert.equal(report.unknownCompat, 0x40000000);
  assert.equal(report.warnings.length, 0);
  assert.deepEqual(report.notes, [
    'Compatible feature bitmask 0x40000000 is not described by this decoder; it can safely be ignored.'
  ]);
}
{
  const report = inspect(hex(buildSb({ mntCount: 5, maxMntCount: 30 })));
  assert.equal(rowOf(report, 'Mount count'), '5 of 30');
  assert.deepEqual(report.notes, []);
  const due = inspect(hex(buildSb({ mntCount: 31, maxMntCount: 30 })));
  assert.equal(rowOf(due, 'Mount count'), '31 of 30');
  assert.deepEqual(due.notes, ['Mounted 31 times, above the maximum of 30; a filesystem check is due.']);
}
{
  const report = inspect(hex(buildSb({ checkInterval: 2592000 })));
  assert.equal(report.checkIntervalText, '2,592,000 seconds (30 days)');
  assert.equal(rowOf(report, 'Check interval'), '2,592,000 seconds (30 days)');
  assert.equal(inspect(hex(buildSb({ checkInterval: 86400 }))).checkIntervalText, '86,400 seconds (1 day)');
  assert.equal(inspect(hex(buildSb({ checkInterval: 0 }))).checkIntervalText, 'none');
}
{
  const all = 0x1 | 0x2 | 0x4 | 0x8 | 0x10 | 0x20 | 0x100 | 0x200 | 0x400 | 0x800;
  const data = inspect(hex(buildSb({ defaultMountOpts: all })));
  assert.equal(data.defaultMountOptsText, 'journal_data debug bsdgroups user_xattr acl uid16 nobarrier block_validity discard nodelalloc');
  assert.equal(data.defaultMountOptNames.length, 10);
  assert.equal(inspect(hex(buildSb({ defaultMountOpts: 0x40 }))).defaultMountOptsText, 'journal_data_ordered');
  assert.equal(inspect(hex(buildSb({ defaultMountOpts: 0x20 }))).defaultMountOptsText, 'journal_data');
  const odd = inspect(hex(buildSb({ defaultMountOpts: 0x1000 | 0x8 })));
  assert.equal(odd.defaultMountOptsUnknown, 0x1000);
  assert.equal(odd.defaultMountOptsText, 'acl');
  assert.equal(odd.rows.some((row) => row[0] === 'Default mount options' && row[1] === 'acl'), true);
}
{
  const valid = buildSb({ metadataCsum: true });
  assert.equal(valid.readUInt32LE(0x3fc), crc32c(valid.subarray(0, 1020)), 'writer crc agrees with the test');
  const report = inspect(hex(valid));
  assert.equal(report.checksumStatus, 'valid');
  assert.equal(report.checksumType, 1);
  assert.equal(report.checksumTypeText, 'crc32c');
  assert.equal(report.checksumText, hex32(valid.readUInt32LE(0x3fc)) + ' (valid)');
  assert.deepEqual(report.warnings, []);
  assert.deepEqual(report.errors, []);
  const bad = Buffer.from(valid);
  bad[0x78] = 0x41; // change the label without refreshing the checksum
  const broken = inspect(hex(bad));
  assert.equal(broken.valid, false);
  assert.equal(broken.checksumStatus, 'mismatch');
  assert.equal(broken.checksumStored, valid.readUInt32LE(0x3fc));
  assert.equal(broken.checksumComputed, crc32c(bad.subarray(0, 1020)));
  assert.deepEqual(broken.errors, [
    'The metadata checksum ' + hex32(valid.readUInt32LE(0x3fc)) + ' does not match the computed crc32c '
      + hex32(crc32c(bad.subarray(0, 1020))) + '; the superblock is corrupt or was edited.'
  ]);
  assert.equal(broken.warnings.length, 0, 'no state or feature warnings on the broken fixture');
}
{
  const report = inspect(hex(buildSb({ metadataCsum: true, checksumTypeSet: false })));
  assert.equal(report.checksumStatus, 'not-verified');
  assert.equal(report.checksumType, 0);
  assert.equal(report.checksumTypeText, 'none');
  assert.deepEqual(report.warnings, ['The checksum type 0 is not crc32c (1); the superblock checksum was not verified.']);
  assert.equal(report.valid, true);
  assert.equal(rowOf(report, 'Checksum').endsWith('(not verified: checksum type 0)'), true);
}
{
  const report = inspect(hex(buildSb({ revLevel: 0, compat: 0x4, inodeSize: 512, firstIno: 99 })));
  assert.equal(report.revLevel, 0);
  assert.equal(report.inodeSize, 128, 'rev 0 fixes the inode size');
  assert.equal(report.firstIno, 11, 'rev 0 fixes the first inode');
  assert.equal(report.featuresText, '(none)', 'rev 0 ignores feature bits');
  assert.equal(report.fsType, 'ext2');
  assert.equal(report.journalInum, 0);
  assert.equal(report.notes.length, 1);
  assert.equal(report.valid, true);
}
{
  const report = inspect(hex(buildSb({ compat: 0x1000, orphanFileInum: 12, incompat: 0x80, descSize: 64, blocksHi: 0, freeBlocksHi: 0, rBlocksHi: 0, metadataCsum: true })));
  assert.equal(report.featuresText, 'orphan_file 64bit metadata_csum');
  assert.equal(report.orphanFileInum, 12);
  const noFeature = inspect(hex(buildSb({ compat: 0, orphanFileInum: 12 })));
  assert.equal(noFeature.orphanFileInum, 0, 'orphan inode only reported with the feature');
}
{
  const report = inspect(hex(buildSb({ incompat: 0x2000 | 0x80, descSize: 64, checksumSeed: 0x1234abcd, roCompat: 0x400, metadataCsum: true, checksumType: 1 })));
  assert.equal(report.checksumSeed, 0x1234abcd);
  assert.equal(rowOf(report, 'Checksum seed'), '0x1234abcd');
  assert.equal(report.featuresText, '64bit metadata_csum_seed metadata_csum');
}
{
  const report = inspect(hex(buildSb({ mtime: 1768478400, wtime: 1768478400, mkfsTime: 1768478400, lastCheck: 1768478400 })));
  assert.equal(report.mountTimeText, '2026-01-15 12:00:00 UTC');
  assert.equal(report.writeTimeText, '2026-01-15 12:00:00 UTC');
  assert.equal(report.mkfsTimeText, '2026-01-15 12:00:00 UTC');
  assert.equal(report.lastCheckText, '2026-01-15 12:00:00 UTC');
  const hi = inspect(hex(buildSb({ wtime: 0, wtimeHi: 1, mkfsTime: 0, mkfsTimeHi: 1 })));
  assert.equal(hi.writeTime, 4294967296, 'upper write-time byte counts 2^32 seconds');
  assert.equal(hi.mkfsTime, 4294967296);
  assert.equal(hi.writeTimeText, '2106-02-07 06:28:16 UTC');
  const huge = inspect(hex(buildSb({ wtime: 1, wtimeHi: 255 })));
  assert.equal(huge.writeTimeText, 'unreadable', 'beyond year 9999 is unreadable');
  const max32 = inspect(hex(buildSb({ wtime: 2147483647 })));
  assert.equal(max32.writeTimeText, '2038-01-19 03:14:07 UTC');
}
{
  const report = inspect(hex(buildSb({ incompat: 0x200, logGroupsPerFlex: 4 })));
  assert.equal(report.flexGroupSize, 16);
  const none = inspect(hex(buildSb({ incompat: 0, logGroupsPerFlex: 4 })));
  assert.equal(none.flexGroupSize, null);
}
{
  const report = inspect(hex(buildSb({
    incompat: 0x80, descSize: 64, patches: [[0x04, 'u32', 0xfffffff0], [0x150, 'u32', 0x200000]]
  })));
  assert.equal(report.valid, true, 'a block count above the exact range is still shown');
  assert.deepEqual(report.warnings, ['The block count exceeds 9,007,199,254,740,991 and is shown approximately.']);
}
{
  const control = buildSb({ label: 'AB' });
  control[0x78] = 0x41; control[0x79] = 0x01; control[0x7a] = 0x42; control[0x7b] = 0x00;
  const report = inspect(hex(control));
  assert.equal(report.label, 'A\ufffdB', 'control characters become replacement marks');
}

// ---------- Refusals and offset detection.
assert.equal(failure(''), 'Paste an ext2/3/4 superblock as hexadecimal: 1024 bytes (2048 hex digits), or the first 2048 bytes of a filesystem image.');
assert.equal(failure('   \n  '), 'Paste an ext2/3/4 superblock as hexadecimal: 1024 bytes (2048 hex digits), or the first 2048 bytes of a filesystem image.');
assert.equal(failure('zz'), '"zz" is not hexadecimal; paste the hex bytes only.');
assert.equal(failure('213'), 'The hex digits must come in pairs; "213" has an odd count.');
assert.equal(failure('ab'.repeat(4097)), 'Superblocks are read from up to 4096 bytes; more were pasted. Load the file instead.');
assert.equal(failure('0a'.repeat(512)), 'A superblock is 1024 bytes; 512 bytes were given.');
{
  const wrongMagic = Buffer.alloc(1024, 0);
  assert.equal(failure(hex(wrongMagic)),
    'No ext2/3/4 superblock found: the little-endian magic 0xEF53 (bytes 53 EF) must sit at offset 0x38 of the superblock, or at byte 0x438 of an image that includes the first 1024 bytes.');
}
{
  const partial = Buffer.alloc(1100, 0);
  partial.writeUInt16LE(0xef53, 1024 + 0x38);
  assert.equal(failure(hex(partial)), 'The superblock at byte 1024 needs 1024 bytes; the input ends at byte 1100.');
}
{
  const onlySb = buildSb();
  const image = Buffer.concat([Buffer.alloc(1024, 0), onlySb]);
  assert.equal(image.length, 2048);
  const report = inspect(hex(image));
  assert.equal(report.superblockOffset, 1024);
  assert.equal(report.label, 'SYNTH');
  assert.equal(report.valid, true);
  // An image whose boot sector also happens to repeat the magic still uses byte 1024.
  const decoy = Buffer.from(image);
  decoy.writeUInt16LE(0xef53, 0x38);
  const picked = inspect(hex(decoy));
  assert.equal(picked.superblockOffset, 1024, 'the image superblock wins over a boot-sector match');
}
{
  const sbText = hex(buildSb()).match(/../g).join(' ');
  const report = inspect('0x' + sbText.replace(/ /g, ',0x'));
  assert.equal(report.label, 'SYNTH', 'separators and 0x prefixes accepted');
  assert.equal(inspect(sbText.toUpperCase()).label, 'SYNTH', 'uppercase accepted');
  assert.equal(inspect(hex(buildSb()).match(/.{1,32}/g).join('\n')).label, 'SYNTH', 'line breaks accepted');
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
assert.equal(record.added, '2026-12-19T15:49:00Z', 'added date');
assert.equal(record.sources.length, 4, 'four citations');
assert.deepEqual(record.sources.map((source) => source.url), [
  'https://docs.kernel.org/filesystems/ext4/super.html',
  'https://man7.org/linux/man-pages/man5/ext4.5.html',
  'https://man7.org/linux/man-pages/man8/dumpe2fs.8.html',
  'https://man7.org/linux/man-pages/man8/mke2fs.8.html'
], 'source URLs');
for (const source of record.sources) assert.ok(source.title.length > 20, 'source title is specific');
assert.ok(record.method.length > 900, 'method text');
assert.ok(record.description.length > 150, 'description');
assert.ok(record.guidance.length < 520, 'guidance stays short');
assert.equal(record.aliases.length, new Set(record.aliases.map((alias) => alias.toLowerCase())).size, 'aliases are distinct');
for (const tag of ['system', 'ext4', 'superblock', 'filesystem', 'ext2', 'ext3', 'metadata-csum', 'decoder', 'analysis-validation']) {
  assert.ok(record.tags.includes(tag), 'tag: ' + tag);
}
assert.equal(html.includes('id="ext4-sb-form"'), true, 'the form has an id');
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
assert.equal(catalog.tools.length, 3110, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2848, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'System').length, 82, 'System count');

console.log(`${slug}: ${record.testCases.length} catalog cases, ${Object.keys(vectors.fixtures).length} dumpe2fs fixtures, synthetic layouts, checksum, defects and page contract ok`);
