/* DHCPv6 message decoder: the RFC 9915 client/server and relay layouts, the
   option formats for DUIDs, IA_NA, IA_PD, status codes and domain lists, the
   IANA registry tables, an independent writer and reader sweep, the catalog
   replay and the page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'dhcpv6-message-decoder';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* dhcpv6-core:start */';
const endMarker = '/* dhcpv6-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(core), 'the core stays free of DOM access');
const sandbox = { module: {}, Date };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = DHCPv6Core;', sandbox);
const C = sandbox.module.exports;

const plain = (value) => JSON.parse(JSON.stringify(value));
const run = (hex) => plain(C.decode(hex));
const failure = (hex) => {
  try { run(hex); } catch (error) { return error.message; }
  return null;
};
const hexstr = (bytes) => Array.from(bytes).map((byte) => (byte < 16 ? '0' : '') + byte.toString(16)).join(' ');
const pack16 = (value) => [(value >> 8) & 0xFF, value & 0xFF];
const pack32 = (value) => [(value >>> 24) & 0xFF, (value >>> 16) & 0xFF, (value >>> 8) & 0xFF, value & 0xFF];
const option = (code, payload = []) => [...pack16(code), ...pack16(payload.length), ...payload];
const message = (type, xid, options = []) => [type, ...xid, ...options.flat()];
const relayMessage = (type, hops, link, peer, options = []) => [type, hops, ...link, ...peer, ...options.flat()];
const addr = (text) => {
  const groups = [];
  const [head, tail] = text.split('::');
  const left = head ? head.split(':') : [];
  const right = tail !== undefined && tail ? tail.split(':') : [];
  const fill = 8 - left.length - right.length;
  left.forEach((group) => groups.push(parseInt(group, 16)));
  for (let index = 0; index < fill; index += 1) groups.push(0);
  right.forEach((group) => groups.push(parseInt(group, 16)));
  return groups.flatMap((group) => pack16(group));
};

// ---- An independent IPv6 formatter (RFC 5952): string surgery, not bit maths.
function formatRef(bytes, from) {
  const words = [];
  for (let index = 0; index < 8; index += 1) {
    words.push(((bytes[from + index * 2] << 8) | bytes[from + index * 2 + 1]).toString(16));
  }
  let bestAt = -1;
  let bestLength = 0;
  words.forEach((word, index) => {
    if (word !== '0') return;
    let length = 0;
    while (index + length < 8 && words[index + length] === '0') length += 1;
    if (length > bestLength) { bestLength = length; bestAt = index; }
  });
  if (bestLength < 2) return words.join(':');
  const head = words.slice(0, bestAt).join(':');
  const tail = words.slice(bestAt + bestLength).join(':');
  return `${head}::${tail}`;
}

// ---- Constants and the registry tables the page prints.
assert.equal(C.HOP_COUNT_LIMIT, 8, 'the relay hop count limit');
assert.equal(C.MAX_OPTIONS, 240, 'the option budget');
assert.equal(C.MAX_NESTING, 8, 'the relay nesting cap');
assert.equal(C.INFINITY, 0xFFFFFFFF, 'infinity is 2^32 - 1');
assert.equal(Object.keys(C.MSG_TYPES).length, 37, 'thirty-seven assigned message types');
assert.equal(C.MSG_TYPES[1], 'SOLICIT');
assert.equal(C.MSG_TYPES[7], 'REPLY');
assert.equal(C.MSG_TYPES[11], 'INFORMATION-REQUEST');
assert.equal(C.MSG_TYPES[12], 'RELAY-FORW');
assert.equal(C.MSG_TYPES[13], 'RELAY-REPL');
assert.equal(C.MSG_TYPES[23], 'STARTTLS');
assert.equal(C.MSG_TYPES[37], 'ADDR-REG-REPLY');
assert.equal(C.MSG_TYPES[38], undefined, '38 is unassigned');
assert.equal(Object.keys(C.OPTION_NAMES).length, 148, 'every registered option name');
for (const [code, name] of [[1, 'OPTION_CLIENTID'], [2, 'OPTION_SERVERID'], [3, 'OPTION_IA_NA'], [4, 'OPTION_IA_TA'],
  [5, 'OPTION_IAADDR'], [6, 'OPTION_ORO'], [9, 'OPTION_RELAY_MSG'], [13, 'OPTION_STATUS_CODE'],
  [23, 'OPTION_DNS_SERVERS'], [24, 'OPTION_DOMAIN_LIST'], [25, 'OPTION_IA_PD'], [26, 'OPTION_IAPREFIX'],
  [39, 'OPTION_CLIENT_FQDN'], [82, 'OPTION_SOL_MAX_RT'], [150, 'OPTION_IALOCATOR']]) {
  assert.equal(C.OPTION_NAMES[code], name, `option ${code} name`);
}
assert.equal(C.OPTION_NAMES[151], undefined, 'the registry leaves 151 to 65535 unassigned');
assert.equal(C.optionName(151), 'Unassigned');
assert.equal(C.optionName(900), 'Unassigned (152-65535)');
assert.equal(Object.keys(C.STATUS_NAMES).length, 24, 'twenty-four status codes');
assert.equal(C.STATUS_NAMES[0], 'Success');
assert.equal(C.STATUS_NAMES[6], 'NoPrefixAvail');
assert.equal(C.STATUS_NAMES[23], 'NoSRv6LocatorAvail');
assert.deepEqual(plain(C.DUID_TYPES), {1: 'DUID-LLT', 2: 'DUID-EN', 3: 'DUID-LL', 4: 'DUID-UUID'});
assert.equal(plain(C.ORO_FORBIDDEN).length, 20, 'twenty codes the ORO must not name');
assert.deepEqual(plain(C.ORO_FORBIDDEN), plain(C.ORO_FORBIDDEN).sort((a, b) => a - b), 'the forbidden list is ordered');
assert.equal(new Set(C.ORO_FORBIDDEN).size, 20, 'no repeats in the forbidden list');
for (const code of [1, 3, 5, 9, 13, 25, 26]) assert.ok(C.ORO_FORBIDDEN.includes(code), `ORO forbids ${code}`);
assert.ok(!C.ORO_FORBIDDEN.includes(17), 'vendor-specific information is optional, not forbidden');
assert.ok(!C.ORO_FORBIDDEN.includes(23), 'DNS servers may be requested');

// ---- Address formatting.
const ipv6 = (text) => C.formatIPv6(addr(text), 0);
assert.equal(ipv6('::'), '::');
assert.equal(ipv6('::1'), '::1');
assert.equal(ipv6('2001:db8::1'), '2001:db8::1');
assert.equal(ipv6('2001:db8:1::'), '2001:db8:1::');
assert.equal(ipv6('2001:db8:0:0:1:0:0:1'), '2001:db8::1:0:0:1', 'the longest run wins');
assert.equal(ipv6('2001:db8:0:1:0:1:0:1'), '2001:db8:0:1:0:1:0:1', 'no run of two compresses');
assert.equal(ipv6('fe80::200:ff:fe00:1'), 'fe80::200:ff:fe00:1');
assert.equal(ipv6('ffff:ffff:ffff:ffff:ffff:ffff:ffff:ffff'), 'ffff:ffff:ffff:ffff:ffff:ffff:ffff:ffff');
assert.equal(C.formatIPv6(addr('2001:db8::7'), 0), formatRef(addr('2001:db8::7'), 0), 'matches the reference');

// ---- Durations and the elapsed-time field.
assert.equal(C.formatDuration(0), '0 s');
assert.equal(C.formatDuration(59), '59 s');
assert.equal(C.formatDuration(60), '1 min');
assert.equal(C.formatDuration(3600), '1 h');
assert.equal(C.formatDuration(3660), '1 h 1 min');
assert.equal(C.formatDuration(86400), '1 d');
assert.equal(C.formatDuration(90061), '1 d 1 h 1 min 1 s');
assert.equal(C.formatDuration(0xFFFFFFFF), 'infinity');
assert.equal(C.formatElapsed(0), '0.00 s');
assert.equal(C.formatElapsed(5), '0.05 s');
assert.equal(C.formatElapsed(350), '3.50 s');
assert.equal(C.formatElapsed(0xFFFF), '655.35 s (the field\'s cap)');

// ---- DUID types.
const llt = [0, 1, 0, 1, 0x27, 0x94, 0xE9, 0x00, 0xAA, 0xBB, 0xCC, 0x00, 0x11, 0x22];
const lltDuid = plain(C.decodeDuid(llt, 0, llt.length));
assert.equal(lltDuid.type, 1);
assert.equal(lltDuid.typeName, 'DUID-LLT');
assert.equal(lltDuid.hardwareType, 1);
assert.equal(lltDuid.hardwareName, 'Ethernet');
assert.equal(lltDuid.time, 664070400);
assert.equal(lltDuid.timeText, '2021-01-16 00:00:00 UTC');
assert.equal(lltDuid.linkLayerAddress, 'aa:bb:cc:00:11:22');
assert.equal(lltDuid.summary,
  'DUID-LLT, hardware type 1 (Ethernet), created 2021-01-16 00:00:00 UTC, link-layer address AA:BB:CC:00:11:22');
const en = [0, 2, 0, 0, 0x7E, 0xD9, 0x01, 0x02, 0x03, 0x04];
assert.equal(plain(C.decodeDuid(en, 0, en.length)).summary, 'DUID-EN, enterprise number 32473, identifier 01 02 03 04');
const ll = [0, 3, 0, 1, 0xA4, 0x5E, 0x60, 1, 2, 3];
const llDuid = plain(C.decodeDuid(ll, 0, ll.length));
assert.equal(llDuid.summary, 'DUID-LL, hardware type 1 (Ethernet), link-layer address A4:5E:60:01:02:03');
const uuidBytes = [0, 4, 0x00, 0x11, 0x22, 0x33, 0x44, 0x55, 0x66, 0x77, 0x88, 0x99, 0xAA, 0xBB, 0xCC, 0xDD, 0xEE, 0xFF];
assert.equal(plain(C.decodeDuid(uuidBytes, 0, uuidBytes.length)).summary,
  'DUID-UUID 00112233-4455-6677-8899-aabbccddeeff');
assert.match(plain(C.decodeDuid([0, 9, 0xAA, 0xBB], 0, 4)).summary, /^DUID of unassigned type 9, 2 octets of identifier AA BB$/);
assert.equal(failure(''), 'Paste the hex bytes of a DHCPv6 message, such as 01 0a 1b 2c 00 01 00 0e.');
assert.equal(failure('01 0a 1b zz'), '"zz" is not a hex byte.');
assert.equal(failure('01 0a 1b 2c 00 0'), '"0" has an odd number of hex digits.');

// ---- The default SOLICIT, every field spelled out.
const solicit = run(C.EXAMPLES.solicit);
assert.equal(solicit.type, 1);
assert.equal(solicit.typeName, 'SOLICIT');
assert.equal(solicit.kind, 'client');
assert.equal(solicit.transactionId, '0a1b2c');
assert.equal(solicit.byteLength, 105);
assert.equal(solicit.optionCount, 6);
assert.deepEqual(solicit.chain, ['SOLICIT']);
assert.equal(solicit.headline, 'SOLICIT');
assert.equal(solicit.subline, 'transaction id 0a1b2c; 6 options, 105 bytes; 1 lease');
assert.deepEqual(solicit.notes, []);
assert.deepEqual(solicit.addresses, [{kind: 'address', value: '2001:db8:1::100/128', iaid: null,
  container: 'OPTION_IA_NA 1', preferred: 0, valid: 0}]);
assert.deepEqual(solicit.rows.map((row) => [row.depth, row.code, row.length]),
  [[1, 1, 14], [1, 8, 2], [1, 6, 6], [1, 3, 40], [2, 5, 24], [1, 39, 19]]);
assert.equal(solicit.rows[0].summary,
  'DUID-LLT, hardware type 1 (Ethernet), created 2021-01-16 00:00:00 UTC, link-layer address AA:BB:CC:00:11:22');
assert.equal(solicit.rows[1].summary, '0.00 s');
assert.equal(solicit.rows[2].summary, '23 OPTION_DNS_SERVERS, 24 OPTION_DOMAIN_LIST, 39 OPTION_CLIENT_FQDN');
assert.equal(solicit.rows[3].summary, 'IAID 1, T1 0 s, T2 0 s, 1 nested option');
assert.equal(solicit.rows[4].summary, '2001:db8:1::100/128, preferred 0 s, valid 0 s');
assert.equal(solicit.rows[5].summary, 'flags S, name host.example.com');

// ---- The ADVERTISE: leases, address lists, a search list and a time option.
const advertise = run(C.EXAMPLES.advertise);
assert.equal(advertise.typeName, 'ADVERTISE');
assert.equal(advertise.optionCount, 11);
assert.deepEqual(advertise.addresses.map((entry) => entry.value), ['2001:db8:1::100/128', '2001:db8:1200::/56']);
assert.equal(advertise.rows[3].summary, 'IAID 1, T1 30 min, T2 48 min, 1 nested option');
assert.equal(advertise.rows[5].summary, 'IAID 2, T1 30 min, T2 48 min, 1 nested option');
assert.equal(advertise.rows[7].summary, '2001:db8:1::53, 2001:db8:2::53');
assert.equal(advertise.rows[8].summary, 'example.com, corp.example.net');
assert.equal(advertise.rows[9].summary, '1 d (86400 s)');
assert.deepEqual(advertise.notes, []);

// ---- The relay chain: three levels, a hop count and an interface id.
const relayed = run(C.EXAMPLES.relay);
assert.equal(relayed.typeName, 'RELAY-FORW');
assert.equal(relayed.kind, 'relay');
assert.equal(relayed.transactionId, '');
assert.equal(relayed.hopCount, 0);
assert.equal(relayed.linkAddress, '2001:db8:1::1');
assert.equal(relayed.peerAddress, 'fe80::200:ff:fe00:1');
assert.deepEqual(relayed.chain, ['RELAY-FORW', 'RELAY-FORW', 'SOLICIT']);
assert.equal(relayed.optionCount, 9);
assert.deepEqual(relayed.notes, []);
assert.deepEqual(relayed.rows.map((row) => [row.depth, row.code]),
  [[1, 18], [1, 9], [2, 9], [3, 1], [3, 8], [3, 6], [3, 3], [4, 5], [3, 39]]);
assert.equal(relayed.rows[0].summary, '"ge-0/0/1.100"');
assert.equal(relayed.rows[1].summary, 'carries RELAY-FORW with 1 option');
assert.equal(relayed.rows[2].summary, 'carries SOLICIT with 5 options');

// ---- Status codes, forbidden ORO codes and the lifetime rules.
const status = run(hexstr(message(7, [0, 0, 1], [
  option(13, [...pack16(6), ...Buffer.from('no prefixes available', 'ascii')]),
])));
assert.equal(status.rows[0].summary, '6 NoPrefixAvail: "no prefixes available"');
assert.deepEqual(status.notes, []);
const zeroStatus = run(hexstr(message(7, [0, 0, 1], [option(13, [...pack16(0), ...Buffer.from('ok', 'ascii')])])));
assert.equal(zeroStatus.rows[0].summary, '0 Success: "ok"');

const t1Above = run(hexstr(message(3, [0, 0x11, 0x22], [option(3, [...pack32(7), ...pack32(7200), ...pack32(3600)])])));
assert.equal(t1Above.notes.length, 1);
assert.match(t1Above.notes[0], /has T1 2 h above T2 1 h; a client discards that identity association/);
const t1Zero = run(hexstr(message(3, [0, 0x11, 0x22], [option(3, [...pack32(7), ...pack32(0), ...pack32(0)])])));
assert.deepEqual(t1Zero.notes, [], 'zero timers are the client default and are not flagged');

const preferredHigh = run(hexstr(message(7, [0, 0, 2], [
  option(3, [...pack32(1), ...pack32(0), ...pack32(0), ...option(5, [...addr('2001:db8::5'), ...pack32(7200), ...pack32(3600)])]),
])));
assert.match(preferredHigh.notes[0], /has a preferred lifetime above its valid lifetime/);

const forbiddenOro = run(hexstr(message(1, [0, 0, 3], [option(6, [...pack16(23), ...pack16(13)])])));
assert.equal(forbiddenOro.notes.length, 1);
assert.match(forbiddenOro.notes[0], /asks for option 13 \(OPTION_STATUS_CODE\), which the specification forbids in an ORO/);

// ---- Relay notes: the hop limit, a missing Relay Message and a doubled one.
const hopEight = relayMessage(12, 8, addr('2001:db8::1'), addr('fe80::1'),
  [option(9, message(1, [0, 0, 9], []))]);
const hopNotes = run(hexstr(hopEight)).notes;
assert.equal(hopNotes.length, 1);
assert.match(hopNotes[0], /hop count is 8, at the limit of 8/);
const emptyRelay = run(hexstr(relayMessage(12, 0, addr('2001:db8::1'), addr('fe80::1'), [])));
assert.equal(emptyRelay.notes.length, 1);
assert.match(emptyRelay.notes[0], /carries no Relay Message option/);
const doubleRelay = run(hexstr(relayMessage(12, 1, addr('2001:db8::1'), addr('fe80::1'),
  [option(9, message(1, [0, 0, 9], [])), option(9, message(7, [0, 0, 9], []))])));
assert.equal(doubleRelay.notes.length, 1);
assert.match(doubleRelay.notes[0], /carries 2 Relay Message options/);

// ---- Obsolete options and a reconfigure type outside its three values.
const obsolete = run(hexstr(message(7, [0, 0, 4], [
  option(4, [...pack32(1)]),
  option(12, addr('2001:db8::99')),
])));
assert.equal(obsolete.notes.length, 2);
assert.match(obsolete.notes[0], /Option 4 \(IA_TA\) is obsoleted by RFC 9915/);
assert.match(obsolete.notes[1], /Option 12 \(UNICAST\) is obsoleted by RFC 9915/);
const badReconf = run(hexstr(message(10, [0, 0, 5], [option(19, [7])])));
assert.equal(badReconf.notes.length, 1);
assert.match(badReconf.notes[0], /only RENEW, REBIND and INFORMATION-REQUEST are allowed/);
assert.equal(badReconf.rows[0].summary, '7 not a reconfigure message type');

// ---- Refusals carry the page's own wording.
assert.equal(failure('01 0a 1b'),
  'A client/server message header is four octets: the type and the three-octet transaction id; 3 were pasted.');
assert.equal(failure('0c 00 20 01'),
  'A relay message header is 34 octets: the type, the hop count, the link-address and the peer-address; 4 were pasted.');
assert.equal(failure('01 0a 1b 2c 00 17 00 20 20 01'),
  'Option 23 at byte 0 of SOLICIT declares 32 octets of data and 2 remain.');
assert.equal(failure(hexstr(message(1, [0, 0, 7], [option(3, new Array(8).fill(0))]))),
  'Option 3 (OPTION_IA_NA) is an identity association with an IAID and two timers, so it needs at least 12 octets; this one is 8.');
assert.equal(failure(hexstr(message(1, [0, 0, 7], [option(3, [...pack32(1), ...pack32(0), ...pack32(0),
  ...option(5, new Array(12).fill(0))])]))),
  'Option 5 (OPTION_IAADDR) is an address, a preferred lifetime and a valid lifetime, so it needs at least 24 octets; this one is 12.');
assert.equal(failure(hexstr(message(1, [0, 0, 7], [option(25, [...pack32(1), ...pack32(0), ...pack32(0),
  ...option(26, [...pack32(0), ...pack32(0), 129, ...addr('::')])])]))),
  'The IA Prefix option declares a prefix length of 129; a prefix is at most 128 bits.');
assert.equal(failure(hexstr(message(1, [0, 0, 7], [option(24, [0xC0, 0x00, 0x00])]))),
  'The domain name at byte 8 of the message uses a compression pointer, which RFC 9915 forbids in DHCPv6 domain names.');
assert.equal(failure('00 00 00 01'), 'Message type 0 is reserved, so the first octet of a DHCPv6 message is never 0.');
assert.match(failure('18 00 00 01'), /Message type 24 is a server-to-server message/);
assert.equal(failure(hexstr(message(1, [0, 0, 7], [option(6, [0x00, 0x17, 0x00])]))),
  'The Option Request option lists two-octet codes, so its length must be even; this one is 3.');
assert.equal(failure(hexstr(message(1, [0, 0, 7], [option(1, [0, 1, 0, 1, 0x27, 0x94, 0xE9, 0x00])]))),
  'A DUID-LLT carries a two-octet hardware type, a four-octet time and at least a one-octet link-layer address, so it needs seven octets after the type code; this one has 6.');
assert.equal(failure(hexstr(message(1, [0, 0, 7], [option(1, [0, 4, 0, 0])]))),
  'A DUID-UUID is a two-octet type code and sixteen octets of UUID, so it is exactly 18 octets; this one is 4.');
assert.equal(failure(hexstr(message(1, [0, 0, 7], [option(14, [0])]))),
  'The Rapid Commit option carries no data, so its length is 0; this one is 1.');

// ---- A seeded sweep with an independent writer and an independent reader.
let seed = 20261219;
const random = () => {
  seed = (seed * 1103515245 + 12345) % 2147483648;
  return seed / 2147483648;
};
const randomInt = (limit) => Math.floor(random() * limit);
const randomBytes = (count) => Array.from({ length: count }, () => randomInt(256));

let swept = 0;
for (let iteration = 0; iteration < 300; iteration += 1) {
  const type = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11][randomInt(11)];
  const xid = randomBytes(3);
  const built = [];
  const expected = { rows: [], addresses: [], count: 0 };
  const push = (depth, code, length) => { expected.rows.push([depth, code, length]); expected.count += 1; };
  const wanted = randomInt(5);
  for (let index = 0; index < wanted; index += 1) {
    const kind = randomInt(7);
    if (kind === 0) {
      const duid = randomInt(2) === 0
        ? [0, 1, 0, 1, ...randomBytes(4), ...randomBytes(6)]
        : [0, 3, 0, 1, ...randomBytes(6)];
      built.push(option(1, duid));
      push(1, 1, duid.length);
    } else if (kind === 1) {
      const codes = Array.from({ length: 1 + randomInt(4) }, () => [23, 24, 56, 82, 83, 21, 22][randomInt(7)]);
      const payload = codes.flatMap((code) => pack16(code));
      built.push(option(6, payload));
      push(1, 6, payload.length);
    } else if (kind === 2) {
      const addresses = randomInt(3);
      const children = [];
      const childRows = [];
      for (let slot = 0; slot < addresses; slot += 1) {
        const preferred = randomInt(1000);
        const valid = preferred + randomInt(1000);
        const payload = [...randomBytes(16), ...pack32(preferred), ...pack32(valid)];
        children.push(option(5, payload));
        childRows.push([2, 5]);
        expected.addresses.push(formatRef(payload, 0) + '/128');
      }
      const t1 = randomInt(5000);
      const t2 = t1 + randomInt(5000);
      const payload = [...pack32(randomInt(1 << 20)), ...pack32(t1), ...pack32(t2), ...children.flat()];
      built.push(option(3, payload));
      push(1, 3);
      childRows.forEach((row) => expected.rows.push(row));
      expected.count += childRows.length;
    } else if (kind === 3) {
      const count = randomInt(3);
      const payload = [];
      for (let slot = 0; slot < count; slot += 1) payload.push(...randomBytes(16));
      built.push(option(23, payload));
      push(1, 23, payload.length);
    } else if (kind === 4) {
      const labels = Array.from({ length: 1 + randomInt(2) }, () => randomBytes(3 + randomInt(6)));
      const payload = labels.flatMap((label) => [label.length, ...label.map((byte) => 97 + (byte % 26))]);
      payload.push(0);
      built.push(option(24, payload));
      push(1, 24, payload.length);
    } else if (kind === 5) {
      const code = randomInt(7);
      const text = randomBytes(3).map((byte) => 97 + (byte % 26));
      const payload = [...pack16(code), ...text];
      built.push(option(13, payload));
      push(1, 13, payload.length);
    } else {
      const payload = pack32(randomInt(100000));
      built.push(option(32, payload));
      push(1, 32, payload.length);
    }
  }
  const hex = hexstr(message(type, xid, built));
  const decoded = run(hex);
  assert.equal(decoded.type, type, 'sweep type ' + iteration);
  assert.equal(decoded.transactionId, xid.map((byte) => (byte < 16 ? '0' : '') + byte.toString(16)).join(''), 'sweep xid ' + iteration);
  assert.equal(decoded.optionCount, expected.count, 'sweep option count ' + iteration);
  assert.equal(decoded.byteLength, hex.split(' ').length, 'sweep byte length ' + iteration);
  assert.deepEqual(decoded.addresses.map((entry) => entry.value), expected.addresses, 'sweep addresses ' + iteration);
  assert.deepEqual(decoded.notes, [], 'sweep notes ' + iteration);
  // Row order: children follow their container, and the depth is the container's plus one.
  const order = decoded.rows.map((row) => [row.depth, row.code]);
  const wantedOrder = expected.rows.map(([depth, code]) => [depth, code]);
  assert.deepEqual(order, wantedOrder, 'sweep row order ' + iteration);
  swept += 1;
}

// ---- A relay sweep: chains one to three deep, each wrapping a client message.
for (let iteration = 0; iteration < 60; iteration += 1) {
  const depth = 1 + randomInt(3);
  let inner = message(1, randomBytes(3), [option(6, [...pack16(23)])]);
  const chain = [];
  for (let level = 0; level < depth; level += 1) {
    const hops = randomInt(8);
    inner = relayMessage(12, hops, randomBytes(16), randomBytes(16), [option(9, inner)]);
    chain.unshift('RELAY-FORW');
  }
  const decoded = run(hexstr(inner));
  assert.deepEqual(decoded.chain, [...chain, 'SOLICIT'], 'relay sweep chain ' + iteration);
  assert.equal(decoded.kind, 'relay', 'relay sweep kind ' + iteration);
  assert.equal(decoded.notes.length, 0, 'relay sweep notes ' + iteration);
  assert.equal(decoded.optionCount, depth + 1, 'relay sweep options ' + iteration);
  assert.equal(decoded.rows.filter((row) => row.code === 9).length, depth, 'relay sweep relay options ' + iteration);
  swept += 1;
}
assert.equal(swept, 360);

// ---- The catalog record and its cases agree with the core.
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const pageDirs = fs.readdirSync(path.join(root, 'frontend', 'tools'), { withFileTypes: true })
  .filter((entry) => entry.isDirectory()).length;
assert.equal(catalog.tools.filter((tool) => tool.listed !== false).length, pageDirs,
  'every listed tool record has a page');
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record missing');
assert.equal(record.name, 'DHCPv6 Message Decoder');
assert.equal(record.category, 'Networking');
assert.equal(record.subcategory, 'Packet analysis');
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.equal(record.listed, true);
assert.equal(record.reviewedAt, null);
assert.equal(record.added, '2026-12-19T02:10:00Z');
assert.ok(record.method.includes('RFC 9915'), 'method names the standard');
assert.ok(record.method.includes('browser'), 'method documents local execution');
assert.ok(record.guidance.length > 200, 'guidance covers the limits');
assert.ok(record.guidance.length < 600, 'guidance stays short enough for the banner');
assert.equal(record.sources.length, 5, 'five sources are cited');
assert.ok(record.sources.every((source) => /^https:\/\//.test(source.url)), 'sources carry fetched URLs');
const kinds = (kind) => record.testCases.filter((testCase) => testCase.kind === kind).length;
assert.equal(record.testCases.length, 26, 'catalog case count');
assert.equal(kinds('golden'), 9, 'nine golden cases');
assert.equal(kinds('boundary'), 4, 'four boundary cases');
assert.equal(kinds('validation'), 13, 'thirteen validation cases');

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
for (const tag of ['networking', 'dhcpv6', 'packet-analysis', 'wire-format']) {
  assert.ok(record.tags.includes(tag), 'new tag present: ' + tag);
}
assert.equal(catalog.tools.length, 3093, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2831, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Networking').length, 81, 'Networking count');

// ---- Page contract: shared assets, labelled controls, no storage or network.
const markupIds = [...html.matchAll(/\sid="([^"]+)"/g)].map((match) => match[1]);
assert.equal(new Set(markupIds).size, markupIds.length, 'no duplicate element ids');
const requestedIds = [...html.matchAll(/getElementById\("([^"]+)"\)/g)].map((match) => match[1]);
assert.ok(requestedIds.length >= 10, 'the page looks up its controls');
for (const id of requestedIds) assert.ok(markupIds.includes(id), 'script looks up a missing element id: ' + id);
assert.ok(/<label for="hex">/.test(html), 'the byte field has a label');
assert.ok(/<label for="example">/.test(html), 'the example select has a label');
assert.ok(/<select id="example">/.test(html) && /value="solicit"/.test(html) && /value="relay"/.test(html),
  'the example select offers the three messages');
assert.ok(/<textarea id="hex"/.test(html), 'the bytes are pasted into a textarea');
assert.ok(/aria-live="polite"/.test(html), 'results are announced');
assert.ok(/role="alert"/.test(html), 'errors are announced');
assert.equal((html.match(/<caption>/g) || []).length, 3, 'each table is captioned');
assert.ok(/<th scope="row">/.test(html) && /<th scope="col">/.test(html), 'the tables carry headers');
assert.ok(/\/assets\/style\.css/.test(html), 'shared stylesheet');
assert.ok(/\/assets\/theme-init\.js/.test(html) && /\/assets\/app\.js/.test(html), 'shared scripts');
assert.ok(/<main>/.test(html) && /<h1>/.test(html), 'landmark and heading');
assert.ok(/min-height:44px/.test(html), 'controls keep a touch-sized target');
assert.ok(/focus-visible/.test(html), 'keyboard focus is visible');
assert.ok(/overflow-x:auto/.test(html), 'the option table scrolls instead of clipping');
assert.ok(/pre-wrap/.test(html), 'the pasted bytes wrap instead of clipping');
assert.equal((html.match(/<textarea/g) || []).length, 1, 'one textarea');
assert.ok(!/fetch\s*\(|XMLHttpRequest|localStorage|sessionStorage|indexedDB|sendBeacon|new Function|eval\s*\(/.test(html),
  'no network, storage or dynamic evaluation');
assert.ok(!/https?:\/\//.test(html), 'no external URLs');
assert.ok(!/<img\b|<iframe\b|@import/.test(html), 'no foreign assets');
assert.ok(!/[^\x00-\x7F]/.test(html), 'the page source stays ASCII');
assert.ok(html.includes('RFC 9915'), 'the method names the standard');
assert.ok(html.includes('hop count limit of 8'), 'the method states the hop count limit');
assert.ok(checked > 40, 'the catalog replays more than forty field expectations');

console.log('dhcpv6-message-decoder: all checks passed (' + swept + ' sweep cases, ' + checked + ' catalog fields)');
