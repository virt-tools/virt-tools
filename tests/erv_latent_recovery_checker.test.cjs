/* Regression checks for the ERV latent and total recovery core and its catalog cases. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'erv-latent-recovery-checker';
const html = fs.readFileSync(path.join(root, `frontend/tools/${slug}/index.html`), 'utf8');
const start = html.indexOf('/* erv-latent-core:start */');
const end = html.indexOf('/* erv-latent-core:end */');
assert.ok(start > -1 && end > start, 'ERV latent core markers missing');
const core = html.slice(start, end + '/* erv-latent-core:end */'.length);
assert.ok(!/document\.|window\.|fetch\(|localStorage|XMLHttpRequest/.test(core),
  'the core stays free of DOM, storage and network access');

const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = ErvLatentCore;', sandbox);
const C = sandbox.module.exports;

const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog entry missing');
assert.equal(record.name, 'ERV Latent and Total Recovery Checker');
assert.equal(record.category, 'Home Systems', 'category');
assert.equal(record.subcategory, 'Analysis & validation');
assert.equal(record.risk, 'low', 'risk');
assert.equal(record.maturity, 'draft');
assert.equal(record.reviewedAt, null);
assert.equal(record.listed, true);
assert.equal(record.legacyCategory, null);
assert.equal(new Set(record.tags).size, record.tags.length, 'duplicate tags');
assert.equal(new Set(record.aliases).size, record.aliases.length, 'duplicate aliases');
assert.ok(record.method.length > 1500, 'method documents the model and its limits');
assert.ok(/AHRI Standard 1060/.test(record.method), 'the rating standard is named');
assert.ok(/0\.0008 lb\/lb/.test(record.method), 'the moisture resolution floor is stated');
assert.ok(/standard air density/.test(record.method), 'the mass-flow assumption is stated');
assert.ok(/not a/.test(record.method) && /ASHRAE 84/.test(record.method), 'the method disclaims a certified rating');
assert.ok(!/bearer|feedback/i.test(JSON.stringify(record)), 'no feedback identifiers');
assert.equal(record.sources.length, 2);
assert.ok(record.sources.every((source) => /^https:\/\//.test(source.url)), 'https sources');
assert.ok(record.sources.some((source) => /AHRI Standard 1060/.test(source.title)), 'AHRI 1060 is cited');
assert.ok(record.sources.some((source) => /Psychrometrics/.test(source.title)), 'the psychrometric chapter is cited');
assert.equal(record.testCases.filter((testCase) => testCase.kind === 'golden').length, 13);
assert.equal(record.testCases.filter((testCase) => testCase.kind === 'validation').length, 11);
assert.ok(record.testCases.length >= 20, 'at least twenty cases');

// ---- Uniqueness: one record and one page, and no rival latent checker.
assert.equal(catalog.tools.filter((tool) => tool.slug === slug).length, 1);
assert.equal(catalog.tools.filter((tool) => tool.name === record.name).length, 1);
assert.equal(catalog.tools.filter((tool) => /latent.*effectiveness|moisture recovery|humidity ratio/i.test(
  [tool.name, tool.description].join(' '))).length, 1,
  'only the new record names latent effectiveness, moisture recovery or a humidity ratio');
const sensible = catalog.tools.find((tool) => tool.slug === 'heat-recovery-effectiveness-checker');
assert.ok(sensible, 'the sensible checker remains');
assert.ok(/latent and total effectiveness need humidity ratios and are not modelled/.test(sensible.method),
  'the sensible page still names the latent gap, so this tool is its other half');

// ---- Catalog totals and the Home Systems count.
assert.equal(catalog.tools.length, 3056, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed !== false).length, 2794, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Home Systems').length, 79,
  'Home Systems count');

const close = (actual, expected, message) => {
  assert.ok(Number.isFinite(actual), `${message}: not a finite number`);
  assert.ok(Math.abs(actual - expected) < 1e-5, `${message}: ${actual} vs ${expected}`);
};

for (const testCase of record.testCases) {
  const label = testCase.name;
  if (testCase.expected.error) {
    assert.throws(
      () => C.compute(testCase.input),
      (error) => {
        assert.equal(error.message, testCase.expected.error, `${label}: wrong refusal`);
        return true;
      },
      `${label}: expected a refusal`
    );
    continue;
  }
  const result = C.compute(testCase.input);
  const want = testCase.expected;
  assert.equal(result.mode, want.mode, `${label}: direction`);
  close(result.latentPercent, want.latentPercent, `${label}: latent effectiveness`);
  close(result.latentDisplayed, want.latentDisplayed, `${label}: displayed latent`);
  close(result.totalPercent, want.totalPercent, `${label}: total effectiveness`);
  close(result.totalDisplayed, want.totalDisplayed, `${label}: displayed total`);
  close(result.w1Grains, want.w1Grains, `${label}: outdoor grains`);
  close(result.w2Grains, want.w2Grains, `${label}: supply grains`);
  close(result.w3Grains, want.w3Grains, `${label}: return grains`);
  close(result.airflowRatio, want.ratio, `${label}: capacity ratio`);
  assert.equal(result.noisy, Boolean(want.noisy), `${label}: noise flag`);
  if (want.moistureRate !== undefined) close(result.moistureRate, want.moistureRate, `${label}: moisture rate`);
  if (want.energyRate !== undefined) close(result.energyRate, want.energyRate, `${label}: energy rate`);
  close(result.moistureGalPerDay === null ? 0 : result.moistureGalPerDay,
    want.moistureRate === undefined ? 0 : Math.abs(want.moistureRate) / 8.34 * 24, `${label}: condensate`);
  assert.ok(result.latentPercent >= 0, `${label}: latent not negative`);
  assert.ok(result.totalPercent >= 0, `${label}: total not negative`);
}

// ---- The psychrometric anchors from the ASHRAE chapter: 70 F at 50 percent is 54.5 gr/lb and 25.3 Btu/lb.
const near = (actual, expected, tolerance, message) => {
  assert.ok(Math.abs(actual - expected) < tolerance, `${message}: ${actual} vs ${expected}`);
};
near(C.saturationPressure(70), 0.36327, 1e-4, 'saturation pressure at 70 F');
near(C.saturationPressure(32), 0.08865, 1e-4, 'saturation pressure at 32 F');
near(C.humidityRatio(70, 50) * 7000, 54.48, 0.01, '70 F at 50 percent in grains');
near(C.enthalpy(70, C.humidityRatio(70, 50)), 25.30, 0.01, '70 F at 50 percent enthalpy');
near(C.humidityRatio(80, 50) * 7000, 76.47, 0.01, '80 F at 50 percent in grains');
// Below freezing the ice branch takes over and the two branches meet at 32 F.
near(C.saturationPressure(32), C.saturationPressure(31.9999), 2e-5, 'the branches meet at the freezing point');
assert.ok(C.saturationPressure(20) < C.saturationPressure(40), 'saturation pressure rises with temperature');

// ---- A perfect moisture core passes the return reading through: 100 percent at any spread.
for (const [outdoor, outdoorRh, returnAir, returnRh] of [[10, 70, 70, 30], [95, 55, 75, 50], [-5, 80, 68, 25]]) {
  const result = C.compute({
    outdoor: String(outdoor), outdoorRh: String(outdoorRh),
    returnAir: String(returnAir), returnRh: String(returnRh),
    supply: String(returnAir), supplyRh: String(returnRh)
  });
  close(result.latentPercent, 100, `perfect core at ${outdoor}/${returnAir}`);
  close(result.totalPercent, 100, `perfect total at ${outdoor}/${returnAir}`);
}
// A dead core leaves the supply at the outdoor reading: 0 percent.
for (const [outdoor, rh] of [[20, 40], [75, 55]]) {
  const result = C.compute({
    outdoor: String(outdoor), outdoorRh: String(rh),
    returnAir: '70', returnRh: '45', supply: String(outdoor), supplyRh: String(rh)
  });
  close(result.latentPercent, 0, `dead core at ${outdoor}`);
  close(result.totalPercent, 0, `dead total at ${outdoor}`);
}

// ---- The capacity ratio scales both readings and is one whenever supply does not exceed exhaust.
const base = { outdoor: '28', outdoorRh: '60', returnAir: '69', returnRh: '35', supply: '59', supplyRh: '42' };
const balanced = C.compute({ ...base, supplyAirflow: '120', exhaustAirflow: '120' });
for (const [supplyAirflow, exhaustAirflow, ratio] of [[150, 120, 1.25], [180, 120, 1.5], [120, 150, 1], [90, 150, 1]]) {
  const result = C.compute({ ...base, supplyAirflow: String(supplyAirflow), exhaustAirflow: String(exhaustAirflow) });
  close(result.airflowRatio, ratio, `ratio at ${supplyAirflow}/${exhaustAirflow}`);
  close(result.latentPercent, balanced.latentPercent * ratio, `latent scaled at ${supplyAirflow}/${exhaustAirflow}`);
  close(result.totalPercent, balanced.totalPercent * ratio, `total scaled at ${supplyAirflow}/${exhaustAirflow}`);
  assert.equal(result.unbalanced, ratio !== 1, `unbalanced flag at ${supplyAirflow}/${exhaustAirflow}`);
}

// ---- Celsius and Fahrenheit entry describe the same measurement.
const fahrenheit = C.compute({ outdoor: '32', outdoorRh: '60', returnAir: '68', returnRh: '35', supply: '59', supplyRh: '42' });
const celsius = C.compute({ outdoor: '0', outdoorRh: '60', returnAir: '20', returnRh: '35', supply: '15', supplyRh: '42', unit: 'C' });
close(celsius.latentPercent, fahrenheit.latentPercent, 'unit equivalence');
close(celsius.totalPercent, fahrenheit.totalPercent, 'total unit equivalence');

// ---- The moisture rate and the energy rate are the standard-air factors times the flow and the change.
for (const cfm of [1, 120, 900, 20000]) {
  const result = C.compute({ ...base, supplyAirflow: String(cfm), exhaustAirflow: String(cfm) });
  const w1 = C.humidityRatio(28, 60), w2 = C.humidityRatio(59, 42);
  const h1 = C.enthalpy(28, w1), h2 = C.enthalpy(59, w2);
  close(result.moistureRate, 4.5 * cfm * (w2 - w1), `moisture rate at ${cfm} CFM`);
  close(result.energyRate, 4.5 * cfm * (h2 - h1), `energy rate at ${cfm} CFM`);
  close(result.moistureGalPerDay, Math.abs(4.5 * cfm * (w2 - w1)) / 8.34 * 24, `condensate at ${cfm} CFM`);
}

// ---- A sweep across the working range: interpolating the supply humidity ratio between the two stations gives the step share.
let sweep = 0;
for (let outdoor = -20; outdoor <= 60; outdoor += 5) {
  for (const [outdoorRh, returnRh] of [[60, 30], [30, 60], [80, 45]]) {
    const w1 = C.humidityRatio(outdoor, outdoorRh);
    const w3 = C.humidityRatio(70, returnRh);
    if (w3 - w1 < 0.0012) continue;
    for (let step = 0; step <= 10; step += 1) {
      // The supply leaves at the return temperature; solve the relative humidity that lands on the wanted ratio.
      const target = w1 + (w3 - w1) * step / 10;
      let lo = 0, hi = 100;
      for (let i = 0; i < 60; i += 1) {
        const mid = (lo + hi) / 2;
        if (C.humidityRatio(70, mid) < target) lo = mid; else hi = mid;
      }
      const supplyRh = (lo + hi) / 2;
      const result = C.compute({
        outdoor: String(outdoor), outdoorRh: String(outdoorRh),
        returnAir: '70', returnRh: String(returnRh),
        supply: '70', supplyRh: String(supplyRh)
      });
      close(result.latentPercent, step * 10, `sweep at ${outdoor}/${outdoorRh}/${returnRh}/${step}`);
      assert.ok(result.latentPercent >= 0 && result.latentPercent <= 100, 'sweep inside the band');
      assert.ok(result.totalPercent >= 0 && result.totalPercent <= 100, 'total sweep inside the band');
      sweep += 1;
    }
  }
}
assert.ok(sweep > 400, `the sweep ran: ${sweep}`);

// ---- Refusals the catalog cases do not cover.
assert.equal(C.compute({ ...base, supplyAirflow: '', exhaustAirflow: '' }).airflowRatio, 1, 'blank airflows are balanced');
assert.throws(() => C.compute({ ...base, returnRh: '' }), /Enter the return relative humidity\./);
assert.throws(() => C.compute({ ...base, supplyAirflow: 'many', exhaustAirflow: '120' }), /not a number/);
assert.throws(() => C.compute({ ...base, supplyAirflow: '20001', exhaustAirflow: '120' }), /from 1 to 20,000 CFM/);
assert.equal(C.compute({ ...base, supplyAirflow: '120.5', exhaustAirflow: '120.5' }).airflowRatio, 1,
  'fractional airflow is accepted');

// ---- Page contract: shared shell, labelled controls, no network or storage.
assert.match(html, /<h1>ERV Latent and Total Recovery Checker<\/h1>/);
assert.match(html, /<meta name="description" content="[^"]{80,}">/);
assert.match(html, /<script src="\/assets\/theme-init\.js"><\/script>/);
assert.match(html, /<link rel="stylesheet" href="\/assets\/style\.css">/);
assert.match(html, /<div id="site-header"><\/div>/);
for (const id of ['outdoor', 'outdoor-rh', 'return-air', 'return-rh', 'supply', 'supply-rh',
  'supply-airflow', 'exhaust-airflow', 'units']) {
  assert.match(html, new RegExp(`<label for="${id}"`), `label for ${id}`);
  assert.match(html, new RegExp(`id="${id}"`), `control ${id}`);
}
assert.match(html, /<form id="check-form" novalidate>/);
assert.match(html, /<button type="submit">Check recovery<\/button>/);
assert.match(html, /<button type="button" class="ghost" id="example">Load example<\/button>/);
assert.match(html, /aria-live="polite"/);
assert.match(html, /role="alert"/);
assert.match(html, /@media \(max-width:560px\)/);
assert.match(html, /min-height:44px/);
assert.match(html, /els\.form\.addEventListener\("submit"/, 'the form submits by keyboard');
assert.doesNotMatch(html, /\bfetch\s*\(/, 'no network calls');
assert.doesNotMatch(html, /XMLHttpRequest|WebSocket|EventSource/, 'no network APIs');
assert.doesNotMatch(html, /localStorage|sessionStorage|indexedDB/, 'no storage');
assert.doesNotMatch(html, /https?:\/\//, 'no external resources in the page');
assert.doesNotMatch(html, /onclick=|onsubmit=/, 'no inline event handlers');

console.log('ERV latent recovery: catalog replay and invariants OK');
