/* GPT and MBR partition table decoder: the field layout, the two CRC32s, the
   GUID byte order, the protective and hybrid MBR checks, the partition range and
   overlap warnings, the exact rejection messages, the page contract, the sfdisk
   images under tests/fixtures and every catalog case. The builder below writes
   tables from the documented byte map, independently of the page's decoder, and
   every CRC comes from node:zlib rather than the page's own routine. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const zlib = require('node:zlib');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'partition-table-decoder';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* pt-core:start */';
const endMarker = '/* pt-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const coreText = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(coreText), 'the core stays free of DOM access');
const sandbox = { Math, Number, String, Object, JSON, RegExp, Array, Uint8Array, module: {}, parseInt };
vm.createContext(sandbox);
vm.runInContext(coreText + '\nmodule.exports = PartitionCore;', sandbox);
const C = sandbox.module.exports;

const hex = (bytes) => Buffer.from(bytes).toString('hex');
const crc = (bytes) => zlib.crc32(bytes) >>> 0;
const failure = (text) => {
  try { C.decode(text); } catch (error) { return error.message; }
  return null;
};
const words = (value) => {
  const buffer = Buffer.alloc(4);
  buffer.writeUInt32LE(value >>> 0, 0);
  return buffer;
};
const plain = (value) => JSON.parse(JSON.stringify(value));

// ---- An independent writer, built from the UEFI byte map, not from the decoder.
function guidBytes(text) {
  const digits = text.replace(/-/g, '');
  const raw = Buffer.from(digits, 'hex');
  const out = Buffer.alloc(16);
  out[0] = raw[3]; out[1] = raw[2]; out[2] = raw[1]; out[3] = raw[0];
  out[4] = raw[5]; out[5] = raw[4];
  out[6] = raw[7]; out[7] = raw[6];
  raw.copy(out, 8, 8, 16);
  return out;
}

function put64(buffer, at, value) {
  buffer.writeUInt32LE(value % 4294967296, at);
  buffer.writeUInt32LE(Math.floor(value / 4294967296), at + 4);
}

function putName(buffer, at, text, slots, terminator) {
  const size = slots == null ? 36 : slots;
  for (let index = 0; index < size; index += 1) {
    const code = index < text.length ? text.charCodeAt(index) : 0;
    buffer.writeUInt16LE(terminator === false && code === 0 ? 0 : code, at + index * 2);
  }
}

function gptImage(options = {}) {
  const o = Object.assign({ sectorSize: 512, entryCount: 4, entrySize: 128, lastLba: 2047,
    firstUsable: null, lastUsable: null, headerSize: 92, revision: 0x00010000,
    diskGuid: '8F3C2B1A-6D4E-4C2B-9A7F-1E2D3C4B5A69', partitions: [],
    protective: true, protectiveStart: 1, protectiveSectors: null, hybrid: null,
    keepMbrSignature: true, entryLba: null, headerLba: 1, extraBytes: 0 }, options);
  const sectorSize = o.sectorSize;
  const headerLba = o.headerLba;
  const entryLba = o.entryLba == null ? headerLba + 1 : o.entryLba;
  const firstUsable = o.firstUsable == null ? (sectorSize === 4096 ? 6 : 34) : o.firstUsable;
  const lastUsable = o.lastUsable == null ? o.lastLba - ((sectorSize === 4096 ? 5 : 33)) : o.lastUsable;
  const total = (entryLba + 1) * sectorSize + o.entryCount * o.entrySize + o.extraBytes;
  const buffer = Buffer.alloc(total, 0);

  if (o.keepMbrSignature) {
    buffer[510] = 0x55; buffer[511] = 0xAA;
  }
  if (o.protective) {
    buffer[446 + 4] = 0xEE;
    buffer[446 + 1] = 0x00; buffer[446 + 2] = 0x02; buffer[446 + 3] = 0x00;
    buffer[446 + 5] = 0xFF; buffer[446 + 6] = 0xFF; buffer[446 + 7] = 0xFF;
    buffer.writeUInt32LE(o.protectiveStart, 446 + 8);
    buffer.writeUInt32LE(o.protectiveSectors == null ? Math.min(o.lastLba, 0xFFFFFFFF) : o.protectiveSectors, 446 + 12);
  }
  if (o.hybrid) {
    buffer[446 + 16 + 4] = 0x83;
    buffer.writeUInt32LE(2048, 446 + 16 + 8);
    buffer.writeUInt32LE(1024, 446 + 16 + 12);
  }

  const header = headerLba * sectorSize;
  Buffer.from('EFI PART', 'ascii').copy(buffer, header);
  buffer.writeUInt32LE(o.revision, header + 8);
  buffer.writeUInt32LE(o.headerSize, header + 12);
  put64(buffer, header + 24, headerLba);
  put64(buffer, header + 32, o.lastLba);
  put64(buffer, header + 40, firstUsable);
  put64(buffer, header + 48, lastUsable);
  guidBytes(o.diskGuid).copy(buffer, header + 56);
  put64(buffer, header + 72, entryLba);
  buffer.writeUInt32LE(o.entryCount, header + 80);
  buffer.writeUInt32LE(o.entrySize, header + 84);

  const entries = entryLba * sectorSize;
  o.partitions.forEach((partition, index) => {
    const at = entries + index * o.entrySize;
    guidBytes(partition.type || '0FC63DAF-8483-4772-8E79-3D69D8477DE4').copy(buffer, at);
    if (partition.uuid !== null) guidBytes(partition.uuid || '1A2B3C4D-0001-4A6B-8C7D-0E1F2A3B4C5D').copy(buffer, at + 16);
    put64(buffer, at + 32, partition.first);
    put64(buffer, at + 40, partition.last == null ? partition.first + (partition.sectors || 1) - 1 : partition.last);
    if (partition.attributes) put64(buffer, at + 48, partition.attributes);
    if (partition.name) putName(buffer, at + 56, partition.name);
    if (partition.rawName) partition.rawName.copy(buffer, at + 56);
    if (partition.reserved) buffer.fill(partition.reserved, at + 128, at + o.entrySize);
  });

  buffer.writeUInt32LE(crc(buffer.subarray(entries, entries + o.entryCount * o.entrySize)), header + 88);
  const copy = Buffer.from(buffer.subarray(header, header + o.headerSize));
  copy.fill(0, 16, 20);
  buffer.writeUInt32LE(o.headerCrc == null ? crc(copy) : o.headerCrc, header + 16);
  return buffer;
}

function mbrImage(options = {}) {
  const o = Object.assign({ records: [], signature: true, diskSignature: 0x7ed16410 }, options);
  const buffer = Buffer.alloc(512, 0);
  buffer.writeUInt32LE(o.diskSignature, 440);
  o.records.slice(0, 4).forEach((record, index) => {
    const at = 446 + index * 16;
    if (record.boot) buffer[at] = 0x80;
    buffer[at + 1] = 0x00; buffer[at + 2] = 0x02; buffer[at + 3] = 0x00;
    buffer[at + 4] = record.type;
    buffer.writeUInt32LE(record.first, at + 8);
    buffer.writeUInt32LE(record.sectors, at + 12);
  });
  if (o.signature) { buffer[510] = 0x55; buffer[511] = 0xAA; }
  return buffer;
}

const ESP = 'C12A7328-F81F-11D2-BA4B-00A0C93EC93B';
const LINUX = '0FC63DAF-8483-4772-8E79-3D69D8477DE4';

// ---- The tables sfdisk wrote, with sfdisk's own reading of them.
const fixtures = JSON.parse(fs.readFileSync(path.join(root, 'tests/fixtures/partition_tables.json'), 'utf8'));
assert.equal(fixtures.cases.length, 3, 'three sfdisk fixtures');
for (const fixture of fixtures.cases) {
  const out = C.decode(fixture.hex);
  const expected = fixture.expected;
  assert.equal(out.mode, expected.mode === 'dos' ? 'mbr' : expected.mode, fixture.name + ': mode');
  assert.equal(out.sectorSize, expected.sectorSize, fixture.name + ': sector size');
  assert.equal(out.partitions.length, expected.partitions.length, fixture.name + ': count');
  expected.partitions.forEach((part, index) => {
    const got = out.partitions[index];
    assert.equal(got.slot, index + 1, fixture.name + ': slot');
    assert.equal(got.firstLba, part.firstLba, fixture.name + ': start');
    assert.equal(got.sectors, part.sectors, fixture.name + ': size');
    assert.equal(got.lastLba, part.firstLba + part.sectors - 1, fixture.name + ': end');
    if (expected.mode === 'gpt') {
      assert.equal(got.typeGuid, part.typeGuid, fixture.name + ': type');
      assert.equal(got.uuid, part.uuid, fixture.name + ': uuid');
      assert.equal(got.name, part.name, fixture.name + ': name');
    } else {
      assert.equal(got.typeCode, part.typeCode, fixture.name + ': mbr type');
    }
  });
  if (expected.mode === 'gpt') {
    assert.equal(out.gpt.diskGuid, expected.diskGuid, fixture.name + ': disk GUID');
    assert.equal(out.gpt.firstUsableLba, expected.firstUsableLba, fixture.name + ': first usable');
    assert.equal(out.gpt.lastUsableLba, expected.lastUsableLba, fixture.name + ': last usable');
    assert.equal(out.gpt.headerCrcOk, true, fixture.name + ': header CRC verified');
    assert.equal(out.gpt.entriesCrcOk, true, fixture.name + ': entry array CRC verified');
    assert.equal(out.gpt.entriesCrc, out.gpt.entriesCrcStored);
    assert.equal(out.mbr.protective, true, fixture.name + ': protective MBR');
  }
  assert.deepEqual(plain(out.warnings), [], fixture.name + ': a valid table carries no warnings');
}

// ---- The page's own example is a spec-shaped 64 GiB disk with four partitions.
const example = C.exampleHex();
assert.equal(example.length / 2, 17408, 'the example is 34 sectors');
assert.ok(/^[0-9a-f]+$/.test(example), 'the example is bare hex');
const sample = C.decode(example);
assert.equal(sample.mode, 'gpt');
assert.equal(sample.sectorSize, 512);
assert.equal(sample.partitionCount, 4);
assert.deepEqual(plain(sample.partitions.map((part) => part.typeName)),
  ['EFI System', 'Linux swap', 'Linux filesystem', 'Linux /home']);
assert.deepEqual(plain(sample.partitions.map((part) => part.name)), ['EFI System', 'swap', 'root', 'home']);
assert.equal(sample.gpt.headerCrcOk, true);
assert.equal(sample.gpt.entriesCrcOk, true);
assert.equal(sample.gpt.firstUsableLba, 34);
assert.equal(sample.gpt.lastUsableLba, 134217694);
assert.equal(sample.gpt.alternateLba, 134217727);
assert.equal(sample.mbr.protectiveSectors, 134217727);
assert.deepEqual(plain(sample.warnings), []);
assert.equal(sample.partitions[3].bytes, 67108864 * 512);

// ---- The builder's fields survive the decoder, including a 4 KiB disk.
const fourK = gptImage({
  sectorSize: 4096, lastLba: 1000000, entryCount: 2,
  partitions: [
    { type: ESP, first: 6, sectors: 51200, name: 'ESP' },
    { type: LINUX, first: 51712, sectors: 100000, name: 'root' }
  ]
});
const big = C.decode(hex(fourK));
assert.equal(big.sectorSize, 4096);
assert.equal(big.gpt.firstUsableLba, 6);
assert.equal(big.gpt.entryLba, 2);
assert.equal(big.partitions[0].bytes, 51200 * 4096);
assert.equal(big.partitions[1].name, 'root');
assert.equal(big.partitions[1].lastLba, 151711);
assert.deepEqual(plain(big.warnings), []);

// ---- Header-only paste: the blocks come from the entry array's CRC.
const headerOnly = C.decode(hex(fourK.subarray(4096, 4096 + 4096 + 2 * 128)));
assert.equal(headerOnly.sectorSize, 4096, 'the CRC recovers the 4,096-byte block size');
assert.equal(headerOnly.pastedFrom, 'header');
assert.equal(headerOnly.partitionCount, 2);
assert.equal(headerOnly.mbr, null);
assert.equal(headerOnly.warnings.length, 1);
assert.ok(headerOnly.warnings[0].includes('The 4096-byte block size comes from the entry array\'s CRC'));

const bareImage = gptImage({ lastLba: 4095, partitions: [{ type: LINUX, first: 2048, sectors: 8 }] });
const bareHeader = C.decode(hex(bareImage.subarray(512, 1024)));
assert.equal(bareHeader.partitionCount, 0);
assert.equal(bareHeader.gpt.entriesCrcOk, null);
assert.ok(bareHeader.warnings.some((line) => line.includes('assumed to be 512 bytes')));

// ---- A table with attributes, an odd entry size and no terminator.
const odd = gptImage({
  entrySize: 256, entryCount: 3, lastLba: 4095,
  partitions: [
    { type: ESP, first: 34, sectors: 10, name: 'boot', attributes: 5 },
    { type: LINUX, first: 100, sectors: 10, name: 'da\u00df \u4e2d', attributes: 3 },
    { type: LINUX, first: 200, sectors: 10, reserved: 0x41, rawName: Buffer.concat([Buffer.from('x'.repeat(36)), Buffer.from('x'.repeat(36))]) }
  ]
});
const padded = C.decode(hex(odd));
assert.equal(padded.gpt.entrySize, 256);
assert.equal(padded.partitions.length, 3);
assert.deepEqual(plain(padded.partitions[0].attributeFlags), ['required', 'legacy BIOS bootable']);
assert.equal(padded.partitions[0].attributesText, '0x0000000000000005');
assert.equal(padded.partitions[1].name, 'da\u00df \u4e2d');
assert.equal(padded.partitions[1].attributesText, '0x0000000000000003');
assert.deepEqual(plain(padded.partitions[1].attributeFlags), ['required', 'no block I/O']);
assert.equal(padded.partitions[2].nameTerminated, false);
assert.ok(padded.warnings.some((line) => line.includes('non-zero reserved bytes after its name')));

// ---- Warnings the page reports rather than hiding.
const noProtective = C.decode(hex(gptImage({ protective: false, partitions: [{ type: LINUX, first: 2048, sectors: 8 }] })));
assert.ok(noProtective.warnings.some((line) => line.includes('no 0xEE protective record')));

const hybrid = C.decode(hex(gptImage({ hybrid: true, partitions: [{ type: LINUX, first: 2048, sectors: 8 }] })));
assert.ok(hybrid.warnings.some((line) => line.includes('hybrid MBR')));
assert.equal(hybrid.mbr.records[1].typeCode, 0x83);

const shortProtective = C.decode(hex(gptImage({ protectiveSectors: 100, partitions: [{ type: LINUX, first: 2048, sectors: 8 }] })));
assert.ok(shortProtective.warnings.some((line) => line.includes('so it should cover 2047')));

const overlap = C.decode(hex(gptImage({
  lastLba: 8191,
  partitions: [
    { type: LINUX, first: 2048, sectors: 4096 },
    { type: LINUX, first: 4096, sectors: 1024 }
  ]
})));
assert.ok(overlap.warnings.some((line) => line.includes('Partition 1 and partition 2 overlap at LBA 4096')));

const outside = C.decode(hex(gptImage({
  lastLba: 8191, lastUsable: 4096,
  partitions: [{ type: LINUX, first: 5000, sectors: 100 }]
})));
assert.ok(outside.warnings.some((line) => line.includes('outside the usable range 34-4096')));

const backwards = C.decode(hex(gptImage({
  lastLba: 8191, firstUsable: 9000, lastUsable: 8000,
  partitions: [{ type: LINUX, first: 2048, last: 1024 }]
})));
assert.ok(backwards.warnings.some((line) => line.includes('ends before it starts')));
assert.ok(backwards.warnings.some((line) => line.includes('usable range runs backwards')));

const zeroGuid = C.decode(hex(gptImage({ partitions: [{ type: LINUX, uuid: null, first: 2048, sectors: 8 }] })));
assert.ok(zeroGuid.warnings.some((line) => line.includes('all-zero unique GUID')));

const reservedBits = C.decode(hex(gptImage({ partitions: [{ type: LINUX, first: 2048, sectors: 8, attributes: 0x100 }] })));
assert.ok(reservedBits.warnings.some((line) => line.includes('reserved attribute bits')));

const lowFirstUsable = C.decode(hex(gptImage({ firstUsable: 20, partitions: [{ type: LINUX, first: 40, sectors: 8 }] })));
assert.ok(lowFirstUsable.warnings.some((line) => line.includes('The first usable LBA is 20')));

const controlName = C.decode(hex(gptImage({
  partitions: [{ type: LINUX, first: 2048, sectors: 8, rawName: Buffer.from([0x41, 0x00, 0x07, 0x00, 0x42, 0x00]) }]
})));
assert.ok(controlName.warnings.some((line) => line.includes('control characters in its name')));
assert.equal(controlName.partitions[0].name, 'A\u0007B');

// ---- A corrupt checksum is reported, and the table is still read.
const brokenHeader = gptImage({ partitions: [{ type: LINUX, first: 2048, sectors: 8 }], headerCrc: 0xdeadbeef });
const broken = C.decode(hex(brokenHeader));
assert.equal(broken.gpt.headerCrcOk, false);
assert.equal(broken.partitionCount, 1);
assert.ok(broken.warnings.some((line) => line.includes('the header was modified after its checksum was written')));

const tampered = Buffer.from(gptImage({ partitions: [{ type: LINUX, first: 2048, sectors: 8, name: 'root' }] }));
tampered[1024 + 56] = 0x52;  // first letter of the entry's name
const drifted = C.decode(hex(tampered));
assert.equal(drifted.gpt.entriesCrcOk, false);
assert.equal(drifted.partitions[0].name, 'Root');
assert.ok(drifted.warnings.some((line) => line.includes('an entry was modified after the table was written')));

// ---- A cut-off paste reads what is there.
const cut = C.decode(hex(gptImage({ partitions: [{ type: LINUX, first: 2048, sectors: 8 }] }).subarray(0, 512 + 512 + 256)));
assert.equal(cut.partitionCount, 1);
assert.equal(cut.gpt.entriesCrcOk, null);
assert.ok(cut.warnings.some((line) => line.includes('Only 2 of the 4 entries were inside the pasted bytes')));

// ---- A legacy MBR with no GPT at all.
const table = mbrImage({ records: [
  { type: 0x83, first: 2048, sectors: 4096, boot: true },
  { type: 0x82, first: 6144, sectors: 1024 },
  { type: 0x07, first: 7168, sectors: 8192 }
] });
const legacy = C.decode(hex(table));
assert.equal(legacy.mode, 'mbr');
assert.equal(legacy.partitionCount, 3);
assert.equal(legacy.gpt, null);
assert.deepEqual(plain(legacy.partitions.map((part) => part.typeName)),
  ['Linux', 'Linux swap / Solaris', 'NTFS / exFAT / HPFS']);
assert.equal(legacy.partitions[0].boot, 'bootable');
assert.equal(legacy.partitions[0].chsStart, 'C0 H0 S2');
assert.equal(legacy.partitions[2].sectors, 8192);
assert.deepEqual(plain(legacy.warnings), []);

const extended = C.decode(hex(mbrImage({ records: [
  { type: 0x05, first: 2048, sectors: 4096 },
  { type: 0x83, first: 2049, sectors: 100 }
] })));
assert.ok(extended.warnings.some((line) => line.includes('extended partition')));

const protectiveOnly = C.decode(hex(mbrImage({ records: [{ type: 0xEE, first: 1, sectors: 2047 }] })));
assert.equal(protectiveOnly.mode, 'mbr');
assert.ok(protectiveOnly.warnings.some((line) => line.includes('0xEE protective record')));

const twoBootable = C.decode(hex(mbrImage({ records: [
  { type: 0x83, first: 2048, sectors: 100, boot: true },
  { type: 0x83, first: 4096, sectors: 100, boot: true }
] })));
assert.ok(twoBootable.warnings.some((line) => line.includes('2 records are marked bootable')));

// ---- Exact rejections.
assert.equal(failure(''), 'Paste the first sectors of a disk image as hexadecimal bytes, or open the image file.');
assert.equal(failure('   '), 'Paste the first sectors of a disk image as hexadecimal bytes, or open the image file.');
assert.equal(failure('zz'), '"zz" is not hexadecimal; paste the hex bytes only.');
assert.equal(failure('0x01 0x2'), 'The hex input has an odd number of digits (3); every byte needs two.');
assert.equal(failure('00 01'), 'A disk image starts with a 512-byte sector; only 2 bytes were given.');
assert.equal(failure(hex(Buffer.alloc(512, 0))),
  'No GPT header and no MBR signature: "EFI PART" is not at byte 0, 512 or 4,096, and bytes 510-511 are not 0x55 0xAA.');
assert.equal(failure(hex(gptImage({ headerSize: 88, partitions: [{ type: LINUX, first: 2048, sectors: 8 }] }))),
  'The header size is 88 bytes; the specification allows 92 up to the logical block size (512).');
assert.equal(failure(hex(gptImage({ sectorSize: 4096, headerSize: 4100, lastLba: 100000, entryCount: 1, partitions: [] }))),
  'The header size is 4100 bytes; the specification allows 92 up to the logical block size (4096).');
assert.equal(failure(hex(gptImage({ entrySize: 130, entryCount: 2, partitions: [{ type: LINUX, first: 2048, sectors: 8 }] }))),
  'The partition entry size is 130 bytes; it must be 128 x 2^n, so 128, 256, 512 and so on.');
assert.equal(failure(hex(gptImage({ entryCount: 0, partitions: [] }))),
  'The header declares zero partition entries, so there is nothing to read.');
const greedy = Buffer.from(gptImage({ partitions: [] }));
greedy.writeUInt32LE(1024, 512 + 80);
greedy.writeUInt32LE(256, 512 + 84);
assert.equal(failure(hex(greedy)),
  'The header declares 1024 entries of 256 bytes; this page reads up to 65,536 bytes of hex at a time.');

const shortHeader = Buffer.from(gptImage({ partitions: [{ type: LINUX, first: 2048, sectors: 8 }] }));
assert.equal(failure(hex(shortHeader.subarray(0, 540))),
  'The GPT header needs 92 bytes from byte 512 but only 28 were pasted.');

// ---- Page markup: the documented contract.
for (const id of ['pt-form', 'pt-text', 'err', 'out', 'example', 'clear', 'file-input']) {
  assert.ok(html.includes(`id="${id}"`), 'missing element #' + id);
}
assert.ok(/<label for="pt-text">/.test(html), 'the input has a label');
assert.ok(/<label for="file-input">/.test(html), 'the file picker has a label');
assert.ok(/id="out"[^>]*aria-live="polite"/.test(html), 'the result is announced');
assert.ok(/role="alert"/.test(html), 'errors are announced');
assert.ok(/<button type="submit">/.test(html), 'the decode button submits');
assert.ok(/<button type="button" class="ghost" id="example"/.test(html), 'the example is a plain button');
assert.ok(/<button type="button" class="ghost" id="clear"/.test(html), 'clear is a plain button');
assert.ok(!/\son(click|change|input|submit|load)=/.test(html), 'no inline event handlers');
assert.ok(!/fetch\(|XMLHttpRequest|localStorage|sessionStorage|navigator\.sendBeacon/.test(html),
  'the page makes no network or storage calls');
assert.ok(!/<script[^>]+src="https?:/.test(html), 'no third-party scripts');
assert.ok(html.includes('/assets/theme-init.js'), 'the theme is applied before paint');
assert.ok(html.includes('/assets/style.css'), 'the shared stylesheet is used');
assert.ok(html.includes('/assets/app.js'), 'the shared header is loaded');
assert.ok(html.includes('@media (max-width:560px)'), 'the layout reflows for phones');
assert.ok(html.includes('@media (max-width:640px)'), 'the partition table stacks on phones');
assert.ok(html.includes('data-label'), 'the stacked cells carry their labels');
assert.ok(html.includes('min-height:44px'), 'controls keep a 44 px target');
assert.ok(/addEventListener\("keydown"/.test(html) && /event\.ctrlKey \|\| event\.metaKey/.test(html),
  'Ctrl+Enter decodes from the textarea');

// ---- Catalog record and every case in it must agree with the core.
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const pageDirs = fs.readdirSync(path.join(root, 'frontend', 'tools'), { withFileTypes: true })
  .filter((entry) => entry.isDirectory()).length;
assert.equal(catalog.tools.filter((tool) => tool.listed !== false).length, pageDirs,
  'every listed tool record has a page');
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record missing');
assert.equal(record.name, 'GPT & MBR Partition Table Decoder');
assert.equal(record.category, 'System');
assert.equal(record.subcategory, 'Analysis & validation');
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.equal(record.listed, true);
assert.equal(record.reviewedAt, null);
assert.equal(record.legacyCategory, null);
assert.equal(new Set(record.tags).size, record.tags.length, 'tags are unique');
assert.equal(new Set(record.aliases).size, record.aliases.length, 'aliases are unique');
for (const tag of ['gpt', 'mbr', 'partition-table', 'disk-image']) {
  assert.ok(record.tags.includes(tag), 'tag ' + tag);
}
assert.ok(record.aliases.includes('GPT Partition Table Parser'));
assert.ok(record.method.length > 1200, 'the method documents the layout and its limits');
for (const phrase of ['protective MBR', 'CRC32', 'GUID', 'UTF-16', 'no network']) {
  assert.ok(record.method.includes(phrase), 'method states ' + phrase);
}
assert.equal(record.sources.length, 3, 'sources are cited');
for (const source of record.sources) assert.match(source.url, /^https:\/\//);
assert.ok(record.sources.some((source) => source.title.includes('UEFI Specification')));
assert.ok(record.sources.some((source) => source.title.includes('Discoverable Partitions')));
assert.equal(catalog.tools.length, 3090, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2828, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'System').length, 81, 'System count');
assert.equal(catalog.tools.filter((tool) => tool.slug === slug).length, 1, 'one record');
assert.equal(catalog.tools.filter((tool) => tool.name === record.name).length, 1, 'one name');

function compare(actual, expected, where) {
  if (Array.isArray(expected)) {
    assert.ok(Array.isArray(actual), where + ': not an array');
    assert.equal(actual.length, expected.length, where + ': length');
    expected.forEach((item, index) => compare(actual[index], item, where + '[' + index + ']'));
    return;
  }
  if (expected && typeof expected === 'object') {
    assert.ok(actual && typeof actual === 'object', where + ': not an object');
    for (const key of Object.keys(expected)) compare(actual[key], expected[key], where + '.' + key);
    return;
  }
  assert.deepEqual(actual, expected, where);
}

assert.ok(record.testCases.length >= 20, 'catalog case count');
assert.ok(record.testCases.filter((testCase) => testCase.kind === 'golden').length >= 6);
assert.ok(record.testCases.filter((testCase) => testCase.kind === 'boundary').length >= 5);
assert.ok(record.testCases.filter((testCase) => testCase.kind === 'validation').length >= 8);
for (const testCase of record.testCases) {
  const input = typeof testCase.input === 'string' ? testCase.input : testCase.input.hex;
  if (testCase.kind === 'validation') {
    assert.equal(failure(input), testCase.expected.error, testCase.name);
    continue;
  }
  compare(C.decode(input), testCase.expected, testCase.name);
}

console.log(slug + ': ' + record.testCases.length + ' catalog cases, 3 sfdisk images, the builder sweep, ' +
  'the warnings and the page contract pass');
