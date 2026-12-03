/* Regression checks for the MIDI Tick Calculator: the catalog cases, the tick
   and bar arithmetic derived independently, 24-pulse clock identity, round
   trips between positions and ticks, refusals, and the page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'midi-tick-calculator';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* mtk-core:start */';
const endMarker = '/* mtk-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const coreSource = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\.|localStorage|sessionStorage|fetch\(|XMLHttpRequest/.test(coreSource),
  'the core stays free of DOM, storage and network access');
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(coreSource + '\nmodule.exports = MidiTickCore;', sandbox);
const C = sandbox.module.exports;

const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record missing');
assert.equal(record.name, 'MIDI Tick Calculator');
assert.equal(record.category, 'Music');
assert.equal(record.subcategory, 'Conversion');
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.equal(record.reviewedAt, null);
assert.equal(record.listed, true);
assert.ok(record.tags.includes('midi') && record.tags.includes('ppqn'), 'tags name the domain');
assert.ok(record.aliases.length >= 8, 'aliases cover the search spellings');
assert.ok(record.method.length > 1200, 'method records the arithmetic');
assert.ok(typeof record.guidance === 'string' && record.guidance.length > 60, 'guidance states the limits');
assert.equal(record.sources.length, 2, 'two sources');
for (const source of record.sources) {
  assert.match(source.url, /^https:\/\//, 'source has an https URL');
  assert.ok(source.title.length > 80, 'source title is specific');
}
assert.ok(record.sources.some((source) => source.url.includes('ccrma.stanford.edu')), 'the SMF division reference is cited');
assert.ok(record.sources.some((source) => source.url.includes('summary-of-midi-1-0-messages')), 'the 24-pulse clock reference is cited');

assert.equal(catalog.tools.length, 2669, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2408, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Music').length, 63, 'Music count');

// The slug, name and aliases must not be shared with another record.
for (const tool of catalog.tools) {
  if (tool.slug === slug) continue;
  const others = [tool.slug, tool.name, ...(tool.aliases || []), ...(tool.tags || [])].map((value) => value.toLowerCase());
  for (const value of [record.name, ...record.aliases]) {
    assert.ok(!others.includes(value.toLowerCase()), `"${value}" collides with ${tool.slug}`);
  }
}

const failure = (input) => {
  try {
    C.calculate(input);
  } catch (error) {
    return error.message;
  }
  return null;
};

const kinds = { golden: 0, boundary: 0, validation: 0 };
for (const testCase of record.testCases) {
  kinds[testCase.kind] = (kinds[testCase.kind] || 0) + 1;
  if (testCase.kind === 'validation') {
    const message = failure(testCase.input);
    assert.ok(message, `${testCase.name}: expected a refusal`);
    assert.ok(message.includes(testCase.expectedError),
      `${testCase.name}: "${message}" does not mention "${testCase.expectedError}"`);
    continue;
  }
  const result = C.calculate(testCase.input);
  for (const [key, expected] of Object.entries(testCase.expected)) {
    assert.equal(result[key], expected, `${testCase.name}: ${key}`);
  }
  assert.equal(result.rows.length, 8, `${testCase.name}: eight result rows`);
}
assert.equal(kinds.golden, 7, 'seven golden cases');
assert.equal(kinds.boundary, 4, 'four boundary cases');
assert.equal(kinds.validation, 10, 'ten validation cases');
assert.equal(record.testCases.length, 21, 'twenty-one catalog cases');

// ---- Arithmetic derived independently ----
const tickMs = (bpm, ppqn) => 60000 / (bpm * ppqn);
assert.equal(C.calculate({ direction: 'to-time', bpm: 120, ppqn: 480, beatsPerBar: 4, bar: 2, beat: 1, tick: 0 }).seconds, 2,
  'four quarter notes at 120 BPM take two seconds');
assert.equal(C.calculate({ direction: 'to-time', bpm: 120, ppqn: 480, beatsPerBar: 4, bar: 1, beat: 1, tick: 0 }).tickMs,
  tickMs(120, 480), 'one tick at 120 BPM and 480 PPQN');
assert.ok(Math.abs(tickMs(120, 480) - 1.0416666666666667) < 1e-12, 'the tick is 1.0417 ms by hand');
assert.equal(C.calculate({ direction: 'to-time', bpm: 60, ppqn: 480, beatsPerBar: 4, bar: 1, beat: 3, tick: 0 }).seconds, 2,
  'at 60 BPM two quarter notes take two seconds');
assert.equal(C.calculate({ direction: 'to-time', bpm: 90, ppqn: 96, beatsPerBar: 3, bar: 5, beat: 2, tick: 12 }).ticks,
  (4 * 3 + 1) * 96 + 12, 'the position-to-tick formula');
assert.equal(C.calculate({ direction: 'to-time', bpm: 90, ppqn: 96, beatsPerBar: 3, bar: 5, beat: 2, tick: 12 }).seconds,
  ((4 * 3 + 1) * 96 + 12) * 60 / (90 * 96), 'the position-to-seconds formula');
assert.equal(C.calculate({ direction: 'to-time', bpm: 120, ppqn: 480, beatsPerBar: 4, bar: 3, beat: 1, tick: 0 }).samples48,
  4 * 48000, 'a bar at 120 BPM is two seconds, 96000 samples at 48 kHz');
assert.equal(C.calculate({ direction: 'to-time', bpm: 120, ppqn: 480, beatsPerBar: 4, bar: 1, beat: 2, tick: 0 }).samples441, 22050,
  'half a second is 22050 samples at 44.1 kHz');

// ---- At 24 PPQN a tick and a MIDI clock pulse are the same thing ----
for (const ticksAmount of [0, 1, 23, 24, 96, 480, 1001]) {
  const result = C.calculate({ direction: 'to-position', bpm: 120, ppqn: 24, beatsPerBar: 4, amount: String(ticksAmount), unit: 'ticks' });
  assert.equal(result.clockPulses, ticksAmount, `${ticksAmount} ticks is ${ticksAmount} clock pulses at 24 PPQN`);
}

// ---- Every position round-trips through its tick count ----
for (const ppqn of [1, 24, 96, 120, 480, 960, 32767]) {
  for (const beats of [1, 3, 4, 7]) {
    for (const bar of [1, 2, 17, 100000]) {
      const input = { direction: 'to-time', bpm: 133, ppqn, beatsPerBar: beats, bar, beat: beats, tick: ppqn - 1 };
      const forward = C.calculate(input);
      const back = C.calculate({ direction: 'to-position', bpm: 133, ppqn, beatsPerBar: beats, amount: String(forward.ticks), unit: 'ticks' });
      assert.equal(back.headline, `${bar}.${beats}.${ppqn - 1}`, `round trip at ${ppqn} PPQN, ${beats} per bar, bar ${bar}`);
      assert.ok(Math.abs(back.seconds - forward.seconds) < 1e-9, 'the round trip keeps the time');
    }
  }
}

// ---- Times between ticks are rounded down and say so ----
const between = C.calculate({ direction: 'to-position', bpm: 120, ppqn: 480, beatsPerBar: 4, amount: '1001', unit: 'ms' });
assert.equal(between.positionText, '1.3.0', '1001 ms lands just after 960 ticks');
assert.ok(between.ticks > 960 && between.ticks < 961, 'the exact tick count keeps its fraction');
assert.ok(between.warnings.some((text) => text.includes('between two ticks')), 'the rounding is explained');
const exact = C.calculate({ direction: 'to-position', bpm: 120, ppqn: 480, beatsPerBar: 4, amount: '1000', unit: 'ms' });
assert.equal(exact.warnings.length, 0, 'an exact position raises no warning');

// ---- Refusals beyond the catalog cases ----
assert.match(failure({ direction: 'to-time', bpm: '120', ppqn: '480', beatsPerBar: '4', bar: '1', beat: '1', tick: '1.5' }), /whole number/);
assert.match(failure({ direction: 'to-time', bpm: 'abc', ppqn: '480', beatsPerBar: '4', bar: '1', beat: '1', tick: '0' }), /1 to 1000 BPM/);
assert.match(failure({ direction: 'to-time', bpm: '120', ppqn: '32768', beatsPerBar: '4', bar: '1', beat: '1', tick: '0' }), /32767/);
assert.match(failure({ direction: 'to-time', bpm: '120', ppqn: '480', beatsPerBar: '0', bar: '1', beat: '1', tick: '0' }), /1 to 32/);
assert.match(failure({ direction: 'to-position', bpm: '120', ppqn: '480', beatsPerBar: '4', amount: '2', unit: '' }), /whole number|milliseconds/);

// ---- Page contract ----
assert.match(html, /<label class="f" for="mt-bpm"/);
assert.match(html, /<label class="f" for="mt-ppqn"/);
assert.match(html, /<label class="f" for="mt-bar"/);
assert.match(html, /<label class="f" for="mt-amount"/);
assert.match(html, /aria-pressed="true"/);
assert.match(html, /aria-live="polite"/);
assert.match(html, /min-height:46px/);
assert.match(html, /@media \(max-width:560px\)/);
assert.ok(!/on(?:click|input|change|submit)\s*=/.test(html), 'no inline event handlers');
assert.ok(!/<script[^>]+src=["'][^"']*(?:cdn|googleapis|unpkg)/i.test(html), 'no CDN script');
const inline = html.slice(html.indexOf(startMarker));
assert.ok(!/fetch\(|XMLHttpRequest/.test(inline), 'the page script makes no network calls');

console.log('midi tick calculator: 21 catalog cases, 7 golden, 4 boundary, 10 refusals, independent tick and bar arithmetic, 24-pulse identity, 112 round trips and page contract pass');
