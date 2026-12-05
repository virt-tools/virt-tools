/* JSON5 and JSONC to strict JSON: the accepted syntax (comments, unquoted
   keys, single quotes, trailing commas, hex and signed numbers, Infinity and
   NaN, escapes, BOM), the error messages with their line and column, a
   randomised round trip against an independent JSON5 writer, the catalog
   replay and the page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'json5-jsonc-converter';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* json5-core:start */';
const endMarker = '/* json5-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(core), 'the core stays free of DOM access');
const C = vm.runInThisContext('(function(){\n' + core + '\nreturn Json5Core;\n})', { filename: 'json5-core.js' })();
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record exists');

const convert = (source, options) => JSON.parse(JSON.stringify(C.convert(source, options)));
const failure = (source) => {
  try { C.convert(source); } catch (error) { return error.message; }
  return null;
};
const normal = (value) => JSON.parse(JSON.stringify(value));

// ---- An independent JSON5 writer. It builds the document and the JavaScript
// value it must stand for in the same pass, and counts every feature it used,
// so both the output and the statistics have an oracle outside the parser.
function makeWriter(seed) {
  let state = seed >>> 0;
  const random = () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 4294967296;
  };
  const chance = (p) => random() < p;
  const features = { comments: 0, trailingCommas: 0, unquotedKeys: 0, singleQuotedStrings: 0, hexNumbers: 0 };
  const KEYS = ['name', 'count', 'enabled', 'items', 'nested'];
  const WORDS = ['alpha', 'beta', "it's", 'back\\slash', 'line\nbreak', 'quote"inside', ''];

  function comment() {
    if (!chance(0.3)) return '';
    features.comments += 1;
    return chance(0.5) ? '/* note */' : '// note\n';
  }

  function stringLiteral(text) {
    if (chance(0.5)) {
      features.singleQuotedStrings += 1;
      return "'" + text.replace(/\\/g, '\\\\').replace(/'/g, "\\'").replace(/\n/g, '\\n') + "'";
    }
    return JSON.stringify(text);
  }

  function numberLiteral() {
    const kind = Math.floor(random() * 5);
    if (kind === 0) {
      const number = Math.floor(random() * 256);
      features.hexNumbers += 1;
      return { text: '0x' + number.toString(16).toUpperCase(), value: number };
    }
    if (kind === 1) {
      const number = -Math.floor(random() * 50) - 1;
      return { text: String(number), value: number };
    }
    if (kind === 2) return { text: '+7', value: 7 };
    if (kind === 3) return { text: '.5', value: 0.5 };
    return { text: '2.5e2', value: 250 };
  }

  function node(depth) {
    const kind = depth > 2 ? Math.floor(random() * 3) : Math.floor(random() * 6);
    if (kind === 0) {
      const text = WORDS[Math.floor(random() * WORDS.length)];
      return { text: stringLiteral(text), value: text };
    }
    if (kind === 1) return numberLiteral();
    if (kind === 2) {
      const truth = chance(0.5);
      return truth ? { text: 'true', value: true } : { text: 'null', value: null };
    }
    if (kind === 3) {
      const count = Math.floor(random() * 3);
      const parts = [];
      const values = [];
      for (let index = 0; index < count; index += 1) {
        const child = node(depth + 1);
        parts.push(comment() + child.text);
        values.push(child.value);
      }
      const trailing = count > 0 && chance(0.4);
      if (trailing) features.trailingCommas += 1;
      const body = parts.map((part, index) => part + (index < parts.length - 1 || trailing ? ',' : '')).join(' ');
      return { text: '[' + comment() + (body ? ' ' + body + ' ' : '') + ']', value: values };
    }
    if (kind === 4) {
      const keys = KEYS.slice(0, Math.floor(random() * 3));
      const parts = [];
      const value = {};
      for (const key of keys) {
        const child = node(depth + 1);
        features.unquotedKeys += 1;
        parts.push(comment() + key + comment() + ': ' + child.text);
        value[key] = child.value;
      }
      const trailing = parts.length > 0 && chance(0.4);
      if (trailing) features.trailingCommas += 1;
      const body = parts.map((part, index) => part + (index < parts.length - 1 || trailing ? ',' : '')).join(' ');
      return { text: '{' + comment() + (body ? ' ' + body + ' ' : '') + '}', value };
    }
    return { text: JSON.stringify('plain'), value: 'plain' };
  }

  return { node, features };
}

// ---- Randomised round trip: 200 documents, each with its own feature mix.
let roundTrips = 0;
let countedFeatures = 0;
for (let seed = 1; seed <= 200; seed += 1) {
  const writer = makeWriter(seed * 7919);
  const document = writer.node(0);
  const result = convert(document.text);
  assert.deepEqual(JSON.parse(result.json), normal(document.value), 'round trip seed ' + seed);
  assert.equal(result.warnings.length, 0, 'no warnings for plain values, seed ' + seed);
  assert.equal(result.stats.comments, writer.features.comments, 'comment count, seed ' + seed);
  assert.equal(result.stats.trailingCommas, writer.features.trailingCommas, 'trailing comma count, seed ' + seed);
  assert.equal(result.stats.unquotedKeys, writer.features.unquotedKeys, 'unquoted key count, seed ' + seed);
  assert.equal(result.stats.singleQuotedStrings, writer.features.singleQuotedStrings, 'single quote count, seed ' + seed);
  assert.equal(result.stats.hexNumbers, writer.features.hexNumbers, 'hex count, seed ' + seed);
  assert.equal(result.stats.duplicateKeys, 0, 'no duplicate keys, seed ' + seed);
  countedFeatures += 1;
  roundTrips += 1;
  // Strict JSON must be a fixed point of the converter.
  assert.equal(convert(result.json).json, result.json, 'strict JSON is idempotent, seed ' + seed);
}
assert.ok(roundTrips === 200 && countedFeatures === 200, 'two hundred documents round-tripped');

// ---- Indent options: 2 spaces by default, 4 on request, minified on zero.
assert.equal(convert('{a:1}').json, '{\n  "a": 1\n}');
assert.equal(convert('{a:1}', { indent: 4 }).json, '{\n    "a": 1\n}');
assert.equal(convert('{a: 1, b: [2, 3]}', { indent: 0 }).json, '{"a":1,"b":[2,3]}');
assert.equal(convert('{a: 1}', { indent: 99 }).indent, 2, 'an unknown indent falls back to two spaces');

// ---- Warnings: Infinity and NaN become null; duplicate keys keep the last.
const special = convert('{a: Infinity, b: -Infinity, c: NaN}');
assert.equal(special.json, '{\n  "a": null,\n  "b": null,\n  "c": null\n}');
assert.equal(special.stats.specialNumbers, 3);
assert.equal(special.warnings.length, 1);
assert.ok(/written as null/.test(special.warnings[0]), 'the null replacement is announced');
const duplicates = convert('{a: 1, a: 2, a: 3}');
assert.equal(duplicates.json, '{\n  "a": 3\n}');
assert.equal(duplicates.stats.duplicateKeys, 2);
assert.ok(/duplicate keys kept the last value/i.test(duplicates.warnings[0]), 'the last value wins and is announced');

// ---- Escapes: hex, six-digit and braced Unicode, line continuation, the
// ECMAScript escapes JSON lacks, and a raw tab that JSON would reject.
const escapes = convert("{a: '\\x41\\u00e9\\u{1F600}', b: 'one\\\ntwo', c: 'tab\there'}");
assert.equal(JSON.parse(escapes.json).a, 'A\u00e9\u{1F600}');
assert.equal(JSON.parse(escapes.json).b, 'onetwo');
assert.equal(JSON.parse(escapes.json).c, 'tab\there');
assert.equal(escapes.stats.singleQuotedStrings, 3);
assert.ok(!/[\x00-\x08\x0b\x0c\x0e-\x1f]/.test(escapes.json), 'the output escapes control characters');

// ---- Error positions are counted from the real text, including CRLF and
// multi-line documents.
assert.equal(failure('{\r\n  a: 1,\r\n  b 2\r\n}'),
  'Line 3, column 5: expected a colon after the property name "b".');
assert.equal(failure('{\n  a: 1,\n  b: [1, 2\n}'),
  'Line 4, column 1: expected \',\' or \']\' after the value, found \'}\'.');

// ---- The nesting ceiling is a refusal, not a crash; 150 levels still convert.
const nest = (levels) => '['.repeat(levels) + '1' + ']'.repeat(levels);
assert.equal(failure(nest(C.maxDepth + 1)), 'This document nests deeper than 200 levels.');
assert.ok(convert(nest(150)).json.length > 300, 'a 150-level document converts');
assert.equal(C.maxDepth, 200, 'the ceiling is 200');

// ---- The size ceiling is a refusal with a clear message.
const huge = 'x'.repeat(C.maxChars + 1);
assert.equal(failure(huge), 'This document is larger than 2,000,000 characters; convert a smaller file.');

// ---- The example is valid JSON5 and demonstrates the features.
const example = convert(C.example());
assert.equal(example.stats.comments, 3, 'the example carries three comments');
assert.equal(example.stats.unquotedKeys, 8, 'the example uses eight unquoted keys');
assert.equal(JSON.parse(example.json).port, 8080);
assert.equal(JSON.parse(example.json).retries, 3);
assert.equal(JSON.parse(example.json).ratio, 0.75);
assert.equal(JSON.parse(example.json).limits.burst, null);

// ---- Catalog replay: every recorded case against the shipped core.
const kinds = (kind) => record.testCases.filter((testCase) => testCase.kind === kind).length;
assert.equal(kinds('golden'), 10, 'ten golden cases');
assert.equal(kinds('boundary'), 8, 'eight boundary cases');
assert.equal(kinds('validation'), 11, 'eleven validation cases');
let replayed = 0;
for (const testCase of record.testCases) {
  if (testCase.kind === 'validation') {
    assert.equal(failure(testCase.input.source), testCase.expectedError, testCase.name);
    replayed += 1;
    continue;
  }
  const actual = convert(testCase.input.source, testCase.input.options);
  assert.equal(actual.json, testCase.expected.json, testCase.name + ' json');
  replayed += 1;
  for (const [key, expected] of Object.entries(testCase.expected.stats || {})) {
    assert.equal(actual.stats[key], expected, testCase.name + ' ' + key);
    replayed += 1;
  }
  if (typeof testCase.expected.warnings === 'number') {
    assert.equal(actual.warnings.length, testCase.expected.warnings, testCase.name + ' warnings');
    replayed += 1;
  }
}

// ---- Slug, name and aliases are unique across every record.
const owners = new Map();
for (const tool of catalog.tools) {
  for (const key of [tool.slug, tool.name].concat(tool.aliases || [])) {
    const folded = String(key).toLowerCase();
    if (!owners.has(folded)) owners.set(folded, new Set());
    owners.get(folded).add(tool.slug);
  }
}
for (const key of [record.slug, record.name].concat(record.aliases)) {
  assert.deepEqual(Array.from(owners.get(String(key).toLowerCase())), [slug], 'catalog key is unique: ' + key);
}
assert.equal(new Set(record.aliases).size, record.aliases.length, 'aliases are internally unique');
assert.equal(new Set(record.tags).size, record.tags.length, 'tags are internally unique');
for (const tag of ['encoding', 'json5', 'jsonc', 'json', 'conversion']) {
  assert.ok(record.tags.includes(tag), 'tag present: ' + tag);
}
assert.equal(record.category, 'Encoding', 'Encoding category');
assert.equal(record.risk, 'low', 'risk stays low: the page only parses text');
assert.equal(record.maturity, 'draft', 'maturity is draft like the other new converters');
assert.ok(record.sources.length >= 2, 'the JSON5 and JSON sources are cited');
assert.ok(record.sources.every((source) => /^https:\/\//.test(source.url)), 'sources are https');
assert.equal(catalog.tools.length, 2745, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2484, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Encoding').length, 66, 'Encoding count');

// ---- Page contract: shared assets, labelled controls, no storage or network.
const markupIds = [...html.matchAll(/\sid="([^"]+)"/g)].map((match) => match[1]);
assert.equal(new Set(markupIds).size, markupIds.length, 'no duplicate element ids');
const requestedIds = [...html.matchAll(/getElementById\("([^"]+)"\)/g)].map((match) => match[1]);
assert.ok(requestedIds.length >= 5, 'the page looks up its controls');
for (const id of requestedIds) assert.ok(markupIds.includes(id), 'script looks up a missing element id: ' + id);
assert.ok(/<label for="source">/.test(html), 'the source field has a label');
assert.ok(/<label for="indent">/.test(html), 'the indent select has a label');
assert.ok(/<textarea id="source"/.test(html), 'the document is pasted into a textarea');
assert.ok(/rows="8"/.test(html), 'the textarea starts at eight rows');
assert.ok(/<select id="indent">/.test(html), 'the indent is a select');
assert.ok(/aria-live="polite"/.test(html), 'results are announced');
assert.ok(/role="alert"/.test(html), 'errors are announced');
assert.ok(/\/assets\/style\.css/.test(html), 'shared stylesheet');
assert.ok(/\/assets\/theme-init\.js/.test(html) && /\/assets\/app\.js/.test(html), 'shared scripts');
assert.ok(/<main>/.test(html) && /<h1>/.test(html), 'landmark and heading');
assert.ok(/min-height:44px/.test(html), 'controls keep a touch-sized target');
assert.ok(/focus-visible/.test(html), 'keyboard focus is visible');
assert.ok(/pre-wrap/.test(html), 'the JSON wraps instead of clipping');
assert.ok(/overflow-wrap:anywhere/.test(html), 'long tokens wrap');
assert.equal((html.match(/<textarea/g) || []).length, 1, 'one textarea');
assert.ok(/C\.example\(\)/.test(html), 'the page loads its example');
assert.ok(!/fetch\s*\(|XMLHttpRequest|localStorage|sessionStorage|indexedDB|sendBeacon|new Function|eval\s*\(/.test(html),
  'no network, storage or dynamic evaluation');
assert.ok(!/https?:\/\//.test(html), 'no external URLs');
assert.ok(!/<img\b|<iframe\b|@import/.test(html), 'no foreign assets');
assert.ok(!/[^\x00-\x7F]/.test(html), 'the page source stays ASCII');

console.log('json5 jsonc converter: ' + roundTrips + ' randomised round trips, ' + replayed
  + ' catalog fields replayed, ' + record.testCases.length + ' catalog cases and the page contract pass');
