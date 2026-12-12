/* Clear-Site-Data header builder: quoted directive lists, directive order,
   wildcard override, strict selection, warnings, catalog replay and the page
   contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'clear-site-data-header-builder';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* clear-site-data-core:start */';
const endMarker = '/* clear-site-data-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(core), 'the core stays free of DOM access');
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = ClearSiteDataCore;', sandbox);
const C = sandbox.module.exports;

const text = (value) => JSON.parse(JSON.stringify(value));
const run = (input) => text(C.build(input));
const failure = (input) => {
  try { C.build(input); } catch (error) { return error.message; }
  return null;
};
const selected = (...ids) => {
  const input = {};
  for (const id of ids) input[id] = true;
  return input;
};

// ---- Exported contract: seven current types, in emission order.
assert.equal(C.TYPES.length, 7, 'seven directive types');
assert.equal(Array.from(C.TYPES, (type) => type.id).join(','),
  'cache,clientHints,cookies,executionContexts,prefetchCache,prerenderCache,storage');
assert.equal(new Set(Array.from(C.TYPES, (type) => type.id)).size, 7, 'unique directive ids');
assert.equal(C.DEFAULTS.cache, true);
assert.equal(C.DEFAULTS.clientHints, false);
assert.equal(C.DEFAULTS.cookies, true);
assert.equal(C.DEFAULTS.executionContexts, false);
assert.equal(C.DEFAULTS.prefetchCache, false);
assert.equal(C.DEFAULTS.prerenderCache, false);
assert.equal(C.DEFAULTS.storage, true);
assert.equal(C.DEFAULTS.wildcard, false);
assert.equal(C.EMPTY, 'Select at least one data type to clear.');

// ---- Every directive is quoted and the fixed order is kept.
assert.equal(run(selected('cache', 'cookies', 'storage')).header,
  'Clear-Site-Data: "cache", "cookies", "storage"');
assert.equal(run(selected('storage', 'cache')).header,
  'Clear-Site-Data: "cache", "storage"', 'input order does not matter');
assert.equal(run(selected('clientHints', 'cache', 'cookies', 'storage')).header,
  'Clear-Site-Data: "cache", "clientHints", "cookies", "storage"');
assert.equal(run(selected('executionContexts')).header,
  'Clear-Site-Data: "executionContexts"');
assert.equal(run(selected('prefetchCache', 'prerenderCache')).header,
  'Clear-Site-Data: "prefetchCache", "prerenderCache"');
assert.equal(run(selected('cache', 'clientHints', 'cookies', 'executionContexts', 'prefetchCache', 'prerenderCache', 'storage')).header,
  'Clear-Site-Data: "cache", "clientHints", "cookies", "executionContexts", "prefetchCache", "prerenderCache", "storage"');

// ---- Counts, scopes and effects follow the selected set.
const defaults = run(selected('cache', 'cookies', 'storage'));
assert.equal(defaults.count, 3);
assert.equal(defaults.wildcard, false);
assert.equal(defaults.cookieScope, 'whole registered domain');
assert.equal(defaults.reload, 'no');
assert.equal(defaults.storage, 'cleared');
assert.equal(defaults.effects.length, 3);
assert.equal(Array.from(defaults.effects, (effect) => effect.id).join(','), 'cache,cookies,storage');
assert.equal(defaults.warnings.length, 2, 'cookie-scope and service-worker warnings');
assert.ok(/whole registered domain/.test(defaults.warnings[0]));
assert.ok(/unregisters service workers/.test(defaults.warnings[1]));

const cacheOnly = run(selected('cache'));
assert.equal(cacheOnly.count, 1);
assert.equal(cacheOnly.cookieScope, 'not cleared');
assert.equal(cacheOnly.storage, 'not cleared');
assert.equal(cacheOnly.reload, 'no');
assert.equal(cacheOnly.warnings.length, 0);

const noCookies = run(selected('cache', 'storage'));
assert.equal(noCookies.cookieScope, 'not cleared');
assert.equal(noCookies.storage, 'cleared');
assert.equal(noCookies.warnings.length, 1);
assert.ok(/unregisters service workers/.test(noCookies.warnings[0]));

const reload = run(selected('executionContexts'));
assert.equal(reload.reload, 'yes');
assert.ok(/open page/.test(reload.warnings[0]));

// ---- Wildcard overrides the named choices and covers all seven types.
const wildcard = run({ wildcard: true });
assert.equal(wildcard.header, 'Clear-Site-Data: "*"');
assert.equal(wildcard.wildcard, true);
assert.equal(wildcard.count, 7);
assert.equal(wildcard.directives.length, 7);
assert.equal(wildcard.cookieScope, 'whole registered domain');
assert.equal(wildcard.reload, 'yes');
assert.ok(/future ones/.test(wildcard.warnings[0]));
assert.equal(run({ wildcard: true, cookies: true, storage: true }).header,
  'Clear-Site-Data: "*"', 'wildcard wins over the boxes');
assert.equal(run({ wildcard: true, cache: true, clientHints: true, cookies: true, executionContexts: true,
  prefetchCache: true, prerenderCache: true, storage: true }).header,
  'Clear-Site-Data: "*"', 'wildcard wins when everything is selected');

// ---- Only boolean true selects a type.
assert.equal(failure({}), C.EMPTY);
assert.equal(failure({ wildcard: false }), C.EMPTY);
assert.equal(failure({ cache: 'true', cookies: 1 }), C.EMPTY);
assert.equal(failure(null), C.EMPTY);
assert.equal(failure(null, undefined), C.EMPTY);

// ---- Client hints is redundant with cache or cookies only when it is the sole selection.
const hintsAlone = run(selected('clientHints'));
assert.equal(hintsAlone.warnings.length, 1);
assert.ok(/neither cache nor cookies/.test(hintsAlone.warnings[0]));
assert.equal(run(selected('clientHints', 'cache')).warnings.length, 0);
assert.equal(run(selected('clientHints', 'cookies')).warnings.length, 1, 'only the whole-domain warning remains');

// ---- The catalog record matches the page and every catalog case replays.
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const records = catalog.tools.filter((tool) => tool.slug === slug);
assert.equal(records.length, 1, 'exactly one catalog record');
const record = records[0];
assert.equal(record.name, 'Clear-Site-Data Header Builder');
assert.equal(record.category, 'Security');
assert.equal(record.subcategory, 'Generation');
assert.equal(record.listed, true);
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.equal(record.reviewedAt, null);
assert.ok(Array.isArray(record.sources) && record.sources.length === 2, 'two sources');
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
assert.equal(catalog.tools.length, 2907, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2645, 'public total');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Security').length, 73, 'Security count');

const pick = (result, key) => {
  switch (key) {
    case 'text': return result.header;
    case 'count': return result.count;
    case 'wildcard': return result.wildcard;
    case 'cookieScope': return result.cookieScope;
    case 'storage': return result.storage;
    case 'reload': return result.reload;
    default: throw new Error('unknown expected key: ' + key);
  }
};
let replayed = 0;
for (const testCase of record.testCases) {
  const input = testCase.input;
  if (testCase.kind === 'validation' || testCase.expected.error) {
    assert.equal(failure(input), testCase.expected.error, testCase.name);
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
assert.equal(record.testCases.length, 16, 'sixteen catalog cases');

// ---- Page contract: shared assets, labelled controls, no storage or network.
const markupIds = new Set([...html.matchAll(/\sid="([^"]+)"/g)].map((match) => match[1]));
const requestedIds = [...html.matchAll(/getElementById\("([^"]+)"\)/g)].map((match) => match[1]);
assert.ok(requestedIds.length >= 7, 'the page looks up its controls');
for (const id of requestedIds) assert.ok(markupIds.has(id), 'script looks up a missing element id: ' + id);
for (const type of ['cache', 'client-hints', 'cookies', 'execution-contexts', 'prefetch-cache', 'prerender-cache', 'storage']) {
  assert.ok(new RegExp('<label[^>]*for="type-' + type + '"').test(html), 'control has a visible label: ' + type);
}
assert.ok(/<label[^>]*for="wildcard"/.test(html), 'the wildcard has a visible label');
assert.ok(/aria-live="polite"/.test(html), 'results are announced');
assert.ok(/role="alert"/.test(html), 'errors are announced');
assert.ok(/role="status"/.test(html), 'copy feedback is announced');
assert.ok(/\/assets\/style\.css/.test(html), 'shared stylesheet');
assert.ok(/\/assets\/theme-init\.js/.test(html) && /\/assets\/app\.js/.test(html), 'shared scripts');
assert.ok(/<main>/.test(html) && /<h1>/.test(html), 'landmark and heading');
assert.ok(/min-height:64px/.test(html), 'each type card keeps a touch-sized target');
assert.ok(/min-height:44px/.test(html), 'buttons keep a touch-sized target');
assert.ok(/focus-visible/.test(html), 'keyboard focus is visible');
assert.equal([...html.matchAll(/<input id="type-[^"]+" type="checkbox"/g)].length, 7, 'seven type checkboxes');
for (const id of ['type-cache', 'type-cookies', 'type-storage']) {
  assert.ok(new RegExp('<input id="' + id + '" type="checkbox" checked>').test(html), 'default is on: ' + id);
}
for (const id of ['type-client-hints', 'type-execution-contexts', 'type-prefetch-cache', 'type-prerender-cache']) {
  assert.ok(new RegExp('<input id="' + id + '" type="checkbox">').test(html), 'default is off: ' + id);
}
assert.ok(/<input id="wildcard" type="checkbox">/.test(html), 'the wildcard is off by default');
assert.ok(!/fetch\s*\(|XMLHttpRequest|localStorage\s*[.\[]|sessionStorage\s*[.\[]|indexedDB\s*[.\[]|sendBeacon|new Function|eval\s*\(/.test(html),
  'no network, storage or dynamic evaluation');
assert.ok(!/https?:\/\//.test(html), 'no external URLs');
assert.ok(!/<img\b|<iframe\b|@import/.test(html), 'no foreign assets');

console.log('clear-site-data header builder: 8 golden headers, wildcard and warning rules, ' +
  record.testCases.length + ' catalog cases and the page contract pass');
