/* Netstring encoder / decoder: catalog replay, the published format rules, an
   independent Buffer-based reference, round trips, refusals and the page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'netstring-encoder-decoder';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* netstring-core:start */';
const endMarker = '/* netstring-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(core), 'the core stays free of DOM access');
const sandbox = { module: {}, TextEncoder, TextDecoder, Uint8Array };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = NetstringCore;', sandbox);
const C = sandbox.module.exports;

const plain = (value) => JSON.parse(JSON.stringify(value));
const run = (input) => plain(C.run(input));
const failure = (input) => {
  try { run(input); } catch (error) { return error.message; }
  return null;
};

// ---- An independent reference written from Bernstein's definition, using
// Node's Buffer for byte lengths rather than the page's TextEncoder.
function referenceEncode(text) {
  return Buffer.byteLength(text, 'utf8') + ':' + text + ',';
}

function referenceDecode(stream) {
  const bytes = Buffer.from(stream, 'utf8');
  const out = [];
  let index = 0;
  while (index < bytes.length) {
    while (index < bytes.length && [0x20, 0x09, 0x0A, 0x0D].includes(bytes[index])) index += 1;
    if (index >= bytes.length) break;
    let stop = index;
    while (stop < bytes.length && bytes[stop] >= 0x30 && bytes[stop] <= 0x39) stop += 1;
    const digits = bytes.slice(index, stop).toString('latin1');
    assert.ok(digits.length > 0, 'reference found a length');
    assert.ok(!(digits.length > 1 && digits[0] === '0'), 'reference rejects a leading zero');
    assert.equal(bytes[stop], 0x3A, 'reference found the colon');
    const length = Number(digits);
    const payload = bytes.slice(stop + 1, stop + 1 + length);
    assert.equal(payload.length, length, 'reference has the declared bytes');
    assert.equal(bytes[stop + 1 + length], 0x2C, 'reference found the comma');
    out.push(payload.toString('utf8'));
    index = stop + 1 + length + 1;
  }
  return out;
}

// ---- Exported contract.
assert.equal(C.MAX_INPUT_BYTES, 65536);
assert.equal(C.MAX_PAYLOAD_BYTES, 32768);
assert.equal(typeof C.MESSAGES.noLength, 'string');
assert.deepEqual(plain(Object.keys(C)).sort(),
  ['MAX_INPUT_BYTES', 'MAX_PAYLOAD_BYTES', 'MESSAGES', 'bytesToHex', 'decodeStream', 'decoderText', 'encode', 'run']);

// ---- The definition's own examples.
const hello = run({ mode: 'encode', input: 'hello world!' });
assert.equal(hello.output, '12:hello world!,', "Bernstein's hello world example");
assert.equal(hello.payloadBytes, 12);
assert.equal(hello.frameBytes, 16);
assert.equal(hello.overhead, 4);
const empty = run({ mode: 'encode', input: '' });
assert.equal(empty.output, '0:,', 'the empty string');
assert.equal(empty.payloadBytes, 0);
assert.equal(empty.frameBytes, 3);
assert.equal(empty.overhead, 3);
const round = run({ mode: 'decode', input: hello.output });
assert.equal(round.output, 'hello world!');
assert.equal(round.count, 1);
assert.equal(round.payloadBytes, 12);
assert.equal(round.totalBytes, 16);
assert.equal(run({ mode: 'decode', input: '0:,' }).output, '', 'empty payload decodes');
assert.equal(run({ mode: 'decode', input: '1:,,' }).output, ',', 'a comma payload needs no escape');

// ---- A payload may contain anything the textarea can carry.
for (const payload of ['a,b,c', ':', '0:0', 'line one\nline two', '  spaces  ', 'h\u00e9llo', '\u4f60\u597d', '\ud83d\ude00']) {
  const encoded = run({ mode: 'encode', input: payload });
  assert.equal(encoded.output, referenceEncode(payload), 'reference encoding: ' + JSON.stringify(payload));
  assert.equal(encoded.payloadBytes, Buffer.byteLength(payload, 'utf8'));
  const decoded = run({ mode: 'decode', input: encoded.output });
  assert.equal(decoded.output, payload, 'round trip: ' + JSON.stringify(payload));
  assert.equal(decoded.items[0].text, payload);
  assert.equal(decoded.items[0].isText, true);
}

// ---- UTF-8 byte lengths, not JavaScript character counts.
const accents = run({ mode: 'encode', input: 'h\u00e9llo' });
assert.equal(accents.output, '6:h\u00e9llo,');
assert.equal(accents.payloadBytes, 6);
assert.equal(Buffer.byteLength('h\u00e9llo', 'utf8'), 6);
const emoji = run({ mode: 'encode', input: '\ud83d\ude00' });
assert.equal(emoji.payloadBytes, 4);
assert.equal(emoji.output, '4:\ud83d\ude00,');

// ---- Concatenation and whitespace.
const stream = '5:hello,6: world,1:!,';
const decoded = run({ mode: 'decode', input: stream });
assert.equal(decoded.count, 3);
assert.equal(decoded.output, 'hello\n world\n!');
assert.deepEqual(decoded.items.map((item) => item.length), [5, 6, 1]);
assert.deepEqual(decoded.items.map((item) => item.offset), [1, 9, 18]);
assert.equal(run({ mode: 'decode', input: ' 5:hello,\n\t6: world,\r\n' }).count, 2, 'whitespace between netstrings');
assert.equal(failure({ mode: 'decode', input: '5 :hello,' }),
  'After the length 5, write a colon (:).', 'whitespace inside the header is refused');

// ---- Seeded round trips against the Buffer reference.
let seed = 20261130;
const random = () => {
  seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
  return seed / 4294967296;
};
const alphabet = ['a', 'Z', '0', ' ', ',', ':', '\n', '\t', '\u00e9', '\u00df', '\u4e2d', '\ud83d\ude42'];
for (let trial = 0; trial < 250; trial += 1) {
  const length = Math.floor(random() * 120);
  let text = '';
  for (let index = 0; index < length; index += 1) {
    text += alphabet[Math.floor(random() * alphabet.length)];
  }
  const encoded = run({ mode: 'encode', input: text });
  assert.equal(encoded.output, referenceEncode(text), 'reference encoding, trial ' + trial);
  assert.equal(encoded.frameBytes, Buffer.byteLength(encoded.output, 'utf8'));
  assert.equal(encoded.overhead, encoded.frameBytes - encoded.payloadBytes);
  const back = run({ mode: 'decode', input: encoded.output });
  assert.equal(back.output, text, 'reference round trip, trial ' + trial);
  assert.deepEqual(back.items.map((item) => item.text), [text]);
  // Two netstrings in one stream stay separate.
  const pair = run({ mode: 'decode', input: encoded.output + run({ mode: 'encode', input: text }).output });
  assert.equal(pair.count, 2, 'two netstrings, trial ' + trial);
  assert.deepEqual(pair.items.map((item) => item.length),
    [Buffer.byteLength(text, 'utf8'), Buffer.byteLength(text, 'utf8')]);
  assert.equal(pair.payloadBytes, Buffer.byteLength(text, 'utf8') * 2);
}

// ---- The parser finds the same payloads as the reference.
for (const probe of ['0:,', '5:hello,6: world,1:!,', '5:a,b,c,', '0:,0:,', '1:,,0:,2:ab,']) {
  assert.deepEqual(run({ mode: 'decode', input: probe }).items.map((item) => item.text),
    referenceDecode(probe), 'reference decode: ' + probe);
}

// ---- Every prefix of a valid stream either decodes or fails with a message.
const sample = '6:\u00e9\u00e9\u00e9,2:ok,';
for (let cut = 1; cut < sample.length; cut += 1) {
  const candidate = sample.slice(0, cut);
  const message = failure({ mode: 'decode', input: candidate });
  assert.ok(message === null || typeof message === 'string');
}

// ---- Refusals stay specific.
assert.equal(failure({ mode: 'decode', input: '' }),
  'Paste one or more netstrings, such as 12:hello world!,.');
assert.equal(failure({ mode: 'decode', input: ' \n\t ' }),
  'Paste one or more netstrings, such as 12:hello world!,.');
assert.equal(failure({ mode: 'decode', input: 'hello,' }),
  'A netstring starts with its byte length in decimal digits, then a colon.');
assert.equal(failure({ mode: 'decode', input: '5hello,' }), 'After the length 5, write a colon (:).');
assert.equal(failure({ mode: 'decode', input: '05:hello,' }),
  'A length cannot start with zero; write the empty string as 0:,.');
assert.equal(failure({ mode: 'decode', input: '9:hello,' }),
  'The length says 9 bytes, but only 6 bytes remain before the end of the input.');
assert.equal(failure({ mode: 'decode', input: '5:hello' }),
  'The netstring ends before the comma that follows its payload.');
assert.equal(failure({ mode: 'decode', input: '5:hello!' }),
  'Byte 8 should be the comma (,) that ends the 5-byte payload.');
assert.equal(failure({ mode: 'decode', input: '40000:' }),
  "A payload of 40000 bytes is above this tool's 32,768-byte limit.");
assert.equal(failure({ mode: 'flip', input: '1:x,' }), 'Pick encode or decode.');
assert.equal(failure({ mode: 'encode', input: 'x'.repeat(32769) }),
  'That is more than 32,768 UTF-8 bytes; split the string into smaller pieces.');
assert.equal(failure({ mode: 'decode', input: '1:x,' + ' '.repeat(65540) }),
  'That is more than 65,536 bytes; split the stream into smaller pieces.');

// ---- Limits are inclusive.
const atLimit = run({ mode: 'encode', input: 'a'.repeat(32768) });
assert.equal(atLimit.payloadBytes, 32768);
assert.equal(run({ mode: 'decode', input: atLimit.output }).items[0].text.length, 32768);

// ---- Payload previews escape control characters.
assert.equal(C.decoderText(new TextEncoder().encode('a\tb')).display, 'a\\tb');
assert.equal(C.decoderText(new TextEncoder().encode('a\nb')).display, 'a\\nb');
assert.equal(C.decoderText(new Uint8Array([0x00, 0x7F])).display, '\\x00\\x7F');
assert.equal(C.decoderText(new Uint8Array([0xFF])).isText, false, 'invalid UTF-8 falls back to hex');
assert.equal(C.decoderText(new Uint8Array([0xFF])).display, '0xFF');
assert.equal(C.bytesToHex(new Uint8Array([0, 15, 255])), '000FFF');

// ---- Catalog replay.
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record missing');
assert.equal(catalog.tools.filter((tool) => tool.slug === slug).length, 1, 'the slug appears once');
assert.equal(record.name, 'Netstring Encoder / Decoder');
assert.equal(record.category, 'Encoding');
assert.equal(record.subcategory, 'Conversion');
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.equal(record.reviewedAt, null);
assert.equal(record.listed, true);
assert.equal(record.sources.length, 1, 'the definition is cited');
assert.equal(record.sources[0].url, 'https://cr.yp.to/proto/netstrings.txt');
assert.ok(/Netstrings/.test(record.sources[0].title));
assert.equal(record.testCases.length, 24, '24 catalog cases');
assert.equal(record.testCases.filter((entry) => entry.kind === 'golden').length, 10);
assert.equal(record.testCases.filter((entry) => entry.kind === 'boundary').length, 4);
assert.equal(record.testCases.filter((entry) => entry.kind === 'validation').length, 10);

for (const testCase of record.testCases) {
  const input = { mode: testCase.input.mode, input: testCase.input.input };
  if (testCase.expected.error) {
    assert.equal(failure(input), testCase.expected.error, 'refusal: ' + testCase.name);
    continue;
  }
  const result = run(input);
  for (const key of ['output', 'payloadBytes', 'frameBytes', 'overhead', 'count', 'totalBytes']) {
    if (testCase.expected[key] !== undefined) {
      assert.equal(result[key], testCase.expected[key], testCase.name + ' ' + key);
    }
  }
}

// ---- The catalog is the single place a slug, name or alias may live.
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

// ---- Catalog totals and the category this tool joins.
assert.equal(catalog.tools.length, 2620, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2359, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Encoding').length, 61, 'Encoding count');

// ---- Page contract.
assert.ok(/<h1>Netstring Encoder \/ Decoder<\/h1>/.test(html), 'heading');
assert.ok(/<form id="netstring-form" novalidate>/.test(html), 'form');
for (const id of ['input', 'input-label', 'input-hint', 'err', 'run', 'copy', 'clear', 'status',
  'out', 'out-label', 'out-text', 'stats', 'items-body', 'items-title']) {
  assert.ok(html.includes('id="' + id + '"'), 'element id: ' + id);
}
assert.ok(/<label for="input" id="input-label">Text to encode<\/label>/.test(html), 'input label');
assert.ok(/<input type="radio" name="mode" id="m-enc" value="encode" checked>/.test(html), 'encode radio');
assert.ok(/<label for="m-dec">Decode<\/label>/.test(html), 'decode label');
assert.ok(/<button type="submit" id="run">Encode netstring<\/button>/.test(html), 'submit button');
assert.ok(/aria-live="polite"/.test(html), 'results are announced');
assert.ok(/<th scope="col">Payload<\/th>/.test(html), 'payload table header');
assert.ok(/leading zero/.test(html), 'the method note explains the leading-zero rule');
assert.ok(/65,536/.test(html) && /32,768/.test(html), 'the caps are stated');
assert.ok(!/https?:\/\//.test(html), 'no off-site links or requests');
assert.ok(!/\son[a-z]+\s*=/i.test(html), 'no inline event handlers');
