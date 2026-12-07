/* Regression checks for the audio slew-rate core and its catalog cases. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'audio-slew-rate-calculator';
const html = fs.readFileSync(path.join(root, `frontend/tools/${slug}/index.html`), 'utf8');
const start = html.indexOf('/* audio-slew-core:start */');
const end = html.indexOf('/* audio-slew-core:end */');
assert.ok(start > -1 && end > start, 'audio slew core markers missing');
const core = html.slice(start, end + '/* audio-slew-core:end */'.length);
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = AudioSlewCore;', sandbox);
const C = sandbox.module.exports;

const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const matches = catalog.tools.filter((tool) => tool.slug === slug);
assert.equal(matches.length, 1, 'catalog slug must exist exactly once');
const entry = matches[0];

const run = (input) => C.build({ ...C.DEFAULTS, ...input });
const failure = (input) => {
  try {
    run(input);
  } catch (error) {
    return error.message;
  }
  return null;
};
const near = (actual, expected, label, eps = 1e-9) => {
  assert.ok(
    Math.abs(actual - expected) <= eps * Math.max(1, Math.abs(expected)),
    `${label}: expected ${expected}, got ${actual}`
  );
};

// --- Independent reference: separate code path, own constants. ---
const ref = (input) => {
  const state = { ...C.DEFAULTS, ...input };
  const num = (value) => Number(String(value).trim().replace(/,/g, '.'));
  const power = num(state.power);
  const load = num(state.load);
  const sr = num(state.slewRate);
  const freq = num(state.topFrequency);
  const v2 = 2 * power * load;
  const vpk = Math.pow(v2, 0.5);
  const vrms = Math.pow(power * load, 0.5);
  const need = (2 * Math.PI * freq * vpk) / 1e6;
  const fmax = (sr * 1e6) / (2 * Math.PI * vpk);
  return {
    vrms,
    vpk,
    irms: vrms / load,
    ipk: vpk / load,
    requiredSlew: need,
    maxFrequency: fmax,
    slewMargin: sr / need,
    slewMarginDb: 10 * Math.log10((sr / need) * (sr / need)),
    fullSwingUs: (2 * vpk) / sr,
  };
};

// Documented anchors a reviewer can check by hand.
const defaults = run({});
near(defaults.vpk, 40, 'default peak voltage', 1e-12);
near(defaults.ipk, 5, 'default peak current', 1e-12);
near(defaults.vrms, 28.284271247, 'default RMS voltage', 1e-8);
near(defaults.requiredSlew, 5.026548246, 'default required slew rate', 1e-8);
near(defaults.maxFrequency, 198943.678864869, 'default full-power bandwidth', 1e-8);
near(defaults.slewMargin, 9.947183943, 'default slew margin', 1e-8);
near(defaults.slewMarginDb, 19.95400298, 'default slew margin in dB', 1e-8);
near(defaults.fullSwingUs, 1.6, 'default full-swing time', 1e-8);
assert.equal(defaults.coversTop, true);
assert.equal(defaults.warningCount, 0, 'the default amplifier has no warning');
assert.equal(defaults.bands.length, 5);
assert.deepEqual(Array.from(defaults.bands, (row) => row.frequency), [1000, 5000, 10000, 20000, 40000]);
assert.equal(defaults.bands.filter((row) => row.covered).length, 5);
assert.match(defaults.summary, /40\.0 V peak into 8 ohms needs 5\.03 V\/us at 20\.0 kHz/);

// A chip amp: 20 W into 8 ohms at 8 V/us is full power to 71 kHz.
const chip = run({ power: '20', slewRate: '8' });
near(chip.vpk, 17.88854382, 'chip amp peak voltage', 1e-8);
near(chip.requiredSlew, 2.247940714, 'chip amp requirement', 1e-8);
near(chip.maxFrequency, 71176.254341718, 'chip amp full-power bandwidth', 1e-8);
assert.equal(chip.coversTop, true);
assert.equal(chip.warningCount, 0);

// A slew-limited set: 0.1 V/us into the same load only reaches 398 Hz.
const slow = run({ slewRate: '0.1' });
assert.equal(slow.coversTop, false);
near(slow.maxFrequency, 397.88735773, 'slow amplifier bandwidth', 1e-8);
assert.ok(slow.warnings.some((line) => line.includes('full power only to 0.4 kHz')));
assert.equal(slow.bands.filter((row) => row.covered).length, 0);

// Very fast amplifiers are flagged as limited by something other than slew rate.
const fast = run({ slewRate: '1000' });
near(fast.maxFrequency, 3978873.577297383, 'fast amplifier bandwidth', 1e-8);
assert.ok(fast.warnings.some((line) => line.includes('Slew rate is not the limit')));
near(fast.fullSwingUs, 0.08, 'fast amplifier swing time', 1e-12);

// High current at high power is called out; a normal 500 W / 4 ohm set is not.
const heavy = run({ power: '10000' });
near(heavy.ipk, 50, '10 kW peak current', 1e-12);
assert.equal(heavy.coversTop, false, '10 kW at 50 V/us is slew-limited at 20 kHz');
assert.ok(heavy.warnings.some((line) => line.includes('A peak at this power')));
const pa = run({ power: '500', load: '4', slewRate: '60' });
near(pa.ipk, 15.811388301, 'PA peak current', 1e-8);
assert.equal(pa.warnings.some((line) => line.includes('A peak at this power')), false);

// A narrow margin is flagged even when the band is covered.
const tight = run({ power: '100', load: '8', slewRate: '5.5' });
assert.equal(tight.coversTop, true);
assert.ok(tight.warnings.some((line) => line.includes('The margin at 20.0 kHz is only')));

// A decimal comma is accepted, and a blank or malformed field is not.
near(run({ power: '2,5' }).vpk, run({ power: '2.5' }).vpk, 'comma power', 1e-12);
assert.equal(failure({ power: '2.5.1' }), 'Output power must be a number.');
assert.equal(failure({ slewRate: '' }), 'Amplifier slew rate is required.');

// --- Sweep against the independent reference over the input lattice. ---
let compared = 0;
for (const power of ['0.1', '1', '2.5', '20', '100', '500', '1000', '10000']) {
  for (const load of ['1', '2', '4', '8', '16', '32']) {
    for (const slewRate of ['0.1', '1', '8', '50', '100', '1000']) {
      for (const topFrequency of ['1000', '20000', '100000']) {
        const input = { power, load, slewRate, topFrequency };
        const got = run(input);
        const want = ref(input);
        near(got.vrms, want.vrms, `sweep vrms ${JSON.stringify(input)}`);
        near(got.vpk, want.vpk, `sweep vpk ${JSON.stringify(input)}`);
        near(got.irms, want.irms, `sweep irms ${JSON.stringify(input)}`);
        near(got.ipk, want.ipk, `sweep ipk ${JSON.stringify(input)}`);
        near(got.requiredSlew, want.requiredSlew, `sweep required ${JSON.stringify(input)}`);
        near(got.maxFrequency, want.maxFrequency, `sweep fmax ${JSON.stringify(input)}`);
        near(got.slewMargin, want.slewMargin, `sweep margin ${JSON.stringify(input)}`);
        near(got.fullSwingUs, want.fullSwingUs, `sweep swing ${JSON.stringify(input)}`);
        assert.equal(got.coversTop, want.maxFrequency >= Number(topFrequency), `sweep covers ${JSON.stringify(input)}`);
        compared += 1;
      }
    }
  }
}
assert.ok(compared >= 800, `sweep too small: ${compared}`);

// --- Catalog case replay. ---
assert.ok(Array.isArray(entry.testCases) && entry.testCases.length > 0, 'catalog cases missing');
let golden = 0;
let boundary = 0;
let validation = 0;
for (const testCase of entry.testCases) {
  if (testCase.kind === 'validation') {
    validation += 1;
    const message = failure(testCase.input);
    assert.ok(message !== null, `${testCase.name}: expected a refusal`);
    assert.equal(message, testCase.expectedError, `${testCase.name}: wrong message`);
    continue;
  }
  if (testCase.kind === 'golden') golden += 1;
  else if (testCase.kind === 'boundary') boundary += 1;
  else assert.fail(`${testCase.name}: unknown kind ${testCase.kind}`);
  const result = run(testCase.input);
  for (const [key, expected] of Object.entries(testCase.expected)) {
    if (typeof expected === 'number' && !Number.isInteger(expected)) {
      near(result[key], expected, `${testCase.name} ${key}`);
    } else {
      assert.equal(result[key], expected, `${testCase.name} ${key}`);
    }
  }
}
assert.equal(golden, 8);
assert.equal(boundary, 6);
assert.equal(validation, 13);
assert.equal(entry.testCases.length, 27);

// --- Static offline, accessibility and DOM-wiring contract. ---
assert.ok(!/fetch\(|XMLHttpRequest|localStorage|sessionStorage|indexedDB|navigator\.clipboard/.test(html), 'no network or storage');
assert.ok(!/<script[^>]+src="https?:/i.test(html), 'no remote scripts');
assert.ok(!/<link[^>]+href="https?:/i.test(html), 'no remote styles');
assert.ok(!/\son[a-z]+\s*=/i.test(html), 'no inline event handlers');
assert.ok(!/\beval\(|new Function/.test(html), 'no dynamic code evaluation');
assert.ok(html.includes('<form id="slew-form"'), 'form missing');
assert.ok(html.includes('aria-live="polite"'), 'live result missing');
assert.ok(html.includes('role="status"'), 'status role missing');
assert.ok(html.includes('@media(max-width:640px)'), 'mobile breakpoint missing');
assert.ok(html.includes('min-height:44px'), '44 px controls required');
assert.ok(html.includes('max-width:none'), 'text inputs must escape the shared 720 px cap');
for (const id of ['in-power', 'in-load', 'in-slewRate', 'in-topFrequency']) {
  assert.ok(html.includes(`id="${id}"`), `control ${id} missing`);
  assert.ok(html.includes(`for="${id}"`), `label ${id} missing`);
}
for (const id of ['preset-hifi', 'preset-pa', 'preset-chip', 'preset-headphone', 'calculate', 'reset']) {
  assert.ok(html.includes(`id="${id}"`), `button ${id} missing`);
}
const ids = Array.from(html.matchAll(/\sid="([^"]+)"/g), (match) => match[1]);
assert.equal(new Set(ids).size, ids.length, 'duplicate HTML id');
for (const match of html.matchAll(/getElementById\('([^']+)'\)/g)) {
  assert.ok(ids.includes(match[1]), `script references missing id ${match[1]}`);
}
assert.ok(html.includes('src="/assets/theme-init.js"'), 'theme bootstrap missing');
assert.ok(html.includes('href="/assets/style.css"'), 'shared stylesheet missing');
assert.ok(html.includes('src="/assets/tools.js"') && html.includes('src="/assets/app.js"'), 'shared scripts missing');
// The markup must open on the core defaults, not in a validation-error state.
assert.ok(html.includes('id="in-power" type="number" min="0.1" max="10000" step="0.1" value="100"'),
  'power must default to 100 W');
assert.ok(html.includes('id="in-load" type="number" min="1" max="32" step="0.1" value="8"'),
  'load must default to 8 ohms');
assert.ok(html.includes('id="in-slewRate" type="number" min="0.1" max="1000" step="0.1" value="50"'),
  'slew rate must default to 50 V/us');
assert.ok(html.includes('id="in-topFrequency" type="number" min="1000" max="100000" step="100" value="20000"'),
  'frequency must default to 20000 Hz');

// --- Catalog record contract. ---
assert.equal(entry.name, 'Audio Slew Rate & Power Bandwidth Calculator');
assert.equal(entry.category, 'Audio');
assert.equal(entry.subcategory, 'Estimation & calculation');
assert.equal(entry.risk, 'low');
assert.equal(entry.maturity, 'draft');
assert.equal(entry.reviewedAt, null);
assert.equal(entry.listed, true);
assert.equal(entry.sources.length, 2);
assert.ok(entry.method.includes('2 pi f Vpk') && entry.method.includes('1 to 32 ohms'));
assert.equal(new Set(entry.tags).size, entry.tags.length, 'duplicate tags');
assert.equal(new Set(entry.aliases).size, entry.aliases.length, 'duplicate aliases');
const pageDirs = fs.readdirSync(path.join(root, 'frontend', 'tools'), { withFileTypes: true })
  .filter((item) => item.isDirectory()).length;
assert.equal(catalog.tools.filter((tool) => tool.listed !== false).length, pageDirs);
const allAliases = new Map();
for (const tool of catalog.tools) {
  for (const alias of tool.aliases || []) {
    const key = alias.toLowerCase();
    if (!allAliases.has(key)) allAliases.set(key, new Set());
    allAliases.get(key).add(tool.slug);
  }
}
for (const alias of entry.aliases) {
  const owners = allAliases.get(alias.toLowerCase());
  assert.deepEqual([...owners], [slug], `alias ${alias} must belong only to ${slug}`);
}
for (const value of [entry.slug, entry.name]) {
  const key = value.toLowerCase();
  const clash = catalog.tools.filter((tool) => tool.slug !== slug
    && (tool.slug.toLowerCase() === key || tool.name.toLowerCase() === key));
  assert.equal(clash.length, 0, `${value} clashes with ${clash.map((tool) => tool.slug).join(', ')}`);
}

console.log(`audio slew rate calculator: ${compared} sweep cases, ${golden} golden, ${boundary} boundary, ${validation} validation checks passed`);
