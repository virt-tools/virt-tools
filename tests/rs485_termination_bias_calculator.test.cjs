/* RS-485 termination and failsafe bias calculator: replays every catalog case, re-derives
   the idle divider from Ohm's law independently of the page core, and pins the page
   contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'rs485-termination-bias-calculator';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* rs485-core:start */';
const endMarker = '/* rs485-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\.|navigator\.|fetch\(|localStorage|XMLHttpRequest/.test(core),
  'the core stays free of DOM, storage and network access');

const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = Rs485Core;', sandbox);
const C = sandbox.module.exports;

const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const entry = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(entry, 'catalog record missing');
assert.equal(catalog.tools.length, 2673, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2412, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Communications Engineering').length, 64, 'Communications Engineering count');
assert.equal(entry.category, 'Communications Engineering', 'category');
assert.equal(entry.subcategory, 'Estimation & calculation', 'subcategory');
assert.equal(entry.risk, 'low', 'risk');
assert.equal(entry.maturity, 'draft', 'maturity');
assert.equal(entry.listed, true, 'listed');
assert.equal(entry.reviewedAt, null, 'not reviewed yet');
assert.equal(entry.testCases.length, 26, `expected 26 cases, found ${entry.testCases.length}`);
assert.equal(entry.testCases.filter((testCase) => testCase.kind === 'golden').length, 10, 'goldens pinned');
assert.equal(entry.testCases.filter((testCase) => testCase.kind === 'boundary').length, 6, 'boundaries pinned');
assert.equal(entry.testCases.filter((testCase) => testCase.kind === 'validation').length, 10, 'refusals pinned');
assert.ok(entry.sources.some((source) => /slla272d\.pdf$/.test(source.url || '')), 'the failsafe design guide is cited');
assert.ok(entry.sources.some((source) => /slla070d\.pdf$/.test(source.url || '')), 'the standards overview is cited');
assert.ok(/200 mV/.test(entry.description), 'description names the receiver threshold');
assert.ok(/unit load/.test(entry.description), 'description names the unit load');
assert.ok(typeof entry.method === 'string' && /R_AB/.test(entry.method), 'method is a plain string');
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
}

const close = (actual, expected, label, tolerance = 0.05) => {
  assert.equal(typeof actual, 'number', `${label}: not a number`);
  assert.ok(Math.abs(actual - expected) <= tolerance,
    `${label}: expected ${expected}, got ${actual}`);
};

// ---- Catalog cases: every golden, boundary and refusal replayed through the page core.
for (const testCase of entry.testCases) {
  const label = testCase.name;
  if (testCase.expected.error) {
    assert.throws(() => C.run(testCase.input), (error) => error.message === testCase.expected.error, label);
    continue;
  }
  const result = C.run(testCase.input);
  for (const [key, value] of Object.entries(testCase.expected)) {
    if (typeof value === 'number') close(result[key], value, `${label}: ${key}`);
    else assert.equal(result[key], value, `${label}: ${key}`);
  }
  assert.ok(Array.isArray(result.notes), `${label}: notes array`);
}

// ---- Independent reading: one terminations pair, one unit-load pair, one bias pair.
function expected(input) {
  const vcc = Number(input.vcc);
  const ends = Number(input.ends);
  const term = Number(input.termination);
  const bias = Number(input.bias);
  const units = Number(input.units);
  const rTerm = term / ends;
  const rLoad = 12000 / units;
  const rAb = 1 / (1 / rTerm + 1 / rLoad);
  const vab = vcc * rAb / (2 * bias + rAb);
  return { rTerm, rLoad, rAb, vabMv: vab * 1000, currentMa: 1000 * vcc / (2 * bias + rAb) };
}

const base = { vcc: '5', ends: '2', termination: '120', bias: '560', units: '1' };
const run = (over) => C.run(Object.assign({}, base, over));

// The divider identity holds for a grid of bus values.
for (const vcc of ['1', '3.3', '5', '12', '24']) {
  for (const term of ['50', '120', '1000']) {
    for (const bias of ['10', '560', '100000']) {
      for (const units of ['0.125', '1', '32']) {
        const input = { vcc, ends: '2', termination: term, bias, units };
        const want = expected(input);
        const got = C.run(input);
        close(got.rAb, want.rAb, `rAb ${JSON.stringify(input)}`, 0.01);
        close(got.vabMv, want.vabMv, `vab ${JSON.stringify(input)}`, 0.06);
        close(got.currentMa, want.currentMa, `current ${JSON.stringify(input)}`, 0.01);
        assert.ok(got.vabMv <= Number(vcc) * 1000 + 1e-6, 'the idle differential cannot exceed the supply');
      }
    }
  }
}

// More bias resistance lowers the idle differential; more receiver load lowers it too.
let previous = Infinity;
for (const bias of ['100', '220', '390', '560', '1000', '4700']) {
  const value = run({ bias }).vabMv;
  assert.ok(value < previous, `bias ${bias} should lower V_AB`);
  previous = value;
}
previous = Infinity;
for (const units of ['0.125', '1', '8', '32']) {
  const value = run({ units }).vabMv;
  assert.ok(value < previous, `load ${units} should lower V_AB`);
  previous = value;
}

// The recommended resistor lands on a 250 mV idle differential at the entered load.
for (const over of [{}, { units: '8' }, { units: '32' }, { vcc: '3.3' }, { vcc: '12', bias: '1000' }]) {
  const first = run(over);
  const again = run(Object.assign({}, over, { bias: String(first.recommendedBias) }));
  close(again.vabMv, 250, `recommendation ${JSON.stringify(over)}`, 0.6);
}

// The unit-load ceiling reproduces exactly 200 mV when it is not clipped at 32.
const ceiling = run({ bias: '700' });
assert.ok(ceiling.unitsMax > 0 && ceiling.unitsMax < 32, 'ceiling case is below the bus maximum');
close(run({ bias: '700', units: String(ceiling.unitsMax) }).vabMv, 200, 'unit-load ceiling', 0.6);
const clipped = run({});
assert.equal(clipped.unitsMax, 32);
assert.equal(clipped.unitsMaxCapped, true, 'a bus that could carry more than 32 loads is clipped');

// Status bands sit on the two thresholds, not on an arbitrary round number.
assert.equal(run({ bias: '100000' }).status, 'fail');
assert.equal(run({ bias: '560', units: '8' }).status, 'marginal');
assert.equal(run({ bias: '390' }).status, 'ok');

// Terminations and ends are honoured, and an odd end count is refused.
assert.equal(run({ ends: '1' }).rTerm, 120);
assert.equal(run({ ends: 'both' }).rTerm, 60);
assert.equal(run({ ends: 'one' }).rTerm, 120);
assert.throws(() => run({ ends: '0' }), /Choose whether one or both cable ends are terminated/);
assert.throws(() => run({ ends: '' }), /Choose whether one or both cable ends are terminated/);

// A single-ended trunk is called out, as is a marginal idle differential.
assert.ok(run({ ends: '1' }).notes.some((note) => /Only one cable end is terminated/.test(note)));
assert.ok(run({ bias: '560', units: '8' }).notes.some((note) => /less than 50 mV/.test(note)));

// Refusals keep the field's own message and never echo the value.
for (const [field, value, message] of [
  ['vcc', '0', 'Supply voltage must be a number from 1 to 30 V.'],
  ['termination', '1001', 'Termination resistor must be a number from 50 to 1000 ohms.'],
  ['bias', '100001', 'Bias resistor must be a number from 10 to 100000 ohms.'],
  ['units', '0.1', 'Receiver unit loads must be a number from 0.125 to 32 unit loads.'],
  ['termination', '', 'Termination resistor must be a number from 50 to 1000 ohms.'],
]) {
  assert.throws(() => run({ [field]: value }), (error) => error.message === message, `${field}=${value}`);
}

// ---- Page contract: a labelled form, one action, a live result region.
assert.ok(/<form id="rs485-form"/.test(html), 'form present');
for (const id of ['in-vcc', 'in-ends', 'in-term', 'in-bias', 'in-units']) {
  assert.ok(new RegExp(`<label[^>]*for="${id}"`).test(html), `label for ${id}`);
  assert.ok(new RegExp(`id="${id}"`).test(html), `control ${id}`);
}
assert.ok(/<button[^>]*type="submit"/.test(html), 'submit button');
assert.ok(/<button[^>]*type="button"[^>]*id="reset"/.test(html), 'reset button');
assert.ok(/id="out"[^>]*aria-live="polite"/.test(html) || /aria-live="polite"[^>]*id="out"/.test(html), 'result region is live');
assert.ok(/role="alert"/.test(html), 'error region is announced');
assert.ok(!/https?:\/\//.test(html), 'the page loads no external origin');
assert.ok(/<meta name="viewport"/.test(html), 'viewport meta');

console.log(`rs485-termination-bias-calculator: ${entry.testCases.length} catalog cases, divider grid and page contract ok`);
