/* Tar header decoder: the POSIX ustar block layout, the checksum rule in both
   its unsigned and signed form, GNU and v7 variants, base-256 numbers, defect
   messages, randomised round trips, catalog replay and the page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'tar-header-decoder';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* tar-header-core:start */';
const endMarker = '/* tar-header-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(core), 'the core stays free of DOM access');
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = TarHeaderCore;', sandbox);
const C = sandbox.module.exports;

const plain = (value) => JSON.parse(JSON.stringify(value));
const decode = (text) => plain(C.compute({ text }));
const failure = (text) => {
  try { decode(text); } catch (error) { return error.message; }
  return null;
};

// ---- Independent header builder (the page only decodes, never writes).
const BLOCK = 512;
function put(buffer, offset, width, value) {
  const bytes = Buffer.from(value, 'latin1');
  assert.ok(bytes.length <= width, 'field fits: ' + value);
  bytes.copy(buffer, offset);
}
function octalField(value, width) {
  const digits = Math.floor(value).toString(8);
  assert.ok(digits.length <= width - 1, 'octal field fits: ' + value);
  return digits.padStart(width - 1, '0') + '\0';
}
function signedSum(buffer) {
  let sum = 0;
  for (let index = 0; index < BLOCK; index += 1) {
    const byte = (index >= 148 && index < 156) ? 0x20 : buffer[index];
    sum += byte < 128 ? byte : byte - 256;
  }
  return sum;
}
function unsignedSum(buffer) {
  let sum = 0;
  for (let index = 0; index < BLOCK; index += 1) {
    sum += (index >= 148 && index < 156) ? 0x20 : buffer[index];
  }
  return sum;
}
function header(options = {}) {
  const o = Object.assign({
    name: '', mode: 0o644, uid: 1000, gid: 1000, size: 0, mtime: 1700000000,
    typeflag: '0', linkname: '', uname: 'devbot', gname: 'devbot',
    devmajor: 0, devminor: 0, prefix: '', magic: 'ustar', version: '00',
    base256size: null, checksum: 'unsigned'
  }, options);
  const buffer = Buffer.alloc(BLOCK, 0);
  put(buffer, 0, 100, o.name);
  put(buffer, 100, 8, octalField(o.mode, 8));
  put(buffer, 108, 8, octalField(o.uid, 8));
  put(buffer, 116, 8, octalField(o.gid, 8));
  if (o.base256size === null) {
    put(buffer, 124, 12, octalField(o.size, 12));
  } else {
    const field = Buffer.alloc(12, 0);
    let rest = BigInt(o.base256size);
    for (let index = 11; index >= 0; index -= 1) { field[index] = Number(rest & 0xFFn); rest >>= 8n; }
    field[0] |= 0x80;
    field.copy(buffer, 124);
  }
  put(buffer, 136, 12, octalField(o.mtime, 12));
  put(buffer, 148, 8, '        ');
  put(buffer, 156, 1, o.typeflag);
  put(buffer, 157, 100, o.linkname);
  if (o.magic === 'gnu') {
    put(buffer, 257, 6, 'ustar ');
    put(buffer, 263, 2, ' \0');
  } else if (o.magic === 'v7') {
    /* the magic area stays zeroed */
  } else if (o.magic === 'raw') {
    put(buffer, 257, 6, o.magicRaw);
  } else {
    put(buffer, 257, 6, 'ustar\0');
    put(buffer, 263, 2, o.version);
  }
  put(buffer, 265, 32, o.uname);
  put(buffer, 297, 32, o.gname);
  put(buffer, 329, 8, octalField(o.devmajor, 8));
  put(buffer, 337, 8, octalField(o.devminor, 8));
  put(buffer, 345, 155, o.prefix);
  if (o.checksum === 'blank') {
    put(buffer, 148, 8, '        ');
  } else {
    const sum = o.checksum === 'signed' ? signedSum(buffer) : unsignedSum(buffer);
    put(buffer, 148, 8, sum.toString(8).padStart(6, '0') + '\0 ');
  }
  return buffer;
}
const hex = (buffer) => buffer.toString('hex');
const asXxd = (buffer) => {
  const lines = [];
  for (let offset = 0; offset < buffer.length; offset += 16) {
    const slice = buffer.subarray(offset, offset + 16);
    const pairs = [];
    for (let index = 0; index < slice.length; index += 2) pairs.push(slice.subarray(index, index + 2).toString('hex'));
    const ascii = slice.toString('latin1').replace(/[^\x20-\x7e]/g, '.');
    lines.push(offset.toString(16).padStart(8, '0') + ': ' + pairs.join(' ').padEnd(40, ' ') + ' ' + ascii);
  }
  return lines.join('\n');
};
const asHexdump = (buffer) => {
  const lines = [];
  for (let offset = 0; offset < buffer.length; offset += 16) {
    const slice = buffer.subarray(offset, offset + 16);
    const first = [...slice.subarray(0, 8)].map((byte) => byte.toString(16).padStart(2, '0')).join(' ');
    const second = [...slice.subarray(8, 16)].map((byte) => byte.toString(16).padStart(2, '0')).join(' ');
    const ascii = slice.toString('latin1').replace(/[^\x20-\x7e]/g, '.');
    lines.push(offset.toString(16).padStart(8, '0') + '  ' + first + '  ' + second + '  |' + ascii + '|');
  }
  return lines.join('\n');
};

const example = header({ name: 'docs/readme.txt', size: 1234 });

// ---- The builder's own checksum agrees with the decoder's arithmetic.
assert.equal(unsignedSum(example), C.checksums([...example]).unsigned);
assert.equal(signedSum(example), C.checksums([...example]).signed);
assert.equal(C.BLOCK, 512);
assert.equal(C.MAX_CHARACTERS, 200000);

// ---- Hex input in all three shapes the page documents.
assert.equal(C.parseHex(hex(example)).length, 512);
assert.equal(C.parseHex(hex(example).replace(/(.{64})/g, '$1\n')).length, 512);
assert.equal(C.parseHex([...example].map((byte) => '0x' + byte.toString(16).padStart(2, '0')).join(' ')).length, 512);
assert.deepEqual(plain(C.parseHex(asXxd(example))), [...example], 'xxd columns decode byte for byte');
assert.deepEqual(plain(C.parseHex(asHexdump(example))), [...example], 'hexdump -C columns decode byte for byte');
assert.deepEqual(plain(C.parseHex('')), []);
assert.deepEqual(plain(C.parseHex('  \n\t\n')), []);
assert.equal(C.parseHex('00,11').length, 2, 'commas separate bytes');

// ---- A round trip of every field the builder can set.
const fullBuffer = header({
  name: 'docs/readme.txt', mode: 0o644, uid: 1000, gid: 100, size: 1234, mtime: 1700000000,
  uname: 'devbot', gname: 'staff', linkname: '', prefix: ''
});
const full = decode(hex(fullBuffer));
assert.deepEqual(full, {
  name: 'docs/readme.txt', prefix: '', fullName: 'docs/readme.txt',
  typeFlag: '0', typeName: 'regular file', format: 'POSIX ustar',
  mode: 420, modeText: '0644 (rw-r--r--)', uid: 1000, gid: 100,
  uname: 'devbot', gname: 'staff', size: 1234, sizeBase256: false,
  sizeText: '1,234 bytes', blocks: 3, mtime: 1700000000,
  mtimeText: '2023-11-14T22:13:20Z', linkname: '', devmajor: 0, devminor: 0,
  checksumStored: unsignedSum(fullBuffer), checksumComputed: unsignedSum(fullBuffer),
  checksumSigned: signedSum(fullBuffer), checksumOk: true, checksumKind: 'unsigned',
  extraBytes: 0, problems: [], problemCount: 0, errorCount: 0, warningCount: 0, valid: true
});

// ---- Modes, including the setuid, setgid and sticky bits.
assert.equal(C.modeText(0o644), '0644 (rw-r--r--)');
assert.equal(C.modeText(0o755), '0755 (rwxr-xr-x)');
assert.equal(C.modeText(0o600), '0600 (rw-------)');
assert.equal(C.modeText(0o4777), '4777 (rwsrwxrwx)');
assert.equal(C.modeText(0o2755), '2755 (rwxr-sr-x)');
assert.equal(C.modeText(0o1777), '1777 (rwxrwxrwt)');
assert.equal(C.modeText(0o4644), '4644 (rwSr--r--)', 'an unset execute bit shows a capital S');
assert.equal(C.modeText(0o1755), '1755 (rwxr-xr-t)', 'an unset other-execute bit shows a capital T');
assert.equal(C.modeText(0), '0000 (---------)');
assert.equal(C.modeText(null), 'unset');

// ---- Type flags the format defines, and one it does not.
assert.deepEqual(plain(C.TYPE_NAMES), {
  '\u0000': 'regular file (v7 default)', 0: 'regular file', 1: 'hard link', 2: 'symbolic link',
  3: 'character device', 4: 'block device', 5: 'directory', 6: 'FIFO', 7: 'contiguous file',
  A: 'Solaris ACL header', D: 'GNU dump directory', E: 'Solaris extended attribute header',
  K: 'GNU long link name', L: 'GNU long name', M: 'GNU multivolume continuation',
  N: 'obsolete GNU long name', S: 'GNU sparse file', V: 'GNU volume header',
  X: 'Solaris extended header', g: 'PAX global header', x: 'PAX extended header'
});
for (const [flag, name] of Object.entries(plain(C.TYPE_NAMES))) {
  const result = decode(hex(header({ name: 'member', typeflag: flag === '\u0000' ? '\0' : flag })));
  assert.equal(result.typeName, name, 'type flag ' + flag);
}
const unknownType = decode(hex(header({ name: 'odd', typeflag: 'Q' })));
assert.equal(unknownType.typeName, 'unknown type flag');
assert.equal(unknownType.warningCount, 1);
assert.equal(unknownType.valid, true);

// ---- Directory, symlink, hard link and device details.
const dir = decode(hex(header({ name: 'src/', mode: 0o755, typeflag: '5' })));
assert.equal(dir.typeName, 'directory');
assert.equal(dir.modeText, '0755 (rwxr-xr-x)');
assert.equal(dir.blocks, 0);
assert.equal(dir.valid, true);
const link = decode(hex(header({ name: 'current', typeflag: '2', linkname: 'releases/v2' })));
assert.equal(link.typeName, 'symbolic link');
assert.equal(link.linkname, 'releases/v2');
assert.equal(link.warningCount, 0);
const hard = decode(hex(header({ name: 'copy.txt', typeflag: '1', linkname: 'docs/readme.txt' })));
assert.equal(hard.typeName, 'hard link');
assert.equal(hard.linkname, 'docs/readme.txt');
assert.equal(hard.warningCount, 0, 'a link with size zero is not warned about');
const device = decode(hex(header({ name: 'dev/null', typeflag: '3', devmajor: 1, devminor: 3 })));
assert.deepEqual([device.typeName, device.devmajor, device.devminor], ['character device', 1, 3]);
const sizedDirectory = decode(hex(header({ name: 'docs/', typeflag: '5', size: 512 })));
assert.equal(sizedDirectory.warningCount, 1, 'a directory with a non-zero size is flagged');

// ---- GNU, v7 and prefixed headers.
const gnu = decode(hex(header({ name: 'big.log', magic: 'gnu' })));
assert.equal(gnu.format, 'GNU tar (old GNU header)');
assert.equal(gnu.valid, true);
assert.equal(gnu.problemCount, 0);
const v7 = decode(hex(header({ name: 'old.txt', magic: 'v7' })));
assert.equal(v7.format, 'v7 (no magic)');
assert.equal(v7.name, 'old.txt');
assert.equal(v7.uname, '', 'a v7 header has no owner name');
assert.equal(v7.gname, '');
assert.equal(v7.valid, true);
assert.equal(v7.problemCount, 1);
assert.equal(v7.problems[0].level, 'info');
const prefixed = decode(hex(header({ name: 'index.html', prefix: 'site/pages/about' })));
assert.equal(prefixed.prefix, 'site/pages/about');
assert.equal(prefixed.fullName, 'site/pages/about/index.html');
const gnuPrefix = decode(hex(header({ name: 'index.html', prefix: 'site/pages', magic: 'gnu' })));
assert.equal(gnuPrefix.fullName, 'index.html', 'only a POSIX header joins the prefix');
assert.equal(gnuPrefix.warningCount, 1);
const unknownMagic = decode(hex(header({ name: 'odd.bin', magic: 'raw', magicRaw: 'xxxxx\0' })));
assert.equal(unknownMagic.format, 'unrecognised magic');
assert.equal(unknownMagic.warningCount, 1);
assert.equal(unknownMagic.valid, true);

// ---- Base-256 numbers, which GNU writes when an octal field would overflow.
const big = decode(hex(header({ name: 'huge.bin', base256size: 8589934592 })));
assert.equal(big.size, 8589934592);
assert.equal(big.sizeBase256, true);
assert.equal(big.sizeText, '8,589,934,592 bytes');
assert.equal(big.blocks, 16777216);
assert.equal(big.valid, true, 'base-256 is a note, not a defect');
assert.equal(big.problemCount, 1);
assert.equal(big.problems[0].level, 'info');
const negativeBase256 = Buffer.alloc(BLOCK, 0);
put(negativeBase256, 0, 100, 'neg.txt');
put(negativeBase256, 124, 12, octalField(0, 12));
const mtimeField = Buffer.alloc(12, 0x00);
mtimeField.fill(0xFF);
mtimeField[0] = 0xFF;
mtimeField.copy(negativeBase256, 136);
put(negativeBase256, 148, 8, '        ');
put(negativeBase256, 156, 1, '0');
put(negativeBase256, 257, 6, 'ustar\0');
put(negativeBase256, 263, 2, '00');
put(negativeBase256, 148, 8, unsignedSum(negativeBase256).toString(8).padStart(6, '0') + '\0 ');
const negative = decode(hex(negativeBase256));
assert.equal(negative.mtime, -1);
assert.equal(negative.mtimeText, '1969-12-31T23:59:59Z');

// ---- The checksum: unsigned, historical signed, blank and stale.
const signedHeader = header({ name: 'signed.txt', uname: '\xe9devbot', checksum: 'signed' });
assert.notEqual(signedSum(signedHeader), unsignedSum(signedHeader), 'a high byte separates the two sums');
const signedResult = decode(hex(signedHeader));
assert.equal(signedResult.checksumOk, true);
assert.equal(signedResult.checksumKind, 'signed');
const blank = decode(hex(header({ name: 'blank.txt', checksum: 'blank' })));
assert.equal(blank.checksumStored, null);
assert.equal(blank.checksumOk, false);
assert.equal(blank.valid, false);
assert.equal(blank.errorCount, 1);
assert.equal(blank.problems[0].text, 'The checksum field is blank or not octal, so the header cannot be verified.');
const tampered = Buffer.from(example);
tampered[0] ^= 0x01;
const stale = decode(hex(tampered));
assert.equal(stale.fullName, 'eocs/readme.txt');
assert.equal(stale.checksumOk, false);
assert.equal(stale.valid, false);
assert.equal(stale.errorCount, 1);
assert.equal(stale.problems[0].text,
  "The stored checksum 0o" + unsignedSum(example).toString(8) + ' (' + unsignedSum(example) +
  ") does not match the 0o" + unsignedSum(tampered).toString(8) + ' (' + unsignedSum(tampered) +
  ") the block's bytes give.");

// ---- Refusals, each with the message the page shows.
assert.equal(failure(''), 'Paste the 512 bytes of a tar header block as hex.');
assert.equal(failure('   \n\t\n'), 'Paste the 512 bytes of a tar header block as hex.');
assert.equal(failure('00'.repeat(100)), 'A tar header block is 512 bytes; the input carries 100.');
assert.equal(failure('0'.repeat(200001)), 'The text is longer than 200,000 characters; paste a single header block.');
assert.equal(failure(hex(Buffer.alloc(BLOCK, 0))),
  'The block is entirely zero, which marks the end of an archive rather than a member header.');
assert.equal(failure('abc'), 'Line 1 has an odd number of hex digits in "abc".');
assert.equal(failure('zz'), 'Line 1 carries "zz", which is not hexadecimal. Paste only the hex bytes.');
assert.equal(failure('00 00\nnope'), 'Line 2 carries "nope", which is not hexadecimal. Paste only the hex bytes.');

// ---- Bytes after the first block are noted, not decoded.
const padded = decode(hex(example) + '00'.repeat(512));
assert.equal(padded.extraBytes, 512);
assert.equal(padded.valid, true);
assert.equal(padded.fullName, 'docs/readme.txt');

// ---- Randomised round trips: 400 headers, every field read back exactly.
let seed = 20261210;
const next = () => {
  seed = (seed * 1103515245 + 12345) & 0x7FFFFFFF;
  return seed / 0x7FFFFFFF;
};
const pick = (list) => list[Math.floor(next() * list.length) % list.length];
const flags = ['0', '1', '2', '3', '4', '5', '6', '7'];
const names = ['a.txt', 'dir/file.tar', 'x', 'a-very-long-member-name.with.dots', 'sub/dir/deep.bin'];
let compared = 0;
for (let trial = 0; trial < 400; trial += 1) {
  const name = pick(names);
  const typeflag = pick(flags);
  const sized = typeflag === '0' || typeflag === '6' || typeflag === '7';
  const size = sized ? Math.floor(next() * 1024 * 1024) : 0;
  const mode = Math.floor(next() * 0o7777);
  const uid = Math.floor(next() * 65535);
  const gid = Math.floor(next() * 65535);
  const mtime = Math.floor(next() * 2000000000);
  const linkname = typeflag === '1' || typeflag === '2' ? 'target/' + trial : '';
  const buffer = header({ name, typeflag, size, mode, uid, gid, mtime, linkname });
  const result = decode(hex(buffer));
  assert.equal(result.fullName, name, 'name survives: ' + name);
  assert.equal(result.typeName, plain(C.TYPE_NAMES)[typeflag], 'type survives');
  assert.equal(result.mode, mode, 'mode survives');
  assert.equal(result.uid, uid, 'uid survives');
  assert.equal(result.gid, gid, 'gid survives');
  assert.equal(result.size, size, 'size survives');
  assert.equal(result.blocks, Math.ceil(size / BLOCK), 'blocks follow the size');
  assert.equal(result.mtime, mtime, 'mtime survives');
  assert.equal(result.linkname, linkname, 'link target survives');
  assert.equal(result.checksumOk, true, 'the builder checksum verifies');
  assert.equal(result.valid, true, 'a well-formed header is valid');
  compared += 1;

  // Flipping any single byte in the name must fail the checksum.
  const broken = Buffer.from(buffer);
  broken[0] = broken[0] === 0x41 ? 0x42 : 0x41;
  const caught = decode(hex(broken));
  assert.equal(caught.valid, false, 'a flipped byte breaks the checksum: ' + trial);
  assert.equal(caught.errorCount, 1);
}

// ---- Catalog record and its cases must agree with the core.
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const pageDirs = fs.readdirSync(path.join(root, 'frontend', 'tools'), { withFileTypes: true })
  .filter((entry) => entry.isDirectory()).length;
assert.equal(catalog.tools.filter((tool) => tool.listed !== false).length, pageDirs,
  'every listed tool record has a page');
assert.equal(catalog.tools.length, 2902, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2640, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Encoding').length, 73, 'Encoding count');
assert.ok(catalog.tools.some((tool) => tool.slug === slug), 'the new record is present');
const entry = catalog.tools.find((tool) => tool.slug === slug);
assert.equal(entry.name, 'Tar Header Decoder');
assert.equal(entry.category, 'Encoding');
assert.equal(entry.subcategory, 'Analysis & validation');
assert.equal(entry.risk, 'low');
assert.equal(entry.maturity, 'draft');
assert.equal(entry.listed, true);
assert.equal(entry.reviewedAt, null);
assert.ok(entry.method.includes('browser'), 'method documents local execution');
assert.ok(entry.method.includes('eight spaces'), 'method states the checksum rule');
assert.ok(entry.method.includes('base-256'), 'method states the GNU number encoding');
assert.ok(entry.description.length > 80, 'description is descriptive');
assert.ok(entry.sources.length >= 2, 'sources are cited');
for (const source of entry.sources) {
  assert.ok(source.title.length > 20, 'a source names the document and the part used');
  assert.match(source.url, /^https:\/\//, 'every URL is absolute https');
}
assert.ok(entry.sources.some((source) => source.url.includes('gnu.org/software/tar/manual/html_node/Standard.html')),
  'the tar format manual is cited');
assert.ok(entry.sources.some((source) => source.url.includes('wikipedia.org/wiki/Tar_')), 'the format overview is cited');
const kinds = (kind) => entry.testCases.filter((testCase) => testCase.kind === kind).length;
assert.equal(entry.testCases.length, 20, 'catalog case count');
assert.equal(kinds('golden'), 8, 'eight golden cases');
assert.equal(kinds('boundary'), 4, 'four boundary cases');
assert.equal(kinds('validation'), 8, 'eight validation cases');
for (const testCase of entry.testCases) {
  if (testCase.expectedError) {
    assert.equal(failure(testCase.input.text), testCase.expectedError, testCase.name);
    continue;
  }
  const result = decode(testCase.input.text);
  for (const [key, expected] of Object.entries(testCase.expected)) {
    assert.deepEqual(result[key], expected, testCase.name + ' ' + key);
  }
}

// The new record's slug, name and aliases must not collide with any other record.
const keyOwners = new Map();
for (const tool of catalog.tools) {
  for (const key of [tool.slug, tool.name].concat(tool.aliases || [])) {
    const folded = String(key).toLowerCase();
    if (!keyOwners.has(folded)) keyOwners.set(folded, new Set());
    keyOwners.get(folded).add(tool.slug);
  }
}
for (const key of [entry.slug, entry.name].concat(entry.aliases)) {
  assert.deepEqual(Array.from(keyOwners.get(String(key).toLowerCase())), [slug], 'catalog key is unique: ' + key);
}
assert.equal(new Set(entry.aliases).size, entry.aliases.length, 'aliases are internally unique');
assert.equal(new Set(entry.tags).size, entry.tags.length, 'tags are internally unique');
for (const tag of ['encoding', 'file-format', 'archive', 'analysis-validation']) {
  assert.ok(entry.tags.includes(tag), 'new tag present: ' + tag);
}

// ---- Page contract: shared assets, labelled controls, no storage or network.
const markupIds = new Set([...html.matchAll(/\sid="([^"]+)"/g)].map((match) => match[1]));
const requestedIds = [...html.matchAll(/getElementById\("([^"]+)"\)/g)].map((match) => match[1]);
assert.ok(requestedIds.length >= 6, 'the page looks up its controls');
for (const id of requestedIds) assert.ok(markupIds.has(id), 'script looks up a missing element id: ' + id);
assert.ok(/<label for="hex-text">/.test(html), 'the textarea has a visible label');
assert.ok(/aria-live="polite"/.test(html), 'results are announced');
assert.ok(/role="alert"/.test(html), 'refusals are announced');
assert.ok(/\/assets\/style\.css/.test(html), 'shared stylesheet');
assert.ok(/\/assets\/theme-init\.js/.test(html) && /\/assets\/app\.js/.test(html), 'shared scripts');
assert.ok(/<main>/.test(html) && /<h1>/.test(html), 'landmark and heading');
assert.ok(/min-height:44px/.test(html), 'controls keep a touch-sized target');
assert.ok(/focus-visible/.test(html), 'keyboard focus is visible');
assert.ok(/<form id="tar-form" novalidate>/.test(html), 'the form is a real form and does not native-validate');
assert.ok(/<textarea id="hex-text" name="hex"/.test(html), 'the block goes into a named textarea');
assert.ok(/<button type="button" class="ghost" id="example">/.test(html), 'the example button is typed');
assert.ok(/<button type="button" class="ghost" id="clear">/.test(html), 'the clear button is typed');
const exampleMatch = /var EXAMPLE = "([0-9a-f]+)";/.exec(html);
assert.ok(exampleMatch, 'the page carries a loadable example');
assert.equal(exampleMatch[1].length, 1024, 'the example is one 512-byte block');
const exampleResult = decode(exampleMatch[1]);
assert.equal(exampleResult.fullName, 'docs/readme.txt');
assert.equal(exampleResult.valid, true, 'the example decodes cleanly');
assert.equal(exampleResult.checksumOk, true);
assert.ok(!/fetch\s*\(|XMLHttpRequest|localStorage|sessionStorage|indexedDB|sendBeacon|new Function|eval\s*\(/.test(html),
  'no network, storage or dynamic evaluation');
assert.ok(!/[^\x00-\x7f]/.test(html), 'the page source stays ASCII');

console.log('tar header decoder: ustar, GNU and v7 layouts, both checksums, base-256 numbers, ' +
  compared + ' random headers, 20 catalog cases and the page contract pass');
