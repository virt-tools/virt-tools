/* Property List Converter: the XML grammar from Apple's DTD, the binary
   bplist00 object table, the JSON tags for dates, data and UIDs, the catalog
   replay and the page contract. The binary fixtures and their expected JSON
   come from Python's plistlib, so the decoder is checked against an
   independent implementation rather than against itself. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'plist-converter';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const start = html.indexOf('/* plist-core:start */');
const end = html.indexOf('/* plist-core:end */');
assert.ok(start > -1 && end > start, 'plist core markers missing');
const core = html.slice(start, end + '/* plist-core:end */'.length);
assert.ok(!/document\.|window\.|localStorage|fetch\(|XMLHttpRequest|atob\(|DOMParser/.test(core), 'the core stays free of DOM, network and host-only decoders');
const C = vm.runInThisContext('(function(){\n' + core + '\nreturn PlistCore;\n})', { filename: 'plist-core.js' })();

const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record exists');

const convert = (input) => C.calculate(input);
const failure = (input) => {
  try { C.calculate(input); } catch (error) { return error.message; }
  return null;
};
const jsonOf = (input) => JSON.parse(convert(input).text);

// ---- Fixtures written by Python plistlib (fmt=FMT_BINARY, sort_keys=False for XML).
const small = {
  binary: 'YnBsaXN0MDDSAQIDBFFhUWIQAaIFBhACEAMIDQ8RExYYAAAAAAAAAQEAAAAAAAAABwAAAAAAAAAAAAAAAAAAABo=',
  xml: '<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">\n<plist version="1.0">\n<dict>\n\t<key>a</key>\n\t<integer>1</integer>\n\t<key>b</key>\n\t<array>\n\t\t<integer>2</integer>\n\t\t<integer>3</integer>\n\t</array>\n</dict>\n</plist>\n',
  expected: { a: 1, b: [2, 3] }
};
const ints = {
  binary: 'YnBsaXN0MDDXAQIDBAUGBwgJCgsMDQ5SaTBUaTI1NVRpMjU2U2kzMlNpNjRWaTY1NTM1Vmk2NTUzNhAAEP8RAQASgAAAABMAAAEAAAAAABH//xIAAQAACBcaHyQoLDM6PD5BRk9SAAAAAAAAAQEAAAAAAAAADwAAAAAAAAAAAAAAAAAAAFc=',
  xml: '<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">\n<plist version="1.0">\n<dict>\n\t<key>i0</key>\n\t<integer>0</integer>\n\t<key>i255</key>\n\t<integer>255</integer>\n\t<key>i256</key>\n\t<integer>256</integer>\n\t<key>i65535</key>\n\t<integer>65535</integer>\n\t<key>i65536</key>\n\t<integer>65536</integer>\n\t<key>i32</key>\n\t<integer>2147483648</integer>\n\t<key>i64</key>\n\t<integer>1099511627776</integer>\n</dict>\n</plist>\n',
  expected: { i0: 0, i255: 255, i256: 256, i65535: 65535, i65536: 65536, i32: 2147483648, i64: 1099511627776 }
};
const floats = {
  binary: 'YnBsaXN0MDDTAQIDBAUGUWZRZ1FoIz/4AAAAAAAAI8ACAAAAAAAAIz561/KavK9ICA8RExUeJwAAAAAAAAEBAAAAAAAAAAcAAAAAAAAAAAAAAAAAAAAw',
  expected: { f: 1.5, g: -2.25, h: 1e-7 }
};
const nested = {
  binary: 'YnBsaXN0MDDSAQIDClVvdXRlclR0ZXh00QQFVWlubmVy0gYHCAlUZmxhZ1VpdGVtcwmgZwBoAOkAbABsAG8AICcTCA0TGBshJisxMjMAAAAAAAABAQAAAAAAAAALAAAAAAAAAAAAAAAAAAAAQg==',
  xml: '<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">\n<plist version="1.0">\n<dict>\n\t<key>outer</key>\n\t<dict>\n\t\t<key>inner</key>\n\t\t<dict>\n\t\t\t<key>flag</key>\n\t\t\t<true/>\n\t\t\t<key>items</key>\n\t\t\t<array/>\n\t\t</dict>\n\t</dict>\n\t<key>text</key>\n\t<string>h\u00e9llo \u2713</string>\n</dict>\n</plist>\n',
  expected: { outer: { inner: { flag: true, items: [] } }, text: 'h\u00e9llo \u2713' }
};
const date = {
  binary: 'YnBsaXN0MDDRAQJUd2hlbjNByGZw8gAAAAgLEAAAAAAAAAEBAAAAAAAAAAMAAAAAAAAAAAAAAAAAAAAZ',
  xml: '<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">\n<plist version="1.0">\n<dict>\n\t<key>when</key>\n\t<date>2026-12-12T01:59:00Z</date>\n</dict>\n</plist>\n',
  expected: { when: { '$date': '2026-12-12T01:59:00Z' } }
};
const data = {
  binary: 'YnBsaXN0MDDSAQIDBFRibG9iVHRleHREAAEC/1F4CA0SFxwAAAAAAAABAQAAAAAAAAAFAAAAAAAAAAAAAAAAAAAAHg==',
  expected: { blob: { '$data': 'AAEC/w==' }, text: 'x' }
};
const empty = {
  binary: 'YnBsaXN0MDDQCAAAAAAAAAEBAAAAAAAAAAEAAAAAAAAAAAAAAAAAAAAJ',
  xml: '<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">\n<plist version="1.0">\n<dict/>\n</plist>\n',
  expected: {}
};

// ---- Binary and XML decode against plistlib's own output.
for (const fixture of [small, ints, floats, nested, date, data, empty]) {
  const fromBinary = jsonOf({ source: fixture.binary, inputFormat: 'binary', outputFormat: 'json' });
  assert.deepEqual(fromBinary, fixture.expected, 'binary fixture');
}
for (const fixture of [small, ints, nested, date, empty]) {
  const fromXml = jsonOf({ source: fixture.xml, inputFormat: 'xml', outputFormat: 'json' });
  assert.deepEqual(fromXml, fixture.expected, 'xml fixture');
}

// ---- The XML writer reproduces plistlib's text for the forms plistlib writes the same way.
for (const fixture of [small, ints, nested, date, empty]) {
  const text = convert({ source: JSON.stringify(fixture.expected), inputFormat: 'json', outputFormat: 'xml' }).text;
  assert.equal(text, fixture.xml, 'xml writer matches plistlib');
}

// ---- Data is wrapped the way plutil and plistlib wrap it.
const dataXml = convert({ source: JSON.stringify(data.expected), inputFormat: 'json', outputFormat: 'xml' }).text;
assert.ok(dataXml.includes('\t<data>\n\tAAEC/w==\n\t</data>'), 'data is indented on its own lines');
assert.deepEqual(jsonOf({ source: dataXml, inputFormat: 'xml', outputFormat: 'json' }), data.expected, 'data round trip');

// ---- Binary to XML, then back, keeps every value.
for (const fixture of [small, ints, floats, nested, date, data, empty]) {
  const xmlText = convert({ source: fixture.binary, inputFormat: 'binary', outputFormat: 'xml' }).text;
  assert.deepEqual(jsonOf({ source: xmlText, inputFormat: 'xml', outputFormat: 'json' }), fixture.expected, 'binary to xml round trip');
}

// ---- Dates keep fractional seconds and the epoch conversion stays exact.
const dateCase = (source) => jsonOf({ source, inputFormat: 'xml', outputFormat: 'json' });
assert.deepEqual(dateCase('<plist version="1.0"><date>2001-01-01T00:00:00Z</date></plist>'), { '$date': '2001-01-01T00:00:00Z' });
assert.deepEqual(dateCase('<plist version="1.0"><date>1999-12-31T23:59:59Z</date></plist>'), { '$date': '1999-12-31T23:59:59Z' });

// ---- Catalog record and its cases.
assert.equal(catalog.tools.length, 2912, 'catalog total');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2650, 'public total');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Encoding').length, 73, 'Encoding count');
assert.equal(record.name, 'Property List Converter');
assert.equal(record.category, 'Encoding');
assert.equal(record.subcategory, 'Conversion');
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.equal(record.reviewedAt, null);
assert.equal(record.listed, true);
assert.ok(record.tags.includes('plist') && record.tags.includes('property-list'), 'format tags');
assert.equal(record.sources.length, 3, 'three citations');
for (const source of record.sources) {
  assert.ok(/^https:\/\//.test(source.url), 'citation URL is absolute');
  assert.ok(source.title.length > 30, 'citation title names the document and the part used');
}
assert.ok(/PropertyList-1\.0\.dtd/.test(record.sources[0].title), 'first citation is the DTD');
const kinds = record.testCases.reduce((acc, testCase) => {
  acc[testCase.kind] = (acc[testCase.kind] || 0) + 1;
  return acc;
}, {});
assert.ok(kinds.golden >= 10, 'golden cases');
assert.ok(kinds.boundary >= 5, 'boundary cases');
assert.ok(kinds.validation >= 10, 'validation cases');

let replayed = 0;
for (const testCase of record.testCases) {
  if (testCase.expectedError || (testCase.expected && testCase.expected.error)) {
    const message = failure(testCase.input);
    assert.equal(message, testCase.expectedError || testCase.expected.error, 'refusal: ' + testCase.name);
    replayed += 1;
    continue;
  }
  const result = convert(testCase.input);
  if (Object.prototype.hasOwnProperty.call(testCase.expected, 'json')) {
    assert.deepEqual(JSON.parse(result.text), testCase.expected.json, testCase.name + ': json');
  }
  if (Object.prototype.hasOwnProperty.call(testCase.expected, 'xml')) {
    assert.equal(result.text, testCase.expected.xml, testCase.name + ': xml');
  }
  replayed += 1;
}
assert.equal(replayed, record.testCases.length, 'every catalog case replayed');

// ---- Grammar details the DTD allows that a naive parser drops.
assert.deepEqual(jsonOf({
  source: '<?xml version="1.0" encoding="UTF-8"?>\n<!-- leading comment -->\n<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">\n<?pi ignored?>\n<plist version="1.0">\n<dict>\n\t<key>note</key>\n\t<string>a &amp; b &#x2713; &#10003; <![CDATA[<raw & text>]]></string>\n</dict>\n</plist>\n',
  inputFormat: 'xml',
  outputFormat: 'json'
}), { note: 'a & b \u2713 \u2713 <raw & text>' }, 'comments, DOCTYPE, PI, entities and CDATA');
assert.deepEqual(jsonOf({
  source: '<plist version="1.0"><dict><key>+7</key><integer>+7</integer></dict></plist>',
  inputFormat: 'xml',
  outputFormat: 'json'
}), { '+7': 7 }, 'signed integer');
assert.deepEqual(jsonOf({
  source: '<plist version="1.0"><real>.5</real></plist>',
  inputFormat: 'xml',
  outputFormat: 'json'
}), 0.5, 'leading-dot real');

// ---- Refusals outside the catalog set.
assert.equal(failure({ source: '', inputFormat: 'xml', outputFormat: 'json' }), 'Paste a property list to convert.');
assert.equal(failure({ source: '{"a":1}', inputFormat: 'xml', outputFormat: 'json' }), 'The source has no <plist> element. If it is JSON or base64, choose that source format.');
assert.equal(failure({ source: '<!DOCTYPE plist [<!ENTITY x "y">]><plist version="1.0"><string>&x;</string></plist>', inputFormat: 'xml', outputFormat: 'json' }), 'Entity declarations are not accepted; paste a property list without a custom DTD.');
assert.equal(failure({ source: '<plist version="1.0"><string>a</string><string>b</string></plist>', inputFormat: 'xml', outputFormat: 'json' }), 'The <plist> element must hold exactly one value, but it holds 2.');
assert.equal(failure({ source: '<plist version="1.0"><dict><integer>1</integer><string>x</string></dict></plist>', inputFormat: 'xml', outputFormat: 'json' }), 'A <dict> needs a <key> before each value, but found <integer>.');
assert.equal(failure({ source: '<plist version="1.0"><array><string>x</array></plist>', inputFormat: 'xml', outputFormat: 'json' }), 'The closing tag </array> does not match <string>.');
assert.equal(failure({ source: '<plist version="1.0"><real>one</real></plist>', inputFormat: 'xml', outputFormat: 'json' }), 'A <real> must be a floating-point number, but reads "one".');
assert.equal(failure({ source: '<plist version="1.0"><true>x</true></plist>', inputFormat: 'xml', outputFormat: 'json' }), 'A <true> element is empty, but carries text.');
assert.equal(failure({ source: '<plist version="1.0"><date>2026-13-40T99:00:00Z</date></plist>', inputFormat: 'xml', outputFormat: 'json' }), 'A <date> must be an ISO 8601 instant such as 2026-12-12T01:59:00Z, but reads "2026-13-40T99:00:00Z".');
assert.equal(failure({ source: '<plist version="1.0"><data>AAEC/w</data></plist>', inputFormat: 'xml', outputFormat: 'json' }), null, 'missing padding is tolerated');
assert.equal(failure({ source: '{"$date":"2026-12-12"}', inputFormat: 'json', outputFormat: 'xml' }), '$date must be an ISO 8601 instant such as 2026-12-12T01:59:00Z.');
assert.equal(failure({ source: '{"$data":"not base64!"}', inputFormat: 'json', outputFormat: 'xml' }), '$data contains a character that is not base64.');
assert.equal(failure({ source: '{"$date":"2026-12-12T01:59:00Z"}', inputFormat: 'json', outputFormat: 'xml' }), null, 'a tagged date is accepted');
assert.equal(failure({ source: 'AAAA', inputFormat: 'binary', outputFormat: 'json' }), 'That is too short to be a binary property list; a plist file is at least 40 bytes.');
assert.equal(failure({ source: '<plist version="1.0"><true/></plist>', inputFormat: 'binary', outputFormat: 'json' }), 'That is an XML property list; choose XML plist as the source format.');

// ---- A circular reference is refused rather than followed.
const circular = 'YnBsaXN0MDChAAgAAAAAAAABAQAAAAAAAAABAAAAAAAAAAAAAAAAAAAACg==';
assert.equal(failure({ source: circular, inputFormat: 'binary', outputFormat: 'json' }), 'The object table contains a circular reference.');

// ---- Randomised JSON to plist and back: the tree must survive exactly.
function randomTree(seed) {
  let state = seed >>> 0;
  const random = () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 4294967296;
  };
  const pick = (items) => items[Math.floor(random() * items.length)];
  const STRINGS = ['alpha', 'a & b', '<tag>', 'h\u00e9llo', '\u2713 check', '', 'line\nbreak', 'quote " and \'apostrophe\''];
  const KEYS = ['name', 'count', 'flag', 'items', 'nested', 'x', 'date-like'];
  function value(depth) {
    const kind = depth > 2 ? Math.floor(random() * 4) : Math.floor(random() * 6);
    if (kind === 0) return pick(STRINGS);
    if (kind === 1) return Math.floor(random() * 2000000) - 1000000;
    if (kind === 2) return Math.round(random() * 1000000) / 1000;
    if (kind === 3) return random() < 0.5;
    if (kind === 4) {
      const list = [];
      const length = Math.floor(random() * 4);
      for (let i = 0; i < length; i += 1) list.push(value(depth + 1));
      return list;
    }
    const object = {};
    const length = Math.floor(random() * 4);
    for (let i = 0; i < length; i += 1) object[KEYS[i]] = value(depth + 1);
    return object;
  }
  return value(0);
}
for (let seed = 1; seed <= 120; seed += 1) {
  const tree = randomTree(seed);
  const xmlText = convert({ source: JSON.stringify(tree), inputFormat: 'json', outputFormat: 'xml' }).text;
  const back = jsonOf({ source: xmlText, inputFormat: 'xml', outputFormat: 'json' });
  assert.deepEqual(back, tree, 'random tree ' + seed);
}

// ---- Depth ceilings.
let deep = '"x"';
for (let i = 0; i < 205; i += 1) deep = '[' + deep + ']';
assert.equal(failure({ source: deep, inputFormat: 'json', outputFormat: 'xml' }), 'This value is nested more than 200 levels deep.');

// ---- Page contract: shared assets, one input, two format selects, keyboard-reachable actions.
assert.ok(html.includes('<script src="/assets/app.js"></script>'), 'shared shell');
assert.ok(html.includes('<div id="site-header"></div>'), 'injected header');
assert.ok(!/class="[^"]*\bback\b/.test(html), 'no page-level back link');
assert.ok(html.includes('id="input-format"') && html.includes('id="output-format"'), 'format selects');
assert.ok(html.includes('<option value="xml" selected>XML plist</option>'), 'XML is the default source');
assert.ok(html.includes('<option value="binary">Binary plist (base64)</option>'), 'binary source');
assert.ok(html.includes('<option value="json">JSON</option>'), 'JSON source');
assert.ok(/<label for="source">/.test(html) && /<label for="input-format">/.test(html) && /<label for="output-format">/.test(html), 'every control is labelled');
assert.ok(html.includes('role="alert"') && html.includes('aria-live="polite"'), 'errors are announced');
assert.ok(html.includes('id="result"') && html.includes('id="copy"'), 'result and copy');
assert.ok(html.includes('min-height:44px'), 'touch targets');
assert.ok(/\.note\b/.test(html), 'the note explains the tag convention');
assert.ok(html.includes('no storage, uploads or network access'), 'the page says what it does not do');
assert.ok(html.includes('/* plist-core:start */') && html.includes('/* plist-core:end */'), 'core markers');

console.log('plist converter: ' + record.testCases.length + ' catalog cases, 7 plistlib fixtures, 120 random round trips');
