/* Regression checks for the amplifier dissipation core and its catalog cases. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'amplifier-dissipation-calculator';
const html = fs.readFileSync(path.join(root, `frontend/tools/${slug}/index.html`), 'utf8');
const start = html.indexOf('/* amplifier-dissipation-core:start */');
const end = html.indexOf('/* amplifier-dissipation-core:end */');
assert.ok(start > -1 && end > start, 'amplifier dissipation core markers missing');
const core = html.slice(start, end + '/* amplifier-dissipation-core:end */'.length);
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = AmplifierDissipationCore;', sandbox);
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

// --- Independent reference: dissipation from the device integral, not the closed form. ---
const refDissipation = (rail, load, vpk) => {
  const n = 4000;
  const h = Math.PI / n;
  let sum = 0;
  for (let i = 0; i < n; i += 1) {
    const t = (i + 0.5) * h;
    sum += (rail - vpk * Math.sin(t)) * (vpk / load) * Math.sin(t);
  }
  return (sum * h) / Math.PI;
};
const ref = (input) => {
  const state = { ...C.DEFAULTS, ...input };
  const num = (value) => Number(String(value).trim().replace(/,/g, '.'));
  const rail = num(state.rail);
  const load = num(state.load);
  const power = num(state.power);
  const channels = num(state.channels);
  const vpk = Math.pow(2 * power * load, 0.5);
  if (vpk > rail + 1e-9) return null;
  const ipk = vpk / load;
  const pmax = (rail * rail) / (2 * load);
  let pdc;
  let pdis;
  let eta;
  let worstPower;
  let worstDiss;
  if (String(state.cls).trim().toLowerCase() === 'ab') {
    const iq = num(state.quiescent) / 1000;
    const bias = 2 * rail * iq;
    pdis = refDissipation(rail, load, vpk) + bias;
    pdc = power + pdis;
    eta = power / pdc;
    const vstar = (2 * rail) / Math.PI;
    worstPower = (vstar * vstar) / (2 * load);
    worstDiss = refDissipation(rail, load, vstar) + bias;
  } else {
    const eff = num(state.efficiency) / 100;
    pdc = power / eff;
    pdis = pdc - power;
    eta = eff;
    worstPower = pmax;
    worstDiss = pmax * (1 / eff - 1);
  }
  return {
    vpk, vpp: 2 * vpk, ipk, pmax, pdc, pdis, eta, worstPower, worstDiss,
    pdcTotal: pdc * channels, pdisTotal: pdis * channels,
    railCurrent: pdc / (2 * rail), railCurrentTotal: (pdc * channels) / (2 * rail),
  };
};

// Documented anchors a reviewer can check by hand: 100 W into 8 ohms on +/-45 V.
const defaults = run({});
near(defaults.vpk, 40, 'default peak voltage', 1e-12);
near(defaults.vpp, 80, 'default peak-to-peak voltage', 1e-12);
near(defaults.ipk, 5, 'default peak current', 1e-12);
near(defaults.pmax, 126.5625, 'default rail-limited power', 1e-12);
near(defaults.pdc, 146.8394489, 'default DC power per channel', 1e-7);
near(defaults.pdis, 46.8394489, 'default heat per channel', 1e-7);
near(defaults.eta, 0.6810159, 'default efficiency', 1e-6);
near(defaults.worstPower, 51.2938492, 'default worst-case output power', 1e-7);
near(defaults.worstDiss, 54.8938492, 'default worst-case dissipation', 1e-7);
near(defaults.pdcTotal, 293.6788979, 'default total DC power', 1e-7);
near(defaults.pdisTotal, 93.6788979, 'default total heat', 1e-7);
near(defaults.railCurrent, 1.6315494, 'default current per rail per channel', 1e-7);
near(defaults.railCurrentTotal, 3.2630989, 'default total current per rail', 1e-7);
assert.equal(defaults.warningCount, 0, 'the default amplifier has no warning');
assert.match(defaults.summary, /Class AB: 100 W per channel into 8 ohms on ±45 V rails draws 293\.7 W DC in total at 68\.1% efficiency/);
assert.ok(defaults.explanation.length >= 4, 'method lines missing');

// Class D at 88%: 200 W per channel into 8 ohms on +/-60 V.
const classD = run({ cls: 'd', rail: '60', power: '200', efficiency: '88' });
near(classD.pdc, 227.2727273, 'class D DC power', 1e-7);
near(classD.pdis, 27.2727273, 'class D heat', 1e-7);
near(classD.eta, 0.88, 'class D efficiency', 1e-12);
near(classD.worstPower, 225, 'class D worst-case output power', 1e-12);
near(classD.worstDiss, 30.6818182, 'class D worst-case dissipation', 1e-7);
assert.ok(classD.warnings.some((line) => line.includes('Peak output is 94% of the 60 V rail')));
assert.match(classD.summary, /Class D: 200 W per channel into 8 ohms at 88\.0% efficiency/);

// The class-B ceiling: at the rail limit with no bias, efficiency is pi/4.
const idealB = run({ rail: '40', channels: '1', quiescent: '0' });
near(idealB.vpk, 40, 'rail-limited peak voltage', 1e-12);
near(idealB.eta, Math.PI / 4, 'rail-limited efficiency is pi/4', 1e-12);
assert.ok(idealB.warnings.some((line) => line.includes('Peak output is 100% of the 40 V rail')));
// At its own worst-case point the stage dissipates as much signal heat as it delivers.
const zeroBias = run({ rail: '12', power: '1', channels: '1', quiescent: '0' });
near(zeroBias.worstDiss, zeroBias.worstPower, 'with no bias the worst heat equals the output at that point', 1e-12);
for (const power of ['7.5', '7.6', '7.7']) {
  const probe = run({ rail: '12', power, channels: '1', quiescent: '0' });
  assert.ok(probe.pdis < probe.worstDiss + 1e-9, `dissipation at ${power} W is not above the worst case`);
}

// Bias-dominated, chip-amp headroom and low class-D efficiency warnings.
const biasHeavy = run({ rail: '45', channels: '1', quiescent: '500' });
assert.ok(biasHeavy.warnings.some((line) => line.includes('quiescent bias alone dissipates 45.0 W')));
const chip = run({ rail: '18', power: '20', quiescent: '30' });
assert.ok(chip.warnings.some((line) => line.includes('Peak output is 99% of the 18 V rail')));
const lossyD = run({ cls: 'd', rail: '20', power: '10', channels: '1', efficiency: '50' });
assert.ok(lossyD.warnings.some((line) => line.includes('class D efficiency of 50% is below')));

// Each class ignores the other class's field, and a decimal comma is accepted.
assert.equal(failure({ cls: 'ab', efficiency: 'not a number' }), null, 'class AB ignores efficiency');
assert.equal(failure({ cls: 'd', quiescent: 'not a number' }), null, 'class D ignores quiescent current');
near(run({ power: '2,5' }).vpk, run({ power: '2.5' }).vpk, 'comma power', 1e-12);
assert.equal(failure({ rail: '45.1234' }), 'Rail voltage must be a number.');
assert.equal(failure({ power: '150' }).includes('above the 45 V rail'), true, 'above-rail refusal');

// --- Sweep against the independent integral reference over the input lattice. ---
let compared = 0;
const rails = ['3', '12', '45', '85', '200'];
const loads = ['1', '4', '8', '32'];
const powers = ['0.1', '1', '20', '100', '500'];
for (const cls of ['ab', 'd']) {
  const extras = cls === 'ab' ? ['0', '40'] : ['50', '88', '95'];
  for (const rail of rails) {
    for (const load of loads) {
      for (const power of powers) {
        for (const channels of ['1', '2']) {
          for (const extra of extras) {
            const input = cls === 'ab'
              ? { cls, rail, load, power, channels, quiescent: extra }
              : { cls, rail, load, power, channels, efficiency: extra };
            const want = ref(input);
            if (want === null) {
              assert.ok(failure(input).includes('above the'), `infeasible grid point refused ${JSON.stringify(input)}`);
              continue;
            }
            const got = run(input);
            near(got.vpk, want.vpk, `sweep vpk ${JSON.stringify(input)}`);
            near(got.ipk, want.ipk, `sweep ipk ${JSON.stringify(input)}`);
            near(got.pmax, want.pmax, `sweep pmax ${JSON.stringify(input)}`);
            near(got.worstPower, want.worstPower, `sweep worstPower ${JSON.stringify(input)}`);
            near(got.pdc, want.pdc, `sweep pdc ${JSON.stringify(input)}`, 1e-5);
            near(got.pdis, want.pdis, `sweep pdis ${JSON.stringify(input)}`, 1e-5);
            near(got.eta, want.eta, `sweep eta ${JSON.stringify(input)}`, 1e-5);
            near(got.worstDiss, want.worstDiss, `sweep worstDiss ${JSON.stringify(input)}`, 1e-5);
            near(got.pdcTotal, want.pdcTotal, `sweep pdcTotal ${JSON.stringify(input)}`, 1e-5);
            near(got.pdisTotal, want.pdisTotal, `sweep pdisTotal ${JSON.stringify(input)}`, 1e-5);
            near(got.railCurrentTotal, want.railCurrentTotal, `sweep railCurrent ${JSON.stringify(input)}`, 1e-5);
            assert.equal(got.cls, cls, `sweep class ${JSON.stringify(input)}`);
            compared += 1;
          }
        }
      }
    }
  }
}
assert.ok(compared >= 500, `sweep too small: ${compared}`);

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
    assert.equal(typeof result[key], 'number', `${testCase.name} ${key} is not numeric`);
    near(result[key], expected, `${testCase.name} ${key}`, 1e-6);
  }
}
assert.equal(golden, 9);
assert.equal(boundary, 9);
assert.equal(validation, 19);
assert.equal(entry.testCases.length, 37);

// --- Static offline, accessibility and DOM-wiring contract. ---
assert.ok(!/fetch\(|XMLHttpRequest|localStorage|sessionStorage|indexedDB|navigator\.clipboard/.test(html), 'no network or storage');
assert.ok(!/<script[^>]+src="https?:/i.test(html), 'no remote scripts');
assert.ok(!/<link[^>]+href="https?:/i.test(html), 'no remote styles');
assert.ok(!/\son[a-z]+\s*=/i.test(html), 'no inline event handlers');
assert.ok(!/\beval\(|new Function/.test(html), 'no dynamic code evaluation');
assert.ok(html.includes('<form id="amp-form"'), 'form missing');
assert.ok(html.includes('aria-live="polite"'), 'live result missing');
assert.ok(html.includes('role="status"'), 'status role missing');
assert.ok(html.includes('@media(max-width:560px)'), 'mobile breakpoint missing');
assert.ok(html.includes('@media(max-width:780px)'), 'tablet breakpoint missing');
assert.ok(html.includes('min-height:44px'), '44 px controls required');
assert.ok(html.includes('max-width:none'), 'inputs must escape the shared 720 px cap');
assert.ok(html.includes('[hidden]{display:none!important}'), 'hidden fields need an important display rule');
for (const id of ['in-cls', 'in-rail', 'in-load', 'in-power', 'in-channels', 'in-quiescent', 'in-efficiency']) {
  assert.ok(html.includes(`id="${id}"`), `control ${id} missing`);
  assert.ok(html.includes(`for="${id}"`), `label ${id} missing`);
}
for (const id of ['preset-hifi', 'preset-chip', 'preset-pa', 'preset-classd', 'calculate', 'reset']) {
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
assert.ok(html.includes('<option value="ab" selected>'), 'class must default to AB');
assert.ok(html.includes('<option value="d">'), 'class D option missing');
assert.ok(html.includes('id="in-rail" type="number" min="3" max="200" step="0.1" value="45"'), 'rail must default to 45 V');
assert.ok(html.includes('id="in-load" type="number" min="1" max="32" step="0.1" value="8"'), 'load must default to 8 ohms');
assert.ok(html.includes('id="in-power" type="number" min="0.1" max="10000" step="0.1" value="100"'), 'power must default to 100 W');
assert.ok(html.includes('id="in-channels" type="number" min="1" max="8" step="1" value="2"'), 'channels must default to 2');
assert.ok(html.includes('id="in-quiescent" type="number" min="0" max="500" step="1" value="40"'), 'quiescent must default to 40 mA');
assert.ok(html.includes('id="in-efficiency" type="number" min="50" max="99" step="0.5" value="88"'), 'efficiency must default to 88%');
assert.ok(html.includes('id="field-efficiency" hidden'), 'class D efficiency field must start hidden');
assert.equal(C.DEFAULTS.cls, 'ab');
assert.equal(C.DEFAULTS.rail, 45);
assert.equal(C.DEFAULTS.quiescent, 40);

// --- Catalog record contract. ---
assert.equal(entry.name, 'Amplifier Efficiency & Heat Dissipation Calculator');
assert.equal(entry.category, 'Audio');
assert.equal(entry.subcategory, 'Estimation & calculation');
assert.equal(entry.risk, 'low');
assert.equal(entry.maturity, 'draft');
assert.equal(entry.reviewedAt, null);
assert.equal(entry.listed, true);
assert.equal(entry.sources.length, 2);
assert.match(entry.sources[0].url, /^https:\/\/en\.wikipedia\.org\/wiki\/Power_amplifier_classes$/);
assert.match(entry.sources[1].url, /^https:\/\/www\.electronics-engineering\.com\/en\/output-stages-class-a-b-ab-d-efficiency\/$/);
assert.ok(entry.method.includes('2 Vrail / pi') && entry.method.includes('3 to 200 V'));
assert.equal(new Set(entry.tags).size, entry.tags.length, 'duplicate tags');
assert.equal(new Set(entry.aliases).size, entry.aliases.length, 'duplicate aliases');
const pageDirs = fs.readdirSync(path.join(root, 'frontend', 'tools'), { withFileTypes: true })
  .filter((item) => item.isDirectory()).length;
assert.ok(pageDirs >= catalog.tools.filter((tool) => tool.listed !== false).length, 'every listed tool needs a page');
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

console.log(`amplifier dissipation calculator: ${compared} sweep cases, ${golden} golden, ${boundary} boundary, ${validation} validation checks passed`);
