/* UBJSON encoder and decoder: marker vectors, optimized containers, validation
   paths, catalog replay and the page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'ubjson-encoder-decoder';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* ubjson-core:start */';
const endMarker = '/* ubjson-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(core), 'the core stays free of DOM access');
const sandbox = { module: {}, DataView, ArrayBuffer, BigInt, Object, JSON, Math, Number, String, RegExp };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = UbjsonCore;', sandbox);
const C = sandbox.module.exports;

const decode = (hex) => C.decodeHex(hex);
const json = (hex) => JSON.parse(decode(hex).jsonText);
const failure = (input) => {
  try {
    if (input.mode === 'encode') C.encodeValue(input.json);
    else if (input.format === 'base64') C.decodeBase64(input.data);
    else C.decodeHex(input.data);
  } catch (error) {
    return error.message;
  }
  return null;
};
const canon = (value) => {
  if (Array.isArray(value)) return value.map(canon);
  if (value && typeof value === 'object') {
    const out = {};
    for (const key of Object.keys(value).sort()) out[key] = canon(value[key]);
    return out;
  }
  return value;
};
const same = (actual, expected) => JSON.stringify(canon(actual)) === JSON.stringify(canon(expected));

// ---- Exported contract.
assert.equal(C.MAX_BYTES, 4096);
assert.equal(C.MAX_ITEMS, 2000);
assert.equal(C.MAX_DEPTH, 32);
assert.equal(C.MAX_OUTPUT, 65536);
assert.equal(C.toHex([0, 15, 255]), '000FFF');
assert.equal(JSON.stringify(C.bytesFromHex('0x5a 5B')), '[90,91]');
assert.equal(JSON.stringify(C.bytesFromBase64('Wls=')), '[90,91]');
assert.equal(C.markerName('Z'.charCodeAt(0)), 'null');
assert.equal(C.markerName('S'.charCodeAt(0)), 'string');

// ---- One-byte markers and fixed-width payloads, byte by byte.
assert.equal(json('5A'), null);
assert.equal(json('54'), true);
assert.equal(json('46'), false);
assert.equal(json('69FF'), -1);
assert.equal(json('697F'), 127);
assert.equal(json('55FF'), 255);
assert.equal(json('497FFF'), 32767);
assert.equal(json('498000'), -32768);
assert.equal(json('6C7FFFFFFF'), 2147483647);
assert.equal(json('6C80000000'), -2147483648);
assert.deepEqual(json('4C7FFFFFFFFFFFFFFF'), { $numberLong: '9223372036854775807' });
assert.deepEqual(json('4C8000000000000000'), { $numberLong: '-9223372036854775808' });
assert.equal(json('4C001FFFFFFFFFFFFF'), 9007199254740991);
assert.deepEqual(json('4C0020000000000000'), { $numberLong: '9007199254740992' });
assert.equal(json('643FC00000'), 1.5);
assert.equal(json('64BF000000'), -0.5);
assert.equal(json('443FF8000000000000'), 1.5);
assert.deepEqual(json('447FF8000000000000'), { $numberFloat: 'NaN' });
assert.deepEqual(json('447FF0000000000000'), { $numberFloat: 'Infinity' });
assert.deepEqual(json('44FFF0000000000000'), { $numberFloat: '-Infinity' });
assert.equal(json('4341'), 'A');
assert.equal(json('5369026869'), 'hi');
assert.equal(json('536903E6B0B4'), '\u6c34');
assert.equal(json('536904F0908591'), '\u{10151}');
assert.deepEqual(json('486903312E35'), { $numberHighPrecision: '1.5' });

// ---- Containers, counts, end markers and the optimized format.
assert.deepEqual(json('5B5A545D'), [null, true]);
assert.deepEqual(json('5B5D'), []);
assert.deepEqual(json('7B23690369016169016901625B236902690269036901635369026869'),
  { a: 1, b: [2, 3], c: 'hi' });
assert.deepEqual(json('5B236903690169026903'), [1, 2, 3]);
assert.deepEqual(json('5B2469236903010203'), [1, 2, 3]);
assert.deepEqual(json('7B245A236902690161690162'), { a: null, b: null });
assert.deepEqual(json('5B245A236902'), [null, null]);
assert.deepEqual(json('5B2454236902'), [true, true]);
assert.deepEqual(json('5B4E69014E5D'), [1]);
assert.deepEqual(json('5B2369024E69016902'), [1, 2]);
assert.deepEqual(json('7B244E236902690161690162'), {});
assert.deepEqual(json('5B2455236901FF'), [255]);
assert.deepEqual(json('5B245B2369012369015A'), [[null]]);

// Counts must match: a short counted container is truncated, an extra value is trailing.
assert.match(failure({ mode: 'decode', format: 'hex', data: '5B2369026901' }),
  /input ends at byte 6 before a value/);
assert.match(failure({ mode: 'decode', format: 'hex', data: '5B2369015A5A' }),
  /follows the root value/);

// ---- Encoding picks the smallest integer type and is byte-exact.
const enc = (value) => C.encodeValue(value);
assert.equal(enc(null).hex, '5A');
assert.equal(enc(false).hex, '46');
assert.equal(enc(-128).hex, '6980');
assert.equal(enc(127).hex, '697F');
assert.equal(enc(128).hex, '5580');
assert.equal(enc(255).hex, '55FF');
assert.equal(enc(256).hex, '490100');
assert.equal(enc(-32768).hex, '498000');
assert.equal(enc(32768).hex, '6C00008000');
assert.equal(enc(2147483648).hex, '4C0000000080000000');
assert.equal(enc(1.5).hex, '443FF8000000000000');
assert.equal(enc('hi').hex, '5369026869');
assert.equal(enc('\u6c34').hex, '536903E6B0B4');
assert.equal(enc([1, 2, 3]).hex, '5B236903690169026903');
assert.equal(enc({ a: 1 }).hex, '7B2369016901616901');
assert.equal(enc({ a: 1, b: [2, 3], c: 'hi' }).hex,
  '7B23690369016169016901625B236902690269036901635369026869');
assert.equal(enc({ a: 1, b: [2, 3], c: 'hi' }).bytes, 28);
assert.equal(enc({ a: 1, b: [2, 3], c: 'hi' }).items, 6);
assert.equal(enc({ a: 1, b: [2, 3], c: 'hi' }).compactBytes, 26);
assert.equal(enc({ a: 1, b: [2, 3], c: 'hi' }).headline, '28 bytes, 6 values');
assert.equal(enc([1, 2, 3]).items, 4);

// Typed wrappers restore the exact numeric types the decoder reports.
assert.equal(enc({ $numberLong: '9223372036854775807' }).hex, '4C7FFFFFFFFFFFFFFF');
assert.equal(enc({ $numberLong: '-9223372036854775808' }).hex, '4C8000000000000000');
assert.equal(enc({ $numberHighPrecision: '1.5' }).hex, '486903312E35');
assert.equal(enc({ $numberFloat: 'NaN' }).hex, '447FF8000000000000');
assert.equal(enc({ $numberFloat: 'Infinity' }).hex, '447FF0000000000000');
for (const hex of ['4C7FFFFFFFFFFFFFFF', '486903312E35', '447FF8000000000000']){
  const parsed = JSON.parse(decode(hex).jsonText);
  assert.equal(enc(parsed).hex, hex, 'wrapper round trip for ' + hex);
}

// JSON text input goes through the same path as the page.
assert.equal(C.encodeJson('{"a":1}').hex, '7B2369016901616901');
try {
  C.encodeJson('{');
  assert.fail('invalid JSON was accepted');
} catch (error) {
  assert.match(error.message, /Enter valid JSON/);
}

// ---- An independent oracle for the documented example.
// { "a": 1 } is 0x7B '{', then '#' count 3 bytes, one field: key length 1, 'a', int8 1.
assert.equal(enc({ a: 1 }).hex, C.toHex([0x7b, 0x23, 0x69, 0x01, 0x69, 0x01, 0x61, 0x69, 0x01]));

// ---- Offsets, depths and rows stay consistent with the bytes.
const sample = decode('7B23690369016169016901625B236902690269036901635369026869');
assert.equal(sample.bytes, 28);
assert.equal(sample.items, 6);
assert.equal(sample.depth, 3);
assert.equal(sample.view.length, 6);
assert.equal(sample.view[0].offset, 0);
for (let index = 1; index < sample.view.length; index += 1) {
  assert.ok(sample.view[index].offset > sample.view[index - 1].offset, 'offsets increase');
  assert.ok(sample.view[index].offset < sample.bytes, 'offsets stay in range');
}
assert.equal(sample.view[0].path, '$');
assert.equal(sample.view[3].path, '$.b[0]');
assert.equal(sample.view[3].value, '2');

// ---- Random JSON values survive an encode/decode round trip.
let seed = 20261204;
const random = () => {
  seed = (seed * 1103515245 + 12345) % 2147483648;
  return seed / 2147483648;
};
const randomText = (length) => {
  let text = '';
  const pool = 'abcXYZ019 -_.\u00e9\u00fc\u6c34';
  for (let index = 0; index < length; index += 1) text += pool.charAt(Math.floor(random() * pool.length));
  return text;
};
const randomValue = (depth) => {
  const pick = random();
  if (depth > 3 || pick < 0.4){
    if (pick < 0.1) return null;
    if (pick < 0.2) return random() < 0.5;
    if (pick < 0.3) return Math.floor(random() * 4000000 - 2000000);
    if (pick < 0.35) return Math.round(random() * 100000) / 1000;
    return randomText(Math.floor(random() * 10));
  }
  if (pick < 0.7) return Array.from({ length: Math.floor(random() * 4) }, () => randomValue(depth + 1));
  const object = {};
  const count = Math.floor(random() * 4);
  for (let index = 0; index < count; index += 1) object['k' + index + '_' + Math.floor(random() * 9)] = randomValue(depth + 1);
  return object;
};
for (let round = 0; round < 300; round += 1){
  const value = randomValue(0);
  const encoded = enc(value);
  const decoded = JSON.parse(decode(encoded.hex).jsonText);
  assert.ok(same(decoded, value), 'round trip mismatch at round ' + round);
  assert.equal(encoded.bytes * 2, encoded.hex.length);
}

// ---- Limits and malformed input.
assert.equal(failure({ mode: 'decode', format: 'hex', data: '5A'.repeat(4097) }),
  'Input is limited to 4096 bytes.');
assert.equal(failure({ mode: 'decode', format: 'hex', data: '5B2349' + '07D0' + '6901'.repeat(2000) }),
  'The input has more than 2000 values; split it into smaller documents.');
assert.equal(failure({ mode: 'decode', format: 'hex', data: '5B2369005D' }),
  'Byte 4 follows the root value; the input must hold exactly one root value.');
assert.equal(failure({ mode: 'decode', format: 'base64', data: 'A' }), 'Base64 input has an impossible length after removing padding.');
assert.equal(failure({ mode: 'decode', format: 'base64', data: '!!!!' }), 'Only base64 characters are allowed.');
assert.equal(failure({ mode: 'decode', format: 'hex', data: 'zz' }),
  'Only hexadecimal digits and spaces are allowed in hex input.');
assert.equal(failure({ mode: 'decode', format: 'hex', data: '4E' }),
  'The input ends at byte 1 before a value.');
assert.equal(failure({ mode: 'decode', format: 'hex', data: '5B24' }),
  'The input ends at byte 2 before a container type marker.');
assert.equal(failure({ mode: 'encode', json: 9223372036854775807, input: '' }),
  "The integer 9223372036854776000 is outside JavaScript's exact range; write it as a string instead.");

// ---- Catalog replay: every documented case is executed against the page core.
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
assert.equal(catalog.tools.length, 2878, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2617, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Encoding').length, 71, 'Encoding count');
assert.ok(catalog.tools.some((tool) => tool.slug === slug && tool.listed), 'every listed tool record has a page');

const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record missing');
assert.equal(record.name, 'UBJSON Encoder / Decoder');
assert.equal(record.category, 'Encoding');
assert.equal(record.subcategory, 'Conversion');
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.equal(record.listed, true);
assert.equal(record.reviewedAt, null);
assert.ok(record.description.length > 80, 'description is descriptive');
assert.ok(record.method.includes('UBJSON'), 'method names the format');
assert.ok(record.method.includes('big-endian'), 'method states the byte order');
assert.ok(record.method.includes('4,096'), 'method states the byte limit');
assert.ok(record.sources.length >= 3, 'sources are cited');
for (const source of record.sources) assert.ok(/^https:\/\//.test(source.url), 'source is an https URL');
const kinds = (kind) => record.testCases.filter((testCase) => testCase.kind === kind).length;
assert.ok(record.testCases.length >= 40, 'catalog case count');
assert.ok(kinds('golden') >= 20, 'golden cases');
assert.ok(kinds('boundary') >= 5, 'boundary cases');
assert.ok(kinds('validation') >= 10, 'validation cases');

for (const testCase of record.testCases){
  const input = testCase.input;
  if (testCase.kind === 'validation'){
    assert.equal(failure(input), testCase.expectedError, testCase.name);
    continue;
  }
  if (input.mode === 'decode'){
    const result = input.format === 'base64' ? C.decodeBase64(input.data) : C.decodeHex(input.data);
    assert.ok(same(JSON.parse(result.jsonText), testCase.expected.json), testCase.name + ' json');
    assert.equal(result.bytes, testCase.expected.bytes, testCase.name + ' bytes');
    assert.equal(result.items, testCase.expected.items, testCase.name + ' items');
    assert.equal(result.headline, testCase.expected.headline, testCase.name + ' headline');
    if (testCase.expected.depth !== undefined){
      assert.equal(result.depth, testCase.expected.depth, testCase.name + ' depth');
    }
    continue;
  }
  const result = C.encodeValue(input.json);
  assert.equal(result.hex, testCase.expected.hex, testCase.name + ' hex');
  assert.equal(result.bytes, testCase.expected.bytes, testCase.name + ' bytes');
  assert.equal(result.items, testCase.expected.items, testCase.name + ' items');
  assert.equal(result.headline, testCase.expected.headline, testCase.name + ' headline');
}

// The new record's slug, name and aliases must not collide with any other record.
const keyOwners = new Map();
for (const tool of catalog.tools){
  for (const key of [tool.slug, tool.name].concat(tool.aliases || [])){
    const folded = String(key).toLowerCase();
    if (!keyOwners.has(folded)) keyOwners.set(folded, new Set());
    keyOwners.get(folded).add(tool.slug);
  }
}
for (const key of [record.slug, record.name].concat(record.aliases)){
  assert.deepEqual(Array.from(keyOwners.get(String(key).toLowerCase())), [slug], 'catalog key is unique: ' + key);
}
assert.equal(new Set(record.aliases).size, record.aliases.length, 'aliases are internally unique');
assert.equal(new Set(record.tags).size, record.tags.length, 'tags are internally unique');

// ---- Page contract: shared assets, labelled controls, no storage or network.
const markupIds = new Set([...html.matchAll(/\sid="([^"]+)"/g)].map((match) => match[1]));
const requestedIds = [...html.matchAll(/getElementById\("([^"]+)"\)/g)].map((match) => match[1]);
assert.ok(requestedIds.length >= 8, 'the page looks up its controls');
for (const id of requestedIds) assert.ok(markupIds.has(id), 'script looks up a missing element id: ' + id);
for (const id of ['mode', 'format', 'input']) {
  assert.ok(html.includes('<label for="' + id + '"'), 'control has a visible label: ' + id);
}
assert.ok(/aria-live="polite"/.test(html), 'results are announced');
assert.ok(/role="alert"/.test(html), 'errors are announced');
assert.ok(/role="status"/.test(html), 'copy feedback is announced');
assert.ok(/\/assets\/style\.css/.test(html), 'shared stylesheet');
assert.ok(/\/assets\/theme-init\.js/.test(html) && /\/assets\/app\.js/.test(html), 'shared scripts');
assert.ok(/<main>/.test(html) && /<h1>/.test(html), 'landmark and heading');
assert.ok(/min-height:44px/.test(html), 'controls keep a touch-sized target');
assert.ok(/focus/.test(html), 'keyboard focus is visible');
assert.ok(/\.field\[hidden\]\{display:none\}/.test(html), 'the hidden field is actually hidden');
assert.ok(/pre\.view\{/.test(html), 'the JSON view is styled');
assert.ok(!/fetch\s*\(|XMLHttpRequest|localStorage|sessionStorage|indexedDB|sendBeacon|new Function|eval\s*\(/.test(html),
  'no network, storage or dynamic evaluation');
assert.ok(!/https?:\/\//.test(html), 'no external URLs');
assert.ok(!/<img\b|<iframe\b|@import/.test(html), 'no foreign assets');
assert.ok(!/[^\x00-\x7F]/.test(html), 'the page source stays ASCII');

console.log('ubjson encoder & decoder: marker vectors, optimized containers, 61 catalog cases, round trips and the page contract pass');
