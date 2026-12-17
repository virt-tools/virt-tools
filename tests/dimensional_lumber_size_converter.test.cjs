/* Dimensional lumber sizes: the American Softwood Lumber Standard PS 20-25
   Table 3 rows, the timber offsets, fraction parsing, formatting, the reverse
   direction, refusals, the catalog record and the page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'dimensional-lumber-size-converter';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* lumber-size-core:start */';
const endMarker = '/* lumber-size-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(core), 'the core stays free of DOM access');
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = LumberSizeCore;', sandbox);
const C = sandbox.module.exports;

const failure = (fn) => {
  try { fn(); } catch (error) { return error.message; }
  return null;
};
const run = (input) => C.calculate(input);

// ---- PS 20-25 Table 3, the thickness rows, dry and green.
// nominal, dry dressed inch and mm, green dressed inch and mm, as printed.
const THICKNESS_ROWS = [
  ['3/8', '5/16', '7.9', '11/32', '8.7'],
  ['1/2', '7/16', '11.1', '15/32', '11.9'],
  ['5/8', '9/16', '14.3', '19/32', '15.1'],
  ['3/4', '5/8', '15.9', '11/16', '17.5'],
  ['1', '3/4', '19.1', '25/32', '19.8'],
  ['1-1/4', '1', '25.4', '1-1/32', '26.2'],
  ['1-1/2', '1-1/4', '31.8', '1-9/32', '32.5'],
  ['2', '1-1/2', '38.1', '1-9/16', '39.7'],
  ['2-1/2', '2', '50.8', '2-1/16', '52.4'],
  ['3', '2-1/2', '63.5', '2-9/16', '65.1'],
  ['3-1/2', '3', '76.2', '3-1/16', '77.8'],
  ['4', '3-1/2', '88.9', '3-9/16', '90.5'],
  ['4-1/2', '4', '101.6', '4-1/16', '103.2']
];
THICKNESS_ROWS.forEach(([nominal, dryIn, dryMm, greenIn, greenMm]) => {
  const dry = run({ thickness: nominal, width: '6', moisture: 'dry' });
  assert.equal(dry.thicknessDressedIn, dryIn, 'dry thickness ' + nominal);
  assert.equal(dry.thicknessDressedMm, dryMm, 'dry thickness mm ' + nominal);
  const green = run({ thickness: nominal, width: '6', moisture: 'green' });
  assert.equal(green.thicknessDressedIn, greenIn, 'green thickness ' + nominal);
  assert.equal(green.thicknessDressedMm, greenMm, 'green thickness mm ' + nominal);
});

// ---- PS 20-25 Table 3, the width rows, dry and green.
const WIDTH_ROWS = [
  ['2', '1-1/2', '38.1', '1-9/16', '39.7'],
  ['3', '2-1/2', '63.5', '2-9/16', '65.1'],
  ['4', '3-1/2', '88.9', '3-9/16', '90.5'],
  ['5', '4-1/2', '114.3', '4-5/8', '117.5'],
  ['6', '5-1/2', '139.7', '5-5/8', '142.9'],
  ['7', '6-1/2', '165.1', '6-5/8', '168.3'],
  ['8', '7-1/4', '184.2', '7-1/2', '190.5'],
  ['9', '8-1/4', '209.6', '8-1/2', '215.9'],
  ['10', '9-1/4', '235.0', '9-1/2', '241.3'],
  ['11', '10-1/4', '260.4', '10-1/2', '266.7'],
  ['12', '11-1/4', '285.8', '11-1/2', '292.1'],
  ['14', '13-1/4', '336.6', '13-1/2', '342.9'],
  ['16', '15-1/4', '387.4', '15-1/2', '393.7']
];
WIDTH_ROWS.forEach(([nominal, dryIn, dryMm, greenIn, greenMm]) => {
  const dry = run({ thickness: '1', width: nominal, moisture: 'dry' });
  assert.equal(dry.widthDressedIn, dryIn, 'dry width ' + nominal);
  assert.equal(dry.widthDressedMm, dryMm, 'dry width mm ' + nominal);
  assert.equal(dry.className, 'Boards');
  const green = run({ thickness: '1', width: nominal, moisture: 'green' });
  assert.equal(green.widthDressedIn, greenIn, 'green width ' + nominal);
  assert.equal(green.widthDressedMm, greenMm, 'green width mm ' + nominal);
});

// ---- Timbers lose a flat offset, not a column: 5 and 6 half an inch,
// 7 to 15 three quarters dry, 16 and over a whole inch dry, half green.
const TIMBER_ROWS = [
  ['5', '4-1/2', '4-1/2'],
  ['6', '5-1/2', '5-1/2'],
  ['7', '6-1/4', '6-1/2'],
  ['8', '7-1/4', '7-1/2'],
  ['9', '8-1/4', '8-1/2'],
  ['10', '9-1/4', '9-1/2'],
  ['11', '10-1/4', '10-1/2'],
  ['12', '11-1/4', '11-1/2'],
  ['14', '13-1/4', '13-1/2'],
  ['15', '14-1/4', '14-1/2'],
  ['16', '15', '15-1/2']
];
TIMBER_ROWS.forEach(([nominal, dryIn, greenIn]) => {
  const dry = run({ thickness: nominal, width: nominal, moisture: 'dry' });
  assert.equal(dry.className, 'Timbers');
  assert.equal(dry.thicknessDressedIn, dryIn, 'dry timber ' + nominal);
  assert.equal(dry.widthDressedIn, dryIn, 'dry timber width ' + nominal);
  const green = run({ thickness: nominal, width: nominal, moisture: 'green' });
  assert.equal(green.thicknessDressedIn, greenIn, 'green timber ' + nominal);
});

// ---- The class decides the table: the same 16 inches dresses differently.
const plank = run({ thickness: '2', width: '16' });
assert.equal(plank.className, 'Dimension');
assert.equal(plank.widthDressedIn, '15-1/4', 'a 2 by 16 plank is 15-1/4 wide');
const post = run({ thickness: '16', width: '16' });
assert.equal(post.className, 'Timbers');
assert.equal(post.widthDressedIn, '15', 'a 16 by 16 timber is 15 square dry');
const postGreen = run({ thickness: '16', width: '16', moisture: 'green' });
assert.equal(postGreen.widthDressedIn, '15-1/2', 'and 15-1/2 green');

// ---- The 2 by 4 itself, the number the standard prints in section 2.16.
const classic = run({ thickness: '2', width: '4' });
assert.equal(classic.thicknessDressedIn, '1-1/2');
assert.equal(classic.widthDressedIn, '3-1/2');
assert.equal(classic.dressedMm, '38.1 × 88.9 mm');
assert.equal(classic.thicknessDressedMm, '38.1');
assert.equal(classic.widthDressedMm, '88.9');
assert.equal(classic.thicknessLossIn, '1/2');
assert.equal(classic.thicknessLossMm, '12.7');
assert.equal(classic.nominalArea, 8);
assert.equal(classic.dressedArea, 5.25);
assert.equal(classic.share, 65.6);
assert.equal(classic.headline, '1-1/2 × 3-1/2 in');
assert.match(classic.summary, /nominal 2 × 4, dimension lumber, dry \(19% or less\)/);
assert.equal(classic.warnings.length, 0);

// ---- A board, a nominal 5/4 deck board and a 1 by 12.
const deck = run({ thickness: '1-1/4', width: '6' });
assert.equal(deck.className, 'Boards');
assert.equal(deck.thicknessDressedIn, '1');
assert.equal(deck.widthDressedIn, '5-1/2');
const long = run({ thickness: '1', width: '12' });
assert.equal(long.widthDressedIn, '11-1/4');
assert.equal(long.widthDressedMm, '285.8');

// ---- Either order is accepted, because a softwood size is named smaller first.
const swapped = run({ thickness: '4', width: '2' });
assert.equal(swapped.nominalLabel, '2 × 4');
assert.equal(swapped.widthDressedIn, '3-1/2');

// ---- Formatting keeps the table's own thirty-seconds.
assert.equal(C.format(10), '5/16');
assert.equal(C.format(48), '1-1/2');
assert.equal(C.format(64), '2');
assert.equal(C.format(1), '1/32');
assert.equal(C.format(232), '7-1/4');
assert.equal(C.millimetres(24), '19.1');
assert.equal(C.millimetres(296), '235.0');
assert.equal(C.millimetres(480), '381.0');
assert.equal(C.millimetres(10), '7.9');

// ---- Parsing accepts whole numbers, decimals and both fraction spellings.
assert.equal(C.parse('2'), 64);
assert.equal(C.parse('1-1/2'), 48);
assert.equal(C.parse('1 1/2'), 48);
assert.equal(C.parse('1.5'), 48);
assert.equal(C.parse('5/4'), 40);
assert.equal(C.parse('3/8'), 12);
assert.equal(C.parse(' 2–1/2 '), 80);
assert.match(failure(() => C.parse('')), /Enter the size\./);
assert.match(failure(() => C.parse('abc')), /such as 2, 1-1\/2, 1 1\/2 or 1\.5/);
assert.match(failure(() => C.parse('0')), /greater than zero/);
assert.match(failure(() => C.parse('1.3')), /thirty-seconds of an inch/);

// ---- Working back: every standard pair returns itself, in both moistures.
const THICKNESS_NOMINALS = ['3/8', '1/2', '5/8', '3/4', '1', '1-1/4', '1-1/2', '2', '2-1/2', '3', '3-1/2', '4', '4-1/2', '5', '6', '7', '8', '9', '10', '11', '12', '14', '16'];
const WIDTH_NOMINALS = ['2', '3', '4', '5', '6', '7', '8', '9', '10', '11', '12', '14', '16'];
['dry', 'green'].forEach((moisture) => {
  const byDressed = new Map();
  const pairs = [];
  THICKNESS_NOMINALS.forEach((thickness) => {
    WIDTH_NOMINALS.forEach((width) => {
      let forward;
      try {
        forward = run({ thickness, width, moisture });
      } catch (error) {
        return; // a nominal pair the class rules refuse, such as 5 by 4
      }
      pairs.push(forward);
      const key = forward.thicknessDressedMm + '|' + forward.widthDressedMm;
      if (!byDressed.has(key)) byDressed.set(key, []);
      byDressed.get(key).push(forward.nominalLabel);
    });
  });
  assert.ok(pairs.length > 150, moisture + ' swept pairs');
  pairs.forEach((forward) => {
    const back = run({
      direction: 'actual',
      moisture,
      unit: 'mm',
      measuredThickness: forward.thicknessDressedMm,
      measuredWidth: forward.widthDressedMm
    });
    const key = forward.thicknessDressedMm + '|' + forward.widthDressedMm;
    assert.ok(byDressed.get(key).includes(back.nominalLabel),
      moisture + ' round trip ' + forward.nominalLabel + ' read back as ' + back.nominalLabel);
    assert.equal(back.thicknessDifferenceMm, '0.0', moisture + ' ' + forward.nominalLabel + ' thickness difference');
    assert.equal(back.widthDifferenceMm, '0.0', moisture + ' ' + forward.nominalLabel + ' width difference');
    assert.equal(back.warnings.length, 0, moisture + ' ' + forward.nominalLabel + ' warnings');
  });
});

// ---- The reverse direction reads inches as well, and reports oversize.
const inchesBack = run({ direction: 'actual', unit: 'in', measuredThickness: '1.5', measuredWidth: '3.5' });
assert.equal(inchesBack.nominalLabel, '2 × 4');
assert.equal(inchesBack.className, 'Dimension');
assert.equal(inchesBack.headline, '2 × 4');
assert.equal(inchesBack.dressedIn, '1-1/2 × 3-1/2 in');
assert.match(inchesBack.summary, /nearest dry standard size/);
const greenBack = run({ direction: 'actual', unit: 'mm', moisture: 'green', measuredThickness: '39.7', measuredWidth: '90.5' });
assert.equal(greenBack.nominalLabel, '2 × 4');
assert.match(greenBack.summary, /nearest green standard size/);
const oversize = run({ direction: 'actual', unit: 'in', measuredThickness: '1.53', measuredWidth: '3.53' });
assert.equal(oversize.nominalLabel, '2 × 4');
assert.equal(oversize.thicknessDifferenceMm, '+0.8', 'a little oversize is reported');
assert.equal(oversize.widthDifferenceMm, '+0.8');
assert.equal(oversize.warnings.length, 0, 'a small oversize is not flagged');
const farOff = run({ direction: 'actual', unit: 'in', measuredThickness: '0.5', measuredWidth: '1' });
assert.equal(farOff.warnings.length, 1, 'an unusual pair is flagged');
assert.match(farOff.warnings[0], /No standard size is within 1.5 mm/);

// ---- Refusals, each with its own message.
assert.equal(failure(() => run({ thickness: '', width: '4' })), 'Enter the nominal thickness.');
assert.equal(failure(() => run({ thickness: '2', width: '' })), 'Enter the nominal width.');
assert.equal(failure(() => run({ thickness: 'abc', width: '4' })),
  'Enter the nominal thickness in inches, such as 2, 1-1/2, 1 1/2 or 1.5.');
assert.equal(failure(() => run({ thickness: '0', width: '4' })), 'Lumber sizes are greater than zero.');
assert.equal(failure(() => run({ thickness: '1.3', width: '4' })),
  'Enter the nominal thickness in whole inches or in thirty-seconds of an inch.');
assert.equal(failure(() => run({ thickness: '1-5/8', width: '4' })),
  'A nominal 1-5/8 inch thickness is not a standard softwood size; the tables list 3/8 to 1-1/2, 2 to 4-1/2 and 5 to 16 inches.');
assert.equal(failure(() => run({ thickness: '3/4', width: '1' })),
  'Standard softwood widths start at a nominal 2 inches.');
assert.equal(failure(() => run({ thickness: '2', width: '13' })),
  'A nominal 13 inch width is not a standard softwood width; the table lists 2 to 12 inches, then 14 and 16.');
assert.equal(failure(() => run({ thickness: '6', width: '6-1/2' })),
  'Timbers are named in whole inches, so a nominal width of 6-1/2 is not a timber size.');
assert.equal(failure(() => run({ thickness: '17', width: '17' })),
  'The table covers timbers up to a nominal 16 inches.');
assert.equal(failure(() => run({ direction: 'actual', unit: 'ft', measuredThickness: '1.5', measuredWidth: '3.5' })),
  'Choose inches or millimetres.');
assert.equal(failure(() => run({ direction: 'actual', unit: 'in', measuredThickness: '', measuredWidth: '3.5' })),
  'Enter the thickness.');
assert.equal(failure(() => run({ direction: 'actual', unit: 'in', measuredThickness: '0', measuredWidth: '3.5' })),
  'The measured thickness must be greater than zero.');
assert.equal(failure(() => run({ direction: 'actual', unit: 'in', measuredThickness: 'abc', measuredWidth: '3.5' })),
  'Enter the thickness as a number, such as 1.5, 1-1/2 or 38.');

// ---- The catalog record: shape, one source and executable cases.
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record');
assert.equal(record.name, 'Dimensional Lumber Size Converter');
assert.equal(record.category, 'Converters');
assert.equal(record.subcategory, 'Conversion');
assert.equal(record.listed, true);
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.ok(record.description.length > 80 && record.description.length < 220, 'description length');
assert.equal(record.sources.length, 1);
assert.match(record.sources[0].url, /^https:\/\/www\.nist\.gov\/system\/files\/documents\/2024\/12\/11\/PS%2020-25%20Final\.pdf$/);
assert.ok(record.testCases.length >= 17, 'catalog cases');
assert.equal(record.testCases.length, 19);

const compare = (expected, actual, label) => {
  Object.keys(expected).forEach((key) => {
    if (key === 'warnings') assert.equal(actual.warnings.length, expected.warnings.length, label + ' warnings');
    else assert.deepEqual(actual[key], expected[key], label + ' ' + key);
  });
};
record.testCases.forEach((testCase) => {
  if (testCase.expected && testCase.expected.error) {
    assert.equal(failure(() => run(testCase.input)), testCase.expected.error, testCase.name);
    return;
  }
  const result = run(testCase.input);
  compare(testCase.expected, result, testCase.name);
});

// ---- The page contract.
assert.match(html, /<title>Dimensional Lumber Size Converter &mdash; Virtual Tools<\/title>/);
assert.match(html, /<h1>Dimensional Lumber Size Converter<\/h1>/);
assert.match(html, /id="site-header"/);
assert.match(html, /<script src="\/assets\/app\.js"><\/script>/);
assert.match(html, /id="direction"/);
assert.match(html, /id="moisture"/);
assert.match(html, /id="thickness"[^>]*value="2"/);
assert.match(html, /id="width"[^>]*value="4"/);
assert.match(html, /id="measured-thickness"[^>]*value="1\.5"/);
assert.match(html, /id="unit"/);
assert.match(html, /id="lumber-err" role="alert" aria-live="polite"/);
assert.match(html, /id="lumber-out" aria-live="polite"/);
assert.match(html, /PS 20-25 section 2\.16/);
assert.match(html, /id="size-rows"/);

console.log('dimensional lumber size tests passed');
