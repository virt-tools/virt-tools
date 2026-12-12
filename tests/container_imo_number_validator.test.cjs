/* Container and IMO number validation: the ISO 6346 and IMO checksums,
   normalization, refusals, the catalog replay and the page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'container-imo-number-validator';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* marine-id-core:start */';
const endMarker = '/* marine-id-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\.|localStorage|sessionStorage|fetch\(|XMLHttpRequest/.test(core),
  'the core stays free of DOM, storage and network access');
const M = vm.runInThisContext('(function(){\n' + core + '\nreturn MarineId;\n})', { filename: 'marine-id-core.js' })();
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record exists');

const evaluate = (code) => M.evaluate({ code });
const refuses = (code, message) => assert.throws(() => evaluate(code),
  (error) => error.message === message, 'refuses ' + JSON.stringify(code));

// ---- The letter table is ISO 6346's: A is 10, the sequence runs to Z at 38
// and the multiples of 11 (11, 22, 33) are skipped, so U is 32 and Z is 38.
const values = M.letterValues;
assert.equal(values.A, 10, 'A is 10');
assert.equal(values.B, 12, 'B skips 11');
assert.equal(values.K, 21, 'K is 21');
assert.equal(values.L, 23, 'L skips 22');
assert.equal(values.U, 32, 'U is 32');
assert.equal(values.V, 34, 'V skips 33');
assert.equal(values.Z, 38, 'Z is 38');
assert.equal(Object.keys(values).length, 26, 'every letter has a value');
for (const value of Object.values(values)) {
  assert.notEqual(value % 11, 0, 'no value is a multiple of 11');
}

// ---- The published example: CSQU3054383 is a compliant Hapag-Lloyd number,
// and its weighted sum is 6185 whose remainder modulo 11 is 3.
const published = evaluate('CSQU3054383');
assert.equal(published.kind, 'container', 'container kind');
assert.equal(published.ownerCode, 'CSQ', 'owner code is the first three letters');
assert.equal(published.category, 'U', 'category U');
assert.equal(published.categoryName, 'freight container', 'U means freight container');
assert.equal(published.serial, '305438', 'serial is the six digits');
assert.equal(published.entered, 3, 'entered check digit');
assert.equal(published.computed, 3, 'computed check digit');
assert.equal(published.matches, true, 'check digit matches');
assert.equal(published.total, 6185, 'weighted sum is 6185');
assert.equal(published.remainder, 3, 'remainder is 3');
assert.equal(published.formatted, 'CSQU 305438 3', 'normalized display form');
assert.match(published.working, /= 6185; 6185 mod 11 = 3$/, 'working states sum and remainder');
assert.match(published.working, /^C 13x1 \+ S 30x2 \+ Q 28x4 \+ U 32x8 \+ /, 'working names letter values and weights');

// ---- A remainder of 10 is written as check digit 0, which the page says.
const zero = evaluate('TGHU7654320');
assert.equal(zero.remainder, 10, 'remainder 10');
assert.equal(zero.computed, 0, 'remainder 10 becomes 0');
assert.equal(zero.matches, true, 'zero check digit matches');
assert.match(zero.working, /mod 11 = 10 \(10 is written as 0\)/, 'the special case is explained');

// ---- IMO ship numbers: the first six digits are weighted 7 down to 2 and the
// last digit of the sum is the check digit. Both examples are real ships.
const imo = evaluate('IMO 9074729');
assert.equal(imo.kind, 'imo', 'IMO kind');
assert.equal(imo.code, '9074729', 'digits without the prefix');
assert.equal(imo.sequential, '907472', 'first six digits are the sequential part');
assert.equal(imo.total, 139, 'weighted sum is 139');
assert.equal(imo.computed, 9, 'check digit is 9');
assert.equal(imo.formatted, 'IMO 9074729', 'display form keeps the prefix');
assert.match(imo.working, /^9x7 \+ 0x6 \+ 7x5 \+ 4x4 \+ 7x3 \+ 2x2 = 139; 139 mod 10 = 9$/, 'IMO working');

assert.equal(evaluate('9176187').computed, 7, 'bare number is an IMO number');
assert.equal(evaluate('8024026').computed, 6, 'another real IMO number');
assert.equal(evaluate('imo9176187').kind, 'imo', 'lower-case prefix');
assert.equal(evaluate('IMO-9176187').code, '9176187', 'hyphen after the prefix is dropped');
assert.equal(evaluate('  IMO   9074729  ').code, '9074729', 'inner and outer spaces are dropped');

// ---- Normalization: case, spaces and hyphens, with the canonical form shown.
const lowered = evaluate('csqu 305438-3');
assert.equal(lowered.code, 'CSQU3054383', 'normalized code');
assert.equal(lowered.formatted, 'CSQU 305438 3', 'normalized display');
assert.equal(lowered.matches, true, 'normalized input still matches');

// ---- A wrong check digit is reported, not refused: the breakdown survives.
const wrong = evaluate('CSQU3054384');
assert.equal(wrong.matches, false, 'mismatch is flagged');
assert.equal(wrong.entered, 4, 'entered digit is kept');
assert.equal(wrong.computed, 3, 'computed digit is shown');
assert.equal(wrong.ownerCode, 'CSQ', 'breakdown survives a mismatch');
assert.equal(wrong.status, undefined, 'mismatch is not expressed as a status string in the core');

// ---- Every category letter is accepted, nothing else is.
assert.equal(evaluate('ABCJ1234563').categoryName, 'detachable freight container-related equipment', 'J meaning');
assert.equal(evaluate('ABCZ1234564').categoryName, 'trailer or chassis', 'Z meaning');

// ---- Refusals name the rule that failed.
refuses('   ', 'Enter a container number such as CSQU3054383 or an IMO number such as IMO 9074729.');
refuses('CSQU305438', 'A container number has 11 characters: 4 letters, 6 serial digits and 1 check digit.');
refuses('CSQU30543831', 'A container number has 11 characters: 4 letters, 6 serial digits and 1 check digit.');
refuses('CSQU30543A3', 'Only the first four characters of a container number are letters; the serial number and check digit are digits.');
refuses('CSQX3054383', 'The fourth character is the equipment category and must be U (freight container), J (detachable equipment) or Z (trailer or chassis), not "X".');
refuses('IMO 90747', 'An IMO number is the letters IMO followed by exactly 7 digits.');
refuses('IMO 907472X', 'An IMO number is the letters IMO followed by exactly 7 digits.');
refuses('12345', 'A bare IMO number is exactly 7 digits.');
refuses('12AB3456789', 'That is not a container number (4 letters and 7 digits) or an IMO ship number (7 digits).');
refuses('CSQU305438X', 'Only the first four characters of a container number are letters; the serial number and check digit are digits.');

// ---- Independent checksum check over seeded bodies: the digit is the sum of
// value x 1,2,4,...,512 modulo 11 with 10 written as 0, so the page's table
// and position weights must agree with a straightforward walk of the string.
const letterValue = (ch) => {
  let value = 10;
  for (let index = 0; index < 26; index += 1) {
    if (value % 11 === 0) value += 1;
    if (String.fromCharCode(65 + index) === ch) return value;
    value += 1;
  }
  throw new Error('no value for ' + ch);
};
let seed = 20261211;
const nextInt = (limit) => {
  seed = (seed * 1103515245 + 12345) % 2147483648;
  return seed % limit;
};
let walked = 0;
for (let i = 0; i < 200; i += 1) {
  const owner = String.fromCharCode(65 + nextInt(26)) + String.fromCharCode(65 + nextInt(26))
    + String.fromCharCode(65 + nextInt(26));
  const category = 'UJZ'.charAt(nextInt(3));
  let serial = '';
  for (let d = 0; d < 6; d += 1) serial += String(nextInt(10));
  const body = owner + category + serial;
  let sum = 0;
  for (let pos = 0; pos < body.length; pos += 1) {
    const ch = body.charAt(pos);
    const value = /[A-Z]/.test(ch) ? letterValue(ch) : Number(ch);
    sum += value * (1 << pos);
  }
  const expected = sum % 11 === 10 ? 0 : sum % 11;
  const out = M.containerCheck(body);
  assert.equal(out.total, sum, 'walked sum agrees: ' + body);
  assert.equal(out.digit, expected, 'walked digit agrees: ' + body);
  const parsed = evaluate(body + expected);
  assert.equal(parsed.matches, true, 'a built number validates: ' + body + expected);
  assert.equal(parsed.computed, expected, 'built number digit: ' + body);
  walked += 1;
}

// ---- IMO checksum walk: every bare seven-digit body built from six digits
// plus the last digit of the weighted sum must validate.
let imoWalked = 0;
for (let i = 0; i < 100; i += 1) {
  let six = String(1 + nextInt(9));
  for (let d = 0; d < 5; d += 1) six += String(nextInt(10));
  let sum = 0;
  for (let pos = 0; pos < 6; pos += 1) sum += Number(six.charAt(pos)) * (7 - pos);
  const digit = sum % 10;
  const out = evaluate(six + digit);
  assert.equal(out.kind, 'imo', 'built IMO number is classified');
  assert.equal(out.computed, digit, 'walked IMO digit: ' + six);
  assert.equal(out.matches, true, 'built IMO number validates: ' + six + digit);
  imoWalked += 1;
}

// ---- Catalog metadata.
assert.equal(record.name, 'Container & IMO Number Validator', 'name');
assert.equal(record.category, 'Oil, Gas & Marine Engineering', 'Oil, Gas & Marine category');
assert.equal(record.subcategory, 'Analysis & validation', 'analysis subcategory');
assert.equal(record.risk, 'low', 'risk is low: identifier validation with no consequential output');
assert.equal(record.maturity, 'draft', 'maturity is draft like the other new pages');
assert.equal(record.reviewedAt, null, 'not yet reviewed');
assert.equal(record.guidance, null, 'no notice for a low-consequence tool');
assert.equal(record.listed, true, 'listed');
assert.equal(record.icon, '\u{1F6A2}', 'ship icon');
assert.match(record.description, /ISO 6346 container number/, 'description names the container scheme');
assert.match(record.description, /IMO ship number/, 'description names the IMO scheme');
assert.match(record.description, /browser/, 'description says it is client-side');
assert.equal(record.sources.length, 3, 'three sources');
for (const source of record.sources) {
  assert.match(source.url, /^https:\/\//, 'source has an https URL');
  assert.ok(source.title.length > 80, 'source title is specific');
}
assert.ok(record.sources.some((source) => source.url === 'https://en.wikipedia.org/wiki/ISO_6346'), 'ISO 6346 is cited');
assert.ok(record.sources.some((source) => source.url === 'https://en.wikipedia.org/wiki/IMO_number'), 'IMO numbers are cited');
assert.ok(record.sources.some((source) => source.url === 'https://www.bic-code.org/identification-number/'), 'the BIC register page is cited');
assert.match(record.method, /2 raised to its position/, 'method states the binary weights');
assert.match(record.method, /11, 22 and 33/, 'method states the skipped values');
assert.match(record.method, /remainder of 10 is written as 0/, 'method states the 10 to 0 rule');
assert.match(record.method, /weighted 7 down to 2/, 'method states the IMO weights');
assert.match(record.method, /separate IMO company and registered-owner checksum/, 'method warns about company numbers');
assert.match(record.method, /does not look up the owner code/, 'method states the lookup limit');
assert.ok(record.method.length > 1200, 'the method explains both schemes and their limits');
assert.equal(new Set(record.tags).size, record.tags.length, 'tags are internally unique');
assert.equal(new Set(record.aliases).size, record.aliases.length, 'aliases are internally unique');
for (const alias of ['Container Number Validator', 'IMO Number Checker', 'ISO 6346 Check Digit Calculator']) {
  assert.ok(record.aliases.includes(alias), 'alias present: ' + alias);
}
assert.equal(catalog.tools.length, 2904, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2642, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Oil, Gas & Marine Engineering').length, 73, 'marine count');

// ---- Slug, name and aliases are unique across every record.
const owners = new Map();
for (const tool of catalog.tools) {
  for (const key of [tool.slug, tool.name].concat(tool.aliases || [])) {
    const folded = String(key).toLowerCase();
    if (!owners.has(folded)) owners.set(folded, new Set());
    owners.get(folded).add(tool.slug);
  }
}
for (const key of [record.slug, record.name].concat(record.aliases || [])) {
  assert.deepEqual(Array.from(owners.get(String(key).toLowerCase())), [slug], 'catalog key is unique: ' + key);
}

// ---- Replay every catalog test case against the core.
const kinds = (kind) => record.testCases.filter((testCase) => testCase.kind === kind).length;
assert.equal(kinds('golden'), 4, 'four golden cases');
assert.equal(kinds('boundary'), 5, 'five boundary cases');
assert.equal(kinds('validation'), 8, 'eight validation cases');
let replayed = 0;
for (const testCase of record.testCases) {
  if (testCase.kind === 'validation') {
    let thrown = null;
    try {
      evaluate(testCase.input.code);
    } catch (error) {
      thrown = error.message;
    }
    assert.equal(thrown, testCase.expectedError, testCase.name + ' refusal message');
    replayed += 1;
    continue;
  }
  const result = evaluate(testCase.input.code);
  const expected = testCase.expected;
  assert.equal(result.matches ? 'valid' : 'mismatch', expected.status, testCase.name + ' status');
  for (const key of Object.keys(expected)) {
    if (key === 'status') continue;
    assert.equal(result[key], expected[key], testCase.name + ' ' + key);
  }
  replayed += 1;
}

// ---- Page contract: shared assets, labelled control, live status, no
// storage, network or dynamic evaluation, ASCII source, no foreign assets.
const markupIds = [...html.matchAll(/\sid="([^"]+)"/g)].map((match) => match[1]);
assert.equal(new Set(markupIds).size, markupIds.length, 'no duplicate element ids');
const requestedIds = [...html.matchAll(/getElementById\("([^"]+)"\)/g)].map((match) => match[1]);
assert.ok(requestedIds.length >= 6, 'the page looks up its controls');
for (const id of requestedIds) assert.ok(markupIds.includes(id), 'script looks up a missing element id: ' + id);
assert.ok(/<label for="code">/.test(html), 'the code control has a label');
assert.ok(/aria-describedby="code-hint"/.test(html), 'the hint is associated');
assert.ok(/aria-live="polite"/.test(html), 'the verdict is announced');
assert.ok(/role="alert"/.test(html), 'errors are announced');
assert.ok(/\/assets\/style\.css/.test(html), 'shared stylesheet');
assert.ok(/\/assets\/theme-init\.js/.test(html) && /\/assets\/app\.js/.test(html), 'shared scripts');
assert.ok(/<main>/.test(html) && /<h1>/.test(html), 'landmark and heading');
assert.ok(/min-height: 48px/.test(html), 'the input is a comfortable target');
assert.ok(/focus-visible/.test(html), 'keyboard focus is visible');
assert.ok(/@media \(max-width: 460px\)/.test(html), 'the layout collapses on narrow screens');
assert.ok(/overflow-wrap: anywhere/.test(html), 'long values wrap');
assert.ok(!/fetch\s*\(|XMLHttpRequest|localStorage|sessionStorage|indexedDB|sendBeacon|new Function|eval\s*\(/.test(html),
  'no network, storage or dynamic evaluation');
assert.ok(!/https?:\/\//.test(html), 'no external URLs');
assert.ok(!/<img\b|<iframe\b|@import|<link[^>]+href="(?!\/assets\/style\.css)/.test(html), 'no foreign assets');
assert.ok(!/[^\x00-\x7F]/.test(html), 'the page source stays ASCII');
assert.ok(!/\son[a-z]+="/i.test(html), 'no inline event handlers');

console.log('container & IMO number validator: ' + walked + ' walked container bodies, ' + imoWalked
  + ' walked IMO bodies, refusals and ' + replayed + ' catalog cases replayed, page contract passes');
