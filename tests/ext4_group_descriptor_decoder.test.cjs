/* ext4 group descriptor decoder: the 32- and 64-byte little-endian field
   layout, the high-half combining, the group flags, the bitmap checksums and
   the metadata_csum crc32c descriptor checksum. Checked field by field against
   dumpe2fs 1.47.2 for nine real mke2fs groups (64-bit and 32-bit descriptors,
   with and without metadata_csum, seed from s_checksum_seed or the UUID) and
   against an independent descriptor writer and bitwise crc32c for boundaries. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'ext4-group-descriptor-decoder';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* ext4-group-descriptor-core:start */';
const endMarker = '/* ext4-group-descriptor-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(core), 'the core stays free of DOM access');
const C = vm.runInThisContext('(function(){\n' + core + '\nreturn Ext4GroupDescriptorCore;\n})')();

const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record exists');
const vectors = JSON.parse(fs.readFileSync(path.join(root, 'tests/fixtures/ext4_group_descriptor_vectors.json'), 'utf8'));

const plain = (value) => JSON.parse(JSON.stringify(value));
const inspect = (text, group, key) => plain(C.inspect(text, group, key));
const failure = (text, group, key) => {
  try { inspect(text, group, key); } catch (error) { return error.message; }
  return null;
};
const rowOf = (report, label) => {
  const hit = report.rows.find((row) => row[0] === label);
  return hit ? hit[1] : null;
};
const commas = (value) => String(value).replace(/\B(?=(\d{3})+(?!\d))/g, ',');

// ---------- dumpe2fs fixtures: one real group descriptor each.
const fixtureNames = Object.keys(vectors.fixtures);
assert.equal(fixtureNames.length, 9, 'nine recorded dumpe2fs groups');
let withSeed = 0;
let withoutMetadataCsum = 0;
for (const [name, fx] of Object.entries(vectors.fixtures)) {
  const e = fx.expected;
  const report = inspect(fx.hex, String(e.group), fx.key);
  assert.equal(report.descSize, e.descSize, name + ': descriptor size');
  assert.equal(report.is64, e.is64, name + ': 64bit form');
  assert.equal(report.group, e.group, name + ': group number');
  assert.equal(report.blank, false, name + ': not blank');
  assert.equal(report.headline, 'Block group ' + commas(e.group), name + ': headline');
  assert.equal(report.blockBitmap, e.blockBitmap, name + ': block bitmap block');
  assert.equal(report.inodeBitmap, e.inodeBitmap, name + ': inode bitmap block');
  assert.equal(report.inodeTable, e.inodeTable, name + ': inode table block');
  assert.equal(report.freeBlocks, e.freeBlocks, name + ': free blocks');
  assert.equal(report.freeInodes, e.freeInodes, name + ': free inodes');
  assert.equal(report.usedDirs, e.usedDirs, name + ': directories');
  assert.equal(report.itableUnused, e.itableUnused, name + ': unused inodes');
  assert.equal(report.blockBitmapCsum, e.blockBitmapCsum, name + ': block bitmap checksum');
  assert.equal(report.inodeBitmapCsum, e.inodeBitmapCsum, name + ': inode bitmap checksum');
  assert.deepEqual(report.flagNames, e.flags, name + ': flags');
  assert.equal(report.flags, parseInt(fx.hex.slice(0x12 * 2, 0x12 * 2 + 4).match(/../g).reverse().join(''), 16), name + ': raw flags field');
  assert.equal(rowOf(report, 'Flag bits'), '0x' + fx.hex.slice(0x12 * 2, 0x12 * 2 + 4).match(/../g).reverse().join(''), name + ': flag bits row');
  if (fx.flagsFromDumpe2fs) {
    assert.equal(report.flagsText, e.flags.join(' ') || '(none)', name + ': flags text matches dumpe2fs');
  }
  const descText = e.descSize === 64 ? '64 bytes (64bit feature)' : '32 bytes (64bit feature not set)';
  assert.equal(report.rows[0][1], descText, name + ': descriptor size row');
  assert.equal(rowOf(report, 'Block bitmap'), `block ${commas(e.blockBitmap)} \u00b7 csum 0x${e.blockBitmapCsum.toString(16).padStart(8, '0')}`, name + ': block bitmap row');
  assert.equal(rowOf(report, 'Inode bitmap'), `block ${commas(e.inodeBitmap)} \u00b7 csum 0x${e.inodeBitmapCsum.toString(16).padStart(8, '0')}`, name + ': inode bitmap row');
  assert.equal(rowOf(report, 'Inode table'), 'starts at block ' + commas(e.inodeTable), name + ': inode table row');
  assert.equal(rowOf(report, 'Free blocks'), commas(e.freeBlocks), name + ': free blocks row');
  assert.equal(rowOf(report, 'Free inodes'), commas(e.freeInodes), name + ': free inodes row');
  assert.equal(rowOf(report, 'Unused inodes'), commas(e.itableUnused), name + ': unused inodes row');
  assert.equal(report.checksumStored, e.csum, name + ': stored checksum matches dumpe2fs');
  if (fx.hasMetadataCsum) {
    withSeed += 1;
    assert.equal(report.checksumComputed, e.csum, name + ': computed checksum');
    assert.equal(report.checksumStatus, 'valid', name + ': checksum status');
    assert.equal(report.checksumText, `0x${e.csum.toString(16).padStart(4, '0')} (valid)`, name + ': checksum text');
    assert.equal(rowOf(report, 'Descriptor checksum'), report.checksumText, name + ': checksum row');
    assert.deepEqual(report.errors, [], name + ': no errors');
    assert.equal(report.valid, true, name + ': valid');
  } else {
    withoutMetadataCsum += 1;
    assert.equal(fx.key, '', name + ': no key for an unchecksummed filesystem');
    assert.equal(report.checksumStored, 0, name + ': zero stored checksum');
    assert.equal(report.checksumComputed, null, name + ': no computed checksum');
    assert.equal(report.checksumStatus, 'not-verified', name + ': checksum not verified');
    assert.equal(report.checksumText, '0x0000 (not verified: enter the checksum seed or filesystem UUID)', name + ': checksum text');
  }
  assert.equal(report.valid, true, name + ': no blocking error');
  assert.deepEqual(report.warnings, [], name + ': no warnings');
  assert.deepEqual(report.notes, [], name + ': no notes');
  assert.equal(report.excludeBitmap, 0, name + ': no exclude bitmap');
}
assert.equal(withSeed, 7, 'seven groups carry a metadata_csum checksum');
assert.equal(withoutMetadataCsum, 2, 'two groups come from a filesystem without metadata_csum');

// ---------- Independent descriptor writer and bitwise crc32c.
function crc32cBitwise(data, initial) {
  let crc = (initial === undefined ? 0xffffffff : initial) >>> 0;
  for (const byte of data) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit += 1) crc = (crc & 1) ? ((crc >>> 1) ^ 0x82f63b78) : (crc >>> 1);
  }
  return crc >>> 0;
}
function buildDescriptor(size, o = {}) {
  const b = Buffer.alloc(size, 0);
  const w16 = (off, v) => b.writeUInt16LE(v & 0xffff, off);
  const w32 = (off, v) => b.writeUInt32LE(v >>> 0, off);
  w32(0x00, o.bb || 0); w32(0x04, o.ib || 0); w32(0x08, o.it || 0);
  w16(0x0c, o.fb || 0); w16(0x0e, o.fi || 0); w16(0x10, o.ud || 0); w16(0x12, o.flags || 0);
  w32(0x14, o.excl || 0); w16(0x18, o.bbc || 0); w16(0x1a, o.ibc || 0); w16(0x1c, o.unused || 0);
  if (size === 64) {
    w32(0x20, o.bbHi || 0); w32(0x24, o.ibHi || 0); w32(0x28, o.itHi || 0);
    w16(0x2c, o.fbHi || 0); w16(0x2e, o.fiHi || 0); w16(0x30, o.udHi || 0); w16(0x32, o.unusedHi || 0);
    w32(0x34, o.exclHi || 0); w16(0x38, o.bbcHi || 0); w16(0x3a, o.ibcHi || 0); w32(0x3c, o.reserved || 0);
  }
  return b;
}
function descriptorCsum(buffer, group, seed) {
  const zeroed = Buffer.from(buffer);
  zeroed.writeUInt16LE(0, 0x1e);
  const groupBytes = Buffer.alloc(4);
  groupBytes.writeUInt32LE(group >>> 0, 0);
  let crc = crc32cBitwise(groupBytes, seed);
  crc = crc32cBitwise(zeroed, crc);
  return crc & 0xffff;
}
function signedDescriptor(size, group, seed, o) {
  const b = buildDescriptor(size, o);
  b.writeUInt16LE(descriptorCsum(b, group, seed), 0x1e);
  return b.toString('hex');
}

// The bitwise crc32c agrees with the page's table implementation on known vectors.
{
  // The kernel and e2fsprogs keep the running crc32c without the final complement,
  // so "123456789" is 0xe3069283 only after complementing (Castagnoli check value).
  const raw = crc32cBitwise(Buffer.from('123456789'));
  assert.equal((raw ^ 0xffffffff) >>> 0, 0xe3069283, 'crc32c Castagnoli check value');
  assert.equal(raw, 0x1cf96d7c, 'uncomplemented running crc32c check value');
  assert.equal(C.crc32c(Buffer.from('123456789'), 0, 9, 0xffffffff), raw, 'page crc32c matches the bitwise model');
  assert.equal(crc32cBitwise(Buffer.from('')), 0xffffffff, 'empty crc32c is the seed');
  assert.equal(C.crc32c(Buffer.from(''), 0, 0, 0xffffffff), 0xffffffff, 'the page seed passes through an empty input');
}

// The shipped example is the recorded group-0 descriptor with its stored seed.
const exampleHex = vectors.fixtures['a-group-0'].hex;
assert.ok(html.includes(exampleHex), 'the page ships the recorded group-0 descriptor as its example');
assert.ok(html.includes('0xeb292dd0'), 'the example carries the stored checksum seed');

// ---------- Synthetic boundaries.
{
  const hex = signedDescriptor(64, 42, 0x1a2b3c4d, {
    bb: 2, ib: 3, it: 4, fb: 0xffff, fi: 1, ud: 1, flags: 0x7, bbc: 0xaaaa, ibc: 0xbbbb, unused: 2,
    bbHi: 1, ibHi: 2, itHi: 0, fbHi: 1, fiHi: 2, udHi: 1, unusedHi: 0, exclHi: 1, bbcHi: 0xcccc, ibcHi: 0xdddd
  });
  const r = inspect(hex, '42', '0x1a2b3c4d');
  assert.equal(r.blockBitmap, 4294967298, 'block bitmap high half');
  assert.equal(r.inodeBitmap, 8589934595, 'inode bitmap high half');
  assert.equal(r.inodeTable, 4, 'inode table high half zero');
  assert.equal(r.freeBlocks, 131071, 'free blocks high half');
  assert.equal(r.freeInodes, 131073, 'free inodes high half');
  assert.equal(r.usedDirs, 65537, 'directories high half');
  assert.equal(r.itableUnused, 2, 'unused inodes high half');
  assert.equal(r.excludeBitmap, 4294967296, 'exclude bitmap high half');
  assert.equal(r.blockBitmapCsum, 0xccccaaaa, 'block bitmap checksum combines halves');
  assert.equal(r.inodeBitmapCsum, 0xddddbbbb, 'inode bitmap checksum combines halves');
  assert.equal(r.row, undefined);
  assert.equal(rowOf(r, 'Block bitmap'), 'block 4,294,967,298 \u00b7 csum 0xccccaaaa');
  assert.equal(rowOf(r, 'Free blocks'), '131,071');
  assert.equal(rowOf(r, 'Exclude bitmap'), 'block 4,294,967,296');
  assert.deepEqual(r.flagNames, ['INODE_UNINIT', 'BLOCK_UNINIT', 'INODE_ZEROED']);
  assert.equal(r.checksumStatus, 'valid');
  assert.equal(r.valid, true);
  assert.deepEqual(r.warnings, []);
  assert.deepEqual(r.notes, ['bg_exclude_bitmap points at block 4,294,967,296; the snapshot exclusion bitmap is used only with the exclude_bitmap feature.']);
}
{
  const r = inspect(signedDescriptor(32, 0, 0x1a2b3c4d, { bb: 10, ib: 11, it: 12, flags: 0x5 | 0x18 }), '0', '0x1a2b3c4d');
  assert.equal(r.unknownFlags, 0x18);
  assert.deepEqual(r.flagNames, ['INODE_UNINIT', 'INODE_ZEROED']);
  assert.deepEqual(r.warnings, []);
  assert.deepEqual(r.notes, ['Unknown group flag bits 0x0018 are set; they are not defined by the ext4 disk layout.']);
  assert.ok(r.flagItems.includes('unknown bits 0x0018'));
}
{
  const r = inspect(signedDescriptor(32, 0, 0x1a2b3c4d, { bb: 20, ib: 21, it: 22, fi: 5, fb: 5, flags: 0x2 }), '0', '0x1a2b3c4d');
  assert.deepEqual(r.flagNames, ['BLOCK_UNINIT']);
  assert.equal(r.flagsText, 'BLOCK_UNINIT');
  assert.ok(r.flagItems[0].startsWith('2 BLOCK_UNINIT'));
  assert.equal(r.valid, true);
}
{
  const r = inspect(signedDescriptor(32, 3, 0x1a2b3c4d, { bb: 30, ib: 31, it: 32, fi: 10, fb: 999, ud: 2, unused: 11 }), '3', '0x1a2b3c4d');
  assert.deepEqual(r.warnings, ['bg_itable_unused (11) is above the free inode count (10); unused inode entries count as free inodes, so the two fields disagree.']);
  assert.equal(r.valid, true);
  const equal = inspect(signedDescriptor(32, 0, 0x1a2b3c4d, { bb: 30, ib: 31, it: 32, fi: 10, fb: 999, unused: 10 }), '0', '0x1a2b3c4d');
  assert.deepEqual(equal.warnings, [], 'unused equal to free inodes is consistent');
}
{
  const r = inspect(signedDescriptor(32, 0, 0x1a2b3c4d, { flags: 0x4 }), '0', '0x1a2b3c4d');
  assert.equal(r.blockBitmap, 0);
  assert.deepEqual(r.warnings, [
    'bg_block_bitmap is 0: the block bitmap location is missing, so the descriptor is uninitialised or was never written.',
    'bg_inode_bitmap is 0: the inode bitmap location is missing.',
    'bg_inode_table is 0: the inode table location is missing.'
  ]);
  assert.equal(r.valid, true, 'missing locations are warnings, not errors');
  assert.equal(rowOf(r, 'Block bitmap'), 'block 0 \u00b7 csum 0x00000000');
}
{
  const r = inspect(signedDescriptor(64, 0, 0x1a2b3c4d, { bb: 40, ib: 41, it: 42, fi: 7, fb: 8, ud: 1, unused: 3, reserved: 1 }), '0', '0x1a2b3c4d');
  assert.equal(r.reserved, 1);
  assert.deepEqual(r.warnings, ['bg_reserved is 0x00000001; the field at 0x3C pads the descriptor to 64 bytes and is zero in a valid descriptor.']);
  assert.equal(r.checksumStatus, 'valid', 'reserved padding is part of the checksum');
}
{
  const blank = inspect('00'.repeat(64), '5', '');
  assert.equal(blank.blank, true);
  assert.equal(blank.headline, 'Unused group descriptor');
  assert.equal(blank.subline, '64 bytes (64bit feature), all zero');
  assert.equal(blank.descSize, 64);
  assert.equal(blank.group, 5);
  assert.equal(blank.checksumStatus, 'unused');
  assert.equal(blank.checksumText, '0x0000 (unused descriptor)');
  assert.equal(rowOf(blank, 'Block bitmap'), 'none');
  assert.equal(rowOf(blank, 'Descriptor checksum'), '0x0000 (unused descriptor)');
  assert.deepEqual(blank.notes, ['All-zero descriptor: this block group is unused, or its descriptor was never written; descriptors past the last block group are zero-filled.']);
  assert.equal(blank.valid, true);
  const blank32 = inspect('00'.repeat(32), '', '');
  assert.equal(blank32.subline, '32 bytes (64bit feature not set), all zero');
  assert.equal(blank32.group, 0, 'an empty group field means group 0');
  assert.equal(blank32.is64, false);
}
{
  const g1 = vectors.fixtures['a-group-1'];
  const r = inspect(g1.hex, '0', g1.key);
  assert.equal(r.checksumStatus, 'mismatch', 'group 1 descriptor checked as group 0');
  assert.notEqual(r.checksumComputed, 0x9705);
  assert.equal(r.valid, false);
  assert.equal(r.errors.length, 1);
  assert.ok(r.errors[0].startsWith('The descriptor checksum 0x9705 does not match the computed crc32c 0x'));
  assert.equal(rowOf(r, 'Descriptor checksum'), `0x9705 (mismatch, computed 0x${r.checksumComputed.toString(16).padStart(4, '0')})`);
}
{
  const desc = buildDescriptor(32, { bb: 50, ib: 51, it: 52, fi: 9, fb: 9 });
  const stored = descriptorCsum(desc, 0, 0xffffffff);
  desc.writeUInt16LE(stored, 0x1e);
  const r = inspect(desc.toString('hex'), '0', '0x1a2b3c4e');
  assert.equal(r.checksumStatus, 'mismatch');
  assert.equal(r.valid, false);
  assert.equal(r.checksumComputed, descriptorCsum(desc, 0, 0x1a2b3c4e));
  assert.equal(r.checksumText, `0x${stored.toString(16).padStart(4, '0')} (mismatch, computed 0x${r.checksumComputed.toString(16).padStart(4, '0')})`);
}
{
  const r = inspect(signedDescriptor(32, 4294967295, 0, { bb: 60, ib: 61, it: 62, fi: 4, fb: 4 }), '4294967295', '');
  assert.equal(r.headline, 'Block group 4,294,967,295');
  assert.equal(r.group, 4294967295);
  assert.equal(r.checksumStatus, 'not-verified');
  assert.equal(r.valid, true);
}
{
  const r = inspect(signedDescriptor(64, 0, 0, { bb: 0xffffffff, ib: 0xfffffffe, it: 0xfffffffd, fi: 1, fb: 1, bbHi: 0xffffffff, ibHi: 0xffffffff, itHi: 0xffffffff }), '0', '');
  assert.ok(r.blockBitmap > 9007199254740991, 'block bitmap is beyond the exact integer range');
  assert.ok(r.warnings.includes('A 64-bit block number exceeds 9,007,199,254,740,991 and is shown approximately.'));
  assert.deepEqual(r.warnings, ['A 64-bit block number exceeds 9,007,199,254,740,991 and is shown approximately.']);
  assert.equal(r.valid, true);
}
{
  const uuid = '11223344-5566-4788-99aa-bbccddeeff00';
  const seed = crc32cBitwise(Buffer.from('112233445566478899aabbccddeeff00', 'hex'), 0xffffffff);
  const parsed = C.parseKey(uuid);
  assert.equal(parsed.kind, 'uuid');
  assert.equal(parsed.seed, seed);
  assert.deepEqual(C.parseKey('0x1a2b3c4d'), { kind: 'seed', seed: 0x1a2b3c4d });
  assert.deepEqual(C.parseKey('1A2B3C4D'), { kind: 'seed', seed: 0x1a2b3c4d });
  assert.deepEqual(C.parseKey('112233445566478899AABBCCDDEEFF00'), { kind: 'uuid', seed });
  assert.equal(C.parseKey(''), null);
  assert.equal(C.parseKey('   '), null);
  const r = inspect(signedDescriptor(32, 7, seed, { bb: 70, ib: 71, it: 72, fi: 6, fb: 6 }), '7', uuid);
  assert.equal(r.checksumStatus, 'valid');
  assert.equal(r.keyKind, 'uuid');
  assert.equal(r.seedUsed, seed);
}
{
  const r = inspect(exampleHex.match(/../g).join(' '), '0', '0xeb292dd0');
  assert.equal(r.blockBitmap, 130);
  assert.equal(r.checksumStatus, 'valid');
  const prefixed = inspect(exampleHex.match(/../g).map((b) => '0x' + b).join(','), '0', '0xeb292dd0');
  assert.equal(prefixed.checksumStatus, 'valid');
  const upper = inspect(exampleHex.toUpperCase(), '0', '0xEB292DD0');
  assert.equal(upper.checksumStatus, 'valid');
  const lines = inspect(exampleHex.match(/.{1,32}/g).join('\n'), '0\n', '0xeb292dd0');
  assert.equal(lines.group, 0, 'a newline in the group field is trimmed');
  assert.equal(lines.checksumStatus, 'valid');
}

// ---------- Refusals.
const emptyMsg = 'Paste an ext4 block group descriptor as hexadecimal: 32 bytes (64 hex digits) for a 32-byte descriptor or 64 bytes (128 hex digits) for a 64-bit descriptor.';
assert.equal(failure('', '0', ''), emptyMsg);
assert.equal(failure('   \n\t ', '0', ''), emptyMsg);
assert.equal(failure('0x', '0', ''), emptyMsg);
assert.equal(failure('zz', '0', ''), '"zz" is not hexadecimal; paste the hex bytes only.');
assert.equal(failure('213', '0', ''), 'The hex digits must come in pairs; "213" has an odd count.');
assert.equal(failure('ab'.repeat(1), '0', ''), 'A group descriptor is 32 bytes (64bit feature not set) or 64 bytes (64bit feature set); 1 byte was given.');
assert.equal(failure('ab'.repeat(31), '0', ''), 'A group descriptor is 32 bytes (64bit feature not set) or 64 bytes (64bit feature set); 31 bytes were given.');
assert.equal(failure('ab'.repeat(33), '0', ''), 'A group descriptor is 32 bytes (64bit feature not set) or 64 bytes (64bit feature set); 33 bytes were given.');
assert.equal(failure('ab'.repeat(63), '0', ''), 'A group descriptor is 32 bytes (64bit feature not set) or 64 bytes (64bit feature set); 63 bytes were given.');
assert.equal(failure('ab'.repeat(65), '0', ''), 'A group descriptor is 32 bytes (64bit feature not set) or 64 bytes (64bit feature set); 65 bytes were given.');
assert.equal(failure('ab'.repeat(4097), '0', ''), 'Group descriptors are read from up to 4096 bytes; more were pasted.');
assert.equal(failure('ab'.repeat(32), '-1', ''), 'The group number must be a whole number from 0 to 4,294,967,295.');
assert.equal(failure('ab'.repeat(32), '1.5', ''), 'The group number must be a whole number from 0 to 4,294,967,295.');
assert.equal(failure('ab'.repeat(32), 'abc', ''), 'The group number must be a whole number from 0 to 4,294,967,295.');
assert.equal(failure('ab'.repeat(32), '4294967296', ''), 'The group number must be a whole number from 0 to 4,294,967,295.');
assert.equal(failure('ab'.repeat(32), '0', 'xyz'), 'The checksum seed or filesystem UUID must be hexadecimal: 8 hex digits for a seed or 32 hex digits for a UUID.');
assert.equal(failure('ab'.repeat(32), '0', '1234'), 'Enter a 32-bit checksum seed (8 hex digits) or a filesystem UUID (32 hex digits, dashes allowed), or leave the field blank.');
assert.equal(failure('ab'.repeat(32), '0', '1234567890123456'), 'Enter a 32-bit checksum seed (8 hex digits) or a filesystem UUID (32 hex digits, dashes allowed), or leave the field blank.');
assert.equal(failure('ab'.repeat(16), 'abc', ''), 'A group descriptor is 32 bytes (64bit feature not set) or 64 bytes (64bit feature set); 16 bytes were given.');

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
  const input = testCase.input || {};
  if (testCase.kind === 'validation' && testCase.expectedError !== undefined) {
    assert.equal(failure(input.hex, input.group, input.key), testCase.expectedError, testCase.name + ': refusal text');
    continue;
  }
  const report = inspect(input.hex, input.group, input.key);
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
assert.equal(record.added, '2026-12-22T17:25:00Z', 'added date');
assert.equal(record.sources.length, 4, 'four citations');
assert.deepEqual(record.sources.map((source) => source.url), [
  'https://docs.kernel.org/filesystems/ext4/group_descr.html',
  'https://docs.kernel.org/filesystems/ext4/checksums.html',
  'https://docs.kernel.org/filesystems/ext4/super.html',
  'https://man7.org/linux/man-pages/man8/dumpe2fs.8.html'
], 'source URLs');
for (const source of record.sources) assert.ok(source.title.length > 20, 'source title is specific');
assert.ok(record.method.length > 900, 'method text');
assert.ok(record.description.length > 150, 'description');
assert.ok(record.guidance.length < 520, 'guidance stays short');
assert.equal(record.aliases.length, new Set(record.aliases.map((alias) => alias.toLowerCase())).size, 'aliases are distinct');
for (const tag of ['system', 'ext4', 'block-group', 'group-descriptor', 'filesystem', 'ext2', 'ext3', 'decoder', 'analysis-validation']) {
  assert.ok(record.tags.includes(tag), 'tag: ' + tag);
}
assert.equal(html.includes('id="ext4-gd-form"'), true, 'the form has an id');
assert.equal(/<button(?![^>]*\btype=)/.test(html), false, 'every button carries a type');
const ids = [...html.matchAll(/\sid="([^"]+)"/g)].map((match) => match[1]);
assert.equal(new Set(ids).size, ids.length, 'ids are unique');
assert.ok(!/https?:\/\/(?!www\.w3\.org\/2000\/svg)/.test(html), 'no off-site URLs in the page');
assert.ok(html.includes('novalidate'), 'the form is novalidate');
assert.ok(/<label[^>]*for="hex"/.test(html), 'the textarea is labelled');
assert.ok(/<label[^>]*for="group"/.test(html), 'the group field is labelled');
assert.ok(/<label[^>]*for="key"/.test(html), 'the key field is labelled');
assert.ok(html.includes('aria-live="polite"'), 'results are announced');
assert.ok(html.includes('role="alert"'), 'errors are announced');
assert.ok(html.includes('min-height:44px'), 'controls keep a 44 px target');
assert.ok(/Ctrl\+Enter/.test(html), 'the shortcut is documented');
assert.ok(/event\.ctrlKey \|\| event\.metaKey/.test(html), 'the shortcut is wired');
assert.ok(html.includes('id="example"'), 'the example button exists');
assert.ok(html.includes('tool-sources li,.tool-sources a{overflow-wrap:anywhere}'), 'source titles wrap');
assert.ok(!/form\.action|fetch\(|XMLHttpRequest/.test(html), 'the page never sends the record');
assert.ok(!/innerHTML|outerHTML|document\.write/.test(html), 'the page builds no HTML strings');

// Growth pins for this cycle.
assert.equal(catalog.tools.length, 3167, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2905, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'System').length, 85, 'System count');

console.log(`${slug}: ${record.testCases.length} catalog cases, ${fixtureNames.length} dumpe2fs groups, synthetic layouts, defects and page contract ok`);
