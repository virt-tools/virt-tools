/* Rack elevation planner: an independent placement model, a seeded sweep of
   racks and devices, catalog replay and the page's offline contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'rack-elevation-planner';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* rack-elevation-core:start */';
const endMarker = '/* rack-elevation-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\.|fetch\(|localStorage/.test(core), 'the core stays free of DOM and network access');
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = RackElevationCore;', sandbox);
const C = sandbox.module.exports;

const plain = (value) => JSON.parse(JSON.stringify(value));
const run = (input) => plain(C.solve(input));
const failure = (input) => {
  try { C.solve(input); } catch (error) { return error.message; }
  return null;
};

// ---- An independent model: a boolean unit map filled from the highest free
// run, written from the page's stated rules and never calling its core.
function oracle(spec) {
  const rack = Number(spec.rackU);
  const units = new Array(rack + 2).fill(null);
  const placed = [];
  const records = [];
  for (const device of spec.devices) {
    let top = null;
    let bottom = null;
    let status = 'placed';
    let conflict = null;
    if (device.start !== null && device.start !== undefined) {
      bottom = device.start;
      top = bottom + device.height - 1;
      if (top > rack) {
        status = 'outside';
        top = null;
        bottom = null;
      }
    } else {
      for (let candidate = rack; candidate >= device.height; candidate -= 1) {
        let free = true;
        for (let unit = candidate; unit > candidate - device.height; unit -= 1) {
          if (units[unit] !== null) { free = false; break; }
        }
        if (free) { top = candidate; break; }
      }
      if (top === null) status = 'nofit';
      else bottom = top - device.height + 1;
    }
    if (status === 'placed') {
      for (const earlier of placed) {
        if (!(top < earlier.bottom || bottom > earlier.top)) {
          status = 'overlap';
          conflict = earlier.name;
          break;
        }
      }
    }
    if (status === 'placed') {
      placed.push({ name: device.name, top, bottom });
      for (let unit = bottom; unit <= top; unit += 1) units[unit] = device.name;
    }
    records.push({ name: device.name, height: device.height, start: device.start === undefined ? null : device.start, top, bottom, status, conflict });
  }
  let used = 0;
  for (const device of placed) used += device.top - device.bottom + 1;
  const runs = [];
  let runTop = null;
  for (let unit = rack; unit >= 1; unit -= 1) {
    if (units[unit] === null) {
      if (runTop === null) runTop = unit;
    } else if (runTop !== null) {
      runs.push({ top: runTop, bottom: unit + 1, size: runTop - unit });
      runTop = null;
    }
  }
  if (runTop !== null) runs.push({ top: runTop, bottom: 1, size: runTop });
  let largest = 0;
  for (const run of runs) if (run.size > largest) largest = run.size;
  return { records, used, free: rack - used, largest, runs };
}

// ---- The default example, pinned.
const EXAMPLE = 'patch-panel | 1 | 41\ncore-switch | 1 | 42\napp-01 | 2 | 39\napp-02 | 2 | 37\nstorage | 4 | 1';
const sample = run({ rackU: '42', devices: EXAMPLE });
assert.equal(sample.headline, '10 of 42U used');
assert.equal(sample.subline, '5 of 5 devices placed, 32U free');
assert.equal(sample.rackMm, 1866.9, '42U is 1866.9 mm');
assert.equal(sample.elevation, [
  'U42        core-switch',
  'U41        patch-panel',
  'U40\u2013U39    app-01',
  'U38\u2013U37    app-02',
  'U36\u2013U5     free (32U)',
  'U4\u2013U1      storage'
].join('\n'), 'the default elevation reads top down');
assert.deepEqual(sample.warnings, [], 'a clean default has no warnings');

// ---- Rules worth pinning before the sweep.
assert.deepEqual(run({ rackU: '8', devices: 'sw, 2U, 3' }).devices[0], { name: 'sw', height: 2, start: 3, top: 4, bottom: 3, status: 'placed', conflict: null }, 'comma separators and a U suffix');
assert.equal(run({ rackU: '6', devices: '# note\n\nfw | 1 | 6\n\nsw | 2' }).usedU, 3, 'comments and blank lines are skipped');
assert.deepEqual(run({ rackU: '6', devices: 'a | 1\nA | 1' }).warnings, [C.WARNINGS.duplicate.replace('{name}', 'A')], 'a repeated name is reported once');
const overlap = run({ rackU: '10', devices: 'a | 2 | 5\nb | 2 | 6' });
assert.equal(overlap.placedCount, 1, 'the overlapping device is not placed');
assert.equal(overlap.devices[1].status, 'overlap', 'the overlap status is named');
assert.equal(overlap.devices[1].conflict, 'a', 'the conflicting device is named');
const noSpace = run({ rackU: '6', devices: 'a | 5 | 2\nb | 2' });
assert.equal(noSpace.devices[1].status, 'nofit', 'a missing free block is reported');
const above = run({ rackU: '10', devices: 'a | 3 | 9' });
assert.equal(above.devices[0].status, 'outside', 'a span past the top is reported');
assert.equal(above.usedU, 0, 'an unplaced device uses no units');

// An automatic placement written before an explicit one takes the space the
// explicit line wanted: line order decides, and the later line is refused.
const order = run({ rackU: '4', devices: 'auto | 2\nfixed | 1 | 4' });
assert.equal(order.devices[0].top, 4, 'the automatic device takes the top block');
assert.equal(order.devices[1].status, 'overlap', 'the explicit device is refused, not moved');
assert.equal(order.usedU, 2, 'only the first device occupies units');

// ---- Seeded sweep: page and model must agree on every device and every unit.
let seed = 20261201;
function random() {
  seed = (seed * 1103515245 + 12345) % 2147483648;
  return seed / 2147483648;
}
function pick(list) { return list[Math.floor(random() * list.length)]; }
const names = ['web', 'db', 'cache', 'pdu', 'switch', 'nas', 'kvm', 'ups', 'patch', 'fw', 'router', 'storage'];
let compared = 0;
for (let trial = 0; trial < 500; trial += 1) {
  const rack = 1 + Math.floor(random() * 60);
  const count = 1 + Math.floor(random() * Math.min(rack, 14));
  const devices = [];
  const lines = [];
  for (let index = 0; index < count; index += 1) {
    const name = pick(names) + '-' + String(index + 1);
    const height = 1 + Math.floor(random() * Math.min(rack, 6));
    const useStart = random() < 0.5;
    const start = useStart ? 1 + Math.floor(random() * rack) : null;
    devices.push({ name, height, start });
    lines.push(start === null ? name + ' | ' + height : name + ' | ' + height + ' | ' + start);
  }
  const input = { rackU: String(rack), devices: lines.join('\n') };
  const result = run(input);
  const model = oracle({ rackU: rack, devices });
  assert.equal(result.deviceCount, devices.length, 'device count ' + trial);
  assert.equal(result.placedCount, model.records.filter((record) => record.status === 'placed').length, 'placed count ' + trial);
  assert.equal(result.usedU, model.used, 'used units ' + trial + ' ' + JSON.stringify(input));
  assert.equal(result.freeU, model.free, 'free units ' + trial);
  assert.equal(result.largestFree, model.largest, 'largest free block ' + trial);
  assert.equal(result.unplacedCount, result.deviceCount - result.placedCount, 'unplaced count ' + trial);
  for (let index = 0; index < devices.length; index += 1) {
    const got = result.devices[index];
    const want = model.records[index];
    assert.equal(got.name, want.name, 'name ' + trial + '/' + index);
    assert.equal(got.top, want.top, 'top ' + trial + '/' + index + ' ' + JSON.stringify(input));
    assert.equal(got.bottom, want.bottom, 'bottom ' + trial + '/' + index);
    assert.equal(got.status, want.status, 'status ' + trial + '/' + index);
    assert.equal(got.conflict, want.conflict, 'conflict ' + trial + '/' + index);
    compared += 1;
  }
  // Every unit belongs to exactly one block, in descending order.
  let expectedTop = rack;
  let usedFromBlocks = 0;
  for (const block of result.blocks) {
    assert.equal(block.top, expectedTop, 'blocks are contiguous and top down ' + trial);
    assert.ok(block.bottom <= block.top, 'block span ' + trial);
    expectedTop = block.bottom - 1;
    if (block.kind === 'device') usedFromBlocks += block.size;
  }
  assert.equal(expectedTop, 0, 'blocks cover the whole rack ' + trial);
  assert.equal(usedFromBlocks, result.usedU, 'block heights sum to the used count ' + trial);
  const linesOut = result.elevation.split('\n');
  assert.equal(linesOut.length, result.blocks.length, 'one elevation line per block ' + trial);
  for (let index = 0; index < result.blocks.length; index += 1) {
    assert.ok(linesOut[index].startsWith(C.pad(result.blocks[index].label, 11)), 'elevation label ' + trial + '/' + index);
  }
}
assert.ok(compared > 2500, 'the sweep compared enough devices');

// ---- Boundaries, pinned by exact values.
assert.equal(run({ rackU: '1', devices: 'a | 1' }).usedU, 1, 'a 1U rack holds a 1U device');
assert.equal(run({ rackU: '60', devices: 'blade | 60' }).elevation, C.pad('U60\u2013U1', 11) + 'blade', 'a 60U device fills a 60U rack');
const full = run({ rackU: '60', devices: Array.from({ length: 60 }, (_, i) => 'n' + String(i + 1).padStart(2, '0') + ' | 1').join('\n') });
assert.equal(full.placedCount, 60, 'sixty 1U devices fit');
assert.equal(full.freeU, 0, 'a full rack has no free unit');
assert.equal(full.largestFree, 0, 'no free block remains');
assert.equal(run({ rackU: '4', devices: 'a'.repeat(32) + ' | 1' }).placedCount, 1, 'a 32-character name is accepted');

// ---- Refusals, pinned by exact message.
const refusals = [
  [{ rackU: '42', devices: '' }, C.MESSAGES.empty],
  [{ rackU: '0', devices: 'a | 1' }, C.MESSAGES.badRack],
  [{ rackU: '4x', devices: 'a | 1' }, C.MESSAGES.badRack],
  [{ rackU: '61', devices: 'a | 1' }, C.MESSAGES.badRack],
  [{ rackU: '42', devices: 'core-switch 1' }, C.MESSAGES.shape.replace('{n}', '1')],
  [{ rackU: '42', devices: 'a | 0' }, C.MESSAGES.badHeight.replace('{n}', '1')],
  [{ rackU: '42', devices: 'a | 1.5' }, C.MESSAGES.badHeight.replace('{n}', '1')],
  [{ rackU: '4', devices: 'big | 5 | 1' }, C.MESSAGES.tallHeight.replace('{n}', '1').replace('{h}', '5').replace('{rack}', '4')],
  [{ rackU: '10', devices: 'a | 1 | 11' }, C.MESSAGES.highStart.replace('{n}', '1').replace('{rack}', '10')],
  [{ rackU: '10', devices: 'a | 1 | 0' }, C.MESSAGES.badStart.replace('{n}', '1')],
  [{ rackU: '4', devices: 'a'.repeat(33) + ' | 1' }, C.MESSAGES.longName.replace('{n}', '1')],
  [{ rackU: '60', devices: Array.from({ length: 61 }, (_, i) => 'n' + i + ' | 1').join('\n') }, C.MESSAGES.tooMany.replace('{n}', '61')],
  [{ rackU: '42', devices: '| 2' }, C.MESSAGES.shape.replace('{n}', '1')]
];
for (const [input, message] of refusals) {
  assert.equal(failure(input), message, JSON.stringify(input));
}

// ---- Catalog replay: every case in the shipped record.
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const entry = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(entry, 'catalog record missing');
assert.equal(entry.category, 'IT & Networking', 'category');
assert.equal(entry.subcategory, 'Planning', 'subcategory');
assert.equal(entry.risk, 'low', 'risk');
assert.equal(entry.maturity, 'draft', 'maturity');
assert.equal(entry.listed, true, 'listed');
assert.ok(entry.method.length > 900, 'the method explains the placement rules');
assert.equal(entry.sources.length, 1, 'one source');
assert.equal(entry.sources[0].url, 'https://en.wikipedia.org/wiki/19-inch_rack', 'the rack unit source');
assert.equal(entry.testCases.length, 26, 'all catalog cases shipped');
const kinds = (kind) => entry.testCases.filter((testCase) => testCase.kind === kind).length;
assert.equal(kinds('golden'), 10);
assert.equal(kinds('boundary'), 7);
assert.equal(kinds('validation'), 9);
for (const testCase of entry.testCases) {
  if (testCase.expected.expectedError) {
    assert.equal(failure(testCase.input), testCase.expected.expectedError, testCase.name);
    continue;
  }
  const result = run(testCase.input);
  for (const [key, value] of Object.entries(testCase.expected)) {
    assert.deepEqual(result[key], value, testCase.name + ' ' + key);
  }
}

// ---- Uniqueness: no other record claims this slug, name, alias or capability.
const keyOwners = new Map();
for (const tool of catalog.tools) {
  for (const key of [tool.slug, tool.name].concat(tool.aliases || [])) {
    const folded = String(key).toLowerCase();
    if (!keyOwners.has(folded)) keyOwners.set(folded, new Set());
    keyOwners.get(folded).add(tool.slug);
  }
}
for (const key of [entry.slug, entry.name].concat(entry.aliases)) {
  assert.deepEqual(Array.from(keyOwners.get(String(key).toLowerCase())), [slug], 'catalog key is unique: ' + key);
}
assert.equal(new Set(entry.aliases).size, entry.aliases.length, 'aliases are internally unique');
assert.equal(new Set(entry.tags).size, entry.tags.length, 'tags are internally unique');
for (const tag of ['it-&-networking', 'rack-elevation', 'rack-unit', 'datacenter']) {
  assert.ok(entry.tags.includes(tag), 'new tag present: ' + tag);
}
for (const tool of catalog.tools) {
  if (tool.slug === slug) continue;
  const haystack = [tool.slug, tool.name, tool.description, (tool.aliases || []).join(' ')]
    .join(' ').toLowerCase();
  assert.ok(!/rack elevation|rack layout|rack diagram|rack plan/.test(haystack), 'no duplicate capability: ' + tool.slug);
}

// ---- The page stays self-contained, offline and keyboard accessible.
assert.ok(!/fetch\(|XMLHttpRequest|localStorage|sessionStorage|indexedDB/.test(html), 'page must not use the network or storage');
assert.ok(!/<script[^>]+src="https?:/i.test(html), 'page must not load remote scripts');
assert.ok(!/<link[^>]+href="https?:/i.test(html), 'page must not load remote styles');
assert.ok(!/https?:\/\/(?!www\.w3\.org\/)/.test(html.replace(entry.sources[0].url, '')), 'page must not link off-site');
assert.ok(html.includes('<form id="plan-form"'), 'form missing');
assert.ok(html.includes('<div id="site-header"></div>'), 'shared header hook missing');
assert.ok(html.includes('aria-live="polite"'), 'result region must be announced');
assert.ok(html.includes('role="alert"'), 'error region must be announced');
for (const id of ['rack-u', 'devices']) {
  assert.ok(html.includes('id="' + id + '"'), 'control ' + id + ' missing');
  assert.ok(new RegExp('<label class="[^"]*" for="' + id + '"|<label for="' + id + '"').test(html), 'label for ' + id + ' missing');
}
assert.ok(!/\son[a-z]+\s*=/i.test(html), 'page must not use inline event handlers');
assert.ok(!/type="hidden"/i.test(html), 'no hidden inputs');
assert.equal((html.match(/<button /g) || []).length, 2, 'one action and one copy button');
assert.ok(!/autocomplete="on"/.test(html), 'inputs are not autocompleted');
const ids = Array.from(html.matchAll(/\sid="([^"]+)"/g), (match) => match[1]);
assert.equal(new Set(ids).size, ids.length, 'no duplicate ids');

console.log('rack elevation planner: ' + entry.testCases.length + ' catalog cases, '
  + compared + ' devices compared with an independent placement model, '
  + refusals.length + ' refusals and the offline contract pass');
