/* TAF forecast decoder: the coded groups against the published code forms, an
   independent flight-category and time-span re-check, the published worked
   example, the refusals, the catalog cases, the uniqueness guards and the
   page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'taf-forecast-decoder';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record exists');

const startMarker = '/* taf-core:start */';
const endMarker = '/* taf-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(core), 'the core stays free of DOM access');
const sandbox = { Math, Number, String, Object, JSON, RegExp, Array, module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = TafCore;', sandbox);
const C = sandbox.module.exports;

const plain = (value) => JSON.parse(JSON.stringify(value));
const run = (text) => plain(C.decode(text));
const failure = (text) => {
  try { run(text); } catch (error) { return error.message; }
  return null;
};

// ---- Exported contract.
assert.deepEqual(Object.keys(C).sort(),
  ['COVERS', 'COVER_MEANING', 'LIMITS', 'MESSAGES', 'SAMPLE', 'UNITS', 'decode', 'flightCategory',
    'parseWeather', 'spanHours', 'timeLabel']);
assert.equal(C.LIMITS.maxLength, 6000);
assert.equal(C.LIMITS.maxValidityHours, 30);
assert.equal(C.COVERS.BKN, 'Broken');
assert.equal(C.COVER_MEANING.OVC, '8 oktas');
assert.equal(C.UNITS.MPS.toKmh, 3.6);
assert.equal(Object.keys(C.MESSAGES).length, 12);

// ---- The FAA 7-1-7 definitions, written independently of the page.
function category(ceilingFt, visSm) {
  const c = ceilingFt === null || ceilingFt === undefined ? Infinity : ceilingFt;
  const v = visSm === null || visSm === undefined ? Infinity : visSm;
  if (c < 500 || v < 1) return 'LIFR';
  if (c < 1000 || v < 3) return 'IFR';
  if (c <= 3000 || v <= 5) return 'MVFR';
  return 'VFR';
}
for (const ceiling of [null, 200, 499, 500, 999, 1000, 2999, 3000, 3001, 12000]) {
  for (const vis of [0.25, 0.5, 0.99, 1, 2.99, 3, 4.9, 5, 5.1, 6, 10]) {
    assert.equal(C.flightCategory(ceiling, vis), category(ceiling, vis),
      'category for ceiling ' + ceiling + ' and visibility ' + vis);
  }
}

// ---- Time spans, including the month rollover the validity period allows.
assert.equal(C.spanHours({ day: 9, hour: 18, minute: 0 }, { day: 11, hour: 0, minute: 0 }), 30);
assert.equal(C.spanHours({ day: 31, hour: 23, minute: 0 }, { day: 1, hour: 6, minute: 0 }), 7);
assert.equal(C.spanHours({ day: 28, hour: 12, minute: 0 }, { day: 1, hour: 18, minute: 0 }), 30);
assert.equal(C.spanHours({ day: 9, hour: 19, minute: 30 }, { day: 10, hour: 1, minute: 0 }), 5.5);
assert.equal(C.timeLabel({ day: 9, hour: 18, minute: 0 }), 'day 9, 18:00Z');

// ---- The present-weather grammar, one expectation per coded group.
const WEATHER = {
  '-RA': 'light rain',
  '+SN': 'heavy snow',
  BR: 'mist',
  FG: 'fog',
  HZ: 'haze',
  TS: 'thunderstorm',
  '+TSRA': 'heavy thunderstorm with rain',
  TSRA: 'thunderstorm with rain',
  SHRA: 'rain showers',
  '-SHRA': 'light rain showers',
  '-SHSN': 'light snow showers',
  FZFG: 'freezing fog',
  DRSN: 'low drifting snow',
  BLSN: 'blowing snow',
  VCSH: 'showers in the vicinity',
  '+FC': 'heavy funnel cloud',
  NSW: null,
  SKC: null,
  RATS: null
};
for (const [code, expected] of Object.entries(WEATHER)) {
  const parsed = C.parseWeather(code);
  if (expected === null) {
    assert.equal(parsed, null, code + ' is not a weather group');
  } else {
    assert.ok(parsed, code + ' parses');
    assert.equal(parsed.text, expected, code);
  }
}

// ---- The published NWS worked example, decoded group by group.
const SAMPLE = run(C.SAMPLE);
assert.equal(SAMPLE.station, 'KPIT');
assert.equal(SAMPLE.type, 'TAF');
assert.equal(SAMPLE.issued.label, 'day 9, 17:30Z');
assert.equal(SAMPLE.validity.hours, 30);
assert.equal(SAMPLE.validity.label, 'day 9, 18:00Z to day 11, 00:00Z');
assert.equal(SAMPLE.status, null);
assert.equal(SAMPLE.initial.visibility.text, '5 SM');
assert.equal(SAMPLE.initial.ceilingFt, null, 'FEW does not make a ceiling');
assert.equal(SAMPLE.initial.weather[0].text, 'haze');
assert.equal(SAMPLE.initial.flight.code, 'MVFR', '5 SM is the MVFR edge');
assert.equal(SAMPLE.initial.windshear[0].heightFt, 1000);
assert.equal(SAMPLE.initial.windshear[0].dirDeg, 310);
assert.equal(SAMPLE.initial.windshear[0].speed, 22);

assert.deepEqual(SAMPLE.periods.map((period) => period.kind), ['FM', 'TEMPO', 'FM', 'PROB', 'FM', 'BECMG']);
assert.deepEqual(SAMPLE.periods.map((period) => period.flight.code), ['MVFR', 'LIFR', 'MVFR', 'IFR', 'MVFR', 'VFR']);

const first = SAMPLE.periods[0];
assert.equal(first.from.label, 'day 9, 19:30Z');
assert.equal(first.to.label, 'day 10, 01:00Z');
assert.equal(first.hours, 5.5, 'an FM period runs to the next FM');
assert.equal(first.conditions.wind.dirDeg, 300);
assert.equal(first.conditions.wind.gust, 25);
assert.equal(first.conditions.weather[0].text, 'rain showers');
assert.equal(first.conditions.ceilingFt, 1500);

const tempo = SAMPLE.periods[1];
assert.equal(tempo.from.label, 'day 9, 20:00Z');
assert.equal(tempo.to.label, 'day 9, 22:00Z');
assert.equal(tempo.temporary, true);
assert.equal(tempo.conditions.visibility.sm, 0.5);
assert.equal(tempo.conditions.ceilingFt, 800);
assert.equal(tempo.conditions.weather[0].text, 'heavy thunderstorm with rain');
assert.deepEqual(tempo.inherited, ['wind'], 'TEMPO inherits the prevailing wind');
assert.equal(tempo.conditions.wind.dirDeg, 300, 'the inherited wind is the FM wind');

const prob = SAMPLE.periods[3];
assert.equal(prob.probability, 30);
assert.equal(prob.temporary, false);
assert.equal(prob.conditions.weather[0].text, 'light rain');
assert.equal(prob.conditions.weather[1].text, 'mist');
assert.equal(prob.conditions.ceilingFt, 2000, 'PROB inherits the broken and overcast layers');

const becoming = SAMPLE.periods[5];
assert.equal(becoming.from.label, 'day 10, 13:00Z');
assert.equal(becoming.to.label, 'day 10, 15:00Z');
assert.equal(becoming.conditions.clearCode, 'SKC');
assert.equal(becoming.conditions.visibility.moreThan, true);
assert.equal(becoming.conditions.weather.length, 0);
assert.deepEqual(becoming.inherited, ['wind']);
assert.equal(becoming.flight.code, 'VFR');

// ---- A new FM re-states the forecast: an absent weather group means none.
const restated = run('TAF KABC 121130Z 1212/1318 24012KT 3SM -RA OVC008 FM121800 27010KT P6SM SKC');
assert.equal(restated.periods[0].conditions.weather.length, 0, 'FM does not carry the previous weather');
assert.equal(restated.periods[0].inherited.includes('weather'), false);
assert.equal(restated.periods[0].conditions.clearCode, 'SKC');

// ---- CAVOK clears visibility, weather and cloud, and is not inherited work.
const cavok = run('TAF EDDS 081700Z 0818/0918 26008KT CAVOK BECMG 0820/0822 22012KT');
assert.equal(cavok.initial.visibility.sm, 6.21371);
assert.equal(cavok.initial.clearCode, 'CAVOK');
assert.equal(cavok.initial.flight.code, 'VFR');
assert.equal(cavok.periods[0].kind, 'BECMG');
assert.deepEqual(cavok.periods[0].inherited, ['visibility', 'weather', 'sky']);
assert.equal(cavok.periods[0].conditions.wind.dirDeg, 220);

// ---- Temperature groups keep their own time.
const temps = run('TAF LEBL 070730Z 0707/0806 34010KT 9999 BKN020 TX09/0713Z TN04/0806Z');
assert.equal(temps.temperatures.length, 2);
assert.deepEqual(plain(temps.temperatures[0]), { kind: 'TX', valueC: 9, at: { day: 7, hour: 13, minute: 0 }, label: 'day 7, 13:00Z' });
assert.equal(temps.temperatures[1].valueC, 4);

// ---- NIL and CNL carry no forecast body.
assert.equal(run('TAF KABC 121130Z 1212/1318 NIL').status, 'NIL');
assert.equal(run('TAF KABC 121130Z 1212/1318 NIL').initial, null);
const cancelled = run('TAF AMD KABC 121130Z 1212/1318 CNL');
assert.equal(cancelled.status, 'CNL');
assert.equal(cancelled.type, 'TAF AMD');

// ---- Refusals the page states in words.
assert.equal(failure(''), 'Paste a TAF forecast to decode.');
assert.equal(failure('METAR KJFK 121851Z 21014G22KT 10SM FEW055 24/17 A2992'),
  'This looks like a METAR observation. This page decodes TAF forecasts only.');
assert.equal(failure('KJFK 121851Z 21014G22KT 10SM FEW055 24/17 A2992'),
  'This does not start with a TAF keyword. Paste a terminal aerodrome forecast.');
assert.equal(failure('TAF KABC 121130Z 1212/1318 24012KT P6SM SKC TAF KDCA 121130Z 1212/1318 24012KT P6SM SKC'),
  'That text contains more than one TAF. Paste one forecast at a time.');
assert.equal(failure('TAF 121130Z 1212/1318 24012KT P6SM SKC'),
  'No four-letter station identifier found after the TAF keyword.');
assert.equal(failure('TAF KABC 1212/1318 24012KT P6SM SKC'),
  'No issue time (DDHHMMZ) found after the station identifier.');
assert.equal(failure('TAF KABC 121130Z 24012KT P6SM SKC'),
  'No validity period (DDHH/DDHH) found after the issue time.');
assert.equal(failure('TAF KABC 121130Z 1232/1318 24012KT P6SM SKC'),
  'The validity period is not a valid DDHH/DDHH pair.');
assert.equal(failure('TAF KABC 121130Z 1205/1312 24012KT P6SM SKC'),
  'The validity period runs longer than 30 hours, which is not a TAF validity.');
assert.equal(failure('TAF KABC 121130Z 1212/1318'),
  'No forecast conditions found after the validity period.');
assert.equal(failure('TAF KABC 121130Z 1212/1318 24012KT P6SM SKC TEMPO 24012KT 1SM'),
  'A change group is not followed by its time group.');
assert.equal(failure('TAF KABC 121130Z 1212/1318 24012KT ' + 'x'.repeat(6000)),
  'That text is longer than 6000 characters. Paste one TAF.');

// ---- Unknown groups are listed, never guessed.
const unknown = run('TAF KABC 121130Z 1212/1318 24012KT P6SM SKC XXXX');
assert.deepEqual(plain(unknown.unknown), ['XXXX']);
assert.equal(unknown.initial.flight.code, 'VFR');

// ---- Catalog cases replay against the shipped core.
assert.ok(record.testCases.length >= 30, 'the record carries its cases');
for (const testCase of record.testCases) {
  if (testCase.kind === 'validation') {
    assert.equal(failure(testCase.input.text), testCase.expectedError, testCase.name);
    continue;
  }
  const answer = run(testCase.input.text);
  for (const [field, expected] of Object.entries(testCase.expected)) {
    let actual;
    if (field === 'periodCount') actual = answer.periods.length;
    else if (field === 'kinds') actual = answer.periods.map((period) => period.kind).join(',');
    else if (field === 'categories') actual = answer.periods.map((period) => period.flight.code || 'unknown').join(',');
    else if (field === 'baseCategory') actual = answer.initial ? answer.initial.flight.code : null;
    else if (field === 'baseCeiling') actual = answer.initial ? answer.initial.ceilingFt : null;
    else if (field === 'baseVisibility') actual = answer.initial && answer.initial.visibility
      ? Math.round(answer.initial.visibility.sm * 100) / 100 : null;
    else if (field === 'validityHours') actual = answer.validity.hours;
    else actual = answer[field];
    if (typeof expected === 'number' && typeof actual === 'number') {
      assert.ok(Math.abs(actual - expected) < 1e-6, testCase.name + ' ' + field + ': ' + actual);
    } else {
      assert.equal(actual, expected, testCase.name + ' ' + field);
    }
  }
}

// ---- The catalog record itself.
assert.equal(record.name, 'TAF Forecast Decoder');
assert.equal(record.category, 'Environment');
assert.equal(record.subcategory, 'Analysis & validation');
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.equal(record.reviewedAt, null);
assert.equal(record.listed, true);
assert.equal(record.legacyCategory, null);
assert.equal(new Set(record.tags).size, record.tags.length, 'duplicate tags');
assert.equal(new Set(record.aliases).size, record.aliases.length, 'duplicate aliases');
assert.ok(record.method.length > 1500, 'method documents the model and its limits');
assert.ok(/30 hours/.test(record.method), 'the method states the validity limit');
assert.ok(/FM group replaces/.test(record.method), 'the method states how FM differs');
assert.ok(/NSW means no significant weather/.test(record.method));
assert.ok(!/bearer|feedback/i.test(JSON.stringify(record)), 'no feedback identifiers');
assert.equal(record.sources.length, 4);
assert.ok(record.sources.every((source) => /^https:\/\//.test(source.url)), 'https sources');
assert.ok(record.sources.some((source) => /Terminal Aerodrome Forecasts/.test(source.title)), 'the NWS directive is cited');
assert.ok(record.sources.some((source) => /Aeronautical Information Manual/.test(source.title)), 'the FAA definitions are cited');
assert.equal(record.testCases.filter((testCase) => testCase.kind === 'golden').length, 22);
assert.equal(record.testCases.filter((testCase) => testCase.kind === 'validation').length, 12);

// ---- Uniqueness: one record and one page for the slug, no rival decoder.
assert.equal(catalog.tools.filter((tool) => tool.slug === slug).length, 1);
assert.equal(catalog.tools.filter((tool) => tool.name === record.name).length, 1);
assert.equal(record.aliases.filter((alias) => /taf|forecast/i.test(alias)).length, record.aliases.length,
  'every alias names the TAF or the forecast');
assert.equal(catalog.tools.filter((tool) => /taf/i.test(tool.slug)).length, 1,
  'no other slug is a TAF decoder');
const metar = catalog.tools.find((tool) => tool.slug === 'metar-weather-decoder');
assert.ok(metar, 'the METAR tool remains');
assert.ok(/TAF/.test(metar.method) && /refused/.test(metar.method),
  'the METAR page still refuses TAFs, so this tool is the decoder for them');

// ---- Catalog totals and the Environment count.
assert.equal(catalog.tools.length, 3111, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed !== false).length, 2849, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Environment').length, 81,
  'Environment count');

// ---- Page contract: shared shell, one form, no network or storage.
assert.match(html, /<h1>TAF Forecast Decoder<\/h1>/);
assert.match(html, /<meta name="description" content="[^"]{80,}">/);
assert.match(html, /<script src="\/assets\/theme-init\.js"><\/script>/);
assert.match(html, /<link rel="stylesheet" href="\/assets\/style\.css">/);
assert.match(html, /<div id="site-header"><\/div>/);
assert.match(html, /<label for="in-taf">TAF text<\/label>/);
assert.match(html, /<textarea id="in-taf"/);
assert.match(html, /<button id="decode" class="primary" type="submit">/);
assert.match(html, /aria-live="polite"/);
assert.match(html, /role="alert"/);
assert.match(html, /@media\(max-width:720px\)/);
assert.match(html, /min-height:44px/);
assert.doesNotMatch(html, /\bfetch\s*\(/, 'no network calls');
assert.doesNotMatch(html, /XMLHttpRequest|WebSocket|EventSource/, 'no network APIs');
assert.doesNotMatch(html, /localStorage|sessionStorage|indexedDB/, 'no storage');
assert.doesNotMatch(html, /https?:\/\/(?!www\.w3\.org)/, 'no external resources in the page');
assert.match(html, /<form id="taf-form" novalidate>/);
assert.match(html, /form\.addEventListener\('submit'/, 'the form submits by keyboard');
assert.match(html, /input\.value=C\.SAMPLE/);
