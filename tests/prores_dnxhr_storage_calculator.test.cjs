/* ProRes and DNxHR storage calculator: core contract, published-table
   anchors, an independent model over seeded configs, validation messages,
   catalog replay and the page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'prores-dnxhr-storage-calculator';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* proresdnx-core:start */';
const endMarker = '/* proresdnx-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(core), 'the core stays free of DOM access');
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = ProResDnxCore;', sandbox);
const C = sandbox.module.exports;

const plain = (value) => JSON.parse(JSON.stringify(value));
const run = (input) => plain(C.build(input));
const failure = (input) => {
  try { C.build(input); } catch (error) { return error.message; }
  return null;
};
const fieldOf = (input) => {
  try { C.build(input); } catch (error) { return error.field; }
  return null;
};

// ---- Exported contract.
assert.deepEqual(plain(C.DEFAULTS), {
  family: 'prores', codec: '422-hq', format: '1080p', rate: '30', hours: 2, minutes: 0
});
assert.deepEqual(plain(C.FAMILY_DEFAULTS), {
  prores: { codec: '422-hq', format: '1080p' }, dnxhr: { codec: 'hq', format: 'hd' }
});
assert.deepEqual(plain(C.LEVELS.prores.map((level) => level.id)),
  ['422-proxy', '422-lt', '422', '422-hq', '4444', '4444-xq']);
assert.deepEqual(plain(C.LEVELS.dnxhr.map((level) => level.id)), ['444', 'hqx', 'hq', 'sq', 'lb']);
assert.deepEqual(plain(C.FORMATS.prores.map((item) => item.id)), ['720p', '1080p', '2k', 'uhd', '4k']);
assert.deepEqual(plain(C.FORMATS.dnxhr.map((item) => item.id)), ['hd', '2k', 'uhd', '4k']);
assert.deepEqual(plain(C.RATE_ORDER), ['24', '25', '30', '50', '60']);
assert.equal(C.RATES['24'].prores, '23.976 / 24 fps');
assert.equal(C.RATES['24'].dnxhr, '23.976 fps');
assert.equal(C.RATES['60'].prores, '59.94 / 60 fps');
assert.equal(C.fmt1(220), '220');
assert.equal(C.fmt1(99.0), '99');
assert.equal(C.fmt1(38.25), '38.3', 'half-away rounding');
assert.equal(C.fmt1(0), '0');
assert.equal(C.fmt1(-0), '0');
assert.equal(C.fmt1(1723.5), '1723.5');

// ---- Hand anchors from the published tables.
const def = run({});
assert.equal(def.big, 'ProRes 422 HQ: 220 Mb/s, 99 GB/h');
assert.equal(def.sub, '1920 x 1080 at 29.97 / 30 fps. 2 h needs 198 GB (decimal gigabytes); a 1 TB drive holds about 10.1 h at this rate.');
assert.equal(def.note.startsWith('Apple publishes these as target data rates'), true);
assert.equal(def.warning, null);
assert.equal(def.selectedIndex, 3);
assert.deepEqual(plain(def.result), {
  family: 'prores', codec: '422-hq', format: '1080p', rate: '30', width: 1920, height: 1080,
  mbps: 220, gbPerHour: 99, totalGb: 198, hoursPerTb: 10.1, seconds: 7200
});
assert.deepEqual(plain(def.rows), [
  ['ProRes 422 Proxy', '45 Mb/s', '20.3 GB/h', '40.5 GB'],
  ['ProRes 422 LT', '102 Mb/s', '45.9 GB/h', '91.8 GB'],
  ['ProRes 422', '147 Mb/s', '66.2 GB/h', '132.3 GB'],
  ['ProRes 422 HQ', '220 Mb/s', '99 GB/h', '198 GB'],
  ['ProRes 4444', '330 Mb/s', '148.5 GB/h', '297 GB'],
  ['ProRes 4444 XQ', '495 Mb/s', '222.8 GB/h', '445.5 GB']
]);
assert.equal(run({ family: 'prores', codec: '422-hq', format: '1080p', rate: '30', hours: 2, minutes: 0 }).big, def.big,
  'explicit defaults agree');

// Apple appendix anchors: 1920 x 1080 24p 422 HQ is 176 Mb/s, 50p is 367 Mb/s;
// 4096 x 2160 60p 4444 XQ is 4242 Mb/s.
assert.equal(run({ format: '1080p', rate: '24' }).result.mbps, 176);
assert.equal(run({ format: '1080p', rate: '50' }).result.mbps, 367);
assert.equal(run({ codec: '4444-xq', format: '4k', rate: '60' }).result.mbps, 4242);
assert.equal(run({ codec: '422-proxy', format: '720p', rate: '24', hours: 1, minutes: 0 }).big,
  'ProRes 422 Proxy: 18 Mb/s, 8.1 GB/h');
assert.equal(run({ codec: '422-lt', format: '1080p', rate: '25', hours: 0, minutes: 30 }).big,
  'ProRes 422 LT: 85 Mb/s, 38.3 GB/h');

// Avid anchors: HD HQ is 909,312 bytes per frame (25.99 MiB/s at 29.97), so
// 8 x bytes x fps = 218.0 Mb/s; HD LB is 188,416 bytes per frame.
const dnx = run({ family: 'dnxhr', codec: 'hq', format: 'hd', rate: '30', hours: 1, minutes: 0 });
assert.equal(dnx.big, 'DNxHR HQ: 218 Mb/s, 98.1 GB/h');
assert.equal(dnx.result.mbps, 218);
assert.equal(dnx.result.gbPerHour, 98.1);
assert.equal(dnx.note.startsWith('Avid publishes compressed bytes per frame'), true);
assert.equal(run({ family: 'dnxhr', codec: '444', format: 'uhd', rate: '25' }).result.mbps, 1457.4);
assert.equal(run({ family: 'dnxhr', codec: 'hq', format: 'hd', rate: '25', hours: 1, minutes: 0 }).big,
  'DNxHR HQ: 181.9 Mb/s, 81.8 GB/h');

// ---- Warning boundary on the rounded total.
const under = run({ codec: '422', format: '1080p', rate: '30', hours: 14, minutes: 0 });
assert.equal(under.result.totalGb, 926.1);
assert.equal(under.warning, null);
const over = run({ codec: '422', format: '1080p', rate: '30', hours: 16, minutes: 0 });
assert.equal(over.result.totalGb, 1058.4);
assert.match(over.warning, /^This plan needs 1058\.4 GB, more than 1 TB\./);
const edgeUnder = run({ family: 'dnxhr', codec: 'lb', format: 'hd', rate: '25', hours: 58, minutes: 58 });
assert.equal(edgeUnder.result.totalGb, 999.9);
assert.equal(edgeUnder.warning, null);
const edgeOver = run({ family: 'dnxhr', codec: 'lb', format: 'hd', rate: '25', hours: 58, minutes: 59 });
assert.equal(edgeOver.result.totalGb, 1000.2);
assert.notEqual(edgeOver.warning, null);
assert.equal(run({ codec: '4444-xq', format: '4k', rate: '60', hours: 0, minutes: 30 }).warning, null);

// ---- Duration boundaries and trimming.
assert.equal(run({ hours: 0, minutes: 6 }).sub.startsWith('1920 x 1080 at 29.97 / 30 fps. 6 min needs 9.9 GB'), true);
assert.equal(run({ codec: '422-proxy', format: '720p', rate: '24', hours: 1000, minutes: 0 }).result.totalGb, 8100);
assert.equal(run({ family: 'dnxhr', codec: 'hq', format: 'hd', rate: '25', hours: 0, minutes: 59 }).sub.includes('59 min needs 80.5 GB'), true);
const trimmed = run({ family: ' ProRes ', codec: '422-HQ', format: '1080P', rate: ' 30 ', hours: '2', minutes: '0' });
assert.equal(trimmed.big, def.big);
assert.equal(trimmed.sub, def.sub);

// ---- An independent model over a seeded sweep.
function mRound1(value) {
  const scaled = value * 10;
  return Math.round(scaled + (scaled >= 0 ? 1e-9 : -1e-9)) / 10 || 0;
}
function mFmt(value) {
  const rounded = mRound1(value);
  let out = (Object.is(rounded, -0) ? 0 : rounded).toFixed(1);
  if (out.includes('.')) out = out.replace(/0+$/, '').replace(/\.$/, '');
  return out === '-0' ? '0' : out;
}
const PR = {
  '720p': { w: 1280, h: 720, label: '1280 x 720', r: {
    '24': [18, 41, 59, 88, 132, 198], '25': [19, 42, 61, 92, 138, 206], '30': [23, 51, 73, 110, 165, 247],
    '50': [38, 84, 122, 184, 275, 413], '60': [45, 101, 147, 220, 330, 495] } },
  '1080p': { w: 1920, h: 1080, label: '1920 x 1080', r: {
    '24': [36, 82, 117, 176, 264, 396], '25': [38, 85, 122, 184, 275, 413], '30': [45, 102, 147, 220, 330, 495],
    '50': [76, 170, 245, 367, 551, 826], '60': [91, 204, 293, 440, 660, 990] } },
  '2k': { w: 2048, h: 1080, label: '2048 x 1080', r: {
    '24': [41, 93, 134, 201, 302, 453], '25': [43, 97, 140, 210, 315, 472], '30': [52, 116, 168, 251, 377, 566],
    '50': [86, 194, 280, 419, 629, 944], '60': [103, 232, 335, 503, 754, 1131] } },
  'uhd': { w: 3840, h: 2160, label: '3840 x 2160', r: {
    '24': [145, 328, 471, 707, 1061, 1591], '25': [151, 342, 492, 737, 1106, 1659], '30': [182, 410, 589, 884, 1326, 1989],
    '50': [303, 684, 983, 1475, 2212, 3318], '60': [363, 821, 1178, 1768, 2652, 3977] } },
  '4k': { w: 4096, h: 2160, label: '4096 x 2160', r: {
    '24': [155, 350, 503, 754, 1131, 1697], '25': [162, 365, 524, 786, 1180, 1769], '30': [194, 437, 629, 943, 1414, 2121],
    '50': [323, 730, 1049, 1573, 2359, 3539], '60': [388, 875, 1257, 1886, 2828, 4242] } }
};
const PR_LEVELS = [['422-proxy', 'ProRes 422 Proxy'], ['422-lt', 'ProRes 422 LT'], ['422', 'ProRes 422'],
  ['422-hq', 'ProRes 422 HQ'], ['4444', 'ProRes 4444'], ['4444-xq', 'ProRes 4444 XQ']];
const DN = {
  'hd': { w: 1920, h: 1080, label: '1920 x 1080', b: { '444': 1822720, hqx: 909312, hq: 909312, sq: 602112, lb: 188416 } },
  '2k': { w: 2048, h: 1080, label: '2048 x 1080', b: { '444': 1941504, hqx: 970752, hq: 970752, sq: 643072, lb: 200704 } },
  'uhd': { w: 3840, h: 2160, label: '3840 x 2160', b: { '444': 7286784, hqx: 3641344, hq: 3641344, sq: 2408448, lb: 749568 } },
  '4k': { w: 4096, h: 2160, label: '4096 x 2160', b: { '444': 7770112, hqx: 3887104, hq: 3887104, sq: 2568192, lb: 798720 } }
};
const DN_LEVELS = [['444', 'DNxHR 444'], ['hqx', 'DNxHR HQX'], ['hq', 'DNxHR HQ'], ['sq', 'DNxHR SQ'], ['lb', 'DNxHR LB']];
const FPS = { '24': 24000 / 1001, '25': 25, '30': 30000 / 1001, '50': 50, '60': 60000 / 1001 };
const RATE_LABEL = {
  prores: { '24': '23.976 / 24 fps', '25': '25 fps', '30': '29.97 / 30 fps', '50': '50 fps', '60': '59.94 / 60 fps' },
  dnxhr: { '24': '23.976 fps', '25': '25 fps', '30': '29.97 fps', '50': '50 fps', '60': '59.94 fps' }
};
function model(cfg) {
  const c = { family: 'prores', codec: '422-hq', format: '1080p', rate: '30', hours: 2, minutes: 0 };
  Object.assign(c, cfg);
  const family = String(c.family).trim().toLowerCase();
  const codec = String(c.codec).trim().toLowerCase();
  const format = String(c.format).trim().toLowerCase();
  const rate = String(c.rate).trim();
  const hours = Number(c.hours), minutes = Number(c.minutes);
  const seconds = hours * 3600 + minutes * 60;
  const levels = family === 'prores' ? PR_LEVELS : DN_LEVELS;
  const meta = family === 'prores' ? PR[format] : DN[format];
  let mbpsRaw, gbhRaw;
  if (family === 'prores') {
    const idx = levels.findIndex((pair) => pair[0] === codec);
    mbpsRaw = meta.r[rate][idx];
    gbhRaw = mbpsRaw * 0.45;
  } else {
    const bytes = meta.b[codec];
    mbpsRaw = bytes * 8 * FPS[rate] / 1e6;
    gbhRaw = bytes * FPS[rate] * 3600 / 1e9;
  }
  const rows = levels.map((pair) => {
    let m, g;
    if (family === 'prores') {
      m = meta.r[rate][levels.findIndex((x) => x[0] === pair[0])];
      g = m * 0.45;
    } else {
      m = meta.b[pair[0]] * 8 * FPS[rate] / 1e6;
      g = meta.b[pair[0]] * FPS[rate] * 3600 / 1e9;
    }
    return [pair[1], mFmt(m) + ' Mb/s', mFmt(g) + ' GB/h', mFmt(g * seconds / 3600) + ' GB'];
  });
  const codecLabel = levels.find((pair) => pair[0] === codec)[1];
  const totalGb = mRound1(gbhRaw * seconds / 3600);
  const dur = hours > 0 && minutes > 0 ? hours + ' h ' + minutes + ' min' : hours > 0 ? hours + ' h' : minutes + ' min';
  const big = codecLabel + ': ' + mFmt(mbpsRaw) + ' Mb/s, ' + mFmt(gbhRaw) + ' GB/h';
  const sub = meta.label + ' at ' + RATE_LABEL[family][rate] + '. ' + dur + ' needs ' + mFmt(totalGb) +
    ' GB (decimal gigabytes); a 1 TB drive holds about ' + mFmt(1000 / gbhRaw) + ' h at this rate.';
  const warning = totalGb > 1000
    ? 'This plan needs ' + mFmt(totalGb) + ' GB, more than 1 TB. Plan for proxies, additional drives or a shorter duration.'
    : null;
  return { big, sub, warning, rows, result: {
    family, codec, format, rate, width: meta.w, height: meta.h,
    mbps: mRound1(mbpsRaw), gbPerHour: mRound1(gbhRaw), totalGb,
    hoursPerTb: mRound1(1000 / gbhRaw), seconds
  } };
}

let seed = 0x9e3779b1;
function rnd() {
  seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
  return seed / 4294967296;
}
const pick = (list) => list[Math.floor(rnd() * list.length)];
let sweep = 0;
while (sweep < 300) {
  const family = rnd() < 0.5 ? 'prores' : 'dnxhr';
  const levels = family === 'prores' ? PR_LEVELS : DN_LEVELS;
  const formats = family === 'prores' ? Object.keys(PR) : Object.keys(DN);
  const rate = pick(['24', '25', '30', '50', '60']);
  const hours = Math.floor(rnd() * 40);
  const minutes = Math.floor(rnd() * 60);
  if (hours === 0 && minutes === 0) continue;
  const cfg = { family, codec: pick(levels)[0], format: pick(formats), rate, hours, minutes };
  const got = run(cfg);
  const want = model(cfg);
  assert.equal(got.big, want.big, 'big for ' + JSON.stringify(cfg));
  assert.equal(got.sub, want.sub, 'sub for ' + JSON.stringify(cfg));
  assert.equal(got.warning, want.warning, 'warning for ' + JSON.stringify(cfg));
  assert.deepEqual(plain(got.rows), want.rows, 'rows for ' + JSON.stringify(cfg));
  assert.deepEqual(plain(got.result), want.result, 'result for ' + JSON.stringify(cfg));
  sweep += 1;
}
assert.equal(sweep, 300, '300 seeded configs');

// ---- Validation and the messages an operator sees.
const refusals = [
  [{ family: 'avid' }, 'family', 'Family must be prores or dnxhr; got "avid".'],
  [{ family: '' }, 'family', 'Family must be prores or dnxhr; got "".'],
  [{ family: 'apple' }, 'family', 'Family must be prores or dnxhr; got "apple".'],
  [{ codec: 'invalid' }, 'codec', 'Codec "invalid" is not a ProRes level.'],
  [{ codec: '' }, 'codec', 'Codec "" is not a ProRes level.'],
  [{ codec: 'hq' }, 'codec', 'Codec "hq" is not a ProRes level.'],
  [{ family: 'dnxhr', codec: '422-hq' }, 'codec', 'Codec "422-hq" is not a DNxHR level.'],
  [{ format: 'hd' }, 'format', 'Format "hd" is not a ProRes format.'],
  [{ family: 'dnxhr', codec: 'hq', format: '1080p' }, 'format', 'Format "1080p" is not a DNxHR format.'],
  [{ format: '' }, 'format', 'Format "" is not a ProRes format.'],
  [{ rate: '48' }, 'rate', 'Rate "48" is not a supported frame rate.'],
  [{ rate: '' }, 'rate', 'Rate "" is not a supported frame rate.'],
  [{ hours: '' }, 'hours', 'Duration hours is empty; enter a number.'],
  [{ hours: '   ' }, 'hours', 'Duration hours is empty; enter a number.'],
  [{ hours: 'x' }, 'hours', 'Duration hours must be a number; "x" is not.'],
  [{ hours: '1,5' }, 'hours', 'Duration hours must be a number; "1,5" is not.'],
  [{ hours: 1.5 }, 'hours', 'Duration hours must be a whole number.'],
  [{ hours: 1001 }, 'hours', 'Duration hours must be between 0 and 1000.'],
  [{ hours: -1 }, 'hours', 'Duration hours must be between 0 and 1000.'],
  [{ minutes: '' }, 'minutes', 'Duration minutes is empty; enter a number.'],
  [{ minutes: 60 }, 'minutes', 'Duration minutes must be between 0 and 59.'],
  [{ minutes: 2.5 }, 'minutes', 'Duration minutes must be a whole number.'],
  [{ minutes: -1 }, 'minutes', 'Duration minutes must be between 0 and 59.'],
  [{ hours: 0, minutes: 0 }, 'minutes', 'Duration must be longer than zero minutes.']
];
for (const [input, field, message] of refusals) {
  assert.equal(failure(input), message, 'message for ' + JSON.stringify(input));
  assert.equal(fieldOf(input), field, 'field for ' + JSON.stringify(input));
}
assert.equal(failure({ hours: Infinity }), 'Duration hours must be a finite number.');
assert.equal(failure({ minutes: Number.NaN }), 'Duration minutes must be a finite number.');
assert.equal(run({ hours: '2', minutes: '0', codec: '422-hq' }).big, def.big, 'numeric strings are accepted');
assert.equal(run({ family: 'PRORES', codec: '422-HQ', format: '1080P', rate: '30' }).big, def.big,
  'family and codec case is ignored');

// ---- The catalog record.
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record exists');
assert.equal(record.name, 'ProRes & DNxHR Storage Calculator');
assert.equal(record.category, 'Video');
assert.equal(record.subcategory, 'Planning');
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.equal(record.reviewedAt, null);
assert.equal(record.listed, true);
assert.ok(record.method.length > 900, 'method paragraph describes the model');
assert.match(record.method, /422 Proxy/);
assert.match(record.method, /0\.45/);
assert.match(record.method, /909,312/);
assert.match(record.method, /MiB\/s/);
assert.match(record.method, /1,000 GB/);
assert.equal(record.sources.length, 3);
for (const source of record.sources) {
  assert.ok(/^https:\/\//.test(source.url), 'source URL is https');
  assert.ok(source.title.length > 80, 'source title is specific');
}
assert.ok(record.sources.some((source) => /Apple ProRes White Paper/.test(source.title) && /apple\.com\/final-cut-pro\/docs\/Apple_ProRes\.pdf/.test(source.url)),
  'the Apple ProRes white paper is cited');
assert.ok(record.sources.some((source) => /DNxHR Codec Bandwidth Specifications/.test(source.title) && /DNxHR-Codec-Bandwidth-Specifications/.test(source.url)),
  'the Avid bandwidth article is cited');
assert.ok(record.sources.some((source) => /Avid DNx naming scheme/.test(source.title) && /Avid-DNx-naming-scheme-and-data-rates/.test(source.url)),
  'the Avid naming article is cited');
assert.equal(record.testCases.length, 38);
assert.equal(record.testCases.filter((test) => test.kind === 'golden').length, 10);
assert.equal(record.testCases.filter((test) => test.kind === 'boundary').length, 10);
assert.equal(record.testCases.filter((test) => test.kind === 'validation').length, 18);
assert.equal(record.testCases.filter((test) => 'expectedError' in test.expected).length, 18);
assert.equal(new Set(record.tags).size, record.tags.length, 'tags are unique');
assert.equal(new Set(record.aliases).size, record.aliases.length, 'aliases are unique');
for (const tag of record.tags) assert.equal(tag, tag.toLowerCase(), 'tags are lowercase');
for (const tag of ['video', 'prores', 'dnxhr', 'codec', 'data-rate', 'storage', 'editing']) {
  assert.ok(record.tags.includes(tag), 'tag present: ' + tag);
}
assert.deepEqual(record.aliases, [
  'ProRes Data Rate Calculator',
  'ProRes Storage Calculator',
  'DNxHR Data Rate Calculator',
  'DNxHR Storage Calculator',
  'Apple ProRes Calculator',
  'Avid DNxHR Calculator',
  'Editing Codec Storage Calculator',
  'Mezzanine Codec Storage Calculator',
  'Codec GB per Hour Calculator'
]);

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
assert.equal(catalog.tools.length, 3166, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2904, 'public total');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Video').length, 81, 'Video count');

// ---- Replay every catalog case.
const KEYS = ['big', 'sub', 'note', 'warning', 'rows', 'result'];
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
    if (key === 'rows' || key === 'result') {
      assert.equal(JSON.stringify(result[key]), JSON.stringify(want), testCase.name + ': ' + key);
      continue;
    }
    assert.equal(result[key], want, testCase.name + ': ' + key);
  }
  replayed += 1;
}
assert.equal(replayed, record.testCases.length);

// ---- Page contract: shared assets, labelled controls, defaults, no storage or network.
const markupIds = new Set([...html.matchAll(/\sid="([^"]+)"/g)].map((match) => match[1]));
assert.equal(markupIds.size, [...html.matchAll(/\sid="([^"]+)"/g)].length, 'no duplicate ids');
const requestedIds = [...html.matchAll(/getElementById\(["']([^"']+)["']\)/g)].map((match) => match[1]);
assert.ok(requestedIds.length >= 14, 'the page looks up its controls and result panels');
for (const id of requestedIds) assert.ok(markupIds.has(id), 'script looks up a missing element id: ' + id);
for (const id of ['site-header', 'pds-form', 'in-family', 'in-codec', 'in-format', 'in-rate', 'in-hours',
  'in-minutes', 'run', 'reset', 'status', 'error', 'verdict', 'summary', 'note', 'warning', 'rows']) {
  assert.ok(markupIds.has(id), 'element exists: ' + id);
}
assert.equal([...html.matchAll(/<h1\b/g)].length, 1, 'one page heading');
assert.ok(/<label for="in-family">Codec family<\/label>/.test(html), 'the family select has a visible label');
assert.ok(/<label for="in-codec">Codec level<\/label>/.test(html), 'the codec select has a visible label');
assert.ok(/<label for="in-format">Format \(frame size\)<\/label>/.test(html), 'the format select has a visible label');
assert.ok(/<label for="in-rate">Frame rate<\/label>/.test(html), 'the rate select has a visible label');
assert.ok(/<label for="in-hours">Duration \(hours\)<\/label>/.test(html), 'the hours field has a visible label');
assert.ok(/<label for="in-minutes">Duration \(minutes\)<\/label>/.test(html), 'the minutes field has a visible label');
assert.ok(/<option value="prores" selected>Apple ProRes<\/option>/.test(html), 'the default family is selected');
assert.ok(/<option value="422-hq" selected>ProRes 422 HQ<\/option>/.test(html), 'the default codec is selected');
assert.ok(/<option value="1080p" selected>1920 x 1080<\/option>/.test(html), 'the default format is selected');
assert.ok(/<option value="30" selected>29\.97 \/ 30 fps<\/option>/.test(html), 'the default rate is selected');
assert.ok(/id="in-hours" value="2"/.test(html), 'default hours match the core');
assert.ok(/id="in-minutes" value="0"/.test(html), 'default minutes match the core');
assert.ok(/core\.LEVELS\[family\]/.test(html) && /core\.FORMATS\[family\]/.test(html) && /core\.RATE_ORDER/.test(html),
  'the dependent selects are rebuilt from the core tables');
assert.ok(/<form id="pds-form" novalidate>/.test(html), 'the controls sit in a form');
assert.ok(/<button id="run" class="primary" type="submit">Calculate<\/button>/.test(html), 'a submit button calculates');
assert.ok(/aria-live="polite"/.test(html), 'results are announced');
assert.ok(/role="alert"/.test(html), 'errors are announced');
assert.ok(/\/assets\/style\.css/.test(html), 'shared stylesheet');
assert.ok(/\/assets\/theme-init\.js/.test(html) && /\/assets\/app\.js/.test(html), 'shared scripts');
assert.ok(/<main/.test(html), 'main landmark');
assert.ok(/min-height:44px/.test(html), 'controls keep a touch-sized target');
assert.ok(/focus-visible/.test(html), 'keyboard focus is visible');
assert.ok(/setAttribute\(["']aria-invalid["']/.test(html), 'invalid input is marked');
assert.ok(/addEventListener\(["']submit["']/.test(html), 'the form submit is handled');
assert.ok(/addEventListener\(["']input["']/.test(html), 'edits clear the error state');
assert.ok(/addEventListener\(["']change["']/.test(html), 'the codec switches rerun the calculation');
assert.ok(!/innerHTML/.test(html), 'no markup is assembled from values');
assert.ok(!/fetch\s*\(|XMLHttpRequest|localStorage|sessionStorage|indexedDB|sendBeacon|new Function|eval\s*\(/.test(html),
  'no network, storage or dynamic evaluation');
assert.ok(!/https?:\/\//.test(html), 'no external URLs');
assert.ok(!/<img\b|<iframe\b|@import/.test(html), 'no foreign assets');
assert.ok(!/class="back"|&larr;/.test(html), 'the shell owns the back link');
assert.ok(!/[^\x00-\x7F]/.test(html), 'the page source stays ASCII');
assert.ok(/data-label/.test(html), 'the stacked mobile table uses data labels');
