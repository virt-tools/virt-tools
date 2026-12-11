/* Modbus frame decoder: the RTU, ASCII and TCP framing from the Modbus
   specifications, the CRC-16 and LRC checks, the function code layouts, the
   parser refusals, the catalog replay and the page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'modbus-frame-decoder';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* modbus-frame-core:start */';
const endMarker = '/* modbus-frame-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(core), 'the core stays free of DOM access');
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = ModbusFrameCore;', sandbox);
const C = sandbox.module.exports;

const plain = (value) => JSON.parse(JSON.stringify(value));
const run = (text, mode, direction) => plain(C.decode(text, mode, direction));
const failure = (text, mode, direction) => {
  try { run(text, mode, direction); } catch (error) { return error.message; }
  return null;
};
const bytesOf = (hex) => hex.trim().split(/\s+/).map((token) => parseInt(token, 16));

// ---- The published tables the page carries.
assert.equal(Object.keys(C.FUNCTIONS).length, 14, 'the decoded public function codes');
assert.equal(Object.keys(C.EXCEPTIONS).length, 9, 'the exception codes in section 7');
assert.equal(Object.keys(C.UNSUPPORTED).length, 5, 'the named but undecoded function codes');
assert.equal(C.EXCEPTIONS[2], 'Illegal Data Address');
assert.equal(C.FUNCTIONS[43].name, 'Encapsulated Interface Transport');
assert.equal(bytesOf(C.DEFAULT_HEX).length, 8, 'the default frame is the specification example');
assert.equal(bytesOf(C.SAMPLE_HEX).length, 12, 'the sample frame is a Modbus TCP request');

// ---- CRC-16/MODBUS: the check value, the specification's worked example, and byte order.
assert.equal(C.crc16([...Buffer.from('123456789', 'ascii')]), 0x4B37, 'the CRC-16/MODBUS check value');
assert.equal(C.crc16([0x02, 0x07]), 0x1241, 'the serial line guide computes 1241 for 02 07');
assert.equal(C.crc16([0x11, 0x03, 0x00, 0x6B, 0x00, 0x03]), 0x8776);
assert.equal(C.crc16([0x11, 0x05, 0x00, 0xAC, 0xFF, 0x00]), 0x8B4E);
assert.equal(C.crc16([0x11, 0x06, 0x00, 0x01, 0x00, 0x03]), 0x9B9A);

// ---- LRC is the two's complement of the byte sum.
assert.equal(C.lrc([0x11, 0x03, 0x00, 0x6B, 0x00, 0x03]), 0x7E);
assert.equal(C.lrc([0x11, 0x03, 0x00, 0x6B]), 0x81);
assert.equal(C.lrc([0x00]), 0x00);

// ---- The specification's read-holding-registers example, request and response.
const request = run('11 03 00 6B 00 03 76 87');
assert.equal(request.mode, 'RTU');
assert.equal(request.unitId, 17);
assert.equal(request.role, 'request');
assert.equal(request.functionCode, 3);
assert.equal(request.startAddress, 107, '0x006B is register 108 in the data model');
assert.equal(request.quantity, 3);
assert.equal(request.checksumOk, true);
assert.equal(request.checksumText, 'CRC-16 0x8776 transmitted as 76 87, matches');
assert.equal(request.headline, 'Modbus RTU request: Read Holding Registers (0x03)');
assert.equal(request.subline, 'unit 17 - 8 bytes - CRC-16 matches');

const response = run('11 03 06 AE 41 56 52 43 40 49 AD');
assert.equal(response.role, 'response');
assert.equal(response.byteCount, 6);
assert.deepEqual(response.values.map((value) => [value.hex, value.unsigned, value.signed]),
  [['AE41', 44609, -20927], ['5652', 22098, 22098], ['4340', 17216, 17216]]);
assert.equal(response.checksumExpected, 0xAD49);

// A read response cannot carry its starting address, so rows are numbered, not addressed.
assert.equal(response.values[0].address, null);
assert.ok(response.notes.join(' ').includes('not the starting address'));

// ---- Coil bits pack least significant first, and the byte count is checked.
const coils = run('01 01 03 CD 6B 05 42 82');
assert.equal(coils.role, 'response');
assert.equal(coils.byteCount, 3);
assert.equal(coils.bits.length, 24);
assert.deepEqual(coils.bits.slice(0, 8).map((bit) => bit.on), [true, false, true, true, false, false, true, true]);
assert.equal(coils.bits[0].index, 1);
assert.equal(coils.bits[0].address, null);

// ---- A five-byte bit PDU fits a request and a response; direction resolves it.
const ambiguous = '01 01 03 00 00 08 3D 88';
assert.equal(run(ambiguous).role, 'response', 'the byte count shape wins by default');
assert.equal(run(ambiguous, 'auto', 'request').role, 'request');
assert.equal(run(ambiguous, 'auto', 'request').startAddress, 768);
assert.equal(run(ambiguous, 'auto', 'request').quantity, 8);
const forced = run('01 01 03 CD 6B 05 42 82', 'auto', 'request');
assert.equal(forced.role, 'request', 'a five-byte PDU always fits the request shape');
assert.equal(forced.startAddress, 973);
assert.equal(forced.quantity, 27397);
assert.ok(forced.notes.join(' ').includes('outside the 1 to 2000'));

// ---- Writes echo the request in both directions.
const coil = run('11 05 00 AC FF 00 4E 8B');
assert.equal(coil.role, 'echo');
assert.equal(coil.startAddress, 172);
assert.equal(coil.coilState, 'ON');
assert.equal(run('11 05 00 AC 00 00 0F 7B').coilState, 'OFF');
const illegal = run('11 05 00 AC 12 34 02 0C');
assert.ok(illegal.notes.join(' ').includes('0x1234 is illegal'));

const register = run('11 06 00 01 00 03 9A 9B');
assert.equal(register.role, 'echo');
assert.equal(register.startAddress, 1);
assert.deepEqual(register.values, [{ address: 1, index: 1, hex: '0003', unsigned: 3, signed: 3 }]);

// ---- Exceptions carry the function code with its high bit set.
const exception = run('11 81 02 C0 54');
assert.equal(exception.role, 'exception');
assert.equal(exception.functionCode, 1);
assert.equal(exception.exceptionCode, 2);
assert.equal(exception.exceptionName, 'Illegal Data Address');
assert.equal(exception.headline, 'Modbus RTU exception: Read Coils (0x01)');

// ---- Modbus TCP: the MBAP header is not part of the PDU.
const tcp = run('00 01 00 00 00 06 11 03 00 6B 00 03');
assert.equal(tcp.mode, 'TCP');
assert.equal(tcp.transactionId, 1);
assert.equal(tcp.unitId, 17);
assert.equal(tcp.startAddress, 107);
assert.equal(tcp.checksumKind, 'MBAP');
assert.equal(tcp.checksumOk, null);
assert.equal(tcp.frameBytes, 12);
assert.equal(failure('00 01 00 00 00 07 11 03 00 6B 00 03', 'TCP'),
  'The MBAP length field reads 7, but 6 bytes follow it.');

// ---- Modbus ASCII: colon, hex characters, LRC.
const ascii = run(':1103006B00037E');
assert.equal(ascii.mode, 'ASCII');
assert.equal(ascii.role, 'request');
assert.equal(ascii.startAddress, 107);
assert.equal(ascii.checksumOk, true);
assert.equal(ascii.checksumText, 'LRC 0x7E transmitted as 7E, matches');
assert.equal(run(':1103006B00037E\r\n').startAddress, 107, 'a trailing CR LF is ignored');
const badLrc = run(':1103006B00037F');
assert.equal(badLrc.checksumOk, false);
assert.ok(badLrc.warnings.join(' ').includes('LRC does not match'));

// ---- Device identification objects are length-prefixed text.
const objectText = 'Company identification';
const productText = 'Product code XX';
const asciiHex = (text) => [...text].map((c) => c.charCodeAt(0).toString(16).padStart(2, '0').toUpperCase()).join(' ');
const hexByte = (value) => value.toString(16).padStart(2, '0').toUpperCase();
const deviceBody = '11 2B 0E 01 01 00 00 03 00 ' + hexByte(objectText.length) + ' ' + asciiHex(objectText)
  + ' 01 ' + hexByte(productText.length) + ' ' + asciiHex(productText)
  + ' 02 05 ' + asciiHex('V2.11');
const crc = C.crc16(bytesOf(deviceBody));
const device = run(deviceBody + ' ' + [crc & 0xFF, crc >> 8].map((b) => b.toString(16).padStart(2, '0')).join(' '));
assert.equal(device.role, 'response');
assert.equal(device.objectCount, 3);
assert.deepEqual(device.objects.map((object) => object.text), [objectText, productText, 'V2.11']);
assert.equal(device.objects[1].length, 15);

// ---- Refusals keep their exact wording.
assert.equal(failure(''), 'Paste a Modbus frame in hex, such as 11 03 00 6B 00 03 76 87.');
assert.equal(failure('11 03 00'), 'A Modbus RTU frame needs at least 4 bytes: an address, a function code and a two-byte CRC.');
assert.equal(failure('11 00 00 21 C5'), 'Function code 0 is not valid in Modbus.');
assert.equal(failure('11 41 00 11 95'), 'Function code 0x41 is not a public Modbus function code; user-defined ranges are 65-72 and 100-110.');
assert.equal(failure('11 14 0E 06 00 04 00 01 00 02 19 1A'), 'Function code 0x14 (Read File Record) is not decoded on this page.');
assert.equal(failure('11 2B 0D 01 00'), 'MEI type 0x0D (CANopen general reference) is not decoded on this page.');
assert.equal(failure('zz'), '"zz" is not a hex byte.');
assert.equal(failure('1 03'), '"1" has an odd number of hex digits.');
assert.equal(failure('1103006B00037E', 'ASCII'), 'A Modbus ASCII frame starts with a colon.');
assert.equal(failure(':1103006B00037E', 'TCP'), 'This looks like a Modbus ASCII frame; select Modbus ASCII or automatic detection.');
assert.equal(failure(':1103006B00037', 'ASCII'), 'A Modbus ASCII frame carries an even number of hex characters after the colon.');
assert.equal(failure('00 01 00 00 00 06 11', 'TCP'), 'A Modbus TCP frame needs at least 8 bytes: a 7-byte MBAP header and a 1-byte PDU.');
assert.equal(failure('00 01 00 01 00 06 11 03 00 6B 00 03', 'TCP'), 'The MBAP protocol identifier reads 1; Modbus TCP uses 0.');

// ---- Unit addresses: zero is broadcast, above 247 is out of range.
const broadcast = run('00 03 00 00 00 01 85 DB');
assert.equal(broadcast.unitText, 'broadcast (address 0)');
assert.ok(broadcast.notes.join(' ').includes('broadcast address'));
const reserved = run('F8 03 00 00 00 01 90 63');
assert.equal(reserved.unitText, 'unit 248');
assert.ok(reserved.warnings.join(' ').includes('outside the 0 to 247 range'));

// ---- The catalog record and its cases agree with the core.
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const pageDirs = fs.readdirSync(path.join(root, 'frontend', 'tools'), { withFileTypes: true })
  .filter((entry) => entry.isDirectory()).length;
assert.equal(catalog.tools.filter((tool) => tool.listed !== false).length, pageDirs,
  'every listed tool record has a page');
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record missing');
assert.equal(record.name, 'Modbus Frame Decoder');
assert.equal(record.category, 'IT & Networking');
assert.equal(record.subcategory, 'Reference');
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.equal(record.listed, true);
assert.equal(record.reviewedAt, null);
assert.ok(record.method.includes('CRC-16'), 'method names the RTU check');
assert.ok(record.method.includes('MBAP'), 'method names the TCP header');
assert.ok(record.method.includes('browser'), 'method documents local execution');
assert.equal(record.sources.length, 3, 'three official sources are cited');
assert.ok(record.sources.every((source) => /^https:\/\/modbus\.org\//.test(source.url)),
  'sources are the official specification PDFs');
const kinds = (kind) => record.testCases.filter((testCase) => testCase.kind === kind).length;
assert.equal(record.testCases.length, 42, 'catalog case count');
assert.equal(kinds('golden'), 13, 'thirteen golden cases');
assert.equal(kinds('boundary'), 7, 'seven boundary cases');
assert.equal(kinds('validation'), 22, 'twenty-two validation cases');

let checked = 0;
for (const testCase of record.testCases) {
  const input = testCase.input;
  if (testCase.kind === 'validation') {
    assert.equal(failure(input.hex, input.mode, input.direction), testCase.expectedError, testCase.name);
    continue;
  }
  const actual = run(input.hex, input.mode, input.direction);
  for (const [key, expected] of Object.entries(testCase.expected)) {
    assert.deepEqual(actual[key] === undefined ? null : actual[key], expected, testCase.name + ' ' + key);
    checked += 1;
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
for (const key of [record.slug, record.name].concat(record.aliases)) {
  assert.deepEqual(Array.from(keyOwners.get(String(key).toLowerCase())), [slug], 'catalog key is unique: ' + key);
}
assert.equal(new Set(record.aliases).size, record.aliases.length, 'aliases are internally unique');
assert.equal(new Set(record.tags).size, record.tags.length, 'tags are internally unique');
for (const tag of ['modbus', 'packet-analysis', 'wire-format', 'serial', 'rtu']) {
  assert.ok(record.tags.includes(tag), 'new tag present: ' + tag);
}
assert.equal(catalog.tools.length, 2876, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2615, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'IT & Networking').length, 73, 'IT & Networking count');

// ---- Page contract: shared assets, labelled controls, no storage or network.
const markupIds = [...html.matchAll(/\sid="([^"]+)"/g)].map((match) => match[1]);
assert.equal(new Set(markupIds).size, markupIds.length, 'no duplicate element ids');
const requestedIds = [...html.matchAll(/getElementById\("([^"]+)"\)/g)].map((match) => match[1]);
assert.ok(requestedIds.length >= 5, 'the page looks up its controls');
for (const id of requestedIds) assert.ok(markupIds.includes(id), 'script looks up a missing element id: ' + id);
assert.ok(/<label for="frame">/.test(html), 'the byte field has a label');
assert.ok(/<textarea id="frame"/.test(html), 'the frame is pasted into a textarea');
assert.ok(/rows="4"/.test(html), 'the textarea starts at four rows');
assert.ok(/<label for="mode">/.test(html) && /<select id="mode">/.test(html), 'the frame type is selectable');
assert.ok(/<label for="direction">/.test(html) && /<select id="direction">/.test(html), 'the direction is selectable');
assert.ok(/aria-live="polite"/.test(html), 'results are announced');
assert.ok(/role="alert"/.test(html), 'errors are announced');
assert.ok(/\/assets\/style\.css/.test(html), 'shared stylesheet');
assert.ok(/\/assets\/theme-init\.js/.test(html) && /\/assets\/app\.js/.test(html), 'shared scripts');
assert.ok(/<main>/.test(html) && /<h1>/.test(html), 'landmark and heading');
assert.ok(/min-height:44px/.test(html), 'controls keep a touch-sized target');
assert.ok(/focus-visible/.test(html), 'keyboard focus is visible');
assert.ok(/pre-wrap/.test(html), 'the pasted bytes wrap instead of clipping');
assert.ok(/overflow-x:auto/.test(html), 'the value table scrolls on a narrow screen');
assert.equal((html.match(/<textarea/g) || []).length, 1, 'one textarea');
assert.ok(/<button[^>]*type="button"[^>]*id="sample"|<button[^>]*id="sample"[^>]*type="button"/.test(html)
  || /id="sample"[^>]*type="button"/.test(html), 'the sample button is a plain button');
assert.ok(!/class="back"/.test(html), 'the shell injects the breadcrumb, so no page back link');
assert.ok(!/fetch\s*\(|XMLHttpRequest|localStorage|sessionStorage|indexedDB|sendBeacon|new Function|eval\s*\(/.test(html),
  'no network, storage or dynamic evaluation');
assert.ok(!/https?:\/\//.test(html), 'no external URLs');
assert.ok(!/<img\b|<iframe\b|@import/.test(html), 'no foreign assets');
assert.ok(!/[^\x00-\x7F]/.test(html), 'the page source stays ASCII');

console.log('modbus frame decoder: ' + Object.keys(C.FUNCTIONS).length + ' function codes, '
  + record.testCases.length + ' catalog cases, ' + checked + ' replayed fields and the page contract pass');
