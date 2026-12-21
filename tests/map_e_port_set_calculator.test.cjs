/* Regression checks for the MAP-E Port Set Calculator: the catalog cases, the
   bit-field layout re-derived by enumeration, the range table, the refusals and
   the page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'map-e-port-set-calculator';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const start = html.indexOf('/* mape-port-core:start */');
const end = html.indexOf('/* mape-port-core:end */');
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + '/* mape-port-core:end */'.length);
assert.ok(!/document\.|window\.|fetch\(|localStorage|XMLHttpRequest/.test(core),
  'the core stays free of DOM, storage and network access');

const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = MapEPortCore;', sandbox);
const C = sandbox.module.exports;

const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record missing');
assert.equal(record.name, 'MAP-E Port Set Calculator');
assert.equal(record.category, 'Networking', 'category');
assert.equal(record.subcategory, 'Planning', 'subcategory');
assert.equal(record.risk, 'low', 'risk');
assert.equal(record.maturity, 'draft');
assert.equal(record.reviewedAt, null);
assert.equal(record.listed, true);
assert.equal(record.legacyCategory, null);
assert.equal(new Set(record.tags).size, record.tags.length, 'duplicate tags');
assert.equal(new Set(record.aliases).size, record.aliases.length, 'duplicate aliases');
assert.ok(record.method.length > 1500, 'method documents the model and its limits');
for (const phrase of ['RFC 7597', 'offset bits (A)', 'j bits', 'EA-bit length', 'system ports',
  '1,232-1,235', '64,720-64,723', 'A=0 block', 'sharing ratio']) {
  assert.ok(record.method.includes(phrase), 'method names ' + phrase);
}
assert.ok(!/bearer|feedback/i.test(JSON.stringify(record)), 'no feedback identifiers');
assert.equal(record.sources.length, 1);
assert.equal(record.sources[0].url, 'https://www.rfc-editor.org/rfc/rfc7597.txt');
assert.ok(/^RFC 7597/.test(record.sources[0].title), 'RFC 7597 cited');
assert.equal(record.testCases.filter((testCase) => testCase.kind === 'golden').length, 11);
assert.equal(record.testCases.filter((testCase) => testCase.kind === 'validation').length, 14);

// ---- Uniqueness: one record, one page, and nothing else claims the capability.
assert.equal(catalog.tools.filter((tool) => tool.slug === slug).length, 1);
assert.equal(catalog.tools.filter((tool) => tool.name === record.name).length, 1);
const rivals = catalog.tools.filter((tool) => /\bmap-e\b|\bpsid\b|port set|port-set/i.test(
  [tool.slug, tool.name, tool.description, (tool.tags || []).join(' '), (tool.aliases || []).join(' ')].join(' ')));
assert.deepEqual(rivals.map((tool) => tool.slug).sort(), ['map-e-port-set-calculator', 'map-ipv6-address-calculator'],
  'only the MAP-E port set and the MAP address records claim the mapping surface');
const addressRival = catalog.tools.find((tool) => tool.slug === 'map-ipv6-address-calculator');
assert.match(addressRival.method, /does not model the port set/, 'the address tool leaves ports to this page');
assert.equal(fs.readdirSync(path.join(root, 'frontend/tools')).filter((name) => name === slug).length, 1);

// ---- Catalog totals and the Networking count.
assert.equal(catalog.tools.length, 3131, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed !== false).length, 2869, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Networking').length, 83, 'Networking count');

const close = (actual, expected, message) => {
  assert.ok(Number.isFinite(actual), `${message}: not a finite number`);
  assert.ok(Math.abs(actual - expected) < 1e-6, `${message}: ${actual} vs ${expected}`);
};

for (const testCase of record.testCases) {
  const label = testCase.name;
  if (testCase.expected.error) {
    assert.throws(
      () => C.calculate(testCase.input),
      (error) => {
        assert.equal(error.message, testCase.expected.error, `${label}: wrong refusal`);
        return true;
      },
      `${label}: expected a refusal`
    );
    continue;
  }
  const result = C.calculate(testCase.input);
  const want = testCase.expected;
  assert.equal(result.bits, want.bits, `${label}: PSID length`);
  assert.equal(result.suffixBits, want.suffixBits, `${label}: suffix bits`);
  assert.equal(result.ranges, want.ranges, `${label}: ranges`);
  assert.equal(result.portsPerRange, want.portsPerRange, `${label}: ports per range`);
  assert.equal(result.ports, want.ports, `${label}: ports`);
  assert.equal(result.excluded, want.excluded, `${label}: excluded`);
  assert.equal(result.interval, want.interval, `${label}: interval`);
  assert.equal(result.sharing, want.sharing, `${label}: sharing`);
  assert.equal(result.firstRange.start, want.firstStart, `${label}: first range`);
  assert.equal(result.lastRange.start, want.lastStart, `${label}: last range`);
  assert.equal(result.headline, want.headline, `${label}: headline`);
  close(result.coverage, want.coverage, `${label}: coverage`);
  assert.equal(result.ranges * result.portsPerRange, result.ports, `${label}: ranges multiply out`);
  assert.equal(result.ports + result.excluded, 65536, `${label}: the address is fully accounted for`);
  if (want.membership === undefined) {
    assert.equal(result.membership, null, `${label}: no membership without a port`);
  } else {
    assert.equal(result.membership.port, want.membership.port, `${label}: port`);
    assert.equal(result.membership.inSet, want.membership.inSet, `${label}: membership`);
    if (want.membership.inSet) {
      assert.equal(result.membership.range, want.membership.range, `${label}: range index`);
      assert.equal(result.membership.start, want.membership.start, `${label}: range start`);
      assert.equal(result.membership.end, want.membership.end, `${label}: range end`);
      assert.equal(result.membership.reason, null, `${label}: no refusal reason when inside`);
    } else {
      assert.equal(result.membership.range, null, `${label}: no range outside the set`);
      assert.ok(typeof result.membership.reason === 'string' && result.membership.reason.length > 20,
        `${label}: the refusal is explained`);
    }
  }
}

// ---- Defaults are the page's own starting point and the RFC's worked example.
const baseline = C.calculate({});
assert.equal(baseline.v4Prefix, 24);
assert.equal(baseline.eaBits, 16);
assert.equal(baseline.offset, 6);
assert.equal(baseline.psid, 0x34);
assert.equal(baseline.psidHex, '0x34');
assert.equal(baseline.bits, 8);
assert.equal(baseline.jBits, 2);
assert.equal(baseline.ports, 252);
assert.equal(baseline.interval, 1024);
assert.equal(JSON.stringify(baseline.firstRange), JSON.stringify({ index: 1, start: 1232, end: 1235, size: 4 }));
assert.equal(JSON.stringify(baseline.lastRange), JSON.stringify({ index: 63, start: 64720, end: 64723, size: 4 }));
assert.equal(baseline.list.length, 63, 'the whole table fits at the default');
assert.equal(baseline.truncated, false);
assert.equal(baseline.advisories.length, 0, 'the default set has nothing to warn about');

// ---- The layout re-derived from the bit fields, port by port.
const owned = (offset, bits, psid) => {
  const jBits = 16 - offset - bits;
  const ports = [];
  for (let port = 0; port <= 65535; port += 1) {
    if (offset > 0 && (port >>> (bits + jBits)) === 0) continue;
    if (((port >>> jBits) & ((1 << bits) - 1)) !== psid) continue;
    ports.push(port);
  }
  return ports;
};
const expand = (list) => list.flatMap((row) => {
  const ports = [];
  for (let port = row.start; port <= row.end; port += 1) ports.push(port);
  return ports;
});
for (const probe of [
  { v4Prefix: '24', eaBits: '16', offset: '6', psid: '0x34' },
  { v4Prefix: '24', eaBits: '16', offset: '4', psid: '0x0A' },
  { v4Prefix: '24', eaBits: '16', offset: '0', psid: '0x34' },
  { v4Prefix: '24', eaBits: '12', offset: '3', psid: '0x0A' },
]) {
  const result = C.calculate(probe);
  const want = owned(result.offset, result.bits, result.psid);
  assert.equal(result.ports, want.length, 'enumerated port count');
  assert.equal(result.ranges * result.portsPerRange, want.length, 'ranges x ports per range');
  const actual = Array.from(expand(result.list));
  assert.deepEqual(actual, want, `range table matches the enumeration for ${JSON.stringify(probe)}`);
  for (let index = 1; index < result.list.length; index += 1) {
    const previous = result.list[index - 1];
    const row = result.list[index];
    assert.equal(row.index, previous.index + 1, 'range indices are consecutive');
    assert.equal(row.start - previous.start, result.interval, 'ranges step by the interval');
    assert.equal(row.end, row.start + result.portsPerRange - 1, 'each range spans the ports per range');
  }
  assert.equal(result.lastRange.start, result.list[result.list.length - 1].start, 'the last range closes the table');
  for (const row of result.list) {
    assert.equal(row.size, result.portsPerRange, 'every range is the same size');
  }
}

// ---- Membership agrees with the enumeration at both ends of every range.
const check = C.calculate({ port: '1232' }).membership;
assert.equal(check.inSet, true);
assert.equal(check.a, 1);
assert.equal(check.offsetInRange, 0);
assert.equal(JSON.stringify(C.calculate({ port: '1235' }).membership.offsetInRange), '3');
assert.equal(C.calculate({ port: '1236' }).membership.inSet, false, 'the port after the range belongs elsewhere');
assert.equal(C.calculate({ port: '1024' }).membership.inSet, false, 'PSID 0x00 is another subscriber');
assert.match(C.calculate({ port: '1024' }).membership.reason, /PSID 0x00/);
assert.equal(C.calculate({ port: '80' }).membership.inSet, false, 'port 80 sits in the A=0 block');
assert.match(C.calculate({ port: '80' }).membership.reason, /A=0 block of 1,024 ports/);
assert.equal(C.calculate({ port: '64723' }).membership.range, 63, 'the last range is reachable');
assert.equal(C.calculate({ offset: '0', port: '13312' }).membership.inSet, true, 'offset 0 keeps port 80 too');
assert.equal(C.calculate({ offset: '0', port: '80' }).membership.inSet, false, 'PSID 0x34 at offset 0 starts at 13,312');

// ---- Table truncation for a wide offset.
const wide = C.calculate({ eaBits: '24', offset: '8', v4Prefix: '16', psid: '0x34' });
assert.equal(wide.bits, 8);
assert.equal(wide.ranges, 255);
assert.equal(wide.list.length, C.TABLE_CAP, 'a wide table stops at the cap');
assert.equal(wide.truncated, true);
assert.equal(wide.lastRange.index, 255, 'the last range is still reported');
assert.equal(wide.lastRange.start, 255 * wide.interval + 0x34 * wide.portsPerRange);

// ---- Advisories fire on the conditions they describe.
const offsetZero = C.calculate({ offset: '0' });
assert.ok(offsetZero.advisories.some((text) => /starts at port 0/.test(text)), 'offset 0 keeps the system ports');
const offsetFour = C.calculate({ offset: '4' });
assert.ok(offsetFour.advisories.some((text) => /excludes only ports below 4,096/.test(text)), 'a short offset is named');
assert.ok(!baseline.advisories.some((text) => /excludes only ports/.test(text)), 'the default offset is not flagged');
const unshared = C.calculate({ eaBits: '8', psid: '0' });
assert.ok(unshared.advisories.some((text) => /no address sharing/.test(text)), 'a 0-bit PSID is named');
const narrow = C.calculate({ eaBits: '18', psid: '0x155' });
assert.equal(narrow.ports, 63);
assert.ok(narrow.advisories.some((text) => /little room/.test(text)), 'a tiny set is flagged');

// ---- Numeric inputs are accepted exactly like strings.
const numeric = C.calculate({ v4Prefix: 24, eaBits: 16, offset: 6, psid: 0x34, port: 1232 });
assert.equal(numeric.ports, baseline.ports);
assert.equal(numeric.membership.inSet, true);

// ---- Page contract: one h1, labelled controls, a live result and no remote assets.
assert.equal((html.match(/<h1>/g) || []).length, 1, 'one h1');
for (const id of ['v4-prefix', 'ea-bits', 'psid-offset', 'psid', 'test-port']) {
  assert.ok(html.includes(`id="${id}"`), `input ${id} exists`);
  assert.ok(new RegExp(`<label for="${id}">`).test(html), `label for ${id}`);
}
assert.ok(/id="mape-out"[^>]*aria-live="polite"/.test(html), 'the result is announced');
assert.ok(/id="mape-err" role="alert"/.test(html), 'the error is an alert');
assert.ok(html.includes('min-height:46px'), 'controls keep a 44 px touch target');
assert.ok(!/https?:\/\//.test(html), 'no remote assets or links in the page');
assert.ok(html.includes('<script src="/assets/app.js"></script>'), 'the shared shell loads');
assert.ok(!/onclick=/.test(html), 'no inline event handlers');
assert.ok(!/class="back"|Back to all tools/.test(html), 'the shell owns the back link');
assert.ok(html.includes('<meta name="description"'), 'the page is described');
