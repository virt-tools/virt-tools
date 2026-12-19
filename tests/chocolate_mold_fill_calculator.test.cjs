/* Regression checks for the chocolate mold fill core and its catalog cases. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'chocolate-mold-fill-calculator';
const html = fs.readFileSync(path.join(root, `frontend/tools/${slug}/index.html`), 'utf8');
const startMarker = '/* chocolate-mold-core:start */';
const endMarker = '/* chocolate-mold-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'chocolate mold core markers missing');
const core = html.slice(start, end + endMarker.length);
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = ChocolateMoldCore;', sandbox);
const C = sandbox.module.exports;

const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
assert.equal(catalog.tools.length, 3073, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2811, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Food').length, 79, 'Food count');
const matches = catalog.tools.filter((tool) => tool.slug === slug);
assert.equal(matches.length, 1, 'catalog slug must exist exactly once');
const entry = matches[0];

const close = (actual, expected, message) => assert.ok(Math.abs(actual - expected) <= 0.011,
  `${message}: ${actual} != ${expected}`);

// --- Fixed fixtures, expectations computed by hand from the geometry. ---
const first = C.calculate({ mode: 'mold', cavities: '12', volume: '10', density: '1.3', excess: '10', bar: '100' });
assert.equal(first.cavities, 12);
close(first.perPieceGrams, 13, 'one 10 mL piece at 1.3 g/mL');
close(first.cavityFillGrams, 156, 'twelve pieces');
close(first.bowlGrams, 15.6, 'ten percent of the fill');
close(first.totalGrams, 171.6, 'fill plus bowl');
assert.equal(first.bars, 2, 'two bars cover 171.6 g');
close(first.barTotalGrams, 200, 'two 100 g bars');
close(first.leftoverGrams, 28.4, 'left over from the bars');

const six = C.calculate({ mode: 'mold', cavities: '6', volume: '5', density: '1.3', excess: '0', bar: '200' });
close(six.perPieceGrams, 6.5, '5 mL piece');
close(six.cavityFillGrams, 39, 'six pieces');
assert.equal(six.bowlGrams, 0, 'no bowl allowance');
assert.equal(six.bars, 1, 'one bar is enough');
close(six.leftoverGrams, 161, 'left over from a 200 g bar');

const dense = C.calculate({ mode: 'mold', cavities: '24', volume: '7.5', density: '1.32', excess: '8', bar: '100' });
close(dense.perPieceGrams, 9.9, '7.5 mL at 1.32');
close(dense.cavityFillGrams, 237.6, 'twenty-four pieces');
close(dense.bowlGrams, 19, 'eight percent of 237.6 g rounds to 19.0');
close(dense.totalGrams, 256.6, 'fill plus bowl');
assert.equal(dense.bars, 3, 'three bars cover 256.6 g');
close(dense.leftoverGrams, 43.4, 'left over from three bars');

const doubled = C.calculate({ mode: 'mold', cavities: '12', volume: '10', density: '1.3', excess: '100', bar: '100' });
close(doubled.bowlGrams, 156, 'a full allowance doubles the fill');
close(doubled.totalGrams, 312, 'total with a full allowance');
assert.equal(doubled.bars, 4, 'four bars');
close(doubled.leftoverGrams, 88, 'left over from four bars');

const supply = C.calculate({ mode: 'supply', cavities: '12', volume: '10', density: '1.3', excess: '10', hand: '500' });
close(supply.usableGrams, 454.5, 'five hundred grams less the bowl share');
assert.equal(supply.pieces, 34, 'thirty-four whole pieces fit');
assert.equal(supply.wholeMolds, 2, 'two whole molds of twelve');
assert.equal(supply.filledCavities, 24, 'twenty-four cavities filled');
close(supply.usedGrams, 312, 'chocolate used by two molds');
close(supply.leftoverGrams, 188, 'chocolate left in the bowl');

const litre = C.calculate({ mode: 'supply', cavities: '6', volume: '25', density: '1.3', excess: '10', hand: '1000' });
close(litre.perPieceGrams, 32.5, '25 mL piece');
close(litre.usableGrams, 909.1, 'one kilogram less the bowl share');
assert.equal(litre.pieces, 27, 'twenty-seven whole pieces fit');
assert.equal(litre.wholeMolds, 4, 'four whole molds of six');
close(litre.usedGrams, 780, 'chocolate used by four molds');
close(litre.leftoverGrams, 220, 'chocolate left');

const tiny = C.calculate({ mode: 'mold', cavities: '1', volume: '1', density: '1.3', excess: '0', bar: '1' });
close(tiny.perPieceGrams, 1.3, 'the smallest cavity');
close(tiny.cavityFillGrams, 1.3, 'one piece fill');
assert.equal(tiny.bars, 2, 'a 1 g bar cannot cover 1.3 g');

const huge = C.calculate({ mode: 'mold', cavities: '200', volume: '200', density: '2', excess: '0', bar: '2000' });
close(huge.perPieceGrams, 400, 'the largest cavity');
close(huge.cavityFillGrams, 80000, 'two hundred large cavities');
assert.equal(huge.bars, 40, 'forty 2 kg bars');
close(huge.leftoverGrams, 0, 'nothing left over');

// A supply too small for one piece still reports zero whole molds rather than rounding up.
const crumbs = C.calculate({ mode: 'supply', cavities: '12', volume: '10', density: '1.3', excess: '0', hand: '5' });
assert.equal(crumbs.pieces, 0, 'five grams cannot fill a 13 g piece');
assert.equal(crumbs.wholeMolds, 0, 'no whole mold from five grams');
close(crumbs.usedGrams, 0, 'nothing used');
close(crumbs.leftoverGrams, 5, 'all five grams remain');

// The bowl allowance is applied to the finished chocolate, so it must shrink the usable amount.
const generous = C.calculate({ mode: 'supply', cavities: '12', volume: '10', density: '1.3', excess: '50', hand: '500' });
close(generous.usableGrams, 333.3, 'five hundred grams at fifty percent for the bowl');
assert.equal(generous.pieces, 25, 'twenty-five whole pieces fit');
assert.equal(generous.wholeMolds, 2, 'two whole molds');
close(generous.usedGrams, 312, 'chocolate used');
close(generous.leftoverGrams, 188, 'chocolate left');

// --- Validation messages. ---
const errors = [
  [{ mode: 'mold', cavities: '', volume: '10', density: '1.3', excess: '10', bar: '100' }, 'Enter the number of cavities.'],
  [{ mode: 'mold', cavities: '12.5', volume: '10', density: '1.3', excess: '10', bar: '100' }, 'Enter the number of cavities as a whole number.'],
  [{ mode: 'mold', cavities: '0', volume: '10', density: '1.3', excess: '10', bar: '100' }, 'The mold needs between 1 and 200 cavities.'],
  [{ mode: 'mold', cavities: '201', volume: '10', density: '1.3', excess: '10', bar: '100' }, 'The mold needs between 1 and 200 cavities.'],
  [{ mode: 'mold', cavities: '12', volume: '', density: '1.3', excess: '10', bar: '100' }, 'Enter the volume of one cavity.'],
  [{ mode: 'mold', cavities: '12', volume: '0.5', density: '1.3', excess: '10', bar: '100' }, 'A cavity must hold between 1 and 200 mL.'],
  [{ mode: 'mold', cavities: '12', volume: '201', density: '1.3', excess: '10', bar: '100' }, 'A cavity must hold between 1 and 200 mL.'],
  [{ mode: 'mold', cavities: '12', volume: 'ten', density: '1.3', excess: '10', bar: '100' }, 'Use digits only for the numbers.'],
  [{ mode: 'mold', cavities: '12', volume: '-5', density: '1.3', excess: '10', bar: '100' }, 'Use digits only for the numbers.'],
  [{ mode: 'mold', cavities: '12', volume: '10', density: '', excess: '10', bar: '100' }, 'Enter the chocolate density.'],
  [{ mode: 'mold', cavities: '12', volume: '10', density: '0.4', excess: '10', bar: '100' }, 'Chocolate density must be between 0.5 and 2 g/mL.'],
  [{ mode: 'mold', cavities: '12', volume: '10', density: '2.1', excess: '10', bar: '100' }, 'Chocolate density must be between 0.5 and 2 g/mL.'],
  [{ mode: 'mold', cavities: '12', volume: '10', density: '1.3', excess: '', bar: '100' }, 'Enter the extra for the bowl.'],
  [{ mode: 'mold', cavities: '12', volume: '10', density: '1.3', excess: '101', bar: '100' }, 'The extra for the bowl must be between 0 and 100%.'],
  [{ mode: 'mold', cavities: '12', volume: '10', density: '1.3', excess: '10', bar: '' }, 'Enter the bar weight.'],
  [{ mode: 'mold', cavities: '12', volume: '10', density: '1.3', excess: '10', bar: '0' }, 'A bar must weigh between 1 and 2,000 g.'],
  [{ mode: 'mold', cavities: '12', volume: '10', density: '1.3', excess: '10', bar: '2001' }, 'A bar must weigh between 1 and 2,000 g.'],
  [{ mode: 'supply', cavities: '12', volume: '10', density: '1.3', excess: '10', hand: '' }, 'Enter the chocolate you have.'],
  [{ mode: 'supply', cavities: '12', volume: '10', density: '1.3', excess: '10', hand: '0' }, 'Enter more than 0 g of chocolate.'],
  [{ mode: 'supply', cavities: '12', volume: '10', density: '1.3', excess: '10', hand: '20001' }, 'That is more than 20,000 g; work in smaller batches.'],
  [{ mode: 'melt', cavities: '12', volume: '10', density: '1.3', excess: '10', bar: '100' }, 'Pick what you are starting from: a mold or the chocolate you have.'],
  [{ mode: 'mold', cavities: '200', volume: '200', density: '2', excess: '100', bar: '2000' }, 'That is more than 100 kg of chocolate; work in smaller batches.']
];
for (const [input, message] of errors) {
  assert.throws(() => C.calculate(input), (error) => error.message === message,
    `expected "${message}" for ${JSON.stringify(input)}`);
}

// --- Generated geometry: the invariants are checked, not the same expression. ---
let seed = 20261218;
const random = () => {
  seed = (seed * 1103515245 + 12345) % 2147483648;
  return seed / 2147483648;
};
const round = (value, places) => Math.round(value * Math.pow(10, places)) / Math.pow(10, places);
for (let caseIndex = 0; caseIndex < 200; caseIndex += 1) {
  const cavities = 1 + Math.floor(random() * 40);
  const volume = round(1 + random() * 30, 1);
  const density = round(0.6 + random() * 1.3, 2);
  const excess = round(random() * 40, 1);
  const bar = round(5 + random() * 195, 1);
  const hand = round(20 + random() * 5000, 1);

  const planned = C.calculate({ mode: 'mold', cavities: String(cavities), volume: String(volume),
    density: String(density), excess: String(excess), bar: String(bar) });
  assert.ok(Math.abs(planned.perPieceGrams - volume * density) <= 0.006,
    `case ${caseIndex} piece weight from ${volume} mL at ${density}`);
  assert.ok(Math.abs(planned.cavityFillGrams - planned.perPieceGrams * cavities) <= 0.051,
    `case ${caseIndex} fill is the piece weight times the cavities`);
  assert.ok(Math.abs(planned.totalGrams - planned.cavityFillGrams * (1 + excess / 100)) <= 0.15,
    `case ${caseIndex} total adds the bowl share`);
  assert.ok(planned.bars * bar >= planned.totalGrams - 1e-9, `case ${caseIndex} bars must cover the total`);
  assert.ok((planned.bars - 1) * bar < planned.totalGrams + 1e-9, `case ${caseIndex} bars are not one too many`);
  assert.ok(planned.leftoverGrams >= 0 && planned.leftoverGrams < bar + 1e-9,
    `case ${caseIndex} leftover must be less than one bar`);

  const supplied = C.calculate({ mode: 'supply', cavities: String(cavities), volume: String(volume),
    density: String(density), excess: String(excess), hand: String(hand) });
  assert.ok(supplied.usableGrams <= hand + 1e-9, `case ${caseIndex} usable cannot exceed what is on hand`);
  assert.ok(supplied.pieces * supplied.perPieceGrams <= supplied.usableGrams + 0.051,
    `case ${caseIndex} pieces must fit in the usable chocolate`);
  assert.ok((supplied.pieces + 1) * supplied.perPieceGrams > supplied.usableGrams - 0.051,
    `case ${caseIndex} one more piece must not fit`);
  assert.equal(supplied.wholeMolds, Math.floor(supplied.pieces / cavities), `case ${caseIndex} whole molds`);
  assert.equal(supplied.filledCavities, supplied.wholeMolds * cavities, `case ${caseIndex} filled cavities`);
  assert.ok(Math.abs(supplied.usedGrams - supplied.filledCavities * supplied.perPieceGrams) <= 0.051,
    `case ${caseIndex} used chocolate`);
  assert.ok(supplied.usedGrams <= hand + 1e-9, `case ${caseIndex} cannot use more than is on hand`);
  assert.ok(Math.abs(supplied.leftoverGrams - (hand - supplied.usedGrams)) <= 0.11,
    `case ${caseIndex} leftover closes the balance`);
}

// --- Catalog cases replay through the same core. ---
for (const testCase of entry.testCases) {
  if (testCase.expectedError) {
    assert.throws(() => C.calculate(testCase.input), (error) => error.message === testCase.expectedError,
      `${testCase.name}: expected "${testCase.expectedError}"`);
    continue;
  }
  const output = C.calculate(testCase.input);
  for (const [key, want] of Object.entries(testCase.expected)) {
    assert.ok(key in output, `${testCase.name}: ${key} missing from the result`);
    if (typeof want === 'number') close(output[key], want, `${testCase.name} ${key}`);
    else assert.deepEqual(output[key], want, `${testCase.name} ${key}`);
  }
}

// --- Catalog and page contract. ---
assert.equal(entry.category, 'Food');
assert.equal(entry.subcategory, 'Estimation & calculation');
assert.equal(entry.risk, 'low');
assert.equal(entry.maturity, 'draft');
assert.equal(entry.listed, true);
assert.ok(entry.testCases.length >= 12, 'the catalog carries the worked cases and the refusals');
assert.ok(entry.sources.length >= 1 && entry.sources.every((source) => /^https:\/\//.test(source.url)));
for (const source of entry.sources) assert.ok(source.title && source.title.length > 20, 'a source needs a specific title');
assert.match(entry.method, /density/i);
assert.match(entry.method, /browser|sends or stores nothing/i);
for (const alias of entry.aliases) assert.ok(alias.length > 3, 'aliases must be words');

assert.match(html, /<html lang="en">/);
assert.match(html, /<meta name="description" content="[^"]{80,}">/);
assert.match(html, /<h1>Chocolate Mold Fill Calculator<\/h1>/);
assert.match(html, /<input type="text" id="in-cavities"/);
assert.match(html, /<input type="text" id="in-volume"/);
assert.match(html, /<input type="text" id="in-density"/);
assert.match(html, /<input type="text" id="in-excess"/);
assert.match(html, /<input type="text" id="in-bar"/);
assert.match(html, /<input type="text" id="in-hand"/);
assert.match(html, /<label for="in-cavities">/);
assert.match(html, /<button type="submit" id="run">/);
assert.match(html, /role="status" aria-live="polite"/);
assert.match(html, /role="alert" aria-live="polite"/);
assert.match(html, /id="out" hidden aria-live="polite" aria-atomic="true"/);
assert.match(html, /<script src="\/assets\/app.js"><\/script>/);
assert.equal(/https?:\/\//.test(html), false, 'the page must not reference the network');
assert.equal(/<img|<iframe|fetch\(|XMLHttpRequest|localStorage/.test(html), false, 'the page stays self-contained');
