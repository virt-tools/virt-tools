/* BSON inspector: input decoding, catalog replay, Decimal128 vectors from the
   MongoDB driver, an independent encoder for random round trips, refusals,
   tree limits and the page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'bson-inspector';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* bson-core:start */';
const endMarker = '/* bson-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/\bdocument\.(getElementById|querySelector|createElement|addEventListener)/.test(core),
  'the core stays free of DOM access');
assert.ok(!/\bwindow\./.test(core), 'the core stays free of window access');
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = BsonCore;', sandbox);
const C = sandbox.module.exports;

const plain = (value) => JSON.parse(JSON.stringify(value));
const run = (text, format) => plain(C.compute({ text, format: format || 'hex' }));
const failure = (text, format) => {
  try { run(text, format); } catch (error) { return error.message; }
  return null;
};
const bytesOf = (hex) => Uint8Array.from(Buffer.from(hex, 'hex'));

// ---- Exported contract.
assert.deepEqual(plain(Object.keys(C)).sort(), ['MAX_DEPTH', 'MAX_ELEMENTS', 'MAX_INPUT_BYTES', 'MAX_ROWS',
  'SUBTYPE_NAMES', 'TYPE_NAMES', 'compute', 'decodeBase64', 'decodeHex', 'formatDecimal', 'inspect',
  'isoFromMs']);
assert.equal(C.MAX_DEPTH, 64);
assert.equal(C.MAX_ROWS, 400);
assert.equal(C.TYPE_NAMES['19'], 'decimal128');
assert.equal(C.TYPE_NAMES['-1'], 'min key');
assert.equal(C.SUBTYPE_NAMES['4'], 'UUID');

// ---- Input decoding.
assert.equal(C.decodeHex('16 00 00 00 00').length, 5);
assert.equal(C.decodeHex('0x1600000000').length, 5);
assert.equal(Buffer.from(C.decodeHex('1600000000')).toString('hex'), '1600000000');
const hello = '160000000268656c6c6f0006000000776f726c640000';
const helloBase64 = Buffer.from(hello, 'hex').toString('base64');
assert.equal(Buffer.from(C.decodeBase64(helloBase64)).toString('hex'), hello);
assert.equal(Buffer.from(C.decodeBase64(helloBase64.replace(/=+$/, ''))).toString('hex'), hello,
  'unpadded Base64 is accepted');
assert.equal(Buffer.from(C.decodeBase64(helloBase64.replace(/\+/g, '-').replace(/\//g, '_'))).toString('hex'), hello,
  'URL-safe Base64 is accepted');
assert.equal(failure('', 'hex'), 'Paste a BSON document as hexadecimal bytes or Base64.');
assert.equal(failure('   ', 'hex'), 'Paste a BSON document as hexadecimal bytes or Base64.');
assert.equal(failure('abc', 'hex'), 'The hexadecimal input has an odd number of digits; every byte needs two.');
assert.equal(failure('zz', 'hex'), 'The hexadecimal input contains "z", which is not a hexadecimal digit.');
assert.equal(failure('!!!!', 'base64'), 'The Base64 input contains a character outside the Base64 alphabet.');

// ---- Decimal128 vectors produced by the MongoDB bson driver at authoring time.
const DECIMALS = [
  ['0', '00000000000000000000000000004030'],
  ['-0', '000000000000000000000000000040b0'],
  ['1', '01000000000000000000000000004030'],
  ['-1', '010000000000000000000000000040b0'],
  ['1.00', '64000000000000000000000000003c30'],
  ['0.001', '01000000000000000000000000003a30'],
  ['1E+3', '01000000000000000000000000004630'],
  ['1E-7', '01000000000000000000000000003230'],
  ['12.50', 'e2040000000000000000000000003c30'],
  ['1234567890123456789012345678901234', 'f2af967ed05c82de3297ff6fde3c4030'],
  ['9.999999999999999999999999999999999E+6144', 'ffffffff638e8d37c087adbe09edff5f'],
  ['1E-6176', '01000000000000000000000000000000'],
  ['0.00', '00000000000000000000000000003c30'],
  ['0E+5', '00000000000000000000000000004a30'],
  ['-0.75', '4b000000000000000000000000003cb0'],
  ['2.5', '19000000000000000000000000003e30'],
  ['100', '64000000000000000000000000004030'],
  ['0.10', '0a000000000000000000000000003c30'],
  ['1.000000000000000000000000000000000', '000000000a5bc138938d44c64d31fe2f'],
  ['NaN', '0000000000000000000000000000007c'],
  ['Infinity', '00000000000000000000000000000078'],
  ['-Infinity', '000000000000000000000000000000f8'],
  ['1.2345678E-7', '4e61bc00000000000000000000002430'],
  ['-9E-6176', '09000000000000000000000000000080'],
  ['7.0E+6100', '4600000000000000000000000000e65f'],
];
for (const [text, hex] of DECIMALS) {
  assert.equal(C.formatDecimal(bytesOf(hex), 0), text, 'decimal ' + text);
}

// ---- An independent encoder and a seeded generator for round trips.
function uint32(value) {
  const buffer = Buffer.alloc(4);
  buffer.writeUInt32LE(value);
  return buffer;
}
function int32(value) {
  const buffer = Buffer.alloc(4);
  buffer.writeInt32LE(value);
  return buffer;
}
function int64(value) {
  const buffer = Buffer.alloc(8);
  buffer.writeBigInt64LE(BigInt(value));
  return buffer;
}
function uint64(value) {
  const buffer = Buffer.alloc(8);
  buffer.writeBigUInt64LE(BigInt(value));
  return buffer;
}
function f64(value) {
  const buffer = Buffer.alloc(8);
  buffer.writeDoubleLE(value);
  return buffer;
}
function cstring(text) {
  return Buffer.concat([Buffer.from(text, 'utf8'), Buffer.from([0])]);
}
function bsonString(text) {
  const raw = Buffer.from(text, 'utf8');
  return Buffer.concat([int32(raw.length + 1), raw, Buffer.from([0])]);
}
function element(name, code, payload) {
  return Buffer.concat([Buffer.from([code]), cstring(name), payload]);
}
function document(elements) {
  const body = Buffer.concat(elements);
  return Buffer.concat([int32(body.length + 5), body, Buffer.from([0])]);
}
function array(items) {
  return document(items.map((item, index) => element(String(index), item.code, item.payload)));
}

function mulberry32(seed) {
  return function () {
    seed |= 0;
    seed = (seed + 0x6D2B79F5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const STRINGS = ['alpha', 'beta', 'héllo', '日本語', '😀 smile', '', ' spaced ', 'quote"mark', 'line' + '\n' + 'break'];
const PATTERNS = ['^a.*z$', 'foo', 'a+b?', '(x|y)'];
const OPTIONS = ['', 'i', 'im', 'ms', 'imsux'];

function randomValue(random, depth) {
  const pick = Math.floor(random() * 12);
  if (pick === 0) {
    const text = STRINGS[Math.floor(random() * STRINGS.length)];
    return { code: 2, payload: bsonString(text), value: text };
  }
  if (pick === 1) {
    const number = Math.floor(random() * 4294967296) - 2147483648;
    return { code: 16, payload: int32(number), value: number };
  }
  if (pick === 2) {
    if (random() < 0.3) {
      const high = BigInt(Math.floor(random() * 2 ** 31));
      const low = BigInt(Math.floor(random() * 2 ** 32));
      let big = (high << 32n) | low;
      if (random() < 0.5) big = -big;
      const value = (big <= 9007199254740991n && big >= -9007199254740991n)
        ? Number(big) : { $numberLong: big.toString() };
      return { code: 18, payload: int64(big), value };
    }
    const number = Math.floor(random() * 2 * 9007199254740991) - 9007199254740991;
    return { code: 18, payload: int64(number), value: number };
  }
  if (pick === 3) {
    const number = Math.round((random() * 2 - 1) * 1e9) / 1000;
    return { code: 1, payload: f64(number), value: number };
  }
  if (pick === 4) {
    const flag = random() < 0.5;
    return { code: 8, payload: Buffer.from([flag ? 1 : 0]), value: flag };
  }
  if (pick === 5) return { code: 10, payload: Buffer.from([]), value: null };
  if (pick === 6) {
    const raw = Buffer.alloc(12);
    for (let i = 0; i < 12; i += 1) raw[i] = Math.floor(random() * 256);
    return { code: 7, payload: raw, value: { $oid: raw.toString('hex') } };
  }
  if (pick === 7) {
    const millis = Math.floor((random() * 2 - 1) * 4e12);
    return { code: 9, payload: int64(millis), value: { $date: new Date(millis).toISOString() } };
  }
  if (pick === 8) {
    const subtype = random() < 0.5 ? 0 : (random() < 0.5 ? 4 : 128);
    const size = subtype === 4 ? 16 : Math.floor(random() * 8);
    const raw = Buffer.alloc(size);
    for (let i = 0; i < size; i += 1) raw[i] = Math.floor(random() * 256);
    const subtypeHex = subtype.toString(16).padStart(2, '0');
    return {
      code: 5,
      payload: Buffer.concat([int32(size), Buffer.from([subtype]), raw]),
      value: { $binary: { base64: raw.toString('base64'), subType: subtypeHex } },
    };
  }
  if (pick === 9) {
    const pattern = PATTERNS[Math.floor(random() * PATTERNS.length)];
    const options = OPTIONS[Math.floor(random() * OPTIONS.length)];
    return {
      code: 11,
      payload: Buffer.concat([cstring(pattern), cstring(options)]),
      value: { $regularExpression: { pattern, options } },
    };
  }
  if (pick === 10 && depth < 3) {
    const count = Math.floor(random() * 4);
    const items = [];
    const values = [];
    for (let i = 0; i < count; i += 1) {
      const item = randomValue(random, depth + 1);
      items.push(item);
      values.push(item.value);
    }
    return { code: 4, payload: array(items), value: values };
  }
  if (pick === 11) {
    const seconds = Math.floor(random() * 4294967296);
    const increment = Math.floor(random() * 4294967296);
    return {
      code: 17,
      payload: uint64((BigInt(seconds) << 32n) | BigInt(increment)),
      value: { $timestamp: { t: seconds, i: increment } },
    };
  }
  const count = Math.floor(random() * 3);
  const elements = [];
  const value = {};
  for (let i = 0; i < count; i += 1) {
    const item = randomValue(random, depth + 1);
    elements.push(element('k' + i, item.code, item.payload));
    value['k' + i] = item.value;
  }
  return { code: 3, payload: document(elements), value };
}

const random = mulberry32(20261206);
let randomFailures = 0;
for (let round = 0; round < 200; round += 1) {
  const elements = [];
  const expected = {};
  const count = Math.floor(random() * 6);
  for (let index = 0; index < count; index += 1) {
    const item = randomValue(random, 1);
    elements.push(element('f' + index, item.code, item.payload));
    expected['f' + index] = item.value;
  }
  const raw = document(elements);
  const result = run(raw.toString('hex'));
  if (result.bytes !== raw.length || result.fields !== count) randomFailures += 1;
  assert.deepEqual(result.json, expected, 'random document ' + round);
  assert.equal(result.bytes, raw.length, 'random bytes ' + round);
  assert.equal(result.fields, count, 'random fields ' + round);
  const base64 = run(raw.toString('base64'), 'base64');
  assert.deepEqual(base64.json, expected, 'base64 document ' + round);
}
assert.equal(randomFailures, 0);

// ---- Nesting limits and the row cap.
let nested = document([]);
for (let level = 1; level < 64; level += 1) nested = document([element('n', 3, nested)]);
const deep = run(nested.toString('hex'));
assert.equal(deep.depth, 64);
assert.equal(deep.fields, 1);
const tooDeep = document([element('n', 3, nested)]).toString('hex');
assert.ok(/^The document nests deeper than 64 levels \(byte \d+\)$/.test(failure(tooDeep)),
  'the 65th level is refused with its byte');

const many = document(Array.from({ length: 420 }, (_, index) => element('k' + index, 16, int32(index))));
const wide = run(many.toString('hex'));
assert.equal(wide.fields, 420);
assert.equal(wide.rows.length, 400);
assert.equal(wide.truncated, true);

// ---- Duplicate names and deprecated types.
const duplicate = document([element('a', 16, int32(1)), element('a', 16, int32(2))]);
const duplicated = run(duplicate.toString('hex'));
assert.equal(duplicated.fields, 2);
assert.equal(duplicated.duplicates, 1);
assert.equal(duplicated.json.a, 2, 'the JSON view keeps the last value');
assert.equal(duplicated.warnings.length, 1);
assert.ok(/repeats inside one document/.test(duplicated.warnings[0]));
const codes = run(document([
  element('undef', 6, Buffer.from([])),
  element('sym', 14, bsonString('sym')),
  element('cws', 15, Buffer.concat([
    int32(4 + bsonString('x=1').length + document([element('x', 16, int32(1))]).length),
    bsonString('x=1'),
    document([element('x', 16, int32(1))]),
  ])),
]).toString('hex'));
assert.deepEqual(codes.deprecated.sort(), ['code with scope', 'symbol', 'undefined']);

// ---- The published catalog cases replay exactly.
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record missing');
assert.equal(catalog.tools.filter((tool) => tool.slug === slug).length, 1, 'the slug appears once');
assert.equal(record.name, 'BSON Inspector');
assert.equal(record.category, 'Encoding');
assert.equal(record.subcategory, 'Conversion');
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.equal(record.reviewedAt, null);
assert.equal(record.listed, true);
assert.equal(record.sources.length, 3);
assert.ok(record.sources.every((source) => /^https:\/\//.test(source.url)));
assert.equal(record.testCases.length, 33, '33 catalog cases');
assert.equal(record.testCases.filter((entry) => entry.kind === 'golden').length, 8);
assert.equal(record.testCases.filter((entry) => entry.kind === 'boundary').length, 8);
assert.equal(record.testCases.filter((entry) => entry.kind === 'validation').length, 17);

for (const testCase of record.testCases) {
  const input = { text: testCase.input.data, format: testCase.input.format };
  if (testCase.expected.error) {
    assert.equal(failure(input.text, input.format), testCase.expected.error, 'refusal: ' + testCase.name);
    continue;
  }
  const result = run(input.text, input.format);
  const expected = testCase.expected;
  for (const key of ['bytes', 'fields', 'elements', 'depth']) {
    assert.equal(result[key], expected[key], testCase.name + ' ' + key);
  }
  assert.deepEqual(result.json, expected.json, testCase.name + ' json');
  const top = result.rows.filter((row) => row.depth === 1).map((row) => [row.name, row.type]);
  assert.deepEqual(top, expected.fieldTypes, testCase.name + ' types');
}

// ---- A slug, name or alias lives in one place.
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
assert.ok(!catalog.tools.some((tool) => tool.slug === 'bson-decoder'), 'no separate bson-decoder tool');
assert.ok(!catalog.tools.some((tool) => /^bson-/.test(tool.slug) && tool.slug !== slug), 'one bson tool');

// ---- Page contract.
assert.ok(/<h1>BSON Inspector<\/h1>/.test(html), 'heading');
assert.ok(/<form id="bson-form" novalidate>/.test(html), 'form');
for (const id of ['bson-form', 'format', 'bson-bytes', 'example', 'clear', 'err', 'out']) {
  assert.ok(html.includes('id="' + id + '"'), 'element id: ' + id);
}
for (const label of ['Input format', 'BSON bytes']) {
  assert.ok(html.includes('>' + label + '</label>'), 'label: ' + label);
}
assert.ok(/<button type="submit">Inspect<\/button>/.test(html), 'submit button');
assert.ok(/<option value="hex" selected>Hexadecimal<\/option>/.test(html), 'hex is the default');
assert.ok(/<option value="base64">Base64<\/option>/.test(html), 'Base64 option');
assert.ok(/aria-live="polite"/.test(html), 'results are announced');
assert.ok(/nothing is uploaded or stored/.test(html), 'the note states local only');
assert.ok(!/https?:\/\//.test(html), 'no off-site links or requests');
assert.ok(!/<script[^>]+src="(?!\/assets\/)/.test(html), 'only local scripts');
assert.ok(!/\son(click|input|change|submit|keydown)=/.test(html), 'no inline event handlers');
assert.equal(html.match(/<script/g).length, 3, 'theme init, shared app and the tool script');
const ids = html.match(/\bid="[^"]+"/g).map((value) => value.slice(4, -1));
assert.equal(new Set(ids).size, ids.length, 'no duplicate ids');
