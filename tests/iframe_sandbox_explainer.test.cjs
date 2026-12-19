/* iframe sandbox attribute explainer: an independent model of the HTML
   sandboxing flag set, an exhaustive sweep of every 14-token subset, the
   notes wording and the catalog and offline contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'iframe-sandbox-explainer';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* iframe-sandbox-explainer-core:start */';
const endMarker = '/* iframe-sandbox-explainer-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/\bdocument\.(?:getElementById|querySelector|createElement|addEventListener|body|head|write)\b|\bwindow\.(?:addEventListener|location|fetch|setTimeout)\b|\bfetch\(|XMLHttpRequest|localStorage|sessionStorage|indexedDB|\bnavigator\./.test(core), 'the core stays free of DOM and network access');
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = IframeSandboxCore;', sandbox);
const C = sandbox.module.exports;

const plain = (value) => JSON.parse(JSON.stringify(value));
const run = (input) => plain(C.evaluate(input));

// ---- Independent transcription of the HTML Standard token list and of the
// 16 flags that "parse a sandboxing directive" adds to the flag set, with the
// keywords that unset each one (in the algorithm's order).
const TOKENS = [
  'allow-downloads',
  'allow-forms',
  'allow-modals',
  'allow-orientation-lock',
  'allow-pointer-lock',
  'allow-popups',
  'allow-popups-to-escape-sandbox',
  'allow-presentation',
  'allow-same-origin',
  'allow-scripts',
  'allow-storage-access-by-user-activation',
  'allow-top-navigation',
  'allow-top-navigation-by-user-activation',
  'allow-top-navigation-to-custom-protocols'
];
const FLAGS = [
  ['otherFrames', []],
  ['popups', ['allow-popups']],
  ['topNavigation', ['allow-top-navigation']],
  ['topNavigationGesture', ['allow-top-navigation', 'allow-top-navigation-by-user-activation']],
  ['sameOrigin', ['allow-same-origin']],
  ['forms', ['allow-forms']],
  ['pointerLock', ['allow-pointer-lock']],
  ['scripts', ['allow-scripts']],
  ['automaticFeatures', ['allow-scripts']],
  ['documentDomain', []],
  ['popupInherits', ['allow-popups-to-escape-sandbox']],
  ['modals', ['allow-modals']],
  ['orientationLock', ['allow-orientation-lock']],
  ['presentation', ['allow-presentation']],
  ['downloads', ['allow-downloads']],
  ['customProtocols', ['allow-top-navigation-to-custom-protocols', 'allow-popups', 'allow-top-navigation']]
];
const STORAGE_TOKEN = 'allow-storage-access-by-user-activation';

// ---- The page ships the same token table and flag table.
assert.equal(TOKENS.length, 14, 'fourteen tokens transcribed');
assert.equal(FLAGS.length, 16, 'sixteen flags transcribed');
assert.deepEqual(plain(C.tokens).map((item) => item.token), TOKENS, 'token table matches the standard');
assert.equal(new Set(TOKENS).size, 14, 'token list has no duplicates');
for (const item of plain(C.tokens)) {
  assert.ok(typeof item.text === 'string' && item.text.length > 20, 'token ' + item.token + ' has an explanation');
}
assert.equal(Object.keys(plain(C.tokenByText)).length, 14, 'token index covers all fourteen');
assert.deepEqual(plain(C.flags).map((flag) => flag.id), FLAGS.map((flag) => flag[0]), 'flag table matches the algorithm order');
for (let i = 0; i < FLAGS.length; i += 1) {
  const flag = plain(C.flags)[i];
  assert.deepEqual(flag.lifts, FLAGS[i][1], 'lift list for ' + FLAGS[i][0]);
  assert.ok(typeof flag.label === 'string' && flag.label.length > 5, 'label for ' + FLAGS[i][0]);
}
assert.equal(C.totalFlags, 16, 'sixteen flags');
assert.equal(C.storageToken, STORAGE_TOKEN, 'storage token constant');
assert.equal(C.defaultAttribute, 'present', 'default attribute state');
assert.equal(C.defaultValue, 'allow-scripts allow-same-origin', 'default value');
assert.deepEqual(plain(C.displayOrder).slice().sort(), FLAGS.map((flag) => flag[0]).sort(), 'display order is a permutation');
assert.equal(plain(C.displayOrder).length, 16, 'display order covers every flag');

// ---- Independent model: restricted = no lifting token present.
function modelPresent(tokens) {
  const set = new Set(tokens.map((token) => token.toLowerCase()));
  const flags = {};
  const blocked = [];
  const allowed = [];
  for (const [id, lifts] of FLAGS) {
    const restricted = !lifts.some((token) => set.has(token));
    flags[id] = restricted;
    (restricted ? blocked : allowed).push(id);
  }
  return {
    active: blocked.length,
    lifted: 16 - blocked.length,
    blocked: blocked.join(','),
    allowed: allowed.join(','),
    flags,
    storageAccess: set.has(STORAGE_TOKEN)
  };
}

// ---- Every single token lifts exactly the flags the algorithm names.
for (const token of TOKENS) {
  const result = run({attribute: 'present', value: token});
  const want = modelPresent([token]);
  assert.equal(result.active, want.active, token + ' active');
  assert.equal(result.lifted, want.lifted, token + ' lifted');
  assert.equal(result.blocked, want.blocked, token + ' blocked');
  assert.equal(result.allowed, want.allowed, token + ' allowed');
  assert.equal(result.tokenCount, 1, token + ' recognized as one token');
  assert.equal(result.recognized, token, token + ' recognized');
  assert.equal(result.storageAccess, want.storageAccess, token + ' storage access');
  for (const [id] of FLAGS) assert.equal(result.flags[id], want.flags[id], token + ' flag ' + id);
}
const singleLifts = {
  'allow-downloads': ['downloads'],
  'allow-forms': ['forms'],
  'allow-modals': ['modals'],
  'allow-orientation-lock': ['orientationLock'],
  'allow-pointer-lock': ['pointerLock'],
  'allow-popups': ['popups', 'customProtocols'],
  'allow-popups-to-escape-sandbox': ['popupInherits'],
  'allow-presentation': ['presentation'],
  'allow-same-origin': ['sameOrigin'],
  'allow-scripts': ['scripts', 'automaticFeatures'],
  'allow-storage-access-by-user-activation': [],
  'allow-top-navigation': ['topNavigation', 'topNavigationGesture', 'customProtocols'],
  'allow-top-navigation-by-user-activation': ['topNavigationGesture'],
  'allow-top-navigation-to-custom-protocols': ['customProtocols']
};
for (const token of TOKENS) {
  const allowed = run({attribute: 'present', value: token}).allowed.split(',').filter(Boolean);
  assert.deepEqual(allowed.slice().sort(), singleLifts[token].slice().sort(), token + ' lifts its documented flags');
}

// ---- Exhaustive sweep: all 2^14 subsets of the fourteen tokens.
let swept = 0;
for (let mask = 0; mask < (1 << TOKENS.length); mask += 1) {
  const picked = TOKENS.filter((token, index) => (mask & (1 << index)) !== 0);
  const result = run({attribute: 'present', value: picked.join(' ')});
  const want = modelPresent(picked);
  assert.equal(result.mode, 'sandboxed', 'subset mode ' + mask);
  assert.equal(result.tokenCount, picked.length, 'subset token count ' + mask);
  assert.equal(result.active, want.active, 'subset active ' + mask);
  assert.equal(result.lifted, want.lifted, 'subset lifted ' + mask);
  assert.equal(result.blocked, want.blocked, 'subset blocked ' + mask);
  assert.equal(result.allowed, want.allowed, 'subset allowed ' + mask);
  assert.equal(result.storageAccess, want.storageAccess, 'subset storage ' + mask);
  for (const [id] of FLAGS) assert.equal(result.flags[id], want.flags[id], 'subset ' + mask + ' flag ' + id);
  swept += 1;
}
assert.equal(swept, 16384, 'every subset of the fourteen tokens was checked');

// ---- Seeded shuffles with repeated, mixed-case tokens and varied ASCII
// whitespace, checked against the same model.
let seed = 20261219;
function nextRandom() {
  seed = (seed * 1664525 + 1013904223) >>> 0;
  return seed / 4294967296;
}
const separators = [' ', '  ', '\t', '\n', '\r\n', '\f'];
let shuffled = 0;
for (let trial = 0; trial < 300; trial += 1) {
  const count = Math.floor(nextRandom() * 7);
  const rawTokens = [];
  for (let i = 0; i < count; i += 1) rawTokens.push(TOKENS[Math.floor(nextRandom() * TOKENS.length)]);
  const parts = rawTokens.map((token) => (nextRandom() < 0.3 ? token.toUpperCase() : token));
  let value = '';
  for (let i = 0; i < parts.length; i += 1) {
    if (i > 0) value += separators[Math.floor(nextRandom() * separators.length)];
    value += parts[i];
  }
  const result = run({attribute: 'present', value});
  const seen = new Map();
  const duplicates = [];
  for (const token of rawTokens) {
    const key = token.toLowerCase();
    if (seen.has(key)) {
      if (!duplicates.includes(key)) duplicates.push(key);
    } else {
      seen.set(key, true);
    }
  }
  const unique = Array.from(new Set(rawTokens.map((token) => token.toLowerCase())));
  const want = modelPresent(unique);
  assert.equal(result.mode, 'sandboxed', 'shuffle mode ' + trial);
  assert.equal(result.tokenCount, unique.length, 'shuffle token count ' + trial);
  assert.equal(result.duplicates, duplicates.join(','), 'shuffle duplicates ' + trial);
  assert.equal(result.active, want.active, 'shuffle active ' + trial);
  assert.equal(result.blocked, want.blocked, 'shuffle blocked ' + trial);
  assert.equal(result.allowed, want.allowed, 'shuffle allowed ' + trial);
  assert.equal(result.storageAccess, want.storageAccess, 'shuffle storage ' + trial);
  assert.equal(result.unknown, '', 'shuffle leaves no unknown tokens ' + trial);
  const expectedCodes = [];
  if (duplicates.length) expectedCodes.push('duplicate-tokens');
  if (result.flags.scripts === false && result.flags.sameOrigin === false) expectedCodes.push('sandbox-escape');
  if (result.flags.topNavigation === false) expectedCodes.push('top-navigation-always');
  if (unique.includes('allow-top-navigation') && unique.includes('allow-top-navigation-by-user-activation')) expectedCodes.push('top-navigation-redundant');
  if (unique.includes('allow-popups') && !unique.includes('allow-popups-to-escape-sandbox')) expectedCodes.push('popups-inherit');
  if (unique.includes('allow-top-navigation-to-custom-protocols') && (unique.includes('allow-top-navigation') || unique.includes('allow-popups'))) expectedCodes.push('custom-protocols-redundant');
  if (result.storageAccess && !(unique.includes('allow-scripts') && unique.includes('allow-same-origin'))) expectedCodes.push('storage-access-needs');
  // The notes keep the page's fixed order: parsing, escape, navigation,
  // popup inheritance, custom protocols, storage access.
  assert.equal(result.noteCodes, expectedCodes.join(','), 'shuffle note codes ' + trial);
  shuffled += 1;
}
assert.equal(shuffled, 300, 'three hundred shuffled trials');

// ---- Empty value, whitespace and the absent attribute.
const empty = run({attribute: 'present', value: ''});
assert.equal(empty.mode, 'sandboxed');
assert.equal(empty.active, 16, 'an empty value keeps all sixteen restrictions');
assert.equal(empty.lifted, 0);
assert.equal(empty.tokenCount, 0);
assert.equal(empty.allowed, '');
assert.equal(empty.blocked, FLAGS.map((flag) => flag[0]).join(','), 'every flag is set');
assert.equal(empty.noteCodes, '');
const blank = run({attribute: 'present', value: '  \t\n\r\f '});
assert.equal(blank.active, 16, 'ASCII whitespace only is an empty value');
assert.equal(blank.tokenCount, 0);
assert.equal(blank.noteCodes, '');
const missing = run({attribute: 'absent', value: 'allow-scripts allow-same-origin'});
assert.equal(missing.mode, 'absent');
assert.equal(missing.active, 0, 'no sandbox attribute sets no flag');
assert.equal(missing.lifted, 16);
assert.equal(missing.blocked, '');
assert.equal(missing.allowed, FLAGS.map((flag) => flag[0]).join(','), 'all sixteen flags are unset');
assert.equal(missing.tokenCount, 0, 'the value is ignored without the attribute');
assert.equal(missing.recognized, '');
assert.equal(missing.storageAccess, false);
assert.equal(missing.noteCodes, 'missing-attribute,value-ignored');
const missingEmpty = run({attribute: 'absent', value: ''});
assert.equal(missingEmpty.noteCodes, 'missing-attribute', 'an empty value is not called ignored');
const missingBlank = run({attribute: 'ABSENT', value: ' \t '});
assert.equal(missingBlank.mode, 'absent', 'the attribute state is matched case-insensitively');
assert.equal(missingBlank.noteCodes, 'missing-attribute', 'whitespace is not a value to ignore');
const defaultState = run({value: 'allow-forms'});
assert.equal(defaultState.mode, 'sandboxed', 'an omitted attribute state means the attribute is present');
const oddState = run({attribute: 'yes', value: 'allow-forms'});
assert.equal(oddState.mode, 'sandboxed', 'only absent means no attribute');

// ---- Token parsing: ASCII whitespace, case folding, unknown and repeated.
const caseMix = run({attribute: 'present', value: 'ALLOW-SCRIPTS Allow-Same-Origin'});
assert.equal(caseMix.recognized, 'allow-scripts,allow-same-origin', 'tokens are matched ASCII case-insensitively');
assert.equal(caseMix.active, 13);
assert.equal(caseMix.noteCodes, 'sandbox-escape');
const tabbed = run({attribute: 'present', value: 'allow-forms\tallow-modals\nallow-popups\r\nallow-downloads\fallow-presentation'});
assert.equal(tabbed.tokenCount, 5, 'TAB, LF, CR, FF and spaces separate tokens');
assert.equal(tabbed.recognized, 'allow-forms,allow-modals,allow-popups,allow-downloads,allow-presentation');
const nbsp = run({attribute: 'present', value: 'allow-scripts\u00a0allow-forms'});
assert.equal(nbsp.tokenCount, 0, 'a non-breaking space is not ASCII whitespace');
assert.equal(nbsp.unknown, 'allow-scripts\u00a0allow-forms', 'the pair stays one unknown token');
assert.equal(nbsp.active, 16);
assert.equal(nbsp.noteCodes, 'unknown-tokens');
const vtab = run({attribute: 'present', value: 'allow-forms\u000ballow-modals'});
assert.equal(vtab.tokenCount, 0, 'a vertical tab is not ASCII whitespace');
assert.equal(vtab.unknown, 'allow-forms\u000ballow-modals');
const unknown = run({attribute: 'present', value: 'allow-scripts allow-alerts allow-popup'});
assert.equal(unknown.tokenCount, 1);
assert.equal(unknown.recognized, 'allow-scripts');
assert.equal(unknown.unknown, 'allow-alerts,allow-popup', 'unknown tokens keep input order');
assert.equal(unknown.active, 14, 'unknown tokens lift nothing');
assert.equal(unknown.noteCodes, 'unknown-tokens');
const dup = run({attribute: 'present', value: 'allow-forms allow-forms ALLOW-FORMS'});
assert.equal(dup.tokenCount, 1);
assert.equal(dup.recognized, 'allow-forms');
assert.equal(dup.duplicates, 'allow-forms', 'a repeated token is reported once');
assert.equal(dup.active, 15);
assert.equal(dup.noteCodes, 'duplicate-tokens');
const unknownDup = run({attribute: 'present', value: 'zzz zzz'});
assert.equal(unknownDup.tokenCount, 0);
assert.equal(unknownDup.unknown, 'zzz');
assert.equal(unknownDup.duplicates, 'zzz');
assert.equal(unknownDup.noteCodes, 'unknown-tokens,duplicate-tokens');
const all = run({attribute: 'present', value: TOKENS.join(' ')});
assert.equal(all.active, 2, 'two flags cannot be lifted by any token');
assert.equal(all.lifted, 14);
assert.equal(all.blocked, 'otherFrames,documentDomain');
assert.equal(all.storageAccess, true);
assert.equal(all.noteCodes, 'sandbox-escape,top-navigation-always,top-navigation-redundant,custom-protocols-redundant');
assert.equal(all.duplicates, '');

// ---- Note wording and fixed order.
function noteText(input, code) {
  const found = run(input).notes.find((item) => item.code === code);
  return found ? found.message : null;
}
assert.equal(noteText({attribute: 'absent', value: ''}, 'missing-attribute'),
  'No sandbox attribute: the frame is not sandboxed at all.');
assert.equal(noteText({attribute: 'absent', value: 'allow-scripts'}, 'value-ignored'),
  'The sandbox value is ignored because the attribute is absent.');
assert.equal(noteText({attribute: 'present', value: 'allow-alerts'}, 'unknown-tokens'),
  'Ignored unknown token: allow-alerts.');
assert.equal(noteText({attribute: 'present', value: 'allow-alerts allow-popup'}, 'unknown-tokens'),
  'Ignored unknown tokens: allow-alerts, allow-popup.');
assert.equal(noteText({attribute: 'present', value: 'allow-forms allow-forms'}, 'duplicate-tokens'),
  'Repeated token has no extra effect: allow-forms.');
assert.equal(noteText({attribute: 'present', value: 'allow-forms allow-scripts allow-forms allow-scripts'}, 'duplicate-tokens'),
  'Repeated tokens have no extra effect: allow-forms, allow-scripts.');
assert.equal(noteText({attribute: 'present', value: 'allow-scripts allow-same-origin'}, 'sandbox-escape'),
  'allow-scripts with allow-same-origin lets a same-origin frame remove its own sandbox attribute and reload itself, so the sandbox no longer contains it.');
assert.equal(noteText({attribute: 'present', value: 'allow-top-navigation'}, 'top-navigation-always'),
  'allow-top-navigation lets the frame replace the top-level page at any time, without a user gesture.');
assert.equal(noteText({attribute: 'present', value: 'allow-top-navigation allow-top-navigation-by-user-activation'}, 'top-navigation-redundant'),
  'allow-top-navigation-by-user-activation has no effect when allow-top-navigation is also present; the spec calls that pair non-conformant.');
assert.equal(noteText({attribute: 'present', value: 'allow-popups'}, 'popups-inherit'),
  'Windows the frame opens with allow-popups keep the same sandbox restrictions unless you add allow-popups-to-escape-sandbox.');
assert.equal(noteText({attribute: 'present', value: 'allow-popups allow-popups-to-escape-sandbox'}, 'popups-inherit'), null,
  'allow-popups-to-escape-sandbox clears the inheritance note');
assert.equal(noteText({attribute: 'present', value: 'allow-popups allow-top-navigation-to-custom-protocols'}, 'custom-protocols-redundant'),
  'allow-top-navigation-to-custom-protocols is redundant here: allow-popups or allow-top-navigation already lifts the custom-protocols flag.');
assert.equal(noteText({attribute: 'present', value: 'allow-top-navigation-to-custom-protocols'}, 'custom-protocols-redundant'), null,
  'the custom-protocols token alone is not redundant');
assert.equal(noteText({attribute: 'present', value: 'allow-storage-access-by-user-activation'}, 'storage-access-needs'),
  'Storage Access API requests from the frame also need allow-scripts and allow-same-origin.');
assert.equal(noteText({attribute: 'present', value: 'allow-scripts allow-same-origin allow-storage-access-by-user-activation'}, 'storage-access-needs'), null,
  'scripts and same-origin clear the storage note');
const combo = run({attribute: 'present', value: 'allow-scripts allow-same-origin allow-top-navigation allow-top-navigation-by-user-activation allow-popups allow-alerts allow-alerts'});
assert.equal(combo.noteCodes,
  'unknown-tokens,duplicate-tokens,sandbox-escape,top-navigation-always,top-navigation-redundant,popups-inherit',
  'notes keep their fixed order');
assert.equal(run({attribute: 'present', value: 'allow-scripts allow-forms'}).noteCodes, '', 'no notes for a quiet combination');

// ---- Catalog replay: every case in the shipped record.
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const entry = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(entry, 'catalog record missing');
assert.equal(entry.name, 'iframe sandbox Attribute Explainer', 'name');
assert.equal(entry.category, 'Security', 'category');
assert.equal(entry.subcategory, 'Analysis & validation', 'subcategory');
assert.equal(entry.risk, 'low', 'risk');
assert.equal(entry.maturity, 'draft', 'maturity');
assert.equal(entry.listed, true, 'listed');
assert.equal(entry.reviewedAt, null, 'not reviewed yet');
assert.ok(entry.method.length > 1500, 'the method explains the flags, tokens and limits');
assert.ok(entry.guidance.length > 100 && entry.guidance.length < 520, 'guidance stays concise');
assert.equal(entry.sources.length, 4, 'four sources');
for (const source of entry.sources) {
  assert.ok(source.title && source.title.length > 20, 'source title names the part used');
  assert.ok(/^https:\/\//.test(source.url), 'source URL is an absolute https URL');
  assert.ok(/html\.spec\.whatwg\.org|developer\.mozilla\.org/.test(source.url), 'source is a primary standard or MDN');
}
assert.equal(entry.testCases.length, 30, 'all catalog cases shipped');
const kinds = (kind) => entry.testCases.filter((testCase) => testCase.kind === kind).length;
assert.equal(kinds('golden'), 12, 'golden cases');
assert.equal(kinds('boundary'), 12, 'boundary cases');
assert.equal(kinds('validation'), 6, 'validation cases');
const resultKeys = Object.keys(run({attribute: 'present', value: ''}));
for (const testCase of entry.testCases) {
  assert.ok(testCase.name && testCase.kind, 'case has name and kind');
  assert.equal(testCase.expected.expectedError, undefined, 'this tool has no refusal cases');
  const result = run(testCase.input);
  for (const [key, value] of Object.entries(testCase.expected)) {
    assert.ok(resultKeys.includes(key), testCase.name + ' expects a real field: ' + key);
    assert.deepEqual(result[key], value, testCase.name + ' ' + key);
  }
}
assert.ok(entry.testCases.some((testCase) => testCase.input.attribute === 'absent'), 'a missing-attribute case ships');
assert.ok(entry.testCases.some((testCase) => testCase.input.value === TOKENS.join(' ')), 'the all-token case ships');

// ---- Uniqueness: no other record claims this slug, name, alias or capability.
const keyOwners = new Map();
for (const tool of catalog.tools) {
  for (const key of [tool.slug, tool.name].concat(tool.aliases || [])) {
    const folded = String(key).toLowerCase();
    if (!keyOwners.has(folded)) keyOwners.set(folded, new Set());
    keyOwners.get(folded).add(tool.slug);
  }
}
for (const key of [entry.slug, entry.name].concat(entry.aliases)) {
  assert.deepEqual(Array.from(keyOwners.get(String(key).toLowerCase())), [slug], 'catalog key is unique: ' + key);
}
assert.equal(new Set(entry.aliases).size, entry.aliases.length, 'aliases are internally unique');
assert.equal(new Set(entry.tags).size, entry.tags.length, 'tags are internally unique');
for (const tag of ['security', 'iframe', 'sandbox', 'html', 'web-security', 'analysis-validation']) {
  assert.ok(entry.tags.includes(tag), 'new tag present: ' + tag);
}
const capability = /iframe sandbox|sandbox attribute|allow-scripts|allow-same-origin|allow-top-navigation|allow-popups-to-escape|sandboxing flag/;
for (const tool of catalog.tools) {
  if (tool.slug === slug) continue;
  const haystack = [tool.slug, tool.name, (tool.aliases || []).join(' '), tool.description].join(' ').toLowerCase();
  assert.ok(!capability.test(haystack), 'no duplicate iframe sandbox capability: ' + tool.slug);
}

// ---- Counts the release ships.
assert.equal(catalog.tools.length, 3090, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2828, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Security').length, 80, 'Security count');

// ---- The page stays self-contained, offline, keyboard accessible and mobile safe.
assert.ok(!/fetch\(|XMLHttpRequest|localStorage|sessionStorage|indexedDB/.test(html), 'page must not use the network or storage');
assert.ok(!/<script[^>]+src="https?:/i.test(html), 'page must not load remote scripts');
assert.ok(!/<link[^>]+href="https?:/i.test(html), 'page must not load remote styles');
assert.ok(!/https?:\/\/(?!www\.w3\.org\/)/.test(html), 'page must not link off-site');
assert.ok(html.includes('<form id="sandbox-form"'), 'form missing');
assert.ok(html.includes('<div id="site-header"></div>'), 'shared header hook missing');
assert.ok(html.includes('aria-live="polite"'), 'result region must be announced');
assert.ok(!/\son[a-z]+\s*=/i.test(html), 'page must not use inline event handlers');
assert.ok(!/type="hidden"/i.test(html), 'no hidden inputs');
assert.equal((html.match(/<button /g) || []).length, 2, 'one action and one reset button');
assert.ok(!/autocomplete="on"/.test(html), 'inputs are not autocompleted');
for (const id of ['attribute', 'value']) {
  assert.ok(html.includes('id="' + id + '"'), 'control ' + id + ' missing');
  assert.ok(new RegExp('<label[^>]+for="' + id + '"').test(html), 'label for ' + id + ' missing');
}
assert.ok(/<input id="value"[^>]*maxlength="500"/.test(html), 'the token field caps its length');
assert.ok(/<input id="value"[^>]*placeholder="allow-scripts allow-same-origin"/.test(html), 'the token field shows an example');
assert.ok(html.includes('<option value="present" selected>'), 'the present state is the default option');
const htmlIds = Array.from(html.matchAll(/\sid="([^"]+)"/g), (match) => match[1]);
assert.equal(new Set(htmlIds).size, htmlIds.length, 'no duplicate ids');
assert.ok(html.includes('HTML Living Standard') && html.includes('parse a sandboxing directive'), 'the note names the algorithm');
assert.ok(html.includes('16 flags'), 'the note states the flag count');
assert.ok(html.includes('allow-storage-access-by-user-activation'), 'the note names the storage token');
assert.ok(html.includes('permissions-policy-builder') && html.includes('content-security-policy-builder'), 'the note links the neighbouring tools');
assert.ok(html.includes('Not sandboxed') && html.includes('Fully sandboxed') && html.includes('of 16 restrictions apply'), 'the headline states ship');
assert.ok(html.includes('No sandbox attribute: scripts, same-origin, forms, popups and navigation are all allowed.'), 'the absent headline sub states');
assert.ok(html.includes('An empty sandbox value applies all 16 restrictions.'), 'the empty-value sub states');
assert.ok(html.includes('No recognized token: the value has no effect and all 16 restrictions apply.'), 'the unknown-only sub states');
assert.ok(html.includes('What the frame may do') && html.includes('Storage Access API') && html.includes('Tokens, left to right'), 'the result sections ship');
assert.ok(!html.includes('\u0000'), 'no NUL bytes in the page');
assert.ok(!/NaN|Infinity/.test(html), 'no NaN or Infinity literals in the page');

console.log('iframe sandbox explainer: ' + entry.testCases.length + ' catalog cases, '
  + swept + ' exhaustive subsets, ' + shuffled + ' shuffled trials and the offline contract pass');
