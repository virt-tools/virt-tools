/* CoAP message decoder: RFC 7252 header, token, option delta encoding and value
   formats, the IANA CoRE registry tables, RFC 7641 Observe, RFC 7959 Block,
   RFC 8768 Hop-Limit and RFC 7967 No-Response, an independent writer sweep, the
   catalog replay and the page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'coap-message-decoder';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* coap-core:start */';
const endMarker = '/* coap-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(core), 'the core stays free of DOM access');
const sandbox = { module: {}, Date };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = CoAPCore;', sandbox);
const C = sandbox.module.exports;

const plain = (value) => JSON.parse(JSON.stringify(value));
const run = (hex) => plain(C.decode(hex));
const failure = (hex) => {
  try { run(hex); } catch (error) { return error.message; }
  return null;
};
const hexstr = (bytes) => Array.from(bytes).map((byte) => (byte < 16 ? '0' : '') + byte.toString(16)).join(' ');
const pack16 = (value) => [(value >> 8) & 0xFF, value & 0xFF];
const toBytes = (value) => {
  if (typeof value === 'string') return Array.from(Buffer.from(value, 'utf8'));
  if (Array.isArray(value)) return value;
  if (value === 0) return [];
  const out = [];
  let rest = value;
  while (rest > 0) { out.unshift(rest & 0xFF); rest = Math.floor(rest / 256); }
  return out;
};
const extNibble = (value) => {
  if (value < 13) return [value, []];
  if (value < 269) return [13, [value - 13]];
  return [14, pack16(value - 269)];
};
const optHeader = (delta, length) => {
  const [dn, de] = extNibble(delta);
  const [ln, le] = extNibble(length);
  return [(dn << 4) | ln, ...de, ...le];
};
const buildMessage = (type, code, mid, token = [], options = [], payload = null) => {
  const out = [0x40 | (type << 4) | token.length, code, ...pack16(mid), ...token];
  let last = 0;
  for (const [number, value] of options) {
    const bytes = toBytes(value);
    assert.ok(number >= last, 'options must be in wire order');
    out.push(...optHeader(number - last, bytes.length), ...bytes);
    last = number;
  }
  if (payload !== null) out.push(0xFF, ...toBytes(payload));
  return hexstr(out);
};
const option = (number, value) => [number, toBytes(value)];
const message = (type, code, mid, options = [], payload = null) => buildMessage(type, code, mid, [], options, payload);

// ---- Registry constants and option flags.
assert.equal(Object.keys(C.OPTION_NAMES).length, 38, 'every registered option name in the table');
assert.equal(C.OPTION_NAMES[1], 'If-Match');
assert.equal(C.OPTION_NAMES[11], 'Uri-Path');
assert.equal(C.OPTION_NAMES[23], 'Block2');
assert.equal(C.OPTION_NAMES[258], 'No-Response');
assert.equal(C.OPTION_NAMES[2049], 'OCF-Accept-Content-Format-Version');
assert.equal(C.OPTION_NAMES[2056], 'X-Admin-Protocol');
assert.equal(C.optionName(2), 'Unassigned');
assert.equal(C.optionName(2048), 'Unassigned');
assert.equal(C.optionName(65000), 'Reserved for Experimental Use');
assert.equal(C.optionName(65535), 'Reserved for Experimental Use');
assert.equal(Object.keys(C.CONTENT_FORMATS).length, 22, 'common content formats');
assert.equal(C.CONTENT_FORMATS[0], 'text/plain; charset=utf-8');
assert.equal(C.CONTENT_FORMATS[50], 'application/json');
assert.equal(C.CONTENT_FORMATS[60], 'application/cbor');
assert.equal(C.contentType(271), 'application/dots+cbor');
assert.equal(C.contentType(9999), 'unassigned content format');
assert.equal(Object.keys(C.METHODS).length, 7);
assert.equal(C.METHODS[1], 'GET');
assert.equal(C.METHODS[7], 'iPATCH');
assert.equal(Object.keys(C.RESPONSES).length, 27);
assert.equal(C.RESPONSES[65], 'Created');
assert.equal(C.RESPONSES[69], 'Content');
assert.equal(C.RESPONSES[95], 'Continue');
assert.equal(C.RESPONSES[128], 'Bad Request');
assert.equal(C.RESPONSES[157], 'Too Many Requests');
assert.equal(C.RESPONSES[168], 'Hop Limit Reached');
assert.equal(C.RESPONSES[64], undefined, '2.00 is unassigned');
assert.deepEqual(plain(C.TYPES), {0: 'CON', 1: 'NON', 2: 'ACK', 3: 'RST'});
assert.deepEqual(plain(C.TYPE_NAMES), {0: 'Confirmable', 1: 'Non-confirmable', 2: 'Acknowledgement', 3: 'Reset'});
assert.equal(C.MAX_BYTES, 4096);
assert.equal(C.MAX_OPTIONS, 120);

// Flags: Critical is bit 0, Unsafe bit 1, NoCacheKey is (number & 0x1e) === 0x1c.
const flagsOf = (number) => {
  const value = [3, 4, 16, 35, 39].includes(number) ? [0x61] : [];
  const raw = message(0, 0x45, 1, [[number, value]]);
  return run(raw).options[0].flags;
};
assert.equal(flagsOf(1), 'C', 'If-Match critical, safe');
assert.equal(flagsOf(4), 'E', 'ETag elective, safe');
assert.equal(flagsOf(5), 'C', 'If-None-Match critical, safe');
assert.equal(flagsOf(11), 'C U', 'Uri-Path critical, unsafe');
assert.equal(flagsOf(12), 'E', 'Content-Format elective, safe');
assert.equal(flagsOf(14), 'E U', 'Max-Age elective, unsafe');
assert.equal(flagsOf(16), 'E', 'Hop-Limit elective, safe');
assert.equal(flagsOf(17), 'C', 'Accept critical, safe');
assert.equal(flagsOf(28), 'E N', 'Size2 elective, safe, no-cache-key');
assert.equal(flagsOf(60), 'E N', 'Size1 elective, safe, no-cache-key');
assert.equal(flagsOf(258), 'E U', 'No-Response is unsafe because 258 & 2 is set');

// ---- Header, examples and message-level checks.
const get = run(C.EXAMPLES.get);
assert.equal(get.version, 1);
assert.equal(get.typeName, 'CON');
assert.equal(get.typeLong, 'Confirmable');
assert.equal(get.code, 1);
assert.equal(get.codeText, '0.01');
assert.equal(get.codeName, 'GET');
assert.equal(get.kind, 'request');
assert.equal(get.messageId, 0x3039);
assert.equal(get.messageIdHex, '3039');
assert.equal(get.tokenLength, 0);
assert.equal(get.tokenHex, '');
assert.equal(get.headline, 'GET /temperature');
assert.equal(get.subline, 'CON, message id 0x3039, token empty; 1 option, no payload, 16 bytes');
assert.equal(get.optionCount, 1);
assert.deepEqual(get.optionLines, ['11 Uri-Path (11 bytes, C U): "temperature"']);
assert.equal(get.path, '/temperature');
assert.equal(get.query, '');
assert.deepEqual(get.notes, []);
assert.equal(get.byteLength, 16);
assert.equal(C.EXAMPLES.get, '40 01 30 39 bb 74 65 6d 70 65 72 61 74 75 72 65');

const content = run(C.EXAMPLES.content);
assert.equal(content.typeName, 'ACK');
assert.equal(content.headline, '2.05 Content');
assert.equal(content.codeName, 'Content');
assert.equal(content.tokenHex, 'a1b2');
assert.equal(content.payloadLength, 13);
assert.equal(content.payloadText, '{"temp":22.5}');
assert.equal(content.payloadHex, '7B 22 74 65 6D 70 22 3A 32 32 2E 35 7D');
assert.deepEqual(content.optionLines, ['12 Content-Format (2 bytes, E): 50 application/json']);
assert.deepEqual(content.notes, []);

const block = run(C.EXAMPLES.block);
assert.equal(block.headline, '2.05 Content');
assert.equal(block.payloadText, 'block two');
assert.equal(block.optionLines[0], '23 Block2 (1 bytes, C U): block 1, 64 bytes, last block, byte offset 64');
assert.deepEqual(block.notes, []);

const observe = run(C.EXAMPLES.observe);
assert.equal(observe.typeName, 'NON');
assert.equal(observe.headline, '2.05 Content');
assert.equal(observe.optionCount, 2);
assert.deepEqual(observe.optionLines, [
  '6 Observe (3 bytes, E U): notification sequence 42',
  '12 Content-Format (2 bytes, E): 50 application/json'
]);
assert.equal(observe.payloadText, '22.5');
assert.deepEqual(observe.notes, []);

const ping = run(C.EXAMPLES.ping);
assert.equal(ping.headline, 'Empty (CoAP ping)');
assert.equal(ping.kind, 'empty');
assert.equal(ping.codeName, 'Empty');
assert.equal(ping.subline, 'CON, message id 0x1234, token empty; 0 options, no payload, 4 bytes');
assert.deepEqual(ping.notes, []);

assert.equal(failure(''), 'Paste the hex bytes of a CoAP message, such as 40 01 30 39 bb 74 65 6d 70 65 72 61 74 75 72 65.');
assert.equal(failure('40 01 zz 00'), '"zz" is not a hex byte.');
assert.equal(failure('40 01 0'), '"0" has an odd number of hex digits.');
assert.equal(failure('40 01 00'), 'A CoAP message header is four bytes: version, type and token length, code, and a two-byte message ID; 3 were pasted.');
assert.equal(failure('80 01 00 01'), 'CoAP version 2 is not supported; RFC 7252 defines version 1.');
assert.equal(failure('49 01 00 01'), 'Token length 9 is reserved; a CoAP token is 0 to 8 bytes (RFC 7252 section 3).');
assert.equal(failure('48 01 00 01 aa'), 'The header declares a token of 8 bytes, so the message needs at least 12 bytes; 5 were pasted.');
assert.equal(failure('41 00 12 34'), 'An Empty message has no token, so its token length must be 0; this one is 1.');
assert.equal(failure('40 00 12 34 ff'), 'An Empty message has only the four-byte header, so it cannot carry options or a payload; this one has 1 extra byte.');
assert.equal(failure('40 00 12 34 ff ff'), 'An Empty message has only the four-byte header, so it cannot carry options or a payload; this one has 2 extra bytes.');
assert.equal(failure('40 01 12 34 ff'), 'The payload marker (0xff) at byte 4 is followed by no payload bytes.');
assert.equal(failure('40 01 12 34 f0'), 'Option header byte 0xF0 at byte 4 has delta 15, which is reserved for the payload marker.');
assert.equal(failure('40 01 12 34 0f'), 'Option header byte 0x0F at byte 4 has length 15, which is reserved.');
assert.equal(failure('40 01 12 34 b5 61 62'), 'Option 11 at byte 4 declares 5 bytes of value and only 2 remain.');
assert.equal(failure('40 01 12 34 dd'), 'The option header at byte 4 extends the delta with one byte, but the message ends.');
assert.equal(failure('40 01 12 34 bd'), 'The option header at byte 4 extends the length with one byte, but the message ends.');
assert.equal(failure('40 01 00 01 e0 ff ff'), 'The option number 65804 at byte 4 is above the 16-bit option number range.');
assert.equal(failure('40 01 00 01 51 00'), 'Option 5 (If-None-Match) takes no value, so its length is 0; this one is 1.');
assert.equal(failure('40 01 00 01 49 ' + hexstr(new Array(9).fill(0))), 'Option 4 (ETag) is 1 to 8 bytes; this one is 9.');
assert.equal(failure('40 01 00 01 64 00 00 00 00'), 'Option 6 (Observe) is 0 to 3 bytes; this one is 4.');
assert.equal(failure('40 01 00 01 c3 00 00 00'), 'Option 12 (Content-Format) is 0 to 2 bytes; this one is 3.');
assert.equal(failure('40 01 00 01 d4 0a 00 00 00 00'), 'Option 23 (Block2) is 0 to 3 bytes; this one is 4.');
assert.equal(failure('40 01 00 01 30'), 'Option 3 (Uri-Host) is 1 to 255 bytes; this one is 0.');
assert.equal(failure('40 01 00 01 d2 03 00 10'), 'Option 16 (Hop-Limit) is exactly 1 byte; this one is 2.');
assert.equal(failure('40 01 00 01 d2 f5 00 1a'), 'Option 258 (No-Response) is 0 to 1 byte; this one is 2.');
assert.equal(failure(message(0, 1, 1, [[11, new Array(256).fill(0x61)]])), 'Option 11 (Uri-Path) is 0 to 255 bytes; this one is 256.');
assert.equal(failure(message(0, 1, 1, [[35, new Array(1035).fill(0x61)]])), 'Option 35 (Proxy-Uri) is 1 to 1034 bytes; this one is 1035.');

// ---- Empty message kinds and semantic notes.
assert.equal(run(message(2, 0, 1)).headline, 'Empty (acknowledgement)');
assert.equal(run(message(3, 0, 1)).headline, 'Empty (reset)');
const emptyNon = run(message(1, 0, 1));
assert.equal(emptyNon.headline, 'Empty (NON)');
assert.deepEqual(emptyNon.notes, ['A Non-confirmable message must not be Empty (RFC 7252 section 4.3).']);
const nonEmptyReset = run(message(3, 1, 1));
assert.equal(nonEmptyReset.headline, 'GET /');
assert.deepEqual(nonEmptyReset.notes, ['A Reset message must be Empty (code 0.00); this one carries 0.01.']);
const ackRequest = run(message(2, 1, 1));
assert.deepEqual(ackRequest.notes, ['An Acknowledgement carries a response or is Empty; this one carries a request (0.01).']);
const reservedClass = run(message(0, 96, 1));
assert.equal(reservedClass.kind, 'reserved');
assert.equal(reservedClass.codeText, '3.00');
assert.equal(reservedClass.headline, '3.00 Reserved');
assert.deepEqual(reservedClass.notes, ['Code class 3 is reserved; a recipient rejects a Confirmable message that carries it.']);
const unknownMethod = run(message(0, 8, 1));
assert.equal(unknownMethod.headline, '0.08 /');
assert.equal(unknownMethod.codeName, 'Unassigned method');
assert.deepEqual(unknownMethod.notes, ['Code 0.08 is not an assigned request method.']);
const unknownResponse = run(message(2, 64, 1));
assert.equal(unknownResponse.headline, '2.00 Unassigned');
assert.equal(unknownResponse.codeName, 'Unassigned');
assert.deepEqual(unknownResponse.notes, ['Code 2.00 is not an assigned response code.']);

// ---- Option value decoding.
const ifMatch = run(message(0, 3, 1, [option(1, []), option(11, 'x')]));
assert.deepEqual(ifMatch.optionLines, ['1 If-Match (0 bytes, C): empty (matches any existing representation)', '11 Uri-Path (1 bytes, C U): "x"']);
const etag = run(message(2, 67, 1, [option(4, [0xDE, 0xAD, 0xBE, 0xEF])]));
assert.equal(etag.optionLines[0], '4 ETag (4 bytes, E): ETag DE AD BE EF');
const etagTwice = run(message(0, 1, 1, [option(4, [0xA1]), option(4, [0xB2])]));
assert.deepEqual(etagTwice.notes, [], 'ETag may repeat in a request');
const ifNone = run(message(0, 1, 1, [option(5, []), option(11, 'x')]));
assert.equal(ifNone.optionLines[0], '5 If-None-Match (0 bytes, C): present');
const uri = run(message(0, 1, 1, [option(3, 'sensor.local'), option(7, 5683), option(11, 'temp'), option(17, 50)]));
assert.equal(uri.headline, 'GET /temp');
assert.deepEqual(uri.optionLines, [
  '3 Uri-Host (12 bytes, C U): "sensor.local"',
  '7 Uri-Port (2 bytes, C U): 5683',
  '11 Uri-Path (4 bytes, C U): "temp"',
  '17 Accept (1 bytes, C): 50 application/json'
]);
const query = run(message(0, 1, 1, [option(11, ''), option(15, 'a=1'), option(15, 'b=2')]));
assert.equal(query.headline, 'GET /?a=1&b=2');
assert.equal(query.path, '/');
assert.equal(query.query, 'a=1&b=2');
const created = run(message(2, 65, 1, [option(8, 'new'), option(14, 60), option(20, 'id=7')]));
assert.equal(created.headline, '2.01 Created');
assert.equal(created.location, '/new?id=7');
assert.equal(created.subline, 'ACK, message id 0x0001, token empty; 3 options, no payload, 15 bytes; location /new?id=7');
assert.equal(created.optionLines[1], '14 Max-Age (1 bytes, E U): 1 min (60 s)');
const locationOnly = run(message(2, 69, 1, [option(20, 'x=1')]));
assert.equal(locationOnly.location, '/?x=1');
assert.equal(run(message(2, 69, 1, [option(14, 0)])).optionLines[0], '14 Max-Age (0 bytes, E U): 0 s');
assert.equal(run(message(2, 69, 1, [option(14, 0xFFFFFFFF)])).optionLines[0], '14 Max-Age (4 bytes, E U): 49710 d 6 h 28 min 15 s (4294967295 s)');
assert.equal(run(message(2, 69, 1, [option(12, 9999)])).optionLines[0], '12 Content-Format (2 bytes, E): 9999 unassigned content format');
assert.equal(run(message(2, 69, 1, [option(12, 0)])).optionLines[0], '12 Content-Format (0 bytes, E): 0 text/plain; charset=utf-8');
assert.equal(run(message(2, 69, 1, [option(60, 0)])).optionLines[0], '60 Size1 (0 bytes, E N): 0 bytes');
assert.equal(run(message(2, 69, 1, [option(28, 1024)])).optionLines[0], '28 Size2 (2 bytes, E N): 1024 bytes');
const proxyUri = run(message(0, 1, 1, [option(35, 'http://example.com/x')]));
assert.equal(proxyUri.headline, 'GET /');
assert.equal(proxyUri.optionLines[0], '35 Proxy-Uri (20 bytes, C U): "http://example.com/x"');
assert.equal(run(message(0, 1, 1, [option(39, 'coap')])).optionLines[0], '39 Proxy-Scheme (4 bytes, C U): "coap"');
assert.equal(run(message(0, 1, 1, [option(9, [0xA1, 0xB2])])).optionLines[0], '9 OSCORE (2 bytes, C): A1 B2 (OSCORE, contents not decoded)');
assert.equal(run(message(0, 1, 1, [option(292, [0x01, 0x02])])).optionLines[0], '292 Request-Tag (2 bytes, E): 01 02 (opaque)');
assert.equal(run(message(1, 2, 1, [option(6, 0)])).optionLines[0], '6 Observe (0 bytes, E U): register');
assert.equal(run(message(1, 2, 1, [option(6, 1)])).optionLines[0], '6 Observe (1 bytes, E U): deregister');
const observePost = run(message(0, 2, 1, [option(6, 2)]));
assert.equal(observePost.optionLines[0], '6 Observe (1 bytes, E U): undefined request value 2');
assert.deepEqual(observePost.notes, [
  'Option 6 (Observe) has value 2 in a request; 0 registers and 1 deregisters.',
  'Option 6 (Observe) is defined for GET requests; this request is 0.02.'
]);
const observeError = run(message(2, 132, 1, [option(6, [0])]));
assert.equal(observeError.optionLines[0], '6 Observe (1 bytes, E U): notification sequence 0');
assert.deepEqual(observeError.notes, ['Option 6 (Observe) on a 4.04 response is not expected; notifications use 2.xx codes.']);

const block1 = run(message(0, 3, 1, [option(1, []), option(11, 'x'), option(27, 0)], 'x'));
assert.equal(block1.optionLines[2], '27 Block1 (0 bytes, C U): block 0, 16 bytes, last block, byte offset 0');
const blockMore = run(message(1, 69, 1, [option(23, 14)]));
assert.equal(blockMore.optionLines[0], '23 Block2 (1 bytes, C U): block 0, 1024 bytes, more follows, byte offset 0');
const blockReserved = run(message(2, 69, 1, [option(23, 7)]));
assert.equal(blockReserved.optionLines[0], '23 Block2 (1 bytes, C U): block 0, reserved SZX 7, last block');
assert.deepEqual(blockReserved.notes, ['Option 23 (Block2) sets SZX to 7, which is reserved; a sender must not use it.']);
const blockBigNum = run(message(2, 69, 1, [option(23, 0xFFFFFE)]));
assert.equal(blockBigNum.optionLines[0], '23 Block2 (3 bytes, C U): block 1048575, 1024 bytes, more follows, byte offset 1073740800');
const hop = run(message(0, 1, 1, [option(16, 255)]));
assert.equal(hop.optionLines[0], '16 Hop-Limit (1 bytes, E): 255');
const hopZero = run(message(0, 1, 1, [option(16, [0])]));
assert.deepEqual(hopZero.notes, ['Option 16 (Hop-Limit) has value 0; RFC 8768 requires 1 to 255 and a server rejects 0 with 4.00 Bad Request.']);
for (const [value, expected] of [[0, 'interested in all responses'], [2, 'suppress 2.xx'], [8, 'suppress 4.xx'], [16, 'suppress 5.xx'], [18, 'suppress 2.xx, 5.xx'], [26, 'suppress 2.xx, 4.xx, 5.xx']]) {
  const decoded = run(message(0, 1, 1, [option(258, value)]));
  assert.ok(decoded.optionLines[0].endsWith(': ' + expected), 'No-Response ' + value);
  assert.deepEqual(decoded.notes, [], 'No-Response note ' + value);
}
const noResponseBad = run(message(0, 1, 1, [option(258, 1)]));
assert.equal(noResponseBad.optionLines[0], '258 No-Response (1 bytes, E U): value 1 (no defined class suppressed), undefined bits 0x01');
assert.deepEqual(noResponseBad.notes, ['Option 258 (No-Response) sets undefined bit(s) 0x01; only bit 1 (2.xx), bit 3 (4.xx) and bit 4 (5.xx) are defined by RFC 7967.']);

// Reserved option numbers and duplicates.
const reservedZero = run(message(0, 1, 1, [[0, []]]));
assert.equal(reservedZero.optionLines[0], '0 Reserved (0 bytes, E): no value');
assert.deepEqual(reservedZero.notes, ['Option number 0 is reserved; a first option delta of 0 encodes number 0, which is not a valid option.']);
const reservedLocation = run(message(2, 69, 1, [option(8, 'x'), option(128, [])]));
assert.deepEqual(reservedLocation.notes, ['Option 128 is reserved for Location-* use; a peer that does not support it returns 4.02 Bad Option.']);
const duplicate = run(message(2, 69, 1, [option(12, 0), option(12, 50)]));
assert.deepEqual(duplicate.notes, ['Option 12 (Content-Format) appears more than once, but it is not repeatable.']);
const dotdot = run(message(0, 1, 1, [option(11, '..')]));
assert.deepEqual(dotdot.notes, ['Option 11 (Uri-Path) is ".."; a path segment must not be "." or "..".']);
const unassigned = run(message(0, 1, 1, [option(2, []), option(65000, [])]));
assert.deepEqual(unassigned.optionLines, ['2 Unassigned (0 bytes, E U): no value', '65000 Reserved for Experimental Use (0 bytes, E): no value']);

// ---- UTF-8 string handling and payload preview.
const utf8 = run(message(0, 1, 1, [option(11, 'caf\u00e9')]));
assert.equal(utf8.path, '/caf\u00e9');
assert.equal(utf8.optionLines[0], '11 Uri-Path (5 bytes, C U): "caf\u00e9"');
assert.ok(!/[^\x00-\x7F]/.test(html), 'page source is ASCII');
const badUtf8 = run(message(0, 1, 1, [[11, [0xC0, 0xAF]]]));
assert.equal(badUtf8.optionLines[0], '11 Uri-Path (2 bytes, C U): "\\xC0\\xAF"');
assert.deepEqual(badUtf8.notes, ['Option 11 (Uri-Path) is not valid UTF-8.']);
const binary = run(message(0, 3, 1, [option(12, 60)], [0x00, 0xFF]));
assert.equal(binary.payloadLength, 2);
assert.equal(binary.payloadText, '');
assert.equal(binary.payloadHex, '00 FF');
const longPayload = 'abcd'.repeat(40);
const longDecoded = run(message(1, 69, 1, [], longPayload));
assert.equal(longDecoded.payloadLength, 160);
assert.equal(longDecoded.payloadText, longPayload.slice(0, 120) + '...');
assert.equal(longDecoded.payloadHex.split(' ').length, 33, '32 bytes plus ellipsis');

// ---- Extended delta and length boundaries.
const bigOption = run(message(2, 69, 1, [[2049, new Array(300).fill(0)]]));
assert.equal(bigOption.optionLines[0], '2049 OCF-Accept-Content-Format-Version (300 bytes, C): ' + new Array(24).fill('00').join(' ') + ' ...');
const edge12 = run(message(0, 1, 1, [option(11, '123456789012')]));
assert.equal(edge12.optionLines[0], '11 Uri-Path (12 bytes, C U): "123456789012"');
const edge13 = run(message(0, 1, 1, [option(11, '1234567890123')]));
assert.equal(edge13.optionLines[0], '11 Uri-Path (13 bytes, C U): "1234567890123"');
assert.equal(C.decodeUtf8(Buffer.from('caf\u00e9', 'utf8')).text, 'caf\u00e9');
assert.equal(C.decodeUtf8(Uint8Array.from([0xC0, 0xAF])).valid, false);
assert.equal(C.maxAgeText(0), '0 s');
assert.equal(C.maxAgeText(59), '59 s');
assert.equal(C.maxAgeText(60), '1 min (60 s)');
assert.equal(C.maxAgeText(3660), '1 h 1 min (3660 s)');
assert.equal(C.formatDuration(0), '0 s');
assert.equal(C.formatDuration(90061), '1 d 1 h 1 min 1 s');

// ---- Seeded writer sweep: 250 messages built from fields and checked structurally.
let seed = 20261219;
const random = () => {
  seed = (seed * 1103515245 + 12345) % 2147483648;
  return seed / 2147483648;
};
const randomInt = (limit) => Math.floor(random() * limit);
const randomBytes = (count) => Array.from({ length: count }, () => randomInt(256));
const randomText = (length) => Array.from({ length }, () => String.fromCharCode(97 + randomInt(26))).join('');
const codes = [1, 2, 3, 4, 5, 6, 7, 69, 65, 132, 160];
let swept = 0;
for (let iteration = 0; iteration < 250; iteration += 1) {
  const type = randomInt(4);
  const code = codes[randomInt(codes.length)];
  const mid = randomInt(65536);
  const token = randomBytes(randomInt(9));
  const options = [];
  const expectedOptions = [];
  for (const number of [1, 4, 6, 11, 12, 14, 23, 28, 60, 258]) {
    if (random() > 0.35) continue;
    let value;
    if (number === 11) value = randomText(1 + randomInt(8));
    else if (number === 12) value = toBytes([0, 40, 50, 60, 110, 256][randomInt(6)]);
    else if (number === 14) value = toBytes(randomInt(100000));
    else if (number === 4) value = randomBytes(1 + randomInt(8));
    else if (number === 23) {
      const raw = randomInt(0x7FFFF) * 16 + (randomInt(2) * 8) + randomInt(7);
      value = toBytes(raw);
    }
    else if (number === 6) value = toBytes(randomInt(0x1000000));
    else if (number === 28 || number === 60) value = toBytes(randomInt(100000));
    else if (number === 1) value = randomInt(2) === 0 ? [] : randomBytes(1 + randomInt(8));
    else value = randomInt(2) === 0 ? [] : toBytes([2, 8, 16, 26][randomInt(4)]);
    options.push([number, value]);
    expectedOptions.push([number, value.length]);
  }
  const payload = randomInt(2) === 0 ? null : randomText(1 + randomInt(20));
  const hex = buildMessage(type, code, mid, token, options, payload);
  let decoded;
  try { decoded = run(hex); } catch (error) { assert.fail('sweep threw on iteration ' + iteration + ': ' + error.message + ' for ' + hex); }
  assert.equal(decoded.type, type, 'sweep type ' + iteration);
  assert.equal(decoded.code, code, 'sweep code ' + iteration);
  assert.equal(decoded.messageId, mid, 'sweep mid ' + iteration);
  assert.equal(decoded.tokenHex, token.map((b) => (b < 16 ? '0' : '') + b.toString(16)).join(''), 'sweep token ' + iteration);
  assert.equal(decoded.optionCount, options.length, 'sweep options ' + iteration);
  assert.equal(decoded.payloadLength, payload ? payload.length : 0, 'sweep payload ' + iteration);
  assert.equal(decoded.byteLength, hex.split(' ').length, 'sweep bytes ' + iteration);
  if (payload) assert.equal(decoded.payloadText, payload, 'sweep text ' + iteration);
  if (code >= 64 && code <= 95) assert.equal(decoded.kind, 'response');
  // Check each decoded option number and length against the writer.
  const actualLines = decoded.optionLines;
  assert.equal(actualLines.length, expectedOptions.length, 'sweep line count ' + iteration);
  for (const [index, [number, length]] of expectedOptions.entries()) {
    assert.equal(decoded.options[index].number, number, 'sweep option number ' + iteration + ' ' + index);
    assert.equal(decoded.options[index].length, length, 'sweep option length ' + iteration + ' ' + index);
  }
  swept += 1;
}
assert.equal(swept, 250);
// A separate structural sweep: option summaries round-trip for the supported branches.
let roundTrips = 0;
for (let iteration = 0; iteration < 120; iteration += 1) {
  const secs = randomInt(0xFFFFFFFF);
  const maxAge = run(message(2, 69, 1, [option(14, secs)]));
  assert.equal(maxAge.optionLines[0], '14 Max-Age (' + toBytes(secs).length + ' bytes, E U): ' + C.maxAgeText(secs));
  const seq = randomInt(0x1000000);
  const note = run(message(1, 69, 1, [option(6, seq)]));
  assert.equal(note.optionLines[0], '6 Observe (' + toBytes(seq).length + ' bytes, E U): notification sequence ' + seq);
  const raw = randomInt(0x7FFFF) * 16 + randomInt(8) * 8 + randomInt(7);
  const blockOpt = run(message(1, 69, 1, [option(23, raw)]));
  const szx = raw & 7;
  const num = raw >> 4;
  const more = (raw & 8) !== 0;
  const size = 1 << (szx + 4);
  assert.equal(blockOpt.optionLines[0], '23 Block2 (' + toBytes(raw).length + ' bytes, C U): block ' + num + ', ' + size + ' bytes, ' + (more ? 'more follows' : 'last block') + ', byte offset ' + num * size);
  roundTrips += 3;
}
assert.equal(roundTrips, 360);

// ---- Catalog record, catalog replay and count pins.
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const pageDirs = fs.readdirSync(path.join(root, 'frontend', 'tools'), { withFileTypes: true })
  .filter((entry) => entry.isDirectory()).length;
assert.equal(catalog.tools.filter((tool) => tool.listed !== false).length, pageDirs, 'every listed tool record has a page');
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record missing');
assert.equal(record.name, 'CoAP Message Decoder');
assert.equal(record.category, 'Networking');
assert.equal(record.subcategory, 'Packet analysis');
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.equal(record.listed, true);
assert.equal(record.reviewedAt, null);
assert.equal(record.added, '2026-12-19T20:50:00Z');
assert.ok(record.method.includes('RFC 7252'), 'method names the standard');
assert.ok(record.method.includes('RFC 7641') && record.method.includes('RFC 7959'), 'method names Observe and Block');
assert.ok(record.method.includes('RFC 8768') && record.method.includes('RFC 7967'), 'method names Hop-Limit and No-Response');
assert.ok(record.method.includes('browser'), 'method documents local execution');
assert.ok(record.guidance.length > 200, 'guidance covers the limits');
assert.ok(record.guidance.length < 600, 'guidance stays short enough for the banner');
assert.equal(record.sources.length, 6, 'six sources are cited');
assert.ok(record.sources.every((source) => /^https:\/\//.test(source.url)), 'sources carry fetched URLs');
const kinds = (kind) => record.testCases.filter((testCase) => testCase.kind === kind).length;
assert.equal(record.testCases.length, 71, 'catalog case count');
assert.equal(kinds('golden'), 21, 'twenty-one golden cases');
assert.equal(kinds('boundary'), 26, 'twenty-six boundary cases');
assert.equal(kinds('validation'), 24, 'twenty-four validation cases');

let checked = 0;
for (const testCase of record.testCases) {
  const hex = testCase.input.hex;
  if (testCase.kind === 'validation') {
    assert.equal(failure(hex), testCase.expectedError, testCase.name);
    checked += 1;
    continue;
  }
  const actual = run(hex);
  for (const [key, expected] of Object.entries(testCase.expected)) {
    assert.deepEqual(actual[key], expected, testCase.name + ' ' + key);
    checked += 1;
  }
}
assert.ok(checked > 300, 'the catalog replays hundreds of field expectations');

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
for (const tag of ['networking', 'coap', 'packet-analysis', 'wire-format']) {
  assert.ok(record.tags.includes(tag), 'new tag present: ' + tag);
}
assert.equal(catalog.tools.length, 3101, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2839, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Networking').length, 81, 'Networking count');

// ---- Page contract: shared assets, labelled controls, no storage or network.
const markupIds = [...html.matchAll(/\sid="([^"]+)"/g)].map((match) => match[1]);
assert.equal(new Set(markupIds).size, markupIds.length, 'no duplicate element ids');
const requestedIds = [...html.matchAll(/getElementById\("([^"]+)"\)/g)].map((match) => match[1]);
assert.ok(requestedIds.length >= 10, 'the page looks up its controls');
for (const id of requestedIds) assert.ok(markupIds.includes(id), 'script looks up a missing element id: ' + id);
assert.ok(/<label for="hex">/.test(html), 'the byte field has a label');
assert.ok(/<label for="example">/.test(html), 'the example select has a label');
for (const value of ['get', 'content', 'block', 'observe', 'ping']) {
  assert.ok(html.includes('value="' + value + '"'), 'example option present: ' + value);
}
assert.ok(/<textarea id="hex"/.test(html), 'the bytes are pasted into a textarea');
assert.ok(/aria-live="polite"/.test(html), 'results are announced');
assert.ok(/role="alert"/.test(html), 'errors are announced');
assert.equal((html.match(/<caption>/g) || []).length, 2, 'each table is captioned');
assert.ok(/<th scope="row">/.test(html) && /<th scope="col">/.test(html), 'the tables carry headers');
assert.ok(/\/assets\/style\.css/.test(html), 'shared stylesheet');
assert.ok(/\/assets\/theme-init\.js/.test(html) && /\/assets\/app\.js/.test(html), 'shared scripts');
assert.ok(/<main>/.test(html) && /<h1>/.test(html), 'landmark and heading');
assert.ok(/min-height:44px/.test(html), 'controls keep a touch-sized target');
assert.ok(/focus-visible/.test(html), 'keyboard focus is visible');
assert.ok(/overflow-x:auto/.test(html), 'the options table has a scroll escape');
assert.ok(/pre-wrap/.test(html), 'the pasted bytes wrap instead of clipping');
assert.equal((html.match(/<textarea/g) || []).length, 1, 'one textarea');
assert.ok(!/fetch\s*\(|XMLHttpRequest|localStorage|sessionStorage|indexedDB|sendBeacon|new Function|eval\s*\(/.test(html),
  'no network, storage or dynamic evaluation');
assert.ok(!/https?:\/\//.test(html), 'no external URLs');
assert.ok(!/<img\b|<iframe\b|@import/.test(html), 'no foreign assets');
assert.ok(html.includes('RFC 7252'), 'the method names the standard');
assert.ok(html.includes('Ctrl+Enter'), 'the hint names the keyboard shortcut');
assert.ok(/requestSubmit/.test(html), 'Ctrl+Enter submits the form');
assert.ok(/<\/html>\s*$/.test(html), 'the document closes cleanly');

console.log('coap-message-decoder: all checks passed (' + swept + ' sweep messages, ' + roundTrips + ' round trips, ' + checked + ' catalog fields)');
