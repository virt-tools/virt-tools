/* Printer cost per page: the fixture comes from a separate Python oracle solved in
   exact rational arithmetic from the model the page states - pages per cartridge
   = rated yield x rated coverage / coverage, ink per page = cartridge price /
   those pages, paper per page = pack price / sheets. The suite replays it, proves
   the identities and the published ISO coverage baseline, pins the page contract
   and the catalog record, and keeps the catalog totals and the IT & Networking
   count honest. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'printer-cost-per-page';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* printcost:start */';
const endMarker = '/* printcost:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const coreSource = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(coreSource), 'the core stays free of DOM access');
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(coreSource + '\nmodule.exports = PrinterCost;', sandbox);
const C = sandbox.module.exports;

const fixture = JSON.parse(fs.readFileSync(path.join(root, 'tests/fixtures/printer_cost_per_page_vectors.json'), 'utf8'));
const near = (actual, expected, label, tolerance) => {
  const tol = tolerance === undefined ? 1e-9 : tolerance;
  assert.ok(Number.isFinite(actual), label + ': ' + actual + ' is not a finite number');
  assert.ok(Math.abs(actual - expected) <= tol * Math.max(1, Math.abs(expected)),
    label + ': ' + actual + ' is not within ' + tol + ' of ' + expected);
};
const run = (input) => C.estimate(input);
const failure = (input) => {
  try { C.estimate(input); } catch (error) { return error.message; }
  return null;
};
const compare = (actual, expected, label) => {
  for (const key of Object.keys(expected)) {
    if (typeof expected[key] === 'number') {
      near(actual[key], expected[key], label + ' ' + key);
    } else if (expected[key] !== null && typeof expected[key] === 'object') {
      compare(actual[key], expected[key], label + ' ' + key);
    } else {
      assert.equal(actual[key], expected[key], label + ' ' + key);
    }
  }
  assert.deepEqual(Object.keys(actual).sort(), Object.keys(expected).sort(), label + ' fields');
};

// ---- The model's constants and the ranges the page accepts.
assert.equal(JSON.stringify(C.SWEEP), JSON.stringify([2, 5, 10, 20, 40]), 'five sweep coverages');
assert.equal(C.HEAVY, 25, 'heavy printing is flagged above 25 percent');
assert.equal(JSON.stringify(C.LIMITS), JSON.stringify({
  cartridgePrice: [0.01, 10000], ratedYield: [1, 100000], ratedCoverage: [0.1, 100], coverage: [0.1, 100],
  paperPrice: [0, 10000], sheetsPerPack: [1, 10000], pagesPerMonth: [0, 1000000],
}));

// ---- The fixture: golden, boundary and validation cases from the reference.
for (const item of fixture.cases) {
  if (item.expectedError) {
    assert.equal(failure(item.input), item.expectedError, '[' + item.name + '] expected "' + item.expectedError + '"');
  } else {
    compare(run(item.input), item.expected, '[' + item.name + ']');
  }
}
assert.equal(fixture.cases.filter((item) => item.kind === 'golden').length, 12, 'twelve golden cases');
assert.equal(fixture.cases.filter((item) => item.kind === 'boundary').length, 6, 'six boundary cases');
assert.equal(fixture.cases.filter((item) => item.kind === 'validation').length, 18, 'eighteen validation cases');

// ---- Identities: yield follows coverage, ink times pages is the price, and the
// monthly figures are the per-page figures times the volume.
const base = {
  cartridgePrice: '79.99', ratedYield: '3000', ratedCoverage: '5', coverage: '5',
  paperPrice: '6.49', sheetsPerPack: '500', pagesPerMonth: '500',
};
const shipped = run(base);
near(shipped.inkPerPage * shipped.effectiveYield, 79.99, 'ink per page times pages is the cartridge price');
near(shipped.effectiveYield, 3000, 'at the rated coverage the rated yield is what you get');
near(shipped.paperPerPage, 6.49 / 500, 'paper per page is the pack price over the sheets');
near(shipped.costPerPage, shipped.inkPerPage + shipped.paperPerPage, 'the page cost is ink plus paper');
near(shipped.monthlyTotal, shipped.costPerPage * 500, 'the monthly total is the page cost times the volume');
near(shipped.cartridgesPerYear, 12 * 500 / shipped.effectiveYield, 'a year needs twelve months of pages');
near(shipped.costPer100, shipped.costPerPage * 100, 'a hundred pages is a hundred times one');

const twice = run({ ...base, coverage: '10' });
const four = run({ ...base, coverage: '20' });
near(twice.effectiveYield, shipped.effectiveYield / 2, 'double coverage halves the pages');
near(four.effectiveYield, shipped.effectiveYield / 4, 'four times the coverage quarters the pages');
near(twice.inkPerPage, shipped.inkPerPage * 2, 'double coverage doubles the ink per page');
near(four.inkPerPage, shipped.inkPerPage * 4, 'four times the coverage quadruples the ink per page');
near(twice.paperPerPage, shipped.paperPerPage, 'paper does not care about coverage');
assert.equal(twice.flags.aboveRated, false, 'exactly double the rated coverage is not flagged as above');
assert.equal(run({ ...base, coverage: '11' }).flags.aboveRated, true, 'more than double is flagged');
assert.equal(run({ ...base, coverage: '25' }).flags.heavyCoverage, false, '25 percent is not heavy');
assert.equal(run({ ...base, coverage: '26' }).flags.heavyCoverage, true, 'above 25 percent is heavy');
assert.equal(run({ ...base, pagesPerMonth: '0' }).flags.zeroVolume, true, 'no volume is flagged');
near(run({ ...base, pagesPerMonth: '0' }).cartridgesPerYear, 0, 'no volume needs no cartridges');
const paperHeavy = run({ ...base, cartridgePrice: '0.01', ratedYield: '100000', paperPrice: '12.00' });
assert.equal(paperHeavy.flags.paperOnly, true, 'paper that costs more than the ink is flagged');
assert.equal(run({ ...base, paperPrice: '0' }).flags.paperOnly, false, 'no paper price is not flagged');

// ---- The sweep re-runs the same model at the five coverages.
assert.equal(shipped.sweep.length, 5, 'five sweep rows');
for (const row of shipped.sweep) {
  near(row.effectiveYield, 3000 * 5 / row.coverage, 'a row pages figure follows the same coverage');
  near(row.inkPerPage, 79.99 / row.effectiveYield, 'a row ink cost is the price over its pages');
  assert.ok(row.effectiveYield > 0 && row.inkPerPage > 0, 'a row is positive');
}
assert.ok(shipped.sweep[4].inkPerPage > shipped.sweep[0].inkPerPage, 'heavier coverage costs more per page');

// ---- The ISO baseline the page is built on is stated, not invented.
const noteText = html.match(/<p class="note"[\s\S]*?<\/p>/)[0];
assert.match(noteText, /19752/, 'the note names the monochrome toner yield standard');
assert.match(noteText, /24711/, 'the note names the inkjet yield standard');
assert.match(noteText, /5% coverage/, 'the note states the rated coverage the standards use');
assert.match(noteText, /proportional to coverage/, 'the note states the coverage assumption as an assumption');

// ---- The page contract: labelled fields, live result, no request, no storage.
assert.match(html, /<label class="f" for="price">/, 'the cartridge price has a label');
assert.match(html, /<label class="f" for="yield">/, 'the rated yield has a label');
assert.match(html, /<label class="f" for="rated">/, 'the rated coverage has a label');
assert.match(html, /<label class="f" for="coverage">/, 'the coverage has a label');
assert.match(html, /<label class="f" for="currency">/, 'the currency has a label');
assert.match(html, /<label class="f" for="paperprice">/, 'the paper price has a label');
assert.match(html, /<label class="f" for="sheets">/, 'the sheets per pack has a label');
assert.match(html, /<label class="f" for="monthly">/, 'the monthly volume has a label');
assert.match(html, /id="pcp-out"[^>]*aria-live="polite"/, 'the result is announced');
assert.match(html, /role="alert"/, 'the error is announced');
assert.match(html, /id="reset"/, 'there is a reset');
assert.match(html, /inputmode="decimal"/, 'the fields ask for a decimal keyboard');
assert.match(html, /var\(--on-accent,#07111f\)/, 'the primary button uses the theme on-accent colour');
assert.ok(!/fetch\(|XMLHttpRequest|localStorage|sessionStorage|https?:\/\//.test(html.replace(/href="\/assets\//g, '')),
  'the page makes no request and stores nothing');

// ---- The catalog record.
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'the catalog lists the tool');
assert.equal(record.name, 'Printer Cost per Page');
assert.equal(record.category, 'IT & Networking');
assert.equal(record.subcategory, 'Estimation & calculation');
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.equal(record.reviewedAt, null);
assert.equal(record.listed, true);
assert.ok(record.tags.includes('cost-per-page') && record.tags.includes('printing'), 'tags name the job');
assert.ok(record.aliases.includes('Print Cost Calculator'), 'aliases cover the search spelling');
assert.ok(record.aliases.length >= 6, 'aliases cover the search spellings');
assert.ok(record.method.length > 1200, 'method records the relations and the limits');
assert.ok(record.method.includes('19752') && /5 percent|5%/.test(record.method) && record.method.includes('proportional'),
  'method states the ISO baseline and the coverage assumption');
assert.equal(record.sources.length, 3, 'the two standards and the maker methodology are cited');
assert.ok(record.sources.every((source) => /^https:\/\//.test(source.url)), 'sources are absolute https URLs');
assert.ok(record.sources.some((source) => /iso\.org\/standard\/88924/.test(source.url)), 'the toner standard is cited');
assert.ok(record.sources.some((source) => /iso\.org\/standard\/77902/.test(source.url)), 'the ink standard is cited');
assert.ok(record.sources.some((source) => /hp\.com\//.test(source.url)), 'the maker methodology is cited');
assert.ok(!/\bbearer\b/i.test(JSON.stringify(record)), 'no feedback identifiers');

assert.equal(catalog.tools.length, 2900, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2638, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'IT & Networking').length, 73, 'IT & Networking count');

// ---- Every catalog case replays through the same core the page uses.
for (const item of record.testCases) {
  if (item.expectedError) {
    assert.equal(failure(item.input), item.expectedError, '[' + item.name + '] expected "' + item.expectedError + '"');
  } else {
    compare(run(item.input), item.expected, '[' + item.name + ']');
  }
}
assert.equal(record.testCases.length, 36, 'the catalog carries the golden, boundary and validation cases');

// ---- The page refuses the ends of the range by name rather than guessing.
assert.equal(failure({ ...base, cartridgePrice: '0' }), 'The cartridge price must be between 0.01 and 10000.');
assert.equal(failure({ ...base, coverage: '0' }), 'Your page coverage must be between 0.1 and 100 percent.');
assert.equal(failure({ ...base, sheetsPerPack: '0' }), 'The sheets per pack must be between 1 and 10000 sheets.');
assert.equal(failure({ ...base, paperPrice: 'abc' }), 'The paper price must be a number.');
console.log('printer cost per page: ok');
