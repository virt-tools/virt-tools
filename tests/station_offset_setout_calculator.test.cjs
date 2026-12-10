/* Regression checks for the station & offset set-out calculator: every catalog
   case is replayed against the page core, the station and offset are recomputed
   by rotating the baseline onto the north axis instead of projecting onto its
   unit vector, two thousand random station/offset pairs are set out and solved
   back, the foot is checked to be square to the baseline, the chainage format
   and its carries are pinned, and the page's offline and accessible contract
   is verified. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'station-offset-setout-calculator';
const file = path.join(root, 'frontend/tools', slug, 'index.html');
const html = fs.readFileSync(file, 'utf8');
const start = html.indexOf('/* stn-core:start */');
const end = html.indexOf('/* stn-core:end */');
assert.ok(start > -1 && end > start, 'set-out core markers missing');
const core = html.slice(start, html.indexOf('*/', end) + 2);
const sandbox = { module: {}, String, Math, RegExp, Number, Error, isFinite, Object };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = StnCore;', sandbox);
const C = sandbox.module.exports;

const solve = (input) => C.solve(input);
const failure = (input) => {
  try {
    solve(input);
  } catch (error) {
    return error.message;
  }
  return null;
};

const catalog = JSON.parse(
  fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8')
);
const entry = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(entry, 'catalog entry missing');
assert.equal(entry.listed, true);
assert.equal(entry.category, 'Civil & Geotechnical Engineering');
assert.equal(entry.subcategory, 'Estimation & calculation');
assert.equal(entry.risk, 'low');
assert.equal(entry.maturity, 'draft');
assert.ok(entry.tags.includes('setting-out'));
assert.ok(entry.tags.includes('station-offset'));
assert.ok(entry.sources.length >= 1, 'the station and offset convention needs a reference');
for (const source of entry.sources) {
  assert.ok(/^https?:\/\//.test(source.url), 'source needs an http(s) url');
  assert.ok(source.title.length > 40, 'source needs a descriptive title');
}
assert.equal(catalog.tools.filter((tool) => tool.slug === slug).length, 1,
  'the slug may appear exactly once');
assert.equal(catalog.tools.filter((tool) => tool.name === entry.name).length, 1,
  'the name may appear exactly once');

// --- every catalog case, replayed against the page core --------------------
const seen = new Set();
const kinds = { golden: 0, boundary: 0, validation: 0 };
for (const testCase of entry.testCases) {
  assert.ok(!seen.has(testCase.name), 'duplicate case name ' + testCase.name);
  seen.add(testCase.name);
  kinds[testCase.kind] += 1;
  if (testCase.expectedError) {
    assert.equal(failure(testCase.input), testCase.expectedError, testCase.name);
  } else {
    const result = solve(testCase.input);
    for (const key of Object.keys(testCase.expected)) {
      if (key === 'notes') {
        assert.equal(JSON.stringify(result.notes), JSON.stringify(testCase.expected.notes), testCase.name + ': notes');
      } else {
        assert.deepEqual(result[key], testCase.expected[key], testCase.name + ': ' + key);
      }
    }
  }
}
assert.ok(entry.testCases.length >= 27, 'catalog case count dropped');
assert.ok(kinds.golden >= 10 && kinds.boundary >= 6 && kinds.validation >= 11,
  'case mix drifted');

// --- second route: rotate the baseline onto the north axis -----------------
const number = (raw) => {
  if (typeof raw === 'number') return raw;
  return Number(String(raw === undefined ? '' : raw).trim().replace(',', '.'));
};
let recomputed = 0;
for (const testCase of entry.testCases) {
  if (testCase.kind !== 'golden') continue;
  const input = testCase.input;
  const sN = number(input.startN);
  const sE = number(input.startE);
  const dN = number(input.endN) - sN;
  const dE = number(input.endE) - sE;
  const wN = number(input.pointN) - sN;
  const wE = number(input.pointE) - sE;
  const beta = Math.atan2(dE, dN);
  const along = wN * Math.cos(beta) + wE * Math.sin(beta);
  const offset = wN * Math.sin(beta) - wE * Math.cos(beta);
  const result = solve(input);
  assert.ok(Math.abs(result.along - along) < 1e-9, testCase.name + ': along');
  assert.ok(Math.abs(result.offset - offset) < 1e-9, testCase.name + ': offset');
  assert.ok(Math.abs(result.length - Math.hypot(dE, dN)) < 1e-9, testCase.name + ': length');
  recomputed += 1;
}
assert.equal(recomputed, kinds.golden, 'every golden case needs the rotated recomputation');

// --- set a random point out from a station and offset, then solve it back ---
let worstAlong = 0;
let worstOffset = 0;
let worstSquare = 0;
const random = (() => {
  let state = 20261210;
  return () => {
    state = (state * 1103515245 + 12345) % 2147483648;
    return state / 2147483648;
  };
})();
for (let index = 0; index < 2000; index += 1) {
  const unit = index % 2 === 0 ? 'm' : 'ft';
  const sN = (random() - 0.5) * 20000;
  const sE = (random() - 0.5) * 20000;
  const bearing = random() * 360;
  const length = 0.01 + random() * 900;
  const rad = bearing * Math.PI / 180;
  const dN = Math.cos(rad) * length;
  const dE = Math.sin(rad) * length;
  const along = (random() - 0.5) * 2 * length;
  const offset = (random() - 0.5) * 2 * length;
  const leftN = Math.sin(rad);
  const leftE = -Math.cos(rad);
  const pointN = sN + dN / length * along + leftN * offset;
  const pointE = sE + dE / length * along + leftE * offset;
  const result = solve({
    unit,
    startN: sN, startE: sE,
    endN: sN + dN, endE: sE + dE,
    pointN, pointE,
    base: '0'
  });
  worstAlong = Math.max(worstAlong, Math.abs(result.along - along));
  worstOffset = Math.max(worstOffset, Math.abs(result.offset - offset));
  // The foot must be square to the baseline: (foot - start) perpendicular to (point - foot).
  const square = (result.footN - sN) * (pointN - result.footN)
    + (result.footE - sE) * (pointE - result.footE);
  worstSquare = Math.max(worstSquare, Math.abs(square) / (length * Math.abs(offset) + 1e-9));
  // The reported station must stay the start station plus the along distance.
  assert.ok(Math.abs(result.station - result.along) < 1e-9, 'station must add the start station');
  // The offset must carry the right sign for the side label.
  assert.equal(result.side, offset > 1e-9 ? 'L' : (offset < -1e-9 ? 'R' : ''));
}
assert.ok(worstAlong < 1e-9, 'round trip drifted along the baseline: ' + worstAlong);
assert.ok(worstOffset < 1e-9, 'round trip drifted across the baseline: ' + worstOffset);
assert.ok(worstSquare < 1e-9, 'the foot is not square to the baseline: ' + worstSquare);

// --- the left/right convention, judged facing increasing station -----------
assert.equal(solve({ unit: 'm', startN: '0', startE: '0', endN: '100', endE: '0',
  pointN: '50', pointE: '10' }).side, 'R', 'east of a northbound baseline is right');
assert.equal(solve({ unit: 'm', startN: '0', startE: '0', endN: '100', endE: '0',
  pointN: '50', pointE: '-10' }).side, 'L', 'west of a northbound baseline is left');
assert.equal(solve({ unit: 'm', startN: '0', startE: '0', endN: '0', endE: '100',
  pointN: '10', pointE: '50' }).side, 'L', 'north of an eastbound baseline is left');
assert.equal(solve({ unit: 'm', startN: '0', startE: '0', endN: '0', endE: '100',
  pointN: '-10', pointE: '50' }).side, 'R', 'south of an eastbound baseline is right');
assert.equal(solve({ unit: 'm', startN: '0', startE: '0', endN: '0', endE: '100',
  pointN: '0', pointE: '50' }).offsetText, '0.000 m on the line');

// --- bearings are measured from north, clockwise ---------------------------
const bearingOf = (endN, endE) => solve({ unit: 'm', startN: '0', startE: '0', endN, endE,
  pointN: '0', pointE: '0' }).bearing;
assert.ok(Math.abs(bearingOf('100', '0') - 0) < 1e-9, 'north is 0');
assert.ok(Math.abs(bearingOf('0', '100') - 90) < 1e-9, 'east is 90');
assert.ok(Math.abs(bearingOf('-100', '0') - 180) < 1e-9, 'south is 180');
assert.ok(Math.abs(bearingOf('0', '-100') - 270) < 1e-9, 'west is 270');

// --- chainage format, padding and carries ---------------------------------
assert.equal(C.chainage(1040, 'm'), '1+040.000');
assert.equal(C.chainage(12050.5, 'm'), '12+050.500');
assert.equal(C.chainage(0, 'm'), '0+000.000');
assert.equal(C.chainage(999.9996, 'm'), '1+000.000', 'a metre carry must roll the whole part');
assert.equal(C.chainage(-20, 'm'), '-20.000 m', 'a station behind the start is a plain distance');
assert.equal(C.chainage(1250, 'ft'), '12+50.00');
assert.equal(C.chainage(99.9996, 'ft'), '1+00.00', 'a foot carry must roll the whole part');
assert.equal(C.chainage(0, 'ft'), '0+00.00');
assert.equal(solve({ unit: 'm', startN: '0', startE: '0', endN: '1000', endE: '0',
  pointN: '999.9996', pointE: '0', base: '0' }).stationText, '1+000.000');
assert.equal(solve({ unit: 'ft', startN: '0', startE: '0', endN: '0', endE: '200',
  pointN: '0', pointE: '99.9996', base: '0' }).stationText, '1+00.00');
// 12+50 in feet is 1250 ft, and a metre chainage reads a x 1000 + b.
assert.equal(solve({ unit: 'ft', startN: '0', startE: '0', endN: '0', endE: '200',
  pointN: '30', pointE: '90', base: '12+50' }).station, 1340);
assert.equal(solve({ unit: 'm', startN: '0', startE: '0', endN: '0', endE: '100',
  pointN: '0', pointE: '40', base: '12+50' }).station, 12090);

// --- validation and input handling ----------------------------------------
assert.equal(failure({ startN: '' }), 'Start northing must be a number from -10000000 to 10000000.');
assert.equal(failure({ startN: '1e3' }), 'Start northing must be a number from -10000000 to 10000000.');
assert.equal(failure({ pointE: '2,04e3' }), 'Point easting must be a number from -10000000 to 10000000.');
assert.equal(failure({ startN: '0', startE: '0', endN: '0', endE: '0' }),
  'The baseline start and end points must be at least 0.001 apart.');
assert.equal(failure({ unit: 'km' }), 'Coordinate unit must be m or ft.');
assert.equal(failure({ base: '' }), 'Start station must be a chainage such as 12+50 or a number from 0 to 10000000.');
assert.equal(failure({ base: '12+1000' }), 'Start station must be a chainage such as 12+50 or a number from 0 to 10000000.');
assert.equal(solve({ unit: 'm', startN: ' 1000 ', startE: '2000', endN: '1000', endE: '2100',
  pointN: '1025', pointE: '2040', base: ' 10+00 ' }).stationText, '10+040.000',
'padded values should be accepted');
assert.equal(solve({ unit: 'm', startN: '+1000', startE: '2000', endN: '1000', endE: '2100',
  pointN: '1025', pointE: '2040', base: '0' }).offset, 25, 'an explicit plus sign is accepted');
assert.equal(solve({ unit: 'm', startN: '1000', startE: '2000', endN: '1000', endE: '2100',
  pointN: '1025', pointE: '2040', base: '0' }).footN, 1000);

// --- page contract --------------------------------------------------------
assert.ok(html.includes('<form id="so-form"'), 'form missing');
assert.ok(html.includes('novalidate'), 'form should validate in script');
assert.ok(/aria-live="polite"/.test(html), 'results need a live region');
assert.ok(/role="alert"/.test(html), 'error needs an alert role');
assert.ok(/inputmode="decimal"/.test(html), 'numeric input needs a decimal keyboard');
assert.ok(html.includes('/assets/app.js'), 'shared app script missing');
assert.ok(html.includes('/assets/theme-init.js'), 'theme init missing');
assert.deepEqual(html.match(/https?:\/\/[^"'\s)<]+/g) || [],
  [], 'the page may not name an external URL');
assert.ok(!/(?:src|href)\s*=\s*["']https?:/i.test(html), 'page must not fetch from an external origin');
assert.ok(!/url\(\s*["']?https?:/i.test(html), 'no external stylesheet urls');
assert.ok(!/\son\w+=/i.test(html), 'inline event handlers are blocked by the CSP');
assert.ok(!/\beval\s*\(/.test(html), 'eval is blocked by the CSP');
assert.equal((html.match(/<label for="/g) || []).length, 8, 'every field needs a label');
assert.equal((html.match(/aria-describedby="/g) || []).length, 8, 'every field needs a hint');
assert.ok(html.includes('id="reset"'), 'reset button missing');
assert.ok(html.includes('min-height:44px'), 'controls should keep a 44 px target');
assert.ok(html.includes('<select id="unit"'), 'unit control missing');
assert.ok(html.includes('aria-label="Set-out results"'), 'results section needs a name');

console.log('station offset setout calculator: ' + entry.testCases.length
  + ' catalog cases, rotated recomputation, 2000 set-out round trips, side and bearing conventions,'
  + ' chainage carries, validation and page contract pass');
