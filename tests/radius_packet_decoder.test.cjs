/* RADIUS packet decoder: the RFC 2865 packet layout, the attribute TLV rules,
   the registry names and RFC value lists, the parser refusals, the catalog
   replay and the page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'radius-packet-decoder';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* radius-packet-core:start */';
const endMarker = '/* radius-packet-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(core), 'the core stays free of DOM access');
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = RadiusPacketCore;', sandbox);
const C = sandbox.module.exports;

const plain = (value) => JSON.parse(JSON.stringify(value));
const run = (text) => plain(C.decode(text));
const failure = (text) => {
  try { run(text); } catch (error) { return error.message; }
  return null;
};
const hexstr = (bytes) => bytes.map((b) => (b < 16 ? '0' : '') + b.toString(16)).join(' ');

// A packet builder written from RFC 2865 section 3: code, identifier, a
// two-octet length, sixteen authenticator octets, then type-length-value
// attributes whose length octet counts itself.
const auth = Array.from({ length: 16 }, (_, i) => 0x10 + i);
const attr = (type, value) => {
  const bytes = typeof value === 'string' ? Array.from(value, (c) => c.charCodeAt(0))
    : typeof value === 'number' ? [(value >>> 24) & 0xff, (value >>> 16) & 0xff, (value >>> 8) & 0xff, value & 0xff]
      : value;
  return [type, bytes.length + 2].concat(bytes);
};
const build = ({ code = 1, id = 1, attrs = [], authenticator = auth, declared = null, pad = 0 } = {}) => {
  const body = attrs.reduce((all, one) => all.concat(one), []);
  const total = 20 + body.length;
  const length = declared === null ? total : declared;
  return [code, id, (length >> 8) & 0xff, length & 0xff].concat(authenticator, body, new Array(pad).fill(0));
};

// ---- Constants and registry surface.
assert.equal(C.MIN_BYTES, 20);
assert.equal(C.MAX_PACKET, 4096);
assert.equal(Object.keys(C.ATTRS).length, 192, 'every registered attribute type is named');
assert.equal(Object.keys(C.ENUMS).length, 10, 'ten enum value lists are carried');
assert.equal(C.DEFAULT_HEX.split(/\s+/).length, 39, 'the sample is a 39-byte Access-Request');
const sample = run(C.DEFAULT_HEX);
assert.equal(sample.attributeCount, 3, 'the sample decodes to three attributes');
assert.deepEqual(sample.warnings, [], 'the sample is a well-formed packet');
assert.equal(sample.declaredLength, 39, 'the sample length matches its bytes');

// The names and data types RFC 2865, RFC 2866 and RFC 3579 give these types.
const NAMES = {
  1: ['User-Name', 'text'], 2: ['User-Password', 'string'], 3: ['CHAP-Password', 'string'],
  4: ['NAS-IP-Address', 'ipv4addr'], 5: ['NAS-Port', 'integer'], 6: ['Service-Type', 'enum'],
  7: ['Framed-Protocol', 'enum'], 8: ['Framed-IP-Address', 'ipv4addr'], 9: ['Framed-IP-Netmask', 'ipv4addr'],
  10: ['Framed-Routing', 'enum'], 11: ['Filter-Id', 'text'], 12: ['Framed-MTU', 'integer'],
  13: ['Framed-Compression', 'enum'], 14: ['Login-IP-Host', 'ipv4addr'], 15: ['Login-Service', 'enum'],
  16: ['Login-TCP-Port', 'integer'], 18: ['Reply-Message', 'text'], 19: ['Callback-Number', 'text'],
  20: ['Callback-Id', 'text'], 22: ['Framed-Route', 'text'], 23: ['Framed-IPX-Network', 'ipv4addr'],
  24: ['State', 'string'], 25: ['Class', 'string'], 26: ['Vendor-Specific', 'vsa'], 27: ['Session-Timeout', 'integer'],
  28: ['Idle-Timeout', 'integer'], 29: ['Termination-Action', 'enum'], 30: ['Called-Station-Id', 'text'],
  31: ['Calling-Station-Id', 'text'], 32: ['NAS-Identifier', 'text'], 33: ['Proxy-State', 'string'],
  34: ['Login-LAT-Service', 'text'], 35: ['Login-LAT-Node', 'text'], 36: ['Login-LAT-Group', 'string'],
  37: ['Framed-AppleTalk-Link', 'integer'], 38: ['Framed-AppleTalk-Network', 'integer'],
  39: ['Framed-AppleTalk-Zone', 'text'], 40: ['Acct-Status-Type', 'enum'], 41: ['Acct-Delay-Time', 'integer'],
  42: ['Acct-Input-Octets', 'integer'], 43: ['Acct-Output-Octets', 'integer'], 44: ['Acct-Session-Id', 'text'],
  45: ['Acct-Authentic', 'enum'], 46: ['Acct-Session-Time', 'integer'], 47: ['Acct-Input-Packets', 'integer'],
  48: ['Acct-Output-Packets', 'integer'], 49: ['Acct-Terminate-Cause', 'enum'], 50: ['Acct-Multi-Session-Id', 'text'],
  51: ['Acct-Link-Count', 'integer'], 60: ['CHAP-Challenge', 'string'], 61: ['NAS-Port-Type', 'enum'],
  62: ['Port-Limit', 'integer'], 63: ['Login-LAT-Port', 'text'],
  79: ['EAP-Message', 'concat'], 80: ['Message-Authenticator', 'string'],
};
for (const [type, pair] of Object.entries(NAMES)) {
  assert.deepEqual(Array.from(C.ATTRS[type]), pair, 'attribute ' + type + ' is named from the registry');
}

// ---- Header decoding.
const request = build({ attrs: [attr(1, 'alice'), attr(4, [192, 0, 2, 10]), attr(6, 2)] });
assert.deepEqual(request.slice(0, 4), [1, 1, 0, 39]);
const decoded = run(hexstr(request));
assert.equal(decoded.code, 1);
assert.equal(decoded.codeName, 'Access-Request');
assert.equal(decoded.codeText, '1 - Access-Request');
assert.equal(decoded.identifier, 1);
assert.equal(decoded.declaredLength, 39);
assert.equal(decoded.bytesPasted, 39);
assert.equal(decoded.lengthText, '39 bytes, matching the 39 pasted');
assert.equal(decoded.authenticatorHex, '10 11 12 13 14 15 16 17 18 19 1a 1b 1c 1d 1e 1f');
assert.equal(decoded.attributeCount, 3);
assert.equal(decoded.attributeBytes, 19);
assert.equal(decoded.headline, 'Access-Request, id 1');
assert.deepEqual(decoded.attributes.map((a) => [a.type, a.name, a.length, a.valueText]),
  [[1, 'User-Name', 7, 'alice'], [4, 'NAS-IP-Address', 6, '192.0.2.10'], [6, 'Service-Type', 6, '2 - Framed']]);
assert.equal(decoded.attributes.reduce((sum, a) => sum + a.length, 0), decoded.attributeBytes,
  'the declared attribute lengths account for the attribute region');
assert.ok(decoded.notes.join(' ').includes('shared secret'), 'the authenticator is not verified');

// ---- Codes from RFC 2865, RFC 2866 and RFC 5176.
for (const [code, name] of [[1, 'Access-Request'], [2, 'Access-Accept'], [3, 'Access-Reject'],
  [4, 'Accounting-Request'], [5, 'Accounting-Response'], [11, 'Access-Challenge'], [12, 'Status-Server'],
  [13, 'Status-Client'], [40, 'Disconnect-Request'], [41, 'Disconnect-ACK'], [42, 'Disconnect-NAK'],
  [43, 'CoA-Request'], [44, 'CoA-ACK'], [45, 'CoA-NAK'], [255, 'Reserved']]) {
  assert.equal(C.CODES[code], name, 'code ' + code);
  assert.equal(run(hexstr(build({ code, attrs: [] }))).codeName, name, 'decoded code ' + code);
}
assert.equal(run(hexstr(build({ code: 77 }))).codeText, '77 - Unassigned code');

// ---- Value decoding by data type.
const ipHost = build({ attrs: [attr(14, [0, 0, 0, 0])] });
assert.equal(run(hexstr(ipHost)).attributes[0].valueText, '0.0.0.0 (the NAS selects a host)');
const framed = build({ attrs: [attr(8, [0xff, 0xff, 0xff, 0xff])] });
assert.equal(run(hexstr(framed)).attributes[0].valueText, '255.255.255.255 (the NAS lets the user choose)');
const framedPool = build({ attrs: [attr(8, [0xff, 0xff, 0xff, 0xfe])] });
assert.equal(run(hexstr(framedPool)).attributes[0].valueText, '255.255.255.254 (the NAS selects an address)');
assert.equal(run(hexstr(build({ attrs: [attr(5, 4294967295)] }))).attributes[0].valueText, '4294967295');
assert.equal(run(hexstr(build({ attrs: [attr(55, 1700000000)] }))).attributes[0].valueText, '2023-11-14T22:13:20Z');

// The RFC 2865 section 5 value lists, one entry from each.
const enums = [[6, 11, '11 - Callback Administrative'], [7, 3, '3 - ARAP'], [10, 2, '2 - Listen for routing packets'],
  [13, 3, '3 - Stac-LZS compression'], [15, 8, '8 - TCP Clear Quiet'], [29, 1, '1 - RADIUS-Request'],
  [61, 19, '19 - Wireless - IEEE 802.11'], [40, 8, '8 - Accounting-Off'], [45, 3, '3 - Remote'],
  [49, 18, '18 - Host Request']];
for (const [type, value, text] of enums) {
  const one = build({ attrs: [attr(type, value)] });
  assert.equal(run(hexstr(one)).attributes[0].valueText, text, 'enum ' + type);
}
assert.equal(run(hexstr(build({ attrs: [attr(6, 99)] }))).attributes[0].valueText, '99 - unlisted value');

// Text falls back to hex, and a zero-length text value is flagged.
const binary = run(hexstr(build({ attrs: [attr(1, [0x41, 0x00, 0x42])] })));
assert.equal(binary.attributes[0].valueText, '41 00 42');
assert.ok(binary.warnings.join(' ').includes('outside printable ASCII'), 'binary text is reported');
const zeroText = run(hexstr(build({ attrs: [attr(1, [])] })));
assert.equal(zeroText.attributes[0].valueText, '');
assert.ok(zeroText.warnings.join(' ').includes('zero-length value'), 'empty text is reported');

// Vendor-Specific splits the vendor id from its sub-attributes.
const vsa = build({ attrs: [attr(26, [0, 0, 0, 9, 1, 7, 0x61, 0x64, 0x6d, 0x69, 0x6e])] });
const vsaAttr = run(hexstr(vsa)).attributes[0];
assert.equal(vsaAttr.name, 'Vendor-Specific');
assert.equal(vsaAttr.valueText, 'vendor 9, 1 sub-attribute: type 1 (5 bytes)');
const vsaBad = run(hexstr(build({ attrs: [attr(26, [0, 0, 0, 9, 1, 9, 0x61])] })));
assert.ok(vsaBad.attributes[0].valueText.includes('do not form a sub-attribute'), 'malformed sub-attributes are reported');

// A fixed-width value with the wrong number of octets is shown, not guessed.
const shortInt = run(hexstr(build({ attrs: [attr(6, [0, 0, 2])] })));
assert.equal(shortInt.attributes[0].valueText, '00 00 02');
assert.ok(shortInt.warnings.join(' ').includes('4-byte value, but 3 bytes'), 'a short integer is reported');

// ---- Length rules from RFC 2865 section 3.
const padded = run(hexstr(build({ attrs: [attr(1, 'alice')], pad: 4 })));
assert.equal(padded.attributeCount, 1);
assert.equal(padded.lengthText, '27 bytes declared, 4 bytes of padding after it');
assert.ok(padded.notes.join(' ').includes('padding'), 'padding past the declared length is explained');
assert.equal(padded.attributeBytes, 7);
const truncated = run(hexstr(build({ attrs: [attr(1, 'alice'), attr(4, [192, 0, 2, 10])] }).slice(0, 29)));
assert.ok(truncated.warnings.join(' ').includes('truncated'), 'a short capture is reported');
assert.equal(truncated.attributeCount, 1);
assert.equal(truncated.attributeBytes, 9);
assert.equal(truncated.subline, '1 attribute, 9 attribute bytes, 29 of 33 bytes');
const noAttributes = run(hexstr(build({ code: 5, id: 0, attrs: [], authenticator: new Array(16).fill(0x55) })));
assert.equal(noAttributes.attributeCount, 0);
assert.equal(noAttributes.subline, '0 attributes, 0 attribute bytes, 20-byte packet');
assert.ok(noAttributes.notes.join(' ').includes('No attributes'), 'an empty attribute region is stated');
const lone = run(hexstr(build({ attrs: [attr(1, 'alice'), [6]] })));
assert.ok(lone.warnings.join(' ').includes('single byte at offset 27'), 'a lone trailing byte is reported');
const duplicate = run(hexstr(build({ attrs: [attr(1, 'alice'), attr(1, 'bob')] })));
assert.ok(duplicate.notes.join(' ').includes('User-Name appears 2 times'), 'repeated attributes are counted');

// The parser accepts dump labels, colons, commas and contiguous hex.
assert.equal(run(hexstr(request)).identifier, run(hexstr(request).replace(/ /g, ':')).identifier);
assert.equal(run(hexstr(request).replace(/ /g, '')).identifier, 1);
const dump = '0x0000: ' + hexstr(request.slice(0, 16)) + '\n\t0x0010: ' + hexstr(request.slice(16));
assert.equal(run(dump).identifier, 1, 'a tcpdump -x dump pastes through');

// ---- Refusals.
assert.equal(failure(''), 'Paste the hex bytes of a RADIUS packet, such as 01 07 00 28.');
assert.equal(failure('   \n\t '), 'Paste the hex bytes of a RADIUS packet, such as 01 07 00 28.');
assert.equal(failure('01 07 00 28 zz 0b'), '"zz" is not a hex byte.');
assert.equal(failure('01 0'), '"0" has an odd number of hex digits.');
assert.equal(failure('0xzz: 01 00'), 'The offset label "0xzz:" is not hex.');
assert.equal(failure(hexstr(request.slice(0, 16))), 'A RADIUS packet is at least 20 bytes; 16 were pasted.');
assert.equal(failure(hexstr(build({ declared: 19, attrs: [] }))),
  'The length field reads 19 bytes, below the 20-byte minimum.');
assert.equal(failure(hexstr(build({ declared: 4097, attrs: [] }))),
  'The length field reads 4097 bytes, above the 4096-byte maximum.');
assert.equal(failure(hexstr(build({ attrs: [[1, 0]] }))),
  'Attribute 1 at byte 20 has a length of 0, below the 2-byte minimum.');
assert.equal(failure(hexstr(build({ attrs: [[1, 1]] }))),
  'Attribute 1 at byte 20 has a length of 1, below the 2-byte minimum.');
assert.equal(failure(hexstr(build({ attrs: [[1, 40]], declared: 30, pad: 8 }))),
  'Attribute 1 at byte 20 runs 40 bytes, past the end of the 30-byte packet.');

// The largest legal packet still decodes: 4096 bytes, 4076 of attributes.
const big = build({ attrs: [attr(33, new Array(252).fill(0x41))] });
assert.equal(run(hexstr(big)).declaredLength, 274);
const filler = [];
for (let index = 0; index < 15; index += 1) filler.push([33, 255].concat(new Array(253).fill(0x41)));
filler.push([33, 251].concat(new Array(249).fill(0x42)));
const maxPacket = build({ attrs: filler });
assert.equal(maxPacket.length, 4096, 'the largest packet is 4096 bytes');
const maxDecoded = run(hexstr(maxPacket));
assert.equal(maxDecoded.declaredLength, 4096);
assert.equal(maxDecoded.attributeBytes, 4076);
assert.equal(maxDecoded.attributeCount, 16);

// ---- The catalog record and its cases agree with the core.
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const pageDirs = fs.readdirSync(path.join(root, 'frontend', 'tools'), { withFileTypes: true })
  .filter((entry) => entry.isDirectory()).length;
assert.equal(catalog.tools.filter((tool) => tool.listed !== false).length, pageDirs,
  'every listed tool record has a page');
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record missing');
assert.equal(record.name, 'RADIUS Packet Decoder');
assert.equal(record.category, 'Networking');
assert.equal(record.subcategory, 'Reference');
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.equal(record.listed, true);
assert.equal(record.reviewedAt, null);
assert.ok(record.method.includes('RFC 2865'), 'method names the packet layout');
assert.ok(record.method.includes('IANA'), 'method names the registry');
assert.ok(record.method.includes('browser'), 'method documents local execution');
assert.ok(record.description.length > 80, 'description is descriptive');
assert.equal(record.sources.length, 6, 'six sources are cited');
assert.ok(record.sources.every((source) => /^https:\/\//.test(source.url)), 'sources carry fetched URLs');
const kinds = (kind) => record.testCases.filter((testCase) => testCase.kind === kind).length;
assert.equal(record.testCases.length, 24, 'catalog case count');
assert.equal(kinds('golden'), 9, 'nine golden cases');
assert.equal(kinds('boundary'), 5, 'five boundary cases');
assert.equal(kinds('validation'), 10, 'ten validation cases');

let checked = 0;
for (const testCase of record.testCases) {
  const text = testCase.input.hex;
  if (testCase.kind === 'validation') {
    assert.equal(failure(text), testCase.expectedError, testCase.name);
    continue;
  }
  const actual = run(text);
  for (const [key, expected] of Object.entries(testCase.expected)) {
    if (key === 'attributes') {
      const have = actual.attributes.map((a) => ({ type: a.type, name: a.name, length: a.length, valueText: a.valueText }));
      assert.deepEqual(have, expected, testCase.name + ' attributes');
    } else {
      assert.equal(actual[key], expected, testCase.name + ' ' + key);
    }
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
for (const tag of ['networking', 'radius', 'packet-analysis', 'aaa']) {
  assert.ok(record.tags.includes(tag), 'new tag present: ' + tag);
}
assert.equal(catalog.tools.length, 2744, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2483, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Networking').length, 67, 'Networking count');

// ---- Page contract: shared assets, labelled controls, no storage or network.
const markupIds = [...html.matchAll(/\sid="([^"]+)"/g)].map((match) => match[1]);
assert.equal(new Set(markupIds).size, markupIds.length, 'no duplicate element ids');
const requestedIds = [...html.matchAll(/getElementById\("([^"]+)"\)/g)].map((match) => match[1]);
assert.ok(requestedIds.length >= 4, 'the page looks up its controls');
for (const id of requestedIds) assert.ok(markupIds.includes(id), 'script looks up a missing element id: ' + id);
assert.ok(/<label for="hex">/.test(html), 'the byte field has a label');
assert.ok(/<textarea id="hex"/.test(html), 'the packet is pasted into a textarea');
assert.ok(/rows="4"/.test(html), 'the textarea starts at four rows');
assert.ok(/aria-live="polite"/.test(html), 'results are announced');
assert.ok(/role="alert"/.test(html), 'errors are announced');
assert.ok(/\/assets\/style\.css/.test(html), 'shared stylesheet');
assert.ok(/\/assets\/theme-init\.js/.test(html) && /\/assets\/app\.js/.test(html), 'shared scripts');
assert.ok(/<main>/.test(html) && /<h1>/.test(html), 'landmark and heading');
assert.ok(/min-height:44px/.test(html), 'controls keep a touch-sized target');
assert.ok(/focus-visible/.test(html), 'keyboard focus is visible');
assert.ok(/pre-wrap/.test(html), 'the pasted bytes wrap instead of clipping');
assert.equal((html.match(/<textarea/g) || []).length, 1, 'one textarea');
assert.ok(!/fetch\s*\(|XMLHttpRequest|localStorage|sessionStorage|indexedDB|sendBeacon|new Function|eval\s*\(/.test(html),
  'no network, storage or dynamic evaluation');
assert.ok(!/https?:\/\//.test(html), 'no external URLs');
assert.ok(!/<img\b|<iframe\b|@import/.test(html), 'no foreign assets');
assert.ok(!/[^\x00-\x7F]/.test(html), 'the page source stays ASCII');

console.log('radius packet decoder: RFC 2865 layout, ' + Object.keys(C.ATTRS).length + ' registry names, '
  + record.testCases.length + ' catalog cases, ' + checked + ' replayed fields and the page contract pass');
