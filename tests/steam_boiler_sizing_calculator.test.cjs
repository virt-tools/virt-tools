/* Steam boiler sizing calculator: the published column-radiator EDR chart,
   exact twelfths arithmetic, the net I=B=R rating convention, gross output,
   boiler horsepower and steam rate, catalog replay and the page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'steam-boiler-sizing-calculator';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* steam-boiler-core:start */';
const endMarker = '/* steam-boiler-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(core), 'the core stays free of DOM access');
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = SteamBoilerCore;', sandbox);
const C = sandbox.module.exports;

const plain = (value) => JSON.parse(JSON.stringify(value));
const run = (spec) => plain(C.calculate(spec));
const failure = (spec) => {
  try { C.calculate(spec); } catch (error) { return error.message; }
  return null;
};
const fieldOf = (spec) => {
  try { C.calculate(spec); } catch (error) { return error.field; }
  return null;
};
const base = {
  radiators: [
    { type: '3', height: '22', sections: '3' },
    { type: '4', height: '26', sections: '10' },
    { type: '3', height: '38', sections: '8' }
  ],
  other: '0',
  proposed: ''
};
const spec = (over) => Object.assign({}, base, over);

// ---- Exported contract and the published constants.
assert.deepEqual(plain(C.HEIGHTS), [13, 16, 18, 20, 22, 23, 26, 32, 38, 45]);
assert.deepEqual(plain(C.TYPE_NAMES), ['One column', 'Two column', 'Three column', 'Four column', 'Five column']);
assert.deepEqual(plain(C.TYPE_WIDTHS), ['4-1/2', '7-1/2', '9', '11-1/2', '13']);
assert.equal(C.EDR_BTU_HOUR, 240, 'one sq ft of EDR gives 240 Btu/h at 215 F steam and 70 F air');
assert.equal(C.PICKUP_FACTOR, 1.33, 'net x 1.33 = gross rating');
assert.equal(C.BHP_BTU_HOUR, 33475, 'one boiler horsepower in Btu/h');
assert.equal(C.STEAM_LB_PER_BHP_HOUR, 34.5, 'one boiler horsepower in lb/h of steam');
assert.equal(C.MAX_RADIATORS, 30);
assert.equal(C.MIN_SECTIONS, 1);
assert.equal(C.MAX_SECTIONS, 100);
assert.equal(C.MAX_OTHER, 50000);
assert.equal(C.MAX_PROPOSED, 50000);
assert.equal(C.fractionText(36), '3');
assert.equal(C.fractionText(45), '3-3/4');
assert.equal(C.fractionText(51), '4-1/4');
assert.equal(C.fractionText(20), '1-2/3');
assert.equal(C.fractionText(40), '3-1/3');
assert.equal(C.fractionText(78), '6-1/2');
assert.equal(C.show(47, 1), '47');
assert.equal(C.show(19.6, 1), '19.6');
assert.equal(C.show(281.25, 1), '281.3', 'an exact half rounds up');
assert.equal(C.show(0.004, 2), '0');
assert.equal(C.commas('1234567'), '1,234,567');

// ---- The chart independently transcribed from the published image as exact
// fractions, then converted to twelfths of a square foot.
const CHART_TEXT = [
  [null, null, null, null, '3'],
  [null, null, null, null, '3-3/4'],
  [null, null, '2-1/4', '3', '4-1/4'],
  ['1-1/2', '2', null, null, '5'],
  [null, null, '3', '4', null],
  ['1-2/3', '2-1/3', null, null, null],
  ['2', '2-2/3', '3-3/4', '5', null],
  ['2-1/2', '3-1/3', '4-1/2', '6-1/2', null],
  ['3', '4', '5', '8', null],
  [null, '5', '6', '10', null]
];
function toTwelfths(text) {
  if (text.indexOf('/') === -1) return Number(text) * 12;
  const whole = text.indexOf('-') > -1 ? Number(text.split('-')[0]) : 0;
  const frac = text.indexOf('-') > -1 ? text.split('-')[1] : text;
  const parts = frac.split('/');
  const numerator = Number(parts[0]);
  const denominator = Number(parts[1]);
  const tw = (whole * denominator + numerator) * 12 / denominator;
  assert.ok(Number.isInteger(tw), 'chart value is a whole number of twelfths: ' + text);
  return tw;
}
const CHART = CHART_TEXT.map((row) => row.map((value) => value === null ? 0 : toTwelfths(value)));
assert.deepEqual(plain(C.CHART), CHART, 'chart cells match the published chart');

// ---- Independent formatting and model in this file.
function fmtWhole(value) {
  return String(Math.floor(value + 0.5 + 1e-9)).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}
function fmtShow(value, places) {
  const p = Math.pow(10, places);
  const scaled = Math.floor(Math.abs(value) * p + 0.5 + 1e-9);
  let digits = String(scaled);
  if (places === 0) return digits;
  while (digits.length <= places) digits = '0' + digits;
  let text = digits.slice(0, digits.length - places) + '.' + digits.slice(digits.length - places);
  if (text.indexOf('.') > -1) text = text.replace(/0+$/, '').replace(/\.$/, '');
  return text === '' ? '0' : text;
}
function rounded(value, places) {
  const p = Math.pow(10, places);
  const r = Math.floor(Math.abs(value) * p + 0.5 + 1e-9) / p;
  return value < 0 ? -r : r;
}
function model(spec) {
  let chartTw = 0;
  const items = [];
  for (let i = 0; i < spec.radiators.length; i += 1) {
    const row = spec.radiators[i];
    const h = C.HEIGHTS.indexOf(Number(row.height));
    const t = Number(row.type) - 1;
    const tw = CHART[h][t];
    assert.ok(tw > 0, 'model expects a non-blank chart cell');
    const sections = Number(row.sections);
    chartTw += tw * sections;
    items.push({
      label: C.TYPE_NAMES[t] + ', ' + C.HEIGHTS[h] + ' in',
      sections,
      perSection: CHART_TEXT[h][t],
      edr: fmtShow(tw * sections / 12, 2),
      heat: fmtWhole(tw * sections * 20)
    });
  }
  const otherText = String(spec.other == null ? '' : spec.other).trim();
  const other = otherText === '' ? 0 : Number(otherText.replace(',', '.'));
  const edr = chartTw / 12 + other;
  const btu = edr * 240;
  const gross = btu * 1.33;
  const steam = gross * 34.5 / 33475;
  const bhp = gross / 33475;
  const out = {
    big: fmtShow(edr, 2) + ' sq ft',
    sub: 'required for ' + fmtShow(edr, 2) + ' sq ft of connected radiation (' + fmtWhole(btu) + ' Btu/h)',
    chartEdr: chartTw / 12,
    otherEdr: other,
    totalEdr: edr,
    totalBtu: btu,
    grossBtu: gross,
    steamRate: steam,
    bhp,
    items,
    warning: null,
    proposed: null
  };
  const rows = [
    ['Column radiators', items.length ? fmtShow(chartTw / 12, 2) + ' sq ft EDR' : 'none'],
    ['Other connected radiation', other > 0 ? fmtShow(other, 2) + ' sq ft EDR' : 'none'],
    ['Connected radiation load, 240 Btu/h per sq ft', fmtWhole(btu) + ' Btu/h'],
    ['Required net I=B=R steam rating', fmtShow(edr, 2) + ' sq ft steam'],
    ['Net output at that rating', fmtWhole(btu) + ' Btu/h'],
    ['Gross output, net x 1.33 pickup', fmtWhole(gross) + ' Btu/h'],
    ['Steam production at gross output', fmtShow(steam, 1) + ' lb/h'],
    ['Boiler horsepower equivalent', fmtShow(bhp, 2) + ' BHP']
  ];
  const pText = String(spec.proposed == null ? '' : spec.proposed).trim();
  if (pText !== '') {
    const rating = Number(pText.replace(',', '.'));
    const surplus = rating - edr;
    let verdict;
    if (Math.abs(surplus) < 0.05) verdict = 'matches the connected radiation';
    else if (surplus > 0) {
      verdict = fmtShow(surplus, 1) + ' sq ft above the load';
      out.warning = 'The proposed rating is ' + fmtShow(surplus, 1) + ' sq ft above the connected radiation. Do not size a steam boiler larger than the system requires; the 1.33 pickup factor is already inside the net rating.';
    } else {
      verdict = fmtShow(-surplus, 1) + ' sq ft short';
      out.warning = 'The proposed rating is ' + fmtShow(-surplus, 1) + ' sq ft below the connected radiation. The far radiators may never fill with steam; the net rating must be at least the connected EDR.';
    }
    out.proposed = { rating, surplus: rounded(surplus, 4), verdict, warning: out.warning };
    rows.push(['Proposed boiler net rating', fmtShow(rating, 2) + ' sq ft steam']);
    rows.push(['Proposed rating against the load', verdict]);
  }
  out.rows = rows;
  return out;
}

// ---- The default page state and the published worked example.
const house = run(base);
const wantHouse = model(base);
assert.equal(house.big, '99 sq ft');
assert.equal(house.sub, 'required for 99 sq ft of connected radiation (23,760 Btu/h)');
assert.equal(house.big, wantHouse.big);
assert.equal(house.sub, wantHouse.sub);
assert.deepEqual(house.rows, wantHouse.rows);
assert.deepEqual(house.items, wantHouse.items);
assert.equal(house.warning, null);
assert.equal(house.proposed, null);
assert.equal(house.totalEdr, 99);
assert.equal(house.totalBtu, 23760);
assert.equal(house.grossBtu, 23760 * 1.33);
assert.equal(house.grossBtuText, '31,601 Btu/h');
assert.equal(house.steamRateText, '32.6 lb/h');
assert.equal(house.bhpText, '0.94 BHP');
assert.equal(house.items[0].perSection, '3');
assert.deepEqual(house.rows.map((row) => row[0]), [
  'Column radiators',
  'Other connected radiation',
  'Connected radiation load, 240 Btu/h per sq ft',
  'Required net I=B=R steam rating',
  'Net output at that rating',
  'Gross output, net x 1.33 pickup',
  'Steam production at gross output',
  'Boiler horsepower equivalent'
]);

const example = run({ radiators: [{ type: '3', height: '22', sections: '3' }], other: '', proposed: '' });
assert.equal(example.big, '9 sq ft', 'the published 22 in three-column, 3-section radiator is 9 sq ft');
assert.equal(example.totalBtu, 2160);
assert.equal(example.grossBtuText, '2,873 Btu/h');
assert.equal(example.items[0].perSection, '3');
assert.equal(example.items[0].edr, '9');

const worked450 = run({
  radiators: [
    { type: '3', height: '22', sections: '50' },
    { type: '4', height: '26', sections: '40' },
    { type: '3', height: '32', sections: '8' },
    { type: '4', height: '38', sections: '8' }
  ],
  other: '0', proposed: '450'
});
assert.equal(worked450.big, '450 sq ft');
assert.equal(worked450.totalBtu, 108000, '450 sq ft x 240 Btu/h');
assert.equal(worked450.grossBtu, 108000 * 1.33, 'gross = net x 1.33');
assert.equal(worked450.grossBtuText, '143,640 Btu/h');
assert.equal(worked450.bhpText, '4.29 BHP');
assert.equal(worked450.proposed.verdict, 'matches the connected radiation');
assert.equal(worked450.warning, null, 'comparing net rating to connected EDR does not need another pickup factor');

// ---- Proposed boiler warnings and boundaries.
const short = run(spec({ proposed: '80' }));
assert.equal(short.proposed.verdict, '19 sq ft short');
assert.match(short.warning, /19 sq ft below the connected radiation/);
const over = run(spec({ proposed: '120' }));
assert.equal(over.proposed.verdict, '21 sq ft above the load');
assert.match(over.warning, /Do not size a steam boiler larger than the system requires/);
const exact = run(spec({ proposed: '99' }));
assert.equal(exact.proposed.verdict, 'matches the connected radiation');
assert.equal(exact.warning, null);
const nudged = run(spec({ proposed: '99.04' }));
assert.equal(nudged.proposed.verdict, 'matches the connected radiation');
assert.equal(nudged.warning, null);
const above = run(spec({ proposed: '99.1' }));
assert.equal(above.proposed.verdict, '0.1 sq ft above the load');
const below = run(spec({ proposed: '98.9' }));
assert.equal(below.proposed.verdict, '0.1 sq ft short');

const otherOnly = run({ radiators: [], other: '12.5', proposed: '' });
assert.equal(otherOnly.big, '12.5 sq ft');
assert.equal(otherOnly.totalBtu, 3000);
assert.deepEqual(otherOnly.items, []);
assert.equal(otherOnly.rows[0][1], 'none');
assert.equal(otherOnly.rows[1][1], '12.5 sq ft EDR');
assert.equal(failure({ radiators: [], other: '0', proposed: '' }), 'Add at least one column radiator or enter other connected radiation.');
assert.equal(fieldOf({ radiators: [], other: '0', proposed: '' }), null);

// ---- Every chart cell: blank cells refuse, filled cells agree with the model.
let filledCells = 0;
for (let h = 0; h < C.HEIGHTS.length; h += 1) {
  for (let t = 0; t < C.TYPE_NAMES.length; t += 1) {
    const input = { radiators: [{ type: String(t + 1), height: String(C.HEIGHTS[h]), sections: '1' }], other: '0', proposed: '' };
    if (!CHART[h][t]) {
      assert.equal(failure(input),
        'Radiator 1: the chart has no square feet for a ' + C.TYPE_NAMES[t].toLowerCase() + ' radiator at '
        + C.HEIGHTS[h] + ' in; choose another height or enter its EDR as other radiation.', 'blank cell ' + h + '/' + t);
      assert.equal(fieldOf(input), 'rad-height-0');
      continue;
    }
    filledCells += 1;
    const result = run(input);
    assert.equal(result.items[0].perSection, CHART_TEXT[h][t], 'printed fraction for ' + h + '/' + t);
    assert.ok(Math.abs(result.totalEdr - CHART[h][t] / 12) < 1e-12);
    assert.ok(Math.abs(result.totalBtu - CHART[h][t] * 20) < 1e-6);
    for (let sections = 1; sections <= 100; sections += 1) {
      const sweep = run({ radiators: [{ type: String(t + 1), height: String(C.HEIGHTS[h]), sections: String(sections) }], other: '0', proposed: '' });
      assert.ok(Math.abs(sweep.totalEdr - CHART[h][t] * sections / 12) < 1e-9, 'EDR ' + h + '/' + t + ' x ' + sections);
      assert.ok(Math.abs(sweep.totalBtu - CHART[h][t] * sections * 20) < 1e-6, 'Btu ' + h + '/' + t + ' x ' + sections);
    }
  }
}
assert.equal(filledCells, 27, 'twenty-seven published chart cells');

// ---- Seeded trials against the independent model in this file.
const seeded = (() => {
  let state = 202612221350;
  return () => {
    state = (state * 1664525 + 1013904223) % 4294967296;
    return state / 4294967296;
  };
})();
const validCells = [];
for (let h = 0; h < C.HEIGHTS.length; h += 1) {
  for (let t = 0; t < C.TYPE_NAMES.length; t += 1) {
    if (CHART[h][t]) validCells.push({ h, t });
  }
}
let accepted = 0;
let refuseBlank = 0;
for (let trial = 0; trial < 400 && accepted < 300; trial += 1) {
  const rowCount = 1 + Math.floor(seeded() * 6);
  const radiators = [];
  let blankRow = -1;
  for (let i = 0; i < rowCount; i += 1) {
    const cell = validCells[Math.floor(seeded() * validCells.length)];
    const row = {
      type: String(cell.t + 1),
      height: String(C.HEIGHTS[cell.h]),
      sections: String(1 + Math.floor(seeded() * 100))
    };
    if (blankRow === -1 && seeded() < 0.05) {
      // A deliberately blank cell: 13 in one column has no chart value.
      row.type = '1';
      row.height = '13';
      blankRow = i;
    }
    radiators.push(row);
  }
  const other = seeded() < 0.4 ? String(Math.round(seeded() * 3000) / 10) : '0';
  const proposed = seeded() < 0.5 ? String(Math.round((1 + seeded() * 400) * 10) / 10) : '';
  const input = { radiators, other, proposed };
  if (blankRow > -1) {
    const message = failure(input);
    assert.equal(message, 'Radiator ' + (blankRow + 1) + ': the chart has no square feet for a one column radiator at 13 in; choose another height or enter its EDR as other radiation.');
    assert.equal(fieldOf(input), 'rad-height-' + blankRow);
    refuseBlank += 1;
    continue;
  }
  accepted += 1;
  const result = run(input);
  const want = model(input);
  assert.equal(result.big, want.big, 'headline');
  assert.equal(result.sub, want.sub, 'sub');
  assert.deepEqual(result.rows, want.rows, 'summary rows');
  assert.deepEqual(result.items, want.items, 'radiator rows');
  assert.equal(result.warning, want.warning, 'warning');
  assert.deepEqual(result.proposed, want.proposed, 'proposed object');
  assert.ok(Math.abs(result.totalEdr - want.totalEdr) < 1e-9);
  assert.ok(Math.abs(result.totalBtu - want.totalBtu) < 1e-6);
  assert.ok(Math.abs(result.grossBtu - want.grossBtu) < 1e-6);
  assert.ok(Math.abs(result.steamRate - want.steamRate) < 1e-9);
  assert.ok(Math.abs(result.bhp - want.bhp) < 1e-12);
}
assert.equal(accepted, 300, '300 accepted seeded trials');
assert.ok(refuseBlank > 0, 'the sweep also met blank-cell refusals');

// ---- Validation and the field ids an operator sees marked.
assert.equal(failure(base), null);
assert.equal(failure({ radiators: [{ type: '3', height: '22', sections: '' }], other: '0', proposed: '' }),
  'Enter the section count for radiator 1.');
assert.equal(fieldOf({ radiators: [{ type: '3', height: '22', sections: '' }], other: '0', proposed: '' }), 'rad-sections-0');
assert.equal(failure({ radiators: [{ type: '3', height: '22', sections: '1.5' }], other: '0', proposed: '' }),
  'Enter the section count as a whole number for radiator 1.');
assert.equal(failure({ radiators: [{ type: '3', height: '22', sections: 'abc' }], other: '0', proposed: '' }),
  'Enter the section count as a whole number for radiator 1.');
assert.equal(failure({ radiators: [{ type: '3', height: '22', sections: '0' }], other: '0', proposed: '' }),
  'The section count must be between 1 and 100 for radiator 1.');
assert.equal(failure({ radiators: [{ type: '3', height: '22', sections: '101' }], other: '0', proposed: '' }),
  'The section count must be between 1 and 100 for radiator 1.');
assert.equal(failure({ radiators: [{ type: '6', height: '22', sections: '3' }], other: '0', proposed: '' }),
  'Select the column type for radiator 1.');
assert.equal(fieldOf({ radiators: [{ type: '6', height: '22', sections: '3' }], other: '0', proposed: '' }), 'rad-type-0');
assert.equal(failure({ radiators: [{ type: '3', height: '24', sections: '3' }], other: '0', proposed: '' }),
  'Select the radiator height for radiator 1.');
assert.equal(fieldOf({ radiators: [{ type: '3', height: '24', sections: '3' }], other: '0', proposed: '' }), 'rad-height-0');
assert.equal(failure(spec({ other: '-1' })), 'The other connected radiation must be between 0 and 50,000 square feet.');
assert.equal(fieldOf(spec({ other: '-1' })), 'other');
assert.equal(failure(spec({ other: 'abc' })), 'Enter a number for the other radiation.');
assert.equal(failure(spec({ other: '50000.1' })), 'The other connected radiation must be between 0 and 50,000 square feet.');
assert.equal(failure(spec({ proposed: '0' })), 'The proposed net rating must be between 1 and 50,000 square feet.');
assert.equal(fieldOf(spec({ proposed: '0' })), 'proposed');
assert.equal(failure(spec({ proposed: '50000.1' })), 'The proposed net rating must be between 1 and 50,000 square feet.');
assert.equal(failure(spec({ proposed: 'abc' })), 'Enter a number for the proposed net rating.');
assert.equal(failure({ radiators: Array.from({ length: 31 }, () => ({ type: '3', height: '22', sections: '3' })), other: '0', proposed: '' }),
  'Up to 30 radiators can be listed.');
assert.equal(failure({ radiators: [{ type: '3', height: '22', sections: '3' }, { type: '1', height: '13', sections: '1' }], other: '0', proposed: '' }),
  'Radiator 2: the chart has no square feet for a one column radiator at 13 in; choose another height or enter its EDR as other radiation.');
assert.equal(fieldOf({ radiators: [{ type: '3', height: '22', sections: '3' }, { type: '1', height: '13', sections: '1' }], other: '0', proposed: '' }), 'rad-height-1');

// ---- The catalog record.
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record exists');
assert.equal(record.name, 'Steam Boiler Sizing Calculator');
assert.equal(record.category, 'Home Systems');
assert.equal(record.subcategory, 'Estimation & calculation');
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.equal(record.reviewedAt, null);
assert.equal(record.listed, true);
assert.ok(record.method.length > 700, 'method paragraph describes the model');
assert.match(record.method, /net I=B=R/);
assert.match(record.method, /240 x EDR/);
assert.match(record.method, /1\.33/);
assert.equal(record.sources.length, 3);
for (const source of record.sources) {
  assert.ok(/^https:\/\//.test(source.url), 'source URL is https');
  assert.ok(source.title.length > 60, 'source title is specific');
}
assert.ok(record.sources.some((source) => /U\.S\. Boiler Company/.test(source.title)), 'the radiator chart is cited');
assert.ok(record.sources.some((source) => /HeatingHelp/.test(source.title)), 'the EDR and 1.33 convention is cited');
assert.ok(record.sources.some((source) => /Roth Pump/.test(source.title)), 'boiler horsepower is cited');
assert.equal(record.testCases.length, 35);
assert.equal(record.testCases.filter((test) => test.kind === 'golden').length, 10);
assert.equal(record.testCases.filter((test) => test.kind === 'boundary').length, 10);
assert.equal(record.testCases.filter((test) => test.kind === 'validation').length, 15);
assert.equal(record.testCases.filter((test) => 'expectedError' in test.expected).length, 18);
assert.equal(new Set(record.tags).size, record.tags.length, 'tags are unique');
assert.equal(new Set(record.aliases).size, record.aliases.length, 'aliases are unique');
for (const tag of record.tags) assert.equal(tag, tag.toLowerCase(), 'tags are lowercase');
for (const tag of ['home-systems', 'hvac', 'steam-boiler', 'radiator', 'edr', 'pickup-factor']) {
  assert.ok(record.tags.includes(tag), 'tag present: ' + tag);
}

// ---- Catalog-wide uniqueness and the growth pins.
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
const capability = /steam boiler|steam radiator|equivalent direct radiation|\bedr\b|boiler horsepower|pickup factor/i;
for (const tool of catalog.tools) {
  if (tool.slug === slug) continue;
  const haystack = [tool.slug, tool.name, tool.description, tool.method || '', tool.guidance || '']
    .concat(tool.aliases || [], tool.tags || [], (tool.sources || []).map((source) => source.title))
    .join(' ');
  assert.ok(!capability.test(haystack), 'no duplicate capability: ' + tool.slug);
}
assert.equal(catalog.tools.length, 3164, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2902, 'public total');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Home Systems').length, 84, 'Home Systems count');

// ---- Replay every catalog case.
const KEYS = ['big', 'sub', 'rows', 'items', 'warning', 'proposed'];
let replayed = 0;
for (const testCase of record.testCases) {
  if ('expectedError' in testCase.expected) {
    assert.equal(failure(testCase.input), testCase.expected.expectedError, testCase.name);
    assert.equal(fieldOf(testCase.input), testCase.expected.expectedField, testCase.name + ': field');
    replayed += 1;
    continue;
  }
  const result = run(testCase.input);
  for (const [key, want] of Object.entries(testCase.expected)) {
    assert.ok(KEYS.includes(key), 'known expected key: ' + key);
    assert.equal(JSON.stringify(result[key]), JSON.stringify(want), testCase.name + ': ' + key);
  }
  replayed += 1;
}
assert.equal(replayed, record.testCases.length);

// ---- Page contract: shared assets, labelled controls, no storage or network.
const markupIds = new Set([...html.matchAll(/\sid="([^"]+)"/g)].map((match) => match[1]));
assert.equal(markupIds.size, [...html.matchAll(/\sid="([^"]+)"/g)].length, 'no duplicate static ids');
const requestedIds = [...html.matchAll(/getElementById\("([^"]+)"\)/g)].map((match) => match[1]);
assert.ok(requestedIds.length >= 8, 'the page looks up its panels and rows');
for (const id of requestedIds) {
  assert.ok(markupIds.has(id) || /^rad-(type|height|remove)-\d+$/.test(id), 'script looks up a missing element id: ' + id);
}
for (const id of ['radiator-rows', 'add-radiator', 'reset', 'other', 'proposed', 'steam-boiler-form', 'err', 'big', 'sub', 'rows', 'warn', 'detail', 'detail-rows', 'help']) {
  assert.ok(markupIds.has(id), 'static element exists: ' + id);
}
assert.ok(/<label for="other">Other connected radiation \(sq ft EDR\)<\/label>/.test(html), 'the other radiation label is visible');
assert.ok(/<label for="proposed">Proposed boiler net rating \(sq ft\)<\/label>/.test(html), 'the proposed rating label is visible');
assert.ok(/<form id="steam-boiler-form" novalidate>/.test(html), 'the controls sit in a form');
assert.ok(/<button type="submit">Size the boiler<\/button>/.test(html), 'a submit button runs the calculation');
assert.ok(/<button type="button" id="add-radiator">Add radiator<\/button>/.test(html), 'the row editor can add a radiator');
assert.ok(/<button type="button" class="secondary" id="reset">Reset example<\/button>/.test(html), 'the example can be reset');
assert.ok(/aria-describedby="help"/.test(html), 'the optional fields explain their ranges');
assert.ok(/aria-live="polite"/.test(html), 'results are announced');
assert.ok(/role="alert"/.test(html), 'errors are announced');
assert.ok(/role="group"/.test(html) && /aria-label/.test(html), 'radiator rows are grouped for assistive tech');
assert.ok(/\/assets\/style\.css/.test(html), 'shared stylesheet');
assert.ok(/\/assets\/theme-init\.js/.test(html) && /\/assets\/app\.js/.test(html), 'shared scripts');
assert.ok(/<main>/.test(html) && /<h1>/.test(html), 'landmark and heading');
assert.ok(/min-height:44px/.test(html), 'controls keep a touch-sized target');
assert.ok(/focus-visible/.test(html), 'keyboard focus is visible');
assert.ok(/setAttribute\("aria-invalid"/.test(html), 'invalid input is marked');
assert.ok(/\[hidden\]\{display:none!important\}/.test(html), 'hidden panels are really removed');
assert.ok(/<p class="warn" id="warn" hidden><\/p>/.test(html), 'the warning starts hidden');
assert.ok(/addEventListener\("submit"/.test(html), 'the form submit is handled');
assert.ok(/addEventListener\("input"/.test(html) && /addEventListener\("change"/.test(html), 'edits re-render');
assert.ok(/label\.setAttribute\("for", control\.id\)/.test(html), 'dynamic controls get real labels');
assert.ok(/key\.textContent = row\[0\]/.test(html), 'labels are written as text, not markup');
assert.ok(!/innerHTML/.test(html), 'no markup is assembled from values');
assert.ok(!/fetch\s*\(|XMLHttpRequest|localStorage|sessionStorage|indexedDB|sendBeacon|new Function|eval\s*\(/.test(html),
  'no network, storage or dynamic evaluation');
assert.ok(!/https?:\/\//.test(html), 'no external URLs');
assert.ok(!/<img\b|<iframe\b|@import/.test(html), 'no foreign assets');
assert.ok(!/class="back"|&larr;/.test(html), 'the shell owns the back link');
assert.ok(!/[^\x00-\x7F]/.test(html), 'the page source stays ASCII');

console.log('steam boiler sizing: 27 chart cells, every section count 1-100, 300 accepted seeded trials, 35 catalog cases and the page contract pass');
