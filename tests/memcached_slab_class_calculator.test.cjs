/* Memcached slab class: catalog replay of 40 cases, an independent transcription
   of memcached 1.6.47 slabs_init/slabs_clsid and item_make_header, the published
   -vv ladder (96/10922 ... 524288/2 at class 39), a grid, a seeded sweep, the
   page's offline contract and the catalog record. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'memcached-slab-class-calculator';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* mc-core:start */';
const endMarker = '/* mc-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(core), 'the core stays free of DOM access');
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = MemcachedCore;', sandbox);
const C = sandbox.module.exports;

const plain = (value) => JSON.parse(JSON.stringify(value));
const calculate = (input) => plain(C.calculate(input));
const failure = (input) => {
  try { calculate(input); } catch (error) { return error.message; }
  return null;
};

// ---- Exported contract.
assert.deepEqual(plain(Object.keys(C)).sort(), ['DEFAULTS', 'calculate']);
assert.deepEqual(plain(C.DEFAULTS), { key: 16, value: 1024, items: 50000, memory: 64, factor: 1.25, flags: 'none' });

const PAGE_BYTES = 1048576;
const CHUNK_MAX = 524288;
const HEADER = 48;
const BASE = { key: '16', value: '1024', items: '50000', memory: '64', factor: '1.25', flags: 'none' };
const over = (changes) => ({ ...BASE, ...(changes || {}) });
const MSG = {
  key: 'Key length must be a whole number from 1 to 250 bytes.',
  value: 'Value size must be a whole number from 0 to 524288 bytes.',
  items: 'Item count must be a whole number from 1 to 1000000000.',
  memory: 'Memory limit must be a whole number from 1 to 65536 MiB.',
  factor: 'Growth factor must be a number from 1.05 to 2.',
  flags: 'Choose whether the stored items carry a non-zero client flag: none or nonzero.'
};

// ---- Independent transcription of memcached 1.6.47.
function independentLadder(factor) {
  const rows = [];
  let size = HEADER + 48; // sizeof(item) + settings.chunk_size (96)
  let i = 1;
  while (i < 63) { // MAX_NUMBER_OF_SLAB_CLASSES - 1
    if (size >= CHUNK_MAX / factor) break;
    if (size % 8) size += 8 - (size % 8);
    rows.push({ id: i, size, perPage: Math.floor(PAGE_BYTES / size) });
    size = Math.trunc(size * factor);
    i += 1;
  }
  rows.push({ id: i, size: CHUNK_MAX, perPage: Math.floor(PAGE_BYTES / CHUNK_MAX) });
  return rows;
}
function independent(input) {
  const merged = over(input);
  const whole = (raw, min, max, message) => {
    const text = String(raw).trim();
    if (!/^\d+$/.test(text)) throw new Error(message);
    const number = Number(text);
    if (number < min || number > max) throw new Error(message);
    return number;
  };
  const key = whole(merged.key, 1, 250, MSG.key);
  const value = whole(merged.value, 0, 524288, MSG.value);
  const items = whole(merged.items, 1, 1000000000, MSG.items);
  const memory = whole(merged.memory, 1, 65536, MSG.memory);
  if (!/^(?:\d+(?:\.\d+)?|\.\d+)$/.test(String(merged.factor).trim())) throw new Error(MSG.factor);
  const factor = Number(String(merged.factor).trim());
  if (!(factor >= 1.05 && factor <= 2)) throw new Error(MSG.factor);
  const flags = String(merged.flags).trim().toLowerCase();
  if (flags !== 'none' && flags !== 'nonzero') throw new Error(MSG.flags);
  const flagsBytes = flags === 'nonzero' ? 4 : 0;
  const itemSize = 48 + key + 1 + flagsBytes + value + 2 + 8;
  if (itemSize > CHUNK_MAX) {
    throw new Error('An item of ' + itemSize + ' bytes needs more than the 524288-byte maximum chunk; larger items are stored chunked across several chunks and are not sized here.');
  }
  const rows = independentLadder(factor);
  const largest = rows[rows.length - 1].id;
  let classId = 1;
  while (itemSize > rows[classId - 1].size) {
    if (classId === largest) break;
    classId += 1;
  }
  const row = rows[classId - 1];
  const pages = Math.ceil(items / row.perPage);
  const requested = items * itemSize;
  return {
    key, value, items, memory, factor, flags, flagsBytes, itemSize,
    classId, classCount: rows.length,
    chunkSize: row.size, chunksPerPage: row.perPage, wastePerItem: row.size - itemSize,
    pages, requestedBytes: requested,
    utilizationPct: Math.floor(requested / (pages * PAGE_BYTES) * 100 * 10 + 0.5) / 10,
    sparePages: memory - pages, fits: pages <= memory
  };
}

// ---- Defaults and the published -vv ladder.
const base = calculate(BASE);
assert.equal(base.itemSize, 1099);
assert.equal(base.classId, 12);
assert.equal(base.classCount, 39);
assert.equal(base.chunkSize, 1184);
assert.equal(base.chunksPerPage, 885);
assert.equal(base.wastePerItem, 85);
assert.equal(base.pages, 57);
assert.equal(base.requestedBytes, 54950000);
assert.equal(base.utilizationPct, 91.9);
assert.equal(base.sparePages, 7);
assert.equal(base.fits, true);

// memcached -vv at the defaults prints 96/10922, 120/8738, 152/6898, 192/5461,
// 240/4369 ... and ends at slab class 39 with 524288/2.
const VV = [
  [96, 10922], [120, 8738], [152, 6898], [192, 5461], [240, 4369], [304, 3449],
  [384, 2730], [480, 2184], [600, 1747], [752, 1394], [944, 1110], [1184, 885],
  [1480, 708], [1856, 564], [2320, 451], [2904, 361], [3632, 288], [4544, 230],
  [5680, 184], [7104, 147], [8880, 118], [11104, 94], [13880, 75], [17352, 60],
  [21696, 48], [27120, 38], [33904, 30], [42384, 24], [52984, 19], [66232, 15],
  [82792, 12], [103496, 10], [129376, 8], [161720, 6], [202152, 5], [252696, 4],
  [315872, 3], [394840, 2], [524288, 2]
];
const ladderRows = independentLadder(1.25);
assert.equal(ladderRows.length, 39, '39 classes at factor 1.25');
VV.forEach(([size, perPage], index) => {
  assert.equal(ladderRows[index].size, size, '-vv chunk size at class ' + (index + 1));
  assert.equal(ladderRows[index].perPage, perPage, '-vv perslab at class ' + (index + 1));
});
for (let i = 0; i < VV.length; i += 1) {
  const target = VV[i][0];
  // Build the smallest item that fits exactly into this class: 59 bytes of fixed
  // overhead (48 header + 1 key terminator + 2 CRLF + 8 CAS) plus key and value.
  const key = 1;
  const value = target - 59 - key;
  if (value < 0) continue;
  const result = calculate({ key: String(key), value: String(value), items: '1', memory: '1', factor: '1.25', flags: 'none' });
  assert.equal(result.itemSize, target, 'item size for class ' + (i + 1));
  assert.equal(result.classId, i + 1, 'class for a ' + target + '-byte item');
  assert.equal(result.chunkSize, target, 'chunk size for class ' + (i + 1));
  assert.equal(result.chunksPerPage, VV[i][1], 'chunks per page for class ' + (i + 1));
  assert.equal(result.wastePerItem, 0, 'exact fit wastes nothing at class ' + (i + 1));
}

// ---- Item size composition.
assert.equal(calculate(over({ key: '1', value: '0' })).itemSize, 60);
assert.equal(calculate(over({ key: '250', value: '0' })).itemSize, 309);
assert.equal(calculate(over({ key: '1', value: '0', flags: 'nonzero' })).itemSize, 64);
assert.equal(calculate(over({ key: '16', value: '1024', flags: 'nonzero' })).itemSize, 1103);
assert.equal(calculate(over({ key: '1', value: '36' })).itemSize, 96);
assert.equal(calculate(over({ key: '1', value: '37' })).itemSize, 97);
assert.equal(calculate(over({ key: '10', value: '83' })).itemSize, 152);
assert.equal(failure(over({ key: '16', value: '524288' })),
  'An item of 524363 bytes needs more than the 524288-byte maximum chunk; larger items are stored chunked across several chunks and are not sized here.');
assert.equal(failure(over({ key: '250', value: '523980' })),
  'An item of 524289 bytes needs more than the 524288-byte maximum chunk; larger items are stored chunked across several chunks and are not sized here.');
assert.equal(calculate(over({ key: '250', value: '523979' })).chunkSize, 524288);
assert.equal(calculate(over({ key: '250', value: '523979' })).classId, 39);

// ---- Growth factors.
const f15 = calculate(over({ factor: '1.5' }));
assert.equal(f15.classId, 7);
assert.equal(f15.classCount, 22);
assert.equal(f15.chunkSize, 1120);
assert.equal(f15.chunksPerPage, 936);
assert.equal(f15.pages, 54);
const f2 = calculate(over({ factor: '2' }));
assert.equal(f2.classId, 5);
assert.equal(f2.classCount, 13);
assert.equal(f2.chunkSize, 1536);
assert.equal(f2.pages, 74);
assert.equal(f2.fits, false);
const f105 = calculate(over({ factor: '1.05' }));
assert.equal(f105.classCount, 63, 'factor 1.05 fills the 63-class cap');
assert.equal(f105.classId, 44);
assert.equal(f105.chunkSize, 1136);
assert.equal(f105.chunksPerPage, 923);
const f105large = calculate(over({ factor: '1.05', value: '200000', items: '1000' }));
assert.equal(f105large.classCount, 63);
assert.equal(f105large.classId, 63, 'items above class 62 share the largest class');
assert.equal(f105large.chunkSize, 524288);
assert.equal(f105large.chunksPerPage, 2);
assert.equal(f105large.pages, 500);
assert.equal(f105large.fits, false);
assert.equal(f105large.sparePages, -436);
assert.equal(f105large.wastePerItem, 324213);

// ---- Ladder structure for every supported factor.
for (const factor of [1.05, 1.08, 1.1, 1.15, 1.2, 1.25, 1.33, 1.5, 1.75, 2]) {
  const rows = independentLadder(factor);
  assert.ok(rows.length >= 13 && rows.length <= 63, 'class count in range at ' + factor);
  assert.equal(rows[0].size, 96, 'first class is 96 bytes at ' + factor);
  assert.equal(rows[rows.length - 1].size, 524288, 'largest class is 524288 at ' + factor);
  assert.equal(rows[rows.length - 1].perPage, 2, 'largest class holds two chunks');
  for (let i = 0; i < rows.length; i += 1) {
    assert.equal(rows[i].size % 8, 0, 'chunk size is 8-byte aligned');
    assert.equal(rows[i].perPage, Math.floor(PAGE_BYTES / rows[i].size), 'perslab floor');
    if (i > 0) assert.ok(rows[i].size > rows[i - 1].size, 'chunk sizes strictly increase');
  }
  const result = calculate(over({ factor: String(factor) }));
  assert.equal(result.classCount, rows.length, 'class count through the page at ' + factor);
}

// ---- Grid over key, value, items, memory, factor and flags.
const keys = ['1', '16', '64', '250'];
const values = ['0', '36', '37', '60', '61', '83', '1024', '69941', '200000', '523979'];
const counts = ['1', '2', '1000', '50000', '1000000000'];
const memories = ['1', '64', '1024'];
const factors = ['1.05', '1.1', '1.25', '1.5', '2'];
const flagsList = ['none', 'nonzero'];
let rows = 0;
for (const key of keys) {
  for (const value of values) {
    for (const items of counts) {
      for (const memory of memories) {
        for (const factor of factors) {
          for (const flags of flagsList) {
            const input = { key, value, items, memory, factor, flags };
            let expected;
            let actual;
            let expectedError = null;
            let actualError = null;
            try { expected = independent(input); } catch (error) { expectedError = error.message; }
            try { actual = calculate(input); } catch (error) { actualError = error.message; }
            if (expectedError || actualError) {
              assert.equal(actualError, expectedError, 'refusal ' + JSON.stringify(input));
              rows += 1;
              continue;
            }
            for (const field of Object.keys(expected)) {
              assert.equal(actual[field], expected[field], field + ' ' + JSON.stringify(input));
            }
            rows += 1;
          }
        }
      }
    }
  }
}
assert.ok(rows >= 2000, 'the grid covers at least 2,000 rows');

// ---- Seeded sweep over arbitrary sizes inside the ranges.
let seed = 20261221;
const random = () => {
  seed = (seed * 1664525 + 1013904223) >>> 0;
  return seed / 4294967296;
};
let swept = 0;
for (let trial = 0; trial < 300; trial += 1) {
  const key = 1 + Math.floor(random() * 250);
  const value = Math.floor(random() * 400000);
  const items = 1 + Math.floor(random() * 2000000);
  const memory = 1 + Math.floor(random() * 4096);
  const factor = Number((1.05 + random() * 0.95).toFixed(2));
  const flags = random() < 0.5 ? 'none' : 'nonzero';
  const input = { key: String(key), value: String(value), items: String(items), memory: String(memory), factor: String(factor), flags };
  const result = calculate(input);
  const expect = independent(input);
  for (const field of Object.keys(expect)) {
    assert.equal(result[field], expect[field], field + ' sweep ' + JSON.stringify(input));
  }
  assert.ok(result.chunkSize >= result.itemSize, 'the chunk holds the item');
  assert.equal(result.wastePerItem, result.chunkSize - result.itemSize);
  if (result.classId > 1) {
    const previous = independentLadder(result.factor)[result.classId - 2];
    assert.ok(previous.size < result.itemSize, 'the previous class is too small');
  }
  assert.equal(result.pages, Math.ceil(result.items / result.chunksPerPage));
  assert.equal(result.requestedBytes, result.items * result.itemSize);
  assert.equal(result.sparePages, result.memory - result.pages);
  assert.equal(result.fits, result.pages <= result.memory);
  assert.ok(result.utilizationPct > 0 && result.utilizationPct <= 100, 'utilization stays in range');
  // A bigger value never lands in a lower class.
  if (value + 500 <= 523979) {
    const bigger = calculate({ ...input, value: String(value + 500) });
    assert.ok(bigger.classId >= result.classId, 'bigger value must not lower the class');
  }
  // A larger growth factor never adds classes.
  if (factor + 0.1 <= 2) {
    const coarser = calculate({ ...input, factor: String(Number((factor + 0.1).toFixed(2))) });
    assert.ok(coarser.classCount <= result.classCount, 'larger factor must not add classes');
  }
  swept += 1;
}

// ---- Boundary refusals and accepted edges.
const oversized = (size) => 'An item of ' + size + ' bytes needs more than the 524288-byte maximum chunk; larger items are stored chunked across several chunks and are not sized here.';
assert.equal(failure(over({ key: '250', value: '523980' })), oversized(524289));
assert.equal(failure(over({ key: '16', value: '524288' })), oversized(524363));
assert.equal(failure(over({ key: '0' })), MSG.key);
assert.equal(failure(over({ key: '251' })), MSG.key);
assert.equal(failure(over({ key: 'abc' })), MSG.key);
assert.equal(failure(over({ key: '' })), MSG.key);
assert.equal(failure(over({ key: '1.5' })), MSG.key);
assert.equal(failure(over({ key: '-1' })), MSG.key);
assert.equal(failure(over({ value: '-1' })), MSG.value);
assert.equal(failure(over({ value: '524289' })), MSG.value);
assert.equal(failure(over({ value: 'abc' })), MSG.value);
assert.equal(failure(over({ value: '' })), MSG.value);
assert.equal(failure(over({ items: '0' })), MSG.items);
assert.equal(failure(over({ items: '1000000001' })), MSG.items);
assert.equal(failure(over({ items: 'abc' })), MSG.items);
assert.equal(failure(over({ memory: '0' })), MSG.memory);
assert.equal(failure(over({ memory: '65537' })), MSG.memory);
assert.equal(failure(over({ memory: 'abc' })), MSG.memory);
assert.equal(failure(over({ factor: '1.04' })), MSG.factor);
assert.equal(failure(over({ factor: '2.01' })), MSG.factor);
assert.equal(failure(over({ factor: 'abc' })), MSG.factor);
assert.equal(failure(over({ flags: 'bogus' })), MSG.flags);
// Numbers are accepted as well as strings.
assert.equal(calculate({ key: 1, value: 0, items: 1, memory: 1, factor: 1.25, flags: 'none' }).itemSize, 60);
// A memory limit below the pages needed is reported, not refused.
const short = calculate(over({ key: '10', value: '83', items: '13796', memory: '1' }));
assert.equal(short.pages, 2);
assert.equal(short.fits, false);
assert.equal(short.sparePages, -1);
assert.equal(short.utilizationPct, 100.0);

// ---- Catalog replay.
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record missing');
assert.equal(catalog.tools.length, 3156, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed !== false).length, 2894, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'IT & Networking').length, 84,
  'IT & Networking count');
assert.equal(catalog.tools.filter((tool) => tool.slug === slug).length, 1, 'the slug appears once');
assert.equal(record.name, 'Memcached Slab Class Calculator');
assert.equal(record.category, 'IT & Networking');
assert.equal(record.subcategory, 'Estimation & calculation');
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.equal(record.reviewedAt, null);
assert.equal(record.listed, true);
assert.equal(record.legacyCategory, null);
assert.equal(record.added, '2026-12-21T19:38:09Z');
assert.equal(new Set(record.tags).size, record.tags.length, 'tags are internally unique');
assert.equal(new Set(record.aliases).size, record.aliases.length, 'aliases are internally unique');
assert.ok(record.method.length > 900, 'method must describe the arithmetic');
assert.equal(record.sources.length, 4, 'four sources');
assert.ok(record.sources.every((source) => /^https:\/\/github\.com\/memcached\/memcached\/blob\/1\.6\.47\//.test(source.url)),
  'every source points at the pinned memcached 1.6.47 files');
assert.equal(record.testCases.length, 40, '40 catalog cases');
assert.equal(record.testCases.filter((entry) => entry.kind === 'golden').length, 10);
assert.equal(record.testCases.filter((entry) => entry.kind === 'boundary').length, 10);
assert.equal(record.testCases.filter((entry) => entry.kind === 'validation').length, 20);
for (const testCase of record.testCases) {
  const input = testCase.input;
  if (testCase.expectedError) {
    assert.equal(failure(input), testCase.expectedError, 'refusal: ' + testCase.name);
    continue;
  }
  const result = calculate(input);
  const expected = testCase.expected;
  for (const field of Object.keys(expected)) {
    assert.equal(result[field], expected[field], testCase.name + ' ' + field);
  }
}

// ---- The catalog is the single place a name or alias may live.
const names = new Map();
for (const tool of catalog.tools) {
  for (const value of [tool.name, ...(tool.aliases || [])]) {
    const key = value.toLowerCase();
    if (!names.has(key)) names.set(key, new Set());
    names.get(key).add(tool.slug);
  }
}
for (const value of [record.name, ...record.aliases]) {
  const owners = names.get(value.toLowerCase());
  assert.equal(owners.size, 1, 'name or alias belongs to one tool: ' + value);
  assert.ok(owners.has(slug), 'name or alias belongs to this tool: ' + value);
}
assert.equal(catalog.tools.filter((tool) => tool.name === record.name).length, 1, 'the name appears once');
for (const tag of ['memcached', 'slab-allocator', 'slab-class', 'memory-sizing']) {
  assert.ok(record.tags.includes(tag), 'tag present: ' + tag);
}

// ---- Page contract.
assert.ok(/<h1>Memcached Slab Class Calculator<\/h1>/.test(html), 'heading');
assert.ok(/<form id="mc-form" novalidate>/.test(html), 'form');
for (const id of ['in-key', 'key-help', 'in-value', 'value-help', 'in-items', 'items-help',
  'in-memory', 'memory-help', 'in-factor', 'factor-help', 'in-flags', 'flags-help',
  'err', 'run', 'reset', 'out', 'warn']) {
  assert.ok(html.includes('id="' + id + '"'), 'element id: ' + id);
}
for (const label of ['Key length', 'Value size', 'Items', 'Memory limit', 'Growth factor', 'Client flags']) {
  assert.ok(html.includes('>' + label + '</label>'), 'label: ' + label);
}
assert.ok(/<option value="none" selected>zero \(0 bytes\)<\/option>/.test(html), 'flags none option');
assert.ok(/<option value="nonzero">non-zero \(4 bytes\)<\/option>/.test(html), 'flags nonzero option');
assert.ok(/<button type="submit" id="run">Calculate slab class<\/button>/.test(html), 'submit button');
assert.ok(/<button type="button" class="secondary" id="reset">Reset<\/button>/.test(html), 'reset button');
assert.ok(/aria-live="polite"/.test(html), 'results are announced');
assert.ok(/role="alert"/.test(html), 'errors are announced');
assert.ok(/aria-describedby="/.test(html), 'fields reference help text');
assert.ok(/no storage, uploads or network access/.test(html), 'the note states local only');
assert.ok(/\[hidden\]\{display:none!important\}/.test(html), 'hidden rows stay hidden');
assert.ok(/@media \(min-width:780px\)\{\.grid2\{grid-template-columns:repeat\(3,minmax\(0,1fr\)\)\}\}/.test(html),
  'six fields lay out as a 3x2 grid on desktop');
assert.ok(!/https?:\/\//.test(html), 'no off-site links or requests');
assert.ok(!/<script[^>]+src="(?!\/assets\/)/.test(html), 'only local scripts');
assert.ok(!/\son(click|input|change|submit|keydown)=/.test(html), 'no inline event handlers');
assert.ok(!/fetch\(|XMLHttpRequest|localStorage|sessionStorage|indexedDB/.test(html),
  'page must not use the network or storage');
assert.equal(html.match(/<script/g).length, 3, 'theme init, shared app and the tool script');
assert.ok(html.includes('/assets/app.js'), 'shared script missing');
assert.ok(html.includes('/assets/style.css'), 'shared stylesheet missing');
assert.ok(/MemcachedCore/.test(html), 'core export present');
const ids = html.match(/\bid="[^"]+"/g).map((value) => value.slice(4, -1));
assert.equal(new Set(ids).size, ids.length, 'no duplicate ids');

console.log('memcached slab class: ' + record.testCases.length + ' catalog cases, ' + rows
  + ' grid rows, ' + VV.length + ' -vv ladder rows, ' + swept + ' swept trials passed');
