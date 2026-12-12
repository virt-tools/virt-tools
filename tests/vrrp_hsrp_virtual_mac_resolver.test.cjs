/* Regression checks for the VRRP & HSRP Virtual MAC Resolver.
 *
 * The expected MACs below are written as literals taken from the published ranges
 * (RFC 5798 section 7.3, RFC 2281 section 6.1, Cisco's HSRP version 2 ranges), never
 * computed with the page's own helpers. On top of the catalog cases the suite walks
 * every group of every protocol in both directions and proves the five ranges stay
 * disjoint, then checks the page contract and catalog integrity.
 */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'vrrp-hsrp-virtual-mac-resolver';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* vmv-core:start */';
const endMarker = '/* vmv-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const coreSource = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\.|localStorage|fetch\(|XMLHttpRequest/.test(coreSource),
  'the core stays free of DOM, storage and network access');
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(coreSource + '\nmodule.exports = VrrpMacCore;', sandbox);
const C = sandbox.module.exports;

const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record missing');
assert.equal(record.name, 'VRRP & HSRP Virtual MAC Resolver');
assert.equal(record.category, 'Networking');
assert.equal(record.subcategory, 'Analysis & validation');
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.equal(record.reviewedAt, null);
assert.equal(record.listed, true);
assert.ok(record.tags.includes('vrrp') && record.tags.includes('hsrp'), 'tags name both protocols');
assert.ok(record.aliases.length >= 8, 'aliases cover the search spellings');
assert.ok(record.method.length > 1200, 'method records the derivation rules');
assert.ok(typeof record.guidance === 'string' && record.guidance.length > 60, 'guidance states the limits');
assert.equal(record.sources.length, 3, 'three sources');
for (const source of record.sources) {
  assert.match(source.url, /^https:\/\//, 'source has an https URL');
  assert.ok(source.title.length > 80, 'source title is specific');
}
assert.ok(record.sources.some((source) => source.url.includes('rfc5798.txt')), 'RFC 5798 is cited');
assert.ok(record.sources.some((source) => source.url.includes('rfc2281.txt')), 'RFC 2281 is cited');
assert.ok(record.sources.some((source) => source.url.includes('cisco.com')), 'the HSRP version 2 ranges are cited');

assert.equal(catalog.tools.length, 2911, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2649, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Networking').length, 74, 'Networking count');

// The slug, name and aliases must not be shared with another record.
for (const tool of catalog.tools) {
  if (tool.slug === slug) continue;
  const others = [tool.slug, tool.name, ...(tool.aliases || [])].map((value) => value.toLowerCase());
  for (const value of [record.name, ...record.aliases]) {
    assert.ok(!others.includes(value.toLowerCase()), `"${value}" collides with ${tool.slug}`);
  }
}

function pick(actual, expected, where) {
  if (Array.isArray(expected)) {
    assert.ok(Array.isArray(actual), `${where}: expected an array`);
    assert.equal(actual.length, expected.length, `${where}: array length`);
    expected.forEach((item, index) => pick(actual[index], item, `${where}[${index}]`));
    return;
  }
  if (expected && typeof expected === 'object') {
    assert.ok(actual && typeof actual === 'object', `${where}: expected an object`);
    for (const key of Object.keys(expected)) pick(actual[key], expected[key], `${where}.${key}`);
    return;
  }
  assert.strictEqual(actual, expected, where);
}

let replayed = 0;
for (const testCase of record.testCases) {
  let outcome = null;
  let message = null;
  try {
    outcome = C.calculate(testCase.input);
  } catch (error) {
    message = error.message;
  }
  if (testCase.expectedError) {
    assert.ok(message !== null, `${testCase.name}: expected "${testCase.expectedError}" but it computed`);
    assert.equal(message, testCase.expectedError, `${testCase.name}: error message`);
  } else {
    assert.equal(message, null, `${testCase.name}: threw ${message}`);
    pick(outcome, testCase.expected, testCase.name);
  }
  replayed += 1;
}
assert.equal(record.testCases.length, 26, 'twenty-six catalog cases');
assert.equal(replayed, 26, 'every catalog case replayed');

function hex(value) {
  const text = value.toString(16).toUpperCase();
  return text.length < 2 ? '0' + text : text;
}

// Published ranges as literals: prefix, group range and the six-octet shape.
const FAMILIES = [
  { protocol: 'vrrp4', min: 1, max: 255, prefix: ['00', '00', '5E', '00', '01'], low12: false },
  { protocol: 'vrrp6', min: 1, max: 255, prefix: ['00', '00', '5E', '00', '02'], low12: false },
  { protocol: 'hsrp1', min: 0, max: 255, prefix: ['00', '00', '0C', '07', 'AC'], low12: false },
  { protocol: 'hsrp2-4', min: 0, max: 4095, prefix: ['00', '00', '0C', '9F', 'F0'], low12: true },
  { protocol: 'hsrp2-6', min: 0, max: 4095, prefix: ['00', '05', '73', 'A0', '00'], low12: true }
];

function expectedMac(family, group) {
  const octets = family.prefix.slice(0);
  if (family.low12) {
    octets[4] = hex(parseInt(family.prefix[4], 16) | (group >> 8));
    octets[5] = hex(group & 0xff);
  } else {
    octets.push(hex(group));
  }
  return octets.join(':');
}

const seen = new Map();
let derived = 0;
for (const family of FAMILIES) {
  for (let group = family.min; group <= family.max; group += 1) {
    const result = C.calculate({ mode: 'derive', protocol: family.protocol, group });
    const wanted = expectedMac(family, group);
    assert.equal(result.mac, wanted, `${family.protocol} group ${group}`);
    assert.equal(result.group, group);
    assert.ok(!seen.has(result.mac), `${result.mac} is used by both ${seen.get(result.mac)} and ${family.protocol} ${group}`);
    seen.set(result.mac, `${family.protocol} ${group}`);
    derived += 1;

    const back = C.calculate({ mode: 'identify', mac: result.mac });
    assert.equal(back.protocol, family.protocol, `${family.protocol} group ${group} identifies`);
    assert.equal(back.group, group, `${family.protocol} group ${group} reads back`);
    assert.equal(back.mac, result.mac);
  }
}

assert.equal(seen.size, 8958, '8958 distinct virtual MACs across the five ranges');
assert.equal(derived, 8958, 'every group in every range derived');

// Literal boundaries, independent of the table above.
assert.equal(C.calculate({ mode: 'derive', protocol: 'vrrp4', group: 1 }).mac, '00:00:5E:00:01:01');
assert.equal(C.calculate({ mode: 'derive', protocol: 'vrrp4', group: 255 }).mac, '00:00:5E:00:01:FF');
assert.equal(C.calculate({ mode: 'derive', protocol: 'vrrp6', group: 255 }).mac, '00:00:5E:00:02:FF');
assert.equal(C.calculate({ mode: 'derive', protocol: 'hsrp1', group: 0 }).mac, '00:00:0C:07:AC:00');
assert.equal(C.calculate({ mode: 'derive', protocol: 'hsrp1', group: 255 }).mac, '00:00:0C:07:AC:FF');
assert.equal(C.calculate({ mode: 'derive', protocol: 'hsrp2-4', group: 0 }).mac, '00:00:0C:9F:F0:00');
assert.equal(C.calculate({ mode: 'derive', protocol: 'hsrp2-4', group: 255 }).mac, '00:00:0C:9F:F0:FF');
assert.equal(C.calculate({ mode: 'derive', protocol: 'hsrp2-4', group: 256 }).mac, '00:00:0C:9F:F1:00');
assert.equal(C.calculate({ mode: 'derive', protocol: 'hsrp2-4', group: 4095 }).mac, '00:00:0C:9F:FF:FF');
assert.equal(C.calculate({ mode: 'derive', protocol: 'hsrp2-6', group: 0 }).mac, '00:05:73:A0:00:00');
assert.equal(C.calculate({ mode: 'derive', protocol: 'hsrp2-6', group: 4095 }).mac, '00:05:73:A0:0F:FF');

// Multicast and transport per protocol.
assert.equal(C.calculate({ mode: 'derive', protocol: 'vrrp4', group: 7 }).multicast, '224.0.0.18');
assert.equal(C.calculate({ mode: 'derive', protocol: 'vrrp6', group: 7 }).multicast, 'ff02::12');
assert.equal(C.calculate({ mode: 'derive', protocol: 'hsrp1', group: 7 }).multicast, '224.0.0.2');
assert.equal(C.calculate({ mode: 'derive', protocol: 'hsrp2-4', group: 7 }).multicast, '224.0.0.102');
assert.equal(C.calculate({ mode: 'derive', protocol: 'hsrp2-6', group: 7 }).multicast, 'ff02::66');
assert.equal(C.calculate({ mode: 'derive', protocol: 'vrrp6', group: 7 }).transport, 'IP protocol 112');
assert.equal(C.calculate({ mode: 'derive', protocol: 'hsrp2-4', group: 7 }).transport, 'UDP port 1985');

// Every accepted spelling of one address.
for (const spelling of ['00:00:5e:00:01:0a', '00-00-5E-00-01-0A', '0000.5e00.010a', '00005E00010A',
  ' 00:00:5E:00:01:0A ', '0x00005e00010a']) {
  const result = C.calculate({ mode: 'identify', mac: spelling });
  assert.equal(result.mac, '00:00:5E:00:01:0A', `spelling ${JSON.stringify(spelling)}`);
  assert.equal(result.group, 10);
}

// Near misses stay unidentified.
for (const mac of ['01:00:5e:00:00:01', '00:00:0c:07:ad:01', '00:00:0c:9f:e0:01', '00:05:73:a0:10:01',
  '00:00:5e:00:03:01', '00:00:0c:9e:f0:01']) {
  assert.throws(() => C.calculate({ mode: 'identify', mac }), /not a VRRP or HSRP virtual MAC/, mac);
}

// The two HSRP versions must not be confused: group 5 exists in both ranges.
const v1 = C.calculate({ mode: 'derive', protocol: 'hsrp1', group: 5 });
const v2 = C.calculate({ mode: 'derive', protocol: 'hsrp2-4', group: 5 });
assert.notEqual(v1.mac, v2.mac);
assert.equal(C.calculate({ mode: 'identify', mac: v1.mac }).protocol, 'hsrp1');
assert.equal(C.calculate({ mode: 'identify', mac: v2.mac }).protocol, 'hsrp2-4');
assert.ok(C.calculate({ mode: 'identify', mac: v1.mac }).notes.some((note) => /version 2/.test(note)),
  'an HSRP version 1 match warns that version 2 reuses the group numbers');

// Group labels follow the protocol: VRID for VRRP, Group for HSRP.
assert.equal(C.calculate({ mode: 'derive', protocol: 'vrrp4', group: 3 }).groupLabel, 'VRID');
assert.equal(C.calculate({ mode: 'derive', protocol: 'hsrp1', group: 3 }).groupLabel, 'Group');

// The page must expose the protocol table the UI drives its range limits from.
const protocols = C.protocols();
assert.equal(protocols.length, 5, 'five protocol variants');
for (const entry of protocols) {
  assert.ok(entry.label && entry.family && entry.groupLabel && entry.multicast && entry.transport);
  assert.ok(entry.groupMin <= entry.groupMax);
}

// Page contract: the controls the script binds to exist, and the copy has no network calls.
for (const id of ['dir-derive', 'dir-identify', 'vm-form', 'vm-protocol', 'vm-group', 'vm-mac',
  'vm-run', 'vm-copy', 'vm-big', 'vm-sub', 'vm-rows', 'vm-warn']) {
  assert.ok(html.includes(`id="${id}"`), `page has #${id}`);
}
assert.ok(!/<link[^>]+href="(?!\/assets\/)/.test(html), 'stylesheets load only from /assets');
assert.ok(!/<script[^>]+src="(?!\/assets\/)/.test(html), 'scripts load only from /assets');
assert.ok(html.includes('aria-live="polite"'), 'the result region announces changes');
assert.ok(html.includes('novalidate'), 'the page validates in its own code');

console.log(`${slug}: ${record.testCases.length} catalog cases and ${derived} group derivations verified`);
