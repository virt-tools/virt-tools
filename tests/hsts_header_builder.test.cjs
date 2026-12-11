/* HSTS header builder: directive syntax, unit factors, preload rules,
   formatting, validation messages, catalog replay and the page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'hsts-header-builder';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* hsts-core:start */';
const endMarker = '/* hsts-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(core), 'the core stays free of DOM access');
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = HstsCore;', sandbox);
const C = sandbox.module.exports;

const plain = (value) => JSON.parse(JSON.stringify(value));
const run = (maxAge, unit, includeSubDomains, preload) =>
  plain(C.build({ maxAge, unit, includeSubDomains, preload }));
const failure = (maxAge, unit, includeSubDomains, preload) => {
  try { run(maxAge, unit, includeSubDomains, preload); } catch (error) { return error.message; }
  return null;
};

// ---- Exported contract.
assert.equal(C.PRELOAD_MIN, 31536000);
assert.equal(C.DEFAULT_MAX_AGE, '30');
assert.equal(C.DEFAULT_UNIT, 'days');
assert.equal(C.UNITS.length, 6, 'six max-age units');

// ---- Unit factors are exact whole numbers of seconds.
const byId = (id) => C.UNITS.find((unit) => unit.id === id);
assert.equal(new Set(C.UNITS.map((unit) => unit.id)).size, 6);
for (const unit of C.UNITS) assert.ok(Number.isSafeInteger(unit.seconds) && unit.seconds > 0, unit.id);
assert.equal(byId('seconds').seconds, 1);
assert.equal(byId('minutes').seconds, 60);
assert.equal(byId('hours').seconds, 3600);
assert.equal(byId('days').seconds, 86400);
assert.equal(byId('weeks').seconds, 7 * 86400);
assert.equal(byId('years').seconds, 365 * 86400);
assert.equal(byId('years').seconds, C.PRELOAD_MIN, 'a year is exactly the preload minimum');

// ---- Duration formatting keeps at most the two largest units.
assert.equal(C.formatDuration(0), '0 seconds (policy cleared)');
assert.equal(C.formatDuration(1), '1 second');
assert.equal(C.formatDuration(90), '1 minute 30 seconds');
assert.equal(C.formatDuration(300), '5 minutes');
assert.equal(C.formatDuration(86400), '1 day');
assert.equal(C.formatDuration(2592000), '30 days');
assert.equal(C.formatDuration(15768000), '182 days 12 hours');
assert.equal(C.formatDuration(31536000), '1 year');
assert.equal(C.formatDuration(63072000), '2 years');

// ---- Parsing: whole numbers only, grouping commas accepted.
assert.equal(C.parseMaxAge('30'), 30);
assert.equal(C.parseMaxAge(' 0 '), 0);
assert.equal(C.parseMaxAge('2,592,000'), 2592000);
assert.equal(C.parseMaxAge('999'), 999);
assert.equal(failure('', 'days', false, false), C.MAX_AGE_EMPTY);
assert.equal(failure('   ', 'days', false, false), C.MAX_AGE_EMPTY);
assert.equal(failure('1.5', 'days', false, false), C.MAX_AGE_INVALID);
assert.equal(failure('1e3', 'seconds', false, false), C.MAX_AGE_INVALID);
assert.equal(failure('1,2', 'seconds', false, false), C.MAX_AGE_INVALID);
assert.equal(failure('30 days', 'days', false, false), C.MAX_AGE_INVALID);
assert.equal(failure('-1', 'days', false, false), C.MAX_AGE_NEGATIVE);
assert.equal(failure('-0.5', 'days', false, false), C.MAX_AGE_NEGATIVE);
try { C.build({ maxAge: '1', unit: 'months' }); assert.fail('unknown unit accepted'); }
catch (error) { assert.equal(error.message, 'Pick the unit the max-age is written in.'); }

// ---- Header syntax: directive order is max-age, includeSubDomains, preload.
assert.equal(run('30', 'days', false, false).header, 'Strict-Transport-Security: max-age=2592000');
assert.equal(run('1', 'years', true, false).header,
  'Strict-Transport-Security: max-age=31536000; includeSubDomains');
assert.equal(run('1', 'years', true, true).header,
  'Strict-Transport-Security: max-age=31536000; includeSubDomains; preload');
assert.equal(failure('6', 'months', false, false), 'Pick the unit the max-age is written in.');

// ---- The RFC 6797 examples reproduce exactly.
assert.equal(run('31536000', 'seconds', false, false).header,
  'Strict-Transport-Security: max-age=31536000', 'RFC 6797 one-year example');
assert.equal(run('15768000', 'seconds', true, false).header,
  'Strict-Transport-Security: max-age=15768000; includeSubDomains',
  'RFC 6797 six-month example');

// ---- Zero is a valid value that clears the policy, and says so.
const cleared = run('0', 'seconds', false, false);
assert.equal(cleared.header, 'Strict-Transport-Security: max-age=0');
assert.equal(cleared.secondsText, '0 seconds');
assert.equal(cleared.durationText, '0 seconds (policy cleared)');
assert.ok(cleared.warnings.some((line) => /clears the stored policy/.test(line)));

// ---- Unit conversions stay exact.
assert.equal(run('8760', 'hours', true, true).seconds, 31536000);
assert.equal(run('52', 'weeks', false, false).seconds, 31449600);
assert.equal(run('2', 'years', true, true).seconds, 63072000);
assert.equal(run('2,592,000', 'seconds', false, false).seconds, 2592000);
assert.equal(run('1440', 'minutes', false, false).durationText, '1 day');

// ---- Preload rules: one year and includeSubDomains, both required.
assert.equal(run('31536000', 'seconds', true, true).preloadReady, true);
assert.equal(run('63072000', 'seconds', true, true).preloadReady, true);
assert.equal(failure('31535999', 'seconds', true, true), C.PRELOAD_SHORT);
assert.equal(failure('52', 'weeks', true, true), C.PRELOAD_SHORT);
assert.equal(failure('0', 'seconds', true, true), C.PRELOAD_SHORT);
assert.equal(failure('1', 'years', false, true), C.PRELOAD_NO_SUBDOMAINS);
assert.equal(run('1', 'years', true, false).preloadReady, true, 'eligible even when not requested');
assert.equal(run('30', 'days', false, false).preloadReady, false);

// ---- Warnings react to the dangerous combinations only.
assert.equal(run('30', 'days', false, false).warnings.length, 0);
assert.ok(run('1', 'years', true, false).warnings.some((line) => /every subdomain/.test(line)));
assert.ok(run('1', 'years', true, true).warnings.some((line) => /hstspreload\.org/.test(line)));
assert.ok(run('60', 'seconds', false, false).warnings.some((line) => /five minutes/.test(line)));
assert.ok(run('5', 'years', false, false).warnings.some((line) => /Two years or more/.test(line)));
assert.equal(run('300', 'seconds', false, false).warnings.length, 0);

// ---- Round trips: every unit converts to seconds and back without drift.
let seed = 20261203;
const nextRandom = () => {
  seed = (seed * 1103515245 + 12345) % 2147483648;
  return seed / 2147483648;
};
let checked = 0;
while (checked < 200) {
  const unit = C.UNITS[Math.floor(nextRandom() * C.UNITS.length)];
  const value = Math.floor(nextRandom() * 1000000);
  const seconds = C.build({ maxAge: String(value), unit: unit.id, includeSubDomains: false, preload: false }).seconds;
  if (seconds / unit.seconds !== value) continue;
  const back = C.build({ maxAge: String(seconds), unit: 'seconds', includeSubDomains: false, preload: false });
  assert.equal(back.seconds, seconds);
  checked += 1;
}
assert.equal(checked, 200);

// ---- The catalog record matches the page and every catalog case replays.
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const records = catalog.tools.filter((tool) => tool.slug === slug);
assert.equal(records.length, 1, 'exactly one catalog record');
const record = records[0];
assert.equal(record.name, 'HSTS Header Builder');
assert.equal(record.category, 'Security');
assert.equal(record.listed, true);
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.ok(Array.isArray(record.sources) && record.sources.length === 3, 'three sources');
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
assert.equal(catalog.tools.length, 2883, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2622, 'public total');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Security').length, 72, 'Security count');

const pick = (result, key) => {
  switch (key) {
    case 'text': return result.header;
    case 'seconds': return result.seconds;
    case 'duration': return result.durationText;
    default: throw new Error('unknown expected key: ' + key);
  }
};
let replayed = 0;
for (const testCase of record.testCases) {
  const input = testCase.input;
  if (testCase.kind === 'validation' || testCase.expected.error) {
    assert.equal(failure(input.maxAge, input.unit, input.includeSubDomains, input.preload),
      testCase.expected.error, testCase.name);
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

// ---- Page contract: shared assets, labelled controls, no storage or network.
const markupIds = new Set([...html.matchAll(/\sid="([^"]+)"/g)].map((match) => match[1]));
const requestedIds = [...html.matchAll(/getElementById\("([^"]+)"\)/g)].map((match) => match[1]);
assert.ok(requestedIds.length >= 9, 'the page looks up its controls');
for (const id of requestedIds) assert.ok(markupIds.has(id), 'script looks up a missing element id: ' + id);
for (const id of ['max-age', 'unit', 'include-subdomains', 'preload']) {
  assert.ok(new RegExp('<label[^>]*for="' + id + '"').test(html), 'control has a visible label: ' + id);
}
assert.ok(/aria-live="polite"/.test(html), 'results are announced');
assert.ok(/role="alert"/.test(html), 'errors are announced');
assert.ok(/role="status"/.test(html), 'copy feedback is announced');
assert.ok(/\/assets\/style\.css/.test(html), 'shared stylesheet');
assert.ok(/\/assets\/theme-init\.js/.test(html) && /\/assets\/app\.js/.test(html), 'shared scripts');
assert.ok(/<main>/.test(html) && /<h1>/.test(html), 'landmark and heading');
assert.ok(/min-height:46px/.test(html), 'inputs and pickers keep a touch-sized target');
assert.ok(/min-height:44px/.test(html), 'buttons keep a touch-sized target');
assert.ok(/focus-visible/.test(html), 'keyboard focus is visible');
assert.ok(/inputmode="numeric"/.test(html), 'a numeric keyboard is offered on touch');
assert.equal([...html.matchAll(/<option value="([a-z]+)"/g)].length, 6, 'six unit options');
for (const unit of C.UNITS) assert.ok(new RegExp('<option value="' + unit.id + '"').test(html), 'unit option: ' + unit.id);
assert.ok(/<option value="days" selected>/.test(html), 'the default unit is marked selected');
assert.ok(/<input id="include-subdomains" type="checkbox">/.test(html), 'includeSubDomains is off by default');
assert.ok(/<input id="preload" type="checkbox">/.test(html), 'preload is off by default');
assert.ok(!/fetch\s*\(|XMLHttpRequest|localStorage|sessionStorage|indexedDB|sendBeacon|new Function|eval\s*\(/.test(html),
  'no network, storage or dynamic evaluation');
assert.ok(!/https?:\/\//.test(html), 'no external URLs');
assert.ok(!/<img\b|<iframe\b|@import/.test(html), 'no foreign assets');

console.log('hsts header builder: 8 golden headers, 200 unit round trips, ' + record.testCases.length + ' catalog cases and the page contract pass');
