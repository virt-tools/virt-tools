/* METAR weather decoder: the coded groups against the published code forms,
   an independent flight-category and unit re-check, the refusals, the catalog
   cases, the uniqueness guards and the page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'metar-weather-decoder';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record exists');

const startMarker = '/* metar-core:start */';
const endMarker = '/* metar-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(core), 'the core stays free of DOM access');
const sandbox = { Math, Number, String, Object, JSON, RegExp, Array, module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = MetarCore;', sandbox);
const C = sandbox.module.exports;

const plain = (value) => JSON.parse(JSON.stringify(value));
const run = (report) => plain(C.decode(report));
const failure = (report) => {
  try { run(report); } catch (error) { return error.message; }
  return null;
};
const pick = (object, dotted) => dotted.split('.').reduce((value, key) => (value == null ? value : value[key]), object);

// ---- Exported contract.
assert.deepEqual(Object.keys(C).sort(),
  ['COVERS', 'COVER_MEANING', 'LIMITS', 'MESSAGES', 'SAMPLE', 'UNITS', 'decode', 'flightCategory', 'parseWeather']);
assert.equal(C.LIMITS.maxLength, 6000);
assert.equal(C.COVERS.BKN, 'Broken');
assert.equal(C.COVERS.VV, 'Vertical visibility');
assert.equal(C.UNITS.KT.toKmh, 1.852);
assert.deepEqual(plain(C.COVER_MEANING.FEW), '1-2 oktas');

// ---- The FAA 7-1-7 definitions, written independently of the page.
function category(ceilingFt, visSm) {
  const c = ceilingFt === undefined ? null : ceilingFt;
  const v = visSm === undefined ? null : visSm;
  if ((c !== null && c < 500) || (v !== null && v < 1)) return 'LIFR';
  if ((c !== null && c < 1000) || (v !== null && v < 3)) return 'IFR';
  if ((c !== null && c <= 3000) || (v !== null && v <= 5)) return 'MVFR';
  return 'VFR';
}
for (const ceiling of [null, 200, 499, 500, 999, 1000, 2999, 3000, 3001, 12000]) {
  for (const vis of [0.25, 0.99, 1, 2.99, 3, 4.9, 5, 5.1, 6, 10]) {
    assert.equal(C.flightCategory(ceiling, vis), category(ceiling, vis),
      'category for ceiling ' + ceiling + ' and visibility ' + vis);
  }
}

// ---- The present-weather grammar, one expectation per coded group.
const WEATHER = {
  '-RA': 'light rain',
  '+SN': 'heavy snow',
  BR: 'mist',
  FG: 'fog',
  HZ: 'haze',
  FU: 'smoke',
  VA: 'volcanic ash',
  TS: 'thunderstorm',
  '+TSRA': 'heavy thunderstorm with rain',
  TSRA: 'thunderstorm with rain',
  SHRA: 'rain showers',
  '-SHRA': 'light rain showers',
  '+SHSN': 'heavy snow showers',
  FZFG: 'freezing fog',
  FZRA: 'freezing rain',
  BLSN: 'blowing snow',
  MIFG: 'shallow fog',
  BCFG: 'patches of fog',
  VCSH: 'showers in the vicinity',
  VCFG: 'fog in the vicinity',
  '+TSRAGR': 'heavy thunderstorm with rain and hail',
  '-DZ': 'light drizzle',
  PL: 'ice pellets',
  SQ: 'squalls',
  FC: 'funnel cloud',
  UP: 'unknown precipitation'
};
for (const [code, expected] of Object.entries(WEATHER)) {
  const parsed = C.parseWeather(code);
  assert.ok(parsed, 'weather group parses: ' + code);
  assert.equal(parsed.text, expected, 'weather text for ' + code);
}
for (const notWeather of ['RAIN', 'R', 'VCF', 'ABC', '1234', '-', 'VC']) {
  assert.equal(C.parseWeather(notWeather), null, 'not a weather group: ' + notWeather);
}

// ---- Refusals.
assert.equal(failure(''), 'Enter a METAR report to decode.');
assert.equal(failure('  \n '), 'Enter a METAR report to decode.');
assert.equal(failure('K'.repeat(30)), 'No station identifier found at the start of the report.');
assert.equal(failure('TAF EGLL 121700Z 1218/1324 24010KT 9999 SCT030'),
  'This looks like a TAF forecast. This page decodes routine METAR and SPECI observations only.');
assert.equal(failure('KJFK 1218Z 21014KT 10SM SCT050'),
  'No observation time (DDHHMMZ) found after the station identifier.');
assert.equal(failure('KJFK 321851Z 21014KT 10SM SCT050'),
  'No observation time (DDHHMMZ) found after the station identifier.');
assert.equal(failure(' 121851Z 21014KT 10SM SCT050'),
  'No station identifier found at the start of the report.');
assert.equal(failure('METAR ' + 'KJFK 121851Z 21014KT 10SM '.repeat(400) + '24/17 A2992'),
  'That text is longer than 6000 characters. Paste one METAR report.');

// ---- Unit conversions and the ceiling rule, recomputed here.
const CONVERSION_REPORTS = [
  C.SAMPLE,
  'METAR EGLL 121850Z 24010KT 210V270 9999 -RA BKN012 OVC030 12/10 Q1008',
  'KORD 121851Z 09012G25KT 1/2SM +TSRA BR OVC008CB 22/21 A2985 RMK AO2 PK WND 09032/25 SLP132 P0012 T02220211',
  'SPECI KDCA 121905Z 00000KT M1/4SM FG VV002 15/15 A3001',
  'METAR YSSY 121900Z AUTO 18005KT CAVOK 21/12 Q1013 NOSIG',
  'KSEA 121853Z 19006KT 1 1/2SM -RA BR OVC007 09/08 A3012 RMK AO2 SLP201',
  'KDEN 121853Z 02008KT 3/4SM R35L/P6000FT -SN BR VV004 M03/M05 A3007',
  'CYYZ 121900Z 33008KT 15SM SCT040 05/M02 A3022 RMK SC3 SLP240',
  'LFPG 121830Z 22012KT 8000 -SHRA FEW015 SCT030 BKN060 14/11 Q1015 TEMPO 4000 SHRA',
  'KLAX 121853Z VRB03KT 6SM HZ SKC 25/14 A2996',
  'PHNL 121853Z 07012KT 10SM FEW025 SCT045 27/19 A3004 RMK AO2 SLP171 T02720189',
  'EDDF 121820Z 26008KT 5000 -RA FEW008 BKN015 OVC040 09/08 Q1004',
  'LEMD 121830Z 00000KT 9999 SCT035 18/09 Q1021 NOSIG',
  'RJTT 121900Z 02010KT 8000 BR FEW005 SCT010 BKN020 16/15 Q1012',
  'SBGR 121900Z 12006KT 9999 -DZ SCT008 BKN012 19/17 Q1018',
  'OMDB 121900Z 31008KT 6000 HZ NSC 31/18 Q1009'
];
const seen = new Set();
for (const report of CONVERSION_REPORTS) {
  const data = run(report);
  seen.add(data.station);
  if (data.visibility) {
    const fromMeters = data.visibility.meters === null ? null : data.visibility.meters / 1609.344;
    assert.ok(Math.abs(data.visibility.sm - fromMeters) < 0.02,
      'visibility SM matches metres for ' + data.station + ': ' + data.visibility.sm + ' vs ' + fromMeters);
    assert.ok(Math.abs(data.visibility.sm * 1.609344 - (data.visibility.meters / 1000)) < 0.05,
      'visibility km matches SM for ' + data.station);
  }
  if (data.altimeter) {
    assert.ok(Math.abs(data.altimeter.inHg - data.altimeter.hPa / 33.8639) < 0.02,
      'altimeter inHg matches hPa for ' + data.station);
  }
  const layers = data.sky.filter((layer) => ['BKN', 'OVC', 'VV'].includes(layer.cover) && layer.heightFt !== null);
  const expectedCeiling = layers.length ? Math.min(...layers.map((layer) => layer.heightFt)) : null;
  assert.equal(data.ceilingFt, expectedCeiling, 'ceiling is the lowest broken, overcast or vertical layer: ' + data.station);
  assert.equal(data.flight.code, category(data.ceilingFt, data.visibility ? data.visibility.sm : null),
    'flight category follows the published thresholds: ' + data.station);
  if (data.wind && data.wind.gust !== null) {
    assert.ok(data.wind.gust > data.wind.speed, 'a gust exceeds the steady wind: ' + data.station);
  }
  if (data.temperatureC !== null) {
    assert.equal(data.temperatureText.split(' °C')[0] + ' °C', data.temperatureC + ' °C', 'temperature text: ' + data.station);
  }
  for (const remark of data.remarks) {
    const slp = /^SLP(\d{3}) - sea-level pressure ([\d.]+) hPa$/.exec(remark);
    if (slp) {
      const value = Number(slp[1]);
      const expected = Math.round((((value < 500 ? 1000 : 900) + value / 10)) * 10) / 10;
      assert.equal(Number(slp[2]), expected, 'SLP decode in ' + data.station);
    }
  }
}
assert.ok(seen.size >= 14, 'the sweep reaches at least fourteen stations');

// ---- A deterministic sweep of ceilings and visibilities through whole reports.
let seed = 20261212;
const next = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
for (let i = 0; i < 120; i += 1) {
  const ceiling = [200, 400, 700, 900, 1000, 1500, 3000, 3100, 5000][Math.floor(next() * 9)];
  const visWhole = [0, 1, 2, 3, 5, 6, 10][Math.floor(next() * 7)];
  const visSm = visWhole === 0 ? 0.5 : visWhole;
  const report = 'KTST 121851Z 27005KT ' + (visWhole === 0 ? '1/2SM' : visWhole + 'SM') +
    ' BKN' + String(ceiling / 100).padStart(3, '0') + ' 20/15 A2992';
  const data = run(report);
  assert.equal(data.ceilingFt, ceiling, 'sweep ceiling ' + ceiling);
  assert.equal(data.flight.code, category(ceiling, visSm), 'sweep category for ' + ceiling + ' / ' + visSm);
}

// ---- The catalog cases, keyed to this decoder.
assert.equal(record.testCases.length, 16, 'catalog case count');
const kinds = (kind) => record.testCases.filter((testCase) => testCase.kind === kind).length;
assert.equal(kinds('golden'), 9, 'nine golden cases');
assert.equal(kinds('boundary'), 4, 'four boundary cases');
assert.equal(kinds('validation'), 3, 'three validation cases');
for (const testCase of record.testCases) {
  if (testCase.kind === 'validation') {
    assert.equal(failure(testCase.input.report), testCase.expectedError, testCase.name);
    continue;
  }
  const data = run(testCase.input.report);
  for (const [key, expected] of Object.entries(testCase.expected)) {
    assert.deepEqual(pick(data, key), expected, testCase.name + ' ' + key);
  }
}

// ---- A slug, name or alias belongs to one tool only.
const names = new Map();
for (const tool of catalog.tools) {
  for (const value of [tool.slug, tool.name, ...(tool.aliases || [])]) {
    const key = String(value).toLowerCase();
    if (!names.has(key)) names.set(key, new Set());
    names.get(key).add(tool.slug);
  }
}
for (const value of [record.slug, record.name, ...record.aliases]) {
  const owners = names.get(String(value).toLowerCase());
  assert.equal(owners.size, 1, 'catalog key belongs to one tool: ' + value);
  assert.ok(owners.has(slug), 'catalog key belongs to this tool: ' + value);
}
assert.equal(new Set(record.aliases).size, record.aliases.length, 'aliases are internally unique');
assert.equal(new Set(record.tags).size, record.tags.length, 'tags are internally unique');
for (const tag of ['metar', 'aviation-weather', 'weather-observation', 'flight-category', 'ceiling-visibility', 'fmh-1']) {
  assert.ok(record.tags.includes(tag), 'the record carries ' + tag);
}
for (const tag of ['metar', 'aviation-weather', 'flight-category']) {
  const owners = catalog.tools.filter((tool) => tool.slug !== slug && (tool.tags || []).includes(tag));
  assert.equal(owners.length, 0, tag + ' is unique to this tool');
}

// ---- Catalog totals and the category this tool joins.
assert.equal(catalog.tools.length, 2909, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2647, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Environment').length, 74, 'Environment count');

// ---- Page contract.
assert.ok(/<h1>METAR Weather Report Decoder<\/h1>/.test(html), 'heading');
assert.ok(/<form id="metar-form" novalidate>/.test(html), 'form');
for (const id of ['metar-form', 'in-metar', 'decode', 'status', 'error', 'result', 'cat', 'station-line',
  'basis', 'rows', 'sky-table', 'sky-block', 'remarks', 'remarks-block', 'unparsed-block', 'unparsed', 'raw']) {
  assert.ok(html.includes('id="' + id + '"'), 'element id: ' + id);
}
assert.ok(/<label for="in-metar">METAR or SPECI text<\/label>/.test(html), 'the textarea is labelled');
assert.ok(/<textarea id="in-metar"[^>]*aria-describedby="metar-hint"/.test(html), 'the textarea is described');
assert.ok(/<button id="decode" class="primary" type="submit">Decode the report<\/button>/.test(html), 'submit button');
assert.ok(/aria-live="polite"/.test(html), 'the status is announced');
assert.ok(/role="alert"/.test(html), 'the error is an alert');
assert.ok(/class="table-wrap"/.test(html), 'tables scroll on narrow screens');
assert.ok(/Categorical|ceiling 500 to below 1,000|1,000 to 3,000/.test(html), 'the page states the flight-category bands');
assert.ok(/observation time in UTC as day-of-month, hour and minute/.test(html), 'the page explains the observation time');
assert.ok(!/https?:\/\//.test(html), 'no off-site links or requests');
assert.ok(!/\son[a-z]+\s*=/i.test(html), 'no inline event handlers');
assert.equal((html.match(/<script>/g) || []).length, 1, 'a single inline script block');
assert.equal((html.match(/<script[^>]*src=/g) || []).length, 2, 'the theme and shell scripts only');

console.log(slug + ': ok (' + seen.size + ' stations decoded, 120 swept category cases, 16 catalog cases)');
