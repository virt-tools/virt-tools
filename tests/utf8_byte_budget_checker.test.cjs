/* Regression checks for the UTF-8 byte budget checker: every catalog case is
   replayed against the page core, byte totals and the longest fitting prefix are
   recomputed independently with Node's own UTF-8 encoder, the hand-worked lines
   are pinned, monotonic behaviour is asserted, and the page's offline and
   accessible contract is checked. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'utf8-byte-budget-checker';
const file = path.join(root, 'frontend/tools', slug, 'index.html');
const html = fs.readFileSync(file, 'utf8');
const start = html.indexOf('/* bytebudget-core:start */');
const end = html.indexOf('/* bytebudget-core:end */');
assert.ok(start > -1 && end > start, 'byte budget core markers missing');
const core = html.slice(start, html.indexOf('*/', end) + 2);
const sandbox = { module: {}, String, Math, RegExp, Number, Error };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = ByteBudget;', sandbox);
const B = sandbox.module.exports;

const design = (input) => B.design(input);
const failure = (input) => {
  try {
    design(input);
  } catch (error) {
    return error.message;
  }
  return null;
};

const catalog = JSON.parse(
  fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8')
);
const entry = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(entry, 'catalog entry missing');
assert.equal(entry.listed, true);
assert.equal(entry.category, 'Encoding');
assert.equal(entry.subcategory, 'Analysis & validation');
assert.equal(entry.risk, 'low');
assert.equal(entry.maturity, 'draft');
assert.ok(entry.tags.includes('utf-8'));
assert.ok(entry.tags.includes('byte-limit'));
assert.ok(entry.sources.length >= 2, 'UTF-8 and grapheme references are expected');
for (const source of entry.sources) {
  assert.ok(/^https:\/\//.test(source.url), 'source needs an https url');
}

// --- every catalog case, replayed against the page core --------------------
const seen = new Set();
for (const testCase of entry.testCases) {
  assert.ok(!seen.has(testCase.name), 'duplicate case name ' + testCase.name);
  seen.add(testCase.name);
  if (testCase.expectedError) {
    assert.equal(failure(testCase.input), testCase.expectedError, testCase.name);
  } else {
    const result = design(testCase.input);
    for (const key of Object.keys(testCase.expected)) {
      assert.deepEqual(result[key], testCase.expected[key],
        testCase.name + ': ' + key);
    }
  }
}
assert.ok(entry.testCases.length >= 30, 'catalog case count dropped');

// --- second route: Node's UTF-8 encoder, never reading a byte count the page
// returned. ----------------------------------------------------------------
const codePointsOf = (text) => Array.from(text);
const utf8Sizes = (text) => codePointsOf(text).map((ch) => Buffer.byteLength(ch, 'utf8'));

function independent(text, limit) {
  const sizes = utf8Sizes(text);
  const bytes = sizes.reduce((sum, size) => sum + size, 0);
  const widths = { 1: 0, 2: 0, 3: 0, 4: 0 };
  for (const size of sizes) widths[size] += 1;
  let keptUnits = 0;
  let keptBytes = 0;
  let keptCount = 0;
  for (const ch of codePointsOf(text)) {
    const size = Buffer.byteLength(ch, 'utf8');
    if (keptBytes + size > limit) break;
    keptBytes += size;
    keptCount += 1;
    keptUnits += ch.length;
  }
  return {
    bytes,
    codePoints: sizes.length,
    ascii: widths[1],
    twoByte: widths[2],
    threeByte: widths[3],
    fourByte: widths[4],
    fits: bytes <= limit,
    over: Math.max(0, bytes - limit),
    spare: Math.max(0, limit - bytes),
    keptText: text.slice(0, keptUnits),
    keptBytes,
    keptCodePoints: keptCount,
    droppedBytes: bytes - keptBytes,
    droppedCodePoints: sizes.length - keptCount,
    nextBytes: keptUnits < text.length
      ? Buffer.byteLength(codePointsOf(text)[keptCount], 'utf8') : 0,
  };
}

let checked = 0;
for (const testCase of entry.testCases) {
  if (testCase.expectedError) continue;
  const limit = Number(String(testCase.input.limit).trim());
  const expected = independent(testCase.input.text, limit);
  const result = design(testCase.input);
  for (const key of Object.keys(expected)) {
    assert.deepEqual(result[key], expected[key], testCase.name + ': ' + key);
  }
  // The kept prefix is the longest one that fits: adding the next character
  // must exceed the limit whenever anything was dropped.
  if (result.droppedCodePoints > 0) {
    assert.ok(result.keptBytes + result.nextBytes > limit,
      testCase.name + ': kept prefix is not maximal');
  }
  assert.ok(result.keptBytes <= limit, testCase.name + ': kept bytes exceed the limit');
  assert.ok(testCase.input.text.startsWith(result.keptText), testCase.name + ': kept text is not a prefix');
  assert.ok(!/[\uD800-\uDBFF]$/.test(result.keptText), testCase.name + ': split surrogate pair');
  checked += 1;
}
assert.ok(checked >= 23, 'second route covered too few cases');

// --- hand-worked examples, written down before the code was trusted --------
const cafe = design({ text: 'café', limit: '5' });
assert.equal(cafe.bytes, 5);              // c, a, f = 3 bytes + e-acute = 2 bytes
assert.equal(cafe.codePoints, 4);
assert.equal(cafe.ascii, 3);
assert.equal(cafe.twoByte, 1);
assert.equal(cafe.fits, true);
assert.equal(cafe.keptText, 'café');

const short = design({ text: 'café', limit: '4' });
assert.equal(short.keptText, 'caf');      // the accented letter needs two bytes
assert.equal(short.keptBytes, 3);
assert.equal(short.droppedBytes, 2);
assert.equal(short.droppedCodePoints, 1);
assert.equal(short.nextBytes, 2);

const cjk = design({ text: '東京', limit: '5' });
assert.equal(cjk.bytes, 6);               // two three-byte characters
assert.equal(cjk.keptText, '東');
assert.equal(cjk.keptBytes, 3);
assert.equal(cjk.nextBytes, 3);

const emoji = design({ text: '😀', limit: '3' });
assert.equal(emoji.bytes, 4);
assert.equal(emoji.fourByte, 1);
assert.equal(emoji.keptText, '');
assert.equal(emoji.keptBytes, 0);
assert.equal(emoji.nextBytes, 4);

const mixed = design({ text: 'Grüße aus Köln — 東京, café, 😀', limit: '32' });
assert.equal(mixed.bytes, 41);            // 20 ASCII + 4 two-byte + 3 three-byte + 1 four-byte
assert.equal(mixed.codePoints, 28);
assert.equal(mixed.over, 9);
assert.equal(mixed.keptBytes, 32);
assert.equal(mixed.keptCodePoints, 23);
assert.equal(mixed.keptText, 'Grüße aus Köln — 東京, ca');
assert.equal(mixed.droppedCodePoints, 5);
assert.equal(mixed.graphemeCut, false);

const accent = design({ text: 'e\u0301', limit: '1' });
assert.equal(accent.bytes, 3);
assert.equal(accent.keptText, 'e');
assert.equal(accent.graphemeCut, true);   // the combining acute is left behind

const joined = design({ text: '👩\u200d💻', limit: '4' });
assert.equal(joined.bytes, 11);
assert.equal(joined.fourByte, 2);
assert.equal(joined.keptText, '👩');
assert.equal(joined.nextBytes, 3);        // the zero-width joiner
assert.equal(joined.graphemeCut, true);

const flag = design({ text: '🇩🇪', limit: '4' });
assert.equal(flag.bytes, 8);
assert.equal(flag.keptText, '🇩');
assert.equal(flag.graphemeCut, true);
assert.equal(design({ text: '🇩🇪', limit: '8' }).graphemeCut, false);

// --- monotonicity and boundary behaviour ----------------------------------
const samples = ['Grüße aus Köln — 東京, café, 😀', 'café 東京 😀', 'plain ascii text', 'e\u0301x'];
for (const text of samples) {
  let previousBytes = -1;
  let previousUnits = -1;
  for (let limit = 1; limit <= Buffer.byteLength(text, 'utf8') + 2; limit += 1) {
    const result = design({ text, limit: String(limit) });
    assert.ok(result.keptBytes <= limit, 'kept bytes exceed the limit at ' + limit);
    assert.ok(result.keptBytes >= previousBytes, 'kept bytes shrank when the limit grew');
    assert.ok(result.keptText.length >= previousUnits, 'kept text shrank when the limit grew');
    assert.ok(text.startsWith(result.keptText), 'kept text is not a prefix at ' + limit);
    previousBytes = result.keptBytes;
    previousUnits = result.keptText.length;
  }
  const big = design({ text, limit: '1000000' });
  assert.equal(big.fits, true);
  assert.equal(big.keptText, text);
  assert.equal(big.droppedBytes, 0);
  assert.equal(big.graphemeCut, false);
}

// --- validation and input handling ----------------------------------------
const limitMessage = 'Byte limit must be a whole number from 1 to 1000000.';
for (const bad of ['', '0', '-1', '1.5', '1e3', '1000001', '32 bytes', '1,000', null, undefined]) {
  assert.equal(failure({ text: 'abc', limit: bad }), limitMessage,
    'limit ' + String(bad));
}
assert.equal(failure({ text: 'abc', limit: ' 32 ' }), null, 'padded limit is accepted');
assert.equal(design({ text: null, limit: '5' }).bytes, 0, 'null text behaves as empty');
assert.equal(design({ text: '', limit: '1' }).fits, true);
assert.equal(
  failure({ text: 'x'.repeat(200001), limit: '10' }),
  'Text is longer than 200000 characters; paste a shorter excerpt.'
);
assert.equal(design({ text: 'x'.repeat(200000), limit: '10' }).codePoints, 200000);

// --- page contract --------------------------------------------------------
assert.ok(html.includes('<form id="budget-form"'), 'form missing');
assert.ok(html.includes('novalidate'), 'form should validate in script');
assert.ok(/aria-live="polite"/.test(html), 'results need a live region');
assert.ok(/role="alert"/.test(html), 'error needs an alert role');
assert.ok(/inputmode="numeric"/.test(html), 'the limit needs a numeric keyboard');
assert.ok(html.includes('/assets/app.js'), 'shared app script missing');
assert.ok(html.includes('/assets/theme-init.js'), 'theme init missing');
assert.ok(!/https?:\/\//.test(html), 'page must not reference external origins');
assert.ok(!/\son\w+=/i.test(html), 'inline event handlers are blocked by the CSP');
assert.ok(!/\beval\s*\(/.test(html), 'eval is blocked by the CSP');
assert.equal((html.match(/<label for="/g) || []).length, 2, 'every field needs a label');
assert.equal((html.match(/aria-describedby="/g) || []).length, 2, 'every field needs a hint');
assert.ok(/<textarea id="text"/.test(html), 'the text field should be a textarea');
assert.ok(/id="trimmed-out"[^>]*tabindex="0"/.test(html), 'the trimmed text should be focusable');

console.log('utf-8 byte budget checker: ' + entry.testCases.length
  + ' catalog cases, independent UTF-8 recomputation, hand checks, monotonicity and page contract pass');
