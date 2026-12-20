/* MinHash Similarity: the published estimator against FNV-1a 64-bit vectors,
   an independent oracle over seeded document pairs, the binomial standard
   error, the LSH banding threshold, limits, catalog replay and the page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'minhash-similarity-calculator';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* minhash-similarity-core:start */';
const endMarker = '/* minhash-similarity-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\.|fetch\(|localStorage|navigator\./.test(core),
  'the core stays free of DOM and network access');
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = MinHashCore;', sandbox);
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
const solve = (input) => plain(C.solve(input));
const failure = (input) => {
  try { C.solve(input); } catch (error) { return error.message; }
  return null;
};

// ---------- Independent model, written from the documented rules.
const O_FNV_OFFSET = 14695981039346656037n;
const O_FNV_PRIME = 1099511628211n;
const O_MASK = (1n << 64n) - 1n;
const O_P = (1n << 61n) - 1n;
const O_SEED = 0x4d696e4861736821n;
function oracleFnv(text) {
  let hash = O_FNV_OFFSET;
  for (let i = 0; i < text.length; i += 1) {
    hash = ((hash ^ BigInt(text.charCodeAt(i))) * O_FNV_PRIME) & O_MASK;
  }
  return hash;
}
function oracleCoefs(k) {
  let state = O_SEED;
  const next = () => {
    state = (state + 0x9e3779b97f4a7c15n) & O_MASK;
    let z = state;
    z = ((z ^ (z >> 30n)) * 0xbf58476d1ce4e5b9n) & O_MASK;
    z = ((z ^ (z >> 27n)) * 0x94d049bb133111ebn) & O_MASK;
    return (z ^ (z >> 31n)) & O_MASK;
  };
  const out = [];
  for (let i = 0; i < k; i += 1) {
    out.push({ a: 1n + (next() % (O_P - 1n)), b: next() % O_P });
  }
  return out;
}
function oracleFold(source) {
  return String(source).toLowerCase().replace(/\s+/g, ' ').trim();
}
function oracleShingles(norm, size) {
  const list = [];
  const seen = new Set();
  for (let i = 0; i + size <= norm.length; i += 1) {
    const piece = norm.slice(i, i + size);
    if (!seen.has(piece)) { seen.add(piece); list.push(piece); }
  }
  return list;
}
function oracleRound(value, places) {
  const scale = 10 ** places;
  return Math.round(value * scale) / scale;
}
function oracleCheck(input) {
  const readInt = (raw, lo, hi, message) => {
    if (typeof raw === 'number') {
      if (!Number.isInteger(raw) || raw < lo || raw > hi) throw new Error(message);
      return raw;
    }
    const s = String(raw == null ? '' : raw).trim();
    if (!/^\d+$/.test(s)) throw new Error(message);
    const n = Number(s);
    if (n < lo || n > hi) throw new Error(message);
    return n;
  };
  const k = readInt(input.k, 16, 256, 'Enter a signature size k as a whole number from 16 to 256.');
  const size = readInt(input.shingle, 1, 10, 'Enter a shingle size as a whole number from 1 to 10.');
  const doc = (raw, label) => {
    if (String(raw == null ? '' : raw).length > 6000) throw new Error('Document ' + label + ' is longer than 6,000 characters.');
    const norm = oracleFold(raw);
    if (norm === '') throw new Error('Enter some text for document ' + label + '.');
    if (norm.length < size) throw new Error('Document ' + label + ' is shorter than the shingle size.');
    return norm;
  };
  return { k, size, a: doc(input.textA, 'A'), b: doc(input.textB, 'B') };
}
function oracleSolve(input) {
  const { k, size, a, b } = oracleCheck(input);
  const setA = new Set(oracleShingles(a, size));
  const setB = new Set(oracleShingles(b, size));
  const hashesA = Array.from(setA).map(oracleFnv);
  const hashesB = Array.from(setB).map(oracleFnv);
  const coefs = oracleCoefs(k);
  const sigA = coefs.map(({ a: aa, b: bb }) => hashesA.map((x) => (aa * x + bb) % O_P).reduce((m, v) => (v < m ? v : m)));
  const sigB = coefs.map(({ a: aa, b: bb }) => hashesB.map((x) => (aa * x + bb) % O_P).reduce((m, v) => (v < m ? v : m)));
  let shared = 0;
  for (const piece of setA) if (setB.has(piece)) shared += 1;
  const union = setA.size + setB.size - shared;
  let matches = 0;
  for (let i = 0; i < k; i += 1) if (sigA[i] === sigB[i]) matches += 1;
  const exact = shared / union;
  const est = matches / k;
  const se = Math.sqrt(est * (1 - est) / k);
  return {
    k,
    shingleSize: size,
    shinglesA: setA.size,
    shinglesB: setB.size,
    intersection: shared,
    union,
    exactJaccard: oracleRound(exact, 6),
    matches,
    estimate: oracleRound(est, 6),
    standardError: oracleRound(se, 6),
    margin95: oracleRound(1.96 * se, 6),
    difference: oracleRound(est - exact, 6),
    bytes: k * 8,
  };
}

// ---------- Published FNV-1a 64-bit vectors and the modulus.
const VECTORS = [
  ['', 0xcbf29ce484222325n],
  ['a', 0xaf63dc4c8601ec8cn],
  ['foobar', 0x85944171f73967e8n],
];
for (const [text, full] of VECTORS) {
  assert.equal(C.hash64(text), full, 'FNV-1a 64-bit vector for ' + JSON.stringify(text));
  assert.equal(oracleFnv(text), full, 'oracle FNV-1a vector for ' + JSON.stringify(text));
}
assert.equal(C.modulus, (1n << 61n) - 1n, 'the modulus is the Mersenne prime 2^61 - 1');
assert.equal(C.modulus, 0x1fffffffffffffffn, 'the modulus in hex');
// A supplementary plane character is two UTF-16 code units, hashed as such.
const emoji = '\u{1F600}';
assert.equal(emoji.length, 2, 'the emoji is a surrogate pair');
assert.equal(C.hash64(emoji), oracleFnv('\ud83d\ude00'), 'surrogates are hashed as code units');

// ---------- Coefficients: fixed SplitMix64 stream, a in 1..p-1, b in 0..p-1.
const coefs = C.coefficients(8);
assert.equal(coefs.length, 8, 'one pair per hash function');
for (const pair of coefs) {
  assert.equal(typeof pair.a, 'bigint', 'a is a BigInt');
  assert.ok(pair.a >= 1n && pair.a < C.modulus, 'a sits in 1..p-1');
  assert.ok(pair.b >= 0n && pair.b < C.modulus, 'b sits in 0..p-1');
}
const coefHex = (list) => Array.from(list, (pair) => ({ a: pair.a.toString(), b: pair.b.toString() }));
assert.equal(JSON.stringify(coefHex(coefs)), JSON.stringify(coefHex(oracleCoefs(8))), 'the coefficient stream matches the oracle');
assert.equal(JSON.stringify(coefHex(C.coefficients(8))), JSON.stringify(coefHex(coefs)), 'the coefficient stream is deterministic');

// ---------- Normalisation and shingles.
assert.equal(C.normalize('  The Quick\tBrown\nFOX  '), 'the quick brown fox', 'case folds and whitespace collapses');
assert.equal(C.normalize(''), '', 'empty text stays empty');
const pieces = C.shingles('abcabc', 2);
assert.deepEqual(Array.from(pieces).sort(), ['ab', 'bc', 'ca'], 'distinct shingles of a repeated string');
assert.equal(C.shingles('abc', 3).size, 1, 'one shingle at the exact length');
assert.equal(C.shingles('abc', 4).size, 0, 'no shingle when the text is too short');

// ---------- Structural anchors of the estimator.
const identical = solve({ k: '64', shingle: '5', textA: 'alpha beta gamma delta', textB: 'alpha beta gamma delta' });
assert.equal(identical.exactJaccard, 1, 'identical texts have exact Jaccard 1');
assert.equal(identical.estimate, 1, 'identical texts match on every position');
assert.equal(identical.matches, 64, 'all 64 positions match');
assert.equal(identical.standardError, 0, 'the binomial standard error is zero at an estimate of 1');
assert.equal(identical.margin95, 0, 'the margin is zero with zero error');
assert.equal(identical.difference, 0, 'no difference from the exact value');
assert.equal(identical.bytes, 512, '64 values at 8 bytes each');

const disjoint = solve({ k: '64', shingle: '4', textA: 'abcdefghij', textB: 'klmnopqrst' });
assert.equal(disjoint.intersection, 0, 'no shared shingle');
assert.equal(disjoint.exactJaccard, 0, 'disjoint sets have exact Jaccard 0');
assert.equal(disjoint.union, disjoint.shinglesA + disjoint.shinglesB, 'union is the sum when disjoint');
close(disjoint.standardError, Math.sqrt(disjoint.estimate * (1 - disjoint.estimate) / 64), 'binomial standard error at the estimate', 1e-6);
close(disjoint.margin95, 1.96 * Math.sqrt(disjoint.estimate * (1 - disjoint.estimate) / 64), '95% margin is 1.96 standard errors', 1e-5);
for (let i = 0; i < 5; i += 1) assert.ok(disjoint.estimate >= 0 && disjoint.estimate <= 1, 'estimate stays in [0, 1]');

// The same shingle sets with a different spacing and case give the same result.
const folded = solve({ k: '64', shingle: '4', textA: '  The Quick\tBrown\nFox  ', textB: 'the quick brown fox' });
assert.equal(folded.exactJaccard, 1, 'case and whitespace do not change the sets');
assert.equal(folded.estimate, 1, 'the folded pair matches on every position');
assert.equal(folded.shinglesA, 16, 'sixteen 4-character shingles for "the quick brown fox"');

// A single character edit in a short document changes some but not all shingles.
const edited = solve({ k: '128', shingle: '5',
  textA: 'the red fox chased the blue ball across the green field',
  textB: 'the red fox chased the red ball across the green field' });
assert.ok(edited.exactJaccard > 0.7 && edited.exactJaccard < 1, 'one word keeps most shingles');
assert.ok(edited.matches < 128, 'the signatures do not agree everywhere');
assert.equal(edited.estimate, Math.round((edited.matches / 128) * 1e6) / 1e6, 'estimate is matches / k');
assert.ok(Math.abs(edited.estimate - edited.exactJaccard) < 0.2, 'the estimate sits near the exact value');

// The shingle size changes the set: a 1-character set is much smaller than a 5-character set.
const oneChar = solve({ k: '32', shingle: '1', textA: 'mississippi', textB: 'mississippi' });
assert.equal(oneChar.shinglesA, 4, 'mississippi has four distinct letters');
const fiveChar = solve({ k: '32', shingle: '5', textA: 'mississippi', textB: 'mississippi' });
assert.equal(fiveChar.shinglesA, 7, 'mississippi has seven distinct 5-character shingles');
assert.ok(fiveChar.shinglesA > oneChar.shinglesA, 'longer shingles can be more distinct');

// k = 16 and k = 256 are the accepted ends.
for (const k of ['16', '256']) {
  const edge = solve({ k, shingle: '3', textA: 'abcdef', textB: 'abcxyz' });
  assert.equal(edge.k, Number(k), 'k accepted at ' + k);
  assert.equal(edge.bytes, Number(k) * 8, 'memory at ' + k);
  assert.equal(edge.matches, edge.matches, 'matches present at ' + k);
  assert.ok(edge.matches >= 0 && edge.matches <= Number(k), 'matches in range at ' + k);
}
// Numbers are accepted wherever digits are.
const numeric = solve({ k: 32, shingle: 4, textA: 'the quick brown fox', textB: 'the quick brown fax' });
assert.equal(numeric.k, 32, 'numeric k accepted');
assert.equal(numeric.shingleSize, 4, 'numeric shingle accepted');
assert.deepEqual(numeric, plain(C.solve({ k: '32', shingle: '4', textA: 'the quick brown fox', textB: 'the quick brown fax' })),
  'numbers and digit strings give the same result');

// ---------- LSH banding plan.
const plan = C.lshFor(128);
assert.equal(plan.length, 8, 'k = 128 has eight divisors');
assert.deepEqual(Array.from(plan, (row) => row.rows), [1, 2, 4, 8, 16, 32, 64, 128], 'rows ascend through the divisors');
for (const row of plan) {
  assert.equal(row.bands * row.rows, 128, 'bands times rows is k');
  assert.ok(row.threshold > 0 && row.threshold < 1, 'threshold lies inside (0, 1)');
  // At the listed threshold the candidate probability 1 - (1 - s^r)^b is one half,
  // up to the six-decimal rounding of the published threshold.
  const probability = 1 - Math.pow(1 - Math.pow(row.threshold, row.rows), row.bands);
  close(probability, 0.5, 'candidate probability at the threshold for r=' + row.rows, 2e-4);
  const exactThreshold = Math.pow(1 - Math.pow(0.5, 1 / row.bands), 1 / row.rows);
  close(row.threshold, exactThreshold, 'rounded threshold for r=' + row.rows, 5e-7);
  // The probability is monotone in s.
  const lower = 1 - Math.pow(1 - Math.pow(row.threshold * 0.9, row.rows), row.bands);
  const upper = 1 - Math.pow(1 - Math.pow(Math.min(1, row.threshold * 1.1), row.rows), row.bands);
  assert.ok(lower < probability && probability < upper, 'candidate probability rises with similarity at r=' + row.rows);
}
// One band of all rows needs near-identical sets; one row in every band accepts small similarity.
close(plan[0].threshold, 1 - Math.pow(0.5, 1 / 128), 'r=1 threshold is 1 - 0.5^(1/128)', 1e-6);
close(plan[7].threshold, Math.pow(0.5, 1 / 128), 'r=128 threshold is 0.5^(1/128)', 1e-6);
assert.equal(C.lshFor(240).length, 20, 'k = 240 has twenty divisors');
assert.deepEqual(solve({ k: '40', shingle: '5', textA: 'abcdefgh', textB: 'abcdefgh' }).lsh.map((row) => row.rows), [1, 2, 4, 5, 8, 10, 20, 40], 'k = 40 rows');

// ---------- Limits and refusals.
assert.equal(failure({ k: '15', shingle: '5', textA: 'abcdef', textB: 'abcdef' }), C.MESSAGES.k, 'k = 15 refused');
assert.equal(failure({ k: '257', shingle: '5', textA: 'abcdef', textB: 'abcdef' }), C.MESSAGES.k, 'k = 257 refused');
assert.equal(failure({ k: '12.5', shingle: '5', textA: 'abcdef', textB: 'abcdef' }), C.MESSAGES.k, 'decimal k refused');
const spaceK = failure({ k: ' 60 ', shingle: ' 5 ', textA: 'abcdef', textB: 'abcdef' });
assert.equal(spaceK, null, 'padded whole numbers are accepted');
assert.equal(failure({ k: '64', shingle: '0', textA: 'abcdef', textB: 'abcdef' }), C.MESSAGES.shingle, 'shingle 0 refused');
assert.equal(failure({ k: '64', shingle: '11', textA: 'abcdef', textB: 'abcdef' }), C.MESSAGES.shingle, 'shingle 11 refused');
assert.equal(failure({ k: '64', shingle: '2.5', textA: 'abcdef', textB: 'abcdef' }), C.MESSAGES.shingle, 'decimal shingle refused');
assert.equal(failure({ k: '64', shingle: '5', textA: '', textB: 'abcdef' }), C.MESSAGES.emptyA, 'empty A refused');
assert.equal(failure({ k: '64', shingle: '5', textA: '   \n\t ', textB: 'abcdef' }), C.MESSAGES.emptyA, 'whitespace A refused');
assert.equal(failure({ k: '64', shingle: '5', textA: 'abcdef', textB: '  ' }), C.MESSAGES.emptyB, 'empty B refused');
assert.equal(failure({ k: '64', shingle: '5', textA: 'abcd', textB: 'abcdef' }), C.MESSAGES.shortA, 'A shorter than the shingle refused');
assert.equal(failure({ k: '64', shingle: '5', textA: 'abcdef', textB: 'abcd' }), C.MESSAGES.shortB, 'B shorter than the shingle refused');
assert.equal(failure({ k: '64', shingle: '5', textA: 'abcde', textB: 'abcde' }), null, 'texts equal to the shingle size accepted');
// 6,000 characters is the limit; one more is refused.
const okText = 'a'.repeat(6000);
const atLimit = solve({ k: '16', shingle: '5', textA: okText, textB: okText });
assert.equal(atLimit.shinglesA, 1, 'a run of one character has one distinct shingle');
assert.equal(atLimit.estimate, 1, 'identical long texts give an exact estimate');
assert.equal(failure({ k: '16', shingle: '5', textA: 'a'.repeat(6001), textB: okText }), C.MESSAGES.longA, '6,001 characters refused for A');
assert.equal(failure({ k: '16', shingle: '5', textA: okText, textB: 'a'.repeat(6001) }), C.MESSAGES.longB, '6,001 characters refused for B');
// The raw length is checked before whitespace is collapsed.
assert.equal(failure({ k: '16', shingle: '5', textA: ' '.repeat(5998) + 'abcde', textB: 'abcde' }), C.MESSAGES.longA,
  'whitespace counts toward the 6,000 character cap');

// ---------- Seeded sweep against the independent oracle.
function lcg(seed) {
  let state = seed >>> 0;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 4294967296;
  };
}
const random = lcg(20261220);
const KS = ['16', '24', '32', '48', '64', '96', '128', '192', '256'];
const SIZES = ['1', '2', '3', '5', '7', '10'];
const WORDS = ['alpha', 'beta', 'gamma', 'delta', 'epsilon', 'zeta', 'eta', 'theta', 'iota', 'kappa',
  'lambda', 'mu', 'nu', 'xi', 'omicron', 'pi', 'rho', 'sigma', 'tau', 'upsilon'];
let checked = 0;
for (let index = 0; index < 100; index += 1) {
  const vocab = WORDS.slice(0, 4 + Math.floor(random() * 10));
  const make = (count) => Array.from({ length: count }, () => vocab[Math.floor(random() * vocab.length)]).join(' ');
  const textA = make(8 + Math.floor(random() * 34));
  let textB;
  if (random() < 0.3) {
    textB = make(8 + Math.floor(random() * 34));
  } else {
    const tokens = textA.split(' ');
    if (random() < 0.75) {
      const at = Math.floor(random() * tokens.length);
      tokens[at] = WORDS[Math.floor(random() * WORDS.length)];
    }
    textB = tokens.join(' ');
  }
  const input = { k: KS[Math.floor(random() * KS.length)], shingle: SIZES[Math.floor(random() * SIZES.length)],
    textA: (random() < 0.2 ? '  ' + textA : textA), textB };
  const result = solve(input);
  const oracle = oracleSolve(input);
  const { lsh: lshPlan, ...scalar } = result;
  assert.deepEqual(scalar, oracle, 'oracle agrees at case ' + index);
  assert.deepEqual(result.lsh.map((row) => row.rows), Array.from(C.lshFor(result.k), (row) => row.rows), 'lsh rows at case ' + index);
  for (const row of result.lsh) assert.equal(row.bands * row.rows, result.k, 'band split at case ' + index);
  // The estimate sits inside five binomial standard errors of the exact value whenever the bound is defined.
  if (result.exactJaccard > 0.05 && result.exactJaccard < 0.95 && result.k >= 32) {
    const sigma = Math.sqrt(result.exactJaccard * (1 - result.exactJaccard) / result.k);
    assert.ok(Math.abs(result.estimate - result.exactJaccard) <= 5 * sigma + 1e-6,
      'estimate inside five standard errors at case ' + index + ': ' + result.estimate + ' vs ' + result.exactJaccard);
  }
  assert.equal(result.bytes, result.k * 8, 'memory at case ' + index);
  assert.equal(result.union, result.shinglesA + result.shinglesB - result.intersection, 'inclusion-exclusion at case ' + index);
  assert.equal(result.difference, Math.round((result.matches / result.k - result.intersection / result.union) * 1e6) / 1e6,
    'difference at case ' + index);
  checked += 1;
}
assert.equal(checked, 100, 'the seeded sweep ran');

// ---------- Catalog replay.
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
      close(result[field], expected, testCase.name + ' ' + field, 1e-8 * Math.max(1, Math.abs(expected)));
    } else {
      assert.equal(result[field], expected, testCase.name + ' ' + field);
    }
    replayed += 1;
  }
}
assert.ok(cases >= 40, 'the catalog carries at least forty cases');
assert.ok(replayed >= 350, 'the golden cases publish their fields');

// ---------- Catalog metadata and the page contract.
assert.equal(record.name, 'MinHash Similarity Calculator', 'name');
assert.equal(record.category, 'Data', 'category');
assert.equal(record.subcategory, 'Estimation & calculation', 'subcategory');
assert.equal(record.risk, 'low', 'risk: an estimator over supplied text');
assert.equal(record.maturity, 'draft', 'maturity is draft');
assert.equal(record.reviewedAt, null, 'not yet reviewed');
assert.equal(record.listed, true, 'listed');
assert.ok(record.description.length > 100, 'description states the input and output');
assert.equal(record.sources.length, 4, 'four sources');
for (const source of record.sources) {
  assert.match(source.url, /^https?:\/\//, 'source has a URL');
  assert.ok(source.title.length > 80, 'source title is specific');
}
assert.ok(record.sources.some((source) => source.url === 'https://en.wikipedia.org/wiki/MinHash'), 'the MinHash source');
assert.ok(record.sources.some((source) => source.url === 'https://en.wikipedia.org/wiki/Locality-sensitive_hashing'), 'the LSH source');
assert.ok(record.sources.some((source) => source.url === 'https://en.wikipedia.org/wiki/Universal_hashing'), 'the universal hashing source');
assert.ok(record.sources.some((source) => source.url === 'http://www.isthe.com/chongo/tech/comp/fnv/index.html'), 'the FNV reference source');
assert.ok(/2\^61 - 1/.test(record.method), 'method states the Mersenne modulus');
assert.ok(/sqrt\(J\(1-J\)\/k\)/.test(record.method), 'method states the standard error');
assert.ok(/1 - \(1 - J\^r\)\^b/.test(record.method), 'method states the banding probability');
assert.ok(/0xcbf29ce484222325/.test(record.method) && /0x100000001b3/.test(record.method), 'method states the FNV constants');
assert.ok(/SplitMix64/.test(record.method), 'method names the coefficient stream');
assert.ok(/6,000 characters/.test(record.method) && /16 to 256/.test(record.method) && /1 to 10/.test(record.method), 'method states the limits');
assert.ok(record.method.length > 1200, 'the method explains the sketch and its limits');
assert.ok(record.guidance && record.guidance.length > 80, 'guidance explains the estimator');
assert.equal(new Set(record.tags).size, record.tags.length, 'tags are internally unique');
assert.equal(new Set(record.aliases).size, record.aliases.length, 'aliases are internally unique');
for (const alias of ['MinHash Signature Calculator', 'MinHash Jaccard Estimator', 'Near-Duplicate Similarity Estimator']) {
  assert.ok(record.aliases.includes(alias), 'alias present: ' + alias);
}
assert.equal(catalog.tools.length, 3113, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2851, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Data').length, 82, 'Data count');

// ---------- The slug, name and aliases are unique across every record.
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
for (const id of ['mh-k', 'mh-shingle', 'mh-a', 'mh-b']) {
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
assert.ok(/textContent/.test(html), 'the page writes values as text');
assert.ok(/ctrlKey/.test(html), 'Ctrl+Enter runs the form from the text areas');
assert.ok(!/fetch\s*\(|XMLHttpRequest|localStorage|sessionStorage|indexedDB|sendBeacon|new Function|eval\s*\(/.test(html),
  'no network, storage or dynamic evaluation');
assert.ok(!/https?:\/\//.test(html), 'no external URLs');
assert.ok(!/<img\b|<iframe\b|@import|<link[^>]+href="(?!\/assets\/style\.css)/.test(html), 'no foreign assets');
assert.ok(!/[^\x00-\x7F]/.test(html), 'the page source stays ASCII');
assert.ok(!/\son[a-z]+="/i.test(html), 'no inline event handlers');

console.log('minhash-similarity: ' + checked + ' seeded document pairs against an independent oracle, '
  + VECTORS.length + ' FNV-1a 64-bit vectors, LSH threshold checks for k = 128, 240 and 40, limits at 6,000 characters, '
  + replayed + ' catalog fields across ' + cases + ' cases replayed; page contract passes');
