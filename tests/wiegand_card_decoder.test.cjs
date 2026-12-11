/* Wiegand card decoder: the 26-bit HID H10301 layout, both parity bits, the
   parser refusals, the catalog replay and the page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'wiegand-card-decoder';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* wiegand-core:start */';
const endMarker = '/* wiegand-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(core), 'the core stays free of DOM access');
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = WiegandCore;', sandbox);
const C = sandbox.module.exports;

const plain = (value) => JSON.parse(JSON.stringify(value));
const run = (mode, base, text, facility, card) => plain(C.decode(mode, base, text, facility, card));
const failure = (mode, base, text, facility, card) => {
  try { run(mode, base, text, facility, card); } catch (error) { return error.message; }
  return null;
};

// ---- An independent bit-string model of the published 26-bit layout.
const bitsOf = (value, width) => value.toString(2).padStart(width, '0');
function encodeByBits(facility, card) {
  const first = bitsOf(facility, 8) + bitsOf(card, 16).slice(0, 4);
  const second = bitsOf(card, 16).slice(4);
  const parity1 = first.split('1').length % 2 === 1 ? '0' : '1';
  const parity2 = second.split('1').length % 2 === 1 ? '1' : '0';
  const bits = parity1 + first + second + parity2;
  assert.equal(bits.length, 26);
  return { code: parseInt(bits, 2), bits, parity1: Number(parity1), parity2: Number(parity2) };
}

// ---- The layout constants and the published widths.
assert.equal(C.CODE_WIDTH, 26);
assert.equal(C.DATA_WIDTH, 24);
assert.equal(C.MAX_CODE, 67108863);
assert.equal(C.MAX_DATA, 16777215);
assert.equal(C.MAX_FACILITY, 255);
assert.equal(C.MAX_CARD, 65535);

// ---- Parity helpers follow the even-over-first-half, odd-over-second-half rule.
assert.equal(C.evenParity(0, 23, 12), 0);
assert.equal(C.evenParity(1 << 12, 23, 12), 1, 'one one in twelve bits needs an even parity bit of one');
assert.equal(C.evenParity(1, 23, 12), 0, 'a bit outside the covered range does not count');
assert.equal(C.oddParity(0, 11, 0), 1, 'no ones needs the odd parity bit set');
assert.equal(C.oddParity(1, 11, 0), 0);
assert.equal(C.digits(0, 4), '0000');
assert.equal(C.digits(10, 4), '1010');
assert.equal(C.hex(2383987, 7), '0246073');
assert.equal(C.bitLength(0), 1);
assert.equal(C.bitLength(67108864), 27);

// ---- Encoding agrees with the bit-string model across the whole field range sample.
const samples = [[0, 0], [0, 1], [0, 3], [1, 0], [18, 12345], [255, 65535], [255, 0], [0, 65535],
  [128, 32768], [2, 4660], [100, 4242], [7, 7], [63, 1023], [200, 50000]];
samples.forEach(([facility, card]) => {
  const model = encodeByBits(facility, card);
  const result = C.encode(facility, card);
  assert.equal(result.code, model.code, `code for ${facility}/${card}`);
  assert.equal(result.parity1, model.parity1, `parity 1 for ${facility}/${card}`);
  assert.equal(result.parity2, model.parity2, `parity 2 for ${facility}/${card}`);
  assert.equal(result.parityOk, true, 'a freshly encoded code always passes its parity');
  assert.equal(result.bitString, `${model.bits[0]} ${model.bits.slice(1, 9)} ${model.bits.slice(9, 25)} ${model.bits.slice(25)}`);
  const back = C.fromCode(result.code);
  assert.equal(back.facility, facility, `facility round trip for ${facility}/${card}`);
  assert.equal(back.card, card, `card round trip for ${facility}/${card}`);
  assert.equal(back.parityOk, true);
});

// ---- The default card: facility 18, card 12345.
const standard = run('code', '10', '2383987', '', '');
assert.equal(standard.facility, 18);
assert.equal(standard.card, 12345);
assert.equal(standard.codeHex, '0246073');
assert.equal(standard.data, 0x123039);
assert.equal(standard.parityOk, true);
assert.equal(standard.headline, 'Facility 18, card 12345');
assert.equal(standard.subline, '26-bit code 0x0246073 (2383987) - both parity checks pass');
assert.equal(standard.bitString, '0 00010010 0011000000111001 1');

// ---- The same card from its twenty-four data bits, decimal and hexadecimal.
assert.equal(run('data', '10', '1191993', '', '').code, 2383987);
assert.equal(run('data', '16', '123039', '', '').code, 2383987);
assert.equal(run('fields', '10', '', '18', '12345').code, 2383987);

// ---- Parity failures are reported, not refused: they name the required bit.
const zero = run('code', '10', '0', '', '');
assert.equal(zero.parityOk, false);
assert.equal(zero.parity2Expected, 1);
assert.equal(zero.parity1Expected, 0);
assert.ok(zero.warnings[0].includes('Parity 2 is 0'), zero.warnings.join(' '));
assert.equal(zero.subline, '26-bit code 0x0000000 (0) - parity check fails');

const allBits = run('code', '10', '67108863', '', '');
assert.equal(allBits.facility, 255);
assert.equal(allBits.card, 65535);
assert.equal(allBits.parity1Expected, 0, 'twelve ones in the first half call for an even parity bit of zero');
assert.equal(allBits.parityOk, false, 'all bits set leaves no room for the first parity bit');
assert.ok(allBits.warnings[0].includes('Parity 1 is 1'), allBits.warnings.join(' '));

// ---- Decimal is the default base; hexadecimal keeps a leading zero.
assert.equal(run('code', '10', ' 2 ', '', '').card, 1);
assert.equal(run('code', '16', '0000002', '', '').card, 1);
assert.equal(run('code', '16', '246073', '', '').code, 2383987);

// ---- Refusals, exactly as the page words them.
assert.equal(failure('code', '10', '', '', ''),
  'Enter a card code, such as 2383987 in decimal or 0246073 in hexadecimal.');
assert.equal(failure('code', '10', '67108864', '', ''),
  'A 26-bit Wiegand code holds at most 26 bits, so it cannot exceed 67108863; 67108864 needs 27 bits.');
assert.equal(failure('code', '16', '4000000', '', ''),
  'A 26-bit Wiegand code holds at most 26 bits, so it cannot exceed 67108863; 4000000 needs 27 bits.');
assert.equal(failure('code', '16', '12G4', '', ''),
  'A hexadecimal card code uses the digits 0 to 9 and A to F only, such as 0246073.');
assert.equal(failure('code', '10', '0x1A', '', ''),
  'A decimal card code uses the digits 0 to 9 only, such as 2383987.');
assert.equal(failure('data', '10', '16777216', '', ''),
  '24-bit card data holds at most 24 bits, so it cannot exceed 16777215; 16777216 needs 25 bits.');
assert.equal(failure('fields', '10', '', '300', '1'),
  'A facility code must be from 0 to 255; 300 is too large.');
assert.equal(failure('fields', '10', '', '-1', '1'),
  'A facility code is a whole number from 0 to 255, so -1 is not one.');
assert.equal(failure('fields', '10', '', '1', '70000'),
  'A card number must be from 0 to 65535; 70000 is too large.');
assert.equal(failure('fields', '10', '', '', '1'), 'Enter a facility code from 0 to 255.');
assert.equal(failure('fields', '10', '', '1', ''), 'Enter a card number from 0 to 65535.');

// ---- The sample button fills the widest facility and card number.
const sample = C.encode(C.SAMPLE.facility, C.SAMPLE.card);
assert.equal(sample.facility, 255);
assert.equal(sample.card, 65535);
assert.equal(sample.code, 33554431);

// ---- The catalog record and its cases replay field by field.
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record present');
assert.equal(record.name, 'Wiegand Card Decoder');
assert.equal(record.category, 'Security');
assert.equal(record.subcategory, 'Analysis & validation');
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.equal(record.listed, true);
assert.ok(record.added >= '2026-12-10', 'added date');
assert.equal(record.sources.length, 0, 'the 26-bit layout is a de facto format with no fetched citation');
assert.ok(record.description.length > 80 && record.description.length < 240);
assert.ok(record.method.length > 400, 'the method explains the layout');
assert.equal(new Set(record.tags).size, record.tags.length, 'tags are internally unique');
for (const tag of ['security', 'wiegand', 'access-control', 'card-format', 'parity']) {
  assert.ok(record.tags.includes(tag), 'new tag present: ' + tag);
}
assert.deepEqual(new Set(record.aliases), new Set(['Wiegand Decoder', 'wiegand decoder', 'Wiegand 26', 'wiegand 26',
  'Wiegand Card Encoder', 'wiegand card encoder', 'H10301 Decoder', 'h10301 decoder',
  'Facility Code Calculator', 'facility code calculator', 'Wiegand Card Reader', 'wiegand card reader']));
assert.ok(Array.isArray(record.testCases) && record.testCases.length >= 36, 'test cases present');

const counts = { golden: 0, boundary: 0, validation: 0 };
let checked = 0;
for (const testCase of record.testCases) {
  counts[testCase.kind] = (counts[testCase.kind] || 0) + 1;
  const input = testCase.input;
  if (testCase.expectedError) {
    assert.equal(failure(input.mode, String(input.base), input.text, input.facility, input.card),
      testCase.expectedError, testCase.name);
    continue;
  }
  const result = run(input.mode, String(input.base), input.text, input.facility, input.card);
  for (const [key, value] of Object.entries(testCase.expected)) {
    assert.deepEqual(result[key], value, `${testCase.name}: ${key}`);
    checked += 1;
  }
}
assert.ok(counts.golden >= 10 && counts.boundary >= 8 && counts.validation >= 12, JSON.stringify(counts));

// ---- Counts the release ships.
assert.equal(catalog.tools.length, 2887, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2626, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Security').length, 72, 'Security count');

// ---- Page contract: shared assets, labelled controls, no storage or network.
const markupIds = [...html.matchAll(/\sid="([^"]+)"/g)].map((match) => match[1]);
assert.equal(new Set(markupIds).size, markupIds.length, 'no duplicate element ids');
const requestedIds = [...html.matchAll(/getElementById\("([^"]+)"\)/g)].map((match) => match[1]);
assert.ok(requestedIds.length >= 5, 'the page looks up its controls');
for (const id of requestedIds) assert.ok(markupIds.includes(id), 'script looks up a missing element id: ' + id);
assert.ok(/<label for="mode">/.test(html) && /<select id="mode">/.test(html), 'the input mode is selectable');
assert.ok(/<label for="base">/.test(html) && /<select id="base">/.test(html), 'the number base is selectable');
assert.ok(/<label for="value" id="value-label">/.test(html) && /<input id="value"/.test(html), 'the code field has a label');
assert.ok(/<label for="facility">/.test(html) && /<input id="facility"/.test(html), 'the facility field has a label');
assert.ok(/<label for="card">/.test(html) && /<input id="card"/.test(html), 'the card field has a label');
assert.ok(/aria-live="polite"/.test(html), 'results are announced');
assert.ok(/role="alert"/.test(html), 'errors are announced');
assert.ok(/\/assets\/style\.css/.test(html), 'shared stylesheet');
assert.ok(/\/assets\/theme-init\.js/.test(html) && /\/assets\/app\.js/.test(html), 'shared scripts');
assert.ok(/<main>/.test(html) && /<h1>/.test(html), 'landmark and heading');
assert.ok(/min-height:44px/.test(html), 'controls keep a touch-sized target');
assert.ok(/focus-visible/.test(html), 'keyboard focus is visible');
assert.ok(/overflow-wrap:anywhere/.test(html), 'long values wrap instead of clipping');
assert.ok(/overflow-x:auto/.test(html), 'the field table scrolls on a narrow screen');
assert.ok(!/class="back"/.test(html), 'the shell injects the breadcrumb, so no page back link');
assert.ok(!/fetch\s*\(|XMLHttpRequest|localStorage|sessionStorage|indexedDB|sendBeacon|new Function|eval\s*\(/.test(html),
  'no network, storage or dynamic evaluation');
assert.ok(!/https?:\/\//.test(html), 'no external URLs');
assert.ok(!/<img\b|<iframe\b|@import/.test(html), 'no foreign assets');
assert.ok(!/[^\x00-\x7F]/.test(html), 'the page source stays ASCII');

console.log('wiegand card decoder: ' + record.testCases.length + ' catalog cases ('
  + counts.golden + ' golden, ' + counts.boundary + ' boundary, ' + counts.validation + ' validation), '
  + checked + ' replayed fields, ' + samples.length + ' bit-model samples and the page contract pass');
