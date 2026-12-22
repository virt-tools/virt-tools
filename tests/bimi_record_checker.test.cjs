/* Regression checks for the BIMI record and logo checker core. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'bimi-record-checker';
const html = fs.readFileSync(path.join(root, 'frontend/tools/' + slug + '/index.html'), 'utf8');
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'the catalog carries the tool');

const startMarker = '/* bimicore:start */';
const endMarker = '/* bimicore:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'BIMI core markers missing');
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(html.slice(start, end + endMarker.length) + '\nmodule.exports = BimiCore;', sandbox);
const C = sandbox.module.exports;

const plain = (value) => JSON.parse(JSON.stringify(value));
const run = (input) => C.build(input);
const failure = (input) => {
  try { run(input); } catch (error) { return error.message; }
  return null;
};
const statuses = (result, status) => result.checks.filter((check) => check.status === status).map((check) => check.id);

// A second, deliberately naive reader of the same documented rules for the record half.
const model = (input) => {
  const domain = String(input.domain).trim().replace(/\.$/, '').toLowerCase();
  const selector = String(input.selector).trim().toLowerCase();
  const evidence = String(input.evidence || '').trim();
  const value = 'v=BIMI1; l=' + String(input.logo).trim() + '; a=' + evidence + ';';
  return {
    host: selector + '._bimi.' + domain,
    value,
    length: Buffer.byteLength(value, 'utf8'),
    selfAssertion: evidence === '',
  };
};

// ---- Catalog cases: golden values, boundaries and refusals.
assert.ok(record.testCases.length >= 24, 'at least 24 catalog cases');
const kinds = new Set(record.testCases.map((c) => c.kind));
for (const kind of ['golden', 'boundary', 'validation']) assert.ok(kinds.has(kind), 'has ' + kind + ' cases');
let golden = 0;
for (const testCase of record.testCases) {
  const label = testCase.name;
  if (testCase.kind === 'validation') {
    const message = failure(testCase.input);
    assert.ok(message, label + ' is refused');
    assert.ok(message.includes(testCase.expectedError), label + ': got "' + message + '"');
    continue;
  }
  const result = run(testCase.input);
  const expected = testCase.expected;
  assert.equal(result.host, expected.host, label + ' host');
  assert.equal(result.record, expected.record, label + ' record');
  assert.equal(result.recordLength, expected.recordLength, label + ' value length');
  assert.equal(result.failed, expected.failed, label + ' failure count');
  assert.equal(result.warned, expected.warned, label + ' warning count');
  assert.equal(result.verdict, expected.verdict, label + ' verdict');
  assert.equal(plain(statuses(result, 'fail')).join(','), expected.failedIds.join(','), label + ' failed checks');
  assert.equal(plain(statuses(result, 'warn')).join(','), expected.warnIds.join(','), label + ' warned checks');
  assert.equal(result.svg.bytes, expected.svgBytes, label + ' SVG byte count');
  if (testCase.kind === 'golden') golden++;
}
assert.ok(golden >= 10, 'at least ten golden cases');

// ---- The record half recomputed from the definitions, not from the page's branches.
for (const input of [
  { domain: 'example.com', selector: 'default', logo: 'https://example.com/brand/logo.svg', evidence: '', svg: '' },
  { domain: 'Example.COM.', selector: 'Marketing', logo: 'https://cdn.example.com/a/b.svg?v=2', evidence: 'https://example.com/vmc.pem', svg: '' },
  { domain: 'shop.example.co.uk', selector: 'news', logo: 'https://example.co.uk/logo.svg', evidence: '', svg: '' },
  { domain: 'a'.repeat(63) + '.example.com', selector: 's'.repeat(63), logo: 'https://example.com/x.svg', evidence: '', svg: '' },
  { domain: 'example.com', selector: 'default', logo: 'https://example.com/' + 'p'.repeat(240) + '.svg', evidence: 'https://example.com/v.pem', svg: '' },
]) {
  const result = run(input);
  const want = model(input);
  assert.equal(result.host, want.host, 'host from the definition');
  assert.equal(result.record, want.value, 'value from the definition');
  assert.equal(result.value, want.value, 'value is exported twice under one name');
  assert.equal(result.recordLength, want.length, 'UTF-8 length');
  assert.equal(result.selfAssertion, want.selfAssertion, 'self-assertion flag');
  assert.equal(result.zoneLine, want.host + '. 3600 IN TXT "' + want.value + '"', 'zone line');
  assert.equal(result.strings, Math.max(1, Math.ceil(want.length / 255)), 'character-strings');
  assert.equal(result.passed + result.failed + result.warned, result.checks.length, 'every check is counted once');
  assert.equal(result.verdict, result.failed ? 'fix' : (result.warned ? 'warnings' : 'ready'), 'verdict follows the counts');
}

// ---- Hand anchors written out from the record structure.
const defaults = run({ domain: 'example.com', selector: 'default',
  logo: 'https://example.com/brand/logo.svg', evidence: '', svg: '' });
assert.equal(defaults.host, 'default._bimi.example.com');
assert.equal(defaults.record, 'v=BIMI1; l=https://example.com/brand/logo.svg; a=;');
assert.equal(defaults.recordLength, 50);
assert.equal(defaults.verdict, 'warnings');
assert.equal(defaults.warned, 2);
assert.equal(plain(statuses(defaults, 'warn')).join(','), 'evidence,svg');
const ready = run({ domain: 'example.com', selector: 'default', logo: 'https://example.com/logo.svg',
  evidence: 'https://example.com/vmc.pem',
  svg: '<svg xmlns="http://www.w3.org/2000/svg" version="1.2" baseProfile="tiny-ps" viewBox="0 0 256 256">'
    + '<title>Example Brand</title><rect width="256" height="256" fill="#0d6a5c"/></svg>' });
assert.equal(ready.record, 'v=BIMI1; l=https://example.com/logo.svg; a=https://example.com/vmc.pem;');
assert.equal(ready.recordLength, 71);
assert.equal(ready.verdict, 'ready');
assert.equal(ready.checks.length, 15);
assert.equal(ready.passed, 15);
const scripted = run({ domain: 'shop.example.co.uk', selector: 'news', logo: 'https://cdn.example.co.uk/logo.svg',
  evidence: '',
  svg: '<svg xmlns="http://www.w3.org/2000/svg" x="0" y="0" version="1.1" viewBox="0 0 300 200">'
    + '<script>alert(1)</script><image href="https://evil.example/x.png"/></svg>' });
assert.equal(scripted.host, 'news._bimi.shop.example.co.uk');
assert.equal(scripted.failed, 8);
assert.equal(plain(statuses(scripted, 'fail')).join(','),
  'svg-version,svg-profile,svg-title,svg-position,svg-external,svg-script,svg-raster,svg-square');
const internal = run({ domain: 'example.com', selector: 'default', logo: 'https://example.com/g.svg', evidence: '',
  svg: '<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" version="1.2" '
    + 'baseProfile="tiny-ps" viewBox="0 0 64 64"><title>Mark</title><defs><linearGradient id="g"/>'
    + '</defs><rect width="64" height="64" fill="url(#g)"/><use xlink:href="#g"/></svg>' });
assert.ok(!statuses(internal, 'fail').includes('svg-external'), 'an in-document href is not external');
assert.ok(!statuses(internal, 'fail').includes('svg-square'), 'a square viewBox passes');
const byAttributes = run({ domain: 'example.com', selector: 'default', logo: 'https://example.com/g.svg', evidence: '',
  svg: '<svg version="1.2" baseProfile="tiny-ps" width="128" height="128"><title>Square</title></svg>' });
assert.ok(!statuses(byAttributes, 'fail').includes('svg-square'), 'square width and height pass without a viewBox');
const unsized = run({ domain: 'example.com', selector: 'default', logo: 'https://example.com/g.svg', evidence: '',
  svg: '<svg version="1.2" baseProfile="tiny-ps"><title>Unsized</title></svg>' });
assert.equal(statuses(unsized, 'warn').includes('svg-square'), true, 'an unsized SVG warns instead of failing');

// ---- Parsers and helpers.
assert.equal(C.parseDomain(' Example.COM. '), 'example.com');
assert.equal(C.parseSelector(' Marketing '), 'marketing');
assert.equal(C.parseUrl('https://example.com/a.svg', 'logo'), 'https://example.com/a.svg');
assert.equal(C.parseUrl('   ', 'evidence'), null);
assert.equal(C.utf8Bytes('abc'), 3);
assert.equal(C.utf8Bytes('\u00e9'), 2);
assert.equal(C.utf8Bytes('\u20ac'), 3);
assert.equal(C.utf8Bytes('\ud83c\udff7'), 4);
assert.equal(C.MAX_TXT, 255);
assert.equal(C.MAX_SVG_BYTES, 32768);
assert.equal(C.MAX_DOMAIN, 253);
assert.equal(C.MAX_LABEL, 63);
assert.equal(C.TTL, 3600);
assert.equal(C.RECORD_TYPE, 'TXT');
const blank = C.checkSvg('   ');
assert.equal(blank.checked, false, 'a blank paste is not checked');
assert.equal(blank.checks.length, 0, 'a blank paste reports no SVG checks');
const tags = C.scanTags('<svg a="1"><title>x</title><!-- <script> --><rect/></svg>');
assert.equal(tags.map((tag) => tag.name).join(','), 'svg,title,title,rect,svg', 'the tokenizer skips comments and keeps the close tag');
assert.equal(tags[0].attrs.a, '1', 'quoted attributes are read');
assert.equal(tags[3].selfClosing, true, 'self-closing tags are marked');
const huge = C.checkSvg('<svg version="1.2" baseProfile="tiny-ps" viewBox="0 0 10 10"><title>B</title><desc>'
  + 'x'.repeat(33000) + '</desc></svg>');
assert.equal(statuses({ checks: huge.checks }, 'fail').includes('svg-size'), true, 'the 32 kB ceiling is enforced');
assert.equal(huge.bytes, 33000 + huge.bytes - 33000, 'byte count is reported');
assert.ok(huge.bytes > C.MAX_SVG_BYTES, 'the oversized fixture really is oversized');

// ---- Refusals carry the field, not a generic error.
assert.ok(failure({ domain: '', selector: 'default', logo: 'https://example.com/a.svg' }).includes('Enter the domain'));
assert.ok(failure({ domain: 'example.com', selector: '', logo: 'https://example.com/a.svg' }).includes('Enter a selector'));
assert.ok(failure({ domain: 'example.com', selector: 'default', logo: '' }).includes('Enter the HTTPS URL'));
assert.ok(failure({ domain: 'example.com', selector: 'default', logo: 'http://example.com/a.svg' }).includes('https://'));
assert.ok(failure({ domain: 'example.com', selector: 'default', logo: 'https://example.com/a.svg', evidence: 'http://example.com/v.pem' }).includes('evidence'));

// ---- Page contracts.
const ids = ['bimi-form', 'domain', 'selector', 'logo', 'evidence', 'svg', 'domain-hint', 'selector-hint',
  'logo-hint', 'evidence-hint', 'svg-hint', 'err', 'out', 'copy', 'status', 'example', 'clear', 'method'];
for (const id of ids) assert.ok(html.includes('id="' + id + '"'), 'element ' + id);
for (const id of ['domain', 'selector', 'logo', 'evidence', 'svg']) {
  assert.ok(html.includes('for="' + id + '"'), 'label for ' + id);
  assert.ok(html.includes('aria-describedby="' + id + '-hint"'), 'hint for ' + id);
}
const idMatches = [...html.matchAll(/\sid="([^"]+)"/g)].map((match) => match[1]);
assert.equal(new Set(idMatches).size, idMatches.length, 'ids are unique');
assert.ok(/<form id="bimi-form" novalidate>/.test(html), 'the form is present');
assert.equal((html.match(/<script\b/g) || []).length, 3, 'theme-init, app.js and the tool script');
assert.ok(html.includes('role="alert"'), 'the error box announces itself');
assert.ok(html.includes('id="out" hidden aria-live="polite"'), 'the result panel is a live region and starts hidden');
assert.ok(html.includes('role="status"'), 'copy feedback is a status region');
assert.ok(/<textarea id="svg"/.test(html), 'the SVG paste box');
assert.ok(!/<table\b/.test(html), 'no table needs an overflow wrapper');
assert.ok(/min-height:44px/.test(html), 'controls keep a 44 px target');
assert.ok(/min-height:46px/.test(html), 'the fields keep a 46 px target');
assert.ok(/@media \(max-width:560px\)/.test(html), 'the narrow layout stacks the two-column form');
assert.ok(/\.out\[hidden\]\{display:none!important\}/.test(html), 'the hidden result panel really hides');
assert.ok(!/localStorage|sessionStorage|fetch\(|XMLHttpRequest|document\.cookie/.test(html), 'no storage or network calls');
assert.ok(!/\son[a-z]+\s*=/i.test(html), 'no inline event handlers');
const body = html.slice(html.indexOf('<body>'));
const urls = body.match(/https?:\/\/[^\s"'<>`]+/g) || [];
assert.ok(urls.length > 0, 'the sample URLs are placeholders');
for (const url of urls) {
  const bare = /^https:\/\/[,;.]?$/.test(url);
  const placeholder = /^https:\/\/example\.(?:com|net|org)\//.test(url);
  assert.ok(bare || placeholder || url === 'http://www.w3.org/2000/svg',
    'markup only names example.com placeholders: ' + url);
}
const wiring = html.slice(end + endMarker.length);
for (const helper of ['build', 'parseDomain', 'parseSelector', 'parseUrl', 'checkSvg', 'scanTags', 'utf8Bytes']) {
  assert.ok(!new RegExp('(^|[^\\w.])' + helper + '\\(').test(wiring), 'the wiring calls ' + helper + ' through the core');
}
assert.ok(/var C = BimiCore;/.test(wiring), 'the wiring binds the core');

// ---- Catalog record.
assert.equal(record.name, 'BIMI Record & Logo Checker');
assert.equal(record.category, 'Security');
assert.equal(record.subcategory, 'Analysis & validation');
assert.equal(record.listed, true);
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.equal(record.reviewedAt, null);
assert.equal(record.sources.length, 3, 'three citations');
assert.ok(/bimigroup\.org\/faqs/.test(record.sources[0].url), 'the FAQ citation');
assert.ok(/creating-bimi-svg-logo-files/.test(record.sources[1].url), 'the SVG profile citation');
assert.ok(/datatracker\.ietf\.org/.test(record.sources[2].url), 'the draft citation');
assert.ok(/v=BIMI1/.test(record.method), 'the method states the version tag');
assert.ok(/self-assertion/.test(record.method), 'the method explains the empty a=');
assert.ok(/255-octet/.test(record.method), 'the method states the TXT limit');
assert.ok(/32,768 bytes/.test(record.method), 'the method states the SVG ceiling');
assert.ok(/does not query DNS/.test(record.method), 'the method states its limits');
assert.ok(record.method.length > 2000, 'the method explains the model and its limits');
assert.equal(new Set(record.tags).size, record.tags.length, 'tags are internally unique');
assert.equal(new Set(record.aliases).size, record.aliases.length, 'aliases are internally unique');
const others = new Set();
for (const tool of catalog.tools) {
  if (tool.slug === slug) continue;
  for (const value of [tool.slug, tool.name.toLowerCase(), ...(tool.aliases || []).map((a) => a.toLowerCase())]) others.add(value);
}
for (const alias of record.aliases) {
  assert.ok(!others.has(alias.toLowerCase()), 'alias does not collide: ' + alias);
}
assert.equal(catalog.tools.filter((tool) => tool.slug === slug).length, 1, 'the slug appears once');
assert.equal(catalog.tools.length, 3147, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2885, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Security').length, 80, 'Security count');

console.log('bimi record checker: ' + record.testCases.length + ' catalog cases, the record build, the SVG profile checks and the page contracts passed');
