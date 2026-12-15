/* SMS PDU decoder: the SMSC and address semi-octets, TP-SCTS and its signed zone,
   the TP-DCS coding groups, septet packing with a user data header, the published
   PDUs, the parser refusals, the catalog replay and the page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'sms-pdu-decoder';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* sms-pdu-core:start */';
const endMarker = '/* sms-pdu-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(core), 'the core stays free of DOM access');
assert.ok(!/fetch\(|XMLHttpRequest|WebSocket|sendBeacon/.test(core), 'the core never leaves the browser');
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = SmsPduCore;', sandbox);
const C = sandbox.module.exports;

const plain = (value) => JSON.parse(JSON.stringify(value));
const run = (pdu) => plain(C.decode(pdu));
const failure = (pdu) => {
  try { run(pdu); } catch (error) { return error.message; }
  return null;
};
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);

// ---- The default alphabet is the 23.038 table, all 128 codes, with its extension escapes.
assert.equal(C.ALPHABET.length, 128, 'the default alphabet holds 128 septets');
assert.equal(C.ALPHABET.charAt(0x00), '@', '0x00 is @');
assert.equal(C.ALPHABET.charAt(0x02), '$', '0x02 is the dollar sign');
assert.equal(C.ALPHABET.charAt(0x24), '\u00a4', '0x24 is the currency sign');
assert.equal(C.ALPHABET.charAt(0x40), '\u00a1', '0x40 is the inverted exclamation mark');
assert.equal(C.ALPHABET.charAt(0x5b), '\u00c4', '0x5B is A-umlaut');
assert.equal(C.ALPHABET.charAt(0x60), '\u00bf', '0x60 is the inverted question mark');
assert.equal(C.ALPHABET.charAt(0x7f), '\u00e0', '0x7F is a-grave');
assert.equal(Object.keys(C.EXTENSION).length, 10, 'ten extension characters');
assert.equal(C.septetsToText([0x1b, 0x65]), '\u20ac', 'escape 0x65 is the euro sign');
assert.equal(C.septetsToText([0x1b, 0x28, 0x41]), '{A', 'escape 0x28 is a brace');
assert.equal(C.septetsToText([0x1b, 0x01]), '\ufffd', 'an unassigned escape is shown as U+FFFD');

// ---- Septet packing: seven bits at a time, the first septet in the low bits.
const pack = (codes) => {
  const bits = [];
  codes.forEach((code) => { for (let bit = 0; bit < 7; bit += 1) bits.push((code >> bit) & 1); });
  while (bits.length % 8) bits.push(0);
  const octets = [];
  for (let index = 0; index < bits.length; index += 8) {
    let value = 0;
    for (let bit = 0; bit < 8; bit += 1) value |= bits[index + bit] << bit;
    octets.push(value);
  }
  return octets;
};
const allCodes = Array.from({ length: 128 }, (_, code) => code);
// The sandbox returns cross-realm arrays, so wrap them before comparing.
assert.deepEqual(Array.from(C.unpackSeptets(pack(allCodes), 128)), allCodes, 'every septet survives a pack and unpack');
assert.deepEqual(Array.from(C.unpackSeptets([0xe8, 0x32, 0x9b, 0xfd, 0x46, 0x97, 0xd9, 0xec, 0x37], 10)),
  [104, 101, 108, 108, 111, 104, 101, 108, 108, 111], 'hellohello packs as the published octets');
assert.equal(C.septetsToText(C.unpackSeptets(pack(allCodes), 128)).length, 127,
  'the escape septet pairs with the next code, so 128 septets give 127 characters');
// A sequence of lengths crosses every bit offset of the packing.
for (let count = 1; count <= 40; count += 1) {
  const codes = Array.from({ length: count }, (_, index) => (index * 37 + count) & 0x7f);
  assert.deepEqual(Array.from(C.unpackSeptets(pack(codes), count)), codes, 'packing survives ' + count + ' septets');
}

// ---- The two published SMS-DELIVER vectors decode exactly as their sources state.
const twit88 = run('07911326040000F0040B911346610089F60000208062917314080CC8F71D14969741F977FD07');
assert.equal(twit88.type, 'SMS-DELIVER', 'type');
assert.equal(twit88.smsc, '+31624000000', 'published Dutch SMSC');
assert.equal(twit88.peer, '+31641600986', 'published sender');
assert.equal(twit88.text, 'How are you?', 'published text');
assert.equal(twit88.scts.local, '2002-08-26 19:37:41', 'published timestamp');
assert.equal(twit88.scts.offset, '+00:00', 'a zero zone reads as +00:00');
assert.equal(twit88.parts, 1, 'one part');

const goSms = run('07911614220991F1040B911605935713F200008140806113912304D7F79B0E');
assert.equal(goSms.smsc, '+61412290191', 'SMSC from the go-sms README');
assert.equal(goSms.peer, '+61503975312', 'sender from the go-sms README');
assert.equal(goSms.text, 'Woot', 'text from the go-sms README');
assert.equal(goSms.scts.local, '2018-04-08 16:31:19', 'timestamp from the go-sms README');
assert.equal(goSms.scts.offset, '+08:00', 'a +32 quarter zone is eight hours');

// ---- The shipped default sample is the published hellohello PDU and decodes on load.
assert.equal(C.DEFAULT_PDU, '07917283010010F5040BC87238880900F10000993092516195800AE8329BFD4697D9EC37');
const sample = run(C.DEFAULT_PDU);
assert.equal(sample.text, 'hellohello', 'the sample text');
assert.equal(sample.peer, '27838890001', 'the sample sender is a subscriber number, so it carries no plus');
assert.equal(sample.peerKind, 'subscriber number', 'the sample type of number');
assert.equal(sample.scts.local, '1999-03-29 15:16:59', 'the sample timestamp');
assert.equal(sample.scts.offset, '+02:00', 'the sample zone');

// ---- Addresses: swapped semi-octets, the plus only for an international number, alphanumeric.
const addressBytes = [0x0b, 0x91, 0x44, 0x77, 0x58, 0x89, 0x00, 0xf1];
const international = C.readAddress(addressBytes, 0, 'TP-OA');
assert.equal(international.text, '+44778598001', 'an international address gains a plus');
assert.equal(international.next, 8, 'the address consumes its length, type and digit octets');
const subscriber = C.readAddress([0x0b, 0x81, 0x44, 0x77, 0x58, 0x89, 0x00, 0xf1], 0, 'TP-OA');
assert.equal(subscriber.text, '44778598001', 'a subscriber number keeps no plus');
const namePacked = pack(Array.from('Bank', (ch) => C.ALPHABET.indexOf(ch)));
const named = C.readAddress([7, 0xd0].concat(namePacked), 0, 'TP-OA');
assert.equal(named.text, 'Bank', 'an alphanumeric address decodes as 7-bit text');
assert.equal(named.kind, 'alphanumeric', 'the type of number is reported');
const odd = C.readAddress([3, 0x91, 0x21, 0xf3], 0, 'TP-OA');
assert.equal(odd.text, '+123', 'an odd digit count stops before the F filler');

// ---- The service-centre timestamp: the year pivot, both signs and the quarter-hour zone.
const stamp = (octets) => C.readTimestamp(octets, 0, 'TP-SCTS', []).text;
assert.equal(C.readTimestamp([0x99, 0x30, 0x92, 0x51, 0x61, 0x95, 0x80], 0, 'TP-SCTS', []).local,
  '1999-03-29 15:16:59', 'a 99 year is 1999');
assert.equal(C.readTimestamp([0x42, 0x70, 0x40, 0x32, 0x50, 0x14, 0x23], 0, 'TP-SCTS', []).offset,
  '+08:00', '32 quarters are eight hours east');
assert.equal(C.readTimestamp([0x42, 0x70, 0x40, 0x32, 0x50, 0x14, 0x2b], 0, 'TP-SCTS', []).offset,
  '-08:00', 'the sign bit makes it eight hours west');
assert.equal(C.readTimestamp([0x09, 0x01, 0x01, 0x00, 0x00, 0x00, 0x00], 0, 'TP-SCTS', []).year,
  1990, 'a 90 year stays in the twentieth century');
assert.equal(C.readTimestamp([0x98, 0x01, 0x01, 0x00, 0x00, 0x00, 0x00], 0, 'TP-SCTS', []).year,
  2089, 'an 89 year is 2089');
assert.equal(stamp([0x42, 0x70, 0x40, 0x32, 0x50, 0x14, 0x0a]), '2024-07-04 23:05:41 UTC-05:00', 'a negative zone prints');
const oddZone = C.readTimestamp([0x42, 0x70, 0x40, 0x32, 0x50, 0x14, 0x7f], 0, 'TP-SCTS', []);
assert.equal(oddZone.offset, '-19:15', 'a sign bit with 77 quarters reads as nineteen hours fifteen minutes west');
const warned = [];
C.readTimestamp([0x42, 0x2a, 0x40, 0x32, 0x50, 0x14, 0x00], 0, 'TP-SCTS', warned);
assert.equal(warned.length, 1, 'a non-decimal month digit is reported once');
assert.ok(/reads it as 0/.test(warned[0]), '23.040 9.2.3.11 makes a non-integer digit zero');

// ---- TP-DCS: every octet resolves to one of the three alphabets and a class where it has one.
const names = new Set();
for (let octet = 0; octet < 256; octet += 1) {
  const dcs = C.readDcs(octet);
  assert.ok(dcs.alphabet === 0 || dcs.alphabet === 1 || dcs.alphabet === 2, 'alphabet for 0x' + octet.toString(16));
  assert.equal(typeof dcs.label, 'string', 'label for 0x' + octet.toString(16));
  names.add(dcs.alphabet);
}
assert.equal(names.size, 3, 'all three alphabets are reachable');
assert.equal(C.readDcs(0x00).alphabet, 0, '0x00 is the 7-bit default alphabet');
assert.equal(C.readDcs(0x04).alphabet, 1, '0x04 is 8-bit data');
assert.equal(C.readDcs(0x08).alphabet, 2, '0x08 is UCS-2');
assert.equal(C.readDcs(0x10).klass, 0, '0x10 carries class 0');
assert.equal(C.readDcs(0x11).klass, 1, '0x11 carries class 1');
assert.equal(C.readDcs(0x20).compressed, true, '0x20 marks compressed text');
assert.equal(C.readDcs(0x20).alphabet, 0, 'a compressed 0x20 is still 7-bit');
assert.equal(C.readDcs(0xf0).alphabet, 0, '0xF0 is 7-bit with a class');
assert.equal(C.readDcs(0xf4).alphabet, 1, '0xF4 is 8-bit with a class');
assert.equal(C.readDcs(0xd8).mwi.sense, true, '0xD8 sets the message-waiting indication active');
assert.equal(C.readDcs(0xd0).mwi.sense, false, '0xD0 leaves it inactive');
assert.equal(C.readDcs(0xe0).alphabet, 2, '0xE0 is a UCS-2 message-waiting group');
assert.equal(C.readDcs(0x0c).reserved, true, 'the reserved charset bits are flagged');
assert.equal(C.readDcs(0x0c).alphabet, 0, 'a reserved coding falls back to 7-bit as 23.038 says');

// ---- A concatenated 7-bit message: the five-octet header costs seven septets, not five.
const header = [0x05, 0x00, 0x03, 0xa7, 0x02, 0x01];
const codes = [];
const headerBits = [];
header.forEach((octet) => { for (let bit = 0; bit < 8; bit += 1) headerBits.push((octet >> bit) & 1); });
while (headerBits.length % 7) headerBits.push(0);
for (let bit = 0; bit < headerBits.length; bit += 7) {
  codes.push(headerBits.slice(bit, bit + 7).reduce((sum, value, offset) => sum | (value << offset), 0));
}
assert.equal(codes.length, 7, 'a six-octet header boundary lands on seven septets');
Array.from('Hi there', (ch) => C.ALPHABET.indexOf(ch)).forEach((code) => codes.push(code));
const concatenated = [0x00, 0x44, 0x0b, 0x91, 0x44, 0x77, 0x58, 0x89, 0x00, 0xf1, 0x00, 0x00,
  0x21, 0x30, 0x81, 0x51, 0x61, 0x95, 0x80, codes.length].concat(pack(codes));
const parts = run(C.hexBytes(concatenated).replace(/ /g, ''));
assert.equal(parts.text, 'Hi there', 'the header septets are dropped, not printed');
assert.equal(parts.concat.reference, 167, 'the eight-bit reference');
assert.equal(parts.concat.total, 2, 'the part total');
assert.equal(parts.concat.part, 1, 'the part number');
assert.equal(parts.parts, 2, 'the message says how many parts it has');
assert.equal(parts.header.ies.length, 1, 'one header element');
assert.equal(parts.header.ies[0].iei, '0x00', 'the element identifier is shown');

// ---- A UCS-2 submit with no validity period: TP-UDL counts octets, not characters.
const text16 = Array.from('Héllo', (ch) => ch.charCodeAt(0));
const payload = [];
text16.forEach((unit) => payload.push(unit >> 8, unit & 0xff));
const submit = [0x00, 0x01, 0x2a, 0x0b, 0x91, 0x44, 0x77, 0x58, 0x89, 0x00, 0xf1, 0x00, 0x08,
  payload.length].concat(payload);
const sent = run(C.hexBytes(submit).replace(/ /g, ''));
assert.equal(sent.type, 'SMS-SUBMIT', 'the submit type');
assert.equal(sent.text, 'Héllo', 'UCS-2 is read big-endian');
assert.equal(sent.udl, 10, 'TP-UDL counts the ten octets');
assert.equal(sent.validityFormat, 'not present', 'no validity period');
assert.equal(sent.peerLabel, 'Recipient', 'a submit names its recipient');

// ---- Refusals name the field that ran out.
assert.equal(failure(''), 'Paste the hex octets of an SMS PDU first.');
assert.equal(failure('0'), 'The PDU has 1 hex digits, an odd number, so it does not split into whole octets.');
assert.equal(failure('zz'), '"z" is not a hex digit, so the PDU does not read as octets.');
assert.equal(failure('07'), 'A PDU needs at least the SMSC length octet and the first octet of the TPDU; 1 arrived.');
assert.equal(failure('000343'), 'TP-MTI 3 is reserved, so this PDU is not an SMS-DELIVER, SMS-SUBMIT or SMS-STATUS-REPORT.');
assert.match(failure('00040B914477588900F10000512291516195800AE8329BFD'), /^The PDU ends inside the TP-UD: 9 octets are needed and 4 remain\.$/);
assert.match(failure('00440B914477588900F10000512291516195801A0700030102'), /^The user data header says it is 7 octets long but only 4 follow it\.$/);
assert.match(failure('00040B914477588900F10000512291516195800AE832'), /^The PDU ends inside the TP-UD: 9 octets are needed and 2 remain\.$/);
// An address longer than the twelve octets the format allows.
assert.match(failure('001501914477588900F1000051229151619580'), /past the twelve-octet address/);
// UCS-2 with an odd number of octets.
assert.match(failure('00040891 447758 8900F100 0051229151619580 03 0041FF'), /odd number|ends inside/);

// ---- Trailing octets are reported, not silently swallowed.
const trailing = run('07917283010010F5040BC87238880900F10000993092516195800AE8329BFD4697D9EC37FF');
assert.ok(trailing.notes.some((note) => /follow the end of the TPDU/.test(note)), 'a trailing octet is named');

// ---- The catalog record: one record, Encoding, low risk, two verified sources.
assert.ok(record, 'catalog record missing');
assert.equal(catalog.tools.filter((tool) => tool.slug === slug).length, 1, 'the slug is unique once');
assert.equal(record.name, 'SMS PDU Decoder');
assert.equal(record.category, 'Encoding');
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.equal(record.listed, true);
assert.ok(record.description.length > 80, 'the description explains the tool');
assert.ok(/23\.040/.test(record.method) && /23\.038/.test(record.method), 'the method cites the specifications');
assert.equal(record.sources.length, 2, 'two sources');
record.sources.forEach((source) => {
  assert.match(source.url, /^https:\/\//, 'sources are absolute https links');
  assert.ok(source.title.length > 40, 'the title names the document and the parts used');
});
assert.equal(record.testCases.length, 16, 'the record carries sixteen cases');

// ---- Every catalog case replays against the core.
const fields = {
  type: (result) => result.type,
  smsc: (result) => result.smsc,
  peer: (result) => result.peer,
  peerKind: (result) => result.peerKind,
  text: (result) => result.text,
  alphabet: (result) => result.alphabet,
  scts: (result) => result.scts && result.scts.local,
  offset: (result) => result.scts && result.scts.offset,
  parts: (result) => result.parts,
  part: (result) => result.concat && result.concat.part,
  reference: (result) => result.concat && result.concat.reference,
  headerCount: (result) => (result.header ? result.header.ies.length : 0),
  status: (result) => result.status,
  statusText: (result) => result.statusText,
  klass: (result) => result.klass,
  validity: (result) => result.validityFormat,
  smscDefault: (result) => result.smscDefault,
  discharge: (result) => result.discharge && result.discharge.local,
};
record.testCases.forEach((testCase) => {
  if (testCase.expectedError) {
    assert.equal(failure(testCase.input.pdu), testCase.expectedError, testCase.name);
    return;
  }
  const result = run(testCase.input.pdu);
  Object.keys(testCase.expected).forEach((key) => {
    assert.ok(fields[key], 'unknown expected field ' + key);
    assert.deepEqual(fields[key](result), testCase.expected[key], testCase.name + ' - ' + key);
  });
});

// ---- The page contract: one self-contained page, the shared shell, no remote assets.
assert.match(html, /<title>SMS PDU Decoder &mdash; Virtual Tools<\/title>/, 'the title');
assert.match(html, /<meta name="description" content="Decode a GSM SMS PDU/, 'the description meta');
assert.match(html, /<div id="site-header"><\/div>/, 'the shared header');
assert.match(html, /<script src="\/assets\/app\.js"><\/script>/, 'the shared shell script');
assert.match(html, /<link rel="stylesheet" href="\/assets\/style\.css">/, 'the shared stylesheet');
assert.match(html, /<label for="pdu">/, 'the field is labelled');
assert.ok(!/https?:\/\//.test(html.replace(/https:\/\/www\.[a-z0-9.]+\/[^\s"']*/g, '')), 'no remote asset in the page');
assert.ok(!/<script src="(?!\/assets\/)/.test(html), 'only local scripts');
assert.match(html, /id="err" role="alert"/, 'the error line is announced');
assert.match(html, /id="out" aria-live="polite"/, 'the result panel is announced');
assert.match(html, /@media \(max-width:560px\)/, 'a small-screen rule');
assert.match(html, /\.summary\{grid-template-columns:minmax\(0,42%\) minmax\(0,1fr\)/, 'the summary stacks at 320 px');
console.log('sms-pdu-decoder: ' + record.testCases.length + ' catalog cases and the core invariants pass');
