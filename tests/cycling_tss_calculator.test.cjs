/* Cycling TSS: catalog replay, an independent recomputation,
   refusals and the page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'cycling-tss-calculator';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* tss-core:start */';
const endMarker = '/* tss-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(core), 'the core stays free of DOM access');
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = TssCore;', sandbox);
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
const base = { ftp: '250', duration: '60', np: '210', ap: '' };

// ---- Exported contract.
assert.deepEqual(plain(Object.keys(C)).sort(),
  ['LIMITS', 'MESSAGES', 'TABLE_MINUTES', 'parseDuration', 'parseWatts', 'run']);
assert.deepEqual(plain(C.LIMITS), {
  ftpMin: 40, ftpMax: 2000, npMin: 20, npMax: 3000,
  apMin: 20, apMax: 3000, durationMin: 1, durationMax: 600
});
assert.deepEqual(plain(C.TABLE_MINUTES), [30, 60, 90, 120, 180, 240]);

// ---- Parsing: plain numbers only.
assert.equal(C.parseDuration('60'), 60);
assert.equal(C.parseDuration(' 60.5 '), 60.5);
assert.equal(C.parseDuration('1'), 1);
assert.equal(C.parseDuration('600'), 600);
assert.equal(C.parseWatts('250', 'FTP', 40, 2000), 250);
assert.equal(C.parseWatts('40', 'FTP', 40, 2000), 40);
assert.equal(C.parseWatts('20', 'Normalized power', 20, 3000), 20);
assert.equal(C.parseWatts('3000', 'Average power', 20, 3000), 3000);

// ---- Refusals name the field and the reason.
assert.equal(failure({ ...base, ftp: '' }), 'FTP is empty; enter watts.');
assert.equal(failure({ ...base, ftp: '2.5e2' }), 'FTP must be a number of watts from 40 to 2000, not "2.5e2".');
assert.equal(failure({ ...base, ftp: '30' }), 'FTP must be between 40 and 2000 watts.');
assert.equal(failure({ ...base, ftp: '2100' }), 'FTP must be between 40 and 2000 watts.');
assert.equal(failure({ ...base, duration: '' }), 'Duration is empty; enter minutes.');
assert.equal(failure({ ...base, duration: '1:30' }), 'Duration must be a number of minutes from 1 to 600, not "1:30".');
assert.equal(failure({ ...base, duration: '0' }), 'Duration must be between 1 and 600 minutes.');
assert.equal(failure({ ...base, duration: '700' }), 'Duration must be between 1 and 600 minutes.');
assert.equal(failure({ ...base, np: '' }), 'Normalized power is empty; enter watts.');
assert.equal(failure({ ...base, np: 'two hundred' }), 'Normalized power must be a number of watts from 20 to 3000, not "two hundred".');
assert.equal(failure({ ...base, np: '4000' }), 'Normalized power must be between 20 and 3000 watts.');
assert.equal(failure({ ...base, np: '10' }), 'Normalized power must be between 20 and 3000 watts.');
assert.equal(failure({ ...base, ap: '1.9e2' }), 'Average power must be a number of watts from 20 to 3000, not "1.9e2".');
assert.equal(failure({ ...base, ap: '10' }), 'Average power must be between 20 and 3000 watts.');
assert.equal(failure({ ...base, np: '250', ap: '300' }), 'Average power must not exceed the normalized power.');

// ---- Published anchors.
const hourAtFtp = run({ ftp: '250', duration: '60', np: '250', ap: '250' });
assert.equal(hourAtFtp.intensityFactor, 1, 'an hour at FTP is an intensity factor of one');
assert.equal(hourAtFtp.tss, 100, 'an hour at FTP is 100 TSS by definition');
assert.equal(hourAtFtp.tssPerHour, 100, 'the per-hour rate matches');
assert.equal(hourAtFtp.variabilityIndex, 1, 'steady power has a variability index of one');
const halfHour = run({ ftp: '250', duration: '30', np: '250', ap: '250' });
assert.equal(halfHour.tss, 50, 'half the duration is half the TSS at the same intensity');
const doublePower = run({ ftp: '250', duration: '60', np: '500', ap: '500' });
assert.equal(doublePower.tss, 400, 'doubling the intensity quadruples TSS');
assert.equal(doublePower.tssPerHour, 400, 'the per-hour rate follows the squared intensity');

// ---- The duration table follows the same intensity.
const tableProbe = run({ ftp: '250', duration: '60', np: '200', ap: '' });
assert.equal(tableProbe.table.length, 6, 'six table rows');
for (const row of tableProbe.table) {
  const expected = roundTo((row.minutes / 60) * Math.pow(200 / 250, 2) * 100, 0);
  assert.equal(row.tss, expected, 'table row ' + row.minutes + ' min');
}
assert.equal(tableProbe.table[1].tss, tableProbe.tssPerHour, 'the hour row is the per-hour rate');

// ---- Independent recomputation on a deterministic sweep.
const reference = (input) => {
  const ftp = Number(String(input.ftp).trim());
  const duration = Number(String(input.duration).trim());
  const np = Number(String(input.np).trim());
  const apText = String(input.ap == null ? '' : input.ap).trim();
  const intensity = np / ftp;
  const total = duration / 60 * intensity * intensity * 100;
  const ap = apText === '' ? null : Number(apText);
  return {
    intensityFactor: roundTo(intensity, 2),
    tss: roundTo(total, 0),
    tssPerHour: roundTo(intensity * intensity * 100, 0),
    variabilityIndex: ap === null ? null : roundTo(np / ap, 2),
    workKj: ap === null ? null : roundTo(ap * duration * 60 / 1000, 0)
  };
};
let seed = 20261211;
const next = () => {
  seed = (seed * 1103515245 + 12345) % 2147483648;
  return seed / 2147483648;
};
const pick = (min, max, step) => min + Math.round((max - min) * next() / step) * step;
for (let index = 0; index < 200; index += 1) {
  const ftp = pick(40, 2000, 1);
  const np = pick(20, 3000, 1);
  const ap = np >= 20 ? pick(20, np, 1) : null;
  const input = {
    ftp: String(ftp),
    duration: pick(1, 600, 0.1).toFixed(1),
    np: String(np),
    ap: index % 3 === 0 ? '' : String(ap)
  };
  const result = run(input);
  const expected = reference(input);
  for (const key of ['intensityFactor', 'tss', 'tssPerHour', 'variabilityIndex', 'workKj']) {
    assert.equal(result[key], expected[key], 'case ' + index + ' ' + key + ' ' + JSON.stringify(input));
  }
  assert.ok(result.tss >= 0, 'TSS is never negative');
  if (result.variabilityIndex !== null) assert.ok(result.variabilityIndex >= 1, 'VI is at least one');
}

// ---- Catalog replay.
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record missing');
assert.equal(catalog.tools.filter((tool) => tool.slug === slug).length, 1, 'the slug appears once');
assert.equal(record.name, 'Cycling TSS & Intensity Factor Calculator');
assert.equal(record.category, 'Health');
assert.equal(record.subcategory, 'Estimation & calculation');
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.equal(record.reviewedAt, null);
assert.equal(record.listed, true);
assert.equal(record.sources.length, 3, 'three cited sources');
assert.ok(record.sources.every((item) => /^https:\/\//.test(item.url)), 'every source carries an https URL');
assert.equal(record.testCases.length, 21, '21 catalog cases');
assert.equal(record.testCases.filter((entry) => entry.kind === 'golden').length, 6);
assert.equal(record.testCases.filter((entry) => entry.kind === 'boundary').length, 3);
assert.equal(record.testCases.filter((entry) => entry.kind === 'validation').length, 12);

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
for (const tag of ['tss', 'intensity-factor', 'normalized-power']) {
  assert.ok(record.tags.includes(tag), 'the record carries ' + tag);
  const owners = catalog.tools.filter((tool) => tool.slug !== slug && (tool.tags || []).includes(tag));
  assert.equal(owners.length, 0, tag + ' is unique to this tool');
}
assert.equal(record.description.indexOf("Turn a ride's duration"), 0, 'description opens with the capability');
assert.ok(record.method.length > 800, 'the method explains the arithmetic');

// ---- Catalog totals and the category this tool joins.
assert.equal(catalog.tools.length, 2897, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2636, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Health').length, 60, 'Health count');

// ---- Page contract.
assert.ok(/<h1>Cycling TSS &amp; Intensity Factor Calculator<\/h1>/.test(html), 'heading');
assert.ok(/<form id="tss-form" novalidate>/.test(html), 'form');
for (const id of ['ftp', 'duration', 'np', 'ap', 'input-hint', 'err', 'run', 'reset', 'status',
  'out', 'headline', 'stats', 'notes', 'table-wrap', 'table-body', 'method']) {
  assert.ok(html.includes('id="' + id + '"'), 'control or output: ' + id);
}
for (const label of ['FTP (W)', 'Ride duration (min)', 'Normalized power (W)', 'Average power (W, optional)']) {
  assert.ok(html.includes('>' + label), 'label: ' + label);
}
assert.ok(html.includes('aria-describedby="input-hint"'), 'the input hint is described');
assert.ok(/role="alert" aria-live="polite"/.test(html), 'the error line is announced');
assert.ok(/aria-live="polite" aria-atomic="true"/.test(html), 'the result panel is announced');
assert.ok(/@media \(max-width:640px\)/.test(html), 'mobile layout query');
assert.ok(/<script src="\/assets\/app.js"><\/script>/.test(html), 'shared shell script');
assert.ok(!/https?:\/\//.test(html.replace(/<script[\s\S]*?<\/script>/g, '')), 'no external URLs in the page');
assert.ok(/Cycling TSS Calculator &mdash; Virtual Tools/.test(html), 'title');
assert.equal((html.match(/<h1>/g) || []).length, 1, 'one heading');
assert.ok(html.includes('100 TSS'), 'the one-hour-at-FTP anchor is stated');
assert.ok(/TrainingPeaks/.test(html), 'the trademark note is stated');
assert.ok(!/localStorage|sessionStorage|fetch\(|XMLHttpRequest/.test(html), 'no storage or network calls');
