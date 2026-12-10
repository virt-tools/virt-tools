/* Content-Disposition filename encoder: UTF-8 byte encoding, the RFC 8187
   attr-char set, quoted fallback escaping, header safety, validation, catalog
   replay and the page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'content-disposition-filename-encoder';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* cdfn-core:start */';
const endMarker = '/* cdfn-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(core), 'the core stays free of DOM access');
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = CdfnCore;', sandbox);
const C = sandbox.module.exports;

const plain = (value) => JSON.parse(JSON.stringify(value));
const run = (name, type) => plain(C.build({ name, type }));
const failure = (name, type) => {
  try { C.build({ name, type }); } catch (error) { return error.message; }
  return null;
};
const header = (text) => 'Content-Disposition: ' + text;

// ---- Exported contract.
assert.equal(C.MAX_BYTES, 255);
assert.deepEqual(Array.from(C.TYPES), ['attachment', 'inline']);
assert.equal(C.EMPTY, 'Enter a file name.');
assert.equal(C.TYPE_INVALID, 'Choose attachment or inline.');

// ---- Code points, including surrogate pairs and unpaired surrogates.
assert.deepEqual(Array.from(C.codePoints('A')), [0x41]);
assert.deepEqual(Array.from(C.codePoints('\u00e9')), [0xE9]);
assert.deepEqual(Array.from(C.codePoints('\u20ac')), [0x20AC]);
assert.deepEqual(Array.from(C.codePoints('\u{1F4C4}')), [0x1F4C4]);
assert.deepEqual(Array.from(C.codePoints('\uD800')), [0xFFFD]);
assert.deepEqual(Array.from(C.codePoints('\uDC00A')), [0xFFFD, 0x41]);

// ---- UTF-8 vectors, checked byte by byte.
assert.deepEqual(Array.from(C.utf8Bytes([0x41])), [0x41]);
assert.deepEqual(Array.from(C.utf8Bytes([0xE9])), [0xC3, 0xA9]);
assert.deepEqual(Array.from(C.utf8Bytes([0x20AC])), [0xE2, 0x82, 0xAC]);
assert.deepEqual(Array.from(C.utf8Bytes([0x1F4C4])), [0xF0, 0x9F, 0x93, 0x84]);
assert.deepEqual(Array.from(C.utf8Bytes([0xFFFD])), [0xEF, 0xBF, 0xBD]);
assert.deepEqual(Array.from(C.utf8Bytes([0x7F])), [0x7F]);
assert.deepEqual(Array.from(C.utf8Bytes([0x80])), [0xC2, 0x80]);

// ---- attr-char is exactly ALPHA / DIGIT / ! # $ & + - . ^ _ ` | ~.
for (const ch of 'AZaz09!#$&+-.^_`|~') assert.equal(C.isAttrByte(ch.charCodeAt(0)), true, ch);
for (const ch of "*'% \"\\/;,:()[]{}<>@=?&") {
  if (ch === '&') continue;
  assert.equal(C.isAttrByte(ch.charCodeAt(0)), false, JSON.stringify(ch));
}
assert.equal(C.isAttrByte(0x7F), false);
assert.equal(C.isAttrByte(0x80), false);
assert.equal(C.encodeBytes([0x61, 0x20, 0x2A, 0x27, 0x25, 0xC3, 0xA9]), 'a%20%2A%27%25%C3%A9');
assert.equal(C.encodeBytes([0x41, 0x7E, 0x2F]), 'A~%2F');

// ---- The quoted fallback escapes only the two quoted-string specials.
assert.equal(C.asciiFallback([0x61, 0x22, 0x62]), 'a\\"b');
assert.equal(C.asciiFallback([0x61, 0x5C, 0x62]), 'a\\\\b');
assert.equal(C.asciiFallback([0x61, 0xE9, 0x62]), 'a_b');
assert.equal(C.asciiFallback([0x09, 0x7F]), '__');
assert.equal(C.asciiFallback([0x20, 0x7E]), ' ~');

// ---- Golden headers.
assert.equal(run('quarterly report (final).xlsx', 'attachment').header,
  header('attachment; filename="quarterly report (final).xlsx"'));
assert.equal(run('r\u00e9sum\u00e9.pdf', 'attachment').header,
  header('attachment; filename="r_sum_.pdf"; filename*=UTF-8\'\'r%C3%A9sum%C3%A9.pdf'));
assert.equal(run('na\u00efve caf\u00e9.txt', 'attachment').header,
  header('attachment; filename="na_ve caf_.txt"; filename*=UTF-8\'\'na%C3%AFve%20caf%C3%A9.txt'));
assert.equal(run('\u5831\u544a\u66f8.pdf', 'attachment').header,
  header('attachment; filename="___.pdf"; filename*=UTF-8\'\'%E5%A0%B1%E5%91%8A%E6%9B%B8.pdf'));
assert.equal(run('\u20ac rates', 'attachment').header,
  header('attachment; filename="_ rates"; filename*=UTF-8\'\'%E2%82%AC%20rates'));
assert.equal(run('\u{1F4C4}.pdf', 'attachment').header,
  header('attachment; filename="_.pdf"; filename*=UTF-8\'\'%F0%9F%93%84.pdf'));
assert.equal(run('r\u00e9sum\u00e9.pdf', 'inline').header,
  header('inline; filename="r_sum_.pdf"; filename*=UTF-8\'\'r%C3%A9sum%C3%A9.pdf'));

// ---- The extended value appears only for names above U+007E.
assert.equal(run('quarterly report (final).xlsx', 'attachment').extNeeded, false);
assert.equal(run('file*name\'s.txt', 'attachment').extNeeded, false);
assert.equal(run('100%.txt', 'attachment').extNeeded, false);
assert.equal(run('semi;colon,name.txt', 'attachment').extNeeded, false);
assert.equal(run('a!#$&+-.^_`|~.txt', 'attachment').extNeeded, false);
assert.equal(run('r\u00e9sum\u00e9.pdf', 'attachment').extNeeded, true);
assert.equal(run('\u{1F4C4}.pdf', 'attachment').extValue, "UTF-8''%F0%9F%93%84.pdf");

// ---- Percent escapes are uppercase hex and cover the reserved chars.
const mixed = run('caf\u00e9*it\'s 50%.txt', 'attachment');
assert.equal(mixed.extValue, "UTF-8''caf%C3%A9%2Ait%27s%2050%25.txt");
assert.equal(mixed.fallback, "caf_*it's 50%.txt");
assert.equal(mixed.percentBytes, 6);
assert.equal(mixed.byteLength, 18);

// ---- Quoted-string escaping reaches the header unchanged.
assert.equal(run('a"b.txt', 'attachment').header, header('attachment; filename="a\\"b.txt"'));
assert.equal(run('a\\b.txt', 'attachment').header, header('attachment; filename="a\\\\b.txt"'));

// ---- Header injection: control characters never reach the header line.
for (const name of ['a\r\nInjected: 1.txt', 'a\nb.txt', 'a\rb.txt', 'a\u0000b.txt']) {
  const result = run(name, 'attachment');
  assert.ok(!/[\r\n\u0000]/.test(result.header), 'control character leaked into the header');
}
assert.equal(run('a\tb.txt', 'attachment').fallback, 'a_b.txt');

// ---- Warnings describe only the risky shapes.
assert.equal(run('r\u00e9sum\u00e9.pdf', 'attachment').warnings.length, 0);
assert.equal(run('  lead.txt', 'attachment').warnings.length, 1);
assert.ok(run('  lead.txt', 'attachment').warnings[0].includes('whitespace'));
assert.equal(run('a\tb.txt', 'attachment').warnings[0], C.W_CONTROL);
assert.equal(run('../etc/passwd', 'attachment').warnings[0], C.W_SLASH);
assert.equal(run('a\\b.txt', 'attachment').warnings[0], C.W_SLASH);
assert.equal(run('a'.repeat(252) + '.pdf', 'attachment').warnings[0], C.W_LONG);
assert.equal(run('a'.repeat(251) + '.pdf', 'attachment').warnings.length, 0);
assert.equal(run('\uD800.txt', 'attachment').warnings[0], C.W_SURROGATE);
assert.equal(run('\uD800.txt', 'attachment').extValue, "UTF-8''%EF%BF%BD.txt");
assert.equal(run('\uD800.txt', 'attachment').byteLength, 7);

// ---- Validation.
assert.equal(failure('', 'attachment'), C.EMPTY);
assert.equal(failure('   ', 'attachment'), C.EMPTY);
assert.equal(failure('\t\n', 'attachment'), C.EMPTY);
assert.equal(failure('report.pdf', 'sideways'), C.TYPE_INVALID);
assert.equal(run('report.pdf', '').type, 'attachment');
assert.equal(run('report.pdf', '  INLINE  ').type, 'inline');
try { C.build({}); assert.fail('missing name accepted'); }
catch (error) { assert.equal(error.message, C.EMPTY); }

// ---- Byte accounting.
assert.equal(run('\u20ac rates', 'attachment').byteLength, 9);
assert.equal(run('\u5831\u544a\u66f8.pdf', 'attachment').byteLength, 13);
assert.equal(run('a"b.txt', 'attachment').byteLength, 7);

// ---- Round trips: percent-decode the extended value back to the same name.
const pctDecode = (value) => {
  const bytes = [];
  for (let index = 0; index < value.length; index += 1) {
    if (value[index] === '%') {
      bytes.push(parseInt(value.slice(index + 1, index + 3), 16));
      index += 2;
    } else {
      bytes.push(value.charCodeAt(index));
    }
  }
  return Buffer.from(bytes).toString('utf8');
};
let seed = 20261203;
const nextRandom = () => {
  seed = (seed * 1103515245 + 12345) % 2147483648;
  return seed / 2147483648;
};
const ranges = [[0xA0, 0x2FF], [0x370, 0x3FF], [0x4E00, 0x4EFF], [0x1F300, 0x1F5FF]];
let checked = 0;
while (checked < 200) {
  const range = ranges[Math.floor(nextRandom() * ranges.length)];
  let name = '';
  const length = 1 + Math.floor(nextRandom() * 8);
  for (let index = 0; index < length; index += 1) {
    let code;
    if (range[0] > 0xFFFF) {
      code = 0x1F300 + Math.floor(nextRandom() * 0x2FF);
    } else {
      code = range[0] + Math.floor(nextRandom() * (range[1] - range[0] + 1));
      if (code >= 0xD800 && code <= 0xDFFF) code = 0xE9;
    }
    name += String.fromCodePoint(code);
  }
  name += '.txt';
  const result = run(name, 'attachment');
  assert.equal(result.extNeeded, true);
  assert.equal(pctDecode(result.extValue.slice("UTF-8''".length)), name);
  checked += 1;
}
assert.equal(checked, 200);

// ---- The catalog record matches the page and every catalog case replays.
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const records = catalog.tools.filter((tool) => tool.slug === slug);
assert.equal(records.length, 1, 'exactly one catalog record');
const record = records[0];
assert.equal(record.name, 'Content-Disposition Filename Encoder');
assert.equal(record.category, 'Encoding');
assert.equal(record.listed, true);
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.ok(Array.isArray(record.sources) && record.sources.length === 3, 'three sources');
for (const source of record.sources) {
  assert.ok(source.title && source.title.length > 20, 'source title is specific');
  assert.ok(/^https:\/\//.test(source.url), 'source URL is https');
}
const keyOwners = new Map();
for (const tool of catalog.tools) {
  for (const key of [tool.slug, tool.name].concat(tool.aliases || [])) {
    const folded = String(key).toLowerCase();
    if (!keyOwners.has(folded)) keyOwners.set(folded, new Set());
    keyOwners.get(folded).add(tool.slug);
  }
}
for (const key of [record.slug, record.name].concat(record.aliases)) {
  assert.deepEqual(Array.from(keyOwners.get(String(key).toLowerCase())), [slug], 'catalog key is unique: ' + key);
}
assert.equal(catalog.tools.length, 2855, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2594, 'public total');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Encoding').length, 71, 'Encoding count');

const pick = (result, key) => {
  switch (key) {
    case 'text': return result.header;
    case 'fallback': return result.fallback;
    case 'ext': return result.extValue;
    case 'bytes': return result.byteLength;
    case 'warnings': return result.warnings.length;
    default: throw new Error('unknown expected key: ' + key);
  }
};
let replayed = 0;
for (const testCase of record.testCases) {
  const input = testCase.input;
  if (testCase.kind === 'validation' || testCase.expected.error) {
    assert.equal(failure(input.name, input.type), testCase.expected.error, testCase.name);
    replayed += 1;
    continue;
  }
  const result = C.build(input);
  for (const [key, want] of Object.entries(testCase.expected)) {
    assert.equal(pick(result, key), want, testCase.name + ': ' + key);
  }
  replayed += 1;
}
assert.equal(replayed, record.testCases.length);

// ---- Page contract: shared assets, labelled controls, no storage or network.
const markupIds = new Set([...html.matchAll(/\sid="([^"]+)"/g)].map((match) => match[1]));
const requestedIds = [...html.matchAll(/getElementById\("([^"]+)"\)/g)].map((match) => match[1]);
assert.ok(requestedIds.length >= 7, 'the page looks up its controls');
for (const id of requestedIds) assert.ok(markupIds.has(id), 'script looks up a missing element id: ' + id);
for (const id of ['filename', 'disposition']) {
  assert.ok(new RegExp('<label[^>]*for="' + id + '"').test(html), 'control has a visible label: ' + id);
}
assert.ok(/aria-live="polite"/.test(html), 'results are announced');
assert.ok(/role="alert"/.test(html), 'errors are announced');
assert.ok(/role="status"/.test(html), 'copy feedback is announced');
assert.ok(/\/assets\/style\.css/.test(html), 'shared stylesheet');
assert.ok(/\/assets\/theme-init\.js/.test(html) && /\/assets\/app\.js/.test(html), 'shared scripts');
assert.ok(/<main>/.test(html) && /<h1>/.test(html), 'landmark and heading');
assert.ok(/min-height:46px/.test(html), 'inputs keep a touch-sized target');
assert.ok(/min-height:44px/.test(html), 'buttons keep a touch-sized target');
assert.ok(/focus-visible/.test(html), 'keyboard focus is visible');
assert.equal([...html.matchAll(/<option value="([a-z]+)"/g)].length, 2, 'two disposition options');
assert.ok(/<option value="attachment" selected>/.test(html), 'attachment is the default');
assert.ok(/<input id="filename"[^>]*value="r&eacute;sum&eacute;\.pdf"/.test(html), 'a Unicode sample name is preloaded');
assert.ok(!/fetch\s*\(|XMLHttpRequest|localStorage|sessionStorage|indexedDB|sendBeacon|new Function|eval\s*\(/.test(html),
  'no network, storage or dynamic evaluation');
assert.ok(!/https?:\/\//.test(html), 'no external URLs');
assert.ok(!/<img\b|<iframe\b|@import/.test(html), 'no foreign assets');

console.log('content-disposition filename encoder: ' + record.testCases.length +
  ' catalog cases, 200 percent-encoding round trips and the page contract pass');
