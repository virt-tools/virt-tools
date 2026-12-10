/* Regression checks for the Langelier Saturation Index Calculator: the catalog
   cases, the pHs formula, the temperature conversion, the interpretation bands,
   refusals and the page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'langelier-saturation-index-calculator';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* lsi-core:start */';
const endMarker = '/* lsi-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const coreSource = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\.|localStorage|sessionStorage|fetch\(|XMLHttpRequest/.test(coreSource),
  'the core stays free of DOM, storage and network access');
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(coreSource + '\nmodule.exports = LsiCore;', sandbox);
const C = sandbox.module.exports;

const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record missing');
assert.equal(record.name, 'Langelier Saturation Index Calculator');
assert.equal(record.category, 'Environment');
assert.equal(record.subcategory, 'Estimation & calculation');
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.equal(record.reviewedAt, null);
assert.equal(record.listed, true);
for (const tag of ['environment', 'water', 'water-quality', 'langelier', 'saturation-index',
  'lsi', 'ryznar', 'calcium-carbonate', 'scaling', 'corrosion', 'estimation-calculation']) {
  assert.ok(record.tags.includes(tag), `tag ${tag}`);
}
assert.ok(record.aliases.length >= 12, 'aliases cover the search spellings');
assert.ok(record.method.length > 900, 'method records the arithmetic');
assert.equal(record.sources.length, 2, 'two sources');
for (const source of record.sources) {
  assert.match(source.url, /^https:\/\//, 'every source has an https URL');
  assert.ok(source.title.length > 60, 'the source titles describe what they support');
}
assert.match(record.sources[0].url, /Langelier_saturation_index/, 'the first source documents the index');
assert.match(record.sources[1].url, /langelier/, 'the second source documents the formula');

assert.equal(catalog.tools.length, 2867, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2606, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Environment').length, 72, 'Environment count');

// The slug, name and aliases must not be shared with another record.
for (const tool of catalog.tools) {
  if (tool.slug === slug) continue;
  const others = [tool.slug, tool.name, ...(tool.aliases || [])].map((value) => value.toLowerCase());
  for (const value of [record.slug, record.name, ...record.aliases]) {
    assert.ok(!others.includes(value.toLowerCase()), `"${value}" collides with ${tool.slug}`);
  }
}

const close = (actual, expected, label, tolerance = 1e-9) => {
  assert.ok(Math.abs(actual - expected) <= tolerance * Math.max(1, Math.abs(expected)),
    `${label}: expected ${expected}, got ${actual}`);
};

function failure(input) {
  try {
    C.estimate(input);
  } catch (error) {
    return error.message;
  }
  return null;
}

// ---- The catalog cases replay through the shipped core.
const kinds = { golden: 0, boundary: 0, validation: 0 };
for (const testCase of record.testCases) {
  kinds[testCase.kind] += 1;
  if (testCase.kind === 'validation') {
    assert.equal(failure(testCase.input), testCase.expectedError, `${testCase.name}: refusal text`);
    continue;
  }
  const result = C.estimate(testCase.input);
  for (const [key, expected] of Object.entries(testCase.expected)) {
    const actual = result[key];
    if (typeof expected === 'number') {
      close(actual, expected, `${testCase.name}: ${key}`);
    } else {
      assert.equal(actual, expected, `${testCase.name}: ${key}`);
    }
  }
}
assert.equal(kinds.golden, 8, 'eight golden cases');
assert.equal(kinds.boundary, 8, 'eight boundary cases');
assert.equal(kinds.validation, 12, 'twelve validation cases');
assert.equal(record.testCases.length, 28, 'twenty-eight catalog cases');

// ---- The published example: pH 7.5, 25 C, 150 mg/L Ca, 34 mg/L alkalinity,
//      320 mg/L TDS gives a saturation pH of about 8.23 and LSI about -0.73.
const published = C.estimate({ ph: '7.5', temp: '25', unit: 'C', calcium: '150', alkalinity: '34', tds: '320' });
close(published.phs, 8.231227437054, 'published example pHs', 1e-9);
close(published.lsi, -0.731227437054, 'published example LSI', 1e-9);
assert.equal(published.status, 'corrosive');

// ---- Fahrenheit is converted before the kelvin term is evaluated.
const fahrenheit = C.estimate({ ph: '7.2', temp: '77', unit: 'F', calcium: '250', alkalinity: '80', tds: '400' });
const celsius = C.estimate({ ph: '7.2', temp: '25', unit: 'C', calcium: '250', alkalinity: '80', tds: '400' });
close(fahrenheit.tempC, 25, 'fahrenheit conversion');
close(fahrenheit.lsi, celsius.lsi, 'the two temperature units agree');
close(fahrenheit.phs, celsius.phs, 'the two saturation pHs agree');
assert.equal(fahrenheit.status, celsius.status);

// ---- The LSI identities hold and the bands break at plus or minus 0.5.
const base = C.estimate({ ph: '7.5', temp: '25', unit: 'C', calcium: '200', alkalinity: '100', tds: '300' });
close(base.lsi, 7.5 - base.phs, 'LSI is pH minus pHs');
close(base.rsi, 2 * base.phs - 7.5, 'RSI is twice pHs minus pH');
const edges = [
  ['7.13', 'corrosive'],
  ['7.14', 'balanced'],
  ['8.13', 'balanced'],
  ['8.14', 'scaling'],
];
for (const [ph, status] of edges) {
  const edge = C.estimate({ ph, temp: '25', unit: 'C', calcium: '200', alkalinity: '100', tds: '300' });
  assert.equal(edge.status, status, `LSI ${edge.lsi.toFixed(3)} at pH ${ph}`);
}
for (const [ph, status] of [['6.0', 'corrosive'], ['7.5', 'balanced'], ['9.0', 'scaling']]) {
  assert.equal(C.estimate({ ph, temp: '25', unit: 'C', calcium: '200', alkalinity: '100', tds: '300' }).status,
    status, `status at pH ${ph}`);
}

// ---- Refusals carry the page's own wording.
assert.equal(failure({ ph: '', temp: '25', unit: 'C', calcium: '200', alkalinity: '100', tds: '300' }), 'Enter the pH.');
assert.equal(failure({ ph: 'abc', temp: '25', unit: 'C', calcium: '200', alkalinity: '100', tds: '300' }), 'Enter the pH as a number.');
assert.equal(failure({ ph: '7.5', temp: '', unit: 'C', calcium: '200', alkalinity: '100', tds: '300' }), 'Enter the water temperature.');
assert.equal(failure({ ph: '7.5', temp: '25', unit: 'K', calcium: '200', alkalinity: '100', tds: '300' }), 'Choose Celsius or Fahrenheit.');
assert.equal(failure({ ph: '7.5', temp: '25', unit: 'C', calcium: '0', alkalinity: '100', tds: '300' }), 'The calcium hardness must be between 0.1 and 100,000 mg/L as CaCO₃.');
assert.equal(failure({ ph: '7.5', temp: '25', unit: 'C', calcium: '200', alkalinity: '0', tds: '300' }), 'The total alkalinity must be between 0.1 and 100,000 mg/L as CaCO₃.');
assert.equal(failure({ ph: '7.5', temp: '25', unit: 'C', calcium: '200', alkalinity: '100', tds: '0' }), 'The TDS must be between 0.1 and 100,000 mg/L.');
assert.equal(failure({ ph: '7.5', temp: '25', unit: 'C', calcium: '200', alkalinity: '100', tds: '1e3' }), 'Enter the TDS as a number.');

// ---- Page contract: the form, labels and local-only resources.
for (const id of ['lsi-form', 'ph', 'temp', 'unit', 'calcium', 'alkalinity', 'tds', 'lsi-err', 'lsi-out', 'submit', 'reset']) {
  assert.ok(html.includes(`id="${id}"`), `page has #${id}`);
}
assert.ok(html.includes('id="lsi-form" novalidate'), 'form is marked novalidate');
assert.ok(html.includes('role="alert"'), 'errors are announced');
assert.ok(html.includes('aria-live="polite"'), 'results are announced');
assert.ok(html.includes('inputmode="decimal"'), 'decimal keyboard for the numbers');
assert.ok(html.includes('<meta name="description"'), 'page has a meta description');
assert.ok(html.includes('CaCO₃') && html.includes('Ryznar'), 'the note names the chemistry and the second index');
assert.ok(!/https?:\/\//.test(html.replace(/<script[\s\S]*?<\/script>/g, '')), 'no external URLs in the page');
assert.ok(!/onclick=|onchange=|oninput=/.test(html), 'no inline event handlers');
assert.ok(!html.includes('localStorage') && !html.includes('sessionStorage'), 'no storage');
console.log('langelier-saturation-index-calculator: all checks passed');
