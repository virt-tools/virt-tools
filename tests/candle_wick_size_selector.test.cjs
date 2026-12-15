/* Candle wick size selector: the transcribed chart table, band resolution, the
   dye step-up, catalog replay and the page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'candle-wick-size-selector';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* candle-wick-core:start */';
const endMarker = '/* candle-wick-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(core), 'the core stays free of DOM access');
const C = vm.runInThisContext('(function(){\n' + core + '\nreturn CandleWick;\n})')();

const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record exists');
const plain = (value) => JSON.parse(JSON.stringify(value));
const pick = (input) => plain(C.select(input));
const failure = (input) => {
  try { C.select(input); } catch (error) { return error.message; }
  return null;
};

// ---------- An independent transcription of the published chart.
// wax -> band -> "pick/count" plus "|runner/count" where the chart lists one.
const TABLE = {
  'cs-coconut-apricot': {
    xs: 'AL 100/1', s: 'AL 140/1', m: 'LX 16/1', l: 'LX 18/1',
    xl: 'AL 110/2', xxl: 'AL 110/2|AL 100/3', multi: 'AL 100/3'
  },
  'simply-soy': {
    xs: 'CD 4/1|LX 10/1', s: 'CD 8/1|LX 14/1', m: 'CD 12/1|LX 20/1', l: 'CD 20/1|LX 26/1',
    xl: 'LX 12/2|CD 26/1', xxl: 'LX 20/2|CD 14/2', multi: 'LX 12/3|CD 6/3'
  },
  'gb-464': {
    xs: 'CD 4/1|ECO 4/1', s: 'CD 8/1|ECO 8/1', m: 'CD 12/1|ECO 10/1', l: 'CD 18/1|ECO 14/1',
    xl: 'CD 22/1|ECO 16/1', xxl: 'CD 26/1|ECO 10/2', multi: 'CD 6/3|ECO 10/2'
  },
  'gb-444': {
    xs: 'CD 4/1|ECO 4/1', s: 'CD 10/1|ECO 10/1', m: 'CD 14/1|ECO 12/1', l: 'CD 20/1|ECO 14/1',
    xl: 'CD 24/1|ECO 16/1', xxl: 'CD 26/1|ECO 10/2', multi: 'CD 6/3|ECO 10/2'
  },
  'gb-415': {
    xs: 'CD 4/1|ECO 4/1', s: 'CD 10/1|ECO 10/1', m: 'CD 14/1|ECO 12/1', l: 'CD 20/1|ECO 14/1',
    xl: 'CD 24/1|ECO 16/1', xxl: 'CD 26/1|ECO 10/2', multi: 'CD 6/3|ECO 10/2'
  },
  'gb-454': {
    xs: 'CD 6/1|LX 12/1', s: 'ECO 12/1|LX 20/1', m: 'CD 18/1|LX 24/1', l: 'LX 12/2|CD 22/1',
    xl: 'CD 6/2|LX 14/2', xxl: 'CD 8/2|LX 16/2', multi: 'CD 6/3|LX 14/3'
  },
  'ecosoya-cb-advanced': {
    xs: 'LX 14/1|ECO 2/1', s: 'LX 16/1|ECO 4/1', m: 'LX 20/1|ECO 8/1', l: 'LX 22/1|ECO 12/1',
    xl: 'LX 26/1|ECO 14/1', xxl: 'LX 18/2|ECO 8/2', multi: 'LX 18/2|ECO 8/2'
  },
  'igi-4630': {
    xs: 'LX 12/1', s: 'LX 14/1', m: 'LX 18/1', l: 'LX 22/1',
    xl: 'LX 24/1', xxl: 'LX 26/1', multi: 'LX 14/3'
  },
  'igi-4627': {
    xs: 'LX 14/1', s: 'LX 16/1', m: 'LX 18/1', l: 'LX 20/1',
    xl: 'LX 24/1', xxl: 'LX 26/1', multi: 'LX 16/3'
  },
  'igi-6006': {
    xs: 'ECO 1/1', s: 'ECO 2/1', m: 'ECO 4/1', l: 'ECO 8/1',
    xl: 'ECO 10/1', xxl: 'ECO 2/2', multi: 'CD 4/3'
  },
  'igi-6046': {
    xs: 'CD 3/1', s: 'CD 4/1', m: 'CD 8/1', l: 'CD 12/1',
    xl: 'CD 18/1', xxl: 'CD 6/2', multi: 'CD 4/3'
  },
  'bw-910': {
    xs: 'LX 12/1|CD 3/1', s: 'LX 14/1|CD 4/1', m: 'LX 16/1|CD 6/1', l: 'LX 20/1|CD 8/1',
    xl: 'LX 14/2|CD 3/2', xxl: 'LX 18/2|CD 4/2', multi: 'CD 3/3'
  }
};

assert.equal(C.CHARTS.length, 12, 'twelve container waxes');
assert.equal(C.CHARTS.length, Object.keys(TABLE).length, 'every wax in the table is shipped');
assert.equal(C.BANDS.length, 7, 'seven diameter bands');
for (const chart of C.CHARTS) {
  const expected = TABLE[chart.id];
  assert.ok(expected, 'transcribed row for ' + chart.id);
  assert.equal(Object.keys(chart.rows).length, 7, chart.id + ' has seven band rows');
  for (const band of C.BANDS) {
    const row = chart.rows[band.key];
    assert.ok(row, chart.id + ' has a ' + band.key + ' row');
    const actual = row.p + '/' + row.n + (row.r ? '|' + row.r + '/' + row.rn : '');
    assert.equal(actual, expected[band.key], chart.id + ' ' + band.key);
  }
  assert.ok(chart.name.length > 8, chart.id + ' has a name');
  assert.ok(chart.group.length > 8, chart.id + ' has a group');
}

// ---------- Bands, sizes and counts.
assert.equal(C.bandFor(1.75).key, 'xs', 'the smallest covered diameter');
assert.equal(C.bandFor(2.19).key, 'xs', 'the top of the extra-small band');
assert.equal(C.bandFor(2.195).key, 's', 'a diameter in the gap rounds up to the next band');
assert.equal(C.bandFor(2.2).key, 's', 'the bottom of the small band');
assert.equal(C.bandFor(3.8).key, 'xxl', '3.8 in uses the 2X large row');
assert.equal(C.bandFor(4.2).key, 'xxl', 'the top of the 2X large row');
assert.equal(C.bandFor(4.21).key, 'multi', 'past 4.2 in the multi-wick row takes over');
assert.equal(C.bandFor(4.5).key, 'multi', 'the widest covered diameter');
assert.equal(C.nextPick('CD 8'), 'CD 10', 'CD steps by two');
assert.equal(C.nextPick('ECO 2'), 'ECO 4', 'ECO skips from 2 to 4');
assert.equal(C.nextPick('AL 100'), 'AL 110', 'the AL series order');
assert.equal(C.nextPick('LX 26'), 'LX 28', 'LX has a 28');
assert.equal(C.nextPick('CD 28'), null, 'CD 28 is the largest');
assert.equal(C.modeFor(1), 'single wick', 'one wick');
assert.equal(C.modeFor(2), 'double wick', 'two wicks');
assert.equal(C.modeFor(3), 'triple wick', 'three wicks');

// ---------- A single-wick pick.
const medium = pick({wax: 'gb-464', diameter: '2.5', dyed: 'no'});
assert.equal(medium.waxId, 'gb-464', 'the wax id');
assert.equal(medium.waxName, 'Golden Brands 464 Soy Wax', 'the wax name');
assert.equal(medium.diameter, 2.5, 'the diameter');
assert.equal(medium.bandKey, 's', 'the band');
assert.equal(medium.bandRange, '2.2-2.69 in', 'the band range');
assert.equal(medium.pick, 'CD 8', 'the pick');
assert.equal(medium.series, 'CD', 'the series');
assert.equal(medium.size, 8, 'the size');
assert.equal(medium.count, 1, 'one wick');
assert.equal(medium.mode, 'single wick', 'the mode');
assert.equal(medium.runner, 'ECO 8', 'the runner-up');
assert.equal(medium.runnerCount, 1, 'the runner-up count');
assert.equal(medium.bumped, false, 'not bumped');
assert.equal(medium.dyed, false, 'undyed');
assert.equal(medium.headline, 'CD 8', 'the headline');
assert.match(medium.subline, /single wick in a 2\.2-2\.69 in container/, 'the subline');
assert.equal(medium.notes.length, 0, 'no notes for an ordinary jar');

// ---------- Multi-wick sizes keep their count.
const double = pick({wax: 'simply-soy', diameter: '3.6', dyed: 'no'});
assert.equal(double.pick, 'LX 12', 'the double-wick pick');
assert.equal(double.count, 2, 'two wicks');
assert.equal(double.mode, 'double wick', 'the double mode');
assert.equal(double.runner, 'CD 26', 'the single-wick runner-up');
assert.equal(double.runnerCount, 1, 'the runner-up count stays one');
assert.ok(double.notes.some((note) => /single wick above 3\.5 in/.test(note)) === false,
  'a double-wick pick does not get the single-wick note');

const triple = pick({wax: 'cs-coconut-apricot', diameter: '4.4', dyed: 'no'});
assert.equal(triple.pick, 'AL 100', 'the triple-wick pick');
assert.equal(triple.count, 3, 'three wicks');
assert.equal(triple.runner, null, 'no runner-up in that row');
assert.equal(triple.runnerCount, 0, 'no runner-up count');
assert.ok(triple.notes.some((note) => /Three wicks need even spacing/.test(note)), 'the multi-wick note');

// ---------- Dye steps each wick up one size in its own series.
const dyedMedium = pick({wax: 'gb-464', diameter: '2.5', dyed: 'yes'});
assert.equal(dyedMedium.pick, 'CD 10', 'the dyed pick is one CD size up');
assert.equal(dyedMedium.runner, 'ECO 10', 'the runner-up also steps up in ECO');
assert.equal(dyedMedium.bumped, true, 'bumped');
assert.ok(dyedMedium.notes.some((note) => /one step up for dye/.test(note)), 'the dye note');
assert.equal(pick({wax: 'gb-464', diameter: '2.5', dyed: 'no'}).pick, 'CD 8', 'undyed stays put');

// A pick already at the top of its series cannot step up, and an AL pick is kept.
const alTop = pick({wax: 'cs-coconut-apricot', diameter: '2.5', dyed: 'yes'});
assert.equal(alTop.pick, 'AL 140', 'AL 140 is the largest AL size');
assert.equal(alTop.bumped, false, 'not bumped at the top of the series');
assert.match(alTop.notes.join(' '), /already the largest AL size/, 'the AL note');

// A runner-up at the top of its series stays put while the pick still steps up.
const runnerTop = pick({wax: 'gb-464', diameter: '3.5', dyed: 'yes'});
assert.equal(runnerTop.pick, 'CD 24', 'CD 22 steps up to CD 24');
assert.equal(runnerTop.runner, 'ECO 16', 'ECO 16 is already the largest ECO size');
assert.equal(runnerTop.bumped, true, 'the pick still steps up');

// ---------- Edge and wide-jar notes.
const edgeLow = pick({wax: 'igi-6006', diameter: '1.75', dyed: 'no'});
assert.ok(edgeLow.notes.some((note) => /sits on the edge/.test(note)), 'the low edge is noted');
const edgeHigh = pick({wax: 'igi-6006', diameter: '2.19', dyed: 'no'});
assert.ok(edgeHigh.notes.some((note) => /sits on the edge/.test(note)), 'the high edge is noted');
const inside = pick({wax: 'igi-6006', diameter: '2.4', dyed: 'no'});
assert.equal(inside.notes.length, 0, 'a diameter inside the band has no edge note');

const wideSingle = pick({wax: 'gb-464', diameter: '3.6', dyed: 'no'});
assert.equal(wideSingle.count, 1, 'CD 22 is a single-wick pick');
assert.ok(wideSingle.notes.some((note) => /single wick above 3\.5 in/.test(note)), 'the wide single-wick note');

// The shipped example reproduces the documented result.
assert.equal(html.includes('els.diameter.value = "3";'), true, 'the example sets 3 in');

// ---------- Refusals.
assert.equal(failure({wax: '', diameter: '3', dyed: 'no'}), 'Choose a container wax from the list.');
assert.equal(failure({wax: 'beeswax', diameter: '3', dyed: 'no'}), 'Choose a container wax from the list.');
assert.equal(failure({wax: 'gb-464', diameter: '', dyed: 'no'}), "Enter the jar's inside diameter in inches.");
assert.equal(failure({wax: 'gb-464', diameter: 'two', dyed: 'no'}),
  'The inside diameter must be a number in inches, such as 3.15.');
assert.equal(failure({wax: 'gb-464', diameter: '3 in', dyed: 'no'}),
  'The inside diameter must be a number in inches, such as 3.15.');
assert.equal(failure({wax: 'gb-464', diameter: '3,5', dyed: 'no'}),
  'The inside diameter must be a number in inches, such as 3.15.');
assert.equal(failure({wax: 'gb-464', diameter: '-3', dyed: 'no'}),
  'The inside diameter must be a number in inches, such as 3.15.');
assert.equal(failure({wax: 'gb-464', diameter: '0', dyed: 'no'}),
  'The chart covers inside diameters from 1.75 to 4.5 inches; 0 in is below that range.');
assert.equal(failure({wax: 'gb-464', diameter: '1.7', dyed: 'no'}),
  'The chart covers inside diameters from 1.75 to 4.5 inches; 1.7 in is below that range.');
assert.equal(failure({wax: 'gb-464', diameter: '4.6', dyed: 'no'}),
  'The chart covers inside diameters from 1.75 to 4.5 inches; 4.6 in is above that range.');

// ---------- Catalog replay.
const counts = {golden: 0, boundary: 0, validation: 0};
for (const testCase of record.testCases) {
  counts[testCase.kind] += 1;
  if (testCase.kind === 'validation') {
    assert.equal(failure(testCase.input), testCase.expected.error, testCase.name + ': refusal text');
    continue;
  }
  const result = pick(testCase.input);
  for (const [key, expected] of Object.entries(testCase.expected)) {
    assert.equal(result[key], expected, testCase.name + ': ' + key);
  }
}
assert.ok(counts.golden >= 5, 'at least five golden cases');
assert.ok(counts.boundary >= 5, 'at least five boundary cases');
assert.ok(counts.validation >= 10, 'at least ten validation cases');

// ---------- Metadata and page contract.
assert.equal(record.name, 'Candle Wick Size Selector', 'name');
assert.equal(record.category, 'Crafts & Hobbies', 'category');
assert.equal(record.listed, true, 'listed');
assert.equal(record.risk, 'low', 'risk');
assert.equal(record.maturity, 'draft', 'maturity');
assert.equal(record.reviewedAt, null, 'unreviewed');
assert.ok(record.sources.length >= 1 && record.sources.length <= 2, 'one or two citations');
assert.match(record.sources[0].url, /^https:\/\/www\.candlescience\.com\//, 'the supplier chart is cited');
assert.ok(record.method.length > 600, 'method text');
assert.ok(record.guidance.length <= 500, 'guidance stays short enough to render above the form');
assert.ok(record.description.length > 150, 'description');
assert.equal(record.aliases.length, new Set(record.aliases.map((alias) => alias.toLowerCase())).size,
  'aliases are distinct');
for (const tag of ['crafts-hobbies', 'candle', 'candle-making']) {
  assert.ok(record.tags.includes(tag), 'tag: ' + tag);
}
assert.equal(html.includes('id="wick-form"'), true, 'the form has an id');
assert.equal(/<button(?![^>]*\btype=)/.test(html), false, 'every button carries a type');
const ids = [...html.matchAll(/\sid="([^"]+)"/g)].map((match) => match[1]);
assert.equal(new Set(ids).size, ids.length, 'ids are unique');
assert.ok(!/https?:\/\/(?!www\.w3\.org\/2000\/svg)/.test(html), 'no off-site URLs in the page');
assert.ok(html.includes('novalidate'), 'the form is novalidate');
for (const field of ['wax', 'diameter', 'dyed']) {
  assert.ok(new RegExp('<label[^>]*for="' + field + '"').test(html), field + ' is labelled');
}
assert.ok(html.includes('aria-live="polite"'), 'results are announced');
assert.ok(html.includes('role="alert"'), 'errors are announced');
assert.ok(html.includes('min-height:44px'), 'the buttons keep a 44 px target');
assert.ok(html.includes('id="example"'), 'the example button exists');
assert.ok(!/fetch\(|XMLHttpRequest|form\.action/.test(html), 'the page never sends anything');

// Growth pins for this cycle.
assert.equal(catalog.tools.length, 2992, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2730, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Crafts & Hobbies').length, 76,
  'Crafts & Hobbies count');

console.log(`${slug}: ${record.testCases.length} catalog cases, 84 chart rows, band resolution, `
  + 'the dye step-up, the table transcription and the page contract ok');
