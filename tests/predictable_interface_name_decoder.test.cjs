/* Predictable network interface name decoder: the systemd manual examples,
   the documented format grammar (decimal PCI numbers, domains, ports, VF and
   SF suffixes, USB chains), scheme versions, refusal messages, catalog replay
   and the page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'predictable-interface-name-decoder';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* pnid-core:start */';
const endMarker = '/* pnid-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const coreSource = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\.|localStorage|fetch\(|XMLHttpRequest/.test(coreSource),
  'the core stays free of DOM, storage and network access');
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(coreSource + '\nmodule.exports = PredictableInterfaceNameCore;', sandbox);
const C = sandbox.module.exports;

const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record missing');
assert.equal(record.name, 'Predictable Network Interface Name Decoder');
assert.equal(record.category, 'IT & Networking');
assert.equal(record.subcategory, 'Reference');
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.equal(record.reviewedAt, null);
assert.equal(record.listed, true);
for (const tag of ['systemd', 'udev', 'network-interface', 'predictable-names', 'net-id']) {
  assert.ok(record.tags.includes(tag), 'tag ' + tag);
}
assert.ok(record.aliases.length >= 8, 'aliases cover the search spellings');
assert.ok(record.method.length > 1500, 'method records the grammar and the scheme history');
assert.ok(typeof record.guidance === 'string' && record.guidance.length > 80, 'guidance states the limits');
assert.equal(record.sources.length, 3, 'three sources');
for (const source of record.sources) {
  assert.match(source.url, /^https:\/\//, 'source has an https URL');
  assert.ok(source.title.length > 80, 'source title is specific');
}
assert.ok(record.sources.some((source) => source.url.includes('systemd.net-naming-scheme')), 'the man page is cited');
assert.ok(record.sources.some((source) => source.url.includes('udev-builtin-net_id.c')), 'the net_id source is cited');
assert.ok(record.sources.some((source) => source.url.includes('PREDICTABLE_INTERFACE_NAMES')), 'the systemd.io article is cited');

assert.equal(catalog.tools.length, 3148, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2886, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'IT & Networking').length, 84, 'IT & Networking count');

// The slug, name and aliases must not be shared with another record.
for (const tool of catalog.tools) {
  if (tool.slug === slug) continue;
  const others = [tool.slug, tool.name, ...(tool.aliases || []), ...(tool.tags || [])].map((value) => value.toLowerCase());
  for (const value of [record.name, ...record.aliases]) {
    assert.ok(!others.includes(value.toLowerCase()), `"${value}" collides with ${tool.slug}`);
  }
}

const decode = (name) => C.calculate({ name });
const failure = (input) => {
  try {
    C.calculate(input);
  } catch (error) {
    return error.message;
  }
  return null;
};
const hex = (value, width) => value.toString(16).padStart(width, '0');

// ---- The systemd manual examples ------------------------------------------------
// Example 1: PCI Ethernet card at 0000:00:1f.6 with permanent MAC 54:ee:75:cb:1d:c0
let r = decode('enp0s31f6');
assert.equal(r.kind, 'pci');
assert.equal(r.form, 'pci-path');
assert.equal(r.property, 'ID_NET_NAME_PATH');
assert.equal(r.typeName, 'Ethernet');
assert.equal(r.domain, null, 'a zero domain is not written');
assert.equal(r.bus, 0);
assert.equal(r.slot, 31, 'slot 31 decimal is 1f hex');
assert.equal(r.function, 6);
assert.equal(r.pciAddress, '0000:00:1f.6');
assert.equal(r.headline, 'Ethernet \u00b7 PCI 0000:00:1f.6');
assert.equal(r.port, null);
r = decode('enx54ee75cb1dc0');
assert.equal(r.kind, 'mac');
assert.equal(r.property, 'ID_NET_NAME_MAC');
assert.equal(r.mac, '54:ee:75:cb:1d:c0');
assert.equal(r.lengthText, '15 of 15 characters');

// Example 2: PCI Ethernet card with firmware index 1
r = decode('eno1');
assert.equal(r.kind, 'onboard');
assert.equal(r.form, 'onboard-pci');
assert.equal(r.property, 'ID_NET_NAME_ONBOARD');
assert.equal(r.onboardIndex, 1);

// Example 3: PCI card in slot 1, path name enp5s0
r = decode('ens1');
assert.equal(r.kind, 'pci');
assert.equal(r.form, 'pci-slot');
assert.equal(r.property, 'ID_NET_NAME_SLOT');
assert.equal(r.slot, 1);
assert.equal(r.bus, null, 'a slot name has no bus number');
assert.equal(r.pciAddress, null);
r = decode('enp5s0');
assert.equal(r.form, 'pci-path');
assert.equal(r.bus, 5);
assert.equal(r.slot, 0);
assert.equal(r.function, null, 'function 0 is suppressed on a single-function device');
assert.equal(r.pciAddress, '0000:05:00.0');

// Example 4: multi-function card, both functions carry f0 and f1
r = decode('enp2s0f0');
assert.equal(r.bus, 2);
assert.equal(r.slot, 0);
assert.equal(r.function, 0, 'f0 is written on a multi-function device');
assert.equal(decode('enp2s0f1').function, 1);

// Example 5: PCI WLAN card
r = decode('wlp3s0');
assert.equal(r.typeName, 'WLAN');
assert.equal(r.bus, 3);
assert.equal(r.slot, 0);
r = decode('wlx0024d7e31130');
assert.equal(r.typeName, 'WLAN');
assert.equal(r.mac, '00:24:d7:e3:11:30');

// Example 6: InfiniBand host adapter, bus hex 15 is decimal 21
r = decode('ibp21s0f0');
assert.equal(r.typeName, 'InfiniBand');
assert.equal(r.bus, 21);
assert.equal(r.slot, 0);
assert.equal(r.function, 0);
assert.equal(r.pciAddress, '0000:15:00.0');
assert.equal(r.minScheme, 'v240', 'the ib prefix arrived with scheme v240');
assert.equal(decode('ibp21s0f1').function, 1);

// Example 7: USB 3G modem behind PCI, ports 1 and 4, interface 6
r = decode('wwp0s29u1u4i6');
assert.equal(r.typeName, 'WWAN');
assert.equal(r.bus, 0);
assert.equal(r.slot, 29);
assert.deepEqual(Array.from(r.usb.ports), [1, 4]);
assert.equal(r.usb.config, null);
assert.equal(r.usb.iface, 6);
assert.equal(r.usbLabel, 'ports 1.4, interface 6');

// Example 8: USB Android phone behind PCI, default interface 0 suppressed
r = decode('enp0s29u1u2');
assert.equal(r.bus, 0);
assert.equal(r.slot, 29);
assert.deepEqual(Array.from(r.usb.ports), [1, 2]);
assert.equal(r.usb.iface, null);
assert.equal(r.usbLabel, 'ports 1.2');

// Example 9: s390 grouped CCW interface
r = decode('encf5f0');
assert.equal(r.kind, 'ccw');
assert.equal(r.property, 'ID_NET_NAME_PATH');
assert.equal(r.ccwBusId, 'f5f0');

// ---- Scheme-specific forms -------------------------------------------------------
r = decode('env0');
assert.equal(r.kind, 'vio');
assert.equal(r.property, 'ID_NET_NAME_SLOT');
assert.equal(r.vioSlot, 0);
r = decode('enX2');
assert.equal(r.kind, 'xen');
assert.equal(r.property, 'ID_NET_NAME_SLOT');
assert.equal(r.xenVif, 2);
assert.equal(r.minScheme, 'v250');
r = decode('end0');
assert.equal(r.kind, 'onboard');
assert.equal(r.form, 'onboard-devicetree');
assert.equal(r.onboardIndex, 0);
assert.equal(r.minScheme, 'v252');
r = decode('enu1u2');
assert.equal(r.kind, 'usb');
assert.equal(r.form, 'usb-only');
assert.equal(r.property, 'ID_NET_NAME_PATH');
assert.deepEqual(Array.from(r.usb.ports), [1, 2]);
assert.equal(r.minScheme, 'v253');
r = decode('eni2n0');
assert.equal(r.kind, 'netdevsim');
assert.equal(r.netdevsimAddress, 2);
assert.equal(r.netdevsimPort, '0');
assert.equal(r.minScheme, 'v243');
r = decode('mcp0s2');
assert.equal(r.typeName, 'MCTP');
assert.equal(r.minScheme, 'v260');
r = decode('enp193s0f0v0S88');
assert.equal(r.vf, 0);
assert.equal(r.sf, 88);
assert.equal(r.suffixLabel, 'SR-IOV VF 0, sub-function 88');
assert.equal(r.minScheme, 'v261');
assert.equal(r.pciAddress, '0000:c1:00.0', 'bus 193 is c1 hex');
r = decode('enp1s0f0r1');
assert.equal(r.port.kind, 'representor');
assert.equal(r.port.value, 1);
assert.equal(r.minScheme, 'v255');
r = decode('enp1s0f0v0');
assert.equal(r.vf, 0);
assert.equal(r.minScheme, 'v239');

// Real-world names from vendor documentation: non-zero domain names
r = decode('enP1p129s0f0');
assert.equal(r.domain, 1);
assert.equal(r.bus, 129);
assert.equal(r.pciAddress, '0001:81:00.0', 'bus 129 is 81 hex');
r = decode('enP1s2088f0');
assert.equal(r.form, 'pci-slot');
assert.equal(r.domain, 1);
assert.equal(r.slot, 2088);
assert.equal(r.function, 0);

// Ports, USB configuration and platform names
r = decode('enp1s0f0np0');
assert.equal(r.port.kind, 'phys_port_name');
assert.equal(r.port.name, 'p0');
assert.equal(r.portLabel, 'phys_port_name \u201cp0\u201d');
r = decode('enp1s0f0d1');
assert.equal(r.port.kind, 'dev_port');
assert.equal(r.port.value, 1);
assert.equal(r.portLabel, 'dev_port 1');
r = decode('enp0s29u1u4c2i6');
assert.deepEqual(Array.from(r.usb.ports), [1, 4]);
assert.equal(r.usb.config, 2);
assert.equal(r.usb.iface, 6);
assert.equal(r.usbLabel, 'ports 1.4, config 2, interface 6');
r = decode('enaacpi1234i2');
assert.equal(r.kind, 'platform');
assert.equal(r.vendor, 'acpi');
assert.equal(r.modelHex, '1234');
assert.equal(r.instance, 2);
assert.equal(r.minScheme, 'v238');
r = decode('enahisic2i0');
assert.equal(r.vendor, 'hisi');
assert.equal(r.modelHex, 'c2');
assert.equal(r.instance, 0);
r = decode('enaabcd123i0');
assert.equal(r.platform.ambiguous, true, 'vendor/model split is ambiguous here');
assert.ok(r.warnings.some((text) => text.includes('abc / 0xd123')), 'the other reading is reported');

// ---- Decimal PCI numbering over the whole bus and slot range ---------------------
for (let bus = 0; bus <= 255; bus += 1) {
  for (let slot = 0; slot <= 31; slot += 1) {
    const name = 'enp' + bus + 's' + slot;
    const out = decode(name);
    assert.equal(out.kind, 'pci');
    assert.equal(out.bus, bus);
    assert.equal(out.slot, slot);
    assert.equal(out.pciAddress, '0000:' + hex(bus, 2) + ':' + hex(slot, 2) + '.0', name + ' address');
  }
}
for (let domain = 1; domain <= 3; domain += 1) {
  const out = decode('enP' + domain + 'p7s5f2');
  assert.equal(out.domain, domain);
  assert.equal(out.pciAddress, hex(domain, 4) + ':07:05.2');
}

// ---- Independent round trip for the suffixes -------------------------------------
for (let vf = 0; vf <= 3; vf += 1) {
  for (let sf = 0; sf <= 3; sf += 1) {
    const out = decode('enp1s0f0v' + vf + 'S' + sf);
    assert.equal(out.vf, vf, 'VF number');
    assert.equal(out.sf, sf, 'SF number');
    assert.equal(out.suffixLabel, 'SR-IOV VF ' + vf + ', sub-function ' + sf);
  }
}
for (let vf = 0; vf <= 7; vf += 1) {
  assert.equal(decode('enp1s0f0v' + vf).vf, vf);
  assert.equal(decode('enp1s0f0r' + vf).port.value, vf);
  assert.equal(decode('enp1s0f0r' + vf).port.kind, 'representor');
}
for (let port = 1; port <= 7; port += 1) {
  assert.equal(decode('enp1s0f0d' + port).port.value, port);
  assert.equal(decode('ens1d' + port).port.value, port);
}
for (let core = 1; core <= 4; core += 1) {
  assert.equal(decode('enp1s0f0b' + core).bcma, core);
}
for (let idx = 0; idx <= 12; idx += 1) {
  const out = decode('eno' + idx);
  assert.equal(out.onboardIndex, idx);
  if (idx === 0) assert.equal(out.minScheme, 'v240');
  else assert.equal(out.minScheme, 'v238');
}
for (let id = 0; id <= 9; id += 1) {
  assert.equal(decode('enX' + id).xenVif, id);
  assert.equal(decode('env' + id).vioSlot, id);
}
for (let config = 1; config <= 3; config += 1) {
  for (let iface = 0; iface <= 3; iface += 1) {
    const name = 'ens1u1u2c' + config + 'i' + iface;
    const out = decode(name);
    assert.equal(out.usb.config, config, name);
    assert.equal(out.usb.iface, iface, name);
    assert.equal(out.warnings.length, (config === 1 ? 1 : 0) + (iface === 0 ? 1 : 0), name + ' suppression warnings');
  }
}
for (let seed = 0; seed < 32; seed += 1) {
  const bytes = [];
  let value = seed * 2654435761;
  for (let i = 0; i < 6; i += 1) {
    bytes.push(hex((value >>> (i * 4)) & 0xff, 2));
    value = Math.imul(value, 1103515245) + 12345;
  }
  const macHex = bytes.join('');
  const out = decode('enx' + macHex);
  assert.equal(out.kind, 'mac');
  assert.equal(out.mac, bytes.join(':'), 'MAC ' + macHex);
}

// ---- Warnings, notes, stacked and peer forms ------------------------------------
assert.ok(decode('enP0p1s0').warnings.some((text) => text.includes('P0')), 'explicit zero domain warning');
assert.ok(decode('eno0').warnings.some((text) => text.includes('v240')), 'index 0 needs v240');
assert.ok(decode('eno16382').warnings.some((text) => text.includes('16,381')), 'index above 16,381 needs v249');
assert.ok(decode('enp0s31f6d0').warnings.some((text) => text.includes('d0')), 'd0 warning');
assert.ok(decode('enp1s0f0b0').warnings.some((text) => text.includes('BCMA')), 'BCMA 0 warning');
assert.ok(decode('enp01s02f03').warnings.length === 1, 'leading zeros warn once, not once per number');
assert.ok(decode('enp01s02f03').warnings[0].includes('leading zeros'), 'leading zero message');
assert.ok(decode('enp1s0f0npf0vf1').warnings.some((text) => text.includes('r<number>')), 'representor hint');
assert.ok(decode('ibx54ee75cb1dc0').warnings.some((text) => text.includes('InfiniBand')), 'no MAC names for InfiniBand');

r = decode('enp3s0.100');
assert.equal(r.kind, 'pci');
assert.equal(r.headline, 'Ethernet \u00b7 PCI 0000:03:00.0', 'headline keeps the predictable base');
assert.ok(r.notes[0].includes('.100') && r.notes[0].includes('enp3s0'), 'VLAN note first');
assert.equal(r.lengthText, '10 of 15 characters');
r = decode('enp2s0@if7');
assert.ok(r.notes[0].includes('@if7'), 'peer note first');
assert.equal(r.lengthText, '6 of 15 characters');
r = decode('enp0s31f6@if9');
assert.equal(r.pciAddress, '0000:00:1f.6');
assert.ok(r.notes[0].includes('@if9'));

// ---- Names net_id would not generate -------------------------------------------
for (const legacy of ['eth0', 'eth1', 'wlan0', 'wwan0']) {
  r = decode(legacy);
  assert.equal(r.kind, 'other', legacy);
  assert.equal(r.property, null);
  assert.equal(r.headline, 'Not a predictable name');
  assert.ok(r.summary.includes('classic kernel name'), legacy + ' summary');
}
for (const unknown of ['docker0', 'veth1a2b3c', 'lo', 'br-1234567890ab']) {
  r = decode(unknown);
  assert.equal(r.kind, 'other', unknown);
  assert.ok(r.summary.includes('does not start with a systemd interface-type prefix'), unknown);
}
for (const malformed of ['enp999', 'enx54ee75cb1dc', 'slcan0', 'enp1s0f0S', 'enp1s0f0n', 'enp1s0f0c1']) {
  r = decode(malformed);
  assert.equal(r.kind, 'other', malformed);
  assert.equal(r.rows[0].label, 'Status');
}
assert.equal(decode('enx54ee75cb1dc').kind, 'other', 'a MAC one hex digit short is not decoded');
assert.ok(decode('enx54EE75CB1DC0').notes.some((text) => text.includes('lower case')), 'upper-case MAC hint');
assert.ok(decode('ENP0S31F6').notes.some((text) => text.includes('enp0s31f6')), 'lower-case spelling hint');

// ---- Refusals keep malformed input out ------------------------------------------
assert.equal(failure({ name: '' }), 'Enter a network interface name to decode.');
assert.equal(failure({ name: '   ' }), 'Enter a network interface name to decode.');
assert.equal(failure({ name: '@if5' }), 'Enter a network interface name to decode.');
assert.equal(failure({ name: 'enp 0s1' }), 'An interface name cannot contain spaces.');
assert.equal(failure({ name: 'enp0s31f6abcdefg' }), 'Linux limits interface names to 15 characters.');
assert.equal(failure({ name: 'enp0/s1' }), 'An interface name may only contain letters, digits, dot, underscore, colon, at sign or hyphen.');
assert.equal(failure({ name: 'enp0s\u00e9' }), 'An interface name may only contain letters, digits, dot, underscore, colon, at sign or hyphen.');
assert.equal(C.calculate('enp0s31f6').kind, 'pci', 'a bare string is accepted as the name');

// ---- Catalog cases replay --------------------------------------------------------
const kinds = { golden: 0, boundary: 0, validation: 0 };
for (const testCase of record.testCases) {
  kinds[testCase.kind] = (kinds[testCase.kind] || 0) + 1;
  if (testCase.kind === 'validation') {
    const message = failure(testCase.input);
    assert.ok(message, `${testCase.name}: expected a refusal`);
    assert.ok(message.includes(testCase.expectedError),
      `${testCase.name}: "${message}" does not mention "${testCase.expectedError}"`);
    continue;
  }
  const result = C.calculate(testCase.input);
  for (const [key, expected] of Object.entries(testCase.expected)) {
    assert.deepStrictEqual(result[key], expected, `${testCase.name}: ${key}`);
  }
  assert.ok(result.rows.length >= (result.kind === 'other' ? 2 : 3), `${testCase.name}: result rows`);
  assert.ok(result.rows.some((row) => row.label === 'Length'), `${testCase.name}: length row`);
  assert.ok(result.rows.some((row) => row.label === 'Interface type' || row.label === 'Status'),
    `${testCase.name}: type or status row`);
  if (result.kind !== 'other') {
    assert.ok(result.rows.some((row) => row.label === 'udev property'), `${testCase.name}: property row`);
    assert.ok(result.rows.some((row) => row.label === 'Naming scheme'), `${testCase.name}: scheme row`);
  }
}
assert.equal(kinds.golden, 38, '38 golden cases');
assert.equal(kinds.boundary, 19, '19 boundary cases');
assert.equal(kinds.validation, 7, '7 validation cases');
assert.equal(record.testCases.length, 64, '64 catalog cases');

// ---- Page contract ---------------------------------------------------------------
assert.match(html, /<label class="f" for="pn-name"/);
assert.match(html, /<input class="num" id="pn-name"[^>]*value="enp0s31f6"/);
assert.match(html, /<button type="submit" id="pn-run">Decode name<\/button>/);
assert.match(html, /aria-live="polite"/);
assert.match(html, /min-height:46px/);
assert.match(html, /@media \(max-width:430px\)/);
assert.ok(!/on(?:click|input|change|submit)\s*=/.test(html), 'no inline event handlers');
assert.ok(!/<script[^>]+src=["'][^"']*(?:cdn|googleapis|unpkg)/i.test(html), 'no CDN script');
const inline = html.slice(html.indexOf(startMarker));
assert.ok(!/fetch\(|XMLHttpRequest/.test(inline), 'the page script makes no network calls');

console.log('predictable interface name decoder: 64 catalog cases, 38 golden, 19 boundary, 7 refusals, systemd manual vectors, 8192 PCI addresses, suffix round trips and page contract pass');
