/* wOBA calculator: the published 2013 example, an independent BigInt rational
   model across random lines and seasons, the rounding ties, refusals, catalog
   replay and the page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'woba-calculator';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* woba-core:start */';
const endMarker = '/* woba-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\.|fetch\s*\(/.test(core), 'the core stays free of DOM and network access');
const C = vm.runInThisContext('(function () {\n' + core + '\nreturn WobaCore;\n})')();

const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record exists');
assert.equal(catalog.tools.filter((tool) => tool.slug === slug).length, 1, 'slug appears once');

const failure = (fn) => {
  try { fn(); } catch (error) { return error.message; }
  return null;
};
const compute = (input) => C.compute(input);

function summary(result) {
  return {
    season: result.season,
    singles: result.singles,
    unintentionalWalks: result.unintentionalWalks,
    plateAppearances: result.plateAppearances,
    denominator: result.denominator,
    weightedValue: result.weightedValue,
    woba: result.woba,
    leagueWoba: result.leagueWoba,
    scale: result.scale,
    wobaAboveLeague: result.wobaAboveLeague,
    wraa: result.wraa
  };
}

// ---- Season constants: count, pinned published rows, ordering and bounds.
assert.equal(C.MIN_SEASON, 1871);
assert.equal(C.MAX_SEASON, 2026);
assert.equal(C.MAX_COUNT, 20000);
assert.equal(C.YEARS.length, 156, '156 seasons from 1871 to 2026');
assert.equal(new Set(Array.from(C.YEARS)).size, 156, 'one row per season');
assert.equal(C.YEARS[0], 2026);
assert.equal(C.YEARS[C.YEARS.length - 1], 1871);
assert.equal(Object.keys(C.SEASONS).length, 156);
// FanGraphs Guts rows fetched 2026-12-19: [wBB, wHBP, w1B, w2B, w3B, wHR, lgwOBA, scale] x 1000.
assert.equal(JSON.stringify(Array.from(C.SEASONS[2013])), JSON.stringify([690, 722, 888, 1271, 1616, 2101, 314, 1277]));
assert.equal(JSON.stringify(Array.from(C.SEASONS[2026])), JSON.stringify([698, 729, 890, 1261, 1596, 2049, 316, 1238]));
assert.equal(JSON.stringify(Array.from(C.SEASONS[1871])), JSON.stringify([797, 820, 938, 1211, 1456, 1584, 312, 909]));
for (const year of C.YEARS) {
  const w = Array.from(C.SEASONS[year]);
  assert.equal(w.length, 8, 'eight constants for ' + year);
  assert.ok(w[0] >= 650 && w[0] <= 850, 'wBB bound ' + year);
  assert.ok(w[1] >= 650 && w[1] <= 850, 'wHBP bound ' + year);
  assert.ok(w[2] >= 850 && w[2] <= 1000, 'w1B bound ' + year);
  assert.ok(w[3] >= 1200 && w[3] <= 1450, 'w2B bound ' + year);
  assert.ok(w[4] >= 1450 && w[4] <= 1900, 'w3B bound ' + year);
  assert.ok(w[5] >= 1550 && w[5] <= 2600, 'wHR bound ' + year);
  assert.ok(w[0] < w[1] && w[1] < w[2] && w[2] < w[3] && w[3] < w[4] && w[4] < w[5],
    'weights rise with bases ' + year);
  assert.ok(w[6] >= 250 && w[6] <= 400, 'league wOBA bound ' + year);
  assert.ok(w[7] >= 900 && w[7] <= 1600, 'scale bound ' + year);
}

// ---- Defaults and helpers.
assert.equal(C.DEFAULTS.season, '2026');
assert.equal(C.DEFAULTS.ab, '550');
assert.equal(C.DEFAULTS.hits, '152');
assert.equal(C.DEFAULTS.doubles, '32');
assert.equal(C.DEFAULTS.triples, '4');
assert.equal(C.DEFAULTS.homers, '24');
assert.equal(C.DEFAULTS.walks, '58');
assert.equal(C.DEFAULTS.intentionalWalks, '3');
assert.equal(C.DEFAULTS.hitByPitch, '6');
assert.equal(C.DEFAULTS.sacFlies, '5');
assert.equal(C.parseSeason('2013'), 2013);
assert.equal(C.parseSeason(2026), 2026);
assert.equal(failure(() => C.parseSeason('1870')), C.SEASON_ERROR);
assert.equal(failure(() => C.parseSeason('2027')), C.SEASON_ERROR);
assert.equal(failure(() => C.parseSeason('twenty')), C.SEASON_ERROR);
assert.equal(failure(() => C.parseSeason('2013.5')), C.SEASON_ERROR);
assert.equal(failure(() => C.parseSeason('')), C.SEASON_ERROR);
assert.equal(C.parseCount('42', 'At-bats'), 42);
assert.equal(C.parseCount(7, 'Hits'), 7);
assert.equal(failure(() => C.parseCount('1,000', 'At-bats')), 'At-bats must be a whole number from 0 to 20000.');
assert.equal(failure(() => C.parseCount('12.5', 'Hits')), 'Hits must be a whole number from 0 to 20000.');
assert.equal(failure(() => C.parseCount('-1', 'Hits')), 'Hits must be a whole number from 0 to 20000.');
assert.equal(failure(() => C.parseCount('', 'Hits')), 'Hits must be a whole number from 0 to 20000.');
assert.equal(failure(() => C.parseCount('20001', 'Hits')), 'Hits must be a whole number from 0 to 20000.');
assert.equal(failure(() => C.parseCount(20001, 'Hits')), 'Hits must be a whole number from 0 to 20000.');
assert.equal(C.roundSigned(1, 4, 1), 0.3, 'a positive half rounds away from zero');
assert.equal(C.roundSigned(-1, 4, 1), -0.3, 'a negative half rounds away from zero');
assert.equal(C.wobaText(0.423), '.423');
assert.equal(C.wobaText(0.46), '.460');
assert.equal(C.wobaText(0), '.000');
assert.equal(C.wobaText(1.001), '1.001');
assert.equal(C.wobaText(2.049), '2.049');
assert.equal(C.signedWobaText(0.109), '+.109');
assert.equal(C.signedWobaText(-0.316), '-.316');
assert.equal(C.signedWobaText(0), '.000');

// ---- The page's default line.
const defaults = compute(C.DEFAULTS);
assert.deepEqual(summary(defaults), {
  season: 2026, singles: 92, unintentionalWalks: 55, plateAppearances: 619, denominator: 616,
  weightedValue: 220.556, woba: 0.358, leagueWoba: 0.316, scale: 1.238,
  wobaAboveLeague: 0.042, wraa: 21
});

// ---- The published FanGraphs 2013 worked example (Mike Trout): .423 and 61 runs.
const troutInput = {
  season: '2013', ab: '589', hits: '190', doubles: '39', triples: '9', homers: '27',
  walks: '110', intentionalWalks: '10', hitByPitch: '9', sacFlies: '8'
};
const trout = compute(troutInput);
assert.deepEqual(summary(trout), {
  season: 2013, singles: 115, unintentionalWalks: 100, plateAppearances: 716, denominator: 706,
  weightedValue: 298.458, woba: 0.423, leagueWoba: 0.314, scale: 1.277,
  wobaAboveLeague: 0.109, wraa: 61
});
assert.equal(C.wobaText(trout.woba), '.423', 'FanGraphs prints .423 for this line');
assert.equal(C.signedWobaText(trout.wobaAboveLeague), '+.109');
assert.equal(trout.breakdown.length, 6);
assert.equal(trout.breakdown.map((row) => row.label).join(','), 'uBB,HBP,1B,2B,3B,HR');
assert.equal(trout.breakdown.map((row) => row.count).join(','), '100,9,115,39,9,27');
assert.equal(trout.breakdown.map((row) => row.weight).join(','), '0.69,0.722,0.888,1.271,1.616,2.101');
const troutSum = trout.breakdown.reduce((sum, row) => sum + row.value, 0);
assert.ok(Math.abs(troutSum - trout.weightedValue) < 1e-9, 'event values add to the weighted value');

// ---- Invariants on fixed lines.
const fixedInputs = [
  C.DEFAULTS,
  troutInput,
  { season: '2025', ab: '0', hits: '0', doubles: '0', triples: '0', homers: '0', walks: '40', intentionalWalks: '0', hitByPitch: '0', sacFlies: '0' },
  { season: '2013', ab: '20000', hits: '20000', doubles: '0', triples: '0', homers: '0', walks: '20000', intentionalWalks: '0', hitByPitch: '20000', sacFlies: '20000' },
  { season: '2026', ab: '1', hits: '0', doubles: '0', triples: '0', homers: '0', walks: '0', intentionalWalks: '0', hitByPitch: '0', sacFlies: '0' }
];
for (const input of fixedInputs) {
  const result = compute(input);
  assert.equal(result.denominator, result.ab + result.unintentionalWalks + result.hitByPitch + result.sacFlies);
  assert.equal(result.plateAppearances, result.ab + result.walks + result.hitByPitch + result.sacFlies);
  assert.ok(result.plateAppearances >= result.denominator, 'PA counts intentional walks but the denominator does not');
  assert.equal(result.singles, result.hits - result.doubles - result.triples - result.homers);
  assert.equal(result.unintentionalWalks, result.walks - result.intentionalWalks);
  assert.equal(result.breakdown.length, 6);
  const total = result.breakdown.reduce((sum, row) => sum + row.value, 0);
  assert.ok(Math.abs(total - result.weightedValue) < 1e-9, 'breakdown sums to the weighted value');
  assert.equal(result.breakdown.map((row) => row.count).join(','),
    [result.unintentionalWalks, result.hitByPitch, result.singles, result.doubles, result.triples, result.homers].join(','));
  assert.ok(result.woba >= 0 && result.woba <= 3, 'wOBA stays plausible');
}
assert.equal(compute(fixedInputs[2]).woba, 0.691, "a walk-only line equals that season's walk weight");
assert.equal(compute(fixedInputs[4]).woba, 0, 'a hitless at-bat has zero wOBA');
assert.equal(compute(fixedInputs[4]).wraa, -0.3, 'wRAA is negative and rounds away from zero');
assert.equal(compute({ season: '2026', ab: '0', hits: '0', doubles: '0', triples: '0', homers: '0', walks: '5', intentionalWalks: '3', hitByPitch: '0', sacFlies: '0' }).woba, 0.698,
  'only the two unintentional walks count');
assert.equal(compute({ season: '2026', ab: '0', hits: '0', doubles: '0', triples: '0', homers: '0', walks: '0', intentionalWalks: '0', hitByPitch: '1', sacFlies: '0' }).woba, 0.729,
  'a hit-by-pitch-only line returns the HBP weight');
assert.equal(compute(troutInput).woba, 0.423);

// ---- Rounding ties at the last displayed digit.
const wobaTie = compute({ season: '2026', ab: '7', hits: '3', doubles: '2', triples: '1', homers: '0', walks: '4', intentionalWalks: '2', hitByPitch: '0', sacFlies: '3' });
// numerator 5.514 over denominator 12 is .4595 exactly.
assert.equal(wobaTie.weightedValue, 5.514);
assert.equal(wobaTie.denominator, 12);
assert.equal(wobaTie.woba, 0.46, '.4595 rounds half up to .460');
const wraaTie = compute({ season: '2025', ab: '59', hits: '52', doubles: '10', triples: '3', homers: '0', walks: '7', intentionalWalks: '0', hitByPitch: '5', sacFlies: '2' });
assert.equal(wraaTie.wraa, 30.3, '30.25 rounds half up to 30.3');

// ---- Refusal messages.
const blank = C.DEFAULTS;
assert.equal(failure(() => compute({ ...blank, ab: '' })), 'At-bats must be a whole number from 0 to 20000.');
assert.equal(failure(() => compute({ ...blank, season: 'twenty' })), C.SEASON_ERROR);
assert.equal(failure(() => compute({ ...blank, season: '1870' })), C.SEASON_ERROR);
assert.equal(failure(() => compute({ ...blank, season: '2027' })), C.SEASON_ERROR);
assert.equal(failure(() => compute({ ...blank, ab: '12.5' })), 'At-bats must be a whole number from 0 to 20000.');
assert.equal(failure(() => compute({ ...blank, ab: '-1' })), 'At-bats must be a whole number from 0 to 20000.');
assert.equal(failure(() => compute({ ...blank, ab: '150', hits: '160' })), C.HITS_ERROR);
assert.equal(failure(() => compute({ ...blank, doubles: '130' })), C.EXTRA_BASE_ERROR);
assert.equal(failure(() => compute({ ...blank, intentionalWalks: '60' })), C.IBB_ERROR);
assert.equal(failure(() => compute({
  season: '2026', ab: '0', hits: '0', doubles: '0', triples: '0', homers: '0', walks: '0',
  intentionalWalks: '0', hitByPitch: '0', sacFlies: '0'
})), C.DENOMINATOR_ERROR);
assert.equal(failure(() => compute({
  season: '2026', ab: '0', hits: '0', doubles: '0', triples: '0', homers: '0', walks: '1',
  intentionalWalks: '1', hitByPitch: '0', sacFlies: '0'
})), C.DENOMINATOR_ERROR, 'an intentional walk alone is outside the wOBA denominator');
assert.equal(failure(() => compute({ ...blank, ab: '20000', hits: '20001' })),
  'Hits must be a whole number from 0 to 20000.');
assert.equal(failure(() => compute({ ...blank, homers: '' })), 'Home runs must be a whole number from 0 to 20000.');

// ---- Independent exact model in BigInt rationals, run over a seeded sweep.
function oracle(input) {
  const w = C.SEASONS[Number(input.season)];
  const ab = Number(input.ab);
  const hits = Number(input.hits);
  const doubles = Number(input.doubles);
  const triples = Number(input.triples);
  const homers = Number(input.homers);
  const walks = Number(input.walks);
  const ibb = Number(input.intentionalWalks);
  const hbp = Number(input.hitByPitch);
  const sf = Number(input.sacFlies);
  const singles = hits - doubles - triples - homers;
  const ubb = walks - ibb;
  const den = ab + ubb + hbp + sf;
  const pa = ab + walks + hbp + sf;
  const numT = BigInt(w[0] * ubb + w[1] * hbp + w[2] * singles + w[3] * doubles + w[4] * triples + w[5] * homers);
  const lg = BigInt(w[6]);
  const scale = BigInt(w[7]);
  const roundBig = (num, d, places) => {
    const factor = 10n ** BigInt(places);
    const negative = num < 0n;
    const abs = negative ? -num : num;
    const scaled = abs * factor;
    let q = scaled / d;
    const r = scaled % d;
    if (2n * r >= d) q += 1n;
    const value = Number(q) / Math.pow(10, places);
    return negative ? -value : value;
  };
  return {
    season: Number(input.season),
    singles: singles,
    unintentionalWalks: ubb,
    plateAppearances: pa,
    denominator: den,
    weightedValue: Number(numT) / 1000,
    woba: roundBig(numT, 1000n * BigInt(den), 3),
    leagueWoba: Number(lg) / 1000,
    scale: Number(scale) / 1000,
    wobaAboveLeague: roundBig(numT - lg * BigInt(den), 1000n * BigInt(den), 3),
    wraa: roundBig((numT - lg * BigInt(den)) * BigInt(pa), BigInt(den) * scale, 1)
  };
}
let seed = 20261219;
const random = () => {
  seed = (seed * 1103515245 + 12345) % 2147483648;
  return seed / 2147483648;
};
const randInt = (lo, hi) => lo + Math.floor(random() * (hi - lo + 1));
let checked = 0;
for (let trial = 0; trial < 500; trial += 1) {
  const season = C.YEARS[Math.floor(random() * C.YEARS.length)];
  const huge = trial >= 450;
  const ab = huge ? randInt(15000, 20000) : randInt(0, 70);
  const hits = huge ? randInt(0, ab) : randInt(0, ab);
  const homers = randInt(0, Math.min(hits, huge ? 500 : 18));
  const doubles = randInt(0, Math.min(hits - homers, huge ? 600 : 14));
  const triples = randInt(0, Math.min(hits - homers - doubles, huge ? 200 : 4));
  let walks = huge ? randInt(0, 20000) : randInt(0, 35);
  const ibb = randInt(0, Math.min(walks, huge ? 100 : 6));
  const hbp = huge ? randInt(0, 20000) : randInt(0, 4);
  const sf = huge ? randInt(0, 20000) : randInt(0, 4);
  if (ab + (walks - ibb) + hbp + sf === 0) {
    walks += 1;
  }
  const input = {
    season: String(season), ab: String(ab), hits: String(hits), doubles: String(doubles),
    triples: String(triples), homers: String(homers), walks: String(walks),
    intentionalWalks: String(ibb), hitByPitch: String(hbp), sacFlies: String(sf)
  };
  const actual = summary(compute(input));
  const expected = oracle(input);
  assert.deepEqual(actual, expected, 'trial ' + trial + ' ' + JSON.stringify(input));
  assert.ok(actual.wobaAboveLeague >= -1 && actual.wobaAboveLeague <= 3);
  checked += 1;
}

// ---- Catalog replay.
let replayed = 0;
for (const testCase of record.testCases) {
  const input = testCase.input;
  const expected = testCase.expected;
  if (expected.ok === false) {
    assert.equal(failure(() => compute(input)), expected.error, testCase.name);
  } else {
    assert.deepEqual(summary(compute(input)), expected, testCase.name);
  }
  replayed += 1;
}
assert.equal(replayed, record.testCases.length);
assert.equal(record.testCases.length, 28);
assert.equal(record.testCases.filter((item) => item.kind === 'golden').length, 10, 'golden cases');
assert.equal(record.testCases.filter((item) => item.kind === 'boundary').length, 7, 'boundary cases');
assert.equal(record.testCases.filter((item) => item.kind === 'validation').length, 11, 'validation cases');
assert.deepEqual(summary(compute(record.testCases[0].input)), record.testCases[0].expected,
  'the first catalog case is the FanGraphs example');

// ---- Page contract.
const markupIds = [...html.matchAll(/\sid="([^"]+)"/g)].map((match) => match[1]);
assert.equal(new Set(markupIds).size, markupIds.length, 'no duplicate element ids');
const requestedIds = [...html.matchAll(/getElementById\("([^"]+)"\)/g)].map((match) => match[1]);
assert.ok(requestedIds.length >= 14, 'the page looks up its controls');
for (const id of requestedIds) assert.ok(markupIds.includes(id), 'script looks up a missing id: ' + id);
const controlIds = ['season', 'in-ab', 'in-hits', 'in-doubles', 'in-triples', 'in-homers', 'in-walks', 'in-ibb', 'in-hbp', 'in-sf'];
for (const id of controlIds) {
  assert.ok(new RegExp('<label[^>]*\\bfor="' + id + '"').test(html), 'control has a label: ' + id);
}
const markupDefaults = [['in-ab', '550'], ['in-hits', '152'], ['in-doubles', '32'], ['in-triples', '4'],
  ['in-homers', '24'], ['in-walks', '58'], ['in-ibb', '3'], ['in-hbp', '6'], ['in-sf', '5']];
for (const [id, value] of markupDefaults) {
  assert.ok(new RegExp('id="' + id + '"[^>]*value="' + value + '"').test(html), 'markup default matches DEFAULTS: ' + id);
}
assert.ok(/C\.YEARS\.forEach/.test(html), 'the season picker is built from the core season list');
assert.ok(/seasonEl\.value = C\.DEFAULTS\.season/.test(html), 'the picker opens on the default season');
assert.ok(!/<option/.test(html), 'no stale static season options in the markup');
assert.ok(/id="status"[^>]*role="status"[^>]*aria-live="polite"/.test(html), 'the status line is a live region');
assert.ok(/<form id="woba-form" novalidate/.test(html), 'the form validates itself');
assert.ok(/type="submit"/.test(html) && /addEventListener\("submit"/.test(html), 'the form submits by button or Enter');
assert.ok(/getElementById\("reset"\)/.test(html) && /addEventListener\("click"/.test(html), 'a reset restores the example');
assert.ok(/seasonEl\.addEventListener\("change", render\)/.test(html), 'the season select re-renders on change');
assert.ok(/INPUTS\[key\]\.addEventListener\("input", schedule\)/.test(html), 'fields re-render as they are typed');
assert.ok(/\[hidden\]\{display:none!important\}/.test(html), 'hidden panels really hide');
assert.ok(/\.out\[hidden\]\{display:none!important\}/.test(html), 'the result panel really hides');
assert.ok(/\.weights\[hidden\]\{display:none!important\}/.test(html), 'the weight table really hides');
assert.ok(/\.weights\{display:table;/.test(html), 'the weight table spans its panel');
assert.ok(/\/assets\/style\.css/.test(html), 'shared stylesheet');
assert.ok(/\/assets\/theme-init\.js/.test(html) && /\/assets\/app\.js/.test(html), 'shared scripts');
assert.ok(/<main>/.test(html) && /<h1>/.test(html), 'landmark and heading');
assert.ok(/min-height:44px/.test(html), 'controls keep a touch-sized target');
assert.ok(/focus-visible/.test(html), 'keyboard focus is visible');
assert.ok(/max-width:560px/.test(html) && /max-width:420px/.test(html), 'the layout collapses on narrow screens');
assert.ok(/wobaText\(data\.woba\)/.test(html), 'the headline uses the shared wOBA formatter');
assert.ok(/signedWobaText\(data\.wobaAboveLeague\)/.test(html), 'the difference row uses the signed formatter');
assert.ok(!/fetch\s*\(|XMLHttpRequest|localStorage|sessionStorage|indexedDB|sendBeacon|new Function|eval\s*\(/.test(html),
  'no network, storage or dynamic evaluation');
assert.ok(!/https?:\/\//.test(html), 'no external URLs');
assert.ok(!/[^\x00-\x7F]/.test(html), 'the page source stays ASCII');

assert.equal(record.category, 'Sports & Outdoors');
assert.equal(record.listed, true);
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.equal(record.sources.length, 2, 'two published sources');
assert.ok(record.sources.some((s) => /wOBA/i.test(s.title) && s.url === 'https://library.fangraphs.com/offense/woba/'), 'library citation');
assert.ok(record.sources.some((s) => /Guts/i.test(s.title) && s.url === 'https://www.fangraphs.com/guts.aspx?type=cn'), 'Guts citation');
assert.ok(/thousandth/i.test(record.method) && /round/i.test(record.method), 'the method documents thousandths and rounding');
assert.ok(/intentional walk/i.test(record.method) && /park factor/i.test(record.method), 'the method names the exclusions');

console.log('woba: ' + checked + ' seeded lines, ' + replayed +
  ' catalog cases, the 2013 example, rounding ties and the page contract pass');
