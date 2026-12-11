/* ADS-B message decoder: the 112-bit frame, the type-code branches, CPR position
   decoded forwards and backwards, the parser refusals, the catalog replay and the
   page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'ads-b-message-decoder';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* adsb-core:start */';
const endMarker = '/* adsb-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(core), 'the core stays free of DOM access');
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = AdsBCore;', sandbox);
const C = sandbox.module.exports;

const plain = (value) => JSON.parse(JSON.stringify(value));
const run = (text, refLat, refLon) => plain(C.decode(text, { refLat, refLon }));
const failure = (text, refLat, refLon) => {
  try { C.decode(text, { refLat, refLon }); } catch (error) { return error.message; }
  return null;
};
const close = (actual, expected, tolerance, label) => {
  assert.equal(typeof actual, 'number', label + ': not a number');
  assert.ok(Math.abs(actual - expected) <= tolerance, label + ': ' + actual + ' vs ' + expected);
};

// ---- An independent model of the frame: bits by BigInt shifts, the CPR encoder
// ---- (the forward direction the aircraft uses), and a field reader written from
// ---- the published tables rather than from the page's helpers.
const CHARSET = '#ABCDEFGHIJKLMNOPQRSTUVWXYZ##### ###############0123456789######';
const NZ = 15;

function bits(value, width) {
  return value.toString(2).padStart(width, '0');
}

function hexToBits(hex) {
  return [...hex].map((digit) => bits(parseInt(digit, 16), 4)).join('');
}

function field(hex, first, last) {
  // 1-based inclusive message bit positions, as the tables number them.
  return parseInt(hexToBits(hex).slice(first - 1, last), 2);
}

function mod(value, span) {
  return value - span * Math.floor(value / span);
}

function zones(lat) {
  if (lat === 0) return 59;
  if (Math.abs(lat) === 87) return 2;
  if (Math.abs(lat) > 87) return 1;
  const inner = 1 - (1 - Math.cos(Math.PI / (2 * NZ))) / Math.cos(Math.PI * lat / 180) ** 2;
  return Math.floor((2 * Math.PI) / Math.acos(Math.min(1, Math.max(-1, inner))));
}

function encodeCpr(lat, lon, odd, surface) {
  const span = surface ? 90 : 360;
  const i = odd ? 1 : 0;
  const dlat = span / (60 - i);
  const yz = Math.floor(131072 * mod(lat, dlat) / dlat + 0.5) % 131072;
  const rlat = dlat * (Math.floor(lat / dlat) + yz / 131072);
  const n = Math.max(zones(rlat) - i, 1);
  const dlon = span / n;
  const xz = Math.floor(131072 * mod(lon, dlon) / dlon + 0.5) % 131072;
  return { yz, xz };
}

function airMessage(lat, lon, odd, altitude, icao) {
  const { yz, xz } = encodeCpr(lat, lon, odd, false);
  const n = (altitude + 1000) / 25;
  const ac = ((n & 0x7F0) << 1) | 0x10 | (n & 0x0F);
  const me = '01011' + '000' + bits(ac, 12) + '0' + (odd ? '1' : '0')
    + bits(yz, 17) + bits(xz, 17);
  assert.equal(me.length, 56);
  return build(me, icao || 'ABCDEF');
}

function build(me, icao) {
  const head = '10001' + '101' + bits(parseInt(icao, 16), 24) + me + '0'.repeat(24);
  assert.equal(head.length, 112);
  return [...head.match(/[01]{4}/g)].map((nibble) => parseInt(nibble, 2).toString(16).toUpperCase()).join('');
}

// ---- The constants the page publishes.
assert.equal(C.MAX_MESSAGES, 200);
assert.equal(C.CHARSET.length, 64);
assert.equal(C.CHARSET.charAt(32), ' ');
assert.equal(C.CHARSET.charAt(1), 'A');
assert.equal(C.CHARSET.charAt(48), '0');
assert.equal(C.nl(0), 59);
assert.equal(C.nl(87), 2);
assert.equal(C.nl(-87), 2);
assert.equal(C.nl(88), 1);
assert.equal(C.nl(-90), 1);
assert.equal(C.nl(52.25720214843750), 36);
assert.equal(C.nl(52.26578017412606), 36);

// ---- The published examples from "The 1090 MHz Riddle".
const airEven = '8D40621D58C382D690C8AC2863A7';
const airOdd = '8D40621D58C386435CC412692AD6';

const klm = run('8D4840D6202CC371C32CE0576098');
assert.equal(klm.messages[0].callsign, 'KLM1023');
assert.equal(klm.messages[0].category, 'No category information');
assert.equal(klm.messages[0].icao, '4840D6');
assert.equal(klm.messages[0].df, 17);
assert.equal(klm.messages[0].capability, 5);
assert.equal(klm.messages[0].typeCode, 4);
assert.equal(klm.messages[0].kind, 'identification');
assert.equal(field('8D4840D6202CC371C32CE0576098', 33, 37), 4, 'type code sits at bits 33 to 37');
assert.equal(field('8D4840D6202CC371C32CE0576098', 9, 32).toString(16).toUpperCase(), '4840D6');

const even = plain(C.decodeMessage(airEven, 0));
const odd = plain(C.decodeMessage(airOdd, 1));
assert.equal(even.altitudeFt, 38000);
assert.equal(even.altitudeSource, 'baro');
assert.equal(even.odd, false);
assert.equal(odd.odd, true);
close(even.latCpr, 93000 / 131072, 1e-12, 'lat cpr even');
close(even.lonCpr, 51372 / 131072, 1e-12, 'lon cpr even');
close(odd.latCpr, 74158 / 131072, 1e-12, 'lat cpr odd');
close(odd.lonCpr, 50194 / 131072, 1e-12, 'lon cpr odd');

// The book decodes the pair with the even frame newest to 52.25720 / 3.91937.
const sea = run(airOdd + '\n' + airEven);
assert.equal(sea.fixes.length, 1);
assert.equal(sea.fixes[0].method, 'global');
assert.equal(sea.fixes[0].newestFrame, 'even');
close(sea.fixes[0].lat, 52.25720214843750, 1e-9, 'global latitude');
close(sea.fixes[0].lon, 3.91937255859375, 1e-9, 'global longitude');
assert.equal(sea.fixes[0].altitudeFt, 38000);
// With the odd frame newest the other solution of the same pair is reported.
const seaOdd = run(airEven + '\n' + airOdd);
assert.equal(seaOdd.fixes[0].newestFrame, 'odd');
close(seaOdd.fixes[0].lat, 52.26578017412606, 1e-9, 'odd-newest latitude');
// One frame plus a reference position lands on the same spot.
const local = run(airEven, 52.258, 3.918);
assert.equal(local.fixes[0].method, 'local');
close(local.fixes[0].lat, 52.25720214843750, 1e-9, 'local latitude');
close(local.fixes[0].lon, 3.91937255859375, 1e-9, 'local longitude');

const surfacePair = run('8C4841753AAB238733C8CD4020B1\n8C4841753A8A35323FAEBDAC702D', 51.990, 4.375);
close(surfacePair.fixes[0].lat, 52.320607072215964, 1e-9, 'surface latitude');
close(surfacePair.fixes[0].lon, 4.734734671456474, 1e-9, 'surface longitude');
assert.equal(surfacePair.fixes[0].kind, 'surface');
assert.equal(surfacePair.messages[0].movementKt, 18);
assert.equal(surfacePair.messages[1].movementKt, 16);

const surfaceOne = run('8C4841753A9A153237AEF0F275BE', 51.990, 4.375);
close(surfaceOne.fixes[0].lat, 52.32056051997815, 1e-9, 'surface local latitude');
close(surfaceOne.fixes[0].lon, 4.735735212053584, 1e-9, 'surface local longitude');
assert.equal(surfaceOne.messages[0].movementKt, 17);
assert.equal(surfaceOne.messages[0].trackDeg, 92.8125);

const velA = run('8D485020994409940838175B284F').messages[0];
close(velA.speedKt, 159.20113064925135, 1e-9, 'ground speed');
close(velA.trackDeg, 182.8803775528476, 1e-9, 'ground track');
assert.equal(velA.verticalRateFpm, -832);
assert.equal(velA.gnssBaroDiffFt, 550);
assert.equal(velA.subtype, 1);
const velB = run('8DA05F219B06B6AF189400CBC33F').messages[0];
assert.equal(velB.airspeedKt, 375);
assert.equal(velB.airspeedType, 'TAS');
close(velB.headingDeg, 243.984375, 1e-9, 'magnetic heading');
assert.equal(velB.verticalRateFpm, -2304);
assert.equal(velB.gnssBaroDiffFt, null);

// ---- A forward/backward sweep: positions encoded by the independent model are
// ---- decoded back by the page, in both hemispheres and across zone boundaries.
let seed = 20261211;
const random = () => {
  seed |= 0; seed = (seed + 0x6D2B79F5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};
const pick = (lo, hi) => lo + random() * (hi - lo);
for (let index = 0; index < 400; index += 1) {
  const lat = pick(-86.8, 86.8);
  const lon = pick(-179.9, 179.9);
  const altitude = 1000 + Math.round(pick(0, 40000) / 25) * 25;
  const evenMsg = airMessage(lat, lon, false, altitude);
  const oddMsg = airMessage(lat, lon, true, altitude);
  const result = run(evenMsg + '\n' + oddMsg);
  assert.equal(result.fixes.length, 1, 'one fix for case ' + index);
  // One quantisation step of the grid the odd (newer) frame uses.
  const latStep = 360 / 60 / 131072;
  const lonStep = 360 / (Math.max(zones(lat) - 1, 1) * 131072);
  close(result.fixes[0].lat, lat, latStep, 'sweep latitude ' + index);
  close(result.fixes[0].lon, lon, lonStep, 'sweep longitude ' + index);
  assert.equal(result.messages[0].altitudeFt, altitude, 'sweep altitude ' + index);
  // The same even frame placed from a reference 0.4 degrees away.
  const placed = run(evenMsg, lat + 0.4, lon + 0.4);
  assert.equal(placed.fixes[0].method, 'local');
  close(placed.fixes[0].lat, lat, latStep, 'local sweep latitude ' + index);
  close(placed.fixes[0].lon, lon, lonStep, 'local sweep longitude ' + index);
}

// ---- Surface movement quantisation, read back from the page's own encoder.
const movements = [[0, null], [1, 0], [2, 0.125], [8, 0.875], [9, 1], [12, 1.75],
  [13, 2], [38, 14.5], [39, 15], [93, 69], [94, 70], [108, 98], [109, 100],
  [123, 170], [124, 175], [125, null], [127, null]];
for (const [code, knots] of movements) {
  const decoded = plain(C.movementKt(code));
  assert.equal(decoded.kt, knots, 'movement code ' + code);
}

// ---- Parsing: separators, case, and the refusals in the page's own words.
assert.deepEqual(plain(C.parseText('8d4840d6202cc371c32ce0576098')), ['8D4840D6202CC371C32CE0576098']);
assert.deepEqual(plain(C.parseText('*8D485020994409940838175B284F;')), ['8D485020994409940838175B284F']);
assert.deepEqual(plain(C.parseText('8D4840D6202CC371C32CE0576098 8D485020994409940838175B284F')).length, 2);
assert.deepEqual(plain(C.parseText('8D4840D6202CC371C32CE0576098\n8D485020994409940838175B284F')).length, 2);
assert.equal(failure(''), 'Paste at least one 28-digit hexadecimal ADS-B message, such as 8D40621D58C382D690C8AC2863A7.');
assert.equal(failure('   '), 'Paste at least one 28-digit hexadecimal ADS-B message, such as 8D40621D58C382D690C8AC2863A7.');
assert.equal(failure('8D40621D58C382D690C8AC2863AG'), 'Message 1 contains G, which is not a hexadecimal digit.');
assert.equal(failure('8D40621D58C382D690C8AC2863A'), 'Message 1 is 27 hexadecimal digits; an extended squitter is exactly 28 (112 bits).');
assert.equal(failure(airEven, '52.2', ''), 'Give both a reference latitude and a reference longitude, or leave both empty.');
assert.equal(failure(airEven, '91', '3.9'), 'The reference latitude must be a number between -90 and 90 degrees.');
assert.equal(failure(airEven, '52.2', '-181'), 'The reference longitude must be a number between -180 and 180 degrees.');
assert.equal(failure(Array(201).fill('8D485020994409940838175B284F').join(' ')),
  'This decoder reads at most 200 messages at a time; 201 were pasted.');
assert.ok(C.parseText(Array(200).fill('8D485020994409940838175B284F').join(' ')).length === 200, 'the limit itself is allowed');

// ---- Other type codes and the frames this page refuses to read.
const df18 = run('904840D6202CC371C32CE0576098');
assert.equal(df18.messages[0].df, 18);
assert.equal(df18.messages[0].cf, 0);
assert.equal(df18.messages[0].callsign, 'KLM1023');
const df20 = run('A04840D6202CC371C32CE0576098');
assert.equal(df20.messages[0].kind, 'unsupported');
assert.equal(df20.messages[0].typeName, 'Downlink format 20');
assert.equal(df20.messages[0].typeCode, null);
const gnss = plain(C.decodeMessage(build('10100' + '000' + bits(3128, 12) + '0' + '0' + '0'.repeat(34), 'ABCDEF'), 0));
assert.equal(gnss.altitudeSource, 'gnss');
assert.equal(gnss.altitudeM, 3128);
assert.equal(gnss.altitudeFt, null);
const qzero = plain(C.altitudeOf(0xC08, 11));
assert.equal(qzero.feet, null);
assert.equal(qzero.note, 'Gillham-coded altitude (Q=0) is not decoded');
assert.equal(plain(C.altitudeOf(0, 11)).note, 'barometric altitude not available');
assert.equal(plain(C.altitudeOf(0x10, 11)).feet, -1000);
assert.equal(plain(C.categoryOf(3, 6)), 'Unmanned aerial vehicle');
assert.equal(plain(C.categoryOf(2, 1)), 'Surface emergency vehicle');
assert.equal(plain(C.categoryOf(1, 7)), 'Reserved');
assert.equal(plain(C.categoryOf(4, 0)), 'No category information');

// A pair whose two frames imply a latitude off the Earth makes no fix.
const mismatch = run(airEven + '\n' + airMessage(86.5, 3.9, true, 30000, '40621D'));
assert.equal(mismatch.fixes.length, 0);
assert.equal(mismatch.warnings.length, 1);
assert.ok(mismatch.warnings[0].includes('off the Earth'));
// A pair whose two frames fall in different longitude zones makes no fix either.
const zonePair = run('8D40621D589B8063A220B4000000\n8D40621D589B84E0378674000000');
assert.equal(zonePair.fixes.length, 0);
assert.equal(zonePair.warnings.length, 1);
assert.ok(zonePair.warnings[0].includes('different CPR longitude zones'), zonePair.warnings[0]);
// A surface pair without a reference is refused rather than guessed.
const noRef = run('8C4841753AAB238733C8CD4020B1\n8C4841753A8A35323FAEBDAC702D');
assert.equal(noRef.fixes.length, 0);
assert.equal(noRef.warnings.length, 1);
assert.ok(noRef.warnings[0].includes('needs a reference latitude'));
// One airborne frame without a reference waits for its pair.
const waiting = run(airEven);
assert.equal(waiting.fixes.length, 0);
assert.equal(waiting.messages[0].note, 'waiting for the opposite frame');

// ---- The catalog record and its cases replay field by field.
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record present');
assert.equal(record.name, 'ADS-B Message Decoder');
assert.equal(record.category, 'Communications Engineering');
assert.equal(record.subcategory, 'Packet analysis');
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.equal(record.listed, true);
assert.ok(record.added >= '2026-12-11', 'added date');
assert.equal(record.sources.length, 3, 'three fetched citations');
for (const source of record.sources) {
  assert.ok(/^https:\/\/mode-s\.org\/1090mhz\/content\/ads-b\//.test(source.url), 'citation URL: ' + source.url);
  assert.ok(source.title.includes('1090 MHz Riddle'), 'the citation names the book');
}
assert.ok(record.description.length > 80 && record.description.length < 240);
assert.ok(record.method.length > 1500, 'the method explains the layout and the arithmetic');
assert.equal(new Set(record.tags).size, record.tags.length, 'tags are internally unique');
for (const tag of ['communications-engineering', 'ads-b', 'mode-s', 'cpr', 'decoder']) {
  assert.ok(record.tags.includes(tag), 'new tag present: ' + tag);
}
assert.equal(record.aliases.length, 8);
assert.ok(Array.isArray(record.testCases) && record.testCases.length >= 30, 'test cases present');

function resolve(result, target) {
  let node = result;
  for (const part of target.split('.')) {
    node = Array.isArray(node) ? (part === 'length' ? node.length : node[Number(part)]) : node[part];
  }
  return node;
}

const counts = { golden: 0, boundary: 0, validation: 0 };
let checked = 0;
for (const testCase of record.testCases) {
  counts[testCase.kind] = (counts[testCase.kind] || 0) + 1;
  const input = testCase.input;
  if (testCase.expectedError) {
    assert.equal(failure(input.text, input.refLat, input.refLon), testCase.expectedError, testCase.name);
    continue;
  }
  const result = run(input.text, input.refLat, input.refLon);
  for (const [target, expected] of Object.entries(testCase.expected)) {
    const actual = resolve(result, target);
    if (typeof expected === 'number' && typeof actual === 'number') {
      assert.ok(Math.abs(actual - expected) <= 1e-9 * Math.max(1, Math.abs(expected)),
        `${testCase.name}: ${target} ${actual} vs ${expected}`);
    } else {
      assert.deepEqual(actual, expected, `${testCase.name}: ${target}`);
    }
    checked += 1;
  }
}
assert.ok(counts.golden >= 5 && counts.boundary >= 12 && counts.validation >= 4, JSON.stringify(counts));

// ---- Counts the release ships.
assert.equal(catalog.tools.length, 2897, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2635, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Communications Engineering').length, 73,
  'Communications Engineering count');

// ---- Page contract: shared assets, labelled controls, no storage or network.
const markupIds = [...html.matchAll(/\sid="([^"]+)"/g)].map((match) => match[1]);
assert.equal(new Set(markupIds).size, markupIds.length, 'no duplicate element ids');
const requestedIds = [...html.matchAll(/getElementById\("([^"]+)"\)/g)].map((match) => match[1]);
assert.ok(requestedIds.length >= 7, 'the page looks up its controls');
for (const id of requestedIds) assert.ok(markupIds.includes(id), 'script looks up a missing element id: ' + id);
assert.ok(/<label for="messages">/.test(html) && /<textarea id="messages"/.test(html), 'the message box is labelled');
assert.ok(/<label for="ref-lat">/.test(html) && /<input id="ref-lat"/.test(html), 'the latitude has a label');
assert.ok(/<label for="ref-lon">/.test(html) && /<input id="ref-lon"/.test(html), 'the longitude has a label');
assert.ok(/aria-live="polite"/.test(html), 'results are announced');
assert.ok(/role="alert"/.test(html), 'errors are announced');
assert.ok(/\/assets\/style\.css/.test(html), 'shared stylesheet');
assert.ok(/\/assets\/theme-init\.js/.test(html) && /\/assets\/app\.js/.test(html), 'shared scripts');
assert.ok(/<main>/.test(html) && /<h1>/.test(html), 'landmark and heading');
assert.ok(/min-height:44px/.test(html), 'controls keep a touch-sized target');
assert.ok(/focus-visible/.test(html), 'keyboard focus is visible');
assert.ok(/overflow-wrap:anywhere/.test(html), 'long values wrap instead of clipping');
assert.ok(/overflow-x:auto/.test(html), 'the message table scrolls on a narrow screen');
assert.ok(!/class="back"/.test(html), 'the shell injects the breadcrumb, so no page back link');
assert.ok(!/fetch\s*\(|XMLHttpRequest|localStorage|sessionStorage|indexedDB|sendBeacon|new Function|eval\s*\(/.test(html),
  'no network, storage or dynamic evaluation');
assert.ok(!/https?:\/\//.test(html), 'no external URLs');
assert.ok(!/<img\b|<iframe\b|@import/.test(html), 'no foreign assets');
assert.ok(!/[^\x00-\x7F]/.test(html), 'the page source stays ASCII');

console.log('ads-b message decoder: ' + record.testCases.length + ' catalog cases ('
  + counts.golden + ' golden, ' + counts.boundary + ' boundary, ' + counts.validation + ' validation), '
  + checked + ' replayed fields, 400 encoded positions and the page contract pass');
