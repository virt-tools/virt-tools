/* HTTP Link header parsing: the RFC 8288 grammar and parameter rules, the
   RFC 3986 Section 5.4 resolution table as an independent oracle, a generated
   sweep of well-formed headers, the catalog replay and the page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'http-link-header-parser';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* link-header-core:start */';
const endMarker = '/* link-header-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(core), 'the core stays free of DOM access');
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = LinkHeaderCore;', sandbox);
const C = sandbox.module.exports;

const plain = (value) => JSON.parse(JSON.stringify(value));
const failure = (headers, base) => {
  try { C.decode(headers, base || ''); } catch (error) { return error.message; }
  return null;
};
const summary = (input) => {
  const result = plain(C.decode(input.headers, input.base || ''));
  return {
    values: result.values,
    relationCount: result.relationCount,
    relations: result.relations,
    targets: result.links.map((link) => (link.resolved === null ? link.target : link.resolved)),
    types: result.links.map((link) => link.type),
    titles: result.links.map((link) => (link.titleStar !== null ? link.titleStar : link.title)),
    warnings: result.warnings.length,
  };
};

// ---- RFC 3986 Section 5.4, verbatim: the normative resolution examples.
const RFC_BASE = 'http://a/b/c/d;p?q';
const RFC_EXAMPLES = [
  ['g:h', 'g:h'], ['g', 'http://a/b/c/g'], ['./g', 'http://a/b/c/g'], ['g/', 'http://a/b/c/g/'],
  ['/g', 'http://a/g'], ['//g', 'http://g'], ['?y', 'http://a/b/c/d;p?y'], ['g?y', 'http://a/b/c/g?y'],
  ['#s', 'http://a/b/c/d;p?q#s'], ['g#s', 'http://a/b/c/g#s'], ['g?y#s', 'http://a/b/c/g?y#s'],
  [';x', 'http://a/b/c/;x'], ['g;x', 'http://a/b/c/g;x'], ['g;x?y#s', 'http://a/b/c/g;x?y#s'],
  ['', 'http://a/b/c/d;p?q'], ['.', 'http://a/b/c/'], ['./', 'http://a/b/c/'], ['..', 'http://a/b/'],
  ['../', 'http://a/b/'], ['../g', 'http://a/b/g'], ['../..', 'http://a/'], ['../../', 'http://a/'],
  ['../../g', 'http://a/g'], ['../../../g', 'http://a/g'], ['../../../../g', 'http://a/g'],
  ['/./g', 'http://a/g'], ['/../g', 'http://a/g'], ['g.', 'http://a/b/c/g.'], ['.g', 'http://a/b/c/.g'],
  ['g..', 'http://a/b/c/g..'], ['..g', 'http://a/b/c/..g'], ['./../g', 'http://a/b/g'],
  ['./g/.', 'http://a/b/c/g/'], ['g/./h', 'http://a/b/c/g/h'], ['g/../h', 'http://a/b/c/h'],
  ['g;x=1/./y', 'http://a/b/c/g;x=1/y'], ['g;x=1/../y', 'http://a/b/c/y'],
  ['g?y/./x', 'http://a/b/c/g?y/./x'], ['g?y/../x', 'http://a/b/c/g?y/../x'],
  ['g#s/./x', 'http://a/b/c/g#s/./x'], ['g#s/../x', 'http://a/b/c/g#s/../x'],
  ['http:g', 'http:g'],
];
for (const [reference, expected] of RFC_EXAMPLES) {
  assert.equal(C.resolve(RFC_BASE, reference), expected, 'RFC 3986 Section 5.4: ' + JSON.stringify(reference));
}

// ---- A generated sweep: build links, serialise them, demand them back intact.
let seed = 20261203;
const random = () => {
  seed = (seed * 1103515245 + 12345) % 2147483648;
  return seed / 2147483648;
};
const pick = (list) => list[Math.floor(random() * list.length)];
const maybe = (chance, make) => (random() < chance ? make() : null);
const spaces = () => pick(['', ' ', '  ', '\t']);
const quote = (value) => '"' + String(value).replace(/\\/g, '\\\\').replace(/"/g, '\\"') + '"';
const TITLES = ['plain title', 'a, b', 'semi;colon', 'quote " inside', 'back\\slash', 'Gruesse', 'Gr\u00fc\u00dfe', 'x'];
const RELATIONS = ['next', 'prev', 'first', 'last', 'alternate', 'canonical', 'self', 'https://example.com/rels/x'];
const HREFLANGS = ['en', 'de', 'de-AT', 'en-GB'];
const PARAM_NAMES = ['crossorigin', 'custom', 'example', 'x-flag'];

let sweptLinks = 0;
for (let round = 0; round < 240; round += 1) {
  const relCount = 1 + Math.floor(random() * 3);
  const rels = [];
  while (rels.length < relCount) {
    const candidate = pick(RELATIONS);
    if (!rels.includes(candidate)) rels.push(candidate);
  }
  const target = '/items/' + Math.floor(random() * 20) + '?page=' + Math.floor(random() * 90);
  const type = maybe(0.5, () => pick(['application/json', 'text/html', 'text/csv']));
  const media = maybe(0.25, () => pick(['screen', 'print', 'screen and (min-width: 40em)']));
  const title = maybe(0.5, () => pick(TITLES));
  const hreflangs = [];
  const languageCount = Math.floor(random() * 3);
  while (hreflangs.length < languageCount) {
    const candidate = pick(HREFLANGS);
    if (!hreflangs.includes(candidate)) hreflangs.push(candidate);
  }
  const extensions = [];
  const extensionCount = Math.floor(random() * 3);
  while (extensions.length < extensionCount) {
    const name = pick(PARAM_NAMES);
    if (extensions.some((item) => item.name === name)) continue;
    extensions.push({ name, value: random() < 0.5 ? 'v' + Math.floor(random() * 9) : pick(TITLES) });
  }
  const anchor = maybe(0.3, () => pick(['#section', '#a-b', '/other']));

  let header = '<' + target + '>' + spaces() + ';' + spaces() + 'rel=' + quote(rels.join(' '));
  if (type !== null) header += spaces() + ';' + spaces() + 'type=' + quote(type);
  if (media !== null) header += spaces() + ';' + spaces() + 'media=' + quote(media);
  if (title !== null) header += spaces() + ';' + spaces() + 'title=' + quote(title);
  for (const language of hreflangs) header += spaces() + ';' + spaces() + 'hreflang=' + language;
  for (const extension of extensions) header += spaces() + ';' + spaces() + extension.name + spaces() + '=' + spaces() + quote(extension.value);
  if (anchor !== null) header += spaces() + ';' + spaces() + 'anchor=' + quote(anchor);

  const parsed = plain(C.decode(header, ''));
  assert.equal(parsed.values, 1, 'one link-value in round ' + round);
  assert.equal(parsed.relationCount, rels.length, 'relation count in round ' + round);
  const link = parsed.links[0];
  assert.equal(link.target, target, 'target in round ' + round);
  assert.deepEqual(link.rels, rels, 'relations in round ' + round);
  assert.equal(link.type, type, 'type in round ' + round);
  assert.equal(link.media, media, 'media in round ' + round);
  assert.equal(link.title, title, 'title in round ' + round);
  assert.deepEqual(link.hreflang, hreflangs, 'hreflang in round ' + round);
  assert.deepEqual(link.extensions, extensions, 'extensions in round ' + round);
  assert.equal(link.anchor, anchor, 'anchor in round ' + round);
  assert.deepEqual(parsed.warnings, [], 'no warnings in round ' + round);
  sweptLinks += 1;
}

// ---- Random junk must fail with an Error, never another exception type.
for (let round = 0; round < 120; round += 1) {
  let junk = '';
  const length = Math.floor(random() * 40);
  for (let at = 0; at < length; at += 1) {
    junk += pick(['<', '>', ';', ',', '=', '"', '\\', ' ', 'rel', 'next', 'a', ':', '/', '?', '#']);
  }
  try {
    C.decode(junk, '');
  } catch (error) {
    assert.ok(typeof error.message === 'string' && error.message.length > 0, 'junk input throws an Error');
  }
}

// ---- The catalog record and its cases.
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record exists');
assert.equal(record.category, 'Developer');
assert.equal(record.subcategory, 'Analysis & validation');
assert.equal(record.listed, true);
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.ok((record.sources || []).length >= 1, 'published sources are cited');
for (const source of record.sources) {
  assert.match(source.url, /^https:\/\/www\.rfc-editor\.org\/rfc\/rfc(?:8288|3986)\.html$/, 'source URL is one of the two RFCs');
}
const golden = record.testCases.filter((item) => item.kind === 'golden');
const validation = record.testCases.filter((item) => item.kind === 'validation');
assert.ok(golden.length >= 10, 'golden cases');
assert.ok(validation.length >= 10, 'validation cases');
for (const testCase of golden) {
  assert.deepEqual(summary(testCase.input), testCase.expected, testCase.name);
}
for (const testCase of validation) {
  assert.equal(failure(testCase.input.headers, testCase.input.base), testCase.expectedError, testCase.name);
}
assert.ok(!/[\s\S]*(?:bearer|token=|password)/i.test(JSON.stringify(record.testCases)), 'no credentials in the cases');

// ---- Slug, name and aliases must not collide with any other record.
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
assert.equal(new Set(record.aliases).size, record.aliases.length, 'aliases are internally unique');
assert.equal(new Set(record.tags).size, record.tags.length, 'tags are internally unique');
for (const tag of ['developer', 'http', 'link-header', 'pagination']) {
  assert.ok(record.tags.includes(tag), 'new tag present: ' + tag);
}
assert.equal(catalog.tools.length, 2882, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2621, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Developer').length, 72, 'Developer count');

// ---- Page contract: shared assets, labelled controls, no storage or network.
const markupIds = [...html.matchAll(/\sid="([^"]+)"/g)].map((match) => match[1]);
assert.equal(new Set(markupIds).size, markupIds.length, 'no duplicate element ids');
const requestedIds = [...html.matchAll(/getElementById\("([^"]+)"\)/g)].map((match) => match[1]);
assert.ok(requestedIds.length >= 8, 'the page looks up its controls');
for (const id of requestedIds) assert.ok(markupIds.includes(id), 'script looks up a missing element id: ' + id);
assert.ok(/<label class="f" for="headers">/.test(html), 'the header field has a label');
assert.ok(/<label class="f" for="base">/.test(html), 'the base field has a label');
assert.ok(/<textarea id="headers"/.test(html), 'the header is pasted into a textarea');
assert.equal((html.match(/<textarea/g) || []).length, 1, 'one textarea');
assert.ok(/aria-live="polite"/.test(html), 'results are announced');
assert.ok(/role="alert"/.test(html), 'errors are announced');
assert.ok(/aria-labelledby="rows-title"/.test(html) && /head\.scope = "row"/.test(html), 'the table is described');
assert.ok(/id="reset"/.test(html) && /type="button"/.test(html), 'the reset control is a plain button');
assert.ok(/data-label/.test(html) && /td::before/.test(html), 'stacked cells keep their column name');
assert.ok(/\.rows\[hidden\]\{display:none\}/.test(html), 'the display:table rule cannot defeat the hidden attribute');
assert.ok(/\/assets\/style\.css/.test(html), 'shared stylesheet');
assert.ok(/\/assets\/theme-init\.js/.test(html) && /\/assets\/app\.js/.test(html), 'shared scripts');
assert.ok(/<main>/.test(html) && /<h1>/.test(html), 'landmark and heading');
assert.ok(/min-height:44px/.test(html), 'controls keep a touch-sized target');
assert.ok(/focus-visible/.test(html), 'keyboard focus is visible');
assert.ok(/on-accent/.test(html), 'the primary button uses the on-accent token');
assert.ok(/pre-wrap/.test(html), 'the pasted header wraps instead of clipping');
assert.ok(!/fetch\s*\(|XMLHttpRequest|localStorage|sessionStorage|indexedDB|sendBeacon|new Function|eval\s*\(/.test(html),
  'no network, storage or dynamic evaluation');
assert.ok(!/innerHTML|outerHTML|insertAdjacentHTML/.test(html), 'no raw HTML sinks');
assert.ok(!/<img\b|<iframe\b|@import/.test(html), 'no foreign assets');
assert.ok(!/All tools/.test(html), 'the shell owns the back link, the page adds none');
assert.ok(!/[^\x00-\x7F]/.test(html), 'the page source stays ASCII');
const assets = [...html.matchAll(/<(?:script|link)\b[^>]*\b(?:src|href)="([^"]+)"/g)].map((match) => match[1]);
assert.ok(assets.length >= 3, 'the page loads its shared assets');
for (const asset of assets) assert.ok(asset.startsWith('/assets/'), 'only local assets are loaded: ' + asset);

console.log('HTTP Link header parser: ' + golden.length + ' golden and ' + validation.length
  + ' validation catalog cases, ' + RFC_EXAMPLES.length + ' RFC 3986 resolution examples and '
  + sweptLinks + ' generated link-values pass');
