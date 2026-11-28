/* Tempo marking converter: pin the published range table and the bar arithmetic
   against an independent model, replay the catalog cases, and check the page
   contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'tempo-marking-converter';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const start = html.indexOf('/* tempo-marking-core:start */');
const end = html.indexOf('/* tempo-marking-core:end */');
assert.ok(start > -1 && end > start, 'core markers missing');
const coreText = html.slice(start, html.indexOf('*/', end) + 2);
vm.runInThisContext(coreText + '\n;globalThis.__tempoCore = TempoMarkingCore;');
const T = globalThis.__tempoCore;

// ---- Independent reference: the published table, transcribed separately.
const REF = [
  { id: 'larghissimo', name: 'Larghissimo', min: 1, max: 24 },
  { id: 'grave', name: 'Grave', min: 24, max: 40 },
  { id: 'largo', name: 'Largo', min: 40, max: 66 },
  { id: 'larghetto', name: 'Larghetto', min: 44, max: 66 },
  { id: 'lento', name: 'Lento', min: 40, max: 60 },
  { id: 'adagio', name: 'Adagio', min: 44, max: 66 },
  { id: 'adagietto', name: 'Adagietto', min: 46, max: 80 },
  { id: 'andante', name: 'Andante', min: 56, max: 108 },
  { id: 'andantino', name: 'Andantino', min: 80, max: 108 },
  { id: 'marcia-moderato', name: 'Marcia moderato', min: 66, max: 80 },
  { id: 'andante-moderato', name: 'Andante moderato', min: 80, max: 108 },
  { id: 'moderato', name: 'Moderato', min: 108, max: 120 },
  { id: 'allegretto', name: 'Allegretto', min: 112, max: 120 },
  { id: 'allegro-moderato', name: 'Allegro moderato', min: 116, max: 120 },
  { id: 'allegro', name: 'Allegro', min: 120, max: 156 },
  { id: 'molto-allegro', name: 'Molto allegro / Allegro vivace', min: 124, max: 156 },
  { id: 'vivace', name: 'Vivace', min: 156, max: 176 },
  { id: 'vivacissimo', name: 'Vivacissimo / Allegrissimo', min: 172, max: 176 },
  { id: 'presto', name: 'Presto', min: 168, max: 200 },
  { id: 'prestissimo', name: 'Prestissimo', min: 200, max: null }
];
const METERS = { '2-4': [2, 4], '3-4': [3, 4], '4-4': [4, 4], '2-2': [2, 2], '3-8': [3, 8], '6-8': [6, 8], '9-8': [9, 8], '12-8': [12, 8], '5-4': [5, 4], '7-8': [7, 8] };

const covers = (bpm, min, max) => bpm >= min && (max === null || bpm <= max);
const expectedRanges = (bpm) => REF.filter((range) => covers(bpm, range.min, range.max))
  .sort((a, b) => a.min !== b.min ? a.min - b.min : a.name < b.name ? -1 : a.name > b.name ? 1 : 0);
const expectedIds = (bpm) => expectedRanges(bpm).map((range) => range.id);
const run = (input) => T.solve(input);
const failure = (input) => {
  try { run(input); return null; } catch (error) { return error.message; }
};
const near = (actual, expected, label) => {
  assert.ok(Math.abs(actual - expected) <= Math.abs(expected) * 1e-6 + 1e-9, `${label}: ${actual} != ${expected}`);
};

// ---- The shipped table is exactly the reference table.
assert.equal(T.RANGES.length, REF.length, 'range count');
for (const range of REF) {
  const record = T.RANGES.find((item) => item.id === range.id);
  assert.ok(record, `missing ${range.id}`);
  assert.equal(record.name, range.name, `${range.id} name`);
  assert.equal(record.min, range.min, `${range.id} min`);
  assert.equal(record.max, range.max, `${range.id} max`);
  assert.ok(record.character && record.character.length > 3, `${range.id} character note`);
}
assert.equal(new Set(T.RANGES.map((range) => range.id)).size, REF.length, 'unique ids');
assert.deepEqual(Object.keys(METERS).sort(), T.METERS.map((meter) => meter.id).sort(), 'meter list');

// ---- Bar arithmetic: one bar of n/d is 4n/d quarter notes.
for (const [meterId, [numerator, denominator]] of Object.entries(METERS)) {
  const quarters = 4 * numerator / denominator;
  for (const bpm of [10, 24, 60, 92, 120, 156, 200, 300, 400]) {
    const result = run({ mode: 'tempo', tempo: String(bpm), meter: meterId });
    near(result.quartersPerBar, quarters, `quarters ${meterId}`);
    near(result.beatMs, 60000 / bpm, `beat ${meterId} ${bpm}`);
    near(result.barMs, quarters * 60000 / bpm, `bar ${meterId} ${bpm}`);
    near(result.barsPerMinute, bpm / quarters, `bars per minute ${meterId} ${bpm}`);
    assert.equal(result.rateText, (Math.round(bpm / quarters * 10) / 10).toFixed(1), `rate text ${meterId} ${bpm}`);
  }
}

// ---- Every tempo in range is covered, matches follow the table, and each
// match really contains the tempo.
for (let bpm = 10; bpm <= 400; bpm += 0.5) {
  const result = run({ mode: 'tempo', tempo: String(bpm), meter: '4-4' });
  const ids = result.matches.map((match) => match.id);
  assert.ok(ids.length > 0, `no marking for ${bpm}`);
  assert.deepEqual(ids, expectedIds(bpm), `matches at ${bpm}`);
  const names = expectedRanges(bpm).map((range) => range.name);
  for (const name of names) assert.ok(result.matchText.includes(name), `match text names ${name} at ${bpm}`);
  for (const match of result.matches) {
    assert.ok(covers(bpm, match.min, match.max), `${match.id} does not cover ${bpm}`);
    const bounded = match.max !== null;
    assert.equal(match.position, bounded ? Math.round((bpm - match.min) / (match.max - match.min) * 1000) / 10 : null, `position ${match.id} ${bpm}`);
    if (bounded) assert.ok(match.position >= 0 && match.position <= 100, `position range ${match.id}`);
  }
}

// ---- Anchors on the published table.
const at92 = run({ mode: 'tempo', tempo: '92', meter: '4-4' });
assert.deepEqual(at92.matches.map((match) => match.id), ['andante', 'andante-moderato', 'andantino']);
assert.equal(at92.matches[0].position, 69.2);
assert.equal(at92.verdict, '92 BPM falls under Andante (56\u2013108 BPM), Andante moderato (80\u2013108 BPM), Andantino (80\u2013108 BPM).');
assert.equal(at92.detail, 'At 92 BPM a quarter-note beat lasts 652.2 ms and one 4/4 bar lasts 2.609 s, so 23.0 bars pass per minute.');
assert.equal(at92.beatText, '652.2 ms');
assert.equal(at92.barText, '2.609 s');
assert.equal(at92.rateText, '23.0');

const at200 = run({ mode: 'tempo', tempo: '200', meter: '4-4' });
assert.deepEqual(at200.matches.map((match) => match.id), ['presto', 'prestissimo']);
assert.equal(at200.matches[0].position, 100);
assert.equal(at200.matches[1].position, null);

const at10 = run({ mode: 'tempo', tempo: '10', meter: '4-4' });
assert.deepEqual(at10.matches.map((match) => match.id), ['larghissimo']);

const at24 = run({ mode: 'tempo', tempo: '24', meter: '4-4' });
assert.deepEqual(at24.matches.map((match) => match.id), ['larghissimo', 'grave']);
assert.equal(at24.verdict, '24 BPM falls under Larghissimo (1\u201324 BPM), Grave (24\u201340 BPM).');

// ---- Marking mode: midpoint or the start of an open range.
const allegro = run({ mode: 'marking', marking: 'allegro', meter: '4-4' });
assert.equal(allegro.markingName, 'Allegro');
assert.equal(allegro.rangeText, '120\u2013156 BPM');
assert.equal(allegro.midpoint, 138);
assert.equal(allegro.midpointText, '138 BPM');
assert.equal(allegro.referenceLabel, 'Midpoint');
assert.equal(allegro.verdict, 'Allegro covers 120\u2013156 BPM; its midpoint is 138 BPM.');
assert.equal(allegro.rateText, '34.5');
assert.deepEqual(allegro.matches.map((match) => match.id), ['allegro']);

const prestissimo = run({ mode: 'marking', marking: 'prestissimo', meter: '12-8' });
assert.equal(prestissimo.midpoint, null);
assert.equal(prestissimo.midpointText, 'no upper bound');
assert.equal(prestissimo.referenceLabel, 'Range start');
assert.equal(prestissimo.referenceTempo, 200);
assert.equal(prestissimo.barsPerMinute, 200 / 6);
assert.equal(prestissimo.rateText, '33.3');

const larghissimo = run({ mode: 'marking', marking: 'larghissimo', meter: '2-4' });
assert.equal(larghissimo.midpoint, 12.5);
assert.equal(larghissimo.midpointText, '12.5 BPM');
assert.equal(larghissimo.barText, '9.600 s');
assert.equal(larghissimo.rateText, '6.3');

// ---- Refusals.
assert.equal(failure({ mode: 'tempo', tempo: '', meter: '4-4' }), 'Enter a tempo in BPM.');
assert.equal(failure({ mode: 'tempo', tempo: '   ', meter: '4-4' }), 'Enter a tempo in BPM.');
assert.equal(failure({ mode: 'tempo', tempo: 'abc', meter: '4-4' }), 'Enter a tempo as a number, such as 92 or 132.5.');
assert.equal(failure({ mode: 'tempo', tempo: '9', meter: '4-4' }), 'Enter a tempo between 10 and 400 BPM.');
assert.equal(failure({ mode: 'tempo', tempo: '401', meter: '4-4' }), 'Enter a tempo between 10 and 400 BPM.');
assert.equal(failure({ mode: 'tempo', tempo: '92', meter: '5-5' }), 'Choose a meter from the list.');
assert.equal(failure({ mode: 'marking', marking: 'nope', meter: '4-4' }), 'Choose a tempo marking from the list.');
assert.equal(failure({ mode: 'marking', marking: '', meter: '4-4' }), 'Choose a tempo marking from the list.');
assert.equal(failure({ mode: 'other', tempo: '92', meter: '4-4' }), 'Choose whether to start from a tempo or a marking.');

// ---- Catalog: the record exists, is public, and every case replays.
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record');
assert.equal(record.category, 'Music');
assert.equal(record.listed, true);
assert.equal(record.risk, 'low');
assert.ok(Array.isArray(record.sources) && record.sources.length > 0, 'sources');
for (const source of record.sources) assert.match(source.url, /^https:\/\//);
assert.ok(record.testCases.length >= 20, 'twenty documented cases');
for (const testCase of record.testCases) {
  if (testCase.expectedError) {
    assert.equal(failure(testCase.input), testCase.expectedError, testCase.name);
    continue;
  }
  const result = run(testCase.input);
  for (const [key, expected] of Object.entries(testCase.expected)) {
    if (key === 'matches') {
      assert.deepEqual(result.matches.map((match) => match.id), expected, testCase.name);
    } else if (typeof expected === 'number') {
      near(result[key], expected, `${testCase.name}: ${key}`);
    } else {
      assert.equal(result[key], expected, `${testCase.name}: ${key}`);
    }
  }
}

// ---- Page contract: shared assets, labelled controls, explicit button types.
assert.equal((html.match(/<h1\b/g) || []).length, 1, 'one page heading');
assert.ok(html.includes('/assets/style.css'), 'shared stylesheet');
assert.ok(html.includes('/assets/app.js'), 'shared shell');
assert.ok(html.includes('<div id="site-header"></div>'), 'shared header mount');
assert.ok(!/https?:\/\//.test(html), 'no network references on the page');
for (const id of ['in-mode', 'in-meter', 'in-tempo', 'in-marking', 'out', 'err', 'markings']) {
  assert.ok(html.includes(`id="${id}"`), `control ${id}`);
}
for (const match of html.match(/<(?:input|select)\b[^>]*>/g) || []) {
  const id = (match.match(/id="([^"]+)"/) || [])[1];
  assert.ok(id && html.includes(`for="${id}"`), `label for ${id}`);
}
for (const match of html.match(/<button\b[^>]*>/g) || []) {
  assert.ok(/type="(?:button|submit|reset)"/.test(match), `button type: ${match}`);
}
assert.ok(html.includes('els.mode.addEventListener("change", function(){ syncFields(); render(); })'),
  'the mode switch re-syncs which field is visible');
assert.ok(html.includes('[els.tempo, els.marking, els.meter].forEach'),
  'every control re-renders as it changes');
assert.ok(html.includes('id="in-tempo" inputmode="decimal"') || /id="in-tempo"[^>]*inputmode="decimal"/.test(html),
  'tempo field asks for a decimal keyboard on mobile');

console.log('tempo-marking-converter: published ranges, bar arithmetic, match coverage, marking midpoints, refusals, catalog cases and page contract OK');
