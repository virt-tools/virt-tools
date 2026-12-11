/* TRIMP (training impulse): catalog replay, an independent recomputation,
   refusals and the page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'trimp-training-impulse-calculator';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* trimp-core:start */';
const endMarker = '/* trimp-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(core), 'the core stays free of DOM access');
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = TrimpCore;', sandbox);
const C = sandbox.module.exports;

const plain = (value) => JSON.parse(JSON.stringify(value));
const run = (input) => plain(C.run(input));
const failure = (input) => {
  try { run(input); } catch (error) { return error.message; }
  return null;
};
const roundTo = (value, digits) => {
  const factor = Math.pow(10, digits);
  return Math.floor(value * factor + 0.5) / factor;
};
const base = { duration: '60', hravg: '145', hrrest: '55', hrmax: '190', coeff: 'men' };

// ---- Exported contract.
assert.deepEqual(plain(Object.keys(C)).sort(),
  ['COEFFICIENTS', 'LIMITS', 'MESSAGES', 'parseDuration', 'parseHeartRate', 'run']);
assert.deepEqual(plain(C.COEFFICIENTS.men), { a: 0.64, b: 1.92, label: 'men' });
assert.deepEqual(plain(C.COEFFICIENTS.women), { a: 0.86, b: 1.67, label: 'women' });
assert.deepEqual(plain(C.LIMITS), {
  duration: 600, durationMin: 1, hrAvgMin: 30, hrAvgMax: 230,
  hrRestMin: 25, hrRestMax: 150, hrMaxMin: 60, hrMaxMax: 230
});

// ---- Parsing: plain integers and decimals only.
assert.equal(C.parseDuration('60'), 60);
assert.equal(C.parseDuration(' 60.5 '), 60.5);
assert.equal(C.parseDuration('1'), 1);
assert.equal(C.parseDuration('600'), 600);
assert.equal(C.parseHeartRate('145', 'Average heart rate', 30, 230), 145);
assert.equal(C.parseHeartRate('55', 'Resting heart rate', 25, 150), 55);
assert.equal(C.parseHeartRate('230', 'Maximum heart rate', 60, 230), 230);

// ---- Refusals name the field and the reason.
assert.equal(failure({ ...base, duration: '' }), 'Duration is empty; enter minutes.');
assert.equal(failure({ ...base, duration: 'an hour' }),
  'Duration must be a number of minutes from 1 to 600, not "an hour".');
assert.equal(failure({ ...base, duration: '700' }), 'Duration must be between 1 and 600 minutes.');
assert.equal(failure({ ...base, duration: '1e2' }),
  'Duration must be a number of minutes from 1 to 600, not "1e2".');
assert.equal(failure({ ...base, hravg: '' }),
  'Average heart rate is empty; enter beats per minute.');
assert.equal(failure({ ...base, hravg: '1.5e2' }),
  'Average heart rate must be a number of beats per minute from 30 to 230, not "1.5e2".');
assert.equal(failure({ ...base, hravg: '20', hrrest: '10' }),
  'Average heart rate must be between 30 and 230 beats per minute.');
assert.equal(failure({ ...base, hrrest: '160' }),
  'Resting heart rate must be between 25 and 150 beats per minute.');
assert.equal(failure({ ...base, hrmax: '40' }),
  'Maximum heart rate must be between 60 and 230 beats per minute.');
assert.equal(failure({ ...base, hravg: '80', hrrest: '70', hrmax: '70' }),
  'Maximum heart rate must be higher than resting heart rate.');
assert.equal(failure({ ...base, hravg: '200' }),
  'Average heart rate must not exceed the maximum heart rate.');
assert.equal(failure({ ...base, hravg: '40', hrrest: '55' }),
  'Average heart rate must be at or above the resting heart rate.');
assert.equal(failure({ ...base, coeff: 'other' }), "Choose the men's or the women's coefficients.");
assert.equal(failure({ ...base, coeff: '' }), null, 'an empty choice falls back to the default');

// ---- The weighting factor follows the published anchors.
const atRest = run({ ...base, hravg: '55' });
assert.equal(atRest.weight, 0.64, 'weight at zero reserve is A');
assert.equal(atRest.trimp, 0, 'no reserve means no impulse');
const atMax = run({ ...base, hravg: '190' });
assert.equal(atMax.hrr, 1, 'full reserve is one');
assert.equal(atMax.weight, roundTo(0.64 * Math.exp(1.92), 3), 'weight at full reserve is A x e^B');
const womenMax = run({ ...base, hravg: '190', coeff: 'women' });
assert.equal(womenMax.weight, roundTo(0.86 * Math.exp(1.67), 3), 'the women anchors differ');

// ---- Duration scales the score linearly.
const single = run({ ...base, duration: '30' });
const double = run({ ...base, duration: '60' });
assert.ok(Math.abs(double.trimp - single.trimp * 2) <= 0.1,
  'twice the duration doubles TRIMP to within rounding');
assert.equal(double.hrr, single.hrr, 'the intensity fraction does not depend on duration');
assert.equal(double.weight, single.weight, 'the weighting does not depend on duration');

// ---- Independent recomputation on a deterministic sweep.
const reference = (input) => {
  const duration = Number(String(input.duration).trim());
  const avg = Number(String(input.hravg).trim());
  const rest = Number(String(input.hrrest).trim());
  const max = Number(String(input.hrmax).trim());
  const constants = input.coeff === 'women' ? { a: 0.86, b: 1.67 } : { a: 0.64, b: 1.92 };
  const fraction = (avg - rest) / (max - rest);
  const weight = constants.a * Math.pow(Math.E, constants.b * fraction);
  const total = duration * (fraction * weight);
  return {
    hrr: roundTo(fraction, 4),
    hrrPercent: roundTo(fraction * 100, 1),
    weight: roundTo(weight, 3),
    trimp: roundTo(total, 1),
    trimpPerMin: roundTo(total / duration, 2)
  };
};
let seed = 20261211;
const next = () => {
  seed = (seed * 1103515245 + 12345) % 2147483648;
  return seed / 2147483648;
};
const pick = (min, max, step) => min + Math.round((max - min) * next() / step) * step;
for (let index = 0; index < 200; index += 1) {
  const rest = pick(25, 150, 1);
  const max = Math.max(60, Math.min(230, rest + pick(10, 80, 1)));
  const avg = Math.max(30, rest + pick(0, max - rest, 1));
  const input = {
    duration: pick(1, 600, 0.1).toFixed(1),
    hravg: String(avg),
    hrrest: String(rest),
    hrmax: String(max),
    coeff: index % 2 === 0 ? 'men' : 'women'
  };
  const result = run(input);
  const expected = reference(input);
  for (const key of ['hrr', 'hrrPercent', 'weight', 'trimp', 'trimpPerMin']) {
    assert.equal(result[key], expected[key], 'case ' + index + ' ' + key + ' ' + JSON.stringify(input));
  }
  assert.ok(result.hrr >= 0 && result.hrr <= 1, 'the fraction stays within the reserve');
  assert.ok(result.weight >= (input.coeff === 'women' ? 0.86 : 0.64), 'the factor never falls below A');
}

// ---- Catalog replay.
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record missing');
assert.equal(catalog.tools.filter((tool) => tool.slug === slug).length, 1, 'the slug appears once');
assert.equal(record.name, 'TRIMP (Training Impulse) Calculator');
assert.equal(record.category, 'Health');
assert.equal(record.subcategory, 'Estimation & calculation');
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.equal(record.reviewedAt, null);
assert.equal(record.listed, true);
assert.equal(record.sources.length, 2, 'two cited sources');
assert.ok(record.sources.every((item) => /^https:\/\/pmc\.ncbi\.nlm\.nih\.gov\/articles\/PMC[0-9]+$/.test(item.url)),
  'sources are PMC article URLs');
assert.equal(record.testCases.length, 21, '21 catalog cases');
assert.equal(record.testCases.filter((entry) => entry.kind === 'golden').length, 6);
assert.equal(record.testCases.filter((entry) => entry.kind === 'boundary').length, 4);
assert.equal(record.testCases.filter((entry) => entry.kind === 'validation').length, 11);

for (const testCase of record.testCases) {
  const input = Object.assign({}, testCase.input);
  if (testCase.expectedError) {
    assert.equal(failure(input), testCase.expectedError, 'refusal: ' + testCase.name);
    continue;
  }
  const result = run(input);
  for (const key of Object.keys(testCase.expected)) {
    assert.equal(result[key], testCase.expected[key], testCase.name + ' ' + key);
  }
}

// ---- A slug, name or alias belongs to one tool only.
const names = new Map();
for (const tool of catalog.tools) {
  for (const value of [tool.name, ...(tool.aliases || [])]) {
    const key = value.toLowerCase();
    if (!names.has(key)) names.set(key, new Set());
    names.get(key).add(tool.slug);
  }
}
for (const value of [record.name, ...record.aliases]) {
  const owners = names.get(value.toLowerCase());
  assert.equal(owners.size, 1, 'name or alias belongs to one tool: ' + value);
  assert.ok(owners.has(slug), 'name or alias belongs to this tool: ' + value);
}
for (const tag of ['training-load', 'trimp', 'banister']) {
  assert.ok(record.tags.includes(tag), 'the record carries ' + tag);
  const owners = catalog.tools.filter((tool) => tool.slug !== slug && (tool.tags || []).includes(tag));
  assert.equal(owners.length, 0, tag + ' is unique to this tool');
}
assert.equal(record.description.indexOf("Turn a session's duration"), 0, 'description opens with the capability');
assert.ok(record.method.length > 800, 'the method explains the arithmetic');

// ---- Catalog totals and the category this tool joins.
assert.equal(catalog.tools.length, 2888, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2627, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Health').length, 60, 'Health count');

// ---- Page contract.
assert.ok(/<h1>TRIMP \(Training Impulse\) Calculator<\/h1>/.test(html), 'heading');
assert.ok(/<form id="trimp-form" novalidate>/.test(html), 'form');
for (const id of ['duration', 'hravg', 'hrrest', 'hrmax', 'coeff',
  'input-hint', 'err', 'run', 'reset', 'status', 'out', 'headline', 'stats', 'notes', 'method']) {
  assert.ok(html.includes('id="' + id + '"'), 'control or output: ' + id);
}
for (const label of ['Session duration (min)', 'Average heart rate (bpm)', 'Resting heart rate (bpm)',
  'Maximum heart rate (bpm)', 'Weighting coefficients']) {
  assert.ok(html.includes('>' + label), 'label: ' + label);
}
assert.ok(/<option value="men" selected>/.test(html), "the men's coefficients are the default");
assert.ok(/<select id="coeff"/.test(html), 'coefficient selector');
assert.ok(html.includes('aria-describedby="input-hint"'), 'the input hint is described');
assert.ok(/role="alert" aria-live="polite"/.test(html), 'the error line is announced');
assert.ok(/aria-live="polite" aria-atomic="true"/.test(html), 'the result panel is announced');
assert.ok(/@media \(max-width:640px\)/.test(html), 'mobile layout query');
assert.ok(/<script src="\/assets\/app.js"><\/script>/.test(html), 'shared shell script');
assert.ok(!/https?:\/\//.test(html.replace(/<script[\s\S]*?<\/script>/g, '')), 'no external URLs in the page');
assert.ok(/TRIMP \(Training Impulse\) Calculator &mdash; Virtual Tools/.test(html), 'title');
assert.equal((html.match(/<h1>/g) || []).length, 1, 'one heading');
assert.ok(html.includes('0.64') && html.includes('1.92'), "the men's coefficients are stated");
assert.ok(html.includes('0.86') && html.includes('1.67'), "the women's coefficients are stated");
assert.ok(html.includes('HRr'), 'the reserve fraction is stated');
assert.ok(!/localStorage|sessionStorage|fetch\(|XMLHttpRequest/.test(html), 'no storage or network calls');
