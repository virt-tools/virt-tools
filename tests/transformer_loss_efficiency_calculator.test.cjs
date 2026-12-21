/* Regression checks for the transformer loss and efficiency core and its catalog cases. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'transformer-loss-efficiency-calculator';
const html = fs.readFileSync(path.join(root, `frontend/tools/${slug}/index.html`), 'utf8');
const start = html.indexOf('/* transformer-loss-efficiency-core:start */');
const end = html.indexOf('/* transformer-loss-efficiency-core:end */');
assert.ok(start > -1 && end > start, 'transformer loss core markers missing');
const core = html.slice(start, end + '/* transformer-loss-efficiency-core:end */'.length);
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = TransformerLossEfficiencyCore;', sandbox);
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

// --- Independent reference: exact BigInt rational arithmetic on thousandths, not the page's floats. ---
const toThousandths = (value) => BigInt(Math.round(Number(value) * 1000));
function exactRational(S, P0, Pk, loadPct, pf) {
  const s = toThousandths(S);       // value * 1000
  const p0 = toThousandths(P0);
  const pk = toThousandths(Pk);
  const l = toThousandths(loadPct);
  const f = toThousandths(pf);
  // denominator 10^18 for every power quantity in watts:
  //   outW = (s/1000) * (l/100000) * (f/1000) * 1000 = s*l*f / 10^8
  //   copperW = (pk/1000) * (l/100000)^2 = pk*l^2 / 10^13
  //   P0W = p0 / 1000
  const out18 = s * l * f * 10000000000n;
  const cu18 = pk * l * l * 100000n;
  const p018 = p0 * 1000000000000000n;
  const total18 = cu18 + p018;
  const efficiency = out18 === 0n ? 0 : Number((out18 * 1000000000n) / (out18 + total18)) / 1e7;
  return {
    loadedKva: Number(s * l) / 1e8,
    outputKw: Number(out18) / 1e18 / 1000,
    copperLossW: Number(cu18) / 1e18,
    totalLossW: Number(total18) / 1e18,
    efficiencyPct: efficiency,
  };
}

// --- Published anchors ---
// Zenta Engineering worked example: 200 kVA, 1.5 kW core, 3.0 kW full-load copper, 0.8 pf.
const zenta = run({ ratedKva: '200', noLoadLoss: '1500', loadLoss: '3000', loadPct: '100', powerFactor: '0.8' });
assert.equal(C.fmt(zenta.efficiencyPct, 2), '97.26');
assert.equal(C.trim(zenta.outputKw, 2), '160');
near(zenta.totalLossW, 4500, 'zenta full-load total loss', 1e-12);
assert.equal(C.fmt(zenta.maxEffPct, 2), '97.42');
assert.equal(C.trim(zenta.maxEffLoadPct, 2), '70.71');
assert.ok(Math.abs(zenta.maxEffKva - 141.4) < 0.1, 'zenta peak load about 141 kVA');
assert.equal(C.trim(zenta.maxEffLossW, 1), '3000');

// University of Anbar Example 8: 200 kVA, 1 kW iron, 1.5 kW full-load copper, 0.85 pf -> 98.55%.
const anbar = run({ ratedKva: '200', noLoadLoss: '1000', loadLoss: '1500', loadPct: '100', powerFactor: '0.85' });
assert.equal(C.fmt(anbar.efficiencyPct, 2), '98.55');
near(anbar.totalLossW, 2500, 'anbar total loss', 1e-12);
near(anbar.outputKw, 170, 'anbar output', 1e-12);

// ElectricalWorkbook condition: maximum efficiency where copper loss equals iron loss, x = sqrt(Pi/Pcu).
const balanced = run({ ratedKva: '100', noLoadLoss: '1000', loadLoss: '4000', loadPct: '75', powerFactor: '0.8' });
assert.equal(C.trim(balanced.maxEffLoadPct, 2), '50');
near(balanced.maxEffOutputKw, 40, 'default peak output', 1e-12);
near(balanced.maxEffLossW, 2000, 'default peak loss', 1e-12);
assert.equal(C.fmt(balanced.maxEffPct, 2), '95.24');

// --- Defaults and the loss model ---
const defaults = run({});
assert.equal(defaults.ratedKva, 100);
assert.equal(defaults.noLoadLoss, 1000);
assert.equal(defaults.loadLoss, 4000);
assert.equal(defaults.loadPct, 75);
assert.equal(defaults.powerFactor, 0.8);
assert.equal(C.trim(defaults.loadKva, 2), '75');
assert.equal(C.trim(defaults.outputKw, 2), '60');
near(defaults.copperLossW, 2250, 'default copper loss', 1e-12);
near(defaults.totalLossW, 3250, 'default total loss', 1e-12);
assert.equal(C.fmt(defaults.efficiencyPct, 2), '94.86');
near(defaults.fullLoadLossW, 5000, 'default full-load loss', 1e-12);
assert.equal(C.fmt(defaults.fullLoadEffPct, 2), '94.12');
assert.equal(defaults.warningCount, 0, 'the default has no warning');
assert.match(defaults.summary, /At 75% load \(75 kVA\) the losses are 3250 W and efficiency is 94\.86%; the peak is 95\.24% at 50% load\./);
assert.ok(defaults.explanation.length === 5, 'five method lines');
assert.ok(defaults.explanation.some((line) => line.includes('94.86%')));
assert.ok(defaults.explanation.some((line) => line.includes('sqrt(1000 / 4000) = 50%')));
assert.deepEqual(Array.from(defaults.rows, (row) => row.loadPct), [25, 50, 75, 100]);
assert.equal(C.trim(defaults.rows[0].outputKw, 2), '20');
assert.equal(C.fmt(defaults.rows[3].efficiencyPct, 2), '94.12');

// --- The peak moves with the loss ratio, not the power factor ---
for (const pf of ['0.4', '0.8', '1']) {
  const peak = run({ loadPct: '10', powerFactor: pf });
  assert.equal(C.trim(peak.maxEffLoadPct, 2), '50', `peak load must not depend on pf ${pf}`);
}
const flat = run({ ratedKva: '100', noLoadLoss: '4000', loadLoss: '1000', loadPct: '100', powerFactor: '1' });
assert.equal(C.trim(flat.maxEffLoadPct, 2), '200');
assert.equal(flat.warningCount, 0, 'a peak at exactly 200% is not warned');
const above = run({ ratedKva: '100', noLoadLoss: '4001', loadLoss: '1000', loadPct: '100', powerFactor: '1' });
assert.equal(above.warningCount, 1);
assert.ok(above.warnings[0].includes('above the 200% entry limit'));
const overload = run({ loadPct: '150' });
assert.equal(overload.warningCount, 1);
assert.ok(overload.warnings[0].includes('above the rated power'));

// Zero load gives zero output and zero efficiency.
const idle = run({ loadPct: '0' });
near(idle.outputKw, 0, 'zero-load output', 1e-12);
near(idle.efficiencyPct, 0, 'zero-load efficiency', 1e-12);
near(idle.totalLossW, 1000, 'zero-load loss is the no-load loss', 1e-12);
assert.equal(C.fmt(idle.efficiencyPct, 2), '0.00');

// Power factor scales the output without changing the losses.
const lowPf = run({ powerFactor: '0.5' });
near(lowPf.totalLossW, defaults.totalLossW, 'losses do not depend on pf', 1e-12);
near(lowPf.outputKw, defaults.outputKw * (0.5 / 0.8), 'output scales with pf', 1e-12);
assert.ok(lowPf.efficiencyPct < defaults.efficiencyPct, 'lower pf must lower efficiency');

// Decimal comma is accepted in every numeric field.
const comma = run({ ratedKva: '1,5', noLoadLoss: '10', loadLoss: '20', loadPct: '50', powerFactor: '0,8' });
near(comma.loadKva, 0.75, 'comma rated power', 1e-12);
near(comma.outputKw, 0.6, 'comma output', 1e-12);
near(comma.copperLossW, 5, 'comma copper loss', 1e-12);
near(comma.totalLossW, 15, 'comma total loss', 1e-12);
assert.equal(C.fmt(comma.efficiencyPct, 2), '97.56');

// Exact refusal messages.
assert.equal(failure({ ratedKva: '' }), 'Rated power is required.');
assert.equal(failure({ ratedKva: 'hundred' }), 'Rated power must be a number.');
assert.equal(failure({ ratedKva: '100.1234' }), 'Rated power must be a number.');
assert.equal(failure({ ratedKva: '-5' }), 'Rated power must be a number.');
assert.equal(failure({ ratedKva: '0' }), 'Rated power must be from 1 to 100000 kVA.');
assert.equal(failure({ ratedKva: '100001' }), 'Rated power must be from 1 to 100000 kVA.');
assert.equal(failure({ noLoadLoss: '' }), 'No-load loss is required.');
assert.equal(failure({ noLoadLoss: '0.05' }), 'No-load loss must be from 0.1 to 1000000 W.');
assert.equal(failure({ noLoadLoss: '1000001' }), 'No-load loss must be from 0.1 to 1000000 W.');
assert.equal(failure({ loadLoss: 'lots' }), 'Load loss must be a number.');
assert.equal(failure({ loadLoss: '0.09' }), 'Load loss must be from 0.1 to 1000000 W.');
assert.equal(failure({ loadPct: '' }), 'Load is required.');
assert.equal(failure({ loadPct: '-5' }), 'Load must be a number.');
assert.equal(failure({ loadPct: '200.1' }), 'Load must be from 0 to 200 %.');
assert.equal(failure({ powerFactor: '' }), 'Power factor is required.');
assert.equal(failure({ powerFactor: 'high' }), 'Power factor must be a number.');
assert.equal(failure({ powerFactor: '1.05' }), 'Power factor must be from 0.1 to 1.');
assert.equal(failure({ powerFactor: '0' }), 'Power factor must be from 0.1 to 1.');
assert.equal(failure({ powerFactor: '0.05' }), 'Power factor must be from 0.1 to 1.');

// --- Sweep against the exact rational oracle ---
let compared = 0;
const svals = ['10', '100', '500', '1000'];
const p0vals = ['100', '500', '1500'];
const pkvals = ['1000', '4000', '10000'];
const lvals = ['0', '25', '50', '75', '100', '125', '200'];
const pfvals = ['0.5', '0.8', '1'];
for (const S of svals) {
  for (const P0 of p0vals) {
    for (const Pk of pkvals) {
      for (const L of lvals) {
        for (const pf of pfvals) {
          const want = exactRational(S, P0, Pk, L, pf);
          const got = run({ ratedKva: S, noLoadLoss: P0, loadLoss: Pk, loadPct: L, powerFactor: pf });
          near(got.loadKva, want.loadedKva, `sweep loadKva ${S}/${P0}/${Pk}/${L}/${pf}`, 1e-10);
          near(got.outputKw, want.outputKw, `sweep outputKw ${S}/${P0}/${Pk}/${L}/${pf}`, 1e-10);
          near(got.copperLossW, want.copperLossW, `sweep copperLossW ${S}/${P0}/${Pk}/${L}/${pf}`, 1e-10);
          near(got.totalLossW, want.totalLossW, `sweep totalLossW ${S}/${P0}/${Pk}/${L}/${pf}`, 1e-10);
          if (want.outputKw > 0) {
            near(got.efficiencyPct, want.efficiencyPct, `sweep efficiencyPct ${S}/${P0}/${Pk}/${L}/${pf}`, 1e-7);
          } else {
            near(got.efficiencyPct, 0, `sweep zero-load efficiency ${S}/${P0}/${Pk}/${L}/${pf}`, 1e-12);
          }
          // At the peak the copper loss equals the no-load loss, so total loss is 2 P0.
          const atPeak = C.atLoad(got.ratedKva, got.noLoadLoss, got.loadLoss, got.maxEffLoadPct, got.powerFactor);
          near(atPeak.copperLossW, got.noLoadLoss, `peak copper equals P0 ${S}/${P0}/${Pk}/${L}/${pf}`, 1e-9);
          near(got.maxEffLossW, 2 * got.noLoadLoss, `peak loss 2 P0 ${S}/${P0}/${Pk}/${L}/${pf}`, 1e-12);
          near(got.maxEffLoadPct, 100 * Math.sqrt(got.noLoadLoss / got.loadLoss), `peak load ${S}/${P0}/${Pk}/${L}/${pf}`, 1e-12);
          // The peak is never below the efficiency at the entered load.
          assert.ok(got.maxEffPct + 1e-9 >= got.efficiencyPct, `peak efficiency ${S}/${P0}/${Pk}/${L}/${pf}`);
          // Rows follow the same model and stay inside 0-100 %.
          for (const row of got.rows) {
            assert.ok(row.efficiencyPct > 0 && row.efficiencyPct < 100, 'row efficiency out of range');
          }
          compared += 1;
        }
      }
    }
  }
}
assert.ok(compared >= 700, `sweep too small: ${compared}`);
assert.ok(/^94\.86/.test(C.fmt(94.86166007905138, 2)), 'formatter sanity');
assert.ok(!/\.\d*0+$/.test(C.trim(5, 2)) && C.trim(5, 2) === '5', 'trim drops trailing zeros');

// --- Catalog case replay ---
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
assert.equal(boundary, 10);
assert.equal(validation, 24);
assert.equal(entry.testCases.length, 43);

// --- Static offline, accessibility and DOM-wiring contract ---
assert.ok(!/fetch\(|XMLHttpRequest|localStorage|sessionStorage|indexedDB|navigator\.clipboard/.test(html), 'no network or storage');
assert.ok(!/<script[^>]+src="https?:/i.test(html), 'no remote scripts');
assert.ok(!/<link[^>]+href="https?:/i.test(html), 'no remote styles');
assert.ok(!/\son[a-z]+\s*=/i.test(html), 'no inline event handlers');
assert.ok(!/\beval\(|new Function/.test(html), 'no dynamic code evaluation');
assert.ok(!/innerHTML|outerHTML|insertAdjacentHTML|document\.write/.test(html), 'no raw HTML sinks');
assert.ok(html.includes('<form id="tle-form"'), 'form missing');
assert.ok(html.includes('aria-live="polite"'), 'live result missing');
assert.ok(html.includes('role="status"'), 'status role missing');
assert.ok(html.includes('@media(max-width:560px)'), 'mobile breakpoint missing');
assert.ok(html.includes('@media(max-width:780px)'), 'tablet breakpoint missing');
assert.ok(html.includes('min-height:44px'), '44 px controls required');
assert.ok(html.includes('max-width:none'), 'inputs must escape the shared 720 px cap');
assert.ok(html.includes('overflow-x:auto'), 'load table needs its own scroll region');
assert.ok(html.includes('role="region"'), 'table scroll region role missing');
for (const id of ['in-kva', 'in-p0', 'in-pk', 'in-load', 'in-pf']) {
  assert.ok(html.includes(`id="${id}"`), `control ${id} missing`);
  assert.ok(html.includes(`for="${id}"`), `label ${id} missing`);
}
for (const id of ['preset-100', 'preset-50', 'preset-1000', 'calculate', 'reset']) {
  assert.ok(html.includes(`id="${id}"`), `button ${id} missing`);
}
const ids = Array.from(html.matchAll(/\sid="([^"]+)"/g), (match) => match[1]);
assert.equal(new Set(ids).size, ids.length, 'duplicate HTML id');
for (const match of html.matchAll(/getElementById\('([^']+)'\)/g)) {
  assert.ok(ids.includes(match[1]), `script references missing id ${match[1]}`);
}
for (const match of html.matchAll(/\$\('([a-z0-9-]+)'\)/g)) {
  assert.ok(ids.includes(match[1]), `helper references missing id ${match[1]}`);
}
assert.ok(html.includes('src="/assets/theme-init.js"'), 'theme bootstrap missing');
assert.ok(html.includes('href="/assets/style.css"'), 'shared stylesheet missing');
assert.ok(html.includes('src="/assets/tools.js"') && html.includes('src="/assets/app.js"'), 'shared scripts missing');
for (const [id, value] of [['in-kva', '100'], ['in-p0', '1000'], ['in-pk', '4000'], ['in-load', '75'], ['in-pf', '0.8']]) {
  assert.ok(html.includes(`id="${id}" type="number"`) && html.includes(`value="${value}"`), `${id} default missing`);
}

// --- Catalog record contract ---
assert.equal(entry.name, 'Transformer Loss and Efficiency Calculator');
assert.equal(entry.category, 'Electrical & Energy');
assert.equal(entry.subcategory, 'Estimation & calculation');
assert.equal(entry.risk, 'low');
assert.equal(entry.maturity, 'draft');
assert.equal(entry.reviewedAt, null);
assert.equal(entry.listed, true);
assert.equal(entry.sources.length, 3);
assert.match(entry.sources[0].url, /^https:\/\/zentaengineering\.com\/electrical-engineering\/transformer-losses-and-efficiency\/$/);
assert.match(entry.sources[1].url, /^https:\/\/electricalworkbook\.com\/maximum-efficiency-of-transformer\/$/);
assert.match(entry.sources[2].url, /^https:\/\/www\.uoanbar\.edu\.iq\/eStoreImages\/Bank\/1940\.pdf$/);
assert.ok(entry.method.includes('x squared times Pk') && entry.method.includes('sqrt(P0 / Pk)'));
assert.ok(entry.method.includes('0.1 to 1000000 W') && entry.method.includes('0 to 200%'));
assert.equal(new Set(entry.tags).size, entry.tags.length, 'duplicate tags');
assert.equal(new Set(entry.aliases).size, entry.aliases.length, 'duplicate aliases');
assert.ok(entry.tags.includes('transformer') && entry.tags.includes('power-loss'), 'descriptive tags missing');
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
assert.equal(C.TABLE_LOADS.length, 4);
assert.deepEqual(Array.from(C.TABLE_LOADS), [25, 50, 75, 100]);

console.log(`transformer loss and efficiency calculator: ${compared} sweep cases, ${golden} golden, ${boundary} boundary, ${validation} validation checks passed`);
