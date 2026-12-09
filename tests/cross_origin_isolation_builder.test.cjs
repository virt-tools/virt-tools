/* Cross-origin isolation builder: header assembly, the isolation rule over
   every COOP/COEP pair, CORP emission, warnings, catalog replay and the page
   contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'cross-origin-isolation-builder';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* isolation-core:start */';
const endMarker = '/* isolation-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.getElementById|document\.querySelector|window\.addEventListener|window\.document/.test(core),
  'the core stays free of DOM access');
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = IsolationCore;', sandbox);
const C = sandbox.module.exports;

const plain = (value) => JSON.parse(JSON.stringify(value));
const run = (input) => plain(C.build(input));
const failure = (input) => {
  try { run(input); } catch (error) { return error.message; }
  return null;
};

// ---- Exported contract.
assert.deepEqual(Array.from(C.COOP_VALUES), [
  'same-origin', 'same-origin-allow-popups', 'noopener-allow-popups', 'unsafe-none'
]);
assert.deepEqual(Array.from(C.COEP_VALUES), ['require-corp', 'credentialless', 'unsafe-none']);
assert.deepEqual(Array.from(C.CORP_VALUES), ['same-origin', 'same-site', 'cross-origin']);
assert.deepEqual(plain(C.DEFAULTS), { coop: 'same-origin', coep: 'require-corp', corp: 'same-origin', emitCorp: true });

// ---- The default builds the isolating pair and one CORP line.
const base = run({});
assert.equal(base.text,
  'Cross-Origin-Opener-Policy: same-origin\n' +
  'Cross-Origin-Embedder-Policy: require-corp\n' +
  'Cross-Origin-Resource-Policy: same-origin');
assert.equal(base.isolated, true);
assert.equal(base.verdict, 'Cross-origin isolated');
assert.equal(base.corpLine, 'same-origin');
assert.equal(base.reasons.length, 0);
assert.equal(base.headers.length, 3);

// ---- COEP drives the resource consequence string.
assert.equal(run({ coep: 'credentialless' }).resources, 'Cross-origin no-cors resources load without cookies');
assert.equal(run({ coep: 'unsafe-none' }).resources, 'Any cross-origin resource may load');
assert.equal(run({ coep: 'require-corp' }).opener, 'Severed across origins');

// ---- CORP is optional and never emitted unless asked for.
const noCorp = run({ emitCorp: false, corp: 'cross-origin' });
assert.equal(noCorp.text.split('\n').length, 2);
assert.equal(noCorp.corpLine, 'not emitted');
assert.equal(noCorp.corp, null);
assert.equal(noCorp.emitCorp, false);

// ---- Every COOP/COEP pair follows exactly one isolation rule.
let pairs = 0;
for (const coop of C.COOP_VALUES) {
  for (const coep of C.COEP_VALUES) {
    const result = run({ coop, coep, emitCorp: false });
    const want = coop === 'same-origin' && (coep === 'require-corp' || coep === 'credentialless');
    assert.equal(result.isolated, want, coop + ' + ' + coep);
    assert.equal(result.verdict, want ? 'Cross-origin isolated' : 'Not isolated');
    assert.equal(result.text, 'Cross-Origin-Opener-Policy: ' + coop + '\nCross-Origin-Embedder-Policy: ' + coep);
    // Each failing COOP or COEP contributes one stated reason.
    const expectedReasons = (coop === 'same-origin' ? 0 : 1) + (coep === 'unsafe-none' ? 1 : 0);
    assert.equal(result.reasons.length, expectedReasons, coop + ' + ' + coep + ' reasons');
    pairs += 1;
  }
}
assert.equal(pairs, 12, 'four COOP values by three COEP values');

// ---- Opener text names the behaviour of each COOP value.
const openerFor = (coop) => run({ coop, emitCorp: false }).opener;
assert.equal(openerFor('same-origin'), 'Severed across origins');
assert.equal(openerFor('same-origin-allow-popups'), 'Kept for popups that opt out');
assert.equal(openerFor('noopener-allow-popups'), 'Severed, including same-origin popups');
assert.equal(openerFor('unsafe-none'), 'Shared with other documents');

// ---- Warnings appear for the risky combinations and stay quiet otherwise.
const warn = (input, pattern) => run(input).warnings.some((line) => pattern.test(line));
assert.equal(warn({ coep: 'require-corp', emitCorp: false }, /does not isolate/), false);
assert.equal(warn({ coep: 'require-corp' }, /must send Cross-Origin-Resource-Policy/), true);
assert.equal(warn({ coep: 'credentialless' }, /sent without cookies/), true);
assert.equal(warn({ coop: 'same-origin', emitCorp: false }, /severs window\.opener/), true);
assert.equal(warn({ coop: 'same-origin-allow-popups' }, /without COOP same-origin/), true);
assert.equal(warn({ coop: 'unsafe-none', coep: 'require-corp', emitCorp: false }, /COEP without COOP same-origin/), true);
assert.equal(warn({ emitCorp: false }, /second Cross-Origin-Embedder-Policy/), true);
assert.equal(warn({ corp: 'same-origin' }, /your own subdomains and CDNs/), true);
assert.equal(warn({ corp: 'same-site' }, /sibling subdomains/), true);
assert.equal(warn({ coep: 'unsafe-none', emitCorp: false }, /second Cross-Origin-Embedder-Policy/), false);
assert.equal(run({ coep: 'unsafe-none', emitCorp: false, coop: 'unsafe-none' }).warnings.length, 0);

// ---- Validation messages are the page's own strings.
assert.equal(failure({ coop: 'same-site' }), C.COOP_INVALID);
assert.equal(failure({ coop: '' }), C.COOP_INVALID);
assert.equal(failure({ coep: '' }), C.COEP_INVALID);
assert.equal(failure({ coep: 'unsafe-eval' }), C.COEP_INVALID);
assert.equal(failure({ corp: 'none' }), C.CORP_INVALID);
assert.equal(failure({ corp: '' }), C.CORP_INVALID);
assert.equal(failure({ corp: 'none', emitCorp: false }), null, 'CORP is not validated when it is not emitted');

// ---- Inputs may arrive with surrounding whitespace.
assert.equal(run({ coop: ' same-origin ' }).coop, 'same-origin');
assert.equal(run({ coep: 'credentialless\n' }).coep, 'credentialless');

// ---- The catalog record matches the page and every catalog case replays.
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const records = catalog.tools.filter((tool) => tool.slug === slug);
assert.equal(records.length, 1, 'exactly one catalog record');
const record = records[0];
assert.equal(record.name, 'Cross-Origin Isolation Header Builder');
assert.equal(record.category, 'Security');
assert.equal(record.subcategory, 'Generation');
assert.equal(record.listed, true);
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.ok(Array.isArray(record.sources) && record.sources.length === 4, 'four sources');
for (const source of record.sources) {
  assert.ok(source.title && source.title.length > 40, 'source title is specific');
  assert.ok(/^https:\/\/developer\.mozilla\.org\//.test(source.url), 'source URL is MDN https');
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
assert.equal(catalog.tools.length, 2838, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2577, 'public total');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Security').length, 70, 'Security count');

const pick = (result, key) => {
  switch (key) {
    case 'text': return result.text;
    case 'isolated': return result.isolated;
    case 'verdict': return result.verdict;
    case 'opener': return result.opener;
    case 'resources': return result.resources;
    case 'corp': return result.corpLine;
    case 'reasons': return result.reasons.length;
    default: throw new Error('unknown expected key: ' + key);
  }
};
let replayed = 0;
for (const testCase of record.testCases) {
  if (testCase.kind === 'validation' || (testCase.expected && testCase.expected.error)) {
    assert.equal(failure(testCase.input), testCase.expected.error, testCase.name);
    replayed += 1;
    continue;
  }
  const result = C.build(testCase.input);
  for (const [key, want] of Object.entries(testCase.expected)) {
    assert.deepEqual(pick(result, key), want, testCase.name + ': ' + key);
  }
  replayed += 1;
}
assert.equal(replayed, record.testCases.length);
assert.equal(record.testCases.filter((c) => c.kind === 'golden').length, 5, 'five golden cases');
assert.equal(record.testCases.filter((c) => c.kind === 'boundary').length, 2, 'two boundary cases');
assert.equal(record.testCases.filter((c) => c.kind === 'validation').length, 3, 'three validation cases');

// ---- Page contract: shared assets, labelled controls, no storage or network.
const markupIds = new Set([...html.matchAll(/\sid="([^"]+)"/g)].map((match) => match[1]));
const requestedIds = [...html.matchAll(/getElementById\("([^"]+)"\)/g)].map((match) => match[1]);
assert.ok(requestedIds.length >= 9, 'the page looks up its controls');
for (const id of requestedIds) assert.ok(markupIds.has(id), 'script looks up a missing element id: ' + id);
for (const id of ['coop', 'coep', 'corp', 'emit-corp']) {
  assert.ok(new RegExp('<label[^>]*for="' + id + '"').test(html), 'control has a visible label: ' + id);
}
assert.ok(/aria-live="polite"/.test(html), 'results are announced');
assert.ok(/role="alert"/.test(html), 'errors are announced');
assert.ok(/role="status"/.test(html), 'copy feedback is announced');
assert.ok(/\/assets\/style\.css/.test(html), 'shared stylesheet');
assert.ok(/\/assets\/theme-init\.js/.test(html) && /\/assets\/app\.js/.test(html), 'shared scripts');
assert.ok(/<main>/.test(html) && /<h1>/.test(html), 'landmark and heading');
assert.ok(/min-height:46px/.test(html), 'pickers keep a touch-sized target');
assert.ok(/min-height:44px/.test(html), 'buttons keep a touch-sized target');
assert.ok(/focus-visible/.test(html), 'keyboard focus is visible');
assert.ok(/<option value="same-origin" selected>/.test(html), 'the isolating COOP value is the default');
assert.ok(/<option value="require-corp" selected>/.test(html), 'require-corp is the default COEP');
assert.ok(/<input id="emit-corp" type="checkbox" checked>/.test(html), 'CORP is emitted by default');
assert.equal([...html.matchAll(/<option value="[a-z-]+"/g)].length, 10, 'ten header values offered');
assert.ok(!/fetch\s*\(|XMLHttpRequest|localStorage|sessionStorage|indexedDB|sendBeacon|new Function|eval\s*\(/.test(html),
  'no network, storage or dynamic evaluation');
assert.ok(!/https?:\/\//.test(html.replace(/href="[^"]*"/g, '')), 'the page body has no external URL');
