/* Regression checks for the BCP 47 language tag core, its catalog cases and the
   page's offline contract. The grandfathered list, the script names and the
   country names are published tables; the oracle below is an independent
   transcription of the RFC 5646 language tag ABNF, so the page has to agree
   with the grammar rather than with itself. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'bcp47-language-tag-parser';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const start = html.indexOf('/* bcp47-language-tag-core:start */');
const end = html.indexOf('/* bcp47-language-tag-core:end */');
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + '/* bcp47-language-tag-core:end */'.length);
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = Bcp47LanguageTagCore;', sandbox);
const C = sandbox.module.exports;

const plain = (value) => JSON.parse(JSON.stringify(value));
const run = (tag) => plain(C.solve({ tag }));
const failure = (tag) => {
  try {
    C.solve({ tag });
  } catch (error) {
    return error.message;
  }
  return null;
};

// ---- Published subtag tables: ISO 639, ISO 15924 and ISO 3166-1 spot checks.
assert.equal(C.LANG2.en, 'English');
assert.equal(C.LANG2.de, 'German');
assert.equal(C.LANG2.zh, 'Chinese');
assert.equal(C.LANG2.es, 'Spanish');
assert.equal(C.LANG3.haw, 'Hawaiian');
assert.equal(C.LANG3.deu, 'German');
assert.equal(C.BALIAS.ger, 'deu', 'German bibliographic code points at its terminology code');
assert.equal(C.BALIAS.fre, 'fra');
assert.equal(C.BALIAS.alb, 'sqi');
assert.equal(C.BALIAS.arm, 'hye');
assert.equal(C.SCRIPT.Latn, 'Latin');
assert.equal(C.SCRIPT.Cyrl, 'Cyrillic');
assert.equal(C.SCRIPT.Hant, 'Han (Traditional)');
assert.equal(C.SCRIPT.Hans, 'Han (Simplified)');
assert.equal(C.REGION.DE, 'Germany');
assert.equal(C.REGION.US, 'United States');
assert.equal(C.REGION.GB, 'United Kingdom');
assert.equal(C.REGION['419'], undefined, '419 is a UN M.49 code, not an ISO 3166-1 alpha-2 entry');

// ---- RFC 5646 section 2.2.8: the fixed grandfathered list, both groups.
const IRREGULAR = ['en-GB-oed', 'i-ami', 'i-bnn', 'i-default', 'i-enochian', 'i-hak', 'i-klingon', 'i-lux',
  'i-mingo', 'i-navajo', 'i-pwn', 'i-tao', 'i-tay', 'i-tsu', 'sgn-BE-FR', 'sgn-BE-NL', 'sgn-CH-DE'];
const REGULAR = ['art-lojban', 'cel-gaulish', 'no-bok', 'no-nyn', 'zh-guoyu', 'zh-hakka', 'zh-min', 'zh-min-nan', 'zh-xiang'];
assert.equal(Object.keys(C.GRANDFATHERED).length, IRREGULAR.length + REGULAR.length, 'all 26 grandfathered tags');
for (const tag of IRREGULAR.concat(REGULAR)) {
  const key = tag.toLowerCase();
  assert.ok(Object.prototype.hasOwnProperty.call(C.GRANDFATHERED, key), 'grandfathered key: ' + key);
  const result = run(key);
  assert.equal(result.kind, 'grandfathered', 'grandfathered kind: ' + key);
  assert.equal(result.canonical, tag, 'registered spelling: ' + key);
  assert.equal(result.rows.length, 1, 'a grandfathered tag is one row: ' + key);
}

// ---- The structure of the tag is reported subtag by subtag.
const zh = run('zh-hant-tw');
assert.equal(zh.canonical, 'zh-Hant-TW');
assert.equal(zh.kind, 'langtag');
assert.equal(zh.language, 'zh');
assert.equal(zh.script, 'Hant');
assert.equal(zh.region, 'TW');
assert.deepEqual(zh.extlangs, []);
assert.deepEqual(zh.variants, []);
assert.deepEqual(zh.warnings, []);
assert.equal(zh.summary, 'Chinese \u00b7 Han (Traditional) script \u00b7 Taiwan, Province of China');
assert.deepEqual(zh.rows.map((row) => [row.index, row.text, row.type, row.canonical]), [
  [1, 'zh', 'Language', 'zh'],
  [2, 'hant', 'Script', 'Hant'],
  [3, 'tw', 'Region', 'TW']
]);

const latin = run('SR-latn-rs');
assert.equal(latin.canonical, 'sr-Latn-RS');
assert.equal(latin.summary, 'Serbian \u00b7 Latin script \u00b7 Serbia');

const cantonese = run('zh-yue-Hant');
assert.deepEqual(cantonese.extlangs, ['yue']);
assert.deepEqual(cantonese.rows.map((row) => row.type), ['Language', 'Extended language', 'Script']);

const extension = run('en-Latn-GB-boont-r-extended-sequence-x-private');
assert.equal(extension.canonical, 'en-Latn-GB-boont-r-extended-sequence-x-private');
assert.deepEqual(extension.variants, ['boont']);
assert.deepEqual(extension.extensions, ['r']);
assert.deepEqual(extension.privateUse, ['private']);
assert.deepEqual(extension.warnings, [], 'the RFC section 2.2.6 example is well-formed');

const privateUse = run('x-acme-2026');
assert.equal(privateUse.kind, 'privateuse');
assert.equal(privateUse.canonical, 'x-acme-2026');
assert.deepEqual(privateUse.privateUse, ['acme', '2026']);
assert.equal(privateUse.language, null);

// ---- Case is normalised the way RFC 5646 section 2.1.1 recommends.
assert.equal(run('EN-us').canonical, 'en-US');
assert.equal(run('MN-cYrL-mn').canonical, 'mn-Cyrl-MN');
assert.equal(run('es-419').canonical, 'es-419');
assert.equal(run('en-US-u-ca-gregory').canonical, 'en-US-u-ca-gregory', 'extension subtags stay lowercase');
assert.equal(run('x-FR-CH').canonical, 'x-fr-ch', 'private use is lowercase even when it looks like a region');

// ---- Validity hints are warnings; they never stop a well-formed tag.
const repeatedVariant = run('de-DE-1901-1901');
assert.equal(repeatedVariant.canonical, 'de-DE-1901-1901');
assert.equal(repeatedVariant.warnings.length, 1);
assert.ok(repeatedVariant.warnings[0].includes('1901'));
const repeatedPrefix = run('en-a-bbb-a-ccc');
assert.equal(repeatedPrefix.warnings.length, 1);
assert.ok(repeatedPrefix.warnings[0].includes('a'));
const bibliographic = run('ger');
assert.equal(bibliographic.warnings.length, 1);
assert.ok(bibliographic.warnings[0].includes('deu'), 'the warning names the terminology code');
const privateLanguage = run('qaa');
assert.equal(privateLanguage.warnings.length, 1);
const privateScript = run('en-Qaaa');
assert.equal(privateScript.warnings.length, 1);
const privateRegion = run('en-QM');
assert.equal(privateRegion.warnings.length, 1, 'QM is reserved for private use');
const publicRegion = run('en-US');
assert.deepEqual(publicRegion.warnings, [], 'US is an assigned region');

// ---- Refusals, pinned by the page's own wording.
const refusals = [
  ['', C.MESSAGES.empty],
  ['en US', C.MESSAGES.space],
  ['en_US', 'Language tags use hyphens, not underscores: write en-US.'],
  ['en@US', C.MESSAGES.charset],
  ['en--US', C.MESSAGES.emptySubtag],
  ['-en', C.MESSAGES.emptySubtag],
  ['en-', C.MESSAGES.emptySubtag],
  ['abcdefghi', C.MESSAGES.longSubtag],
  ['a-value', C.MESSAGES.singletonStart],
  ['i-foo', C.MESSAGES.singletonStart],
  ['1en', C.MESSAGES.badLanguage],
  ['en-x', C.MESSAGES.privateAlone],
  ['x', C.MESSAGES.privateAlone],
  ['tlh-a-b-foo', C.MESSAGES.extensionEmpty],
  ['en-US-abc', C.MESSAGES.leftover],
  ['en-US-abcdefghi', C.MESSAGES.longSubtag]
];
for (const [tag, message] of refusals) {
  assert.equal(failure(tag), message, JSON.stringify(tag));
}

// ---- An independent oracle: the ABNF from RFC 5646 Figure 1, transcribed.
const ABNF = new RegExp('^(?:' + [
  '(?:[A-Za-z]{2,3}(?:-[A-Za-z]{3}(?:-[A-Za-z]{3}){0,2})?|[A-Za-z]{4}|[A-Za-z]{5,8})',
  '(?:-[A-Za-z]{4})?',
  '(?:-(?:[A-Za-z]{2}|[0-9]{3}))?',
  '(?:-(?:[A-Za-z0-9]{5,8}|[0-9][A-Za-z0-9]{3}))*',
  '(?:-[0-9A-WY-Za-wy-z](?:-[A-Za-z0-9]{2,8})+)*',
  '(?:-x(?:-[A-Za-z0-9]{1,8})+)?',
  '|x(?:-[A-Za-z0-9]{1,8})+',
  '|' + IRREGULAR.concat(REGULAR).join('|')
].join('') + ')$', 'i');
const grammarAccepts = (tag) => ABNF.test(tag);

const accepted = [
  'de', 'en-US', 'zh-Hant-TW', 'sr-Latn-RS', 'es-419', 'de-CH-1901', 'sl-rozaj-biske-1994',
  'en-Latn-GB-boont-r-extended-sequence-x-private', 'en-US-u-ca-gregory', 'zh-yue-Hant',
  'x-acme', 'x-a-b-c', 'i-klingon', 'en-GB-oed', 'haw-US', 'abcd', 'abcdefgh', 'qaa',
  'en-Qaaa', 'en-QM', 'en-a-bbb-a-ccc', 'de-DE-1901-1901', 'en-abc-def', 'en-1234', 'en-419',
  'mn-Cyrl-MN', 'EN-us', 'en-a-12', 'en-US-x-a-b'
];
for (const tag of accepted) {
  assert.equal(grammarAccepts(tag), true, 'the ABNF oracle accepts ' + tag);
  assert.equal(failure(tag), null, 'the page accepts ' + tag);
  const canonical = run(tag).canonical;
  assert.equal(run(canonical).canonical, canonical, 'normalising twice changes nothing: ' + tag);
  assert.equal(grammarAccepts(canonical), true, 'the normalised tag is still well-formed: ' + tag);
}

const rejected = ['', 'en US', 'en_US', 'en--US', '-en', 'en-', 'a-value', 'en-x', 'x', 'tlh-a-b-foo',
  'en-US-abc', 'abcdefghi', 'en-US-abcdefghi', 'en-a', 'en-a-b', 'i-foo', 'en-US-', '1en'];
for (const tag of rejected) {
  assert.equal(grammarAccepts(tag), false, 'the ABNF oracle rejects ' + tag);
  assert.notEqual(failure(tag), null, 'the page rejects ' + tag);
}

// ---- Catalog replay: every case in the shipped record.
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const entry = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(entry, 'catalog record missing');
assert.equal(entry.name, 'BCP 47 Language Tag Parser');
assert.equal(entry.category, 'Converters');
assert.equal(entry.subcategory, 'Conversion');
assert.equal(entry.risk, 'low');
assert.equal(entry.maturity, 'draft');
assert.equal(entry.listed, true);
assert.ok(entry.method.length > 700, 'the method explains the tag grammar, the case rules and the limits');
assert.ok(entry.sources.length >= 2, 'the published grammar and the code lists are cited');
for (const source of entry.sources) {
  assert.ok(/^https:\/\//.test(source.url), 'sources are https: ' + source.url);
}
assert.equal(entry.testCases.length, 10, 'all catalog cases shipped');
const kinds = (kind) => entry.testCases.filter((testCase) => testCase.kind === kind).length;
assert.equal(kinds('golden'), 5);
assert.equal(kinds('boundary'), 2);
assert.equal(kinds('validation'), 3);

for (const testCase of entry.testCases) {
  if (testCase.expectedError) {
    assert.equal(failure(testCase.input.tag), testCase.expectedError, testCase.name);
    continue;
  }
  const result = run(testCase.input.tag);
  for (const [key, expected] of Object.entries(testCase.expected)) {
    assert.deepEqual(result[key], expected, testCase.name + ' ' + key);
  }
}

// ---- The page stays offline and self-contained.
assert.ok(!/<script[^>]+src="https?:/.test(html), 'no remote scripts');
assert.ok(!/<link[^>]+href="https?:/.test(html), 'no remote stylesheets');
assert.ok(!/\bfetch\s*\(|XMLHttpRequest|localStorage|sessionStorage/.test(html), 'no network or storage calls');
assert.ok(!/\son(?:click|change|input|submit)=/i.test(html), 'no inline event handlers');
assert.ok(html.includes('value="zh-hant-tw"'), 'the page opens on a mixed-case example tag');

console.log('bcp47-language-tag-parser: all checks passed');
