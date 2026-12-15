/* Regression checks for the systemd-networkd .netdev builder core: catalog
   cases, the published unit-file shape, validation rules and the page's
   offline contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'systemd-netdev-unit-builder';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const start = html.indexOf('/* systemd-netdev-core:start */');
const end = html.indexOf('/* systemd-netdev-core:end */');
assert.ok(start > -1 && end > start, 'netdev core markers missing');
const core = html.slice(start, end + '/* systemd-netdev-core:end */'.length);
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = SystemdNetdevCore;', sandbox);
const C = sandbox.module.exports;

const plain = (value) => JSON.parse(JSON.stringify(value));
const build = (input) => plain(C.build(input));
const failure = (input) => {
  try {
    build(input);
  } catch (error) {
    return error.message;
  }
  return null;
};

const base = (over) => Object.assign({
  kind: 'bridge',
  name: 'br0',
  priority: '10',
  mtu: '1500',
  stp: true,
  vlanFiltering: false,
  bondMode: 'active-backup',
  mii: '100',
  lacpRate: 'slow',
  vlanId: '20',
  protocol: '802.1Q'
}, over);

// ---- Library surface.
assert.deepEqual(Object.keys(C.KINDS).sort(), ['bond', 'bridge', 'vlan']);
assert.equal(C.BOND_MODES.length, 7);
assert.deepEqual(plain(C.LACP_RATES), ['slow', 'fast']);
assert.deepEqual(plain(C.PROTOCOLS), ['802.1Q', '802.1ad']);

// ---- Golden file: the default bridge.
const golden = build(base({}));
assert.equal(golden.kind, 'bridge');
assert.equal(golden.name, 'br0');
assert.equal(golden.filename, '10-br0.netdev');
assert.equal(golden.file, [
  '# /etc/systemd/network/10-br0.netdev',
  '[NetDev]',
  'Name=br0',
  'Kind=bridge',
  'MTU=1500',
  '',
  '[Bridge]',
  'STP=yes',
  'VLANFiltering=no',
  ''
].join('\n'));
assert.equal(golden.mtu, 1500);
assert.deepEqual(golden.warnings, []);
assert.deepEqual(golden.detail, [
  ['Spanning tree', 'on (STP=yes)'],
  ['VLAN filtering', 'off (VLANFiltering=no)']
]);

// ---- Golden file: VLAN without an MTU, a bond with 802.3ad.
const vlan = build(base({ kind: 'vlan', name: 'vlan4094', priority: '40', mtu: '', vlanId: '4094', protocol: '802.1ad' }));
assert.equal(vlan.filename, '40-vlan4094.netdev');
assert.equal(vlan.file, [
  '# /etc/systemd/network/40-vlan4094.netdev',
  '[NetDev]',
  'Name=vlan4094',
  'Kind=vlan',
  '',
  '[VLAN]',
  'Id=4094',
  'Protocol=802.1ad',
  ''
].join('\n'));
const bond = build(base({ kind: 'bond', name: 'bond0', bondMode: '802.3ad', mii: '2000', lacpRate: 'fast' }));
assert.match(bond.file, /^\[Bond\]$/m);
assert.match(bond.file, /^Mode=802\.3ad$/m);
assert.match(bond.file, /^MIIMonitorSec=2s$/m);
assert.match(bond.file, /^LACPTransmitRate=fast$/m);

// ---- Catalog cases replay exactly.
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record present');
assert.equal(record.listed, true);
assert.equal(record.category, 'System');
assert.equal(record.subcategory, 'Generation');
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.equal(record.reviewedAt, null);
assert.equal(record.sources.length, 3);
assert.match(record.sources[0].url, /systemd\.netdev\.html$/);
assert.match(record.sources[1].url, /systemd\.network\.html$/);
assert.match(record.sources[2].url, /systemd-networkd\.service\.html$/);
const counts = { golden: 0, boundary: 0, validation: 0 };
for (const testCase of record.testCases) {
  counts[testCase.kind] += 1;
  if (testCase.expected.error) {
    assert.equal(failure(testCase.input), testCase.expected.error, testCase.name);
  } else {
    const result = build(testCase.input);
    assert.equal(result.filename, testCase.expected.filename, testCase.name);
    assert.equal(result.file, testCase.expected.file, testCase.name);
    assert.deepEqual(result.warnings.map((warning) => warning.code), testCase.expected.warnings || [], testCase.name);
  }
}
assert.deepEqual(counts, { golden: 5, boundary: 3, validation: 13 });
assert.equal(record.testCases.length, 21);

// ---- Every file is a well-formed unit with only the keys this builder owns.
const KNOWN_SECTIONS = new Set(['NetDev', 'Bridge', 'Bond', 'VLAN']);
const KNOWN_KEYS = new Set(['Name', 'Kind', 'MTU', 'STP', 'VLANFiltering', 'Mode', 'MIIMonitorSec', 'LACPTransmitRate', 'Id', 'Protocol']);
const inspect = (result) => {
  const lines = result.file.split('\n');
  assert.equal(lines[lines.length - 1], '');
  assert.equal(lines[0], '# /etc/systemd/network/' + result.filename);
  assert.match(result.filename, /^\d{2}-[A-Za-z0-9_.:-]{1,15}\.netdev$/);
  const sections = [];
  const keys = [];
  let section = '';
  for (const line of lines.slice(1, -1)) {
    if (line === '') continue;
    const header = line.match(/^\[([A-Za-z]+)\]$/);
    if (header) {
      section = header[1];
      assert.ok(KNOWN_SECTIONS.has(section), `unknown section ${section}`);
      sections.push(section);
      continue;
    }
    const eq = line.indexOf('=');
    assert.ok(eq > 0, `line is not a directive: ${line}`);
    assert.ok(section !== '', `directive outside a section: ${line}`);
    const key = line.slice(0, eq);
    assert.ok(KNOWN_KEYS.has(key), `unknown key ${key}`);
    assert.ok(!keys.includes(key), `duplicate key ${key}`);
    keys.push(key);
  }
  assert.equal(sections[0], 'NetDev');
  assert.equal(sections.filter((name) => name === 'NetDev').length, 1);
  assert.match(result.file, /^Name=[A-Za-z0-9_.:-]{1,15}$/m);
  assert.match(result.file, new RegExp('^Kind=' + result.kind + '$', 'm'));
  return { sections, keys };
};

// ---- Sweep: every priority formats the same two-digit prefix.
for (let priority = 1; priority <= 99; priority += 1) {
  const result = build(base({ priority: String(priority) }));
  const prefix = String(priority).padStart(2, '0');
  assert.equal(result.filename, `${prefix}-br0.netdev`, `priority ${priority}`);
  assert.equal(result.file.split('\n')[0], `# /etc/systemd/network/${prefix}-br0.netdev`);
  inspect(result);
}

// ---- Sweep: name rules, the MTU switch and bridge booleans.
const goodNames = ['br0', 'br-lan', 'bond0', 'vlan.20', 'br_lan', 'a', 'abcdefghijklmno'];
for (const name of goodNames) {
  assert.equal(build(base({ name })).name, name);
}
const badNames = ['br 0', 'br/0', 'abcdefghijklmnop', '..', '.', 'br\t0', 'br"0'];
for (const name of badNames) {
  assert.equal(failure(base({ name })), `Enter the device name as 1 to 15 characters using letters, digits, dot, underscore, colon or hyphen; "${name}" is not one.`);
}
for (const mtu of ['', '   ', '576', '1500', '9000']) {
  const result = build(base({ mtu }));
  if (mtu.trim() === '') assert.ok(!result.file.includes('MTU='), 'blank MTU is omitted');
  else assert.ok(result.file.includes(`MTU=${mtu.trim()}\n`), `MTU ${mtu} kept`);
  inspect(result);
}
for (const stp of [true, false]) {
  for (const vlanFiltering of [true, false]) {
    const result = build(base({ stp, vlanFiltering }));
    assert.ok(result.file.includes(`STP=${stp ? 'yes' : 'no'}\n`));
    assert.ok(result.file.includes(`VLANFiltering=${vlanFiltering ? 'yes' : 'no'}\n`));
    assert.equal(result.warnings.some((warning) => warning.code === 'stp'), !stp);
  }
}
assert.deepEqual(build(base({ mtu: '9000' })).warnings.map((w) => w.code), ['jumbo']);
assert.deepEqual(build(base({ stp: false, mtu: '9000' })).warnings.map((w) => w.code), ['stp', 'jumbo']);

// ---- Sweep: every bond mode, LACP only in 802.3ad, MII span formatting.
for (const mode of C.BOND_MODES) {
  for (const mii of ['10', '100', '1000', '2000', '60000']) {
    const result = build(base({ kind: 'bond', name: 'bond0', mtu: '', bondMode: mode, mii, lacpRate: 'fast' }));
    const { sections } = inspect(result);
    assert.deepEqual(sections, ['NetDev', 'Bond']);
    assert.match(result.file, new RegExp(`^Mode=${mode.replace(/[.]/g, '\\.')}$`, 'm'));
    const ms = Number(mii);
    const span = ms % 1000 === 0 ? `${ms / 1000}s` : `${ms}ms`;
    assert.match(result.file, new RegExp(`^MIIMonitorSec=${span}$`, 'm'));
    assert.equal(result.file.includes('LACPTransmitRate='), mode === '802.3ad');
  }
}

// ---- Sweep: VLAN IDs 0 to 4095, reserved values refused, VLAN 1 warns.
let accepted = 0;
for (let id = 0; id <= 4095; id += 1) {
  const input = base({ kind: 'vlan', name: 'vlan' + id, mtu: '', vlanId: String(id), protocol: '802.1Q' });
  if (id === 0 || id === 4095) {
    assert.equal(failure(input), `Enter the VLAN ID as a whole number from 1 to 4094; ${id} is outside that range.`);
    continue;
  }
  accepted += 1;
  const result = build(input);
  assert.match(result.file, new RegExp(`^Id=${id}$`, 'm'));
  assert.equal(result.warnings.some((warning) => warning.code === 'vlan1'), id === 1);
  inspect(result);
}
assert.equal(accepted, 4094);
for (const protocol of ['802.1Q', '802.1ad']) {
  assert.ok(build(base({ kind: 'vlan', protocol })).file.includes(`Protocol=${protocol}\n`));
}
assert.equal(failure(base({ kind: 'vlan', protocol: '802.1QinQ' })), 'Choose a VLAN protocol from the list.');
assert.equal(failure(base({ kind: 'vlan', vlanId: '4096' })), 'Enter the VLAN ID as a whole number from 1 to 4094; 4096 is outside that range.');

// ---- Validation surface.
assert.equal(failure(base({ kind: 'tap' })), 'Choose a device kind from the list.');
assert.equal(failure(base({ kind: 'bond', bondMode: 'round-robin' })), 'Choose a bond mode from the list.');
assert.equal(failure(base({ kind: 'bond', mii: '9' })), 'Enter the MII monitor interval as a whole number from 10 to 60000 ms; 9 is outside that range.');
assert.equal(failure(base({ kind: 'bond', mii: '1e3' })), 'Enter the MII monitor interval as a whole number from 10 to 60000 ms; "1e3" is not one.');
assert.equal(failure(base({ priority: '100' })), 'Enter the file priority as a whole number from 1 to 99; 100 is outside that range.');
assert.equal(failure(base({ mtu: 'abc' })), 'Enter the MTU as a whole number from 576 to 9000; "abc" is not one.');

// ---- Warning copy names the setting it is about.
assert.match(build(base({ stp: false })).warnings[0].text, /^STP=no/);
assert.match(build(base({ mtu: '9000' })).warnings[0].text, /An MTU above 1500/);
assert.match(build(base({ kind: 'vlan', vlanId: '1' })).warnings[0].text, /VLAN 1 is the default PVID/);
assert.match(build(base({ kind: 'bond', bondMode: 'broadcast' })).warnings[0].text, /Broadcast mode/);
assert.match(build(base({ kind: 'bond', bondMode: 'balance-alb' })).warnings[0].text, /^balance-alb/);

// ---- Catalog totals.
assert.equal(catalog.tools.length, 2996, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2734, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'System').length, 77, 'System count');
assert.equal(catalog.tools.filter((tool) => tool.slug === slug).length, 1, 'slug appears once');
const names = catalog.tools.map((tool) => tool.name);
assert.equal(names.filter((name) => name === record.name).length, 1, 'name appears once');
const token = slug.replace(/-/g, ' ');
assert.ok(!catalog.tools.some((tool) => tool.slug !== slug && (tool.aliases || []).some((alias) => alias.toLowerCase() === record.name.toLowerCase())), 'no alias carries the new name');

// ---- Page contract: one form, live regions, no storage, no network, no remote assets.
assert.match(html, /<title>[^<]*\.netdev Builder[^<]*<\/title>/);
assert.match(html, /<form id="netdev-form" novalidate>/);
assert.match(html, /id="out"[^>]*aria-live="polite"/);
assert.match(html, /id="err" role="alert" aria-live="polite"/);
assert.match(html, /min-height:46px/);
assert.equal((html.match(/<script(?![^>]*\bsrc=)/g) || []).length, 1, 'exactly one inline script');
assert.ok(!/\bfetch\s*\(/.test(html), 'page must not fetch');
assert.ok(!/XMLHttpRequest|WebSocket|EventSource/.test(html), 'page must not open a connection');
assert.ok(!/localStorage|sessionStorage|indexedDB/.test(html), 'page must not use storage');
assert.ok(!/eval\s*\(|new Function/.test(html), 'page must not evaluate strings');
assert.ok(!/https?:\/\//.test(html), 'page must not reference remote URLs');
assert.ok(!/class="[^"]*\bback\b/.test(html), 'no page-level back link');
assert.equal((html.match(/<select\b/g) || []).length, 4, 'kind, bond mode, LACP rate and protocol selects');
assert.equal((html.match(/<input type="text"/g) || []).length, 5, 'name, priority, MTU, MII and VLAN ID inputs');
assert.match(html, /VT_SYSTEMD_NETDEV_TEST/);
assert.match(html, /\[hidden\]\{display:none!important\}/);

console.log('systemd-networkd netdev builder: all checks passed');
