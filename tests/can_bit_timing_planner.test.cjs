/* CAN bus bit timing planner: replays every catalog case, re-derives the bit
   timing identities from the result instead of trusting the core, and pins the
   page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'can-bit-timing-planner';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* can-bit-timing-core:start */';
const endMarker = '/* can-bit-timing-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\.|navigator\.|fetch\(|localStorage|XMLHttpRequest/.test(core),
  'the core stays free of DOM, storage and network access');

const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = CanTimingCore;', sandbox);
const C = sandbox.module.exports;

const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const entry = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(entry, 'catalog record missing');
assert.equal(catalog.tools.length, 3039, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed !== false).length, 2777, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Communications Engineering').length, 79,
  'Communications Engineering count');
assert.equal(entry.category, 'Communications Engineering', 'category');
assert.equal(entry.subcategory, 'Estimation & calculation', 'subcategory');
assert.equal(entry.risk, 'low', 'risk');
assert.equal(entry.maturity, 'draft', 'maturity');
assert.equal(entry.listed, true, 'listed');
assert.equal(entry.reviewedAt, null, 'not reviewed yet');
assert.equal(entry.testCases.length, 31, `expected 31 cases, found ${entry.testCases.length}`);
assert.equal(entry.testCases.filter((testCase) => testCase.kind === 'golden').length, 11, 'goldens pinned');
assert.equal(entry.testCases.filter((testCase) => testCase.kind === 'boundary').length, 7, 'boundaries pinned');
assert.equal(entry.testCases.filter((testCase) => testCase.kind === 'validation').length, 13, 'refusals pinned');
assert.ok(entry.sources.some((source) => /slla270\.pdf$/.test(source.url || '')), 'the TI physical layer note is cited');
assert.ok(entry.sources.some((source) => /MCP2515.*\.pdf$/.test(source.url || '')), 'the MCP2515 datasheet is cited');
assert.ok(entry.sources.some((source) => /wikipedia\.org\/wiki\/CAN_bus$/.test(source.url || '')), 'the CAN bus reference is cited');
assert.equal(entry.sources.length, 3, 'three sources');
assert.ok(/prescaler/.test(entry.description), 'description names the prescaler');
assert.ok(/sample point/.test(entry.description), 'description names the sample point');
assert.ok(/propagation/.test(entry.description), 'description names the propagation segment');
assert.ok(typeof entry.method === 'string' && /TSEG1/.test(entry.method), 'method is a plain string');
assert.equal(new Set(entry.aliases).size, entry.aliases.length, 'aliases are internally unique');
assert.equal(new Set(entry.tags).size, entry.tags.length, 'tags are internally unique');

// ---- No other record claims this slug, name or alias.
for (const other of catalog.tools) {
  if (other.slug === slug) continue;
  assert.notEqual(other.name.toLowerCase(), entry.name.toLowerCase(), `name claimed by ${other.slug}`);
  for (const alias of other.aliases || []) {
    assert.ok(!entry.aliases.map((value) => value.toLowerCase()).includes(alias.toLowerCase()),
      `alias ${alias} claimed by ${other.slug}`);
  }
  assert.notEqual(other.slug, slug, 'slug is unique');
}

const close = (actual, expected, label, tolerance = 0.05) => {
  assert.equal(typeof actual, 'number', `${label}: not a number`);
  assert.ok(Math.abs(actual - expected) <= tolerance,
    `${label}: expected ${expected}, got ${actual}`);
};

// ---- Catalog cases: every golden, boundary and refusal replayed through the page core.
for (const testCase of entry.testCases) {
  const label = testCase.name;
  const error = testCase.expected && testCase.expected.error;
  if (error) {
    assert.throws(() => C.run(testCase.input), (thrown) => thrown.message === error, label);
    continue;
  }
  const result = C.run(testCase.input);
  for (const [key, value] of Object.entries(testCase.expected)) {
    if (typeof value === 'number') close(result[key], value, `${label}: ${key}`);
    else assert.equal(result[key], value, `${label}: ${key}`);
  }
  assert.ok(Array.isArray(result.notes), `${label}: notes array`);
}

const base = { clock: '8', bitrate: '500', samplePoint: '87.5', busLength: '40', loopDelay: '250' };
const run = (over) => C.run(Object.assign({}, base, over));

// ---- Independent reading of one plan: the segments must fill the bit, the
// sample point sits after TSEG1, and the bus must fit the propagation segment.
function audit(result, input) {
  const clock = Number(input.clock) * 1e6;
  const bus = Number(input.busLength);
  const loop = Number(input.loopDelay);
  assert.ok(['ok', 'marginal', 'fail', 'none'].includes(result.status), 'known status');
  if (result.status === 'none') return;
  assert.ok(result.quanta >= 8 && result.quanta <= 25, 'quanta inside the search window');
  assert.ok(result.tseg1 >= 1 && result.tseg1 <= 16, 'TSEG1 inside the controller range');
  assert.ok(result.tseg2 >= 1 && result.tseg2 <= 8, 'TSEG2 inside the controller range');
  assert.equal(1 + result.tseg1 + result.tseg2, result.quanta, 'the segments fill the bit');
  assert.ok(result.propTq >= 0 && result.propTq <= result.tseg1 - 1, 'phase segment 1 keeps room');
  assert.equal(result.phase1, result.tseg1 - result.propTq, 'phase segment 1 is the remainder');
  assert.equal(result.sjw, Math.min(4, result.phase1, result.tseg2), 'SJW rule');
  close(result.actualKbps, clock / (result.brp * result.quanta) / 1000, 'bit rate identity', 0.001);
  close(result.sp, (1 + result.tseg1) / result.quanta * 100, 'sample point identity', 0.01);
  close(result.bitNs, result.quanta * result.tqNs, 'bit time identity', 0.05);
  const propagation = 2 * 5 * bus + loop;
  assert.ok(result.propTq * result.tqNs + 2 >= propagation, 'propagation segment covers the round trip');
  close(result.maxBusM, ((result.tseg1 - 1) * result.tqNs - loop) / 10, 'longest bus identity', 0.08);
  assert.ok(result.maxBusM + 1e-9 >= bus, 'the entered bus fits the timing');
  if (result.status === 'ok') assert.ok(Math.abs(result.ppm) <= 200 && result.spDiff <= 2, 'ok band');
  if (result.status === 'marginal') {
    assert.ok(Math.abs(result.ppm) <= 2000 && result.spDiff <= 10, 'marginal band');
    assert.ok(Math.abs(result.ppm) > 200 || result.spDiff > 2, 'marginal is outside the ok band');
  }
  if (result.status === 'fail') assert.ok(Math.abs(result.ppm) > 2000, 'fail needs a rate error');
}

// ---- A grid of clocks, rates, sample points and buses, held to the identities.
const clocks = ['1', '4', '8', '16', '20', '24', '32', '42', '66.6667', '100', '160', '200'];
const rates = ['5', '10', '20', '50', '83.333', '125', '250', '500', '800', '1000'];
const points = ['50', '62.5', '75', '87.5', '95'];
const buses = ['0', '1', '10', '40', '100', '250', '500', '1000'];
for (const clock of clocks) {
  for (const rate of rates) {
    for (const point of points) {
      for (const bus of buses) {
        const input = { clock, bitrate: rate, samplePoint: point, busLength: bus, loopDelay: '250' };
        audit(C.run(input), input);
      }
    }
  }
}
const seen = { ok: 0, marginal: 0, fail: 0, none: 0 };
for (const clock of clocks) {
  for (const rate of rates) {
    for (const point of points) {
      seen[C.run({ clock, bitrate: rate, samplePoint: point, busLength: '40', loopDelay: '250' }).status] += 1;
    }
  }
}
assert.ok(seen.ok > 100 && seen.fail > 0 && seen.none > 0, `the grid exercises every status: ${JSON.stringify(seen)}`);

// ---- A longer bus never leaves more headroom on the same timing.
let previousHeadroom = Infinity;
for (const bus of ['0', '10', '20', '40', '80', '160']) {
  const result = C.run({ clock: '16', bitrate: '250', samplePoint: '87.5', busLength: bus, loopDelay: '250' });
  assert.notEqual(result.status, 'none', `a ${bus} m bus fits 250 kbit/s at 16 MHz`);
  const headroom = result.maxBusM - Number(bus);
  assert.ok(headroom <= previousHeadroom + 1e-9, `headroom must not grow with bus length at ${bus} m`);
  previousHeadroom = headroom;
}

// ---- Status bands sit on the 200 ppm and 2,000 ppm edges and on sample-point drift.
assert.equal(run({}).status, 'ok');
assert.equal(run({ clock: '8.0032' }).status, 'marginal', 'a 400 ppm clock is marginal');
assert.ok(Math.abs(run({ clock: '8.0032' }).ppm - 400) <= 1, 'the 8.0032 MHz error reads 400 ppm');
assert.equal(run({ clock: '11.0592' }).status, 'fail', 'a 5,381 ppm error fails');
assert.equal(run({ samplePoint: '78' }).status, 'marginal', 'a 3 point sample drift is marginal');
assert.equal(run({ samplePoint: '78' }).sp, 75, '78% lands on 75% at 16 quanta');
assert.equal(run({ bitrate: '1000', clock: '16', samplePoint: '75' }).status, 'marginal',
  'the propagation segment pushes the sample point past 75%');
assert.equal(run({ bitrate: '1000', clock: '16', samplePoint: '75' }).sp, 81.25, 'forced sample point');
assert.ok(run({ bitrate: '1000', clock: '16', samplePoint: '75' }).notes.some((note) => /sample point to 81.25%/.test(note)));

// ---- A zero-length bus still carries the loop delay, and a long one is refused.
assert.equal(run({ busLength: '0', loopDelay: '250' }).propTq, 2);
assert.ok(run({ busLength: '0' }).notes.some((note) => /zero bus length still budgets/.test(note)));
const blocked = run({ busLength: '500' });
assert.equal(blocked.status, 'none');
assert.equal(blocked.reason, 'propagation');
assert.ok(/needs 21 time quanta of round-trip propagation/.test(blocked.notes[0]), blocked.notes[0]);
assert.ok(/TSEG1 can hold at most 6 tq/.test(blocked.notes[0]), 'the message names the TSEG1 ceiling');
assert.equal(blocked.brp, null, 'a refused plan carries no prescaler');

const sampleBlocked = C.run({ clock: '8', bitrate: '500', samplePoint: '50', busLength: '40', loopDelay: '250' });
assert.equal(sampleBlocked.status, 'ok', 'the default bus still fits a 50% sample point');
const tooEarly = C.run({ clock: '8', bitrate: '500', samplePoint: '50', busLength: '40', loopDelay: '750' });
assert.equal(tooEarly.status, 'none');
assert.equal(tooEarly.reason, 'sample');
assert.ok(/within 10 points of the requested 50%/.test(tooEarly.notes[0]), tooEarly.notes[0]);

const outOfRange = C.run({ clock: '200', bitrate: '5', samplePoint: '87.5', busLength: '0', loopDelay: '0' });
assert.equal(outOfRange.status, 'none');
assert.equal(outOfRange.reason, 'range');
assert.equal(outOfRange.notes[0], 'No prescaler of 1 to 1024 gives a bit of 8 to 25 time quanta at this clock and bit rate.');

// ---- Decimal commas are read, exponents and text are not.
assert.deepEqual(C.run(Object.assign({}, base, { bitrate: '500,0' })), C.run(base));
for (const [field, value, message] of [
  ['clock', '0', 'Controller clock must be a number from 1 to 200 MHz.'],
  ['clock', '200.5', 'Controller clock must be a number from 1 to 200 MHz.'],
  ['bitrate', '0.5', 'Bit rate must be a number from 5 to 1000 kbit/s.'],
  ['samplePoint', '1e2', 'Target sample point must be a number from 50 to 95 %.'],
  ['busLength', '1,5 m', 'Bus length must be a number from 0 to 1000 m.'],
  ['loopDelay', '250ns', 'Transceiver loop delay must be a number from 0 to 2000 ns.'],
]) {
  assert.throws(() => run({ [field]: value }), (error) => error.message === message, `${field}=${value}`);
}

// ---- Page contract: a labelled form, one action, a live result region.
assert.ok(/<form id="can-form"/.test(html), 'form present');
for (const id of ['in-clock', 'in-bitrate', 'in-sample', 'in-length', 'in-loop']) {
  assert.ok(new RegExp(`<label[^>]*for="${id}"`).test(html), `label for ${id}`);
  assert.ok(new RegExp(`id="${id}"`).test(html), `control ${id}`);
}
assert.ok(/<button[^>]*type="submit"/.test(html), 'submit button');
assert.ok(/<button[^>]*type="button"[^>]*id="reset"/.test(html), 'reset button');
assert.ok(/id="out"[^>]*aria-live="polite"/.test(html) || /aria-live="polite"[^>]*id="out"/.test(html), 'result region is live');
assert.ok(/role="alert"/.test(html), 'error region is announced');
assert.ok(!/https?:\/\//.test(html), 'the page loads no external origin');
assert.ok(/<meta name="viewport"/.test(html), 'viewport meta');
assert.ok(/<h1>/.test(html), 'page heading');
assert.ok(!/class="[^"]*\bback\b/.test(html), 'no page-level back link');

console.log(`can-bit-timing-planner: ${entry.testCases.length} catalog cases, ${clocks.length * rates.length * points.length * buses.length} grid plans and the page contract ok`);
