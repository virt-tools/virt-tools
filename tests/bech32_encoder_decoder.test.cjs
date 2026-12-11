/* Regression checks for the Bech32 & Bech32m Encoder / Decoder.
 *
 * Expected outputs come from the BIP-173 and BIP-350 test vectors and from a
 * separate implementation of the checksum in this file, not from the page's
 * own helpers.
 */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'bech32-encoder-decoder';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* b32-core:start */';
const endMarker = '/* b32-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const coreSource = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\.|localStorage|fetch\(|XMLHttpRequest/.test(coreSource),
  'the core stays free of DOM, storage and network access');
const sandbox = { module: {}, TextEncoder, TextDecoder };
vm.createContext(sandbox);
vm.runInContext(coreSource + '\nmodule.exports = B32Core;', sandbox);
const C = sandbox.module.exports;
const run = (input) => C.build(input);

// ---- Catalog record.
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record missing');
assert.equal(record.name, 'Bech32 & Bech32m Encoder / Decoder');
assert.equal(record.category, 'Encoding');
assert.equal(record.subcategory, 'Conversion');
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.equal(record.reviewedAt, null);
assert.equal(record.listed, true);
assert.ok(record.tags.includes('bech32') && record.tags.includes('bech32m'), 'tags name both checksums');
assert.ok(record.aliases.includes('SegWit Address Decoder'), 'the SegWit spelling is an alias');
assert.ok(record.aliases.length >= 8, 'aliases cover the search spellings');
assert.ok(record.method.length > 1000, 'method records the algorithm and the limits');
assert.ok(record.method.includes('0x2bc830a3'), 'method states the Bech32m constant');
assert.ok(record.method.includes('0x3b6a57b2'), 'method states the generator constants');
assert.ok(typeof record.guidance === 'string' && record.guidance.length > 60, 'guidance states the limits');
assert.equal(record.sources.length, 2, 'two sources');
for (const source of record.sources) {
  assert.match(source.url, /^https:\/\//, 'source has an https URL');
  assert.ok(source.title.length > 80, 'source title is specific');
}
assert.ok(record.sources.some((source) => source.url.includes('bip-0173')), 'BIP-173 is cited');
assert.ok(record.sources.some((source) => source.url.includes('bip-0350')), 'BIP-350 is cited');

assert.equal(catalog.tools.length, 2892, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2631, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Encoding').length, 72, 'Encoding count');

// ---- Every catalog case replays through the same core the page uses.
const compare = (actual, expected, label) => {
  if (expected && typeof expected === 'object' && !Array.isArray(expected)) {
    assert.ok(actual && typeof actual === 'object', `${label}: expected an object`);
    for (const key of Object.keys(expected)) compare(actual[key], expected[key], `${label}.${key}`);
    return;
  }
  if (typeof expected === 'number') {
    assert.ok(Math.abs(actual - expected) <= 1e-9, `${label}: ${actual} is not ${expected}`);
    return;
  }
  assert.equal(actual, expected, label);
};
for (const item of record.testCases) {
  if (item.expectedError) {
    assert.throws(() => run(item.input), (error) => error.message === item.expectedError,
      `[${item.name}] expected the error "${item.expectedError}"`);
  } else {
    compare(run(item.input), item.expected, `[${item.name}]`);
  }
}

// ---- Independent checksum oracle (BIP-173 reference algorithm, written out here).
const CHARSET = 'qpzry9x8gf2tvdw0s3jn54khce6mua7l';
const GEN = [0x3b6a57b2, 0x26508e6d, 0x1ea119fa, 0x3d4233dd, 0x2a1462b3];
const polymod = (values) => {
  let chk = 1;
  for (const value of values) {
    const top = chk >> 25;
    chk = ((chk & 0x1ffffff) << 5) ^ value;
    for (let i = 0; i < 5; i += 1) if ((top >> i) & 1) chk ^= GEN[i];
  }
  return chk;
};
const expand = (hrp) => [...hrp].map((ch) => ch.charCodeAt(0) >> 5)
  .concat([0], [...hrp].map((ch) => ch.charCodeAt(0) & 31));
const checksum = (hrp, words, constant) => {
  const pm = polymod(expand(hrp).concat(words, [0, 0, 0, 0, 0, 0])) ^ constant;
  return [0, 1, 2, 3, 4, 5].map((i) => (pm >> (5 * (5 - i))) & 31);
};
const oracleEncode = (hrp, words, constant) => hrp + '1'
  + words.concat(checksum(hrp, words, constant)).map((w) => CHARSET[w]).join('');
const toWords = (bytes) => {
  const out = [];
  let acc = 0, bits = 0;
  for (const byte of bytes) {
    acc = (acc << 8) | byte;
    bits += 8;
    while (bits >= 5) { bits -= 5; out.push((acc >> bits) & 31); }
    acc &= (1 << bits) - 1;
  }
  if (bits) out.push((acc << (5 - bits)) & 31);
  return out;
};

for (let length = 0; length <= 40; length += 1) {
  const bytes = Array.from({ length }, (_, i) => (i * 37 + 11) & 0xff);
  const bytesHex = bytes.map((b) => b.toString(16).padStart(2, '0')).join('');
  for (const spec of ['bech32', 'bech32m']) {
    const constant = spec === 'bech32' ? 1 : 0x2bc830a3;
    const expected = oracleEncode('t', toWords(bytes), constant);
    const encoded = run({ mode: 'encode', kind: 'hex', hrp: 't', hex: bytesHex, spec });
    assert.equal(encoded.output, expected, `${length}-byte payload is ${spec}`);
    const decoded = run({ mode: 'decode', string: expected });
    assert.equal(decoded.payloadHex, bytesHex, `${length}-byte ${spec} payload round-trips`);
    assert.equal(decoded.spec, spec, `${length}-byte ${spec} is detected`);
  }
}

// ---- BIP-173 and BIP-350 published vectors beyond the catalog cases.
assert.equal(run({ mode: 'encode', kind: 'text', hrp: 'a', text: '', spec: 'bech32' }).output, 'a12uel5l');
assert.equal(run({ mode: 'encode', kind: 'text', hrp: 'a', text: '', spec: 'bech32m' }).output, 'a1lqfn3a');
assert.equal(run({ mode: 'decode', string: 'a1lqfn3a' }).spec, 'bech32m');
assert.equal(run({ mode: 'decode', string: '?1v759aa' }).spec, 'bech32m');
assert.equal(run({ mode: 'decode', string: '11qqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqc8247j' }).payloadBytes, 51);
assert.equal(run({ mode: 'decode', string: 'BC1SW50QA3JX3S' }).segwit.version, 16);
const wrongChecksumAddress = run({ mode: 'decode', string: 'tb1q0xlxvlhemja6c4dqv22uapctqupfhlxm9h8z3k2e72q4k9hcz7vq24jc47' });
assert.equal(wrongChecksumAddress.spec, 'bech32m');
assert.equal(wrongChecksumAddress.segwit.specOk, false);
assert.match(wrongChecksumAddress.segwit.problem, /must use Bech32;/);

// ---- SegWit shape rules.
const p2wpkh = run({ mode: 'encode', kind: 'segwit', hrp: 'bc', version: '0', program: '751e76e8199196d454941c45d1b3a323f1433bd6' });
assert.equal(p2wpkh.output, 'bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4');
assert.equal(p2wpkh.spec, 'bech32');
const taproot = run({ mode: 'encode', kind: 'segwit', hrp: 'bc', version: '1', program: '79be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798' });
assert.equal(taproot.output, 'bc1p0xlxvlhemja6c4dqv22uapctqupfhlxm9h8z3k2e72q4k9hcz7vqzk5jj0');
assert.equal(taproot.spec, 'bech32m');
assert.throws(() => run({ mode: 'encode', kind: 'segwit', hrp: 'bc', version: '0', program: '00'.repeat(19) }), /20 bytes/);
assert.throws(() => run({ mode: 'encode', kind: 'segwit', hrp: 'bc', version: '1', program: '00'.repeat(41) }),
  /format allows at most 40|2 to 40 bytes/);
assert.throws(() => run({ mode: 'encode', kind: 'segwit', hrp: 'bc', version: 'x', program: '751e' }), /whole number/);

// ---- Case, whitespace and normalisation.
assert.equal(run({ mode: 'encode', kind: 'hex', hrp: 'Bc', hex: '00ff', spec: 'bech32' }).hrp, 'bc');
assert.equal(run({ mode: 'encode', kind: 'hex', hrp: 'bc', hex: '00 FF', spec: 'bech32' }).output, 'bc1qrlsnppuu7');
assert.equal(run({ mode: 'decode', string: '  BC1QW508D6QEJXTDG4Y5R3ZARVARY0C5XW7KV8F3T4  ' }).hrp, 'bc');
assert.throws(() => run({ mode: 'decode', string: 'bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3T4' }), /mixes uppercase and lowercase/);
assert.throws(() => run({ mode: 'decode', string: 'bc1 qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4' }),
  /outside the printable ASCII range/);

// ---- Payload reporting.
const text = run({ mode: 'decode', string: 'test1dpjkcmr09ys0qs' });
assert.equal(text.payloadText, 'hello');
assert.equal(text.payloadDisplay, 'hello');
assert.equal(text.payloadBytes, 5);
assert.equal(run({ mode: 'encode', kind: 'text', hrp: 'test', text: '', spec: 'bech32' }).payloadNote, 'empty payload');
assert.equal(run({ mode: 'decode', string: 'abcdef1qpzry9x8gf2tvdw0s3jn54khce6mua7lmqqqxw' }).payloadText, null,
  'binary payloads are reported as hex only');

// ---- Page contract.
for (const id of ['b32-form', 'in-mode', 'in-hrp', 'in-kind', 'in-text', 'in-hex', 'in-version', 'in-program',
  'in-spec', 'in-string', 'in-expect', 'field-hrp', 'field-kind', 'field-text', 'field-hex', 'field-version',
  'field-program', 'field-spec', 'field-string', 'field-expect', 'segwit-note', 'decode-note', 'calculate',
  'example', 'reset', 'status', 'error', 'out-string', 'out-note', 'copy', 'out-hrp', 'out-hrp-note', 'out-spec',
  'out-spec-note', 'out-words', 'out-words-note', 'out-payload', 'out-payload-note', 'out-length', 'out-length-note',
  'row-version', 'out-version', 'out-version-note', 'row-program', 'out-program', 'out-program-note', 'warnings', 'explanation']) {
  assert.ok(html.includes(`id="${id}"`), `page has #${id}`);
}
assert.ok(!/<link[^>]+href="(?!\/assets\/)/.test(html), 'stylesheets load only from /assets');
assert.ok(!/<script[^>]+src="(?!\/assets\/)/.test(html), 'scripts load only from /assets');
assert.ok(html.includes('aria-live="polite"'), 'the result region announces changes');
assert.ok(html.includes('novalidate'), 'the page validates in its own code');
assert.ok(!/https?:\/\//.test(html.replace(/<!--[\s\S]*?-->/g, '')), 'the page makes no outbound reference');

console.log(`${slug}: ${record.testCases.length} catalog cases, BIP-173/BIP-350 vectors, an independent checksum oracle and the page contract verified`);
