/* Regression checks for the LNB frequency core, its catalog cases and the
   page's offline contract. The oscillator values and band edges below are the
   published universal Ku and C-band figures, and the oracle computes every
   frequency from the mixing rule rather than replaying the page's constants. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'lnb-frequency-converter';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const start = html.indexOf('/* lnb-frequency-core:start */');
const end = html.indexOf('/* lnb-frequency-core:end */');
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + '/* lnb-frequency-core:end */'.length);
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = LnbFrequencyCore;', sandbox);
const C = sandbox.module.exports;

const plain = (value) => JSON.parse(JSON.stringify(value));
const run = (input) => plain(C.solve(input));
const failure = (input) => {
  try {
    C.solve(input);
  } catch (error) {
    return error.message;
  }
  return null;
};

// ---- Published LNB figures: oscillator, mixing side, band edges, tone.
const PUBLISHED = {
  'ku-low': { lo: 9750, side: 'below', rf: [10700, 11700], out: [950, 1950], tone: 'off' },
  'ku-high': { lo: 10600, side: 'below', rf: [11700, 12750], out: [1100, 2150], tone: 'on' },
  'c-band': { lo: 5150, side: 'above', rf: [3700, 4200], out: [950, 1450], tone: null }
};
assert.deepEqual(plain(C.ORDER), Object.keys(PUBLISHED), 'the three presets, in order');
for (const key of C.ORDER) {
  const preset = C.LNB[key];
  const published = PUBLISHED[key];
  assert.equal(preset.lo, published.lo, 'local oscillator: ' + key);
  assert.equal(preset.side, published.side, 'mixing side: ' + key);
  assert.equal(preset.tone, published.tone, '22 kHz tone: ' + key);
  assert.deepEqual([preset.rfLow, preset.rfHigh], published.rf, 'downlink band: ' + key);
  assert.deepEqual([preset.ifLow, preset.ifHigh], published.out, 'IF window: ' + key);
}
assert.deepEqual(plain(C.IF_PASSBAND), [950, 2150], 'the receiver IF passband');

// ---- An independent oracle: one mixing rule, sign taken from the side.
const oracle = (input) => {
  const preset = input.band === 'custom' ? null : PUBLISHED[input.band];
  const lo = preset ? preset.lo : Number(input.lo);
  const side = preset ? preset.side : input.side;
  const frequency = Number(String(input.frequency).replace(',', '.'));
  const rf = input.direction === 'if-to-rf'
    ? (side === 'below' ? lo + frequency : lo - frequency)
    : frequency;
  const ifFrequency = input.direction === 'if-to-rf'
    ? frequency
    : (side === 'below' ? rf - lo : lo - rf);
  return { lo, side, rf, ifFrequency };
};

for (const key of C.ORDER) {
  const preset = PUBLISHED[key];
  for (const ifFrequency of [preset.out[0], preset.out[0] + 0.5, (preset.out[0] + preset.out[1]) / 2, preset.out[1] - 0.5, preset.out[1]]) {
    const input = { direction: 'if-to-rf', band: key, frequency: String(ifFrequency) };
    const result = run(input);
    const expected = oracle(input);
    assert.equal(result.rf, C.round(expected.rf, 3), 'RF from IF: ' + key + ' ' + ifFrequency);
    assert.equal(result.ifFrequency, C.round(expected.ifFrequency, 3), 'IF echoed: ' + key);
    assert.equal(result.converted, C.round(expected.rf, 3), 'converted frequency is the RF: ' + key);
    assert.equal(result.convertedGhz, C.round(expected.rf / 1000, 5), 'GHz conversion: ' + key);
    assert.deepEqual(result.warnings, [], 'a frequency inside the band needs no warning: ' + key);
  }
  for (const rf of [preset.rf[0], preset.rf[0] + 25, (preset.rf[0] + preset.rf[1]) / 2, preset.rf[1] - 25, preset.rf[1]]) {
    const input = { direction: 'rf-to-if', band: key, frequency: String(rf) };
    const result = run(input);
    const expected = oracle(input);
    assert.equal(result.ifFrequency, C.round(expected.ifFrequency, 3), 'IF from RF: ' + key + ' ' + rf);
    assert.equal(result.converted, C.round(expected.ifFrequency, 3), 'converted frequency is the IF: ' + key);
    assert.deepEqual(result.warnings, [], 'an RF inside the band needs no warning: ' + key);
  }
}

// ---- Converting out and back returns the starting frequency.
for (const key of C.ORDER) {
  const preset = PUBLISHED[key];
  for (const ifFrequency of [preset.out[0], 1200.5, preset.out[1]]) {
    const up = run({ direction: 'if-to-rf', band: key, frequency: String(ifFrequency) });
    const back = run({ direction: 'rf-to-if', band: key, frequency: String(up.rf) });
    assert.equal(back.ifFrequency, C.round(ifFrequency, 3), 'round trip: ' + key + ' ' + ifFrequency);
  }
}

// ---- Custom oscillators follow the side that is stated.
const customBelow = run({ direction: 'rf-to-if', band: 'custom', frequency: '11000', lo: '10000', side: 'below' });
assert.equal(customBelow.ifFrequency, 1000);
assert.equal(customBelow.tone, null, 'a custom LNB has no tone in this model');
assert.equal(customBelow.bandText, null, 'a custom LNB has no checked band');
const customAbove = run({ direction: 'if-to-rf', band: 'custom', frequency: '1000', lo: '12000', side: 'above' });
assert.equal(customAbove.rf, 11000, 'an oscillator above the RF subtracts the IF');
assert.deepEqual(customAbove.warnings, []);

// ---- Out-of-window results are flagged, not refused.
const narrow = run({ direction: 'if-to-rf', band: 'ku-low', frequency: '700' });
assert.equal(narrow.rf, 10450);
assert.equal(narrow.warnings.length, 2, 'the IF and the RF are both outside the low band');
assert.ok(narrow.warnings[0].includes('950'), 'the IF warning names the output window');
assert.ok(narrow.warnings[1].includes('10.70'), 'the RF warning names the downlink band');
const highIf = run({ direction: 'rf-to-if', band: 'ku-low', frequency: '11700' });
assert.equal(highIf.ifFrequency, 1950);
assert.deepEqual(highIf.warnings, [], '1,950 MHz is the top of the low-band output');
const offBand = run({ direction: 'rf-to-if', band: 'ku-high', frequency: '11000' });
assert.equal(offBand.warnings.length, 2, 'an RF below the high band and an IF below its window');
const generic = run({ direction: 'rf-to-if', band: 'custom', frequency: '11000', lo: '12000', side: 'above' });
assert.equal(generic.ifFrequency, 1000);
assert.deepEqual(generic.warnings, []);

// ---- Refusals, pinned by the page's own wording.
const refusals = [
  [{ direction: 'up', band: 'ku-low', frequency: '1200' }, 'Choose the conversion direction.'],
  [{ direction: 'if-to-rf', band: 'ka', frequency: '1200' }, 'Choose an LNB from the list.'],
  [{ direction: 'if-to-rf', band: 'ku-low', frequency: '' }, 'Enter a frequency in MHz.'],
  [{ direction: 'if-to-rf', band: 'ku-low', frequency: 'abc' }, 'The frequency must be a number in MHz.'],
  [{ direction: 'if-to-rf', band: 'ku-low', frequency: '50' }, 'The frequency must be between 100 and 40000 MHz.'],
  [{ direction: 'if-to-rf', band: 'ku-low', frequency: '40001' }, 'The frequency must be between 100 and 40000 MHz.'],
  [{ direction: 'if-to-rf', band: 'custom', frequency: '1200', lo: '' }, 'Enter the local oscillator frequency in MHz.'],
  [{ direction: 'if-to-rf', band: 'custom', frequency: '1200', lo: '9750.5.1' }, 'The local oscillator must be a number in MHz.'],
  [{ direction: 'if-to-rf', band: 'custom', frequency: '1200', lo: '500' }, 'The local oscillator must be between 1000 and 40000 MHz.'],
  [{ direction: 'if-to-rf', band: 'custom', frequency: '1200', lo: '10000', side: 'middle' }, 'Choose whether the local oscillator sits above or below the RF.'],
  [{ direction: 'if-to-rf', band: 'c-band', frequency: '6000' }, 'The IF must be below the local oscillator (5,150 MHz) on this LNB.'],
  [{ direction: 'rf-to-if', band: 'ku-low', frequency: '9750' }, 'The RF must be above the local oscillator (9,750 MHz) for this LNB.'],
  [{ direction: 'rf-to-if', band: 'c-band', frequency: '5150' }, 'The RF must be below the local oscillator (5,150 MHz) on this LNB.']
];
for (const [input, message] of refusals) {
  assert.equal(failure(input), message, JSON.stringify(input));
}

// The limits are inclusive, and a decimal comma is accepted.
assert.equal(run({ direction: 'if-to-rf', band: 'ku-low', frequency: '100' }).rf, 9850);
assert.equal(run({ direction: 'if-to-rf', band: 'ku-low', frequency: '1200,5' }).rf, 10950.5);
assert.equal(run({ direction: 'rf-to-if', band: 'c-band', frequency: '4192,5' }).ifFrequency, 957.5);

// ---- Formatting helpers used by the page.
assert.equal(C.group(10950), '10,950');
assert.equal(C.group(957.5), '957.5');
assert.equal(C.round(1947.4999999, 3), 1947.5);

// ---- Catalog replay: every case in the shipped record.
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const entry = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(entry, 'catalog record missing');
assert.equal(entry.name, 'LNB Frequency Converter');
assert.equal(entry.category, 'Communications Engineering');
assert.equal(entry.subcategory, 'Conversion');
assert.equal(entry.risk, 'low');
assert.equal(entry.maturity, 'draft');
assert.equal(entry.listed, true);
assert.ok(entry.method.length > 900, 'the method explains the mixing rule and the limits');
assert.equal(entry.sources.length, 2, 'two sources for the published oscillator figures');
for (const source of entry.sources) {
  assert.ok(/^https:\/\//.test(source.url), 'sources are https: ' + source.url);
}
assert.equal(entry.testCases.length, 10, 'all catalog cases shipped');
const kinds = (kind) => entry.testCases.filter((testCase) => testCase.kind === kind).length;
assert.equal(kinds('golden'), 5);
assert.equal(kinds('boundary'), 2);
assert.equal(kinds('validation'), 3);

const close = (actual, expected, where) => {
  const decimals = (String(expected).split('.')[1] || '').length;
  const tolerance = 0.5 * Math.pow(10, -decimals) + 1e-9;
  assert.ok(Math.abs(actual - expected) <= tolerance, where + ': ' + actual + ' != ' + expected);
};
for (const testCase of entry.testCases) {
  if (testCase.expectedError) {
    assert.equal(failure(testCase.input), testCase.expectedError, testCase.name);
    continue;
  }
  const result = run(testCase.input);
  for (const [key, expected] of Object.entries(testCase.expected)) {
    if (typeof expected === 'number') {
      close(result[key], expected, testCase.name + ' ' + key);
    } else {
      assert.deepEqual(result[key], expected, testCase.name + ' ' + key);
    }
  }
}

// ---- The page stays offline and self-contained.
assert.ok(!/<script[^>]+src="https?:/.test(html), 'no remote scripts');
assert.ok(!/<link[^>]+href="https?:/.test(html), 'no remote stylesheets');
assert.ok(!/\bfetch\s*\(|XMLHttpRequest|localStorage|sessionStorage/.test(html), 'no network or storage calls');
assert.ok(!/\son(?:click|change|input|submit)=/i.test(html), 'no inline event handlers');
assert.ok(html.includes('id="lc-lo-field" hidden'), 'the custom oscillator starts hidden');
assert.ok(html.includes('id="lc-side-field" hidden'), 'the custom side starts hidden');

console.log('lnb-frequency-converter: all checks passed');
