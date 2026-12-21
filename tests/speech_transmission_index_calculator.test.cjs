/* Regression checks for the speech transmission index core and its catalog cases. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'speech-transmission-index-calculator';
const html = fs.readFileSync(path.join(root, `frontend/tools/${slug}/index.html`), 'utf8');
const start = html.indexOf('/* sti-core:start */');
const end = html.indexOf('/* sti-core:end */');
assert.ok(start > -1 && end > start, 'sti core markers missing');
const core = html.slice(start, end + '/* sti-core:end */'.length);
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = STICore;', sandbox);
const C = sandbox.module.exports;

const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const matches = catalog.tools.filter((tool) => tool.slug === slug);
assert.equal(matches.length, 1, 'catalog slug must exist exactly once');
const entry = matches[0];

const run = (input) => C.evaluate({ ...C.DEFAULTS, ...input });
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

// --- Independent reference written from the IEC 60268-16 closed form. ---
const refMTI = (rt, snr) => {
  const mods = [0.63, 0.8, 1, 1.25, 1.6, 2, 2.5, 3.15, 4, 5, 6.3, 8, 10, 12.5];
  let total = 0;
  for (const f of mods) {
    const reverb = 1 / Math.sqrt(1 + Math.pow(2 * Math.PI * f * rt / 13.8, 2));
    const noise = 1 / (1 + Math.pow(10, -snr / 10));
    const m = reverb * noise;
    let app;
    if (m <= 0) app = -15;
    else if (m >= 1) app = 15;
    else app = 10 * Math.log10(m / (1 - m));
    app = Math.min(15, Math.max(-15, app));
    total += (app + 15) / 30;
  }
  return total / mods.length;
};
const ref = (input) => {
  const state = { ...C.DEFAULTS, ...input };
  const rt = state.rt60.map((v) => Number(String(v).trim().replace(',', '.')));
  const snr = state.snr.map((v) => Number(String(v).trim().replace(',', '.')));
  const bands = rt.map((r, i) => refMTI(r, snr[i]));
  const alpha = [0.085, 0.127, 0.230, 0.233, 0.309, 0.224, 0.173];
  const beta = [0.085, 0.078, 0.065, 0.011, 0.047, 0.095];
  let weighted = 0;
  for (let i = 0; i < 7; i += 1) weighted += alpha[i] * bands[i];
  let redundancy = 0;
  for (let i = 0; i < 6; i += 1) redundancy += beta[i] * Math.sqrt(bands[i] * bands[i + 1]);
  const raw = weighted - redundancy;
  const sti = Math.max(0, Math.min(1, raw));
  const sti2 = Math.round((sti + 1e-12) * 100) / 100;
  let rating = 'Excellent';
  if (sti2 < 0.30) rating = 'Bad';
  else if (sti2 < 0.45) rating = 'Poor';
  else if (sti2 < 0.60) rating = 'Fair';
  else if (sti2 < 0.75) rating = 'Good';
  let worst = 0;
  let best = 0;
  for (let i = 1; i < 7; i += 1) {
    if (bands[i] < bands[worst]) worst = i;
    if (bands[i] > bands[best]) best = i;
  }
  return { sti, sti2, rating, weighted, redundancy, bands, worstBand: C.BANDS[worst], bestBand: C.BANDS[best] };
};

// --- Standard identities a reviewer can check by hand. ---
const sumAlpha = C.ALPHA.reduce((a, b) => a + b, 0);
const sumBeta = C.BETA.reduce((a, b) => a + b, 0);
near(sumAlpha, 1.381, 'alpha sum', 1e-12);
near(sumBeta, 0.381, 'beta sum', 1e-12);
near(sumAlpha - sumBeta, 1, 'alpha minus beta', 1e-12);
assert.equal(C.MOD_FREQS.length, 14);
assert.equal(C.BANDS.length, 7);
assert.equal(C.MOD_FREQS[0], 0.63);
assert.equal(C.MOD_FREQS[13], 12.5);

// Documented anchors: perfect channel 1, uniform 0 dB SNR 0.5, adjacent 500 Hz/1 kHz 0.398.
const ZERO7 = ['0', '0', '0', '0', '0', '0', '0'];
const perfect = run({ rt60: ZERO7, snr: ['20', '20', '20', '20', '20', '20', '20'] });
near(perfect.sti, 1, 'perfect channel STI', 1e-12);
assert.equal(perfect.rating, 'Excellent');
const uniformZero = run({ rt60: ZERO7, snr: ['0', '0', '0', '0', '0', '0', '0'] });
near(uniformZero.sti, 0.5, 'uniform 0 dB STI', 1e-12);
near(uniformZero.weightedSum, 0.6905, 'uniform 0 dB weighted sum', 1e-12);
near(uniformZero.redundancy, 0.1905, 'uniform 0 dB redundancy', 1e-12);
assert.equal(uniformZero.rating, 'Fair');
const adjacent = run({ rt60: ZERO7, snr: ['-30', '-30', '30', '30', '-30', '-30', '-30'] });
near(adjacent.sti, 0.398, 'adjacent 500/1k STI', 1e-12);
assert.equal(adjacent.rating, 'Poor');
assert.equal(adjacent.worstBand, 125);
assert.equal(adjacent.bestBand, 500);
const dropped = run({ rt60: ZERO7, snr: ['30', '-30', '30', '30', '30', '30', '30'] });
near(dropped.weightedSum, 1.254, '250 Hz dropped weighted sum', 1e-12);
near(dropped.redundancy, 0.218, '250 Hz dropped redundancy', 1e-12);
near(dropped.sti, 1, '250 Hz dropped clamped STI', 1e-12);
assert.ok(dropped.warnings.some((line) => line.includes('exceeds 1.0')), 'clamp warning missing');
assert.equal(dropped.rating, 'Excellent');

// Band-level MTI versus the independent reference across a few hand-picked points.
for (const [rt, snr] of [[0, 0], [0, 15], [0, -15], [0.5, 10], [1.2, -3.5], [4.5, 22], [10, -30]]) {
  near(C.bandMTI(rt, snr), refMTI(rt, snr), `band MTI at rt ${rt}, snr ${snr}`, 1e-12);
}
near(C.bandMTI(0, 15), 1, 'SNR ceiling gives TI 1', 1e-12);
near(C.bandMTI(0, -15), 0, 'SNR floor gives TI 0', 1e-12);

// Defaults and presets.
const defaults = run({});
near(defaults.sti, 0.652767149, 'default STI', 1e-8);
assert.equal(defaults.sti2, 0.65);
assert.equal(defaults.rating, 'Good');
assert.equal(defaults.worstBand, 125);
assert.equal(defaults.bestBand, 4000);
near(defaults.weightedSum, 0.8894151925, 'default weighted sum', 1e-8);
near(defaults.redundancy, 0.2366480435, 'default redundancy', 1e-8);
assert.equal(defaults.warningCount, 0);
assert.equal(defaults.bands.length, 7);
near(defaults.bands[0].mti, refMTI(0.45, 2), 'default 125 Hz MTI', 1e-12);
near(defaults.bands[6].mti, refMTI(0.40, 10), 'default 8 kHz MTI', 1e-12);
const presetRatings = { room: 'Good', hall: 'Poor', concourse: 'Bad', office: 'Excellent' };
for (const preset of C.PRESETS) {
  const result = C.evaluate({ rt60: preset.rt60, snr: preset.snr });
  assert.equal(result.rating, presetRatings[preset.id], `${preset.id} rating`);
  near(result.sti2, Math.round((ref({ rt60: preset.rt60, snr: preset.snr }).sti + 1e-12) * 100) / 100, `${preset.id} STI`, 1e-9);
}
const concourse = C.evaluate({ rt60: C.PRESETS[2].rt60, snr: C.PRESETS[2].snr });
assert.ok(concourse.warnings.some((line) => line.includes('125 Hz') && line.includes('-15 dB')), 'concourse floor warning');
const office = C.evaluate({ rt60: C.PRESETS[3].rt60, snr: C.PRESETS[3].snr });
assert.equal(office.warningCount, 0, 'quiet office has no warnings');
assert.equal(office.rating, 'Excellent');

// Warnings: per-band floor, per-band ceiling, and the clamp.
const ceiling = run({ rt60: ZERO7, snr: ['40', '0', '0', '0', '0', '0', '0'] });
assert.equal(ceiling.warningCount, 1);
assert.match(ceiling.warnings[0], /SNR is above \+15 dB in 125 Hz/);
assert.match(ceiling.warnings[0], /cannot raise the index/);
const floor = run({ rt60: ZERO7, snr: ['-20', '-20', '0', '0', '0', '0', '0'] });
assert.equal(floor.warningCount, 1);
assert.match(floor.warnings[0], /SNR is at or below -15 dB in 125 Hz and 250 Hz; those bands are held at a transmission index of 0\./);

// Comma decimals and rounding boundaries.
assert.equal(C.round2(0.595), 0.6);
assert.equal(C.round2(0.5949), 0.59);
assert.equal(C.round2(0.6), 0.6);
assert.equal(C.round2(0).toFixed(2), '0.00');

// --- Random sweep against the independent reference, plus monotonicity. ---
const muller = (seed) => {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
};
const rand = muller(20261221);
let compared = 0;
for (let trial = 0; trial < 350; trial += 1) {
  const rt = Array.from({ length: 7 }, () => (rand() * 3).toFixed(2));
  const snr = Array.from({ length: 7 }, () => (rand() * 55 - 25).toFixed(1));
  const input = { rt60: rt, snr };
  const got = C.evaluate(input);
  const want = ref(input);
  near(got.sti, want.sti, `sweep sti ${trial}`, 1e-12);
  near(got.weightedSum, want.weighted, `sweep weighted ${trial}`, 1e-12);
  near(got.redundancy, want.redundancy, `sweep redundancy ${trial}`, 1e-12);
  assert.equal(got.rating, want.rating, `sweep rating ${trial}`);
  assert.equal(got.sti2, want.sti2, `sweep sti2 ${trial}`);
  assert.equal(got.worstBand, want.worstBand, `sweep worst ${trial}`);
  assert.equal(got.bestBand, want.bestBand, `sweep best ${trial}`);
  for (let i = 0; i < 7; i += 1) near(got.bands[i].mti, want.bands[i], `sweep band ${i} ${trial}`, 1e-12);
  assert.ok(got.sti >= 0 && got.sti <= 1, `sweep sti bounds ${trial}`);
  // A single band's MTI rises with SNR and falls with RT60.
  const bandIndex = trial % 7;
  const rtNum = Number(rt[bandIndex]);
  const snrNum = Number(snr[bandIndex]);
  assert.ok(C.bandMTI(rtNum, snrNum + 3) >= C.bandMTI(rtNum, snrNum) - 1e-12, `band SNR monotonic ${trial}`);
  assert.ok(C.bandMTI(rtNum + 0.5, snrNum) <= C.bandMTI(rtNum, snrNum) + 1e-12, `band RT60 monotonic ${trial}`);
  compared += 1;
}
assert.ok(compared >= 300, `sweep too small: ${compared}`);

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
    if (typeof expected === 'number') near(result[key], expected, `${testCase.name} ${key}`, 1e-8);
    else assert.equal(result[key], expected, `${testCase.name} ${key}`);
  }
}
assert.equal(golden, 12);
assert.equal(boundary, 12);
assert.equal(validation, 20);
assert.equal(entry.testCases.length, 44);

// --- Static offline, accessibility and DOM-wiring contract. ---
assert.ok(!/fetch\(|XMLHttpRequest|localStorage|sessionStorage|indexedDB|navigator\.clipboard/.test(html), 'no network or storage');
assert.ok(!/<script[^>]+src="https?:/i.test(html), 'no remote scripts');
assert.ok(!/<link[^>]+href="https?:/i.test(html), 'no remote styles');
assert.ok(!/\son[a-z]+\s*=/i.test(html), 'no inline event handlers');
assert.ok(!/\beval\(|new Function/.test(html), 'no dynamic code evaluation');
assert.ok(html.includes('<form id="sti-form" novalidate>'), 'form missing');
assert.ok(html.includes('aria-live="polite"'), 'live result missing');
assert.ok(html.includes('role="status"'), 'status role missing');
assert.ok(html.includes('@media(max-width:600px)'), 'table stacking breakpoint missing');
assert.ok(html.includes('@media(max-width:420px)'), 'mobile breakpoint missing');
assert.ok(html.includes('min-height:44px'), '44 px controls required');
assert.ok(html.includes('[hidden]{display:none!important}'), 'hidden output needs an important display rule');
assert.ok(html.includes('inputmode="decimal"'), 'decimal keyboard hint missing');
assert.ok(html.includes('autocomplete="off"'), 'autocomplete should be off');
assert.ok(html.includes('class="sr-only"'), 'labels need the sr-only pattern');
assert.ok(html.includes('.tool-sources li,.tool-sources a{overflow-wrap:anywhere}'), 'source title wrapping missing');
const ids = Array.from(html.matchAll(/\sid="([^"]+)"/g), (match) => match[1]);
assert.equal(new Set(ids).size, ids.length, 'duplicate HTML id');
for (const [index, hz] of C.BANDS.entries()) {
  for (const prefix of ['rt', 'snr']) {
    const id = `${prefix}-${hz}`;
    assert.ok(ids.includes(id), `control ${id} missing`);
    assert.ok(html.includes(`<label class="sr-only" for="${id}">`), `label ${id} missing`);
    const match = html.match(new RegExp(`id="${id}"[^>]*value="([^"]*)"`));
    assert.ok(match, `markup default for ${id} missing`);
    assert.equal(match[1], prefix === 'rt' ? C.DEFAULTS.rt60[index] : C.DEFAULTS.snr[index], `${id} default disagrees with the core`);
  }
}
for (const id of ['preset-room', 'preset-hall', 'preset-concourse', 'preset-office', 'reset', 'out', 'status', 'rows', 'bands-body', 'warnings', 'sti-big', 'rating-big']) {
  assert.ok(ids.includes(id), `element ${id} missing`);
}
for (const preset of C.PRESETS) {
  assert.ok(ids.includes(`preset-${preset.id}`), `preset button ${preset.id} missing`);
}
for (const match of html.matchAll(/getElementById\("([^"]+)"\)/g)) {
  if (match[1].includes('-') && !match[1].startsWith('preset-')) assert.ok(ids.includes(match[1]), `script references missing id ${match[1]}`);
}
assert.ok(html.includes('src="/assets/theme-init.js"'), 'theme bootstrap missing');
assert.ok(html.includes('href="/assets/style.css"'), 'shared stylesheet missing');
assert.ok(html.includes('src="/assets/app.js"'), 'shared app script missing');
assert.ok(html.includes('<button class="primary" type="submit">Calculate STI</button>'), 'submit button missing');
assert.equal(C.DEFAULTS.rt60.join('|'), '0.45|0.50|0.55|0.55|0.50|0.45|0.40');
assert.equal(C.DEFAULTS.snr.join('|'), '2|6|10|12|13|12|10');

// --- Catalog record contract. ---
assert.equal(entry.name, 'Speech Transmission Index (STI) Calculator');
assert.equal(entry.category, 'Audio');
assert.equal(entry.subcategory, 'Estimation & calculation');
assert.equal(entry.risk, 'low');
assert.equal(entry.maturity, 'draft');
assert.equal(entry.reviewedAt, null);
assert.equal(entry.listed, true);
assert.equal(entry.testCases.length, 44);
assert.equal(entry.sources.length, 3);
assert.equal(entry.sources[0].url, 'https://webstore.iec.ch/en/publication/26771');
assert.equal(entry.sources[1].url, 'https://www.mathworks.com/help/audio/ug/speech-transmission-index-iec60268-16-edition-5-compliance.html');
assert.equal(entry.sources[2].url, 'https://www.afmg.eu/sites/default/files/2021-09/EASERAAppendix.pdf');
assert.ok(entry.method.includes('13.8') && entry.method.includes('0.63') && entry.method.includes('12.5'), 'method names the constants');
assert.ok(entry.method.includes('0.085') && entry.method.includes('1.381'), 'method names the weighting');
assert.ok(entry.method.includes('IEC 60268-16'), 'method names the standard');
assert.ok(entry.guidance.length > 100 && entry.guidance.length < 500, 'guidance stays concise');
assert.ok(entry.guidance.includes('not as a certified STI measurement'), 'guidance states the limit');
assert.ok(Number.isFinite(Date.parse(entry.added)) && Date.parse(entry.added) <= Date.now(), 'added date must not be in the future');
assert.equal(new Set(entry.tags).size, entry.tags.length, 'duplicate tags');
assert.equal(new Set(entry.aliases).size, entry.aliases.length, 'duplicate aliases');
for (const alias of entry.aliases) assert.ok(alias.length > 3, 'alias too short');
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

console.log(`speech transmission index calculator: ${compared} sweep cases, ${golden} golden, ${boundary} boundary, ${validation} validation checks passed`);
