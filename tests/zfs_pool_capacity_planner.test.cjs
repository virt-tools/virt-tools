/* ZFS pool capacity planner: the vdev parity arithmetic against an independent
   exact-byte oracle, the slop reserve's floor, cap and half-pool rule, the unit
   conversions, the refusals, the catalog cases and the page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'zfs-pool-capacity-planner';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* zfs-pool-core:start */';
const endMarker = '/* zfs-pool-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(core), 'the core stays free of DOM access');
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = ZFSPoolCore;', sandbox);
const C = sandbox.module.exports;

const plan = (input) => JSON.parse(JSON.stringify(C.calculate(input)));
const refused = (input) => {
  try { C.calculate(input); } catch (error) { return error.message; }
  return null;
};
const close = (actual, expected, where, tolerance = 1e-9) => {
  const limit = tolerance * Math.max(1, Math.abs(expected));
  assert.ok(Math.abs(actual - expected) <= limit, where + ': ' + actual + ' != ' + expected);
};

// ---- Independent oracle: exact bytes in BigInt, then to TiB in floating point.
const TIB = 1099511627776n;
const UNIT_BYTES = { tb: 1000000000000n, tib: TIB, gb: 1000000000n, gib: 1073741824n };
const SLOP_MIN_BYTES = 128n * 1048576n;          // 128 MiB
const SLOP_MAX_BYTES = 128n * 1073741824n;       // 128 GiB
const PARITY = { stripe: 0, mirror: null, raidz1: 1, raidz2: 2, raidz3: 3 };

function oracle({ vdev, vdevs, disks, size, unit }) {
  // Accept a decimal comma and a fractional size by scaling to an integer.
  const text = String(size).replace(',', '.');
  const [whole, frac = ''] = text.split('.');
  const scale = 10n ** BigInt(frac.length);
  const sizeUnits = BigInt(whole + frac);            // size in 10^-frac.length units
  const diskBytes = sizeUnits * UNIT_BYTES[unit] / scale;
  const n = BigInt(disks);
  const v = BigInt(vdevs);
  const parity = PARITY[vdev];
  const data = vdev === 'stripe' ? n : vdev === 'mirror' ? 1n : n - BigInt(parity);
  const raw = v * n * diskBytes;
  const pre = v * data * diskBytes;
  const computed = pre / 32n;
  const clamped = computed < SLOP_MIN_BYTES ? SLOP_MIN_BYTES : computed > SLOP_MAX_BYTES ? SLOP_MAX_BYTES : computed;
  const slop = clamped > pre / 2n ? pre / 2n : clamped;
  const usable = pre - slop;
  return {
    rawTiB: Number(raw) / Number(TIB),
    preSlopTiB: Number(pre) / Number(TIB),
    slopTiB: Number(slop) / Number(TIB),
    usableTiB: Number(usable) / Number(TIB),
    dataDisks: Number(data),
    disksTotal: Number(n * v),
    tolerance: vdev === 'stripe' ? 0 : vdev === 'mirror' ? Number(n - 1n) : parity,
    efficiencyPercent: Number(usable) / Number(raw) * 100
  };
}

// ---- The default layout: one RAIDZ2 vdev of six 8 TB disks.
const base = plan({ vdev: 'raidz2', vdevs: '1', disks: '6', size: '8', unit: 'tb' });
const baseOracle = oracle({ vdev: 'raidz2', vdevs: '1', disks: '6', size: '8', unit: 'tb' });
close(base.rawTiB, baseOracle.rawTiB, 'raw TiB');
close(base.preSlopTiB, baseOracle.preSlopTiB, 'usable before slop');
close(base.usableTiB, baseOracle.usableTiB, 'usable TiB');
assert.equal(base.slopTiB, 0.125, '1/32 of 29.1 TiB exceeds 128 GiB, so the cap applies');
assert.equal(base.headline, '28.979 TiB');
assert.equal(base.slopText, '128 GiB');
assert.equal(base.usableTbText, '31.863');
assert.equal(base.tolerance, 2);
assert.equal(base.disksTotal, 6);
assert.equal(base.dataDisks, 4);
assert.deepEqual(base.warnings, [], 'the default layout needs no warning');
assert.match(base.summary, /each vdev survives 2 disk failures/);
assert.match(plan({ vdev: 'mirror', vdevs: '2', disks: '2', size: '8', unit: 'tb' }).summary, /usable after mirror copies and the slop reserve/);
assert.match(plan({ vdev: 'raidz1', vdevs: '1', disks: '4', size: '8', unit: 'tb' }).summary, /usable after parity and the slop reserve/);
assert.match(plan({ vdev: 'stripe', vdevs: '1', disks: '1', size: '8', unit: 'tb' }).summary, /with no redundancy/);
assert.equal(base.explanation.length, 5);

// ---- The four layouts, all four units, checked against the oracle.
const layouts = ['stripe', 'mirror', 'raidz1', 'raidz2', 'raidz3'];
const units = ['tb', 'tib', 'gb', 'gib'];
let checked = 0;
for (const vdev of layouts) {
  for (const unit of units) {
    for (const disks of [1, 2, 3, 4, 6, 9, 16]) {
      for (const vdevs of [1, 3, 32]) {
        for (const size of ['0.5', '2', '8', '8,5', '20']) {
          const input = { vdev, vdevs: String(vdevs), disks: String(disks), size, unit };
          let result;
          try { result = plan(input); } catch (error) {
            // Only the documented structural and range refusals are acceptable here.
            assert.match(error.message, /needs at least|holds exactly one disk|disk capacity must be between/);
            continue;
          }
          const expect = oracle({ vdev, vdevs, disks, size, unit });
          close(result.rawTiB, expect.rawTiB, `${vdev}/${unit}/${disks}x${vdevs}/${size} raw`);
          close(result.preSlopTiB, expect.preSlopTiB, `${vdev}/${unit}/${disks}x${vdevs}/${size} pre`);
          close(result.slopTiB, expect.slopTiB, `${vdev}/${unit}/${disks}x${vdevs}/${size} slop`);
          close(result.usableTiB, expect.usableTiB, `${vdev}/${unit}/${disks}x${vdevs}/${size} usable`);
          close(result.efficiencyPercent, expect.efficiencyPercent, `${vdev}/${unit}/${disks}x${vdevs}/${size} efficiency`);
          assert.equal(result.disksTotal, expect.disksTotal);
          assert.equal(result.tolerance, expect.tolerance);
          checked += 1;
        }
      }
    }
  }
}
assert.ok(checked > 500, 'the oracle sweep covers the layout space; ran ' + checked);

// ---- The slop reserve: 1/32 when it fits, a 128 GiB ceiling, a 128 MiB floor and half the pool.
const slopCase = (preTiB) => C.calculate({
  vdev: 'stripe', vdevs: '1', disks: '1', size: String(preTiB), unit: 'tib'
});
assert.equal(slopCase(0.48828125).slopTiB, 0.48828125 / 32, 'a 0.49 TiB pool keeps 1/32, above the floor');
assert.equal(slopCase(1).slopTiB, 1 / 32);
assert.equal(slopCase(2).slopTiB, 0.0625, 'a 2 TiB pool sits exactly on 1/32');
// 200 GiB: 1/32 is 6.25 GiB, above 128 MiB, so 1/32 applies.
close(slopCase(200 / 1024).slopTiB, (200 / 1024) / 32, 'a 200 GiB pool keeps 1/32');
// A 1 GiB striped vdev is the smallest accepted capacity: 1/32 is 32 MiB, so the floor applies.
const floor = slopCase(1 / 1024);
close(floor.slopTiB, 128 / 1048576, 'the 128 MiB floor');
assert.equal(floor.slopText, '128 MiB');
assert.match(floor.explanation[3], /below the 128 MiB floor/);
// 8 TiB: 1/32 is 0.25 TiB, above 128 GiB, so the ceiling applies.
const capped = slopCase(8);
assert.equal(capped.slopTiB, 0.125, 'the 128 GiB ceiling');
assert.match(capped.explanation[3], /the 128 GiB cap applies/);
// The half-pool rule is a defensive floor below any accepted disk size, so check it on the helper.
const half = C.slopOf(0.00008); // 83.9 MiB: 1/32 is 2.6 MiB, the floor is 128 MiB, half is 41.9 MiB
close(half.actual, 0.00004, 'never more than half the pool');
close(half.computed, 0.00008 / 32, 'the unclamped 1/32 share is still reported');

// ---- Units are exact factors: 1 TiB, 1000 GB, 1024 GiB and 1.099511627776 TB are one pool.
const same = (unit, size) => C.calculate({ vdev: 'stripe', vdevs: '1', disks: '1', size, unit }).rawTiB;
close(same('tib', '1'), 1, 'tib');
close(same('gb', '1000'), 1000e9 / 2 ** 40, 'gb');
close(same('gib', '1024'), 1, 'gib');
close(same('tb', '1.099511627776'), 1, 'tb');
assert.equal(C.calculate({ vdev: 'stripe', vdevs: '1', disks: '1', size: '1', unit: 'tb' }).rawText, '0.909');
assert.equal(C.calculate({ vdev: 'stripe', vdevs: '1', disks: '1', size: '1', unit: 'tb' }).rawTbText, '1');

// ---- Refusals name the field and the limit instead of clamping.
assert.equal(refused({ vdev: 'raidz4', vdevs: '1', disks: '6', size: '8', unit: 'tb' }),
  'Choose mirror, RAIDZ1, RAIDZ2, RAIDZ3 or single-disk vdevs.');
assert.equal(refused({ vdev: 'raidz2', vdevs: '1', disks: '2', size: '8', unit: 'tb' }),
  'A RAIDZ2 vdev needs at least 3 disks (one more than its 2 parity disks); got 2.');
assert.equal(refused({ vdev: 'raidz1', vdevs: '1', disks: '1', size: '8', unit: 'tb' }),
  'A RAIDZ1 vdev needs at least 2 disks (one more than its 1 parity disk); got 1.');
assert.equal(refused({ vdev: 'raidz3', vdevs: '1', disks: '3', size: '8', unit: 'tb' }),
  'A RAIDZ3 vdev needs at least 4 disks (one more than its 3 parity disks); got 3.');
assert.equal(refused({ vdev: 'mirror', vdevs: '1', disks: '1', size: '8', unit: 'tb' }),
  'A mirror needs at least 2 disks per vdev; got 1.');
assert.equal(refused({ vdev: 'stripe', vdevs: '1', disks: '2', size: '8', unit: 'tb' }),
  'A single-disk vdev holds exactly one disk; set disks per vdev to 1 or pick another layout.');
assert.equal(refused({ vdev: 'raidz2', vdevs: '0', disks: '6', size: '8', unit: 'tb' }),
  'The number of vdevs must be between 1 and 32; got 0.');
assert.equal(refused({ vdev: 'raidz2', vdevs: '33', disks: '6', size: '8', unit: 'tb' }),
  'The number of vdevs must be between 1 and 32; got 33.');
assert.equal(refused({ vdev: 'raidz2', vdevs: '1.5', disks: '6', size: '8', unit: 'tb' }),
  'The number of vdevs must be a whole number; got 1.5.');
assert.equal(refused({ vdev: 'raidz2', vdevs: '1', disks: '17', size: '8', unit: 'tb' }),
  'Disks per vdev must be between 1 and 16; got 17.');
assert.equal(refused({ vdev: 'raidz2', vdevs: '1', disks: 'six', size: '8', unit: 'tb' }),
  'The disks per vdev must be a number; got "six".');
assert.equal(refused({ vdev: 'raidz2', vdevs: '1', disks: '6', size: '0.0005', unit: 'tib' }),
  'The disk capacity must be between 1 GiB (0.000977 TiB) and 200 TiB (220 TB); got 0.0005 TiB.');
assert.equal(refused({ vdev: 'raidz2', vdevs: '1', disks: '6', size: '201', unit: 'tib' }),
  'The disk capacity must be between 1 GiB (0.000977 TiB) and 200 TiB (220 TB); got 201 TiB.');
assert.equal(refused({ vdev: 'raidz2', vdevs: '1', disks: '6', size: '', unit: 'tb' }),
  'Enter a disk capacity in TB.');
assert.equal(refused({ vdev: 'raidz2', vdevs: '1', disks: '6', size: '8', unit: 'pb' }),
  'Choose TB, TiB, GB or GiB for the disk capacity.');
assert.equal(refused({ vdev: 'raidz2', vdevs: '1', disks: '6', size: '8 TB', unit: 'tb' }),
  'The disk capacity must be a number; got "8 TB".');
assert.equal(refused({ vdev: 'raidz2', vdevs: '1', disks: '6', size: '-8', unit: 'tb' }),
  'The disk capacity must be a number; got "-8".');

// ---- Warnings carry the documented guidance, and only where it applies.
assert.equal(plan({ vdev: 'raidz2', vdevs: '1', disks: '12', size: '8', unit: 'tb' }).warnings[0],
  'RAIDZ is usually set up with 3 to 9 disks per vdev for read and write performance; this vdev has 12.');
assert.match(plan({ vdev: 'stripe', vdevs: '1', disks: '1', size: '8', unit: 'tb' }).warnings[0], /no redundancy/);
assert.match(plan({ vdev: 'mirror', vdevs: '2', disks: '2', size: '8', unit: 'tb' }).warnings[0], /not pooled into a larger tolerance/);
assert.equal(plan({ vdev: 'raidz2', vdevs: '1', disks: '6', size: '8', unit: 'tb' }).warnings.length, 0);

// ---- Every catalog case replays against this core.
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record present');
for (const testCase of record.testCases) {
  if (testCase.expected.error) {
    assert.equal(refused(testCase.input), testCase.expected.error, testCase.name);
    continue;
  }
  const result = plan(testCase.input);
  for (const [key, value] of Object.entries(testCase.expected)) {
    if (typeof value === 'number') {
      const decimals = (String(value).split('.')[1] || '').length;
      close(result[key], value, testCase.name + ' ' + key, 0.5 * Math.pow(10, -decimals) + 1e-9);
    } else {
      assert.equal(result[key], value, testCase.name + ' ' + key);
    }
  }
}

// ---- The page contract: labelled controls, explicit button types, no external fetch.
const markup = html.replace(/<script(?![^>]*\bsrc=)[^>]*>[\s\S]*?<\/script>/gi, '');
for (const id of ['in-vdev', 'in-unit', 'in-vdevs', 'in-disks', 'in-size']) {
  assert.match(markup, new RegExp('label for="' + id + '"'), 'label for ' + id);
  assert.match(markup, new RegExp('id="' + id + '"'), 'control ' + id);
}
for (const id of ['calculate', 'example', 'reset']) {
  assert.match(markup, new RegExp('<button id="' + id + '"[^>]*type="(submit|button)"'), 'button type ' + id);
}
assert.match(markup, /role="status" aria-live="polite"/);
assert.match(markup, /role="alert"/);
assert.match(markup, /min-height:44px/, 'controls stay at the 44 px touch target');
assert.match(markup, /<h3 id="warnings-title" hidden>Layout notes<\/h3>/, 'the notes heading starts hidden');
assert.match(markup, /<ul id="warnings" class="warnings" hidden><\/ul>/, 'the notes list starts hidden');
assert.match(html, /function showWarnings\(visible\)\{/, 'the notes toggle exists');
assert.match(markup, /@media\(max-width:520px\)\{\.grid\{grid-template-columns:1fr\}/, 'the grid collapses on a phone');
assert.ok(!/https?:\/\//.test(markup), 'no external URL in the markup');
assert.ok(!/on(?:click|input|change|submit)=/i.test(markup), 'no inline event handlers');
for (const src of html.matchAll(/<script\b[^>]*\bsrc="([^"]+)"/g)) {
  assert.match(src[1], /^\/assets\//, 'scripts load from the same origin');
}
assert.match(html, /id="site-header"/);

console.log('zfs pool capacity planner: ' + checked + ' oracle cases, ' + record.testCases.length + ' catalog cases, page contract OK');
