/* MAP address mapping: the RFC 7597 interface identifier and EA-bit layout,
   the RFC 7599 worked examples, decoding, refusals, the catalog record and
   the page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'map-ipv6-address-calculator';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* map-address-core:start */';
const endMarker = '/* map-address-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(core), 'the core stays free of DOM access');
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = MapAddressCore;', sandbox);
const C = sandbox.module.exports;

const failure = (fn) => {
  try { fn(); } catch (error) { return error.message; }
  return null;
};
const run = (input) => C.calculate(input);
const base = {
  v6Prefix: '2001:db8::/40',
  v4Prefix: '192.0.2.0/24',
  eaBits: '16',
  v4: '192.0.2.18',
  psid: '0x34'
};

// ---- RFC 7599 Appendix A, example 1: the complete worked example.
const rfc = run(base);
assert.equal(rfc.mapV6, '2001:db8:12:3400:0:c000:212:34', 'RFC 7599 MAP address');
assert.equal(rfc.mapV6Full, '2001:0db8:0012:3400:0000:c000:0212:0034', 'full form');
assert.equal(rfc.endUserPrefix, '2001:db8:12:3400::/56', 'end-user prefix');
assert.equal(rfc.endUserBits, 56);
assert.equal(rfc.eaHex, '0x1234', 'EA bits carry the suffix and PSID');
assert.equal(rfc.eaValue, 0x1234);
assert.equal(rfc.suffixBits, 8);
assert.equal(rfc.psidBits, 8);
assert.equal(rfc.sharing, 256);
assert.equal(rfc.psid, 0x34);
assert.equal(rfc.psidHex, '0x34');
assert.equal(rfc.interfaceIdHex, '0000:c000:0212:0034', 'IID is zero, IPv4, PSID');
assert.equal(rfc.ipv4, '192.0.2.18');
assert.equal(rfc.warnings.length, 0);

// ---- RFC 7599 Appendix A, example 4: a /32 rule with no EA bits.
const ex4 = run({ v6Prefix: '2001:db8:12:3400::/56', v4Prefix: '192.0.2.1/32', eaBits: '0', v4: '192.0.2.1', psid: '0' });
assert.equal(ex4.mapV6, '2001:db8:12:3400:0:c000:201:0', 'example 4 address');
assert.equal(ex4.endUserPrefix, '2001:db8:12:3400::/56');
assert.equal(ex4.eaHex, '0x0');
assert.equal(ex4.psidBits, 0);
assert.equal(ex4.sharing, 1);
assert.equal(ex4.warnings.length, 0);
assert.match(ex4.summary, /does not share the address/, 'an unshared rule says so');

// ---- Decoding the RFC address returns the same pair, with no warnings.
const back = run({ direction: 'toV4', mapV6: '2001:db8:12:3400:0:c000:212:34' });
assert.equal(back.ipv4, '192.0.2.18');
assert.equal(back.psid, 0x34);
assert.equal(back.psidHex, '0x34');
assert.equal(back.headline, '192.0.2.18');
assert.equal(back.endUserPrefix, '2001:db8:12:3400::/56');
assert.equal(back.warnings.length, 0);

// ---- Decoding reads the interface identifier, not the EA bits.
const disagree = run({ direction: 'toV4', mapV6: '2001:db8:12:3400:0:c000:212:99' });
assert.equal(disagree.psid, 0x99, 'the IID is authoritative');
assert.equal(disagree.warnings.length, 1);
assert.match(disagree.warnings[0], /do not encode the same IPv4 address and PSID/);

// ---- A non-zero subnet identifier is reported.
const subnet = run({ direction: 'toV4', mapV6: '2001:db8:12:3401:0:c000:212:34' });
assert.equal(subnet.ipv4, '192.0.2.18');
assert.equal(subnet.warnings.length, 1);
assert.match(subnet.warnings[0], /not the first subnet's MAP address/);

// ---- A PSID wider than the rule allows is reported.
const wide = run({ direction: 'toV4', v6Prefix: '2001:db8::/40', v4Prefix: '192.0.2.0/24', eaBits: '12', mapV6: '2001:db8:12:3400:0:c000:212:34' });
assert.ok(wide.warnings.some((text) => /wider than the 4-bit PSID/.test(text)), wide.warnings.join(' | '));

// ---- Every legal PSID of the RFC rule round trips through the address.
for (let psid = 0; psid < 256; psid += 1) {
  const forward = run({ ...base, psid: String(psid) });
  assert.equal(forward.eaValue, 0x1200 | psid, 'psid ' + psid + ' in the EA bits');
  assert.ok(forward.endUserPrefix.endsWith('/56'), 'psid ' + psid + ' prefix length');
  const reverse = run({ direction: 'toV4', mapV6: forward.mapV6 });
  assert.equal(reverse.ipv4, '192.0.2.18', 'psid ' + psid + ' ipv4');
  assert.equal(reverse.psid, psid, 'psid ' + psid + ' round trip');
  assert.equal(reverse.warnings.length, 0, 'psid ' + psid + ' warnings');
}

// ---- The EA field is the suffix above the PSID, at every suffix width.
[[0, '192.0.2.18/32'], [8, '192.0.2.0/24'], [16, '192.0.0.0/16'], [24, '192.0.0.0/8'], [32, '0.0.0.0/0']].forEach(([p, v4Prefix]) => {
  const q = 8;
  const eaBits = String(p + q);
  const result = run({ v6Prefix: '2001:db8::/24', v4Prefix, eaBits, v4: '192.0.2.18', psid: '0x34' });
  assert.equal(result.suffixBits, p);
  assert.equal(result.psidBits, q);
  const suffix = 0xc0000212 % Math.pow(2, p);
  assert.equal(result.eaValue, suffix * Math.pow(2, q) + 0x34, 'EA value at ' + p + ' suffix bits');
  assert.equal(result.endUserBits, 24 + p + q);
});

// ---- Formatting follows RFC 5952: longest run, lower case, no padding.
assert.equal(C.format(0n), '::');
assert.equal(C.format(1n), '::1');
assert.equal(C.format(C.parseV6('2001:0db8:0000:0000:0001:0000:0000:0001')), '2001:db8::1:0:0:1');
assert.equal(C.format(C.parseV6('2001:db8:0:0:1:0:0:0')), '2001:db8:0:0:1::');
assert.equal(C.formatFull(1n), '0000:0000:0000:0000:0000:0000:0000:0001');
assert.match(failure(() => C.parseV6('::FFFF:192.0.2.1')), /without an embedded IPv4 address/);
assert.match(failure(() => C.parseV6('2001:db8::1::2')), /valid IPv6 address/);
assert.match(failure(() => C.parseV6('2001:db8:1:2:3:4:5:6:7:8')), /valid IPv6 address/);
assert.match(failure(() => C.parseV6('2001:db8:1:2:3:4:5:6:7::')), /valid IPv6 address/);
assert.match(failure(() => C.parseV6('2001:db8:gg::')), /valid IPv6 address/);
assert.match(failure(() => C.parseV6('fe80::1%eth0')), /zone identifiers/);

// ---- Refusals, each with its own message.
assert.equal(failure(() => run({ ...base, eaBits: '4' })),
  'The EA-bit length must cover the 8 IPv4 suffix bits a /24 rule leaves, so it cannot be below 8.');
assert.equal(failure(() => run({ ...base, v4Prefix: '192.0.2.0/20', eaBits: '40' })),
  'The PSID length works out as 28 bits, but a port set uses at most 16: shorten the EA-bit length or widen the IPv4 rule prefix.');
assert.equal(failure(() => run({ v6Prefix: '2001:db8:12:3400::/56', eaBits: '16' })),
  'The rule IPv6 prefix length of 56 bits plus the EA-bit length of 16 bits exceeds 64 bits, so the end-user prefix would overwrite the interface identifier.');
assert.equal(failure(() => run({ ...base, v4: '10.0.0.1' })),
  '10.0.0.1 is not inside the rule IPv4 prefix 192.0.2.0/24.');
assert.equal(failure(() => run({ ...base, psid: '256' })),
  'The PSID must be between 0 and 255 when the PSID field is 8 bits wide.');
assert.equal(failure(() => run({ ...base, eaBits: '8', psid: '1' })),
  'A PSID length of 0 bits leaves no PSID field, so the PSID must be 0.');
assert.equal(failure(() => run({ ...base, v6Prefix: '2001:db8::' })),
  'The rule IPv6 prefix must be an IPv6 address and a prefix length, such as 2001:db8::/40.');
assert.equal(failure(() => run({ ...base, v6Prefix: '2001:db8::/65' })),
  'The rule IPv6 prefix length must be between 0 and 64 bits.');
assert.equal(failure(() => run({ ...base, v4Prefix: '192.0.2.0' })),
  'The rule IPv4 prefix must be an IPv4 address and a prefix length, such as 192.0.2.0/24.');
assert.equal(failure(() => run({ ...base, v4: '192.0.2' })),
  'The IPv4 address must be four decimal octets from 0 to 255.');
assert.equal(failure(() => run({ ...base, psid: 'b34' })),
  'The PSID must be a decimal number or hexadecimal with a 0x prefix.');
assert.equal(failure(() => run({ ...base, eaBits: '' })), 'Enter the EA-bit length.');
assert.equal(failure(() => run({ direction: 'toV4', mapV6: '' })), 'Enter the MAP IPv6 address.');
assert.equal(failure(() => run({ direction: 'toV4', mapV6: '2001:db8:12:3400::/64' })),
  'Enter the MAP IPv6 address without a prefix length.');
assert.equal(failure(() => run({ direction: 'toV4', mapV6: '2001:db9::1' })),
  '2001:db9::1 is not inside the rule IPv6 prefix 2001:db8::/40.');

// ---- The catalog record: shape, sources and executable cases.
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record');
assert.equal(record.name, 'MAP IPv6 Address Calculator');
assert.equal(record.category, 'Networking');
assert.equal(record.subcategory, 'Conversion');
assert.equal(record.listed, true);
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.ok(record.description.length > 80 && record.description.length < 220, 'description length');
assert.equal(record.sources.length, 2);
assert.ok(record.sources.every((source) => /^https:\/\/www\.rfc-editor\.org\/rfc\/rfc759[79]\.txt$/.test(source.url)));
assert.equal(record.testCases.length, 17);

const compare = (expected, actual, label) => {
  Object.keys(expected).forEach((key) => {
    if (key === 'warnings') assert.equal(actual.warnings.length, expected.warnings.length, label + ' warnings');
    else assert.deepEqual(actual[key], expected[key], label + ' ' + key);
  });
};
record.testCases.forEach((testCase) => {
  if (testCase.expected && testCase.expected.error) {
    assert.equal(failure(() => run(testCase.input)), testCase.expected.error, testCase.name);
    return;
  }
  const result = run(testCase.input);
  compare(testCase.expected, result, testCase.name);
});

// ---- The page contract.
assert.match(html, /<title>MAP IPv6 Address Calculator &mdash; Virtual Tools<\/title>/);
assert.match(html, /<h1>MAP IPv6 Address Calculator<\/h1>/);
assert.match(html, /id="site-header"/);
assert.match(html, /<script src="\/assets\/app\.js"><\/script>/);
assert.match(html, /id="direction"/);
assert.match(html, /id="v6-prefix"[^>]*value="2001:db8::\/40"/);
assert.match(html, /id="v4-prefix"[^>]*value="192\.0\.2\.0\/24"/);
assert.match(html, /id="ea-bits"[^>]*value="16"/);
assert.match(html, /id="map-err" role="alert" aria-live="polite"/);
assert.match(html, /id="map-out" aria-live="polite"/);
assert.match(html, /role="alert"/);
assert.match(html, /RFC 7597 section 6 and RFC 7599 Appendix A/);

console.log('map ipv6 address tests passed');
