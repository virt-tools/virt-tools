/* Regression checks for the Octave Band Calculator: the IEC 61260-1 base-10
   band series, the published preferred-frequency table, the edge tiling and
   constant fractional bandwidth, the band assignment rule, the input refusals
   and the page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'octave-band-calculator';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* octave-band-core:start */';
const endMarker = '/* octave-band-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const coreSource = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\.|localStorage|sessionStorage|fetch\(|XMLHttpRequest/.test(coreSource),
  'the core stays free of DOM, storage and network access');
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(coreSource + '\nmodule.exports = OctaveBandCore;', sandbox);
const C = sandbox.module.exports;

const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record missing');
assert.equal(record.name, 'Octave Band Calculator');
assert.equal(record.category, 'Audio');
assert.equal(record.subcategory, 'Analysis & validation');
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.equal(record.reviewedAt, null);
assert.equal(record.listed, true);
for (const tag of ['audio', 'acoustics', 'octave-band', 'third-octave', 'band-frequencies', 'frequency', 'iec-61260', 'analysis', 'reference']) {
  assert.ok(record.tags.includes(tag), `tag ${tag}`);
}
assert.ok(record.aliases.length >= 8, 'aliases cover the search spellings');
assert.ok(record.method.length > 700, 'method records the base-10 series and the assignment rule');
assert.equal(record.sources.length, 1, 'one standard source');
assert.match(record.sources[0].url, /^https:\/\/webstore\.iec\.ch\/en\/publication\/5063$/, 'source URL');
assert.ok(record.sources[0].title.length > 60, 'the source title names the clauses used');

assert.equal(catalog.tools.length, 2850, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2589, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Audio').length, 71, 'Audio count');
assert.equal(catalog.tools.filter((tool) => tool.slug === slug).length, 1, 'the slug appears once');

// The slug, name and aliases must not be shared with another record.
for (const tool of catalog.tools) {
  if (tool.slug === slug) continue;
  const others = [tool.slug, tool.name, ...(tool.aliases || [])].map((value) => value.toLowerCase());
  for (const value of [record.slug, record.name, ...record.aliases]) {
    assert.ok(!others.includes(value.toLowerCase()), `"${value}" collides with ${tool.slug}`);
  }
}

// ---- Every published catalog case replays through the shipped core.
const kinds = { golden: 0, boundary: 0, validation: 0 };
const buildFailure = (input) => {
  try {
    C.build(input);
  } catch (error) {
    return error.message;
  }
  return null;
};
const near = (got, want) => Math.abs(got - want) <= 1e-9 * Math.max(1, Math.abs(want));
for (const testCase of record.testCases) {
  kinds[testCase.kind] += 1;
  if (testCase.kind === 'validation') {
    assert.equal(buildFailure(testCase.input), testCase.expectedError, `${testCase.name}: refusal text`);
    continue;
  }
  const result = C.build(testCase.input);
  for (const [key, expected] of Object.entries(testCase.expected)) {
    if (key === 'warnings') {
      assert.equal(result.warnings.length, expected, `${testCase.name}: warnings`);
    } else if (typeof expected === 'number') {
      assert.ok(near(result[key], expected), `${testCase.name}: ${key} was ${result[key]}, wanted ${expected}`);
    } else {
      assert.equal(result[key], expected, `${testCase.name}: ${key}`);
    }
  }
}
assert.equal(kinds.golden, 8, 'eight golden cases');
assert.equal(kinds.boundary, 8, 'eight boundary cases');
assert.equal(kinds.validation, 8, 'eight validation cases');
assert.equal(record.testCases.length, 24, 'twenty-four catalog cases');

// ---- The published one-third-octave table (IEC 61260-1 Annex E values).
const anchors = [
  [31.623, 3, 31.5, 28.184, 35.481],
  [1000, 3, 1000, 891.25, 1122],
  [19953, 3, 20000, 17783, 22387],
];
for (const [frequency, family, nominal, lower, upper] of anchors) {
  const band = C.build({ frequency: String(frequency), family: family === 3 ? 'third' : 'octave' });
  assert.equal(band.nominal, nominal, `nominal for ${frequency}`);
  assert.ok(Math.abs(band.exact - frequency) <= frequency * 5e-5, `exact centre for ${frequency}`);
  assert.ok(Math.abs(band.lower - lower) <= lower * 5e-5, `lower edge for ${frequency}`);
  assert.ok(Math.abs(band.upper - upper) <= upper * 5e-5, `upper edge for ${frequency}`);
}

// ---- Edges tile, the bandwidth is a constant fraction and Q is fixed per family.
for (const [denominator, fraction, q] of [[3, 0.2307675, 4.333], [1, 0.7045918, 1.419]]) {
  for (let index = -20; index <= 12; index += 1) {
    const here = C.bandEdges(index, denominator);
    const next = C.bandEdges(index + 1, denominator);
    assert.ok(Math.abs(here.upper - next.lower) <= here.upper * 1e-12, `bands ${index}/${index + 1} tile`);
    assert.ok(Math.abs(here.centre - Math.sqrt(here.lower * here.upper)) <= here.centre * 1e-12, 'centre is the geometric mean');
    assert.ok(Math.abs((here.upper - here.lower) / here.centre - fraction) <= 1e-6, `bandwidth fraction ${denominator}`);
  }
  const sample = C.build({ frequency: denominator === 3 ? '1000' : '1000', family: denominator === 3 ? 'third' : 'octave' });
  assert.equal(sample.q, q, `Q for ${denominator}`);
}

// ---- A log sweep lands in a band whose edges contain it, once per band.
for (const family of ['third', 'octave']) {
  let previous = -Infinity;
  for (let step = 0; step <= 600; step += 1) {
    const frequency = 20 * Math.pow(1000, step / 600); // 20 Hz .. 20 kHz
    const band = C.build({ frequency: String(frequency), family });
    assert.ok(band.lower <= frequency * (1 + 1e-12) && frequency <= band.upper * (1 + 1e-12), `contains ${frequency}`);
    assert.ok(band.index >= previous, 'the index rises with frequency');
    previous = band.index;
    assert.ok(band.position >= 0 && band.position <= 100, 'position is a percentage');
    assert.equal(band.table.length, 9, 'nine neighbouring bands');
    for (const row of band.table) {
      for (const key of ['nominal', 'exact', 'lower', 'upper', 'bandwidth']) {
        assert.ok(Number.isFinite(row[key]), `table row ${row.index} has a ${key}`);
      }
      assert.ok(row.lower < row.upper, 'table rows carry real edges');
    }
    assert.equal(Array.from(band.table, (row) => row.current).filter(Boolean).length, 1, 'one current row');
    for (let i = 1; i < band.table.length; i += 1) {
      assert.equal(band.table[i].index, band.table[i - 1].index + 1, 'the table is contiguous');
    }
    assert.equal(band.warnings.length, 0, 'no warning inside the audio range');
  }
}

// ---- The exact centre reports the middle of its own band.
const centre = C.bandEdges(2, 3).centre;
const atCentre = C.build({ frequency: String(centre), family: 'third' });
assert.equal(atCentre.index, 2);
assert.equal(atCentre.position, 50, 'the centre sits at half the band');

// ---- The audio-range warning is exclusive to the 20 Hz..20 kHz window.
assert.equal(C.build({ frequency: '19.9', family: 'third' }).warnings.length, 1, 'below 20 Hz warns');
assert.equal(C.build({ frequency: '20', family: 'third' }).warnings.length, 0, '20 Hz does not warn');
assert.equal(C.build({ frequency: '20000', family: 'third' }).warnings.length, 0, '20 kHz does not warn');
assert.equal(C.build({ frequency: '20001', family: 'third' }).warnings.length, 1, 'above 20 kHz warns');

// ---- The page contract: one form, labelled controls and no network use.
assert.match(html, /<form id="octave-form" novalidate>/, 'form');
assert.match(html, /<label class="f" for="frequency">/, 'frequency label');
assert.match(html, /<select id="family"/, 'family select');
assert.match(html, /<option value="third" selected>1\/3 octave<\/option>/, 'the third-octave series is the default');
assert.match(html, /<button type="submit" class="primary"/, 'submit button');
assert.match(html, /aria-live="polite"/, 'live result region');
assert.match(html, /th scope=\\"col\\">Band/, 'the band table names its columns');
assert.ok(!/\bsrc="https?:/.test(html), 'no external script');
assert.ok(!/\bhref="https?:/.test(html), 'no external link');
assert.ok(!/fetch\(|XMLHttpRequest|WebSocket/.test(html), 'no network calls');

// ---- Every element id the page script reads exists in the markup.
const ids = new Set(Array.from(html.matchAll(/id="([^"]+)"/g), (match) => match[1]));
for (const match of html.matchAll(/getElementById\("([^"]+)"\)/g)) {
  assert.ok(ids.has(match[1]), `missing element #${match[1]}`);
}
