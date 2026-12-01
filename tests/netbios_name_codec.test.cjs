/* Regression checks for the NetBIOS Name Codec: published first-level encoding
   vectors, the nibble mapping over all 256 byte values, padding, case, scope,
   the catalog cases, page contract and catalog integrity. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'netbios-name-codec';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* nbn-core:start */';
const endMarker = '/* nbn-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const coreSource = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\.|localStorage|fetch\(|XMLHttpRequest/.test(coreSource),
  'the core stays free of DOM, storage and network access');
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(coreSource + '\nmodule.exports = NetbiosNameCore;', sandbox);
const C = sandbox.module.exports;

const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record missing');
assert.equal(record.name, 'NetBIOS Name Codec');
assert.equal(record.category, 'IT & Networking');
assert.equal(record.subcategory, 'Conversion');
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.equal(record.reviewedAt, null);
assert.equal(record.listed, true);
assert.ok(record.tags.includes('netbios') && record.tags.includes('nbns'), 'tags name the domain');
assert.ok(record.aliases.length >= 8, 'aliases cover the search spellings');
assert.ok(record.method.length > 1200, 'method records the encoding rule');
assert.ok(typeof record.guidance === 'string' && record.guidance.length > 60, 'guidance states the limits');
assert.equal(record.sources.length, 4, 'four sources');
for (const source of record.sources) {
  assert.match(source.url, /^https:\/\//, 'source has an https URL');
  assert.ok(source.title.length > 80, 'source title is specific');
}
assert.ok(record.sources.some((source) => source.url.includes('rfc1001.txt')), 'RFC 1001 is cited');
assert.ok(record.sources.some((source) => source.url.includes('rfc1002.txt')), 'RFC 1002 is cited');
assert.ok(record.sources.some((source) => source.url.includes('ms-nbte')), 'the Microsoft suffix table is cited');

assert.equal(catalog.tools.length, 2608, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2347, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'IT & Networking').length, 61, 'IT & Networking count');

// The slug, name and aliases must not be shared with another record.
for (const tool of catalog.tools) {
  if (tool.slug === slug) continue;
  const others = [tool.slug, tool.name, ...(tool.aliases || []), ...(tool.tags || [])].map((value) => value.toLowerCase());
  for (const value of [record.name, ...record.aliases]) {
    assert.ok(!others.includes(value.toLowerCase()), `"${value}" collides with ${tool.slug}`);
  }
}

const failure = (input) => {
  try {
    C.calculate(input);
  } catch (error) {
    return error.message;
  }
  return null;
};

const kinds = { golden: 0, boundary: 0, validation: 0 };
for (const testCase of record.testCases) {
  kinds[testCase.kind] = (kinds[testCase.kind] || 0) + 1;
  if (testCase.kind === 'validation') {
    const message = failure(testCase.input);
    assert.ok(message, `${testCase.name}: expected a refusal`);
    assert.ok(message.includes(testCase.expectedError),
      `${testCase.name}: "${message}" does not mention "${testCase.expectedError}"`);
    continue;
  }
  const result = C.calculate(testCase.input);
  for (const [key, expected] of Object.entries(testCase.expected)) {
    assert.equal(result[key], expected, `${testCase.name}: ${key}`);
  }
  assert.equal(result.rows.length, 5, `${testCase.name}: five result rows`);
}
assert.equal(kinds.golden, 7, 'seven golden cases');
assert.equal(kinds.boundary, 4, 'four boundary cases');
assert.equal(kinds.validation, 10, 'ten validation cases');
assert.equal(record.testCases.length, 21, 'twenty-one catalog cases');

// ---- Published vectors: RFC 1002 section 4.1 and the corrected RFC 1001 example ----
assert.equal(C.encodeBytes(Buffer.from('FRED' + ' '.repeat(12), 'ascii')),
  'EGFCEFEECACACACACACACACACACACACA', 'the RFC 1002 FRED example');
assert.equal(C.encodeBytes(Buffer.from('The NetBIOS name', 'ascii')),
  'FEGIGFCAEOGFHEECEJEPFDCAGOGBGNGF', 'the corrected RFC 1001 first level encoding example');
assert.equal(C.calculate({ direction: 'encode', name: 'FRED', suffix: '00' }).label,
  'EGFCEFEECACACACACACACACACACACAAA', 'FRED padded to 15 bytes plus the 0x00 suffix');
assert.equal(C.calculate({ direction: 'encode', name: 'WORKGROUP', suffix: '1D' }).label,
  'FHEPFCELEHFCEPFFFACACACACACACABN', 'the observed WORKGROUP master browser query label');

// ---- The nibble mapping holds for every byte value ----
for (let byte = 0; byte < 256; byte += 1) {
  const bytes = new Array(16).fill(0x20);
  bytes[0] = byte;
  const label = C.encodeBytes(bytes);
  assert.equal(label.length, 32, 'the label is always 32 characters');
  assert.match(label, /^[A-P]{32}$/, 'the label uses only A to P');
  assert.equal(label.slice(0, 2),
    String.fromCharCode(0x41 + (byte >> 4)) + String.fromCharCode(0x41 + (byte & 0x0F)),
    `byte ${byte} maps to its two nibbles`);
  assert.equal(C.decodeBytes(label)[0], byte, `byte ${byte} round-trips`);
}

// ---- Padding, case and scope ----
for (let length = 1; length <= 15; length += 1) {
  const name = 'N'.repeat(length);
  const result = C.calculate({ direction: 'encode', name, suffix: '20' });
  assert.equal(result.paddedName.length, 15, `a ${length}-character name pads to 15 bytes`);
  assert.equal(result.paddedName.slice(length), ' '.repeat(15 - length), 'padding is spaces');
  assert.equal(result.label.length, 32, 'the padded label is 32 characters');
  assert.equal(result.label.slice(length * 2, 30), 'CA'.repeat(15 - length), 'padding encodes as CA pairs');
  const back = C.calculate({ direction: 'decode', encoded: result.label });
  assert.equal(back.name, name, 'a padded name decodes back');
  assert.equal(back.suffixHex, '0x20', 'the suffix byte decodes back');
}

const lower = C.calculate({ direction: 'encode', name: 'server01', suffix: '20' });
const upper = C.calculate({ direction: 'encode', name: 'SERVER01', suffix: '20' });
assert.equal(lower.label, upper.label, 'names upper-case by default, as Windows registers them');
assert.equal(lower.warnings.length, 0, 'no warning once the name is upper-cased');
const kept = C.calculate({ direction: 'encode', name: 'server01', suffix: '20', preserveCase: true });
assert.notEqual(kept.label, upper.label, 'preserving case changes the label');
assert.equal(kept.warnings.length, 1, 'preserving lower case raises a warning');
assert.equal(C.calculate({ direction: 'decode', encoded: upper.label }).name, 'SERVER01', 'the label decodes to the upper-case name');
assert.equal(C.calculate({ direction: 'decode', encoded: kept.label }).name, 'server01', 'the preserved label decodes to lower case');

const scoped = C.calculate({ direction: 'encode', name: 'CONTOSO', suffix: '1C', scope: 'CORP.EXAMPLE.COM' });
assert.equal(scoped.levelOne, scoped.label + '.CORP.EXAMPLE.COM', 'the scope follows the label after a dot');
assert.equal(scoped.label.length, 32, 'the label excludes the scope');
assert.equal(C.calculate({ direction: 'decode', encoded: scoped.levelOne }).scope, 'CORP.EXAMPLE.COM', 'the scope decodes back');

// ---- Refusals that keep malformed input out ----
assert.match(failure({ direction: 'decode', encoded: 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA' }), /printable ASCII/);
assert.match(failure({ direction: 'encode', name: 'PC', suffix: '00', scope: 'a..b' }), /scope/);
assert.match(failure({ direction: 'encode', name: 'PC', suffix: '0' }), /two hex digits/);
assert.match(failure({ direction: 'decode', encoded: 'FHEPFCELEHFCEPFFFACACACACACACABN.BAD SCOPE' }), /scope/);
assert.match(failure({ direction: 'encode', name: 'PC', suffix: '00', scope: 'x'.repeat(300) }), /scope/);

// ---- Page contract ----
assert.match(html, /<label class="f" for="nb-name"/);
assert.match(html, /<label class="f" for="nb-label"/);
assert.match(html, /<select class="num" id="nb-suffix"/);
assert.match(html, /aria-pressed="true"/);
assert.match(html, /aria-live="polite"/);
assert.match(html, /min-height:46px/);
assert.match(html, /@media \(max-width:560px\)/);
assert.ok(!/on(?:click|input|change|submit)\s*=/.test(html), 'no inline event handlers');
assert.ok(!/<script[^>]+src=["'][^"']*(?:cdn|googleapis|unpkg)/i.test(html), 'no CDN script');
const inline = html.slice(html.indexOf(startMarker));
assert.ok(!/fetch\(|XMLHttpRequest/.test(inline), 'the page script makes no network calls');

console.log('netbios name codec: 21 catalog cases, 7 golden, 4 boundary, 10 refusals, published vectors, 256-byte mapping and page contract pass');
