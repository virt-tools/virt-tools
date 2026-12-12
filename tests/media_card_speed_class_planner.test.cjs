/* Media card speed class planner: the fixture is solved in Python from the SD
   Association's class definitions (C2/C4/C6/C10 = 2/4/6/10 MB/s, U1/U3 = 10/30,
   V6/V10/V30/V60/V90 = 6/10/30/60/90, E150/E300/E450/E600 = 150/300/450/600) and
   the payload -> overhead -> margin chain. The suite replays it, proves the
   scaling and class-selection identities, pins the page contract and the catalog
   record, and keeps the catalog totals and the Video count honest. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'media-card-speed-class-planner';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* mcsc:start */';
const endMarker = '/* mcsc:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const coreSource = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(coreSource), 'the core stays free of DOM access');
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(coreSource + '\nmodule.exports = MediaCardCore;', sandbox);
const C = sandbox.module.exports;

const fixture = JSON.parse(fs.readFileSync(path.join(root, 'tests/fixtures/media_card_speed_class_vectors.json'), 'utf8'));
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
    const value = expected[key];
    if (typeof value === 'number') {
      near(actual[key], value, label + ' ' + key);
    } else if (value !== null && typeof value === 'object') {
      // The core runs in a separate vm realm, so compare plain JSON copies.
      assert.deepEqual(JSON.parse(JSON.stringify(actual[key])), value, label + ' ' + key);
    } else {
      assert.deepEqual(actual[key], value, label + ' ' + key);
    }
  }
};

// ---- The constants the page models and the ranges it accepts.
assert.equal(JSON.stringify(C.LIMITS), JSON.stringify({
  bitrate: [0.1, 20000], streams: [1, 8], overhead: [0, 100], margin: [0, 200],
}));
assert.equal(JSON.stringify(C.CLASSES), JSON.stringify([
  { id: 'c2', family: 'Speed Class', symbol: 'C2', mbps: 2 },
  { id: 'c4', family: 'Speed Class', symbol: 'C4', mbps: 4 },
  { id: 'c6', family: 'Speed Class', symbol: 'C6', mbps: 6 },
  { id: 'c10', family: 'Speed Class', symbol: 'C10', mbps: 10 },
  { id: 'u1', family: 'UHS Speed Class', symbol: 'U1', mbps: 10 },
  { id: 'u3', family: 'UHS Speed Class', symbol: 'U3', mbps: 30 },
  { id: 'v6', family: 'Video Speed Class', symbol: 'V6', mbps: 6 },
  { id: 'v10', family: 'Video Speed Class', symbol: 'V10', mbps: 10 },
  { id: 'v30', family: 'Video Speed Class', symbol: 'V30', mbps: 30 },
  { id: 'v60', family: 'Video Speed Class', symbol: 'V60', mbps: 60 },
  { id: 'v90', family: 'Video Speed Class', symbol: 'V90', mbps: 90 },
  { id: 'e150', family: 'SD Express Speed Class', symbol: 'E150', mbps: 150 },
  { id: 'e300', family: 'SD Express Speed Class', symbol: 'E300', mbps: 300 },
  { id: 'e450', family: 'SD Express Speed Class', symbol: 'E450', mbps: 450 },
  { id: 'e600', family: 'SD Express Speed Class', symbol: 'E600', mbps: 600 },
]));
assert.equal(JSON.stringify(C.VIDEO), JSON.stringify(['v6', 'v10', 'v30', 'v60', 'v90']));

// ---- The fixture: golden, boundary and validation cases from the reference.
for (const item of fixture.cases) {
  if (item.expectedError) {
    assert.equal(failure(item.input), item.expectedError, '[' + item.name + '] expected "' + item.expectedError + '"');
  } else {
    compare(run(item.input), item.expected, '[' + item.name + ']');
  }
}
assert.equal(fixture.cases.filter((item) => item.kind === 'golden').length, 15, 'fifteen golden cases');
assert.equal(fixture.cases.filter((item) => item.kind === 'boundary').length, 6, 'six boundary cases');
assert.equal(fixture.cases.filter((item) => item.kind === 'validation').length, 12, 'twelve validation cases');

// ---- The bitrate chain: payload, overhead and margin in that order.
const base = run({ bitrate: '400', streams: '1', overhead: '10', margin: '20', card: 'none' });
near(base.payloadMBps, 50, '400 Mbps is 50 MB/s of payload');
near(base.withOverheadMBps, 55, '10% overhead makes it 55 MB/s');
near(base.requiredMBps, 66, 'a 20% margin asks for 66 MB/s');
assert.equal(base.recommended.symbol, 'V90', '66 MB/s needs V90');
near(base.headroomPct, 90 / 66 * 100 - 100, 'the headroom at V90 is class over requirement');
near(base.requiredMBps, base.bitrate * base.streams / 8 * 1.1 * 1.2, 'the chain multiplies in order');

const doubledBitrate = run({ bitrate: '800', streams: '1', overhead: '10', margin: '20', card: 'none' });
near(doubledBitrate.requiredMBps, base.requiredMBps * 2, 'twice the bitrate doubles the requirement', 1e-12);
const doubledStreams = run({ bitrate: '400', streams: '2', overhead: '10', margin: '20', card: 'none' });
near(doubledStreams.requiredMBps, base.requiredMBps * 2, 'a second stream doubles the requirement', 1e-12);
const noOverhead = run({ bitrate: '400', streams: '1', overhead: '0', margin: '20', card: 'none' });
near(noOverhead.requiredMBps, 60, 'without overhead the margin applies to 50 MB/s');
const noMargin = run({ bitrate: '400', streams: '1', overhead: '10', margin: '0', card: 'none' });
near(noMargin.requiredMBps, 55, 'without a margin the overhead stands alone');

// ---- Class selection is the smallest Video Speed Class that covers the job,
// and the optional card verdict agrees with the class ratings.
const classEdges = [
  ['48', 'V6'], ['80', 'V10'], ['240', 'V30'], ['480', 'V60'], ['720', 'V90'],
];
for (const [bitrate, symbol] of classEdges) {
  const result = run({ bitrate, streams: '1', overhead: '0', margin: '0', card: 'none' });
  assert.equal(result.recommended.symbol, symbol, bitrate + ' Mbps sits on ' + symbol);
  near(result.headroomPct, 0, bitrate + ' Mbps has no headroom at ' + symbol, 1e-9);
}
const belowV6 = run({ bitrate: '8', streams: '1', overhead: '0', margin: '0', card: 'none' });
assert.equal(belowV6.recommended.symbol, 'V6', 'a tiny job still recommends the V6 floor');
const pastV90 = run({ bitrate: '800', streams: '1', overhead: '0', margin: '0', card: 'none' });
assert.equal(pastV90.recommended, null, '100 MB/s has no Video Speed Class');
assert.equal(pastV90.headroomPct, null, 'no headroom is reported without a class');

const slowCard = run({ bitrate: '240', streams: '1', overhead: '0', margin: '0', card: 'v10' });
assert.equal(slowCard.cardCovers, false, 'V10 does not reach 30 MB/s');
near(slowCard.cardHeadroomPct, 10 / 30 * 100 - 100, 'the shortfall is negative headroom');
const fastCard = run({ bitrate: '240', streams: '1', overhead: '0', margin: '0', card: 'u3' });
assert.equal(fastCard.cardCovers, true, 'U3 covers 30 MB/s');
near(fastCard.cardHeadroomPct, 0, 'U3 exactly meets it');
const noCard = run({ bitrate: '240', streams: '1', overhead: '0', margin: '0', card: 'none' });
assert.equal(noCard.card, null, 'no card is reported when none is chosen');
assert.equal(noCard.cardCovers, null, 'no verdict without a card');
assert.equal(noCard.cardHeadroomPct, null, 'no headroom without a card');

// ---- The covered map tracks every class against the requirement.
assert.equal(base.covered.v60, false, 'V60 misses 66 MB/s');
assert.equal(base.covered.v90, true, 'V90 covers 66 MB/s');
assert.equal(base.covered.e150, true, 'E150 covers 66 MB/s');
assert.equal(base.covered.c10, false, 'C10 misses 66 MB/s');
const huge = run({ bitrate: '6000', streams: '1', overhead: '0', margin: '0', card: 'none' });
assert.equal(huge.requiredMBps, 750, '6 Gbps is 750 MB/s');
assert.equal(huge.covered.e600, false, '750 MB/s passes even E600');

// ---- Decimal commas are read and refuse nothing.
const comma = run({ bitrate: '99,5', streams: '1', overhead: '0', margin: '0', card: 'none' });
near(comma.requiredMBps, 12.4375, 'a decimal comma reads as a point');

// ---- The page contract: labelled fields, live result, no request, no storage.
assert.match(html, /<label class="f" for="bitrate">/, 'the bitrate has a label');
assert.match(html, /<label class="f" for="streams">/, 'the stream count has a label');
assert.match(html, /<label class="f" for="overhead">/, 'the overhead has a label');
assert.match(html, /<label class="f" for="margin">/, 'the margin has a label');
assert.match(html, /<label class="f" for="card">/, 'the card class has a label');
assert.match(html, /<select id="card"/, 'the card class is a select');
assert.match(html, /<optgroup label="Video Speed Class">/, 'the select groups the families');
assert.match(html, /id="mc-out"[^>]*aria-live="polite"/, 'the result is announced');
assert.match(html, /role="alert"/, 'the error is announced');
assert.match(html, /id="reset"/, 'there is a reset');
assert.match(html, /inputmode="decimal"/, 'the fields ask for a decimal keyboard');
assert.match(html, /inputmode="numeric"/, 'the stream count asks for a numeric keyboard');
assert.match(html, /var\(--on-accent,#07111f\)/, 'the primary button uses the theme on-accent colour');
assert.ok(!/fetch\(|XMLHttpRequest|localStorage|sessionStorage|https?:\/\//.test(html.replace(/href="\/assets\//g, '')),
  'the page makes no request and stores nothing');

// ---- The catalog record.
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'the catalog lists the tool');
assert.equal(record.name, 'Media Card Speed Class Planner');
assert.equal(record.category, 'Video');
assert.equal(record.subcategory, 'Planning');
assert.equal(record.icon, '\u{1F39E}');
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.equal(record.reviewedAt, null);
assert.equal(record.listed, true);
assert.ok(record.tags.includes('speed-class') && record.tags.includes('sd'), 'tags name the job');
assert.ok(record.aliases.includes('SD Card Speed Class Calculator'), 'aliases cover the search spelling');
assert.ok(record.aliases.length >= 6, 'aliases cover the search spellings');
assert.ok(record.method.length > 1500, 'method records the relations and the limits');
assert.ok(record.method.includes('bitrate / 8 x streams') && record.method.includes('SD Association')
  && record.method.includes('V90'), 'method states the chain, the source and the top class');
assert.equal(record.sources.length, 1, 'the speed class page is cited');
assert.match(record.sources[0].url, /^https:\/\/www\.sdcard\.org\/developers\/sd-standard-overview\/speed-class\/$/);
assert.ok(/\bSpeed Class\b/.test(record.sources[0].title), 'the source names the standard');
assert.ok(!/\bbearer\b/i.test(JSON.stringify(record)), 'no feedback identifiers');

assert.equal(catalog.tools.length, 2910, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2648, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Video').length, 72, 'Video count');

// ---- Every catalog case replays through the same core the page uses.
for (const item of record.testCases) {
  if (item.expectedError) {
    assert.equal(failure(item.input), item.expectedError, '[' + item.name + '] expected "' + item.expectedError + '"');
  } else {
    compare(run(item.input), item.expected, '[' + item.name + ']');
  }
}
assert.equal(record.testCases.length, 33, 'the catalog carries the golden, boundary and validation cases');

// ---- The page refuses the ends of the range by name rather than guessing.
assert.equal(failure({ bitrate: '20001', streams: '1', overhead: '10', margin: '20', card: 'none' }),
  'The bitrate must be between 0.1 and 20000 Mbps.');
assert.equal(failure({ bitrate: '400', streams: '1.5', overhead: '10', margin: '20', card: 'none' }),
  'The stream count must be a whole number.');
assert.equal(failure({ bitrate: '400', streams: '1', overhead: '10', margin: '20', card: 'e900' }),
  'Choose a card speed class from the list.');
console.log('media card speed class planner: ok');
