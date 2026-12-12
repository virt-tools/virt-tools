/* AIS NMEA message decoder: the sentence layer, the six-bit armoring, the
   fragment joining and the bit fields of the position, base-station, static,
   Class B, aid-to-navigation and long-range reports. The fixtures beside the
   catalog cases were produced with pyais, so the field offsets are checked
   against an independent implementation rather than against this page. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'ais-nmea-decoder';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const start = html.indexOf('/* ais-core:start */');
const end = html.indexOf('/* ais-core:end */');
assert.ok(start > -1 && end > start, 'ais core markers missing');
const core = html.slice(start, end + '/* ais-core:end */'.length);
assert.ok(!/document\.|window\.|localStorage|fetch\(|XMLHttpRequest|atob\(/.test(core), 'the core stays free of DOM and network access');
const C = vm.runInThisContext('(function(){\n' + core + '\nreturn AisCore;\n})', { filename: 'ais-core.js' })();

const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record exists');
assert.equal(catalog.tools.filter((tool) => tool.slug === slug).length, 1, 'the slug appears once');

const decodeFields = (text) => {
  const result = C.decode(text);
  const map = {};
  for (const field of result.messages[0].fields) map[field.key] = field.value;
  return map;
};
const failure = (text) => {
  try { C.decode(text); } catch (error) { return error.message; }
  return null;
};

// ---- Fixtures from pyais-generated sentences: expected values come from pyais.
const fixtures = [
  {
    sentences: ['!AIVDM,1,1,,B,152CKa4PCcCBLFfc08FQL1nDR000,0*1A'],
    expected: { mmsi: '337959844', navStatus: 'Constrained by draught', turn: 'more than 5°/30 s to port',
      speed: '23.5 kn', accuracy: 'low (over 10 m)', lon: '177.724228° W', lat: '75.151510° N',
      course: '36.8°', heading: '59°', second: '10 s', raim: 'in use' }
  },
  {
    sentences: ['!AIVDM,2,1,0,B,54ao0o01g42CTP7C?;5<D6098DE`F3800000000t;87G<Laj3aD3lU83i`4l,0*4D',
      '!AIVDM,2,2,0,B,0BCP0000008,2*4E'],
    expected: { mmsi: '312328412', imo: '7278628', callsign: '9HA4321', shipName: 'SEA BREEZE 2',
      shipType: 'Passenger (60)', dimBow: '89 m', dimStern: '7 m', epfd: 'Surveyed',
      eta: 'Feb 19, 18:03 UTC', draught: '16.5 m', destination: 'PORT OF SPAIN', dte: 'not ready' }
  },
  {
    sentences: ['!AIVDM,1,1,,B,B9>TiGh0>fWsI3FwRUI0ao>Pp000,0*2B'],
    expected: { mmsi: '619262303', speed: '5.8 kn', lon: '76.958497° W', lat: '62.964763° S',
      course: '103.4°', heading: '238°', band: '12.5 kHz', msg22: 'accepted', assigned: 'assigned', raim: 'not in use' }
  },
  {
    sentences: ['!AIVDM,1,1,,B,C4Gr3kP0RR0hKkRu<>Trn8hPFB``Bf2F:00000000000BR893R3P,0*07'],
    expected: { mmsi: '293503950', speed: '13.8 kn', lon: '112.509398° E', lat: '20.664708° N',
      shipName: 'KITTIWAKE', shipType: 'Pleasure craft (37)', dimStern: '18 m', epfd: 'GPS', raim: 'in use' }
  },
  {
    sentences: ['!AIVDM,1,1,,B,K9VkjnVaT<Lu6Mm2,0*2C'],
    expected: { mmsi: '644674266', lon: '175.7050° W', lat: '41.5800° S', speed: '59 kn',
      course: '336°', gnss: 'current GNSS' }
  },
  {
    sentences: ['!AIVDM,1,1,,B,;02g7AAv`J<WBwA3V7lwTkA02000,0*0A'],
    expected: { mmsi: '002869061', utcDate: '2026-01-20 12:39:18 UTC', epfd: 'GPS', raim: 'in use',
      lon: '10.255035° W', lat: '19.235498° S' }
  }
];
for (const fixture of fixtures) {
  const map = decodeFields(fixture.sentences.join('\n'));
  for (const [key, value] of Object.entries(fixture.expected)) {
    assert.equal(map[key], value, 'fixture field ' + key);
  }
}

// ---- Sentence layer: armoring, checksums and fragment handling.
assert.equal(C.unarmor('0', 0), '000000');
assert.equal(C.unarmor('w', 0), '111111');
assert.equal(C.unarmor('0w', 0), '000000111111');
assert.equal(C.unarmor('15M', 0), '000001000101011101');
const parsed = C.parseSentences('!AIVDM,1,1,,A,15M67F@01so?Vt@EWFs1j1KDP000,0*0A');
assert.equal(parsed.length, 1);
assert.equal(parsed[0].checksumOk, true);
assert.equal(parsed[0].talker, 'AI');
assert.equal(parsed[0].kind, 'VDM');
const tagParsed = C.parseSentences('\\s:rORBCOMM0001,c:1728304500*5A\\!AIVDM,1,1,,A,15M67F@01so?Vt@EWFs1j1KDP000,0*0A');
assert.equal(tagParsed[0].tag, 's:rORBCOMM0001,c:1728304500*5A');
const sample = C.decode(C.SAMPLE);
assert.deepEqual(sample.messages.map((message) => message.type), [1, 5, 18]);
assert.equal(sample.messages[0].bits, 168);
assert.equal(sample.messages[1].bits, 424);
assert.equal(sample.messages[1].fragments, 2);
assert.equal(sample.warnings.length, 0);

// ---- A duplicated fragment does not produce a second message.
const duplicated = C.decode('!AIVDM,2,1,0,A,539S:J02;H;p@48<@01@E=B1HE=<Dh0000000016?0N<=7<BNEB0C@UDQh00,0*35\n'
  + '!AIVDM,2,1,0,A,539S:J02;H;p@48<@01@E=B1HE=<Dh0000000016?0N<=7<BNEB0C@UDQh00,0*35\n'
  + '!AIVDM,2,2,0,A,00000000000,2*24');
assert.equal(duplicated.count, 1);

// ---- Catalog record, counts and cases.
assert.equal(catalog.tools.length, 2912, 'catalog total');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2650, 'public total');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Oil, Gas & Marine Engineering').length, 73, 'Oil, Gas & Marine count');
assert.equal(record.name, 'AIS NMEA Message Decoder');
assert.equal(record.category, 'Oil, Gas & Marine Engineering');
assert.equal(record.subcategory, 'Analysis & validation');
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.equal(record.reviewedAt, null);
assert.equal(record.listed, true);
assert.ok(record.tags.includes('aivdm') && record.tags.includes('mmsi'), 'protocol tags');
assert.equal(record.sources.length, 2, 'two citations');
for (const source of record.sources) {
  assert.ok(/^https:\/\//.test(source.url), 'citation URL is absolute');
  assert.ok(source.title.length > 30, 'citation title names the document and the part used');
}
assert.ok(/AIVDM/.test(record.sources[0].title), 'first citation is the protocol decoding document');
const kinds = record.testCases.reduce((acc, testCase) => {
  acc[testCase.kind] = (acc[testCase.kind] || 0) + 1;
  return acc;
}, {});
assert.ok(kinds.golden >= 10, 'golden cases');
assert.ok(kinds.boundary >= 5, 'boundary cases');
assert.ok(kinds.validation >= 10, 'validation cases');

let replayed = 0;
for (const testCase of record.testCases) {
  const text = testCase.input.text;
  if (testCase.expected.error) {
    assert.equal(failure(text), testCase.expected.error, 'refusal: ' + testCase.name);
    replayed += 1;
    continue;
  }
  const result = C.decode(text);
  if (Object.prototype.hasOwnProperty.call(testCase.expected, 'count')) {
    assert.equal(result.count, testCase.expected.count, testCase.name + ': count');
  } else {
    assert.equal(result.count, 1, testCase.name + ': one message');
  }
  if (Object.prototype.hasOwnProperty.call(testCase.expected, 'warnings')) {
    assert.equal(result.warnings.length, testCase.expected.warnings, testCase.name + ': warnings');
  }
  if (Object.prototype.hasOwnProperty.call(testCase.expected, 'messageWarnings')) {
    assert.equal(result.messages[0].warnings.length, testCase.expected.messageWarnings, testCase.name + ': message warnings');
  }
  if (testCase.expected.message) {
    assert.equal(result.messages[0].type, testCase.expected.message.type, testCase.name + ': type');
    assert.equal(result.messages[0].bits, testCase.expected.message.bits, testCase.name + ': bits');
  }
  if (testCase.expected.fields) {
    const map = {};
    for (const field of result.messages[0].fields) map[field.key] = field.value;
    for (const [key, value] of Object.entries(testCase.expected.fields)) {
      assert.equal(map[key], value, testCase.name + ': ' + key);
    }
  }
  if (testCase.expected.warningIncludes) {
    const all = result.warnings.concat(result.messages.length ? result.messages[0].warnings : []);
    assert.ok(all.some((text) => text.includes(testCase.expected.warningIncludes)), testCase.name + ': warning text');
  }
  replayed += 1;
}
assert.equal(replayed, record.testCases.length, 'every catalog case replayed');

// ---- Page contract: shared shell, one labelled input, keyboard-reachable actions.
assert.ok(html.includes('<script src="/assets/app.js"></script>'), 'shared shell');
assert.ok(html.includes('<div id="site-header"></div>'), 'injected header');
assert.ok(!/class="[^"]*\bback\b/.test(html), 'no page-level back link');
assert.ok(/<label for="sentences">/.test(html), 'the textarea is labelled');
assert.ok(html.includes('role="alert"') && html.includes('aria-live="polite"'), 'errors are announced');
assert.ok(html.includes('id="sample"') && html.includes('type="submit"'), 'decode and sample actions');
assert.ok(html.includes('min-height:44px'), 'touch targets');
assert.ok(html.includes('no storage, uploads or network access') || html.includes('sends, stores and uploads nothing'),
  'the page says what it does not do');
assert.ok(html.includes('/* ais-core:start */') && html.includes('/* ais-core:end */'), 'core markers');
assert.ok(html.includes('lang="en"'), 'document language');

console.log('ais decoder: ' + record.testCases.length + ' catalog cases, ' + fixtures.length + ' pyais fixtures, '
  + 'sentence-layer assertions');
