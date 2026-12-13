/* Regression checks for the CGNAT Port Block Planner: catalog cases, the block
   layout identities, the lookup boundaries, the advisories and the page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'cgnat-port-block-planner';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const start = html.indexOf('/* cgnat-core:start */');
const end = html.indexOf('/* cgnat-core:end */');
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + '/* cgnat-core:end */'.length);
assert.ok(!/document\.|window\.|fetch\(|localStorage|XMLHttpRequest/.test(core),
  'the core stays free of DOM, storage and network access');

const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = CgnatPortCore;', sandbox);
const C = sandbox.module.exports;

const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record missing');
assert.equal(record.name, 'CGNAT Port Block Planner');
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
for (const phrase of ['RFC 6888', 'REQ-4', 'RFC 6346', 'address-plus-port', 'reserved',
  'unused tail', 'mapping table', 'not a value either document fixes']) {
  assert.ok(record.method.includes(phrase), 'method names ' + phrase);
}
assert.ok(!/bearer|feedback/i.test(JSON.stringify(record)), 'no feedback identifiers');
assert.equal(record.sources.length, 2);
assert.ok(record.sources.every((source) => /^https:\/\/www\.rfc-editor\.org\/rfc\/rfc\d+\.txt$/.test(source.url)),
  'sources are the fetched RFC texts');
assert.ok(record.sources.some((source) => /^RFC 6888/.test(source.title)), 'RFC 6888 cited');
assert.ok(record.sources.some((source) => /^RFC 6346/.test(source.title)), 'RFC 6346 cited');
assert.equal(record.testCases.filter((testCase) => testCase.kind === 'golden').length, 13);
assert.equal(record.testCases.filter((testCase) => testCase.kind === 'validation').length, 13);

// ---- Uniqueness: one record, one page, and nothing else claims the same capability.
assert.equal(catalog.tools.filter((tool) => tool.slug === slug).length, 1);
assert.equal(catalog.tools.filter((tool) => tool.name === record.name).length, 1);
const rivals = catalog.tools.filter((tool) => /\bcgnat\b|carrier-grade nat|port block allocation|port-block allocation/i.test(
  [tool.slug, tool.name, tool.description, (tool.tags || []).join(' '), (tool.aliases || []).join(' ')].join(' ')));
assert.deepEqual(rivals.map((tool) => tool.slug), [slug], 'only the new record plans port blocks');

// ---- Catalog totals and the Networking count.
assert.equal(catalog.tools.length, 2938, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed !== false).length, 2676, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Networking').length, 75, 'Networking count');

const close = (actual, expected, message) => {
  assert.ok(Number.isFinite(actual), `${message}: not a finite number`);
  assert.ok(Math.abs(actual - expected) < 1e-6, `${message}: ${actual} vs ${expected}`);
};

for (const testCase of record.testCases) {
  const label = testCase.name;
  if (testCase.expected.error) {
    assert.throws(
      () => C.plan(testCase.input),
      (error) => {
        assert.equal(error.message, testCase.expected.error, `${label}: wrong refusal`);
        return true;
      },
      `${label}: expected a refusal`
    );
    continue;
  }
  const result = C.plan(testCase.input);
  const want = testCase.expected;
  assert.equal(result.usablePorts, want.usablePorts, `${label}: usable ports`);
  assert.equal(result.blocksPerAddress, want.blocksPerAddress, `${label}: blocks per address`);
  assert.equal(result.wastePerAddress, want.wastePerAddress, `${label}: waste per address`);
  assert.equal(result.totalBlocks, want.totalBlocks, `${label}: total blocks`);
  assert.equal(result.addressesNeeded, want.addressesNeeded, `${label}: addresses needed`);
  assert.equal(result.spareBlocks, want.spareBlocks, `${label}: spare blocks`);
  assert.equal(result.shortfall, want.shortfall, `${label}: shortfall`);
  close(result.utilisationPercent, want.utilisationPercent, `${label}: utilisation`);
  close(result.sharingRatio, want.sharingRatio, `${label}: sharing ratio`);
  assert.equal(result.status, want.status, `${label}: status`);
  if (want.lookup === undefined) {
    assert.equal(result.lookup, null, `${label}: no lookup without a port`);
  } else {
    assert.equal(JSON.stringify(result.lookup), JSON.stringify(want.lookup), `${label}: lookup`);
  }
  assert.equal(result.blocksPerAddress * result.block + result.wastePerAddress, result.usablePorts,
    `${label}: whole blocks plus waste cover the usable ports`);
  assert.equal(result.totalBlocks, result.addresses * result.blocksPerAddress, `${label}: capacity`);
}

// ---- Defaults are the page's own starting point.
const baseline = C.plan({});
assert.equal(baseline.addresses, 4);
assert.equal(baseline.block, 1024);
assert.equal(baseline.reserved, 1024);
assert.equal(baseline.subscribers, null);
assert.equal(baseline.lookup, null);
assert.equal(baseline.usablePorts, 64512, '65,536 - 1,024');
assert.equal(baseline.blocksPerAddress, 63);
assert.equal(baseline.wastePerAddress, 0, '1,024 divides 64,512 exactly');
assert.equal(baseline.totalBlocks, 252);
assert.equal(baseline.sharingRatio, 63);
assert.equal(baseline.status, 'capacity');
assert.equal(JSON.stringify(baseline.firstBlock), JSON.stringify({ start: 1024, end: 2047 }));
assert.equal(JSON.stringify(baseline.lastBlock), JSON.stringify({ start: 64512, end: 65535 }));
assert.equal(baseline.warnings.length, 0, 'the default plan has nothing to warn about');

// ---- The layout scales with the pool and with the block size.
const more = C.plan({ addresses: '8' });
assert.equal(more.totalBlocks, baseline.totalBlocks * 2, 'doubling the pool doubles the blocks');
assert.equal(more.blocksPerAddress, baseline.blocksPerAddress, 'address count does not change the layout');
const smaller = C.plan({ block: '512' });
assert.equal(smaller.blocksPerAddress, baseline.blocksPerAddress * 2, 'halving the block doubles the blocks');
assert.equal(smaller.firstBlock.start, baseline.firstBlock.start, 'the layout starts at the reserve');
assert.equal(smaller.lastBlock.end, baseline.lastBlock.end, 'both layouts end at port 65,535');
const none = C.plan({ reserved: '0' });
assert.equal(none.usablePorts, 65536);
assert.equal(none.firstBlock.start, 0, 'nothing reserved start of the pool');
assert.equal(none.blocksPerAddress, 64);

// ---- The lookup is exact at both ends of every block.
assert.equal(JSON.stringify(C.plan({ port: '2047' }).lookup), JSON.stringify({ port: 2047, blockIndex: 0, start: 1024, end: 2047 }));
assert.equal(JSON.stringify(C.plan({ port: '2048' }).lookup), JSON.stringify({ port: 2048, blockIndex: 1, start: 2048, end: 3071 }));
assert.throws(() => C.plan({ port: '1023' }), /inside the reserved range 0-1,023/,
  'the port below the reserve is refused');
const tail = C.plan({ addresses: '1', block: '1000', port: '65023' });
assert.equal(JSON.stringify(tail.lookup), JSON.stringify({ port: 65023, blockIndex: 63, start: 64024, end: 65023 }));
assert.equal(tail.wastePerAddress, 512);
assert.throws(() => C.plan({ addresses: '1', block: '1000', port: '65024' }), /512 ports left unused/,
  'the first unused port is refused');

// ---- Subscriber sizing: capacity, spare blocks and shortfall.
const spare = C.plan({ subscribers: '100' });
assert.equal(spare.status, 'fits');
assert.equal(spare.addressesNeeded, 2, 'ceil(100 / 63)');
assert.equal(spare.spareBlocks, 152);
assert.ok(spare.warnings.some((text) => /blocks unused in the pool/.test(text)), 'spare blocks are named');
const exact = C.plan({ subscribers: '252' });
assert.equal(exact.status, 'fits');
assert.equal(exact.spareBlocks, 0);
assert.equal(exact.shortfall, 0);
const over = C.plan({ subscribers: '1000' });
assert.equal(over.status, 'short');
assert.equal(over.addressesNeeded, 16, 'ceil(1000 / 63)');
assert.equal(over.shortfall, 748);
assert.ok(over.warnings.some((text) => /more public addresses/.test(text)), 'the shortfall is named');
assert.ok(!over.warnings.some((text) => /blocks unused in the pool/.test(text)), 'a short pool has no spare blocks');

// ---- Advisories.
assert.ok(C.plan({ block: '1000' }).warnings.some((text) => /ports unused on every address/.test(text)),
  'a remainder is reported');
assert.ok(C.plan({ block: '128' }).warnings.some((text) => /narrow/.test(text)), 'small blocks are flagged');
assert.ok(!C.plan({ block: '512' }).warnings.some((text) => /narrow/.test(text)), '512-port blocks are not narrow');
assert.ok(C.plan({ reserved: '0' }).warnings.some((text) => /well-known service ports/.test(text)),
  'zero reserve is flagged');
assert.ok(C.plan({ reserved: '1024' }).warnings.every((text) => !/well-known service ports/.test(text)),
  'the 1,024-port reserve is not flagged');

// ---- Numeric inputs are accepted exactly like strings.
const numeric = C.plan({ addresses: 4, block: 1024, reserved: 1024, subscribers: 100, port: 12345 });
assert.equal(numeric.totalBlocks, baseline.totalBlocks);
assert.equal(numeric.spareBlocks, spare.spareBlocks);
assert.equal(JSON.stringify(numeric.lookup), JSON.stringify(C.plan({ port: '12345' }).lookup));
assert.equal(C.plan({ reserved: '0', port: '0' }).lookup.blockIndex, 0, 'port 0 is allocatable when nothing is reserved');

// ---- Page contract: one h1, labelled controls, a live result and no remote assets.
assert.equal((html.match(/<h1>/g) || []).length, 1, 'one h1');
for (const id of ['addresses', 'block', 'reserved', 'subscribers', 'port']) {
  assert.ok(html.includes(`id="${id}"`), `input ${id} exists`);
  assert.ok(new RegExp(`<label for="${id}">`).test(html), `label for ${id}`);
}
assert.ok(/id="summary"[^>]*aria-live="polite"/.test(html), 'the summary is announced');
assert.ok(/id="error" role="alert"/.test(html), 'the error is an alert');
assert.ok(html.includes('min-height:44px'), 'controls keep a 44 px touch target');
assert.ok(!/https?:\/\//.test(html), 'no remote assets or links in the page');
assert.ok(html.includes('<script src="/assets/app.js"></script>'), 'the shared shell loads');
assert.ok(!/onclick=/.test(html), 'no inline event handlers');
