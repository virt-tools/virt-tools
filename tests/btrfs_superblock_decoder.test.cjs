/* btrfs superblock decoder: the three copies at 64 KiB / 64 MiB / 256 GiB, the
   documented little-endian layout, the four superblock checksums, the system chunk
   array, the backup root records and every catalog case. The fixtures under
   tests/fixtures were written from the documented offsets and read back with
   btrfs-progs 7.3 `inspect-internal dump-super -f` and `file` (libmagic): the two
   oracle outputs stored with each fixture are compared field by field below. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const crypto = require('node:crypto');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'btrfs-superblock-decoder';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* btrfs-superblock-core:start */';
const endMarker = '/* btrfs-superblock-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(core), 'the core stays free of DOM access');
const C = vm.runInThisContext('(function(){\n' + core + '\nreturn BtrfsSuperblockCore;\n})')();

const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record exists');
const vectors = JSON.parse(fs.readFileSync(path.join(root, 'tests/fixtures/btrfs_superblock_vectors.json'), 'utf8'));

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

// ---------- Independent crc32c (Castagnoli), standard init/xorout.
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
function crc32c(buffer) {
  let crc = 0xffffffff;
  for (const byte of buffer) crc = ((crc >>> 8) ^ CRC_TABLE[(crc ^ byte) & 0xff]) >>> 0;
  return (crc ^ 0xffffffff) >>> 0;
}

// ---------- Independent xxhash64 (XXH64), written from the specification.
const M64 = 0xffffffffffffffffn;
const XP1 = 11400714785074694791n;
const XP2 = 14029467366897019727n;
const XP3 = 1609587929392839161n;
const XP4 = 9650029242287828579n;
const XP5 = 2870177450012600261n;
const rotl = (x, r) => ((x << BigInt(r)) | (x >> BigInt(64 - r))) & M64;
function xround(acc, lane) {
  return (rotl((acc + lane * XP2) & M64, 31) * XP1) & M64;
}
function xmerge(acc, value) {
  return (((acc ^ xround(0n, value)) & M64) * XP1 + XP4) & M64;
}
function xxh64(buffer, seed = 0n) {
  const n = buffer.length;
  let i = 0;
  let h;
  if (n >= 32) {
    let v1 = (seed + XP1 + XP2) & M64;
    let v2 = (seed + XP2) & M64;
    let v3 = seed & M64;
    let v4 = (seed - XP1) & M64;
    while (i + 32 <= n) {
      v1 = xround(v1, buffer.readBigUInt64LE(i)); i += 8;
      v2 = xround(v2, buffer.readBigUInt64LE(i)); i += 8;
      v3 = xround(v3, buffer.readBigUInt64LE(i)); i += 8;
      v4 = xround(v4, buffer.readBigUInt64LE(i)); i += 8;
    }
    h = (rotl(v1, 1) + rotl(v2, 7) + rotl(v3, 12) + rotl(v4, 18)) & M64;
    h = xmerge(h, v1); h = xmerge(h, v2); h = xmerge(h, v3); h = xmerge(h, v4);
  } else {
    h = (seed + XP5) & M64;
  }
  h = (h + BigInt(n)) & M64;
  while (i + 8 <= n) {
    h ^= xround(0n, buffer.readBigUInt64LE(i));
    h = (rotl(h, 27) * XP1 + XP4) & M64;
    i += 8;
  }
  if (i + 4 <= n) {
    h ^= (BigInt(buffer.readUInt32LE(i)) * XP1) & M64;
    h = (rotl(h, 23) * XP2 + XP3) & M64;
    i += 4;
  }
  while (i < n) {
    h ^= (BigInt(buffer[i]) * XP5) & M64;
    h = (rotl(h, 11) * XP1) & M64;
    i += 1;
  }
  h ^= h >> 33n;
  h = (h * XP2) & M64;
  h ^= h >> 29n;
  h = (h * XP3) & M64;
  h ^= h >> 32n;
  return h;
}
const xxHex = (value) => value.toString(16).padStart(16, '0');

// ---------- Independent superblock writer, from the documented offsets.
function buildSb(overrides = {}) {
  const b = Buffer.alloc(4096);
  const o = {
    fsid: '12345678-1234-5678-9abc-1234567890ab',
    label: 'SYNTH',
    bytenr: 65536,
    superFlags: 0,
    generation: 42,
    root: 0x100000,
    chunkRoot: 0x110000,
    logRoot: 0,
    logRootTransid: 0,
    totalBytes: 268435456,
    bytesUsed: 1441792,
    rootDirObjectid: 6,
    numDevices: 1,
    sectorsize: 4096,
    nodesize: 16384,
    leafsize: null,
    stripesize: 4096,
    chunkRootGeneration: null,
    compat: 0,
    compatRo: 0x3,
    incompat: 0x341,
    csumType: 0,
    rootLevel: 0,
    chunkRootLevel: 0,
    logRootLevel: 0,
    devUuid: '00112233-4455-6677-8899-aabbccddeeff',
    devFsid: null,
    devTotal: null,
    devUsed: null,
    devid: 1,
    devGeneration: null,
    metadataUuid: null,
    nrGlobalRoots: 1,
    remapRoot: 0,
    remapRootGeneration: 0,
    remapRootLevel: 0,
    sysChunks: null,
    sysSize: null,
    backups: null,
    csumField: null,
    patches: [],
    ...overrides
  };
  const leafsize = o.leafsize === null ? o.nodesize : o.leafsize;
  const chunkRootGeneration = o.chunkRootGeneration === null ? o.generation - 1 : o.chunkRootGeneration;
  const devTotal = o.devTotal === null ? o.totalBytes : o.devTotal;
  const devUsed = o.devUsed === null ? o.bytesUsed : o.devUsed;
  const devGeneration = o.devGeneration === null ? o.generation : o.devGeneration;
  const devFsid = o.devFsid === null ? o.fsid : o.devFsid;
  const w8 = (off, v) => b.writeUInt8(v & 0xff, off);
  const w16 = (off, v) => b.writeUInt16LE(v & 0xffff, off);
  const w32 = (off, v) => b.writeUInt32LE(v >>> 0, off);
  const w64 = (off, v) => {
    const big = BigInt(v);
    b.writeBigUInt64LE(big & M64, off);
  };
  uuidBytes(o.fsid).copy(b, 0x20);
  w64(0x30, o.bytenr);
  w64(0x38, o.superFlags);
  w64(0x40, 0x4d5f53665248425fn);
  w64(0x48, o.generation);
  w64(0x50, o.root);
  w64(0x58, o.chunkRoot);
  w64(0x60, o.logRoot);
  w64(0x68, o.logRootTransid);
  w64(0x70, o.totalBytes);
  w64(0x78, o.bytesUsed);
  w64(0x80, o.rootDirObjectid);
  w64(0x88, o.numDevices);
  w32(0x90, o.sectorsize);
  w32(0x94, o.nodesize);
  w32(0x98, leafsize);
  w32(0x9c, o.stripesize);
  w32(0xa0, 0);
  w64(0xa4, chunkRootGeneration);
  w64(0xac, o.compat);
  w64(0xb4, o.compatRo);
  w64(0xbc, o.incompat);
  w16(0xc4, o.csumType);
  w8(0xc6, o.rootLevel);
  w8(0xc7, o.chunkRootLevel);
  w8(0xc8, o.logRootLevel);
  const d = 0xc9;
  w64(d + 0x00, o.devid);
  w64(d + 0x08, devTotal);
  w64(d + 0x10, devUsed);
  w32(d + 0x18, o.sectorsize);
  w32(d + 0x1c, o.sectorsize);
  w32(d + 0x20, o.sectorsize);
  w64(d + 0x24, 0);
  w64(d + 0x2c, devGeneration);
  w64(d + 0x34, 0);
  w32(d + 0x3c, 0);
  w8(d + 0x40, 0);
  w8(d + 0x41, 0);
  uuidBytes(o.devUuid).copy(b, d + 0x42);
  uuidBytes(devFsid).copy(b, d + 0x52);
  const label = Buffer.from(o.label || '', 'utf8');
  assert.ok(label.length <= 256, 'label fits');
  label.copy(b, 0x12b);
  w64(0x22b, 0);
  w64(0x233, 0);
  if (o.metadataUuid !== null) uuidBytes(o.metadataUuid).copy(b, 0x23b);
  w64(0x24b, o.nrGlobalRoots);
  w64(0x253, o.remapRoot);
  w64(0x25b, o.remapRootGeneration);
  w8(0x263, o.remapRootLevel);

  const chunks = o.sysChunks || [{
    logical: 0x100000, length: 8388608, owner: 2, stripeLength: 65536, typeFlags: 0x2,
    ioAlign: 4096, ioWidth: 4096, sectorSize: 4096, subStripes: 0,
    stripes: [{ devid: 1, offset: 0x100000, devUuid: o.devUuid }]
  }];
  const parts = [];
  chunks.forEach((chunk, idx) => {
    const key = Buffer.alloc(17);
    key.writeBigUInt64LE(BigInt(idx === 0 && o.sysKeyObjectId !== undefined ? o.sysKeyObjectId : 256), 0);
    key.writeUInt8(idx === 0 && o.sysKeyType !== undefined ? o.sysKeyType : 228, 8);
    key.writeBigUInt64LE(BigInt(chunk.logical), 9);
    const head = Buffer.alloc(48);
    head.writeBigUInt64LE(BigInt(chunk.length), 0);
    head.writeBigUInt64LE(BigInt(chunk.owner), 8);
    head.writeBigUInt64LE(BigInt(chunk.stripeLength), 16);
    head.writeBigUInt64LE(BigInt(chunk.typeFlags), 24);
    head.writeUInt32LE(chunk.ioAlign, 32);
    head.writeUInt32LE(chunk.ioWidth, 36);
    head.writeUInt32LE(chunk.sectorSize, 40);
    head.writeUInt16LE(chunk.stripes.length, 44);
    head.writeUInt16LE(chunk.subStripes || 0, 46);
    parts.push(key, head);
    for (const stripe of chunk.stripes) {
      const stripeBuf = Buffer.alloc(32);
      stripeBuf.writeBigUInt64LE(BigInt(stripe.devid), 0);
      stripeBuf.writeBigUInt64LE(BigInt(stripe.offset), 8);
      uuidBytes(stripe.devUuid || o.devUuid).copy(stripeBuf, 16);
      parts.push(stripeBuf);
    }
  });
  const sysArray = Buffer.concat(parts);
  const sysSize = o.sysSize === null ? sysArray.length : o.sysSize;
  w32(0xa0, sysSize);
  sysArray.copy(b, 0x32b, 0, Math.min(sysArray.length, sysSize, 2048));

  let backups = o.backups;
  if (backups === null) {
    const gens = [o.generation, Math.max(o.generation - 1, 1), Math.max(o.generation - 2, 1)];
    backups = gens.map((gen) => ({
      treeRoot: o.root, treeRootGen: gen, treeRootLevel: 0,
      chunkRoot: o.chunkRoot, chunkRootGen: gen, chunkRootLevel: 0,
      extentRoot: 0x120000, extentRootGen: gen, extentRootLevel: 0,
      fsRoot: 0x140000, fsRootGen: gen, fsRootLevel: 0,
      devRoot: 0x130000, devRootGen: gen, devRootLevel: 0,
      csumRoot: 0x150000, csumRootGen: gen, csumRootLevel: 0,
      totalBytes: o.totalBytes, bytesUsed: o.bytesUsed, numDevices: o.numDevices
    }));
  }
  backups.forEach((backup, idx) => {
    if (idx >= 4 || !backup) return;
    const base = 0xb2b + idx * 168;
    const values = [backup.treeRoot, backup.treeRootGen, backup.chunkRoot, backup.chunkRootGen,
      backup.extentRoot, backup.extentRootGen, backup.fsRoot, backup.fsRootGen,
      backup.devRoot, backup.devRootGen, backup.csumRoot, backup.csumRootGen,
      backup.totalBytes, backup.bytesUsed, backup.numDevices];
    values.forEach((value, j) => w64(base + j * 8, value));
    w8(base + 152, backup.treeRootLevel || 0);
    w8(base + 153, backup.chunkRootLevel || 0);
    w8(base + 154, backup.extentRootLevel || 0);
    w8(base + 155, backup.fsRootLevel || 0);
    w8(base + 156, backup.devRootLevel || 0);
    w8(base + 157, backup.csumRootLevel || 0);
  });

  for (const [off, kind, value] of o.patches) {
    if (kind === 'u8') w8(off, value);
    else if (kind === 'u16') w16(off, value);
    else if (kind === 'u32') w32(off, value);
    else w64(off, value);
  }

  if (o.csumField !== null) {
    Buffer.from(o.csumField).copy(b, 0);
  } else {
    const body = b.subarray(32, 4096);
    if (o.csumType === 0) {
      b.writeUInt32LE(crc32c(body), 0);
    } else if (o.csumType === 1) {
      b.writeBigUInt64LE(xxh64(body), 0);
    } else if (o.csumType === 2) {
      crypto.createHash('sha256').update(body).digest().copy(b, 0);
    } else if (o.csumType === 3) {
      // blake2b-256 is pinned to published vectors and the btrfs-progs fixtures below.
      Buffer.from(C.blake2bHex(body), 'hex').copy(b, 0);
    }
  }
  return b;
}

// ---------- Oracle parsers: btrfs-progs dump-super -f and file(1).
function parseDumpSuper(text) {
  const lines = text.split('\n');
  const scalars = new Map();
  const chunks = [];
  const backups = [];
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    let match;
    if ((match = /^([A-Za-z0-9_. ()]+)\t+(.*)$/.exec(line))) {
      if (!scalars.has(match[1])) scalars.set(match[1], match[2].trim());
      continue;
    }
    if ((match = /^\titem (\d+) key \(FIRST_CHUNK_TREE CHUNK_ITEM (\d+)\)$/.exec(line))) {
      const item = { index: Number(match[1]), logical: Number(match[2]) };
      const lm = /^\t\tlength (\d+) owner (\d+) stripe_len (\d+) type (.*)$/.exec(lines[i + 1]);
      assert.ok(lm, 'chunk length line');
      item.length = Number(lm[1]);
      item.owner = Number(lm[2]);
      item.stripeLength = Number(lm[3]);
      item.typeText = lm[4];
      const io = /^\t\tio_align (\d+) io_width (\d+) sector_size (\d+)$/.exec(lines[i + 2]);
      assert.ok(io, 'chunk io line');
      item.ioAlign = Number(io[1]);
      item.ioWidth = Number(io[2]);
      item.sectorSize = Number(io[3]);
      const ns = /^\t\tnum_stripes (\d+) sub_stripes (\d+)$/.exec(lines[i + 3]);
      assert.ok(ns, 'chunk stripes line');
      item.numStripes = Number(ns[1]);
      item.subStripes = Number(ns[2]);
      item.stripes = [];
      let j = i + 4;
      while (j < lines.length && /^\t\t\tstripe \d+ devid \d+ offset \d+$/.test(lines[j])) {
        const sm = /^\t\t\tstripe \d+ devid (\d+) offset (\d+)$/.exec(lines[j]);
        const um = /^\t\t\tdev_uuid ([0-9a-f-]+)$/.exec(lines[j + 1]);
        assert.ok(um, 'stripe uuid line');
        item.stripes.push({ devid: Number(sm[1]), offset: Number(sm[2]), devUuid: um[1] });
        j += 2;
      }
      chunks.push(item);
      i = j - 1;
      continue;
    }
    if ((match = /^\tbackup (\d+):$/.exec(line))) {
      const backup = { index: Number(match[1]) };
      let j = i + 1;
      while (j < lines.length && /^\t\t/.test(lines[j])) {
        const bm = /^\t\t(backup_[a-z_]+|csum_root):\t+(\d+)(?:\tgen: (\d+)\tlevel: (\d+))?$/.exec(lines[j]);
        if (bm) {
          const key = bm[1].replace('backup_', '');
          const names = {
            tree_root: 'treeRoot', chunk_root: 'chunkRoot', extent_root: 'extentRoot',
            fs_root: 'fsRoot', dev_root: 'devRoot', csum_root: 'csumRoot'
          };
          if (names[key]) {
            backup[names[key]] = Number(bm[2]);
            backup[names[key] + 'Gen'] = Number(bm[3]);
            backup[names[key] + 'Level'] = Number(bm[4]);
          } else if (key === 'total_bytes') backup.totalBytes = Number(bm[2]);
          else if (key === 'bytes_used') backup.bytesUsed = Number(bm[2]);
          else if (key === 'num_devices') backup.numDevices = Number(bm[2]);
        }
        j += 1;
      }
      backups.push(backup);
      i = j - 1;
    }
  }
  return { scalars, chunks, backups };
}

const expectFixtures = {
  'default.img': { label: 'TESTVOL', csum: 'crc32c', chunks: 1 },
  'dup.img': { label: 'DUPVOL', csum: 'crc32c', chunks: 1 },
  'xxhash.img': { label: 'XXHVOL', csum: 'xxhash64', chunks: 1 },
  'sha256.img': { label: 'SHAVOL', csum: 'sha256', chunks: 1 },
  'blake2b.img': { label: 'B2VOL', csum: 'blake2b', chunks: 1 },
  'raid1.img': { label: 'RAID1VOL', csum: 'crc32c', chunks: 1 },
  'nodes4k.img': { label: 'TINYFS', csum: 'crc32c', chunks: 1 },
  'mirror.img': { label: 'MIRROR', csum: 'crc32c', chunks: 1 },
  'big.img': { label: 'BIGVOL', csum: 'crc32c', chunks: 1 },
  'prefix.img': { label: 'TESTVOL', csum: 'crc32c', chunks: 1 }
};
assert.deepEqual(Object.keys(vectors.fixtures).sort(), Object.keys(expectFixtures).sort(), 'fixture list');

for (const [name, fixture] of Object.entries(vectors.fixtures)) {
  const expected = expectFixtures[name];
  const oracle = parseDumpSuper(fixture.dumpsuper);
  const sc = oracle.scalars;
  const image = bytes(fixture.hex);
  const report = inspect(fixture.hex);
  const tag = name + ': ';

  assert.equal(report.byteCount, image.length, tag + 'byte count');
  assert.equal(report.superblockOffset, name === 'prefix.img' ? 65536 : 0, tag + 'superblock offset');
  assert.equal(report.headline, 'btrfs filesystem', tag + 'headline');
  assert.equal(report.valid, true, tag + 'valid');
  assert.deepEqual(report.errors, [], tag + 'no errors');
  assert.deepEqual(report.warnings, [], tag + 'no warnings');
  assert.deepEqual(report.notes, [], tag + 'no notes');

  assert.match(sc.get('magic'), /^_BHRfS_M \[match\]$/, tag + 'oracle magic');
  assert.equal(report.magicText, '_BHRfS_M', tag + 'magic text');
  assert.equal(report.magicHex, '0x4d5f53665248425f', tag + 'magic value');

  const csumInfo = /^(\d+) \(([a-z0-9]+)\)$/.exec(sc.get('csum_type'));
  assert.ok(csumInfo, tag + 'oracle csum type');
  assert.equal(report.checksumType, Number(csumInfo[1]), tag + 'csum type id');
  assert.equal(report.checksumTypeText, csumInfo[2], tag + 'csum type name');
  assert.equal(report.checksumTypeText, expected.csum, tag + 'csum name');
  const csumParts = sc.get('csum').split(' ');
  assert.equal(report.checksumStored, csumParts[0], tag + 'stored csum matches oracle');
  assert.equal(csumParts[1], '[match]', tag + 'oracle verified the csum');
  assert.equal(report.checksumComputed, report.checksumStored, tag + 'computed csum');
  assert.equal(report.checksumStatus, 'valid', tag + 'csum status');
  assert.equal(report.checksumText, report.checksumStored + ' (' + expected.csum + ', valid)', tag + 'csum text');
  assert.equal(rowOf(report, 'Checksum'), report.checksumText, tag + 'csum row');

  assert.equal(report.bytenr, Number(sc.get('bytenr')), tag + 'bytenr');
  assert.equal('0x' + report.superFlags.toString(16), sc.get('flags'), tag + 'superblock flags');
  assert.equal(report.fsid, sc.get('fsid'), tag + 'fsid');
  assert.equal(report.metadataUuid, sc.get('metadata_uuid'), tag + 'metadata uuid');
  assert.equal(report.label, sc.get('label') || null, tag + 'label');
  assert.equal(report.label, expected.label, tag + 'label value');
  assert.equal(report.generation, Number(sc.get('generation')), tag + 'generation');
  assert.equal(report.root, Number(sc.get('root')), tag + 'root');
  assert.equal(report.chunkRoot, Number(sc.get('chunk_root')), tag + 'chunk root');
  assert.equal(report.sysChunkArraySize, Number(sc.get('sys_array_size')), tag + 'sys array size');
  assert.equal(report.chunkRootGeneration, Number(sc.get('chunk_root_generation')), tag + 'chunk root generation');
  assert.equal(report.rootLevel, Number(sc.get('root_level')), tag + 'root level');
  assert.equal(report.chunkRootLevel, Number(sc.get('chunk_root_level')), tag + 'chunk root level');
  assert.equal(report.logRoot, Number(sc.get('log_root')), tag + 'log root');
  assert.equal(report.logRootLevel, Number(sc.get('log_root_level')), tag + 'log root level');
  assert.equal(report.totalBytes, Number(sc.get('total_bytes')), tag + 'total bytes');
  assert.equal(report.bytesUsed, Number(sc.get('bytes_used')), tag + 'bytes used');
  assert.equal(report.sectorsize, Number(sc.get('sectorsize')), tag + 'sectorsize');
  assert.equal(report.nodesize, Number(sc.get('nodesize')), tag + 'nodesize');
  assert.equal(report.leafsize, Number(sc.get('leafsize (deprecated)')), tag + 'leafsize');
  assert.equal(report.stripesize, Number(sc.get('stripesize')), tag + 'stripesize');
  assert.equal(report.rootDirObjectid, Number(sc.get('root_dir')), tag + 'root dir');
  assert.equal(report.numDevices, Number(sc.get('num_devices')), tag + 'num devices');
  assert.equal(report.cacheGeneration, Number(sc.get('cache_generation')), tag + 'cache generation');
  assert.equal(report.uuidTreeGeneration, Number(sc.get('uuid_tree_generation')), tag + 'uuid tree generation');
  assert.equal(report.compatFlags, Number(sc.get('compat_flags')), tag + 'compat flags');
  assert.equal(report.compatRoFlags, Number(sc.get('compat_ro_flags')), tag + 'compat ro flags');
  assert.equal(report.incompatFlags, Number(sc.get('incompat_flags')), tag + 'incompat flags');

  const dev = report.devItem;
  assert.equal(dev.uuid, sc.get('dev_item.uuid'), tag + 'device uuid');
  const oracleDevFsid = sc.get('dev_item.fsid');
  assert.equal(dev.fsid, oracleDevFsid.replace(/ \[.*\]$/, ''), tag + 'device fsid');
  assert.equal(dev.fsidMatch, /\[match\]$/.test(oracleDevFsid), tag + 'device fsid match');
  assert.equal(dev.fsidExpected, report.label === 'XXHVOL' ? report.metadataUuid : report.fsid, tag + 'device fsid expected');
  assert.equal(dev.type, Number(sc.get('dev_item.type')), tag + 'device type');
  assert.equal(dev.totalBytes, Number(sc.get('dev_item.total_bytes')), tag + 'device total');
  assert.equal(dev.bytesUsed, Number(sc.get('dev_item.bytes_used')), tag + 'device used');
  assert.equal(dev.ioAlign, Number(sc.get('dev_item.io_align')), tag + 'device io align');
  assert.equal(dev.ioWidth, Number(sc.get('dev_item.io_width')), tag + 'device io width');
  assert.equal(dev.sectorSize, Number(sc.get('dev_item.sector_size')), tag + 'device sector size');
  assert.equal(dev.devid, Number(sc.get('dev_item.devid')), tag + 'device id');
  assert.equal(dev.devGroup, Number(sc.get('dev_item.dev_group')), tag + 'device group');
  assert.equal(dev.seekSpeed, Number(sc.get('dev_item.seek_speed')), tag + 'seek speed');
  assert.equal(dev.bandwidth, Number(sc.get('dev_item.bandwidth')), tag + 'bandwidth');
  assert.equal(dev.generation, Number(sc.get('dev_item.generation')), tag + 'device generation');

  // System chunk array versus the oracle's item lines.
  assert.equal(oracle.chunks.length, expected.chunks, tag + 'chunks in oracle');
  assert.equal(report.chunks.length, oracle.chunks.length, tag + 'chunk count');
  assert.equal(report.chunkCount, oracle.chunks.length, tag + 'chunkCount');
  oracle.chunks.forEach((oc, idx) => {
    const chunk = report.chunks[idx];
    assert.equal(chunk.index, idx, tag + 'chunk index ' + idx);
    assert.equal(chunk.keyObjectid, 256, tag + 'chunk key objectid');
    assert.equal(chunk.keyType, 228, tag + 'chunk key type');
    assert.equal(chunk.logical, oc.logical, tag + 'chunk logical');
    assert.equal(chunk.length, oc.length, tag + 'chunk length');
    assert.equal(chunk.owner, oc.owner, tag + 'chunk owner');
    assert.equal(chunk.stripeLength, oc.stripeLength, tag + 'chunk stripe length');
    assert.equal(chunk.typeText, oc.typeText.toLowerCase().split('|').join(' | '), tag + 'chunk type');
    assert.equal(chunk.ioAlign, oc.ioAlign, tag + 'chunk io align');
    assert.equal(chunk.ioWidth, oc.ioWidth, tag + 'chunk io width');
    assert.equal(chunk.sectorSize, oc.sectorSize, tag + 'chunk sector size');
    assert.equal(chunk.numStripes, oc.numStripes, tag + 'chunk num stripes');
    assert.equal(chunk.subStripes, oc.subStripes, tag + 'chunk sub stripes');
    assert.equal(chunk.stripes.length, oc.stripes.length, tag + 'chunk stripes');
    oc.stripes.forEach((os, si) => {
      assert.equal(chunk.stripes[si].devid, os.devid, tag + 'stripe devid');
      assert.equal(chunk.stripes[si].offset, os.offset, tag + 'stripe offset');
      assert.equal(chunk.stripes[si].devUuid, os.devUuid, tag + 'stripe dev uuid');
    });
  });

  // Backup root records versus the oracle's backup blocks.
  assert.equal(oracle.backups.length, report.populatedBackups, tag + 'populated backups');
  assert.equal(report.backupSummary.length, report.populatedBackups, tag + 'backup summaries');
  oracle.backups.forEach((ob) => {
    const backup = report.backupRoots[ob.index];
    assert.equal(backup.empty, false, tag + 'backup ' + ob.index + ' populated');
    assert.equal(backup.treeRoot, ob.treeRoot, tag + 'backup tree root');
    assert.equal(backup.treeRootGen, ob.treeRootGen, tag + 'backup tree gen');
    assert.equal(backup.treeRootLevel, ob.treeRootLevel, tag + 'backup tree level');
    assert.equal(backup.chunkRoot, ob.chunkRoot, tag + 'backup chunk root');
    assert.equal(backup.chunkRootGen, ob.chunkRootGen, tag + 'backup chunk gen');
    assert.equal(backup.chunkRootLevel, ob.chunkRootLevel, tag + 'backup chunk level');
    assert.equal(backup.extentRoot, ob.extentRoot, tag + 'backup extent root');
    assert.equal(backup.extentRootGen, ob.extentRootGen, tag + 'backup extent gen');
    assert.equal(backup.extentRootLevel, ob.extentRootLevel, tag + 'backup extent level');
    assert.equal(backup.fsRoot, ob.fsRoot, tag + 'backup fs root');
    assert.equal(backup.fsRootGen, ob.fsRootGen, tag + 'backup fs gen');
    assert.equal(backup.fsRootLevel, ob.fsRootLevel, tag + 'backup fs level');
    assert.equal(backup.devRoot, ob.devRoot, tag + 'backup dev root');
    assert.equal(backup.devRootGen, ob.devRootGen, tag + 'backup dev gen');
    assert.equal(backup.devRootLevel, ob.devRootLevel, tag + 'backup dev level');
    assert.equal(backup.csumRoot, ob.csumRoot, tag + 'backup csum root');
    assert.equal(backup.csumRootGen, ob.csumRootGen, tag + 'backup csum gen');
    assert.equal(backup.csumRootLevel, ob.csumRootLevel, tag + 'backup csum level');
    assert.equal(backup.totalBytes, ob.totalBytes, tag + 'backup total');
    assert.equal(backup.bytesUsed, ob.bytesUsed, tag + 'backup used');
    assert.equal(backup.numDevices, ob.numDevices, tag + 'backup devices');
  });

  // libmagic (file) reads the same superblock independently.
  const fm = /^BTRFS Filesystem label "([^"]*)", sectorsize (\d+), nodesize (\d+), leafsize (\d+), UUID=([0-9a-f-]+), (\d+)\/(\d+) bytes used, (\d+) devices$/.exec(fixture.file);
  assert.ok(fm, tag + 'file oracle parsed');
  assert.equal(report.label, fm[1], tag + 'file label');
  assert.equal(report.sectorsize, Number(fm[2]), tag + 'file sectorsize');
  assert.equal(report.nodesize, Number(fm[3]), tag + 'file nodesize');
  assert.equal(report.leafsize, Number(fm[4]), tag + 'file leafsize');
  assert.equal(report.fsid, fm[5], tag + 'file UUID');
  assert.equal(report.bytesUsed, Number(fm[6]), tag + 'file bytes used');
  assert.equal(report.totalBytes, Number(fm[7]), tag + 'file total bytes');
  assert.equal(report.numDevices, Number(fm[8]), tag + 'file devices');

  // The subline is built from the decoded label, FSID, size and generation.
  assert.equal(report.subline, report.label + ' \u00b7 ' + report.fsid + ' \u00b7 ' + report.sizeText
    + ' \u00b7 generation ' + commas(report.generation), tag + 'subline');
  assert.equal(report.rows[0][0], 'Label', tag + 'first row');
  assert.equal(report.rows[1][0], 'FSID', tag + 'second row');
  assert.equal(rowOf(report, 'Capacity'), report.sizeText + ' (' + commas(report.totalBytes) + ' bytes)', tag + 'capacity row');
}

assert.equal(vectors.fixtures['default.img'].hex.length, 8192, 'default fixture is a bare superblock');
assert.equal(vectors.fixtures['prefix.img'].hex.length, 139264, 'prefix fixture is the first 68 KiB');
assert.equal(inspect(vectors.fixtures['prefix.img'].hex).superblockOffset, 65536, 'prefix superblock found at 64 KiB');
assert.equal(inspect(vectors.fixtures['default.img'].hex).superblockOffset, 0, 'bare superblock found at 0');

// ---------- The example the page ships is the default fixture's superblock.
const exampleMatch = html.match(/var EXAMPLE = "([0-9a-f]+)"/);
assert.ok(exampleMatch, 'the page ships an example');
assert.equal(exampleMatch[1], vectors.example, 'example hex matches the fixture');
assert.equal(exampleMatch[1].length, 8192, 'example is a 4096-byte superblock');
const sample = inspect(exampleMatch[1]);
assert.equal(sample.superblockOffset, 0, 'example starts at the superblock');
assert.equal(sample.headline, 'btrfs filesystem', 'example headline');
assert.equal(sample.label, 'TESTVOL', 'example label');
assert.equal(sample.checksumStatus, 'valid', 'example checksum');
assert.equal(sample.errors.length + sample.warnings.length + sample.notes.length, 0, 'example is clean');
assert.equal(C.SUPERBLOCK_SIZE, 4096, 'superblock size');
assert.equal(C.SUPERBLOCK_OFFSET, 65536, 'superblock offset');
assert.equal(C.IMAGE_END, 69632, 'image prefix ceiling');
assert.equal(C.MAX_BYTES, 69632, 'paste ceiling');
assert.equal(C.FILE_LIMIT, 69632, 'file read ceiling');
assert.equal(inspectBytes(Uint8Array.from(C.parseHex(vectors.example))).headline, 'btrfs filesystem', 'inspectBytes agrees');

// ---------- Hash functions against published vectors.
assert.equal(C.crc32c(Buffer.from('123456789')), 0xe3069283, 'crc32c check vector');
assert.equal(C.crc32c(Buffer.alloc(0)), 0, 'crc32c of empty input');
assert.equal(C.xxhash64(Buffer.alloc(0)), 'ef46db3751d8e999', 'XXH64 empty');
assert.equal(C.xxhash64(Buffer.from('a')), 'd24ec4f1a98c6e5b', 'XXH64 a');
assert.equal(C.xxhash64(Buffer.from('abc')), '44bc2cf5ad770999', 'XXH64 abc');
assert.equal(C.sha256Hex(Buffer.alloc(0)), 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855', 'SHA-256 empty');
assert.equal(C.sha256Hex(Buffer.from('abc')), 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad', 'SHA-256 abc');
assert.equal(C.blake2bHex(Buffer.from('abc')), 'bddd813c634239723171ef3fee98579b94964e3bb1cb3e427262c8c068d52319', 'BLAKE2b-256 abc');
assert.equal(C.blake2bHex(Buffer.alloc(0)), '0e5751c026e543b2e8ab2eb06099daa1d1e5df47778f7787faab45cdf12fe3a8', 'BLAKE2b-256 empty');
{
  const body = vectors.fixtures['default.img'].hex.slice(64);
  const raw = bytes(body);
  assert.equal(C.xxhash64(raw), xxHex(xxh64(raw)), 'XXH64 agrees with the test model on 4064 bytes');
  assert.equal(C.sha256Hex(raw), crypto.createHash('sha256').update(raw).digest('hex'), 'SHA-256 agrees on 4064 bytes');
  for (const size of [0, 1, 3, 4, 7, 8, 15, 16, 31, 32, 33, 63, 64, 100, 127, 128, 129]) {
    const data = raw.subarray(0, size);
    assert.equal(C.xxhash64(data), xxHex(xxh64(data)), 'XXH64 length ' + size);
  }
}

// ---------- Synthetic superblocks built by this test.
{
  const base = inspect(hex(buildSb()));
  assert.equal(base.superblockOffset, 0, 'synthetic starts at the superblock');
  assert.equal(base.headline, 'btrfs filesystem');
  assert.equal(base.label, 'SYNTH');
  assert.equal(base.fsid, '12345678-1234-5678-9abc-1234567890ab');
  assert.equal(base.checksumStatus, 'valid');
  assert.equal(base.checksumTypeText, 'crc32c');
  assert.equal(base.valid, true);
  assert.deepEqual(base.errors, []);
  assert.deepEqual(base.warnings, []);
  assert.deepEqual(base.notes, []);
  assert.equal(base.chunkCount, 1);
  assert.equal(base.populatedBackups, 3);
  assert.equal(base.copyText, 'primary at byte 65,536 (64 KiB)');
  assert.equal(rowOf(base, 'Superblock copy'), 'primary at byte 65,536 (64 KiB)');
  assert.equal(rowOf(base, 'Devices'), '1');
  assert.equal(rowOf(base, 'Global roots'), '1');
  assert.equal(rowOf(base, 'Generation'), '42');
  assert.equal(rowOf(base, 'Chunk root generation'), '41');
  assert.equal(rowOf(base, 'Root tree'), '0x100000 \u00b7 level 0');
  assert.equal(rowOf(base, 'Chunk tree'), '0x110000 \u00b7 level 0');
  assert.equal(rowOf(base, 'Log tree'), 'none');
  assert.equal(rowOf(base, 'Device'), 'id 1 \u00b7 00112233-4455-6677-8899-aabbccddeeff');
  assert.equal(rowOf(base, 'Node size'), '16384 bytes (16 KiB)');
  assert.equal(rowOf(base, 'Leaf size (deprecated)'), null);
  assert.equal(base.featuresText, 'free_space_tree free_space_tree_valid mixed_backref extended_iref skinny_metadata no_holes');
  assert.equal(base.chunkSummary.length, 1);
  assert.equal(base.chunkSummary[0], '0x100000 \u00b7 8 MiB \u00b7 system | single \u00b7 device 1 at 0x100000');
}
{
  const label = 'label_with_256_chars_' + 'x'.repeat(235);
  assert.equal(label.length, 256);
  const report = inspect(hex(buildSb({ label })));
  assert.equal(report.label, label, '256-character label without NUL decodes');
  const unnamed = inspect(hex(buildSb({ label: '' })));
  assert.equal(unnamed.label, null);
  assert.equal(rowOf(unnamed, 'Label'), 'none');
  assert.ok(unnamed.subline.startsWith('no label \u00b7 '), 'subline says no label');
  const utf = buildSb({ label: '' });
  Buffer.from('donn\u00e9es', 'utf8').copy(utf, 0x12b);
  assert.equal(inspect(hex(utf)).label, 'donn\u00e9es', 'raw utf-8 label decodes');
  const control = buildSb({ label: 'AB' });
  control[0x12b] = 0x41; control[0x12c] = 0x01; control[0x12d] = 0x42; control[0x12e] = 0x00;
  assert.equal(inspect(hex(control)).label, 'A\ufffdB', 'control characters become replacement marks');
  const slash = inspect(hex(buildSb({ label: 'BAD/LABEL' })));
  assert.equal(slash.label, 'BAD/LABEL');
  assert.deepEqual(slash.warnings, ["The label contains a '/' or '\\' character, which btrfs does not allow."]);
  const backslash = inspect(hex(buildSb({ label: 'A\\B' })));
  assert.deepEqual(backslash.warnings, ["The label contains a '/' or '\\' character, which btrfs does not allow."]);
}
{
  const empty = inspect(hex(buildSb({ label: '', superFlags: 2 ** 32, compatRo: 0, incompat: 0, backups: [], generation: 1, bytesUsed: 0 })));
  assert.equal(empty.label, null);
  assert.equal(empty.populatedBackups, 0);
  assert.deepEqual(empty.backupSummary, []);
  assert.equal(empty.featuresText, '(none)');
  assert.equal(rowOf(empty, 'Used'), '0 B (0.0% used)');
  assert.equal(rowOf(empty, 'Capacity'), '256 MiB (268,435,456 bytes)');
  assert.equal(rowOf(empty, 'Superblock flags'), 'seeding');
  assert.deepEqual(empty.warnings, []);
  assert.deepEqual(empty.notes, ['The superblock is marked as a seeding device (seeding flag).']);
  assert.equal(empty.valid, true);
  assert.equal(empty.generation, 1);
  assert.equal(empty.chunkRootGeneration, 0);
  assert.deepEqual(empty.featureNamesCompatRo, []);
  assert.deepEqual(empty.featureNamesIncompat, []);
  assert.equal(empty.chunkRootGeneration, 0);
}
{
  const report = inspect(hex(buildSb({ totalBytes: 17592186044416, bytesUsed: 274877906944, generation: 5000 })));
  assert.equal(report.sizeText, '16 TiB');
  assert.equal(report.usedText, '256 GiB');
  assert.equal(rowOf(report, 'Capacity'), '16 TiB (17,592,186,044,416 bytes)');
  assert.equal(rowOf(report, 'Used'), '256 GiB (1.6% used)');
  const full = inspect(hex(buildSb({ totalBytes: 16777216, bytesUsed: 16777216 })));
  assert.equal(rowOf(full, 'Used'), '16 MiB (100% used)');
  assert.equal(full.valid, true);
  const pct = inspect(hex(buildSb({ totalBytes: 2147483648, bytesUsed: 1073741824 })));
  assert.equal(rowOf(pct, 'Used'), '1 GiB (50.0% used)');
  const almost = inspect(hex(buildSb({ totalBytes: 100000000, bytesUsed: 99999999 })));
  assert.equal(rowOf(almost, 'Used'), '95.4 MiB (> 99.99% used)');
}
{
  const report = inspect(hex(buildSb({ superFlags: 4 + 2 ** 32 + 2 ** 33 + 2 ** 35 + 2 ** 36 + 1 })));
  assert.deepEqual(report.superFlagNames, ['error', 'seeding', 'metadump', 'changing_fsid', 'changing_fsid_v2']);
  assert.equal(rowOf(report, 'Superblock flags'), 'error seeding metadump changing_fsid changing_fsid_v2');
  assert.deepEqual(report.warnings, [
    'The superblock flags mark errors detected on this filesystem.',
    'The superblock carries an in-progress fsid change flag; btrfs-progs rejects a filesystem left in that state.'
  ]);
  assert.deepEqual(report.notes, [
    'The superblock is marked as a seeding device (seeding flag).',
    'Superblock flag bits 0x00000001 are not described by this decoder.'
  ]);
  const changingFsid2 = inspect(hex(buildSb({ superFlags: 2 ** 36 })));
  assert.equal(changingFsid2.warnings.length, 1);
  assert.equal(changingFsid2.warnings[0], 'The superblock carries an in-progress fsid change flag; btrfs-progs rejects a filesystem left in that state.');
}
{
  const report = inspect(hex(buildSb({ incompat: 0x3ffff, compatRo: 0xf, compat: 0x80000000,
    metadataUuid: 'b1b2c3d4-0000-4000-8000-010203040506', devFsid: 'b1b2c3d4-0000-4000-8000-010203040506',
    remapRoot: 0x170000, remapRootGeneration: 9 })));
  assert.deepEqual(report.featureNamesCompatRo, ['free_space_tree', 'free_space_tree_valid', 'verity', 'block_group_tree']);
  assert.deepEqual(report.featureNamesIncompat, ['mixed_backref', 'default_subvol', 'mixed_groups', 'compress_lzo',
    'compress_zstd', 'big_metadata', 'extended_iref', 'raid56', 'skinny_metadata', 'no_holes', 'metadata_uuid',
    'raid1c34', 'zoned', 'extent_tree_v2', 'raid_stripe_tree', 'encrypt', 'simple_quota', 'remap_tree']);
  assert.equal(report.featureNamesIncompat.length, 18);
  assert.equal(report.hasMetadataUuid, true);
  assert.equal(rowOf(report, 'Metadata UUID'), 'b1b2c3d4-0000-4000-8000-010203040506');
  assert.equal(report.metadataUuid, 'b1b2c3d4-0000-4000-8000-010203040506');
  assert.equal(rowOf(report, 'Remap root'), '0x170000 \u00b7 level 0 \u00b7 generation 9');
  assert.equal(report.remapRoot, 0x170000);
  assert.deepEqual(report.warnings, []);
  assert.deepEqual(report.notes, ['Compatible feature bitmask 0x80000000 is not described by this decoder; it can safely be ignored.']);
  assert.equal(report.valid, true);
}
{
  const report = inspect(hex(buildSb({ incompat: 0x341 | 0x40000, compatRo: 0x13 })));
  assert.deepEqual(report.warnings, [
    'Read-only compatible feature bitmask 0x00000010 is not described by this decoder; the filesystem can still be mounted read-only.',
    'Incompatible feature bitmask 0x00040000 is not described by this decoder; a kernel that does not know it refuses to mount the filesystem.'
  ]);
  assert.equal(report.compatRoUnknown, '0x00000010');
  assert.equal(report.incompatUnknown, '0x00040000');
  assert.equal(report.valid, true);
  const zeroMd = inspect(hex(buildSb({ incompat: 0x741 })));
  assert.deepEqual(zeroMd.warnings, ['The metadata_uuid feature is set but the metadata UUID is all zeros.']);
  assert.equal(rowOf(zeroMd, 'Metadata UUID'), '00000000-0000-0000-0000-000000000000');
  const strayMd = inspect(hex(buildSb({ metadataUuid: 'b1b2c3d4-0000-4000-8000-010203040506' })));
  assert.deepEqual(strayMd.warnings, ['The metadata_uuid feature is not set but metadata_uuid is b1b2c3d4-0000-4000-8000-010203040506; the field is ignored.']);
  assert.equal(rowOf(strayMd, 'Metadata UUID'), null);
  const remapZero = inspect(hex(buildSb({ incompat: 0x341 | (1 << 17) })));
  assert.deepEqual(remapZero.warnings, ['The remap_tree feature is set but the remap tree root is zero.']);
  assert.equal(rowOf(remapZero, 'Remap root'), '0x0 \u00b7 level 0 \u00b7 generation 0');
  const mdMismatch = inspect(hex(buildSb({ incompat: 0x741, metadataUuid: 'b1b2c3d4-0000-4000-8000-010203040506' })));
  assert.deepEqual(mdMismatch.errors, ["The device item's filesystem UUID 12345678-1234-5678-9abc-1234567890ab does not match the superblock metadata UUID b1b2c3d4-0000-4000-8000-010203040506."]);
  assert.equal(mdMismatch.valid, false);
  assert.equal(mdMismatch.hasMetadataUuid, true);
  const mdMatches = inspect(hex(buildSb({ incompat: 0x741, metadataUuid: 'b1b2c3d4-0000-4000-8000-010203040506', devFsid: 'b1b2c3d4-0000-4000-8000-010203040506' })));
  assert.deepEqual(mdMatches.errors, []);
  assert.equal(mdMatches.devItem.fsidMatch, true);
  assert.equal(mdMatches.devItem.fsidExpected, 'b1b2c3d4-0000-4000-8000-010203040506');
}
{
  const report = inspect(hex(buildSb({ logRoot: 0x160000, logRootLevel: 1 })));
  assert.equal(rowOf(report, 'Log tree'), '0x160000 \u00b7 level 1');
  assert.deepEqual(report.warnings, ['The superblock records a log tree at 0x160000; the filesystem was not cleanly unmounted.']);
  assert.equal(report.valid, true);
  const strayLevel = inspect(hex(buildSb({ logRootLevel: 8 })));
  assert.deepEqual(strayLevel.warnings, ['log_root is zero but log_root_level is 8.']);
  assert.deepEqual(strayLevel.errors, []);
  assert.equal(rowOf(strayLevel, 'Log tree'), 'none');
}
{
  const report = inspect(hex(buildSb({ nodesize: 16384, leafsize: 4096 })));
  assert.equal(rowOf(report, 'Leaf size (deprecated)'), '4096 bytes');
  assert.deepEqual(report.warnings, ['The deprecated leafsize field (4096) differs from the node size (16384).']);
  const small = inspect(hex(buildSb({ nodesize: 4096, leafsize: 4096, totalBytes: 134217728, bytesUsed: 10485760 })));
  assert.equal(rowOf(small, 'Node size'), '4096 bytes (4 KiB)');
  assert.equal(rowOf(small, 'Leaf size (deprecated)'), null);
  assert.deepEqual(small.warnings, []);
}
{
  const report = inspect(hex(buildSb({ stripesize: 0 })));
  assert.deepEqual(report.warnings, ['The stripe size is zero.']);
  assert.equal(rowOf(report, 'Stripe size'), '0 bytes');
  const big = inspect(hex(buildSb({ stripesize: 65536 })));
  assert.equal(rowOf(big, 'Stripe size'), '65536 bytes');
  const zeroFsid = inspect(hex(buildSb({ fsid: '00000000-0000-0000-0000-000000000000' })));
  assert.deepEqual(zeroFsid.warnings, ['The FSID is all zeros.']);
  assert.equal(zeroFsid.fsid, '00000000-0000-0000-0000-000000000000');
  const newer = inspect(hex(buildSb({ generation: 10, chunkRootGeneration: 11 })));
  assert.deepEqual(newer.warnings, ['The chunk root generation (11) is newer than the superblock generation (10).']);
}
{
  const mirror = inspect(hex(buildSb({ bytenr: 67108864 })));
  assert.equal(mirror.copyText, 'mirror 1 at byte 67,108,864 (64 MiB)');
  assert.equal(rowOf(mirror, 'Superblock copy'), 'mirror 1 at byte 67,108,864 (64 MiB)');
  assert.deepEqual(mirror.warnings, []);
  const mirror2 = inspect(hex(buildSb({ bytenr: 274877906944 })));
  assert.equal(mirror2.copyText, 'mirror 2 at byte 274,877,906,944 (256 GiB)');
  const odd = inspect(hex(buildSb({ bytenr: 0x20000 })));
  assert.deepEqual(odd.warnings, ['The superblock records its own address as 131,072, which is not one of the three standard copies (64 KiB, 64 MiB or 256 GiB).']);
  assert.equal(odd.copyText, 'unexpected address 131,072 (0x20000)');
  assert.equal(odd.valid, true);
  const odd2 = inspect(hex(buildSb({ bytenr: 0x40000000000 })));
  assert.equal(odd2.copyText, 'unexpected address 4,398,046,511,104 (0x40000000000)');
}
{
  // Chunks: DUP, RAID1, unknown type bits, empty type, metadata-only, trailing bytes.
  const dup = inspect(hex(buildSb({ sysChunks: [{
    logical: 0x100000, length: 8388608, owner: 2, stripeLength: 65536, typeFlags: 0x22,
    ioAlign: 4096, ioWidth: 4096, sectorSize: 4096, subStripes: 0,
    stripes: [{ devid: 1, offset: 0x100000 }, { devid: 1, offset: 0x900000 }]
  }] })));
  assert.equal(dup.chunkSummary[0], '0x100000 \u00b7 8 MiB \u00b7 system | dup \u00b7 device 1 at 0x100000, device 1 at 0x900000');
  assert.deepEqual(dup.warnings, []);
  assert.equal(dup.chunkCount, 1);
  const raid1 = inspect(hex(buildSb({ totalBytes: 1073741824, bytesUsed: 268435456, numDevices: 2,
    devTotal: 536870912, devUsed: 268435456, sysChunks: [{
      logical: 0x100000, length: 8388608, owner: 2, stripeLength: 65536, typeFlags: 0x12,
      ioAlign: 4096, ioWidth: 4096, sectorSize: 4096, subStripes: 0,
      stripes: [{ devid: 1, offset: 0x100000, devUuid: '00112233-4455-6677-8899-aabbccddeeff' },
        { devid: 2, offset: 0x100000, devUuid: '11223344-5566-7788-99aa-bbccddeeff00' }]
    }] })));
  assert.equal(raid1.chunkSummary[0], '0x100000 \u00b7 8 MiB \u00b7 system | raid1 \u00b7 device 1 at 0x100000, device 2 at 0x100000');
  assert.equal(raid1.chunks[0].stripes[1].devUuid, '11223344-5566-7788-99aa-bbccddeeff00');
  assert.equal(rowOf(raid1, 'Devices'), '2');
  assert.equal(raid1.valid, true);
  assert.deepEqual(raid1.warnings, []);

  const unknownBits = inspect(hex(buildSb({ sysChunks: [{
    logical: 0x100000, length: 8388608, owner: 2, stripeLength: 65536, typeFlags: 0x2 | 0x4000,
    ioAlign: 4096, ioWidth: 4096, sectorSize: 4096, subStripes: 0,
    stripes: [{ devid: 1, offset: 0x100000 }]
  }] })));
  assert.equal(unknownBits.chunkSummary[0], '0x100000 \u00b7 8 MiB \u00b7 system | single \u00b7 device 1 at 0x100000');
  assert.deepEqual(unknownBits.warnings, ['System chunk item 0 carries unknown type bits 0x00004000.']);

  const noType = inspect(hex(buildSb({ sysChunks: [{
    logical: 0x100000, length: 8388608, owner: 2, stripeLength: 65536, typeFlags: 0,
    ioAlign: 4096, ioWidth: 4096, sectorSize: 4096, subStripes: 0,
    stripes: [{ devid: 1, offset: 0x100000 }]
  }] })));
  assert.equal(noType.chunkSummary[0], '0x100000 \u00b7 8 MiB \u00b7 none \u00b7 device 1 at 0x100000');
  assert.deepEqual(noType.warnings, ['System chunk item 0 has no block group type (data, system or metadata).']);

  const metaOnly = inspect(hex(buildSb({ sysChunks: [{
    logical: 0x100000, length: 8388608, owner: 2, stripeLength: 65536, typeFlags: 0x4,
    ioAlign: 4096, ioWidth: 4096, sectorSize: 4096, subStripes: 0,
    stripes: [{ devid: 1, offset: 0x100000 }]
  }] })));
  assert.equal(metaOnly.chunkSummary[0], '0x100000 \u00b7 8 MiB \u00b7 metadata | single \u00b7 device 1 at 0x100000');
  assert.deepEqual(metaOnly.warnings, ['System chunk item 0 is not marked SYSTEM, although the system chunk array maps SYSTEM chunks.']);

  const twoChunks = inspect(hex(buildSb({ sysChunks: [{
    logical: 0x100000, length: 8388608, owner: 2, stripeLength: 65536, typeFlags: 0x2,
    ioAlign: 4096, ioWidth: 4096, sectorSize: 4096, subStripes: 0,
    stripes: [{ devid: 1, offset: 0x100000 }]
  }, {
    logical: 0x900000, length: 4194304, owner: 2, stripeLength: 65536, typeFlags: 0x2,
    ioAlign: 4096, ioWidth: 4096, sectorSize: 4096, subStripes: 0,
    stripes: [{ devid: 1, offset: 0x1000000 }]
  }] })));
  assert.equal(twoChunks.chunkCount, 2);
  assert.equal(twoChunks.sysChunkArraySize, 2 * 97);
  assert.equal(twoChunks.chunkSummary[1], '0x900000 \u00b7 4 MiB \u00b7 system | single \u00b7 device 1 at 0x1000000');
  assert.deepEqual(twoChunks.warnings, []);

  const bigChunk = inspect(hex(buildSb({ sysChunks: [{
    logical: 0x100000, length: 0x10000000, owner: 2, stripeLength: 65536, typeFlags: 0x2,
    ioAlign: 4096, ioWidth: 4096, sectorSize: 4096, subStripes: 0,
    stripes: [{ devid: 1, offset: 0x100000 }]
  }] })));
  assert.equal(bigChunk.chunkSummary[0], '0x100000 \u00b7 256 MiB \u00b7 system | single \u00b7 device 1 at 0x100000');

  const misaligned = inspect(hex(buildSb({ sysChunks: [{
    logical: 0x100001, length: 8388608, owner: 2, stripeLength: 65536, typeFlags: 0x1,
    ioAlign: 4096, ioWidth: 4096, sectorSize: 4096, subStripes: 0,
    stripes: [{ devid: 1, offset: 0x100000 }]
  }] })));
  assert.equal(misaligned.chunkSummary[0], '0x100001 \u00b7 8 MiB \u00b7 data | single \u00b7 device 1 at 0x100000');
  assert.equal(misaligned.warnings.length, 2, 'misaligned plus no system bit');
  assert.equal(misaligned.warnings[0], 'System chunk item 0 is not marked SYSTEM, although the system chunk array maps SYSTEM chunks.');
  assert.equal(misaligned.warnings[1], 'System chunk item 0 starts at logical 1,048,577, which is not aligned to the sector size 4096.');
}

// ---------- Geometry and field contradictions.
{
  const cases = [
    [{ sectorsize: 3000 }, ['The sector size 3000 is not a power of two.']],
    [{ sectorsize: 131072 }, ['The sector size 131072 exceeds the 65,536-byte maximum.',
      'The node size 16384 is smaller than the sector size 131072.']],
    [{ sectorsize: 0 }, ['The sector size is zero.']],
    [{ nodesize: 3000 }, ['The node size 3000 is not a power of two.']],
    [{ nodesize: 131072 }, ['The node size 131072 exceeds the 65,536-byte maximum.']],
    [{ nodesize: 2048 }, ['The node size 2048 is smaller than the sector size 4096.']],
    [{ nodesize: 0 }, ['The node size is zero.']],
    [{ totalBytes: 0, bytesUsed: 0 }, ['The superblock reports a zero total size.']],
    [{ totalBytes: 16777216, bytesUsed: 33554432 }, ['Bytes used (33,554,432) exceed the total size (16,777,216).']],
    [{ numDevices: 0 }, ['The superblock reports zero devices.']],
    [{ devid: 0 }, ["The device item's device id is zero; btrfs numbers devices from 1."]],
    [{ devFsid: '22345678-1234-5678-9abc-1234567890ab' },
      ["The device item's filesystem UUID 22345678-1234-5678-9abc-1234567890ab does not match the superblock FSID 12345678-1234-5678-9abc-1234567890ab."]],
    [{ root: 0 }, ['The root tree logical address is zero.']],
    [{ chunkRoot: 0 }, ['The chunk tree logical address is zero.']],
    [{ rootLevel: 8 }, ['The root tree level 8 is outside 0-7.']],
    [{ chunkRootLevel: 8 }, ['The chunk tree level 8 is outside 0-7.']],
    [{ logRoot: 0x160000, logRootLevel: 8 }, ['The log tree level 8 is outside 0-7.']],
    [{ sysSize: 0 }, ['The system chunk array is empty; without a SYSTEM chunk mapping the chunk tree cannot be read.']],
    [{ sysSize: 2049 }, ['The system chunk array size 2,049 exceeds the 2,048-byte field.']],
    [{ sysSize: 10 }, ['The system chunk array ends in the middle of the key for item 0 at byte 0.']],
    [{ sysKeyType: 192 }, ['System chunk item 0 has key type 192; a CHUNK_ITEM key has type 228.']],
    [{ sysKeyObjectId: 1 }, []],
    [{ sysChunks: [{ logical: 0x100000, length: 8388608, owner: 2, stripeLength: 65536, typeFlags: 2,
      ioAlign: 4096, ioWidth: 4096, sectorSize: 4096, subStripes: 0, stripes: [] }] },
    ['System chunk item 0 has zero stripes.']],
    [{ sysChunks: [{ logical: 0x100000, length: 8388608, owner: 2, stripeLength: 65536, typeFlags: 2,
      ioAlign: 4096, ioWidth: 4096, sectorSize: 4096, subStripes: 0, stripes: [{ devid: 1, offset: 0x100000 }] }],
    sysSize: 96 }, ['System chunk item 0 needs 32 bytes for 1 stripe but the array ends at byte 96.']],
    [{ sysChunks: [{ logical: 0x100000, length: 0, owner: 2, stripeLength: 65536, typeFlags: 2,
      ioAlign: 4096, ioWidth: 4096, sectorSize: 4096, subStripes: 0, stripes: [{ devid: 1, offset: 0x100000 }] }] },
    ['System chunk item 0 has zero length.']]
  ];
  for (const [overrides, errors] of cases) {
    const report = inspect(hex(buildSb(overrides)));
    assert.deepEqual(report.errors, errors, 'errors for ' + JSON.stringify(overrides).slice(0, 80));
    assert.equal(report.valid, errors.length === 0, 'valid flag for ' + JSON.stringify(overrides).slice(0, 80));
  }
  const objectId = inspect(hex(buildSb({ sysKeyObjectId: 1 })));
  assert.deepEqual(objectId.warnings, ['System chunk item 0 has key object id 1; the system chunk array uses 256 (FIRST_CHUNK_TREE_OBJECTID).']);
  assert.equal(objectId.chunkSummary.length, 1);
  const zeroTotal = inspect(hex(buildSb({ totalBytes: 0, bytesUsed: 0 })));
  assert.equal(rowOf(zeroTotal, 'Capacity'), '0 B (0 bytes)');
  assert.equal(rowOf(zeroTotal, 'Used'), '0 B (0% used)');
  assert.equal(zeroTotal.sizeText, '0 B');
  const huge = inspect(hex(buildSb({ patches: [[0x70, 'u64', 0xffffffffffffffffn], [0x78, 'u64', 1]] })));
  assert.equal(huge.valid, true);
  assert.ok(huge.warnings.includes('The total or used size exceeds 9,007,199,254,740,991 bytes and is shown approximately.'));
}

// ---------- Refusals and offset detection.
{
  const emptyHex = 'Paste a btrfs superblock as hexadecimal: 4096 bytes (8192 hex digits), or the first 69632 bytes of a filesystem image.';
  assert.equal(failure(''), emptyHex);
  assert.equal(failure('   \n  '), emptyHex);
  assert.equal(failure('zz'), '"zz" is not hexadecimal; paste the hex bytes only.');
  assert.equal(failure('213'), 'The hex digits must come in pairs; "213" has an odd count.');
  assert.equal(failure('ab'.repeat(69633)), 'Superblocks are read from up to 69632 bytes; more were pasted. Load the file instead.');
  assert.equal(failure('0a'.repeat(512)), 'A btrfs superblock is 4096 bytes; 512 bytes were given.');
  assert.equal(failure(hex(Buffer.alloc(4096, 0))),
    'No btrfs superblock found: the 8-byte magic _BHRfS_M (bytes 5f 42 48 52 66 53 5f 4d) must sit at offset 0x40 of a 4096-byte superblock, or at byte 0x10040 of an image prefix that includes the first 64 KiB.');
}
{
  const sb = buildSb({ label: 'PREFIX' });
  const image = Buffer.concat([Buffer.alloc(65536, 0), sb]);
  assert.equal(image.length, 69632);
  const report = inspect(hex(image));
  assert.equal(report.superblockOffset, 65536);
  assert.equal(report.label, 'PREFIX');
  assert.equal(report.byteCount, 69632);
  assert.deepEqual(report.warnings, []);
  assert.equal(report.valid, true);
  // A decoy magic in the leading area does not win over the real primary superblock.
  const decoy = Buffer.from(image);
  Buffer.from('_BHRfS_M', 'ascii').copy(decoy, 0x40);
  assert.equal(inspect(hex(decoy)).superblockOffset, 65536, 'the 64 KiB superblock wins over a decoy at 0x40');
  // A decoy magic at 0x10040 in an image too short to hold the superblock is reported as truncated.
  const truncated = Buffer.concat([Buffer.alloc(65536, 0), sb.subarray(0, 464)]);
  assert.equal(truncated.length, 66000);
  assert.equal(failure(hex(truncated)), 'The superblock at byte 65536 needs 4096 bytes; the input ends at byte 66000.');
  // An image prefix found at 64 KiB whose bytenr disagrees with where it sits.
  const moved = buildSb({ label: 'MOVED', bytenr: 67108864 });
  const movedImage = Buffer.concat([Buffer.alloc(65536, 0), moved]);
  const movedReport = inspect(hex(movedImage));
  assert.equal(movedReport.superblockOffset, 65536);
  assert.equal(movedReport.copyText, 'mirror 1 at byte 67,108,864 (64 MiB)');
  assert.deepEqual(movedReport.warnings, ['The superblock was found at byte 65536 but records its address as 67,108,864.']);
}
{
  const sb = buildSb({ label: 'TRAILING' });
  const padded = Buffer.concat([sb, Buffer.alloc(4, 0)]);
  const report = inspect(hex(padded));
  assert.equal(report.superblockOffset, 0);
  assert.equal(report.byteCount, 4100);
  const extra = inspect(hex(padded.subarray(0, 4096)));
  assert.equal(extra.label, 'TRAILING');
}
{
  const sbText = hex(buildSb()).match(/../g).join(' ');
  assert.equal(inspect('0x' + sbText.replace(/ /g, ',0x')).label, 'SYNTH', 'separators and 0x prefixes accepted');
  assert.equal(inspect(sbText.toUpperCase()).label, 'SYNTH', 'uppercase accepted');
  assert.equal(inspect(hex(buildSb()).match(/.{1,32}/g).join('\n')).label, 'SYNTH', 'line breaks accepted');
}
{
  // Corrupt checksums for every algorithm.
  for (const type of [0, 1, 2, 3]) {
    const good = buildSb({ csumType: type });
    const bad = Buffer.from(good);
    bad[0x12b] = 0x58;
    const report = inspect(hex(bad));
    assert.equal(report.valid, false, 'corrupt csum type ' + type);
    assert.equal(report.checksumStatus, 'mismatch', 'csum status ' + type);
    assert.equal(report.checksumStored, '0x' + good.subarray(0, [4, 8, 32, 32][type]).toString('hex'));
    assert.equal(report.errors.length, 1);
    assert.ok(report.errors[0].startsWith('The superblock checksum ' + report.checksumStored + ' does not match the computed '));
    assert.ok(report.errors[0].endsWith('; the superblock is corrupt or was edited.'));
    assert.equal(report.checksumText, report.checksumStored + ' (' + report.checksumTypeText + ', mismatch, computed ' + report.checksumComputed + ')');
    assert.equal(rowOf(report, 'Checksum'), report.checksumText);
  }
  const unknown = inspect(hex(buildSb({ csumType: 9, csumField: Buffer.from('0102030405060708', 'hex') })));
  assert.equal(unknown.checksumStatus, 'not-verified');
  assert.equal(unknown.checksumTypeText, 'unknown (9)');
  assert.equal(unknown.checksumComputed, null);
  assert.equal(unknown.checksumStored, '0x' + '0102030405060708' + '00'.repeat(24));
  assert.deepEqual(unknown.warnings, ['The checksum type 9 is not one of crc32c, xxhash64, sha256 or blake2b; the superblock checksum was not verified.']);
  assert.equal(unknown.valid, true);
  const nonZeroTail = inspect(hex(buildSb({ csumField: Buffer.from([1, 0, 0, 0, 255, 255, 255, 255]) })));
  assert.equal(nonZeroTail.checksumStatus, 'mismatch');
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
assert.equal(record.added, '2026-12-20T16:30:00Z', 'added date');
assert.equal(record.sources.length, 6, 'six citations');
assert.deepEqual(record.sources.map((source) => source.url), [
  'https://git.kernel.org/pub/scm/linux/kernel/git/torvalds/linux.git/plain/include/uapi/linux/btrfs_tree.h',
  'https://raw.githubusercontent.com/kdave/btrfs-progs/v7.3/kernel-shared/uapi/btrfs_tree.h',
  'https://man7.org/linux/man-pages/man8/btrfs-inspect-internal.8.html',
  'https://github.com/Cyan4973/xxHash/blob/dev/doc/xxhash_spec.md',
  'https://www.rfc-editor.org/rfc/rfc7693.html',
  'https://www.rfc-editor.org/rfc/rfc3720.html'
], 'source URLs');
for (const source of record.sources) assert.ok(source.title.length > 20, 'source title is specific');
assert.ok(record.method.length > 900, 'method text');
assert.ok(record.description.length > 150, 'description');
assert.ok(record.guidance.length < 520, 'guidance stays short');
assert.equal(record.aliases.length, new Set(record.aliases.map((alias) => alias.toLowerCase())).size, 'aliases are distinct');
for (const tag of ['system', 'btrfs', 'superblock', 'filesystem', 'metadata-csum', 'checksum', 'decoder', 'analysis-validation']) {
  assert.ok(record.tags.includes(tag), 'tag: ' + tag);
}
assert.equal(html.includes('id="btrfs-sb-form"'), true, 'the form has an id');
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
assert.ok(!html.includes('__EXAMPLE_HEX__'), 'the example placeholder was replaced');

// Growth pins for this cycle.
assert.equal(catalog.tools.length, 3150, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2888, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'System').length, 84, 'System count');

console.log(`${slug}: ${record.testCases.length} catalog cases, ${Object.keys(vectors.fixtures).length} btrfs-progs and file fixtures, synthetic layouts, checksums, defects and page contract ok`);
