/* Multiscale fret layout: the fixture is produced by a separate Python model of
   the published geometry (per-string scale interpolation, equal-tempered fret
   distance, the square fret as the fan's pivot), plus the identities that follow
   from it and the page and catalog contracts. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'multiscale-fret-layout-calculator';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* mfl-core:start */';
const endMarker = '/* mfl-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const coreSource = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(coreSource), 'the core stays free of DOM access');
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(coreSource + '\nmodule.exports = MultiscaleFretCore;', sandbox);
const C = sandbox.module.exports;

const fixture = JSON.parse(fs.readFileSync(path.join(root, 'tests/fixtures/multiscale_fret_layout_vectors.json'), 'utf8'));
const SCALARS = ['trebleMm', 'bassMm', 'spread', 'nutSetback', 'bridgeStagger',
  'fanOctave', 'fanLast', 'fret1Treble', 'fret1Bass', 'fret1Fan'];
const near = (actual, expected, label, tolerance) => {
  const tol = tolerance === undefined ? 1e-9 : tolerance;
  assert.ok(Number.isFinite(actual), label + ': ' + actual + ' is not a finite number');
  assert.ok(Math.abs(actual - expected) <= tol * Math.max(1, Math.abs(expected)),
    label + ': ' + actual + ' is not within ' + tol + ' of ' + expected);
};
const run = (input) => C.analyze(input);
const failure = (input) => {
  try { C.analyze(input); } catch (error) { return error.message; }
  return null;
};
const compare = (actual, expected, label) => {
  for (const key of SCALARS) {
    near(C.round(actual[key], 2), expected[key], label + ' ' + key);
  }
};

// ---- The limits and the constants the page turns on.
assert.equal(JSON.stringify(C.LIMITS), JSON.stringify({ scale: [200, 1200], strings: [4, 10], frets: [12, 36] }));
assert.equal(C.MM_PER_IN, 25.4, 'the inch conversion');
near(C.fretDistance(647.7, 12), 647.7 / 2, 'the octave halves the scale');
near(C.fretDistance(685.8, 0), 0, 'the nut is fret zero');

// ---- Rounding lands on two decimals, half away from zero, and handles signs.
assert.equal(C.round(4, 2), 4);
assert.equal(C.round(4.004, 2), 4);
assert.equal(C.round(4.005, 2), 4.01);
assert.equal(C.round(-4.005, 2), -4.01);
assert.equal(C.round(28.574999999999932, 2), 28.58);

// ---- The fixture vectors, produced by the Python model.
for (const vector of fixture.vectors) {
  if (vector.expectedError) {
    assert.equal(failure(vector.input), vector.expectedError, '[' + vector.name + '] expected "' + vector.expectedError + '"');
  } else {
    compare(run(vector.input), vector.expected, '[' + vector.name + ']');
  }
}

// ---- Identities that follow from the definitions, swept over the inputs.
for (const treble of [200, 448, 647.7, 863.6, 1100]) {
  for (const spread of [0, 5, 38.1, 76.2]) {
    for (const strings of [4, 5, 6, 7, 8, 10]) {
      for (const square of [0, 1, 7, 12, 24]) {
        const data = run({ trebleScale: String(treble), bassScale: String(treble + spread),
          unit: 'mm', strings: String(strings), squareFret: String(square), frets: '24' });
        const label = treble + '/' + spread + '/' + strings + '/' + square;
        assert.equal(data.rows.length, 24, label + ' every fret is laid out');
        assert.equal(data.scales.length, strings, label + ' every string has a scale');
        near(data.scales[0], data.trebleMm, label + ' first string scale');
        near(data.scales[strings - 1], data.bassMm, label + ' last string scale');
        for (let index = 1; index < strings; index++) {
          assert.ok(data.scales[index] >= data.scales[index - 1] - 1e-9, label + ' scales never invert');
        }
        near(data.nutSetback + data.bridgeStagger, data.spread, label + ' setback plus stagger is the spread', 1e-9);
        near(data.spread, spread, label + ' the spread is the difference of the scales', 1e-9);
        near(data.rows[11].trebleFromNut, data.trebleMm / 2, label + ' the octave halves the treble scale');
        near(data.rows[11].bassFromNut, data.bassMm / 2, label + ' the octave halves the bass scale');
        assert.ok(data.nutSetback >= -1e-9 && data.bridgeStagger >= -1e-9, label + ' no negative offsets');
        if (square > 0) near(data.rows[square - 1].fan, 0, label + ' the square fret has no fan', 1e-9);
        for (const row of data.rows) {
          near(row.fan, (row.bassFromSquare - row.trebleFromSquare), label + ' fan is the gap between the ends', 1e-9);
          if (row.fret > square) assert.ok(row.fan > -1e-9, label + ' frets past the square fan one way');
          if (row.fret < square) assert.ok(row.fan < 1e-9, label + ' frets before the square fan the other');
          if (row.fret > square && row.fret > 1) {
            const previous = data.rows[row.fret - 2];
            assert.ok(row.fan >= previous.fan - 1e-9, label + ' the fan widens with the fret');
          }
        }
        if (spread === 0) {
          for (const row of data.rows) near(row.fan, 0, label + ' equal scales leave no fan');
          near(data.nutSetback, 0, label + ' equal scales leave no nut setback');
          near(data.bridgeStagger, 0, label + ' equal scales leave no bridge stagger');
        }
      }
    }
  }
}

// ---- A wider fan widens every fret, and a shorter one narrows it.
const narrow = run({ trebleScale: '648', bassScale: '686', unit: 'mm', strings: '6', squareFret: '7', frets: '24' });
const wide = run({ trebleScale: '648', bassScale: '762', unit: 'mm', strings: '6', squareFret: '7', frets: '24' });
assert.ok(wide.fanLast > narrow.fanLast, 'the wider board fans further');
assert.ok(wide.nutSetback > narrow.nutSetback, 'the wider board sets the bass nut back further');
assert.ok(wide.bridgeStagger > narrow.bridgeStagger, 'and staggers the bridge further');
near(wide.spread - narrow.spread, 76, 'the extra scale spread', 1e-9);

// ---- Inches and millimetres describe the same board.
const inches = run({ trebleScale: '25.5', bassScale: '27', unit: 'in', strings: '6', squareFret: '7', frets: '24' });
const millimetres = run({ trebleScale: '647.7', bassScale: '685.8', unit: 'mm', strings: '6', squareFret: '7', frets: '24' });
near(inches.fanOctave, millimetres.fanOctave, 'the unit does not change the fan', 1e-9);
near(inches.nutSetback, millimetres.nutSetback, 'the unit does not change the setback', 1e-9);

// ---- The refusals are user-facing sentences, not codes.
assert.equal(failure({ trebleScale: '', bassScale: '27', unit: 'in', strings: '6', squareFret: '7', frets: '24' }),
  'Enter the treble scale length.');
assert.equal(failure({ trebleScale: '25.5', bassScale: '0', unit: 'in', strings: '6', squareFret: '7', frets: '24' }),
  'Scale lengths must be greater than zero.');
assert.equal(failure({ trebleScale: '27', bassScale: '25.5', unit: 'in', strings: '6', squareFret: '7', frets: '24' }),
  'The bass scale must be at least as long as the treble scale.');
assert.equal(failure({ trebleScale: '25.5', bassScale: '27', unit: 'in', strings: '6', squareFret: '25', frets: '24' }),
  'The square fret must be between 0 and the last fret (24).');

// ---- The page contract: labelled fields, an announced result, no network.
for (const id of ['treble', 'bass', 'unit', 'strings', 'square', 'frets']) {
  assert.match(html, new RegExp('<label class="f" for="' + id + '">'), 'the ' + id + ' field has a label');
}
assert.equal((html.match(/<option /g) || []).length, 2, 'two units are offered');
assert.equal((html.match(/ selected>/g) || []).length, 1, 'exactly one option is selected');
assert.match(html, /id="ms-out"[^>]*aria-live="polite"/, 'the result is announced');
assert.match(html, /role="alert"/, 'the error is announced');
assert.match(html, /id="reset"/, 'there is a reset');
assert.match(html, /novalidate/, 'the form is validated by the page');
assert.match(html, /min-height:44px/, 'controls keep a 44 px touch target');
assert.match(html, /@media \(max-width:360px\)/, 'the small-screen rule is present');
assert.match(html, /<h1>Multiscale Fret Layout Calculator<\/h1>/, 'the page names the tool');
assert.equal((html.match(/<th scope="col">/g) || []).length, 0, 'table headers are built by the page');
assert.ok(!/fetch\(|XMLHttpRequest|localStorage|sessionStorage|https?:\/\//.test(
  html.replace(/href="\/assets\//g, '').replace(/http:\/\/www\.w3\.org\/2000\/svg/g, '')),
'the page makes no request and stores nothing');
const ids = [...html.matchAll(/\bid="([^"]+)"/g)].map((match) => match[1]);
assert.equal(new Set(ids).size, ids.length, 'every element id is unique');

// ---- The catalog record.
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'the catalog lists the tool');
assert.equal(record.name, 'Multiscale Fret Layout Calculator');
assert.equal(record.category, 'Music');
assert.equal(record.subcategory, 'Estimation & calculation');
assert.equal(record.icon, '🎸');
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.equal(record.reviewedAt, null);
assert.equal(record.listed, true);
assert.ok(record.tags.includes('multiscale') && record.tags.includes('luthier'), 'tags name the job');
assert.ok(record.aliases.includes('Fanned Fret Calculator'), 'aliases cover the search spelling');
assert.ok(record.aliases.length >= 6, 'aliases cover the search spellings');
assert.ok(record.method.length > 1000, 'method records the relation and the limits');
assert.ok(/square fret/i.test(record.method), 'method names the pivot');
assert.ok(record.guidance.length > 80 && record.guidance.length < 500, 'guidance stays a banner');
assert.equal(record.sources.length, 2, 'two sources');
for (const source of record.sources) {
  assert.match(source.url, /^https:\/\//, 'source has an https URL');
  assert.ok(source.title.length > 60, 'source title is specific');
}
assert.ok(record.sources.some((source) => source.url.includes('fretfind2d')), 'FretFind2D is cited');
assert.ok(record.sources.some((source) => source.url.includes('Multi-scale_fingerboard')), 'the multi-scale definition is cited');
assert.ok(!/\bbearer\b/i.test(JSON.stringify(record)), 'no feedback identifiers');

assert.equal(catalog.tools.length, 3086, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2824, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Music').length, 79, 'Music count');

// ---- Every catalog case replays through the same core the page uses.
for (const item of record.testCases) {
  if (item.expectedError) {
    assert.equal(failure(item.input), item.expectedError, '[' + item.name + '] expected "' + item.expectedError + '"');
  } else {
    compare(run(item.input), item.expected, '[' + item.name + ']');
  }
}
assert.ok(record.testCases.length >= 30, 'the catalog carries the golden, boundary and validation cases');

console.log('multiscale fret layout: ' + record.testCases.length + ' catalog cases, ' + fixture.vectors.length +
  ' model vectors, identities and page contracts passed');
