/* EVM / MER / SNR calculator: the RMS ratio conversion, the dB sign rules,
   unit handling, refusal messages, the root-sum-square budget, catalog replay
   and the page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'evm-mer-snr-calculator';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* evm-metrics-core:start */';
const endMarker = '/* evm-metrics-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(core), 'the core stays free of DOM access');
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = EvmMetricsCore;', sandbox);
const C = sandbox.module.exports;

const text = (value) => JSON.parse(JSON.stringify(value));
const run = (input) => text(C.calculate(input));
const failure = (input) => {
  try { C.calculate(input); } catch (error) { return error.message; }
  return null;
};
const base = { quantity: 'evm-percent', value: '2.5' };
const withInput = (patch) => Object.assign({}, base, patch);

// ---- Exported contract.
assert.equal(Array.from(C.LIMITS.percent).join(','), '0.01,100');
assert.equal(Array.from(C.LIMITS.evmDb).join(','), '-80,0');
assert.equal(Array.from(C.LIMITS.levelDb).join(','), '0,80');
assert.equal(Array.from(C.LIMITS.contribution).join(','), '-80,0');
assert.equal(Array.from(C.LIMITS.target).join(','), '0.01,100');
assert.equal(C.DEFAULTS.quantity, 'evm-percent');
assert.equal(C.DEFAULTS.value, '2.5');
assert.equal(Object.keys(C.LABELS).join(','), 'evm-percent,evm-db,mer-db,snr-db');
assert.ok(Object.keys(C.MESSAGES).length >= 2, 'the budget messages are exported');

// ---- The conversion: EVM % -> dB, MER and SNR are the same magnitude.
const defaultCase = run(base);
assert.equal(defaultCase.conversion.evmText, '2.5');
assert.equal(defaultCase.conversion.evmDbText, '-32.04');
assert.equal(defaultCase.conversion.merText, '32.04');
assert.equal(defaultCase.conversion.snrText, '32.04');
assert.equal(defaultCase.conversion.errorText, '0.0625');
assert.equal(defaultCase.budget, null, 'no budget fields means no budget block');
assert.equal(defaultCase.warnings.length, 0);

const fromDb = run({ quantity: 'evm-db', value: '-30' });
assert.equal(fromDb.conversion.evmText, '3.162');
assert.equal(fromDb.conversion.evmDbText, '-30');
assert.equal(fromDb.conversion.merText, '30');
const fromMer = run({ quantity: 'mer-db', value: '35' });
assert.equal(fromMer.conversion.evmText, '1.778');
assert.equal(fromMer.conversion.evmDbText, '-35');
const fromSnr = run({ quantity: 'snr-db', value: '20' });
assert.equal(fromSnr.conversion.evmText, '10');
assert.equal(fromSnr.conversion.evmDbText, '-20');
assert.equal(fromSnr.conversion.errorText, '1');

// MER and the equivalent SNR are numerically the same for RMS-normalised EVM,
// and EVM dB is always their negative.
const samples = {
  'evm-percent': ['0.01', '0.1', '1', '2.5', '10', '100'],
  'evm-db': ['-80', '-60', '-40', '-20', '-6', '0'],
  'mer-db': ['0', '6', '20', '40', '60', '80'],
  'snr-db': ['0', '6', '20', '40', '60', '80'],
};
for (const quantity of Object.keys(samples)) {
  for (const value of samples[quantity]) {
    const result = run({ quantity, value });
    assert.equal(result.conversion.merDb + result.conversion.evmDb, 0, 'MER negates EVM dB');
    assert.equal(result.conversion.snrDb, result.conversion.merDb, 'SNR equals MER');
    assert.ok(Math.abs(result.conversion.ratio * result.conversion.ratio * 100 - result.conversion.errorPercent) < 1e-12,
      'error power is the squared ratio');
    assert.ok(Math.abs(20 * Math.log10(result.conversion.ratio) - result.conversion.evmDb) < 1e-12, 'EVM dB is 20 log of the ratio');
  }
}

// Every quantity round-trips through its linear ratio.
for (const quantity of ['evm-percent', 'evm-db', 'mer-db', 'snr-db']) {
  for (const ratio of [0.0001, 0.001, 0.01, 0.1, 0.5, 1]) {
    const back = C.ratioFrom(quantity, C.valueFor(quantity, ratio));
    assert.ok(Math.abs(back - ratio) < 1e-12, 'ratio round-trips for ' + quantity);
  }
}
assert.equal(C.valueFor('evm-percent', 0.025), 2.5);
assert.equal(C.valueFor('evm-db', 0.025), 20 * Math.log10(0.025));
assert.equal(C.valueFor('mer-db', 0.025), -20 * Math.log10(0.025));

// ---- Formatting and parsing.
assert.equal(C.percentText(100), '100');
assert.equal(C.percentText(2.5), '2.5');
assert.equal(C.percentText(1.4142135), '1.414');
assert.equal(C.percentText(0.0625), '0.0625');
assert.equal(C.percentText(0.01), '0.01');
assert.equal(C.dbText(-32.0412), '-32.04');
assert.equal(C.dbText(0), '0');
assert.equal(C.dbText(-0.001), '0');
assert.equal(run(withInput({ value: '2,5' })).conversion.evmText, '2.5', 'decimal commas are accepted');
assert.equal(run(withInput({ value: ' 2.5 ' })).conversion.evmText, '2.5', 'outer spaces are trimmed');
assert.equal(run(withInput({ value: ' 2.5 ', target: '5,0' })).budget.target, 5);

// ---- The budget combines independent contributions as root-sum-square.
const single = run({ quantity: 'evm-percent', value: '1', thermal: '-40' });
assert.equal(single.budget.contributors, 1);
assert.equal(single.budget.totalText, '1');
assert.equal(single.budget.totalDbText, '-40');
const pair = run({ quantity: 'evm-percent', value: '1', thermal: '-40', phase: '-40' });
assert.ok(Math.abs(pair.budget.totalRatio - Math.sqrt(2) * 0.01) < 1e-12, 'two equal contributors give sqrt(2) times one');
assert.equal(pair.budget.totalText, '1.414');
assert.equal(pair.budget.totalDbText, '-36.99');
const triple = run({ quantity: 'evm-percent', value: '1', thermal: '-40', phase: '-40', other: '-40' });
assert.ok(Math.abs(triple.budget.totalRatio - Math.sqrt(3) * 0.01) < 1e-12, 'three equal contributors give sqrt(3) times one');
assert.equal(triple.budget.contributors, 3);
assert.equal(triple.budget.statusText, '1.732 % in total');
const ordered = run({ quantity: 'evm-percent', value: '1', thermal: '-46', phase: '-40' });
assert.equal(ordered.budget.labels.join(','), 'Thermal noise,Phase noise', 'labels follow the field order');
assert.ok(ordered.budget.totalRatio < pair.budget.totalRatio, 'a smaller contribution lowers the total');

// A target turns the total into a remaining allowance or an overage.
const planned = run({ quantity: 'evm-percent', value: '1', target: '8', thermal: '-40', phase: '-38' });
assert.equal(planned.budget.over, false);
assert.equal(planned.budget.remainingText, '7.837');
assert.equal(planned.budget.remainingDbText, '-22.12');
assert.equal(planned.budget.statusText, '7.837 % of the 8 % target left');
const exceeded = run({ quantity: 'evm-percent', value: '1', target: '2', thermal: '-30' });
assert.equal(exceeded.budget.over, true);
assert.equal(exceeded.budget.excessText, '3.98');
assert.equal(exceeded.budget.statusText, 'over the 2 % target by 3.98 dB');
assert.equal(exceeded.warnings.length, 1, 'an over-budget total warns');
assert.ok(/above the 2 % target/.test(exceeded.warnings[0]));
const empty = run({ quantity: 'evm-percent', value: '1', target: '5' });
assert.equal(empty.budget.contributors, 0);
assert.equal(empty.budget.unallocated, true);
assert.equal(empty.budget.remainingText, '5');
assert.equal(empty.budget.statusText, 'the whole 5 % target is unallocated');
assert.equal(empty.warnings.length, 0);
const one = run({ quantity: 'evm-percent', value: '1', target: '5', thermal: '-40', phase: '', other: '' });
assert.equal(one.budget.contributors, 1, 'blank contributor fields are skipped');

// ---- Boundary values are accepted at both ends.
const floor = run(withInput({ value: '0.01' }));
assert.equal(floor.conversion.evmDbText, '-80');
assert.equal(floor.conversion.merText, '80');
assert.equal(floor.conversion.errorText, '0');
const ceiling = run(withInput({ value: '100' }));
assert.equal(ceiling.conversion.evmDbText, '0');
assert.equal(ceiling.conversion.errorText, '100');
assert.equal(run({ quantity: 'evm-db', value: '0' }).conversion.evmText, '100');
assert.equal(run({ quantity: 'mer-db', value: '0' }).conversion.evmText, '100');
assert.equal(run({ quantity: 'snr-db', value: '80' }).conversion.evmDbText, '-80');
const floorContributor = run({ quantity: 'evm-percent', value: '1', thermal: '-80' });
assert.equal(floorContributor.budget.totalText, '0.01');
assert.equal(floorContributor.budget.totalDbText, '-80');

// ---- Refusals name the field and the unit.
assert.equal(failure({}), 'Choose EVM, MER or SNR to convert.');
assert.equal(failure(withInput({ value: '' })), 'Enter the EVM value in percent.');
assert.equal(failure(withInput({ value: 'abc' })), 'EVM must be a number in percent.');
assert.equal(failure(withInput({ value: '1e1' })), 'EVM must be a number in percent.', 'exponent notation is refused');
assert.equal(failure(withInput({ value: '150' })), 'EVM must be between 0.01 and 100 %.');
assert.equal(failure(withInput({ value: '0' })), 'EVM must be between 0.01 and 100 %.');
assert.equal(failure({ quantity: 'evm-db', value: '5' }), 'EVM must be between -80 and 0 dB.');
assert.equal(failure({ quantity: 'mer-db', value: '90' }), 'MER must be between 0 and 80 dB.');
assert.equal(failure({ quantity: 'snr-db', value: 'abc' }), 'SNR must be a number in dB.');
assert.equal(failure({ quantity: 'kelvin', value: '1' }), 'Choose EVM, MER or SNR to convert.');
assert.equal(failure(withInput({ thermal: '-90' })), 'Thermal noise contribution must be between -80 and 0 dB.');
assert.equal(failure(withInput({ phase: 'x' })), 'Phase noise contribution must be a number in dB.');
assert.equal(failure(withInput({ other: ',' })), 'Other contribution must be a number in dB.');
assert.equal(failure(withInput({ target: '0' })), 'Target EVM must be between 0.01 and 100 %.');
assert.equal(failure(withInput({ target: '120' })), 'Target EVM must be between 0.01 and 100 %.');
assert.equal(failure(withInput({ target: 'abc' })), 'Target EVM must be a number in percent.');

// ---- The catalog record matches the page and every catalog case replays.
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const records = catalog.tools.filter((tool) => tool.slug === slug);
assert.equal(records.length, 1, 'exactly one catalog record');
const record = records[0];
assert.equal(record.name, 'EVM, MER & SNR Calculator');
assert.equal(record.category, 'Communications Engineering');
assert.equal(record.subcategory, 'Conversion');
assert.equal(record.listed, true);
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.equal(record.reviewedAt, null);
assert.ok(Array.isArray(record.sources) && record.sources.length >= 1, 'at least one source');
for (const source of record.sources) {
  assert.ok(source.title && source.title.length > 40, 'source title is specific');
  assert.ok(/^https:\/\//.test(source.url), 'source URL is https');
}
const keyOwners = new Map();
for (const tool of catalog.tools) {
  for (const key of [tool.slug, tool.name].concat(tool.aliases || [])) {
    const folded = String(key).toLowerCase();
    if (!keyOwners.has(folded)) keyOwners.set(folded, new Set());
    keyOwners.get(folded).add(tool.slug);
  }
}
for (const key of [record.slug, record.name].concat(record.aliases)) {
  assert.deepEqual(Array.from(keyOwners.get(String(key).toLowerCase())), [slug], 'catalog key is unique: ' + key);
}
assert.equal(catalog.tools.length, 2906, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2644, 'public total');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Communications Engineering').length, 73,
  'Communications Engineering count');

const pick = (result, key) => {
  switch (key) {
    case 'evmText': return result.conversion.evmText;
    case 'evmDbText': return result.conversion.evmDbText;
    case 'merText': return result.conversion.merText;
    case 'snrText': return result.conversion.snrText;
    case 'errorText': return result.conversion.errorText;
    case 'budgetStatus': return result.budget === null ? null : result.budget.statusText;
    case 'budgetTotal': return result.budget === null ? null : result.budget.totalText;
    case 'budgetContributors': return result.budget === null ? null : result.budget.contributors;
    case 'warnings': return result.warnings.length;
    default: throw new Error('unknown expected key: ' + key);
  }
};
let replayed = 0;
for (const testCase of record.testCases) {
  const input = testCase.input;
  if (testCase.kind === 'validation' || testCase.expected.error) {
    assert.equal(failure(input), testCase.expected.error, testCase.name);
    replayed += 1;
    continue;
  }
  const result = C.calculate(input);
  for (const [key, want] of Object.entries(testCase.expected)) {
    assert.equal(pick(result, key), want, testCase.name + ': ' + key);
  }
  replayed += 1;
}
assert.equal(replayed, record.testCases.length);
assert.equal(record.testCases.length, 16, 'sixteen catalog cases');
assert.equal(record.testCases.filter((testCase) => testCase.kind === 'golden').length, 8);
assert.equal(record.testCases.filter((testCase) => testCase.kind === 'boundary').length, 4);
assert.equal(record.testCases.filter((testCase) => testCase.kind === 'validation').length, 4);

// ---- Page contract: shared assets, labelled controls, no storage or network.
const markupIds = new Set([...html.matchAll(/\sid="([^"]+)"/g)].map((match) => match[1]));
const requestedIds = [...html.matchAll(/getElementById\("([^"]+)"\)/g)].map((match) => match[1]);
assert.ok(requestedIds.length >= 9, 'the page looks up its controls');
for (const id of requestedIds) assert.ok(markupIds.has(id), 'script looks up a missing element id: ' + id);
for (const id of ['quantity', 'value', 'target', 'thermal', 'phase', 'other']) {
  assert.ok(new RegExp('<label[^>]*for="' + id + '"').test(html), 'control has a visible label: ' + id);
}
assert.ok(/aria-live="polite"/.test(html), 'results are announced');
assert.ok(/role="alert"/.test(html), 'errors are announced');
assert.ok(/\/assets\/style\.css/.test(html), 'shared stylesheet');
assert.ok(/\/assets\/theme-init\.js/.test(html) && /\/assets\/app\.js/.test(html), 'shared scripts');
assert.ok(/<main>/.test(html) && /<h1>/.test(html), 'landmark and heading');
assert.ok(/min-height:44px/.test(html), 'controls and buttons keep a touch-sized target');
assert.ok(/focus-visible/.test(html), 'keyboard focus is visible');
assert.ok(/<select id="quantity"/.test(html), 'the input quantity is a select');
assert.ok(/<option value="evm-percent" selected>/.test(html), 'EVM in percent is the default');
assert.ok(/<input type="text" id="value"/.test(html), 'the value is a text field');
assert.ok(!/fetch\s*\(|XMLHttpRequest|localStorage\s*[.[]|sessionStorage\s*[.[]|indexedDB\s*[.[]|sendBeacon|new Function|eval\s*\(/.test(html),
  'no network, storage or dynamic evaluation');
assert.ok(!/https?:\/\//.test(html), 'no external URLs');
assert.ok(!/<img\b|<iframe\b|@import/.test(html), 'no foreign assets');

console.log('evm mer snr calculator: RMS conversion, dB signs, ' +
  record.testCases.length + ' catalog cases, the EVM budget and the page contract pass');
