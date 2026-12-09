/* Decathlon and heptathlon scoring: the World Athletics combined-events
   formulae, the published constants, three record totals, time parsing, the
   zero-point constants, validation messages, catalog replay and the page
   contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'decathlon-heptathlon-scoring-calculator';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* combined-events-core:start */';
const endMarker = '/* combined-events-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(core), 'the core stays free of DOM access');
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = CombinedEventsCore;', sandbox);
const C = sandbox.module.exports;

const plain = (value) => JSON.parse(JSON.stringify(value));
const score = (competition, marks) => plain(C.score(competition, marks));
const failure = (fn) => {
  try { fn(); } catch (error) { return error.message; }
  return null;
};
const fail = (competition, marks) => failure(() => C.score(competition, marks));
const eventOf = (competition, id) => C.COMPETITIONS[competition].events.find((event) => event.id === id);

// ---- Constants are the published 2001 combined-events parameters.
const dec = C.COMPETITIONS.decathlon.events;
const hep = C.COMPETITIONS.heptathlon.events;
assert.equal(dec.length, 10, 'the decathlon has ten events');
assert.equal(hep.length, 7, 'the heptathlon has seven events');
const constants = (list) => Object.fromEntries(list.map((event) => [event.id, [event.a, event.b, event.c]]));
assert.deepEqual(constants(dec), {
  '100m': [25.4347, 18.00, 1.81],
  'long-jump': [0.14354, 220.00, 1.40],
  'shot-put': [51.39, 1.50, 1.05],
  'high-jump': [0.8465, 75.00, 1.42],
  '400m': [1.53775, 82.00, 1.81],
  '110m-hurdles': [5.74352, 28.50, 1.92],
  'discus': [12.91, 4.00, 1.10],
  'pole-vault': [0.2797, 100.00, 1.35],
  'javelin': [10.14, 7.00, 1.08],
  '1500m': [0.03768, 480.00, 1.85]
});
assert.deepEqual(constants(hep), {
  '100m-hurdles': [9.23076, 26.70, 1.835],
  'high-jump': [1.84523, 75.00, 1.348],
  'shot-put': [56.0211, 1.50, 1.05],
  '200m': [4.99087, 42.50, 1.81],
  'long-jump': [0.188807, 210.00, 1.41],
  'javelin': [15.9803, 3.80, 1.04],
  '800m': [0.11193, 254.00, 1.88]
});
assert.equal(dec[0].kind, 'track');
assert.equal(dec[1].kind, 'jump');
assert.equal(dec[2].kind, 'throw');

// ---- Three published record totals, event by event.
const MAYER = {'100m': '10.55', 'long-jump': '7.80', 'shot-put': '16.00', 'high-jump': '2.05',
  '400m': '48.42', '110m-hurdles': '13.75', 'discus': '50.54', 'pole-vault': '5.45',
  'javelin': '71.90', '1500m': '4:36.11'};
const EATON = {'100m': '10.23', 'long-jump': '7.88', 'shot-put': '14.52', 'high-jump': '2.01',
  '400m': '45.00', '110m-hurdles': '13.69', 'discus': '43.34', 'pole-vault': '5.20',
  'javelin': '63.63', '1500m': '257.52'};
const ENNIS = {'100m-hurdles': '12.54', 'high-jump': '1.86', 'shot-put': '14.28', '200m': '22.83',
  'long-jump': '6.48', 'javelin': '47.49', '800m': '2:08.65'};

const mayer = score('decathlon', MAYER);
assert.equal(mayer.total, 9126, 'Mayer 2018 world record');
assert.equal(mayer.scored, 10);
assert.deepEqual(mayer.rows.map((row) => row.points),
  [963, 1010, 851, 850, 889, 1007, 882, 1051, 918, 705]);
assert.equal(mayer.totalText, '9,126');
assert.equal(mayer.rows[9].markText, '4:36.11', 'the 1500 m mark renders as a clock');

const eaton = score('decathlon', EATON);
assert.equal(eaton.total, 9045, 'Eaton 2015 world record');
assert.deepEqual(eaton.rows.map((row) => row.points),
  [1040, 1030, 760, 813, 1060, 1015, 733, 972, 793, 829]);

const ennis = score('heptathlon', ENNIS);
assert.equal(ennis.total, 6955, 'Ennis-Hill 2012 Olympic heptathlon');
assert.equal(ennis.scored, 7);
assert.deepEqual(ennis.rows.map((row) => row.points), [1195, 1054, 813, 1096, 1001, 812, 984]);

// ---- The defaults are those two record scorecards and stay in step.
assert.equal(C.DEFAULT_MARKS.decathlon['1500m'], '4:36.11');
assert.equal(score('decathlon', C.DEFAULT_MARKS.decathlon).total, 9126);
assert.equal(score('heptathlon', C.DEFAULT_MARKS.heptathlon).total, 6955);

// ---- The formula is re-derived here, independently of the page core.
const P = (list, id, mark) => {
  const event = list.find((entry) => entry.id === id);
  const base = event.kind === 'track' ? event.b - mark
    : event.kind === 'jump' ? Math.round(mark * 100) - event.b : mark - event.b;
  if (!(base > 0)) return 0;
  return Math.floor(event.a * Math.pow(base, event.c) + 1e-9);
};
assert.equal(P(dec, '100m', 10.40), 999, 'the published 100 m example');
assert.equal(P(dec, 'long-jump', 7.80), 1010);
assert.equal(P(dec, 'shot-put', 16.00), 851);
assert.equal(P(dec, 'high-jump', 2.05), 850);
assert.equal(P(dec, '400m', 48.42), 889);
assert.equal(P(dec, '110m-hurdles', 13.75), 1007);
assert.equal(P(dec, 'discus', 50.54), 882);
assert.equal(P(dec, 'pole-vault', 5.45), 1051);
assert.equal(P(dec, 'javelin', 71.90), 918);
assert.equal(P(dec, '1500m', 276.11), 705);
assert.equal(P(hep, '100m-hurdles', 12.54), 1195);
assert.equal(P(hep, 'high-jump', 1.86), 1054);
assert.equal(P(hep, 'shot-put', 14.28), 813);
assert.equal(P(hep, '200m', 22.83), 1096);
assert.equal(P(hep, 'long-jump', 6.48), 1001);
assert.equal(P(hep, 'javelin', 47.49), 812);
assert.equal(P(hep, '800m', 128.65), 984);

// ---- Times parse as seconds or as minutes and seconds.
assert.equal(C.parseMark(eventOf('decathlon', '1500m'), '4:36.11'), 276.11);
assert.equal(C.parseMark(eventOf('decathlon', '1500m'), '276.11'), 276.11);
assert.equal(C.parseMark(eventOf('heptathlon', '800m'), '2:8.65'), 128.65);
assert.equal(C.parseMark(eventOf('decathlon', '100m'), ' 10.55 '), 10.55, 'spaces around a mark are ignored');
assert.equal(C.timeText(276.11), '4:36.11');
assert.equal(C.timeText(128.65), '2:08.65');
assert.equal(C.timeText(10.55), '10.55 s');
assert.equal(C.timeText(300), '5:00.00');
assert.ok(Math.abs(C.parseMark(eventOf('decathlon', '1500m'), '4:36.11')
  - C.parseMark(eventOf('decathlon', '1500m'), '276.11')) < 1e-12, 'both time forms are the same mark');

// ---- The zero-point constant scores 0, not a negative number.
assert.equal(score('decathlon', {'100m': '18.00'}).total, 0, 'a time at b scores nothing');
assert.equal(score('decathlon', {'100m': '20'}).total, 0, 'a slower time scores nothing');
assert.equal(score('decathlon', {'shot-put': '1.50'}).total, 0, 'a throw at b scores nothing');
assert.equal(score('decathlon', {'shot-put': '1.00'}).total, 0, 'a shorter throw scores nothing');
assert.equal(score('decathlon', {'long-jump': '2.00'}).total, 0, 'a jump below b scores nothing');
assert.equal(score('decathlon', {'100m': '10.39'}).total, 1001, 'one hundredth is worth two points at the top');

// ---- Blank events score 0 and are reported as unscored.
const partial = score('decathlon', {'100m': '10.55', '400m': '48.42'});
assert.equal(partial.scored, 2);
assert.equal(partial.count, 10);
assert.equal(partial.total, 963 + 889);
assert.equal(partial.rows[0].scored, true);
assert.equal(partial.rows[1].scored, false);
assert.equal(partial.rows[1].markText, 'not scored');
assert.equal(partial.rows[1].points, 0);
assert.equal(score('heptathlon', {'800m': '2:08.65'}).scored, 1);
assert.equal(fail('decathlon', {'100m': ''}), 'Enter at least one performance to score.',
  'a blank field is not an entry');

// ---- Random marks: the core agrees with the formula written above, and the
// score moves in the right direction.
let seed = 20261208;
const random = () => {
  seed = (seed * 1103515245 + 12345) % 2147483648;
  return seed / 2147483648;
};
let checked = 0;
for (let index = 0; index < 400; index += 1) {
  const event = dec[Math.floor(random() * dec.length)];
  let mark;
  if (event.kind === 'track') {
    mark = Number((event.min + (event.b - event.min) * (0.05 + random() * 0.9)).toFixed(2));
  } else if (event.kind === 'jump') {
    mark = Number(((event.b / 100) * (1.05 + random() * 0.75)).toFixed(2));
  } else {
    mark = Number((event.b * (1.05 + random() * 4)).toFixed(2));
  }
  const values = {};
  values[event.id] = String(mark);
  const got = score('decathlon', values);
  assert.equal(got.total, P(dec, event.id, mark), 'random ' + event.id + ' at ' + mark);
  checked += 1;
}
assert.equal(checked, 400);

const faster = [10.9, 10.8, 10.7, 10.6, 10.55, 10.5, 10.4, 10.39, 10.3, 10.2];
for (let index = 1; index < faster.length; index += 1) {
  assert.ok(score('decathlon', {'100m': String(faster[index])}).total
    > score('decathlon', {'100m': String(faster[index - 1])}).total, 'a faster 100 m scores more');
}
const longer = ['6.00', '6.50', '7.00', '7.50', '7.80', '8.00', '8.50'];
for (let index = 1; index < longer.length; index += 1) {
  assert.ok(score('decathlon', {'long-jump': longer[index]}).total
    > score('decathlon', {'long-jump': longer[index - 1]}).total, 'a longer jump scores more');
}

// ---- A jump entered in centimetres is refused by the range guard.
assert.equal(fail('decathlon', {'long-jump': '780'}), 'Enter a long jump mark of at most 10.00 m.');

// ---- Validation messages are the page's own wording.
assert.equal(fail('decathlon', {}), 'Enter at least one performance to score.');
assert.equal(fail('decathlon', {'100m': 'fast'}), 'Enter the 100 m time in seconds or m:ss.');
assert.equal(fail('decathlon', {'100m': '3'}), 'Enter a 100 m time of at least 5.00 s.');
assert.equal(fail('decathlon', {'100m': '400'}), 'Enter a 100 m time of at most 5:00.00.');
assert.equal(fail('decathlon', {'1500m': '1801'}), 'Enter a 1500 m time of at most 30:00.00.');
assert.equal(fail('decathlon', {'1500m': '4:75.0'}), 'Enter the 1500 m time with seconds under 60.');
assert.equal(fail('decathlon', {'long-jump': '15'}), 'Enter a long jump mark of at most 10.00 m.');
assert.equal(fail('decathlon', {'long-jump': '0'}), 'Enter the long jump mark above 0 m.');
assert.equal(fail('decathlon', {'shot-put': '1.5.0'}), 'Enter the shot put mark in metres.');
assert.equal(fail('decathlon', {'discus': '-5'}), 'Enter the discus throw mark in metres.');
assert.equal(fail('heptathlon', {'javelin': '200'}), 'Enter a javelin throw mark of at most 120.00 m.');
assert.equal(fail('heptathlon', {'800m': '2:60.00'}), 'Enter the 800 m time with seconds under 60.');
assert.equal(fail('bogus', {'100m': '10.55'}), "Choose the men's decathlon or the women's heptathlon.");
assert.equal(fail('decathlon', {'100m': '10.55'}), null, 'the smallest valid entry passes');
assert.equal(fail('decathlon', {'high-jump': '3.00'}), null, 'the stated maximum passes');
assert.equal(fail('decathlon', {'high-jump': '3.01'}), 'Enter a high jump mark of at most 3.00 m.');

// ---- Catalog record and its cases must agree with the core.
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const pageDirs = fs.readdirSync(path.join(root, 'frontend', 'tools'), { withFileTypes: true })
  .filter((entry) => entry.isDirectory()).length;
assert.equal(catalog.tools.filter((tool) => tool.listed !== false).length, pageDirs,
  'every listed tool record has a page');
assert.equal(catalog.tools.length, 2836, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed !== false).length, 2575, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Sports & Outdoors').length, 70,
  'Sports & Outdoors count');
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record missing');
assert.equal(record.name, 'Decathlon & Heptathlon Scoring Calculator');
assert.equal(record.category, 'Sports & Outdoors');
assert.equal(record.subcategory, 'Scoring & match play');
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.equal(record.listed, true);
assert.equal(record.reviewedAt, null);
assert.ok(record.method.includes('browser'), 'method documents local execution');
assert.ok(record.method.includes('1.88'), 'method states the heptathlon 800 m exponent');
assert.ok(record.method.includes('25.4347'), 'method states the decathlon constants');
assert.ok(record.guidance.length > 80, 'guidance explains when to use it');
assert.ok(record.description.length > 80, 'description is descriptive');
assert.ok(record.sources.length >= 2, 'sources are cited');
for (const source of record.sources) {
  assert.ok(source.title.length > 20, 'a source names the document and the part used');
  assert.match(source.url, /^https:\/\//, 'every source has an absolute https URL');
}
assert.ok(record.sources.some((source) => source.url.includes('worldathletics.org')), 'the tables are cited');
assert.ok(record.sources.some((source) => source.url.includes('britishathletics.org.uk')), 'the formula is cited');
const kinds = (kind) => record.testCases.filter((testCase) => testCase.kind === kind).length;
assert.equal(record.testCases.length, 16, 'catalog case count');
assert.equal(kinds('golden'), 4, 'four golden cases');
assert.equal(kinds('boundary'), 6, 'six boundary cases');
assert.equal(kinds('validation'), 6, 'six validation cases');
for (const testCase of record.testCases) {
  const input = testCase.input;
  const run = () => score(input.competition, input.marks);
  if (testCase.expectedError) {
    assert.equal(fail(input.competition, input.marks), testCase.expectedError, testCase.name);
    continue;
  }
  const value = run();
  assert.equal(value.total, testCase.expected.total, testCase.name + ' total');
  assert.equal(value.scored, testCase.expected.scored, testCase.name + ' scored count');
  for (const [id, points] of Object.entries(testCase.expected.points || {})) {
    const row = value.rows.find((entry) => entry.id === id);
    assert.ok(row, testCase.name + ' names a known event: ' + id);
    assert.equal(row.points, points, testCase.name + ' points for ' + id);
  }
}

// The new record's slug, name and aliases must not collide with any other record.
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
assert.equal(new Set(record.aliases).size, record.aliases.length, 'aliases are internally unique');
assert.equal(new Set(record.tags).size, record.tags.length, 'tags are internally unique');
for (const tag of ['athletics', 'decathlon', 'heptathlon', 'combined-events']) {
  assert.ok(record.tags.includes(tag), 'new tag present: ' + tag);
}

// ---- Page contract: shared assets, labelled controls, no storage or network.
const markupIds = new Set([...html.matchAll(/\sid="([^"]+)"/g)].map((match) => match[1]));
const requestedIds = [...html.matchAll(/getElementById\("([^"]+)"\)/g)].map((match) => match[1]);
assert.ok(requestedIds.length >= 4, 'the page looks up its controls');
for (const id of requestedIds) assert.ok(markupIds.has(id), 'script looks up a missing element id: ' + id);
assert.ok(/role="radiogroup"/.test(html) && /aria-labelledby="comp-label"/.test(html), 'the competition is a labelled group');
assert.ok(/<div class="rows" id="rows"><\/div>/.test(html), 'the event rows mount into a named container');
assert.ok(/<div class="err" id="err" role="alert" aria-live="polite">/.test(html), 'errors are announced');
assert.ok(/aria-live="polite"/.test(html), 'results are announced');
assert.ok(/\/assets\/style\.css/.test(html), 'shared stylesheet');
assert.ok(/\/assets\/theme-init\.js/.test(html) && /\/assets\/app\.js/.test(html), 'shared scripts');
assert.ok(/<main>/.test(html) && /<h1>/.test(html), 'landmark and heading');
assert.ok(/min-height:44px/.test(html) && /min-height:46px/.test(html), 'controls keep a touch-sized target');
assert.ok(/focus-visible/.test(html), 'keyboard focus is visible');
assert.ok(/setAttribute\("inputmode", "decimal"\)/.test(html), 'a numeric keyboard is offered on touch');
assert.ok(/label\.setAttribute\("for", "mark-" \+ event\.id\)/.test(html), 'every generated field gets a real label');
assert.ok(/var current = "decathlon"/.test(html) && /var values = stored\[current\]/.test(html)
  && /current = competition\(\);/.test(html), 'each competition keeps its own scorecard');
assert.ok(/<form id="score-form" novalidate>/.test(html), 'the form is a real form and does not native-validate');
assert.ok(/addEventListener\("input"/.test(html), 'the total follows typing');
assert.equal((html.match(/<input type="radio"/g) || []).length, 2, 'two competitions');
assert.ok(!/fetch\s*\(|XMLHttpRequest|localStorage|sessionStorage|indexedDB|sendBeacon|new Function|eval\s*\(/.test(html),
  'no network, storage or dynamic evaluation');
assert.ok(!/https?:\/\//.test(html), 'no external URLs');
assert.ok(!/<img\b|<iframe\b|@import/.test(html), 'no foreign assets');
assert.ok(!/[^\x00-\x7F]/.test(html), 'the page source stays ASCII');

console.log('decathlon & heptathlon scoring: published constants, three record totals, 400 random marks, 16 catalog cases and the page contract pass');
