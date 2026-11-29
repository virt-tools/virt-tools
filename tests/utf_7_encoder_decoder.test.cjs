/* UTF-7 codec (RFC 2152): the direct sets, the shift sequences and their optional
   terminator, the UTF-16 big-endian modified Base64 payload, decoding with and
   without a terminator, the refusal messages, the catalog record and the page
   contract. Encoder output is pinned against Python's codecs.utf-7, which agrees
   byte for byte on all of these inputs. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'utf-7-encoder-decoder';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* utf7-core:start */';
const endMarker = '/* utf7-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(core), 'the core stays free of DOM access');
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = Utf7Core;', sandbox);
const C = sandbox.module.exports;

const failure = (fn) => {
  try { fn(); } catch (error) { return error.message; }
  return null;
};
const enc = (text, directSet) => C.encode(text, { directSet: directSet || 'O' }).output;
const dec = (text) => C.decode(text).output;

// ---- Constants.
assert.equal(C.SET_D, "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789'(),-./:? \t\r\n");
assert.equal(C.SET_O, '!"#$%&*;<=>@[]^_`{|}');
assert.equal(C.B64, 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/');
assert.equal(C.MAX_INPUT, 4096);
assert.ok(!C.SET_D.includes('+') && !C.SET_D.includes('='), 'the shift character and pad stay out of Set D');
assert.ok(!C.SET_O.includes('\\') && !C.SET_O.includes('~'), 'Set O omits backslash and tilde');

// ---- Direct characters.
for (const ch of C.SET_D) assert.ok(C.isDirect(ch, false), 'Set D character is direct: ' + JSON.stringify(ch));
assert.ok(!C.isDirect('!', false), 'Set O is not direct under Set D');
assert.ok(C.isDirect('!', true), 'Set O is direct when enabled');
assert.ok(!C.isDirect('\\', true) && !C.isDirect('~', true), 'backslash and tilde are never direct');
assert.ok(!C.isDirect('\u00e9', true) && !C.isDirect('+', true), 'non-ASCII and the shift character are never direct');

// ---- Modified Base64 without padding.
assert.equal(C.base64([0x65, 0xe5, 0xac]), 'ZeWs');
assert.equal(C.base64([0x00]), 'AA');
assert.equal(C.base64([0x00, 0x00]), 'AAA');
assert.equal(C.base64([]), '');
assert.equal(C.base64([1, 2, 3, 4, 5, 6, 7]), 'AQIDBAUGBw');
assert.ok(!/=/.test(C.base64([1, 2, 3, 4, 5, 6, 7])), 'no pad character is emitted');

// ---- The four RFC 2152 examples.
assert.equal(enc('Hi Mom -\u263a-!'), 'Hi Mom -+Jjo--!');
assert.equal(enc('A\u2262\u0391.'), 'A+ImIDkQ.');
assert.equal(enc('\u65e5\u672c\u8a9e'), '+ZeVnLIqe-');
assert.equal(enc('Item 3 is \u00a31.'), 'Item 3 is +AKM-1.');
assert.equal(dec('A+ImIDkQ.'), 'A\u2262\u0391.');
assert.equal(dec('Hi +Jjo-!'), 'Hi \u263a!');
assert.equal(dec('Item 3 is +AKM-1.'), 'Item 3 is \u00a31.');

// ---- Set D and Set O.
assert.equal(enc('hello!', 'D'), 'hello+ACE-');
assert.equal(enc('hello!', 'O'), 'hello!');
assert.equal(enc('@[]^_`{|}', 'D'), '+AEAAWwBdAF4AXwBgAHsAfAB9-');
assert.equal(enc('@[]^_`{|}', 'O'), '@[]^_`{|}');
assert.equal(enc('~\\', 'O'), '+AH4AXA-', 'tilde and backslash always shift');
assert.equal(enc('plain ascii text', 'D'), 'plain ascii text');

// ---- The plus escape and the optional terminator.
assert.equal(enc('+'), '+-');
assert.equal(enc('a+b'), 'a+-b');
assert.equal(enc('++'), '+-+-');
assert.equal(enc('\u20ac+'), '+IKwAKw-', 'a plus after a shifted character joins the shift');
assert.equal(enc('a+\u20ac'), 'a+-+IKw-', 'a plus never starts a shift');
assert.equal(enc('\u00e9A'), '+AOk-A', 'a terminator is needed before a Base64 character');
assert.equal(enc('\u00e9/'), '+AOk-/', 'a terminator is needed before a direct Base64 character');
assert.equal(enc('\u00e9.'), '+AOk.', 'no terminator before a non-Base64 character');
assert.equal(enc('\u00e9-'), '+AOk--', 'a terminator is needed before the terminator character');
assert.equal(enc('\u00e9'), '+AOk-', 'the terminator closes a shift at the end of the text');
assert.equal(enc('\u00e9\n\u00e9'), '+AOk\n+AOk-', 'a shift ends at a line break, which needs no terminator');

// ---- Astral characters travel as a surrogate pair.
assert.equal(enc('\ud83d\ude00'), '+2D3eAA-');
assert.equal(dec('+2D3eAA-'), '\ud83d\ude00');
assert.equal(enc('A\ud83c\udf89B'), 'A+2DzfiQ-B');
for (const text of ['\ud83d\ude00', '\ud83c\udf89', '\u65e5\ud83d\ude00\u8a9e']) {
  assert.equal(dec(enc(text)), text, 'astral round trip');
}

// ---- Decoding forms the encoder does not produce.
assert.equal(dec('+ZeVnLIqe'), '\u65e5\u672c\u8a9e', 'a shift may end with the text');
assert.equal(dec('+ZeVnLIqe.'), '\u65e5\u672c\u8a9e.');
assert.equal(dec('+-'), '+');
assert.equal(dec('a+-b'), 'a+b');
assert.equal(dec('+IKw-A'), '\u20acA', 'the terminator is absorbed and the next character is literal');
assert.equal(dec('plain ASCII only'), 'plain ASCII only');
assert.equal(dec('line one\nline two'), 'line one\nline two');

// ---- Round trips over a wide sample.
const samples = ['Hello, world!', 'caf\u00e9 au lait', '\u00fcber \u00e4rger', '\u041f\u0440\u0438\u0432\u0435\u0442',
  '\u4f60\u597d\uff0c\u4e16\u754c', '\ud83d\ude80 launch', '50\u00a0% off', 'tab\tand\r\nbreaks',
  '\u0000\u0001\u001f', 'mixed \u00e9 \u65e5 \ud83d\ude00 ascii'];
for (const text of samples) {
  assert.equal(dec(enc(text, 'O')), text, 'round trip Set O: ' + text);
  assert.equal(dec(enc(text, 'D')), text, 'round trip Set D: ' + text);
}
assert.equal(dec(enc('Hi Mom -\u263a-!', 'D')), 'Hi Mom -\u263a-!');

// ---- Encoding refuses what UTF-7 cannot carry.
assert.equal(failure(() => C.encode('')), 'Enter text to encode.');
assert.equal(failure(() => C.encode('x'.repeat(4097))), 'Enter at most 4,096 characters.');
assert.equal(failure(() => C.encode('\ud800')), 'The text has an unpaired high surrogate at position 1, which UTF-7 cannot encode.');
assert.equal(failure(() => C.encode('ab\udc00')), 'The text has an unpaired low surrogate at position 3, which UTF-7 cannot encode.');
assert.equal(failure(() => C.encode('\ud83d\ud83d')), 'The text has an unpaired high surrogate at position 1, which UTF-7 cannot encode.');
assert.equal(failure(() => C.encode('\ud83dA')), 'The text has an unpaired high surrogate at position 1, which UTF-7 cannot encode.');

// ---- Decoding refuses malformed streams.
assert.equal(failure(() => C.decode('')), 'Enter UTF-7 text to decode.');
assert.equal(failure(() => C.decode('x'.repeat(4097))), 'Enter at most 4,096 characters.');
assert.equal(failure(() => C.decode('abc+')),
  'A "+" at position 4 must be followed by "-" or by at least one Base64 character.');
assert.equal(failure(() => C.decode('+')),
  'A "+" at position 1 must be followed by "-" or by at least one Base64 character.');
assert.equal(failure(() => C.decode('+!')),
  'A "+" at position 1 must be followed by "-" or by at least one Base64 character.');
assert.equal(failure(() => C.decode('+2D3eAB-')),
  'The shift sequence starting at position 1 ends with non-zero padding bits.');
assert.equal(failure(() => C.decode('+AA-')),
  'The shift sequence starting at position 1 decodes to an odd number of octets, so it does not form whole 16-bit characters.');
assert.equal(failure(() => C.decode('+2D0-')),
  'The shift sequence starting at position 1 contains an unpaired high surrogate.');
assert.equal(failure(() => C.decode('+3AA-')),
  'The shift sequence starting at position 1 contains an unpaired low surrogate.');
assert.equal(failure(() => C.decode('caf\u00e9')),
  'Only 7-bit characters may appear outside a shift sequence; position 4 holds U+00E9.');
assert.equal(failure(() => C.decode('\u00e9')), 'Only 7-bit characters may appear outside a shift sequence; position 1 holds U+00E9.');

// ---- run() validates its own arguments.
assert.equal(C.run({ mode: 'encode', text: 'Hi', directSet: 'O' }).output, 'Hi');
assert.equal(C.run({ mode: 'encode', text: 'Hi' }).directSet, 'O', 'Set O is the default');
assert.equal(failure(() => C.run({ mode: 'swap', text: 'x' })), 'Direction must be one of: encode, decode.');
assert.equal(failure(() => C.run({ mode: 'encode', text: 'x', directSet: 'Q' })), 'Direct characters must be one of: D, O.');
assert.equal(C.run({ mode: 'encode', text: 'Hi', directSet: 'O' }).shifts, 0);
assert.equal(C.run({ mode: 'encode', text: '\u00e9', directSet: 'O' }).shifts, 1);
assert.equal(C.run({ mode: 'decode', text: '+AOk-' }).nonAscii, 1);
assert.equal(C.run({ mode: 'decode', text: 'abc' }).nonAscii, 0);

// ---- Catalog record.
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record exists');
assert.equal(record.name, 'UTF-7 Encoder / Decoder');
assert.equal(record.category, 'Encoding');
assert.equal(record.subcategory, 'Conversion');
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.equal(record.listed, true);
assert.equal(record.reviewedAt, null);
assert.ok(record.tags.includes('utf-7') && record.tags.includes('encoding'), 'tags name the encoding');
assert.ok(record.aliases.includes('UTF-7 Codec'), 'alias present');
assert.equal(record.sources.length, 1);
assert.equal(record.sources[0].url, 'https://www.rfc-editor.org/rfc/rfc2152.txt');
assert.ok(/RFC 2152/.test(record.sources[0].title), 'the source title names RFC 2152');
assert.ok(/Set D/.test(record.sources[0].title), 'the source title names the parts used');
assert.ok(record.testCases.length >= 10, 'catalog carries test cases');
assert.ok(!catalog.tools.some((tool) => tool.slug !== slug && /utf-?7/i.test(tool.slug)), 'no sibling UTF-7 tool');
assert.ok(!catalog.tools.some((tool) => tool.slug !== slug && /utf-?7/i.test(tool.name)), 'no other tool claims the name');
assert.equal(catalog.tools.filter((tool) => tool.slug === slug).length, 1, 'the slug appears exactly once');

// ---- Replay the catalog test cases against the shipped core.
let golden = 0;
for (const item of record.testCases) {
  if (item.expected.error) {
    assert.equal(failure(() => C.run(item.input)), item.expected.error, 'replay ' + item.name);
    continue;
  }
  const result = C.run(item.input);
  assert.equal(result.output, item.expected.output, 'replay output: ' + item.name);
  assert.equal(result.shifts, item.expected.shifts, 'replay shifts: ' + item.name);
  golden += 1;
}
assert.ok(golden >= 15, 'at least fifteen replayable cases');

// ---- Page contract.
assert.equal((html.match(/<h1[\s>]/g) || []).length, 1, 'one h1');
assert.ok(html.includes('<meta name="description"'), 'description meta');
assert.ok(html.includes('href="/assets/style.css"'), 'shared stylesheet');
assert.ok(html.includes('src="/assets/app.js"'), 'shared header script');
assert.ok(html.includes('id="site-header"'), 'shared header slot');
assert.ok(html.includes('aria-live="polite"'), 'live region');
assert.ok(html.includes('role="alert"'), 'error alert role');
assert.ok(!/tool-sources|Sources<\/h2>/.test(html), 'sources come from the shared renderer, not the page');
assert.ok(/<label class="f" for="in-mode">/.test(html) && /<label class="f" for="in-set">/.test(html), 'labelled selects');
assert.ok(/<label class="f" for="in-text" id="text-label">/.test(html), 'labelled textarea');
assert.ok(/<button class="primary" type="submit">/.test(html), 'explicit submit button');
assert.ok(html.includes('<form id="utf7-form" novalidate>'), 'form wraps the controls');
assert.ok(html.includes('id="facts"') && html.includes('id="result"'), 'result and detail nodes');
assert.ok(!/fetch\(|XMLHttpRequest|localStorage|sessionStorage|document\.cookie/.test(html), 'no network or storage');
assert.ok(!/https?:\/\//.test(html), 'the page hardcodes no URLs');
assert.ok(!/[^\x00-\x7F]/.test(html), 'source stays ASCII');
assert.ok(html.includes('utf7-core:start') && html.includes('utf7-core:end'), 'core markers');
assert.ok(!/eval\(|new Function/.test(html), 'no dynamic evaluation');
assert.ok(html.includes('min-height:46px'), 'tap target size');
assert.ok(html.includes('name="viewport"'), 'viewport meta');
assert.equal((html.match(/<html lang="en">/g) || []).length, 1, 'english document');
assert.ok(html.includes('id="in-mode"') && /<option value="encode" selected>/.test(html), 'the form opens in encode mode');
assert.ok(/<option value="O" selected>/.test(html), 'Set O is preselected');
assert.ok(html.includes('Item 3 is &#163;1.'), 'the sample text is an entity so the source stays ASCII');

// Every getElementById target exists in the markup.
const ids = new Set();
const idPattern = /id="([^"]+)"/g;
let match;
while ((match = idPattern.exec(html)) !== null) ids.add(match[1]);
const lookups = [...html.matchAll(/getElementById\("([^"]+)"\)/g)].map((m) => m[1]);
assert.ok(lookups.length > 0, 'the page wires its controls');
for (const id of lookups) assert.ok(ids.has(id), 'getElementById target exists: ' + id);

// ---- Repeated conversions are identical and the core holds no state.
assert.equal(enc('caf\u00e9'), 'caf+AOk-');
assert.equal(enc('caf\u00e9'), 'caf+AOk-');

console.log('utf-7 codec: all checks passed');
