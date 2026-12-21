/* HyperLogLog: the paper's estimator against an independent register builder,
   the linear-counting and large-range branches, the published anchors (12 KB,
   0.81%, 1.04/sqrt(m), the three small alpha constants), a seeded sweep, catalog
   replay and the page's offline contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'hyperloglog-cardinality-calculator';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* hyperloglog-core:start */';
const endMarker = '/* hyperloglog-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\.|fetch\(|localStorage|navigator\./.test(core),
  'the core stays free of DOM and network access');
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = HyperLogLogCore;', sandbox);
const C = sandbox.module.exports;

const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record exists');

const plain = (value) => JSON.parse(JSON.stringify(value));
const close = (actual, expected, label, tolerance = 1e-9) => {
  assert.ok(Number.isFinite(actual), label + ': not finite');
  assert.ok(Math.abs(actual - expected) <= tolerance,
    label + ': expected ' + expected + ', got ' + actual);
};
const round = (value, places) => {
  const scale = 10 ** places;
  const rounded = Math.round(value * scale) / scale;
  return rounded === 0 ? 0 : rounded;
};

// ---- The published constants, written here as literals so the page has to
// agree with the paper rather than with a copy of its own formula.
const ALPHA = { 4: 0.673, 5: 0.697, 6: 0.709 };
const alphaFor = (p, m) => (ALPHA[p] !== undefined ? ALPHA[p] : 0.7213 / (1 + 1.079 / m));
const registersFor = (p) => 2 ** p;

// ---- An independent estimator: the same Figure 2 program, with the harmonic
// total accumulated by dividing rather than by multiplying a negative power.
function oracleEstimate(registers, p) {
  const m = registers.length;
  assert.equal(m, registersFor(p), 'oracle register count');
  let total = 0;
  for (const value of registers) total += 1 / (2 ** value);
  const raw = alphaFor(p, m) * m * m / total;
  const zeros = registers.filter((value) => value === 0).length;
  if (raw <= 2.5 * m && zeros > 0) {
    return { value: m * Math.log(m / zeros), raw, method: 'linear' };
  }
  if (raw > (2 ** 32) / 30) {
    assert.ok(raw < 2 ** 32, 'the oracle case stays inside the 32-bit range');
    return { value: -(2 ** 32) * Math.log(1 - raw / 2 ** 32), raw, method: 'large' };
  }
  return { value: raw, raw, method: 'raw' };
}

// The three constants the paper fixes, and the formula from 128 registers up.
for (const p of [4, 5, 6]) {
  close(C.alpha(p, registersFor(p)), ALPHA[p], 'alpha at p ' + p, 0);
}
for (let p = 7; p <= 18; p += 1) {
  const m = registersFor(p);
  close(C.alpha(p, m), 0.7213 / (1 + 1.079 / m), 'alpha at p ' + p, 1e-12);
}
close(C.alpha(4, 16), 0.673, 'alpha_16 is the published 0.673', 0);
close(C.alpha(5, 32), 0.697, 'alpha_32 is the published 0.697', 0);
close(C.alpha(6, 64), 0.709, 'alpha_64 is the published 0.709', 0);

// ---- 1.04/sqrt(m) and six bits per register: the Redis anchors.
for (let p = 4; p <= 18; p += 1) {
  const m = registersFor(p);
  close(C.standardError(m), 1.04 / Math.sqrt(m), 'standard error at p ' + p, 1e-15);
  close(C.memoryBytes(m), 6 * m / 8, 'six bits per register at p ' + p, 0);
  assert.ok(Number.isInteger(C.memoryBytes(m)), 'register memory is a whole number of bytes at p ' + p);
}
const redis = C.solve({ precision: '14', registers: '' });
assert.equal(redis.registers, 16384, 'p 14 holds 16,384 registers');
assert.equal(redis.memoryBytes, 12288, 'p 14 costs the 12,288 bytes Redis documents');
assert.equal(redis.memoryBytes / 1024, 12, 'the Redis 12 KB dense sketch');
close(redis.errorPct, 0.813, 'the 0.81% standard error Redis quotes, to three decimals', 5e-4);
close(100 * 1.04 / Math.sqrt(16384), 0.8125, 'p 14 is 0.8125% before rounding', 1e-12);
assert.equal(redis.method, 'none', 'a plan carries no estimate');
assert.equal(redis.estimate, null, 'a plan returns no estimate');
assert.equal(redis.zeros, null, 'a plan reads no registers');
assert.equal(C.solve({ precision: '4', registers: '' }).memoryBytes, 12, 'the smallest sketch is 12 bytes');
assert.equal(C.solve({ precision: '18', registers: '' }).memoryBytes, 196608, 'the largest sketch is 192 KiB');

// ---- Empty sketches and the linear-counting branch.
const sixteenZeros = '0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0';
const zeros16 = C.solve({ precision: '4', registers: sixteenZeros });
assert.equal(zeros16.method, 'linear', 'an empty sketch takes linear counting');
assert.equal(zeros16.zeros, 16, 'every register is empty');
assert.equal(zeros16.estimate, 0, 'an empty sketch estimates zero, not alpha*m');
const one16 = C.solve({ precision: '4', registers: '1 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0' });
assert.equal(one16.method, 'linear', 'one occupied register still takes linear counting');
assert.equal(one16.zeros, 15, 'fifteen empty registers');
assert.equal(one16.estimate, 1, 'sixteen registers with one hit is about one value');
close(one16.raw, round(0.673 * 256 / 15.5, 3), 'the raw estimate uses alpha_16 and the harmonic total', 1e-9);
assert.equal(C.solve({ precision: '4', registers: '10 10 10 10 10 10 10 10 10 10 10 10 10 10 10 10' }).method,
  'raw', 'a saturated sketch stays in the raw range');
close(C.solve({ precision: '4', registers: '10 10 10 10 10 10 10 10 10 10 10 10 10 10 10 10' }).estimate,
  11026, 'sixteen registers at ten estimate about 2^10 * alpha * 16', 1);

// ---- The estimator against registers built by the paper's own algorithm.
const MASK = (1n << 64n) - 1n;
function hash64(value) {
  let z = (BigInt(value) + 0x9E3779B97F4A7C15n) & MASK;
  z = ((z ^ (z >> 30n)) * 0xBF58476D1CE4E5B9n) & MASK;
  z = ((z ^ (z >> 27n)) * 0x94D049BB133111EBn) & MASK;
  return (z ^ (z >> 31n)) & MASK;
}
function buildRegisters(n, p) {
  const m = registersFor(p);
  const registers = new Array(m).fill(0);
  const remainderBits = BigInt(64 - p);
  for (let value = 0; value < n; value += 1) {
    const h = hash64(value);
    const index = Number(h >> remainderBits);
    const w = h & ((1n << remainderBits) - 1n);
    const rho = w === 0n ? Number(remainderBits) + 1 : Number(remainderBits) - w.toString(2).length + 1;
    if (rho > registers[index]) registers[index] = rho;
  }
  return registers;
}
const p = 10;
const m = registersFor(p);
const sigma = 1.04 / Math.sqrt(m);
for (const n of [0, 500, 5000, 20000]) {
  const registers = buildRegisters(n, p);
  const text = registers.join(' ');
  const result = C.solve({ precision: String(p), registers: text });
  const oracle = oracleEstimate(registers, p);
  assert.equal(result.method, oracle.method, 'the correction branch matches the paper at n ' + n);
  close(result.estimate, oracle.value, 'the estimate matches the oracle at n ' + n, 1);
  if (n === 0) {
    assert.equal(result.estimate, 0, 'no values means an empty sketch and a zero estimate');
    continue;
  }
  // A four-sigma band: the estimator is probabilistic, but a broken register
  // build or a wrong constant lands far outside it.
  const deviation = Math.abs(result.estimate - n) / n;
  assert.ok(deviation < 4 * sigma, 'n ' + n + ' estimates within four standard errors, got ' + deviation);
}
assert.equal(oracleEstimate(buildRegisters(5000, p), p).method, 'raw',
  'five thousand values on 1,024 registers is past the 2.5 m small range');
assert.equal(oracleEstimate(buildRegisters(500, p), p).method, 'linear',
  'five hundred values on 1,024 registers is a small-range sketch');

// ---- The chart the page draws: every precision from 4 to 18.
const rows = C.chart();
assert.equal(rows.length, 15, 'fifteen chart rows');
assert.equal(rows[0].p, 4, 'the chart starts at four');
assert.equal(rows[14].p, 18, 'the chart ends at eighteen');
for (const row of rows) {
  assert.equal(row.registers, registersFor(row.p), 'chart registers at p ' + row.p);
  assert.equal(row.memoryBytes, 6 * row.registers / 8, 'chart memory at p ' + row.p);
  close(row.errorPct, round(100 * 1.04 / Math.sqrt(row.registers), 3), 'chart error at p ' + row.p, 1e-12);
}

// ---- A seeded sweep of whole solutions against the independent estimator.
function makeRandom(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 4294967296;
  };
}
const random = makeRandom(20261217);
let checked = 0;
for (let index = 0; index < 400; index += 1) {
  const precision = 4 + Math.floor(random() * 5);
  const count = registersFor(precision);
  const maxRegister = 1 + Math.floor(random() * 20);
  const registers = [];
  for (let j = 0; j < count; j += 1) {
    registers.push(random() < 0.35 ? 0 : 1 + Math.floor(random() * maxRegister));
  }
  const separator = random() < 0.5 ? ' ' : ', ';
  const result = C.solve({ precision: String(precision), registers: registers.join(separator) });
  const oracle = oracleEstimate(registers, precision);
  assert.equal(result.precision, precision, 'precision echoed');
  assert.equal(result.registers, count, 'register count echoed');
  assert.equal(result.zeros, registers.filter((value) => value === 0).length, 'empty registers counted');
  assert.equal(result.method, oracle.method, 'branch at case ' + index);
  close(result.estimate, oracle.value, 'estimate at case ' + index, Math.max(1, oracle.value * 1e-9));
  close(result.raw, round(oracle.raw, 3), 'raw estimate at case ' + index, 1e-9 * Math.max(1, oracle.raw));
  checked += 1;
}
assert.equal(checked, 400, 'the sweep ran');

// ---- Boundaries and refusals by name.
const message = (input) => {
  try { C.solve(input); } catch (error) { return error.message; }
  return null;
};
const sixteen = '0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0';
assert.equal(C.solve({ precision: '4', registers: '' }).precision, 4, 'the lowest precision is accepted');
assert.equal(C.solve({ precision: '18', registers: '' }).precision, 18, 'the highest precision is accepted');
assert.equal(C.solve({ precision: '4', registers: sixteen }).registers, 16, 'a full register list is accepted');
assert.equal(C.solve({ precision: '4', registers: '0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,63' }).zeros, 15,
  'commas separate registers');
assert.equal(message({ precision: '' }), C.MESSAGES.precision, 'a blank precision is refused');
assert.equal(message({ precision: '3' }), C.MESSAGES.precision, 'a precision below four is refused');
assert.equal(message({ precision: '19' }), C.MESSAGES.precision, 'a precision above eighteen is refused');
assert.equal(message({ precision: '4.5' }), C.MESSAGES.precision, 'a fractional precision is refused');
assert.equal(message({ precision: 'p4' }), C.MESSAGES.precision, 'a non-numeric precision is refused');
assert.equal(message({ precision: '4', registers: '0 0 0 0 0 0 0 0 0 0 0 0 0 0 0' }),
  C.MESSAGES.registersCount.replace('{p}', '4').replace('{m}', '16').replace('{n}', '15'),
  'a short register list is refused with its counts');
assert.equal(message({ precision: '4', registers: '0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0' }),
  C.MESSAGES.registersCount.replace('{p}', '4').replace('{m}', '16').replace('{n}', '17'),
  'a long register list is refused with its counts');
assert.equal(message({ precision: '4', registers: '64 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0' }),
  C.MESSAGES.registerValue, 'a register above 63 is refused');
assert.equal(message({ precision: '4', registers: 'x 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0' }),
  C.MESSAGES.registerValue, 'a non-numeric register is refused');
assert.equal(message({ precision: '4', registers: '1.5 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0' }),
  C.MESSAGES.registerValue, 'a fractional register is refused');
assert.equal(message({ precision: '4', registers: Array(16).fill('63').join(' ') }),
  C.MESSAGES.range, 'registers past the 32-bit range are refused');

// ---- Catalog replay.
let replayed = 0;
let cases = 0;
for (const testCase of record.testCases) {
  cases += 1;
  const run = () => C.solve(testCase.input);
  if (testCase.kind === 'validation') {
    assert.throws(run, (error) => error.message === testCase.expectedError, testCase.name);
    continue;
  }
  const result = plain(run());
  for (const [field, expected] of Object.entries(testCase.expected)) {
    if (expected === null) {
      assert.equal(result[field], null, testCase.name + ' ' + field);
    } else if (typeof expected === 'number') {
      close(result[field], expected, testCase.name + ' ' + field, 1e-6 * Math.max(1, Math.abs(expected)));
    } else {
      assert.equal(result[field], expected, testCase.name + ' ' + field);
    }
    replayed += 1;
  }
}
assert.ok(cases >= 16, 'the catalog carries at least sixteen cases');
assert.ok(replayed >= 60, 'the golden cases publish their fields');

// ---- Catalog metadata and the page contract.
assert.equal(record.name, 'HyperLogLog Cardinality Calculator', 'name');
assert.equal(record.category, 'Data', 'category');
assert.equal(record.subcategory, 'Estimation & calculation', 'subcategory');
assert.equal(record.risk, 'low', 'risk: an estimator over supplied registers');
assert.equal(record.maturity, 'draft', 'maturity is draft');
assert.equal(record.reviewedAt, null, 'not yet reviewed');
assert.equal(record.listed, true, 'listed');
assert.ok(record.description.length > 100, 'description states the input and output');
assert.equal(record.sources.length, 3, 'three sources');
for (const source of record.sources) {
  assert.match(source.url, /^https:\/\//, 'source has an https URL');
  assert.ok(source.title.length > 80, 'source title is specific');
}
assert.ok(record.sources.some((source) => source.url.endsWith('FlFuGaMe07.pdf')), 'the paper source');
assert.ok(record.sources.some((source) => source.url.includes('redis.io')), 'the Redis documentation source');
assert.ok(record.sources.some((source) => source.url.includes('hyperloglog.c')), 'the register encoding source');
assert.ok(/1\.04 \/ sqrt\(m\)/.test(record.method), 'method states the standard error');
assert.ok(/0\.7213/.test(record.method), 'method states the bias formula');
assert.ok(/0\.673/.test(record.method) && /0\.709/.test(record.method), 'method states the small constants');
assert.ok(/12288/.test(record.method), 'method states the p 14 memory');
assert.ok(/2\.5 m/.test(record.method) && /2\^32/.test(record.method), 'method states both corrections');
assert.ok(record.method.length > 800, 'the method explains the estimator and the corrections');
assert.equal(new Set(record.tags).size, record.tags.length, 'tags are internally unique');
assert.equal(new Set(record.aliases).size, record.aliases.length, 'aliases are internally unique');
for (const alias of ['HyperLogLog Estimator', 'Distinct Count Estimator', 'Cardinality Sketch Calculator']) {
  assert.ok(record.aliases.includes(alias), 'alias present: ' + alias);
}
assert.equal(catalog.tools.length, 3121, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2859, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Data').length, 82, 'Data count');

// ---- The slug, name and aliases are unique across every record.
const owners = new Map();
for (const tool of catalog.tools) {
  for (const key of [tool.slug, tool.name].concat(tool.aliases || [])) {
    const folded = String(key).toLowerCase();
    if (!owners.has(folded)) owners.set(folded, new Set());
    owners.get(folded).add(tool.slug);
  }
}
for (const key of [record.slug, record.name].concat(record.aliases)) {
  assert.deepEqual(Array.from(owners.get(String(key).toLowerCase())), [slug], 'catalog key is unique: ' + key);
}

const markupIds = [...html.matchAll(/\sid="([^"]+)"/g)].map((match) => match[1]);
assert.equal(new Set(markupIds).size, markupIds.length, 'no duplicate element ids');
const requestedIds = [...html.matchAll(/getElementById\("([^"]+)"\)/g)].map((match) => match[1]);
assert.ok(requestedIds.length >= 10, 'the page looks up its controls');
for (const id of requestedIds) assert.ok(markupIds.includes(id), 'script looks up a missing element id: ' + id);
for (const id of ['precision', 'registers']) {
  assert.ok(html.includes('<label for="' + id + '"'), 'control is labelled: ' + id);
}
assert.ok(/role="alert"/.test(html), 'errors are announced');
assert.ok(/aria-live="polite"/.test(html), 'results are announced');
assert.ok(/\/assets\/style\.css/.test(html), 'shared stylesheet');
assert.ok(/\/assets\/theme-init\.js/.test(html) && /\/assets\/app\.js/.test(html), 'shared scripts');
assert.ok(/<main>/.test(html) && /<h1>/.test(html), 'landmark and heading');
assert.ok(/min-height:44px/.test(html), 'controls keep a touch-sized target');
assert.ok(/focus-visible/.test(html), 'keyboard focus is visible');
assert.ok(/@media \(max-width:600px\)/.test(html), 'the layout collapses on narrow screens');
assert.ok(/overflow-wrap:anywhere/.test(html), 'long values wrap');
assert.ok(!/fetch\s*\(|XMLHttpRequest|localStorage|sessionStorage|indexedDB|sendBeacon|new Function|eval\s*\(/.test(html),
  'no network, storage or dynamic evaluation');
assert.ok(!/https?:\/\//.test(html), 'no external URLs');
assert.ok(!/<img\b|<iframe\b|@import|<link[^>]+href="(?!\/assets\/style\.css)/.test(html), 'no foreign assets');
assert.ok(!/[^\x00-\x7F]/.test(html), 'the page source stays ASCII');
assert.ok(!/\son[a-z]+="/i.test(html), 'no inline event handlers');

console.log('hyperloglog: the paper constants, 1.04/sqrt(m) over 15 precisions, the 12,288-byte p 14 '
  + 'sketch and its 0.813% error, linear counting and the raw branch, registers built by the '
  + 'algorithm itself at 0, 500, 5,000 and 20,000 values, ' + checked + ' seeded sketches, '
  + replayed + ' catalog fields across ' + cases + ' cases replayed; page contract passes');
