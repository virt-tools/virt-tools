/* I2C pull-up resistor calculator: replays every catalog case, re-derives the
   pull-up window from the inputs with an independent implementation, and pins
   the page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'i2c-pull-up-resistor-calculator';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* i2c-pull-up-core:start */';
const endMarker = '/* i2c-pull-up-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\.|navigator\.|fetch\(|localStorage|XMLHttpRequest/.test(core),
  'the core stays free of DOM, storage and network access');

const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = I2cPullUpCore;', sandbox);
const C = sandbox.module.exports;

const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const entry = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(entry, 'catalog record missing');
assert.equal(catalog.tools.length, 3116, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed !== false).length, 2854, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Communications Engineering').length, 83,
  'Communications Engineering count');
assert.equal(entry.category, 'Communications Engineering', 'category');
assert.equal(entry.subcategory, 'Estimation & calculation', 'subcategory');
assert.equal(entry.risk, 'low', 'risk');
assert.equal(entry.maturity, 'draft', 'maturity');
assert.equal(entry.listed, true, 'listed');
assert.equal(entry.reviewedAt, null, 'not reviewed yet');
assert.equal(entry.testCases.length, 33, `expected 33 cases, found ${entry.testCases.length}`);
assert.equal(entry.testCases.filter((testCase) => testCase.kind === 'golden').length, 11, 'goldens pinned');
assert.equal(entry.testCases.filter((testCase) => testCase.kind === 'boundary').length, 10, 'boundaries pinned');
assert.equal(entry.testCases.filter((testCase) => testCase.kind === 'validation').length, 12, 'refusals pinned');
assert.ok(entry.sources.some((source) => /UM10204\.pdf$/.test(source.url || '')), 'the NXP user manual is cited');
assert.ok(entry.sources.some((source) => /slva689\.pdf$/.test(source.url || '')), 'the TI application note is cited');
assert.equal(entry.sources.length, 2, 'two sources');
assert.ok(/pull-up/.test(entry.description), 'description names the pull-up');
assert.ok(/rise time/.test(entry.description), 'description names the rise time');
assert.ok(/sink current/.test(entry.description), 'description names the sink current');
assert.ok(/E24/.test(entry.description), 'description names the standard value');
assert.ok(typeof entry.method === 'string' && /0\.8473/.test(entry.method), 'method is a plain string with the rise-time factor');
assert.ok(/Rp\(min\)/.test(entry.method) && /Rp\(max\)/.test(entry.method), 'method names both limits');
assert.equal(new Set(entry.aliases).size, entry.aliases.length, 'aliases are internally unique');
assert.equal(new Set(entry.tags).size, entry.tags.length, 'tags are internally unique');
for (const testCase of entry.testCases) {
  assert.deepEqual(Object.keys(testCase.input).sort(),
    ['capacitance', 'iol', 'mode', 'vdd', 'vol'], `${testCase.name}: five inputs`);
}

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
  assert.ok(Math.abs(actual - expected) <= tolerance, `${label}: expected ${expected}, got ${actual}`);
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

// ---- Independent implementation of the published sizing, used to audit the core.
const K = 0.8473;
const BASES = [1.0, 1.1, 1.2, 1.3, 1.5, 1.6, 1.8, 2.0, 2.2, 2.4, 2.7, 3.0, 3.3, 3.6, 3.9, 4.3, 4.7, 5.1, 5.6, 6.2, 6.8, 7.5, 8.2, 9.1];
const SERIES = [];
for (const decade of [100, 1000, 10000, 100000, 1000000]) {
  for (const base of BASES) {
    const value = Math.round(base * decade);
    if (value <= 1000000 && !SERIES.includes(value)) SERIES.push(value);
  }
}
SERIES.sort((a, b) => a - b);
const LIMITS = {
  standard: { tr: 1000, cb: 400 },
  fast: { tr: 300, cb: 400 },
  'fast-plus': { tr: 120, cb: 550 },
};

function oracle(input) {
  const vdd = Number(input.vdd);
  const cap = Number(input.capacitance);
  const vol = Number(input.vol);
  const iol = Number(input.iol);
  const mode = LIMITS[input.mode];
  const rpMax = mode.tr * 1000 / (K * cap);
  const rpMin = (vdd - vol) / (iol / 1000);
  let chosen = null;
  if (rpMin <= rpMax) {
    const centre = Math.sqrt(rpMin * rpMax);
    let best = Infinity;
    for (const value of SERIES) {
      if (value < rpMin - 1e-9 || value > rpMax + 1e-9) continue;
      const score = Math.abs(Math.log(value / centre));
      if (score < best - 1e-12) {
        chosen = value;
        best = score;
      }
    }
  }
  let status;
  let reason = null;
  let rise = null;
  if (chosen === null) {
    status = 'fail';
    reason = 'window';
  } else {
    rise = K * chosen * cap / 1000;
    if (cap > mode.cb) {
      status = 'fail';
      reason = 'capacitance';
    } else if (rise > 0.8 * mode.tr || chosen < 1.1 * rpMin) {
      status = 'marginal';
    } else {
      status = 'ok';
    }
  }
  return { rpMax, rpMin, chosen, rise, status, reason };
}

const audit = (input) => {
  const result = C.run(input);
  const expect = oracle(input);
  const label = JSON.stringify(input);
  close(result.rpMax, expect.rpMax, `${label}: Rp(max)`, 0.1);
  close(result.rpMin, expect.rpMin, `${label}: Rp(min)`, 0.1);
  assert.equal(result.status, expect.status, `${label}: status`);
  assert.equal(result.reason, expect.reason, `${label}: reason`);
  assert.equal(result.chosen, expect.chosen, `${label}: chosen value`);
  if (expect.chosen === null) {
    assert.equal(result.trNs, null, `${label}: no rise time without a value`);
    assert.equal(result.currentMa, null, `${label}: no current without a value`);
    assert.equal(result.powerMw, null, `${label}: no power without a value`);
    return result;
  }
  assert.ok(SERIES.includes(result.chosen), `${label}: chosen value is a series value`);
  assert.ok(result.chosen >= expect.rpMin - 1e-6 && result.chosen <= expect.rpMax + 1e-6,
    `${label}: chosen value sits inside the window`);
  close(result.trNs, expect.rise, `${label}: rise time`, 0.06);
  close(result.headroomNs, LIMITS[input.mode].tr - result.trNs, `${label}: headroom`, 0.06);
  close(result.headroomPct, 100 * (1 - result.trNs / LIMITS[input.mode].tr), `${label}: headroom %`, 0.06);
  close(result.currentMa, (Number(input.vdd) - Number(input.vol)) / result.chosen * 1000, `${label}: current`, 0.001);
  close(result.powerMw,
    (Number(input.vdd) - Number(input.vol)) ** 2 / result.chosen * 1000, `${label}: power`, 0.001);
  assert.ok(result.trNs <= LIMITS[input.mode].tr + 1e-9, `${label}: the rise time meets the mode limit`);
  assert.ok(result.cbHeadroomPf <= LIMITS[input.mode].cb - 10 + 1e-9, `${label}: capacitance headroom`);
  return result;
};

const base = { vdd: '3.3', capacitance: '200', mode: 'fast', vol: '0.4', iol: '3' };
const run = (over) => C.run(Object.assign({}, base, over));

// ---- A deterministic sweep over rails, capacitance and sink currents.
let seed = 20261214;
const next = () => {
  seed = (seed * 1103515245 + 12345) % 2147483648;
  return seed / 2147483648;
};
const modes = ['standard', 'fast', 'fast-plus'];
const seen = { ok: 0, marginal: 0, fail: 0 };
for (let i = 0; i < 1200; i += 1) {
  const input = {
    vdd: (1 + next() * 4.5).toFixed(2),
    capacitance: (10 + next() * 990).toFixed(2),
    mode: modes[i % 3],
    vol: (0.05 + next() * 0.55).toFixed(2),
    iol: (0.5 + next() * 29.5).toFixed(2),
  };
  const result = audit(input);
  seen[result.status] += 1;
}
assert.ok(seen.ok > 100 && seen.marginal > 0 && seen.fail > 0,
  `the sweep exercises every status: ${JSON.stringify(seen)}`);

// ---- A higher capacitance leaves less room above and never raises the choice.
let previousMax = Infinity;
let previousChosen = Infinity;
for (const capacitance of ['100', '150', '200', '250', '300', '350']) {
  const result = run({ capacitance });
  assert.notEqual(result.status, 'fail', `a ${capacitance} pF bus has a window in Fast-mode`);
  assert.ok(result.rpMax < previousMax, `Rp(max) falls as the bus grows at ${capacitance} pF`);
  assert.ok(result.chosen <= previousChosen, `the chosen value does not rise with capacitance at ${capacitance} pF`);
  previousMax = result.rpMax;
  previousChosen = result.chosen;
}
assert.ok(run({ capacitance: '350' }).headroomPct < run({ capacitance: '100' }).headroomPct,
  'the rise time eats more of the limit on a longer bus');

// ---- A larger sink current lowers the floor and never raises the choice.
let floor = Infinity;
for (const iol of ['3', '5', '10', '20', '30']) {
  const result = run({ iol });
  assert.ok(result.rpMin < floor, `Rp(min) falls as the sink current rises at ${iol} mA`);
  assert.ok(result.chosen >= result.rpMin, `the chosen value stays above the floor at ${iol} mA`);
  floor = result.rpMin;
}

// ---- The modes carry their published limits.
assert.deepEqual(Object.keys(C.MODES).sort(), ['fast', 'fast-plus', 'standard'], 'three modes');
assert.equal(C.MODES.standard.trNs, 1000);
assert.equal(C.MODES.fast.trNs, 300);
assert.equal(C.MODES['fast-plus'].trNs, 120);
assert.equal(C.MODES.standard.cbPf, 400);
assert.equal(C.MODES.fast.cbPf, 400);
assert.equal(C.MODES['fast-plus'].cbPf, 550);
assert.equal(C.K_RISE, 0.8473, 'the 30 to 70 percent rise factor');

// ---- The identity that fixes the whole window: Rp(max) x Cb x 0.8473 is the limit.
const identity = run({ capacitance: '220' });
close(identity.rpMax * 220 * 0.8473 / 1000, 300, 'Rp(max) reproduces the mode rise time', 0.05);
close(identity.rpMin * 3 / 1000, 3.3 - 0.4, 'Rp(min) reproduces the sink current', 0.01);

// ---- Failures: an empty window and a bus above the ceiling.
const empty = run({ capacitance: '400' });
assert.equal(empty.status, 'fail');
assert.equal(empty.reason, 'window');
assert.equal(empty.chosen, null);
assert.ok(run({ capacitance: '401' }).reason === 'window', 'above the ceiling the window closes first at 400 pF Fast-mode');
const over = run({ capacitance: '800', mode: 'standard' });
assert.equal(over.status, 'fail');
assert.equal(over.reason, 'capacitance');
assert.ok(over.chosen > 0, 'a bus above the ceiling still reports the value it would use');
assert.ok(over.notes.some((note) => /pF ceiling/.test(note)), 'the ceiling is named in the notes');

// ---- Notes follow the inputs.
assert.ok(run({ iol: '1' }).notes.some((note) => /at least 3 mA at 0.4 V/.test(note)), 'a weak sink is flagged');
assert.ok(run({ vol: '0.6' }).notes.some((note) => /caps the output low voltage at 0.4 V/.test(note)), 'VOL is flagged');
assert.ok(!run({}).notes.some((note) => /at least 3 mA/.test(note)), 'a 3 mA sink is not flagged in Fast-mode');
assert.ok(run({ mode: 'fast-plus', iol: '3' }).notes.some((note) => /at least 20 mA at 0.4 V/.test(note)),
  'Fast-mode Plus expects 20 mA');

// ---- Validation: blank, text, exponent, over-precise and out-of-range entries name their field.
for (const [field, value, message] of [
  ['vdd', '', 'Enter the supply voltage as a number in V with at most two decimals; "" is not one.'],
  ['vdd', '3.3 V', 'Enter the supply voltage as a number in V with at most two decimals; "3.3 V" is not one.'],
  ['vdd', '3.333', 'Enter the supply voltage as a number in V with at most two decimals; "3.333" has too many.'],
  ['vdd', '6', 'The supply voltage must be from 1 to 5.5 V; 6 is outside that range.'],
  ['capacitance', '1e2', 'Enter the bus capacitance as a number in pF with at most two decimals; "1e2" is not one.'],
  ['capacitance', '2000', 'The bus capacitance must be from 10 to 1000 pF; 2000 is outside that range.'],
  ['vol', 'abc', 'Enter the output low voltage as a number in V with at most two decimals; "abc" is not one.'],
  ['vol', '1.2', 'The output low voltage must be from 0.05 to 1 V; 1.2 is outside that range.'],
  ['iol', '0', 'The sink current must be from 0.5 to 30 mA; 0 is outside that range.'],
]) {
  assert.throws(() => run({ [field]: value }), (error) => error.message === message, `${field}=${value}`);
}
assert.throws(() => run({ mode: 'bogus' }), (error) => error.message === 'Choose a bus mode from the list.');
assert.deepEqual(run({ vdd: '3,3', vol: '0,4' }), run({}), 'decimal commas are read as decimal points');
assert.throws(() => run({ vdd: '1', vol: '0.95' }),
  (error) => /at least 0.1 V below the supply/.test(error.message), 'a VOL too close to the rail is refused');

// ---- Page contract: a labelled form, one action, a live result region.
assert.ok(/<form id="i2c-form"/.test(html), 'form present');
for (const id of ['in-vdd', 'in-cap', 'in-mode', 'in-vol', 'in-iol']) {
  assert.ok(new RegExp(`<label[^>]*for="${id}"`).test(html), `label for ${id}`);
  assert.ok(new RegExp(`id="${id}"`).test(html), `control ${id}`);
}
const options = html.match(/<option value="[a-z-]+"/g) || [];
assert.equal(options.length, 3, 'three bus modes offered');
for (const value of ['standard', 'fast', 'fast-plus']) {
  assert.ok(options.some((option) => option.includes(`"${value}"`)), `mode ${value} offered`);
}
assert.ok(/<button[^>]*type="submit"/.test(html), 'submit button');
assert.ok(/<button[^>]*type="button"[^>]*id="reset"/.test(html), 'reset button');
assert.ok(/min-height:46px/.test(html), '44 px or larger touch targets');
assert.ok(/id="out"[^>]*aria-live="polite"/.test(html) || /aria-live="polite"[^>]*id="out"/.test(html),
  'result region is live');
assert.ok(/role="alert"/.test(html), 'error region is announced');
assert.ok(/aria-invalid/.test(html) && /function markInvalid/.test(html), 'the refused field is marked invalid');
assert.ok(!/https?:\/\//.test(html), 'the page loads no external origin');
assert.ok(!/localStorage|sessionStorage|indexedDB|fetch\(/.test(html), 'the page stores and sends nothing');
assert.ok(/<meta name="viewport"/.test(html), 'viewport meta');
assert.ok(/<h1>/.test(html), 'page heading');
assert.ok(!/class="[^"]*\bback\b/.test(html), 'no page-level back link');

console.log(`i2c-pull-up-resistor-calculator: ${entry.testCases.length} catalog cases, 1200 swept buses and the page contract ok`);
