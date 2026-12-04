/* Ceph pool capacity planner: the replication and erasure-coding capacity
   arithmetic against an independent exact-byte oracle, the unit conversions,
   the fill and full-ratio figures, the refusals, the catalog cases and the
   page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'ceph-pool-capacity-planner';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* ceph-pool-core:start */';
const endMarker = '/* ceph-pool-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(core), 'the core stays free of DOM access');
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = CephPoolCore;', sandbox);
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
const FULL_PERCENT = 90n;

function oracle({ mode, osds, size, unit, k, m, fill }) {
  // Accept a decimal comma and fractional sizes by scaling to an integer.
  const text = String(size).replace(',', '.');
  const [whole, frac = ''] = text.split('.');
  const scale = 10n ** BigInt(frac.length);
  const sizeUnits = BigInt(whole + frac);
  const sizeBytes = sizeUnits * UNIT_BYTES[unit] / scale;
  const raw = BigInt(osds) * sizeBytes;
  const fillPercent = BigInt(fill);
  let effective, tolerance;
  if (mode === 'ec') {
    const data = BigInt(k);
    const coding = BigInt(m);
    effective = raw * data / (data + coding);
    tolerance = Number(m);
  } else {
    const copies = mode === 'replicated3' ? 3n : 2n;
    effective = raw / copies;
    tolerance = Number(copies - 1n);
  }
  const planned = effective * fillPercent / 100n;
  const full = effective * FULL_PERCENT / 100n;
  return {
    rawTiB: Number(raw) / Number(TIB),
    effectiveTiB: Number(effective) / Number(TIB),
    overheadTiB: Number(raw - effective) / Number(TIB),
    plannedTiB: Number(planned) / Number(TIB),
    fullTiB: Number(full) / Number(TIB),
    perOsdEffectiveTiB: Number(sizeBytes * (mode === 'ec' ? BigInt(k) : 1n) / (mode === 'ec' ? BigInt(k) + BigInt(m) : (mode === 'replicated3' ? 3n : 2n))) / Number(TIB),
    efficiencyPercent: Number(effective) / Number(raw) * 100,
    overheadPercent: (1 - Number(effective) / Number(raw)) * 100,
    plannedEfficiencyPercent: Number(planned) / Number(raw) * 100,
    tolerance,
    osds: Number(osds),
  };
}

// ---- The default three-replica plan: 12 OSDs of 16 TB.
const base = plan({ mode: 'replicated3', osds: '12', size: '16', unit: 'tb', fill: '85' });
const baseOracle = oracle({ mode: 'replicated3', osds: '12', size: '16', unit: 'tb', fill: '85' });
for (const key of ['rawTiB', 'effectiveTiB', 'overheadTiB', 'plannedTiB', 'fullTiB', 'perOsdEffectiveTiB', 'efficiencyPercent', 'overheadPercent', 'plannedEfficiencyPercent']) {
  close(base[key], baseOracle[key], 'default ' + key, 1e-9);
}
assert.equal(base.headline, '49.477 TiB');
assert.equal(base.tolerance, 2);
assert.equal(base.efficiencyText, '33.3');
assert.equal(base.plannedEfficiencyText, '28.3');
assert.deepEqual(base.warnings, [], 'three replicas of a normal size at 85% needs no warning');
assert.match(base.summary, /each object survives 2 lost copies/);
assert.match(plan({ mode: 'ec', osds: '12', size: '16', unit: 'tb', k: '4', m: '2', fill: '85' }).summary, /4\+2 erasure coding/);

// ---- Every mode and unit, checked against the oracle.
const modes = [
  ['replicated3', null, null],
  ['replicated2', null, null],
  ['ec', 2, 2],
  ['ec', 4, 2],
  ['ec', 8, 3],
  ['ec', 1, 2],
];
const units = ['tb', 'tib', 'gb', 'gib'];
let checked = 0;
for (const [mode, k, m] of modes) {
  for (const unit of units) {
    for (const osds of [2, 5, 12, 48]) {
      for (const size of ['1', '2', '4', '8,5', '16', '0.5']) {
        for (const fill of ['50', '70', '85', '90']) {
          const input = { mode, osds: String(osds), size, unit, fill };
          if (mode === 'ec') { input.k = String(k); input.m = String(m); }
          let result;
          try { result = plan(input); } catch (error) {
            assert.match(error.message, /must be between|must be a number/);
            continue;
          }
          const expect = oracle(input);
          close(result.rawTiB, expect.rawTiB, `${mode}/${unit}/${osds}/${size} raw`);
          close(result.effectiveTiB, expect.effectiveTiB, `${mode}/${unit}/${osds}/${size} effective`);
          close(result.overheadTiB, expect.overheadTiB, `${mode}/${unit}/${osds}/${size} overhead`);
          close(result.plannedTiB, expect.plannedTiB, `${mode}/${unit}/${osds}/${size} planned`);
          close(result.fullTiB, expect.fullTiB, `${mode}/${unit}/${osds}/${size} full`);
          close(result.perOsdEffectiveTiB, expect.perOsdEffectiveTiB, `${mode}/${unit}/${osds}/${size} per OSD`);
          close(result.efficiencyPercent, expect.efficiencyPercent, `${mode}/${unit}/${osds}/${size} efficiency`);
          assert.equal(result.tolerance, expect.tolerance);
          assert.equal(result.osds, expect.osds);
          checked += 1;
        }
      }
    }
  }
}
assert.ok(checked > 500, 'the oracle sweep covers the mode space; ran ' + checked);

// ---- Units are exact factors: 1 TiB, 1000 GB, 1024 GiB and 1.099511627776 TB are one OSD.
const oneOsd = (unit, size) => C.calculate({ mode: 'replicated2', osds: '1', size, unit, fill: '95' }).rawTiB;
close(oneOsd('tib', '1'), 1, 'tib');
close(oneOsd('gb', '1000'), 1000e9 / 2 ** 40, 'gb');
close(oneOsd('gib', '1024'), 1, 'gib');
close(oneOsd('tb', '1.099511627776'), 1, 'tb');
assert.equal(C.calculate({ mode: 'replicated2', osds: '1', size: '1', unit: 'tb', fill: '50' }).rawText, '0.909');

// ---- The fill limit and the 0.90 full ratio.
const ec = plan({ mode: 'ec', osds: '100', size: '20', unit: 'tb', k: '8', m: '3', fill: '90' });
close(ec.fullTiB, ec.effectiveTiB * 0.9, 'the full ratio is 0.90 of usable');
assert.equal(ec.fullText, ec.plannedText, 'a 90% planning limit sits on the full ratio');
close(ec.plannedEfficiencyPercent, 72.72727272727273 * 0.9, 'planned efficiency includes the fill limit');
const half = plan({ mode: 'replicated2', osds: '2', size: '4', unit: 'tb', fill: '50' });
close(half.plannedTiB, half.effectiveTiB / 2, 'the fill limit scales usable space');
assert.equal(half.headline, '1.819 TiB');

// ---- Refusals name the field and the limit instead of clamping.
assert.equal(refused({ mode: 'raid5', osds: '12', size: '16', unit: 'tb', fill: '85' }),
  'Choose three replicas, two replicas or erasure coding.');
assert.equal(refused({ mode: 'replicated3', osds: '0', size: '16', unit: 'tb', fill: '85' }),
  'The OSD count must be between 1 and 10000; got 0.');
assert.equal(refused({ mode: 'replicated3', osds: '10001', size: '16', unit: 'tb', fill: '85' }),
  'The OSD count must be between 1 and 10000; got 10001.');
assert.equal(refused({ mode: 'replicated3', osds: '1.5', size: '16', unit: 'tb', fill: '85' }),
  'The OSD count must be a whole number; got 1.5.');
assert.equal(refused({ mode: 'replicated3', osds: '12', size: '0.0005', unit: 'tib', fill: '85' }),
  'The OSD capacity must be between 1 GiB (0.000977 TiB) and 100 TiB (110 TB); got 0.0005 TiB.');
assert.equal(refused({ mode: 'replicated3', osds: '12', size: '101', unit: 'tib', fill: '85' }),
  'The OSD capacity must be between 1 GiB (0.000977 TiB) and 100 TiB (110 TB); got 101 TiB.');
assert.equal(refused({ mode: 'ec', osds: '12', size: '16', unit: 'tb', k: '0', m: '2', fill: '85' }),
  'The K (data chunks) must be between 1 and 10; got 0.');
assert.equal(refused({ mode: 'ec', osds: '12', size: '16', unit: 'tb', k: '11', m: '2', fill: '85' }),
  'The K (data chunks) must be between 1 and 10; got 11.');
assert.equal(refused({ mode: 'ec', osds: '12', size: '16', unit: 'tb', k: '4', m: '0', fill: '85' }),
  'The M (coding chunks) must be between 1 and 6; got 0.');
assert.equal(refused({ mode: 'ec', osds: '12', size: '16', unit: 'tb', k: '4', m: '7', fill: '85' }),
  'The M (coding chunks) must be between 1 and 6; got 7.');
assert.equal(refused({ mode: 'replicated3', osds: '12', size: '16', unit: 'tb', fill: '49' }),
  'The planning fill limit must be between 50% and 95%; got 49%.');
assert.equal(refused({ mode: 'replicated3', osds: '12', size: '16', unit: 'tb', fill: '96' }),
  'The planning fill limit must be between 50% and 95%; got 96%.');
assert.equal(refused({ mode: 'replicated3', osds: '12', size: '16', unit: 'tb', fill: '85.5' }),
  'The planning fill limit must be a whole number; got 85.5.');
assert.equal(refused({ mode: 'replicated3', osds: '12', size: '', unit: 'tb', fill: '85' }),
  'Enter an OSD capacity in TB.');
assert.equal(refused({ mode: 'replicated3', osds: '12', size: '16 TB', unit: 'tb', fill: '85' }),
  'The OSD capacity must be a number; got "16 TB".');
assert.equal(refused({ mode: 'replicated3', osds: '12', size: '-16', unit: 'tb', fill: '85' }),
  'The OSD capacity must be a number; got "-16".');
assert.equal(refused({ mode: 'replicated3', osds: '12', size: '16', unit: 'pb', fill: '85' }),
  'Choose TB, TiB, GB or GiB for the OSD capacity.');

// ---- Planning notes appear only where they apply.
assert.match(plan({ mode: 'replicated2', osds: '10', size: '8', unit: 'tb', fill: '85' }).warnings[0], /Two replicas tolerate one lost copy/);
assert.match(plan({ mode: 'replicated3', osds: '12', size: '16', unit: 'tb', fill: '86' }).warnings[0], /nearfull warning/);
assert.match(plan({ mode: 'replicated3', osds: '12', size: '16', unit: 'tb', fill: '90' }).warnings[0], /full ratio/);
assert.match(plan({ mode: 'ec', osds: '5', size: '16', unit: 'tb', k: '4', m: '2', fill: '85' }).warnings[0], /needs at least 6 OSDs/);
assert.match(plan({ mode: 'ec', osds: '12', size: '16', unit: 'tb', k: '1', m: '2', fill: '85' }).warnings[0], /K=1/);
assert.match(plan({ mode: 'ec', osds: '12', size: '16', unit: 'tb', k: '4', m: '1', fill: '85' }).warnings[0], /One coding chunk/);
assert.match(plan({ mode: 'replicated3', osds: '12', size: '25', unit: 'tb', fill: '85' }).warnings[0], /recovery/);
assert.equal(plan({ mode: 'replicated3', osds: '12', size: '16', unit: 'tb', fill: '85' }).explanation.length, 5);

// ---- Every catalog case replays against this core.
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record present');
assert.equal(record.category, 'IT & Networking');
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
for (const id of ['in-mode', 'in-osds', 'in-size', 'in-unit', 'in-k', 'in-m', 'in-fill']) {
  assert.match(markup, new RegExp('label for="' + id + '"'), 'label for ' + id);
  assert.match(markup, new RegExp('id="' + id + '"'), 'control ' + id);
}
for (const id of ['calculate', 'example', 'reset']) {
  assert.match(markup, new RegExp('<button id="' + id + '"[^>]*type="(submit|button)"'), 'button type ' + id);
}
assert.match(markup, /<div class="field" id="field-k" hidden>/, 'the K field starts hidden');
assert.match(markup, /<div class="field" id="field-m" hidden>/, 'the M field starts hidden');
assert.match(markup, /role="status" aria-live="polite"/);
assert.match(markup, /role="alert"/);
assert.match(markup, /min-height:44px/, 'controls stay at the 44 px touch target');
assert.match(markup, /<h3 id="warnings-title" hidden>Planning notes<\/h3>/, 'the notes heading starts hidden');
assert.match(markup, /<ul id="warnings" class="warnings" hidden><\/ul>/, 'the notes list starts hidden');
assert.match(html, /function showWarnings\(visible\)\{/, 'the notes toggle exists');
assert.match(html, /in-k'\)\.disabled=!ec/, 'the K field is disabled outside erasure coding');
assert.match(markup, /@media\(max-width:520px\)\{\.grid\{grid-template-columns:1fr\}/, 'the grid collapses on a phone');
assert.ok(!/https?:\/\//.test(markup), 'no external URL in the markup');
assert.ok(!/on(?:click|input|change|submit)=/i.test(markup), 'no inline event handlers');
for (const src of html.matchAll(/<script\b[^>]*\bsrc="([^"]+)"/g)) {
  assert.match(src[1], /^\/assets\//, 'scripts load from the same origin');
}
assert.match(html, /id="site-header"/);

console.log('ceph pool capacity planner: ' + checked + ' oracle cases, ' + record.testCases.length + ' catalog cases, page contract OK');
