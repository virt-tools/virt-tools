/* Regression checks for the HDR static metadata planner: the encoder string and
   every integer field are recomputed from the published chromaticities and the
   SEI unit sizes in an independent decimal-integer model, then compared with the
   page core, the catalog cases and a deterministic sweep. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');
const root = path.resolve(__dirname, '..');
const slug = 'hdr-static-metadata-planner';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* hdr-metadata-core:start */';
const endMarker = '/* hdr-metadata-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'hdr metadata core markers missing');
const core = html.slice(start, end + endMarker.length);
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = HdrMetadataCore;', sandbox);
const C = sandbox.module.exports;

const calculate = (input) => C.parse(input || {});
const failure = (input) => {
  try { calculate(input); } catch (error) { return error.message; }
  return null;
};

// Independent model. Values arrive as decimal strings and are scaled with
// integer numerators, so the SEI codes come from the digit strings rather than
// from the page's floating-point constants. The chromaticities are the published
// BT.2020 and Display P3 primaries with their D65 white point.
const CHROMATICITIES = {
  bt2020: { red: ['0.708', '0.292'], green: ['0.170', '0.797'], blue: ['0.131', '0.046'], white: ['0.3127', '0.3290'] },
  p3d65: { red: ['0.680', '0.320'], green: ['0.265', '0.690'], blue: ['0.150', '0.060'], white: ['0.3127', '0.3290'] }
};
const DEFAULT_INPUT = { peak: '1000', fall: '400', displayMax: '1000', displayMin: '0.0001', primaries: 'bt2020' };
function digits(value) {
  const text = String(value).replace(/,/g, '').trim();
  const [whole, fraction = ''] = text.split('.');
  return { numerator: Number(whole + fraction), scale: 10 ** fraction.length };
}
function scaledCode(value, perUnit) {
  const { numerator, scale } = digits(value);
  return Math.round(numerator * perUnit / scale);
}
function reference(input) {
  const merged = { ...DEFAULT_INPUT, ...(input || {}) };
  const preset = CHROMATICITIES[merged.primaries];
  const coordinate = (pair) => [scaledCode(pair[0], 50000), scaledCode(pair[1], 50000)];
  const codes = {
    red: coordinate(preset.red),
    green: coordinate(preset.green),
    blue: coordinate(preset.blue),
    white: coordinate(preset.white)
  };
  const peak = digits(merged.peak).numerator / digits(merged.peak).scale;
  const fall = digits(merged.fall).numerator / digits(merged.fall).scale;
  return {
    cll: Math.ceil(peak - 1e-9),
    maxFall: Math.ceil(fall - 1e-9),
    maxLuminanceCode: scaledCode(merged.displayMax, 10000),
    minLuminanceCode: scaledCode(merged.displayMin, 10000),
    codes,
    masterDisplay: 'G(' + codes.green[0] + ',' + codes.green[1] + ')'
      + 'B(' + codes.blue[0] + ',' + codes.blue[1] + ')'
      + 'R(' + codes.red[0] + ',' + codes.red[1] + ')'
      + 'WP(' + codes.white[0] + ',' + codes.white[1] + ')'
      + 'L(' + scaledCode(merged.displayMax, 10000) + ',' + scaledCode(merged.displayMin, 10000) + ')',
    displayPeak: Math.round(digits(merged.displayMax).numerator / digits(merged.displayMax).scale)
  };
}

// The published encoder example, reproduced exactly.
const documented = calculate({ primaries: 'p3d65', peak: '1000', fall: '400', displayMax: '1000', displayMin: '0.0001' });
assert.equal(documented.masterDisplay, 'G(13250,34500)B(7500,3000)R(34000,16000)WP(15635,16450)L(10000000,1)',
  'the Display P3 1,000 cd/m² example must match the encoder documentation');
assert.equal(documented.masterDisplayArgument,
  '--master-display "G(13250,34500)B(7500,3000)R(34000,16000)WP(15635,16450)L(10000000,1)"');
assert.equal(documented.cllArgument, '--max-cll "1000,400"');

// Defaults, rounding and the display-peak warning.
const defaults = calculate();
assert.equal(defaults.cll, 1000);
assert.equal(defaults.maxFall, 400);
assert.equal(defaults.masterDisplay, reference().masterDisplay);
assert.equal(defaults.primaries, 'bt2020');
assert.equal(defaults.headline, '1,000 \u00b7 400');
assert.equal(defaults.warnings.length, 0);
assert.equal(calculate({ peak: '1000.2', fall: '399.1' }).cll, 1001, 'MaxCLL rounds up');
assert.equal(calculate({ peak: '1000.2', fall: '399.1' }).maxFall, 400, 'MaxFALL rounds up');
assert.equal(calculate({ peak: '1000.2', fall: '399.1' }).warnings.length, 1, 'a 1 cd/m² overshoot is flagged');
assert.equal(calculate({ peak: '1200', fall: '300' }).warnings[0],
  'The content peak is 20.0 % above the mastering display peak; MaxCLL should describe a grade measured on that display.');
assert.equal(calculate({ peak: '99.9', fall: '20' }).warnings[0],
  'A peak below 100 cd/m\u00b2 is an SDR level, so check the units before writing HDR metadata.');
assert.equal(calculate({ peak: '100', fall: '50' }).warnings.length, 0, 'exactly 100 cd/m² is not below 100');
assert.equal(calculate({ peak: '1,000', fall: '400', displayMax: '1,000' }).cll, 1000, 'thousands separators are accepted');

// Unit constants and the two presets.
assert.equal(C.PRIMARY_UNIT, 0.00002);
assert.equal(C.LUMINANCE_UNIT, 0.0001);
assert.deepEqual(Object.keys(C.PRIMARIES).sort(), ['bt2020', 'p3d65']);
assert.equal(C.toCode(0.3290, C.PRIMARY_UNIT), 16450);
assert.equal(C.toCode(6.5535, C.LUMINANCE_UNIT), 65535);

// Catalog replay: every published case must reproduce exactly.
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const matches = catalog.tools.filter((tool) => tool.slug === slug);
assert.equal(matches.length, 1, 'catalog slug must exist exactly once');
const entry = matches[0];
assert.equal(entry.name, 'HDR Static Metadata Planner');
assert.equal(entry.category, 'Video');
assert.equal(entry.subcategory, 'Planning');
assert.equal(entry.risk, 'low');
assert.equal(entry.maturity, 'draft');
assert.equal(entry.reviewedAt, null);
assert.equal(entry.listed, true);
assert.equal(entry.legacyCategory, null);
assert.equal(new Set(entry.tags).size, entry.tags.length, 'duplicate tags');
assert.equal(new Set(entry.aliases).size, entry.aliases.length, 'duplicate aliases');
assert.ok(entry.method.length > 1000, 'method must document arithmetic, ranges and limits');
assert.equal(entry.sources.length, 3, 'all three references must be cited');
for (const source of entry.sources) assert.match(source.url, /^https:\/\//);
assert.equal(entry.sources[0].url, 'https://x265.readthedocs.io/en/master/cli.html');
assert.ok(entry.sources[0].title.includes('0.00002') && entry.sources[0].title.includes('16-bit'),
  'the encoder source must name the units and the field widths');
assert.equal(entry.sources[1].url, 'https://www.itu.int/rec/R-REC-BT.2020');
assert.equal(entry.sources[2].url, 'https://www.itu.int/rec/R-REC-BT.2100');
assert.equal(catalog.tools.length, 2890, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2629, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Video').length, 71, 'Video count');
const kinds = Object.fromEntries(['golden', 'boundary', 'validation'].map((kind) =>
  [kind, entry.testCases.filter((testCase) => testCase.kind === kind).length]));
assert.deepEqual(kinds, { golden: 6, boundary: 5, validation: 8 });

for (const testCase of entry.testCases) {
  if (testCase.kind === 'validation') {
    assert.equal(failure(testCase.input), testCase.expectedError, testCase.name);
    continue;
  }
  const result = calculate(testCase.input);
  const expected = testCase.expected;
  for (const [key, value] of Object.entries(expected)) {
    if (key === 'warningCount') {
      assert.equal(result.warnings.length, value, `${testCase.name} warningCount`);
      continue;
    }
    assert.equal(result[key], value, `${testCase.name} ${key}`);
  }
  const oracle = reference(testCase.input);
  assert.equal(result.masterDisplay, oracle.masterDisplay, `${testCase.name} oracle string`);
  assert.deepEqual(Array.from(result.red), oracle.codes.red, `${testCase.name} red codes`);
  assert.deepEqual(Array.from(result.green), oracle.codes.green, `${testCase.name} green codes`);
  assert.deepEqual(Array.from(result.blue), oracle.codes.blue, `${testCase.name} blue codes`);
  assert.deepEqual(Array.from(result.white), oracle.codes.white, `${testCase.name} white codes`);
  assert.equal(result.maxLuminanceCode, oracle.maxLuminanceCode, `${testCase.name} max luminance code`);
  assert.equal(result.minLuminanceCode, oracle.minLuminanceCode, `${testCase.name} min luminance code`);
  assert.equal(result.cll, oracle.cll, `${testCase.name} MaxCLL`);
  assert.equal(result.maxFall, oracle.maxFall, `${testCase.name} MaxFALL`);
}

// Deterministic sweep: the fields, the string and the warning rule hold over a
// wide range of grades, displays and presets.
let state = 20261210;
const random = () => {
  state = (state * 1103515245 + 12345) % 2147483648;
  return state / 2147483648;
};
const peaks = ['203', '600', '1000', '1000.5', '4000', '9999.4'];
const displays = [['100', '0.0001'], ['600', '0.0005'], ['1000', '0.0001'], ['1000', '0.005'], ['4000', '0.005'], ['10000', '0.0001']];
let sweeps = 0;
for (let index = 0; index < 400; index += 1) {
  const peak = peaks[Math.floor(random() * peaks.length)];
  const display = displays[Math.floor(random() * displays.length)];
  const fall = String(Math.round((Number(peak) * (0.05 + random() * 0.95)) * 10) / 10);
  const primaries = random() < 0.5 ? 'bt2020' : 'p3d65';
  const input = { peak, fall, displayMax: display[0], displayMin: display[1], primaries };
  const result = calculate(input);
  const oracle = reference(input);
  assert.equal(result.masterDisplay, oracle.masterDisplay, `sweep ${index} string`);
  assert.equal(result.maxLuminanceCode, oracle.maxLuminanceCode, `sweep ${index} max code`);
  assert.equal(result.minLuminanceCode, oracle.minLuminanceCode, `sweep ${index} min code`);
  assert.equal(result.cll, oracle.cll, `sweep ${index} MaxCLL`);
  assert.equal(result.maxFall, oracle.maxFall, `sweep ${index} MaxFALL`);
  assert.ok(result.maxFall <= result.cll, `sweep ${index} MaxFALL above MaxCLL`);
  assert.match(result.masterDisplay, /^G\(\d+,\d+\)B\(\d+,\d+\)R\(\d+,\d+\)WP\(\d+,\d+\)L\(\d+,\d+\)$/,
    `sweep ${index} string shape`);
  const oversized = result.cll > oracle.displayPeak;
  assert.equal(result.warnings.some((text) => text.includes('above the mastering display peak')), oversized,
    `sweep ${index} display-peak warning`);
  assert.equal(result.rows.find((row) => row.id === 'share').text.endsWith(' %'), true,
    `sweep ${index} share row`);
  sweeps += 1;
}

// The page stays self-contained, labelled, keyboard-operable and offline.
assert.ok(!/fetch\(|XMLHttpRequest|localStorage|sessionStorage|indexedDB/.test(html), 'no network or storage');
assert.ok(!/<script[^>]+src="https?:/i.test(html), 'no remote scripts');
assert.ok(!/<link[^>]+href="https?:/i.test(html), 'no remote styles');
assert.ok(!/\son[a-z]+\s*=/i.test(html), 'no inline event handlers');
assert.ok(html.includes('<form id="hdr-metadata-form"'), 'form missing');
assert.ok(html.includes('aria-live="polite"'), 'result region must be announced');
assert.ok(html.includes('role="alert"'), 'error region must be announced');
assert.ok(html.includes('/assets/app.js'), 'shared script missing');
assert.ok(html.includes('/assets/style.css'), 'shared stylesheet missing');
assert.ok(html.includes('type="submit"'), 'submit button missing');
assert.ok(/<button type="button"[^>]*id="reset"/.test(html), 'reset button missing');
assert.ok(html.includes('color:var(--on-accent,#0b1017)'), 'primary button needs the on-accent token');
for (const id of ['peak', 'fall', 'displayMax', 'displayMin', 'primaries']) {
  assert.ok(html.includes(`id="${id}"`), `control ${id} missing`);
  assert.ok(html.includes(`for="${id}"`), `label ${id} missing`);
}
const ids = Array.from(html.matchAll(/\sid="([^"]+)"/g), (match) => match[1]);
assert.equal(new Set(ids).size, ids.length, 'duplicate HTML id');
for (const match of html.matchAll(/getElementById\("([^"]+)"\)/g)) {
  assert.ok(ids.includes(match[1]), `script references missing id ${match[1]}`);
}
assert.ok(html.includes('min-height:44px'), 'controls need 44 px tap targets');
assert.ok(html.includes('@media (max-width:560px)'), 'mobile layout must adapt');
assert.ok(!html.includes('<div class="tool-header">'.concat('<a')), 'tool pages must not carry their own back link');
console.log(`HDR static metadata: ${entry.testCases.length} catalog cases, ${sweeps} sweeps passed`);
