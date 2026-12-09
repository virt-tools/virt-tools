/* TLS record framing planner: the RFC 8446, 5288, 6655 and 7905 record
   layouts, the framing arithmetic, an independent invariant sweep, the
   catalog replay and the page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'tls-record-framing-planner';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* tls-core:start */';
const endMarker = '/* tls-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(core), 'the core stays free of DOM access');
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = TLSCore;', sandbox);
const C = sandbox.module.exports;

const plain = (value) => JSON.parse(JSON.stringify(value));
const run = (input) => plain(C.plan(input));
const failure = (input) => {
  try { run(input); } catch (error) { return error.message; }
  return null;
};
const input = (payload, maxrecord, mss, mode) =>
  ({ payload: String(payload), maxrecord: String(maxrecord), mss: String(mss), mode });

// ---- Constants from RFC 8446, 5288, 6655 and 7905.
assert.equal(C.HEADER_BYTES, 5, 'the five-byte record header');
assert.equal(C.MAX_PLAINTEXT, 16384, '2^14 plaintext bytes per record');
assert.equal(C.MAX_PAYLOAD, 1073741824, 'the payload cap');
assert.equal(C.MIN_MSS, 64, 'the MSS floor');
assert.equal(C.MAX_MSS, 65495, 'the MSS ceiling');
assert.deepEqual(plain(C.MODES.tls13), { tag: 16, innerType: 1, explicitNonce: 0 });
assert.deepEqual(plain(C.MODES['tls12-gcm']), { tag: 16, innerType: 0, explicitNonce: 8 });
assert.deepEqual(plain(C.MODES['tls12-chacha']), { tag: 16, innerType: 0, explicitNonce: 0 });
assert.deepEqual(plain(C.MODES['tls12-ccm8']), { tag: 8, innerType: 0, explicitNonce: 8 });

// ---- Framing per record: 5-byte header plus the mode's own fields.
assert.equal(C.framingBytes('tls13'), 22);
assert.equal(C.framingBytes('tls12-gcm'), 29);
assert.equal(C.framingBytes('tls12-chacha'), 21);
assert.equal(C.framingBytes('tls12-ccm8'), 21);

// ---- The default sample: 1 MiB in 16 KiB TLS 1.3 records.
const sample = run({ payload: C.DEFAULTS.payload, maxrecord: C.DEFAULTS.maxrecord, mss: C.DEFAULTS.mss, mode: C.DEFAULTS.mode });
assert.equal(sample.payload, 1048576);
assert.equal(sample.records, 64);
assert.equal(sample.framingPerRecord, 22);
assert.equal(sample.framingTotal, 1408);
assert.equal(sample.wireBytes, 1049984);
assert.equal(sample.lastRecordBytes, 16384);
assert.equal(sample.fullRecordWire, 16406);
assert.equal(sample.lastRecordWire, 16406);
assert.equal(sample.segments, 720);
assert.equal(sample.recordsPerSegment, 0);
assert.equal(sample.segmentsPerRecord, 12);
assert.equal(sample.expansionPercent, 0.134277);
assert.equal(sample.headline, '1,049,984 bytes on the wire');
assert.equal(sample.subline, '64 records \u00b7 1,408 bytes of framing (0.134277%)');
assert.deepEqual(sample.notes, [
  'A maximum-size record is 16,406 bytes on the wire, so it does not fit in one 1,460-byte segment; each record spans 12 segments and segment boundaries fall inside records.'
]);

// ---- The four protections differ only by their framing.
const gcm = run(input(100000, 16384, 1460, 'tls12-gcm'));
const chacha = run(input(100000, 16384, 1460, 'tls12-chacha'));
const ccm8 = run(input(100000, 16384, 1460, 'tls12-ccm8'));
const tls13 = run(input(100000, 16384, 1460, 'tls13'));
assert.equal(gcm.records, 7);
assert.equal(gcm.lastRecordBytes, 1696);
assert.equal(gcm.wireBytes, 100203);
assert.equal(gcm.segments, 69);
assert.equal(chacha.wireBytes, 100000 + 7 * 21);
assert.equal(ccm8.wireBytes, 100000 + 7 * 21);
assert.equal(tls13.wireBytes, 100000 + 7 * 22);
assert.equal(gcm.wireBytes - chacha.wireBytes, 56, 'GCM sends eight explicit nonce bytes per record');

// ---- Independent invariants over a sweep: no arithmetic is copied from the page.
const payloads = [1, 2, 1000, 16383, 16384, 16385, 32768, 50000, 999999, 1048576, 1048577, 3000000, 1073741824];
const maxRecords = [1, 64, 500, 1400, 1024, 16384];
const msses = [64, 536, 1200, 1460, 9000, 65495];
let swept = 0;
for (const payload of payloads){
  for (const maxRecord of maxRecords){
    for (const mss of msses){
      for (const mode of Object.keys(C.MODES)){
        const result = run(input(payload, maxRecord, mss, mode));
        const frames = C.framingBytes(mode);
        const records = Math.floor((payload - 1) / maxRecord) + 1;
        assert.equal(result.records, records, 'record count');
        assert.equal(result.framingPerRecord, frames, 'framing per record');
        assert.equal(result.framingTotal, records * frames, 'framing total');
        assert.equal(result.wireBytes, payload + records * frames, 'wire bytes');
        assert.equal(result.wireBytes - result.payload, result.framingTotal, 'wire minus payload');
        assert.ok(result.lastRecordBytes >= 1 && result.lastRecordBytes <= maxRecord, 'last record fits');
        assert.equal((records - 1) * maxRecord + result.lastRecordBytes, payload, 'records cover the payload');
        assert.equal(result.lastRecordWire, result.lastRecordBytes + frames, 'last record wire size');
        assert.equal(result.fullRecordWire, maxRecord + frames, 'full record wire size');
        assert.equal(result.segments, Math.floor((result.wireBytes - 1) / mss) + 1, 'segment count');
        assert.ok(result.recordsPerSegment * result.fullRecordWire <= mss, 'whole records fit the MSS');
        assert.ok((result.recordsPerSegment + 1) * result.fullRecordWire > mss, 'no extra whole record fits');
        assert.equal(result.segmentsPerRecord, Math.floor((result.fullRecordWire - 1) / mss) + 1, 'segments per record');
        if (result.recordsPerSegment === 0){
          assert.equal(result.segmentsPerRecord, Math.ceil(result.fullRecordWire / mss), 'a record spans segments');
        }
        assert.ok(Math.abs(result.expansionPercent - (result.framingTotal * 100 / payload)) < 1e-6,
          'expansion is the framing share of the payload');
        assert.ok(result.notes.length >= 1 && result.notes.length <= 3, 'notes stay short');
        swept += 1;
      }
    }
  }
}

// ---- Boundary behaviour at the record edge.
const exactly = run(input(16384, 16384, 1460, 'tls13'));
assert.equal(exactly.records, 1, 'the limit itself is one record');
assert.equal(exactly.wireBytes, 16406);
assert.ok(exactly.notes.includes('The payload is exactly one record.'));
const past = run(input(16385, 16384, 1460, 'tls13'));
assert.equal(past.records, 2, 'one byte past the limit opens a second record');
assert.equal(past.lastRecordBytes, 1);
assert.equal(past.wireBytes, 16429);
assert.match(past.notes[0], /^The last record carries 1 byte/);
const tiny = run(input(1, 1, 64, 'tls13'));
assert.equal(tiny.records, 1);
assert.equal(tiny.wireBytes, 23);
assert.equal(tiny.recordsPerSegment, 2, 'two 23-byte records fit a 64-byte segment');
assert.equal(tiny.expansionPercent, 2200);
const many = run(input(1073741824, 16384, 1460, 'tls13'));
assert.equal(many.records, 65536);
assert.equal(many.wireBytes, 1075183616);
assert.equal(many.segments, 736428);

// ---- Refusals name the field and are the page's own messages.
assert.equal(failure(input('', 16384, 1460, 'tls13')), 'Enter the payload size.');
assert.equal(failure(input('1,024', 16384, 1460, 'tls13')), 'The payload size must be a whole number of bytes.');
assert.equal(failure(input('0', 16384, 1460, 'tls13')), 'The payload must be at least 1 byte.');
assert.equal(failure(input('1073741825', 16384, 1460, 'tls13')), 'The payload must be at most 1,073,741,824 bytes.');
assert.equal(failure(input('12.5', 16384, 1460, 'tls13')), 'The payload size must be a whole number of bytes.');
assert.equal(failure(input('-5', 16384, 1460, 'tls13')), 'The payload size must be a whole number of bytes.');
assert.equal(failure(input(100, '', 1460, 'tls13')), 'Enter the maximum plaintext per record.');
assert.equal(failure(input(100, 0, 1460, 'tls13')), 'The maximum plaintext per record must be between 1 and 16,384 bytes.');
assert.equal(failure(input(100, 16385, 1460, 'tls13')), 'The maximum plaintext per record must be between 1 and 16,384 bytes.');
assert.equal(failure(input(100, 16384, 63, 'tls13')), 'The TCP MSS must be between 64 and 65,495 bytes.');
assert.equal(failure(input(100, 16384, 65496, 'tls13')), 'The TCP MSS must be between 64 and 65,495 bytes.');
assert.equal(failure(input(100, 16384, 1460, 'tls10')), 'The record protection "tls10" is not one of the four modelled modes.');

// ---- The catalog record and its cases agree with the core.
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const pageDirs = fs.readdirSync(path.join(root, 'frontend', 'tools'), { withFileTypes: true })
  .filter((entry) => entry.isDirectory()).length;
assert.equal(catalog.tools.filter((tool) => tool.listed !== false).length, pageDirs,
  'every listed tool record has a page');
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record missing');
assert.equal(record.name, 'TLS Record Framing Planner');
assert.equal(record.category, 'Networking');
assert.equal(record.subcategory, 'Estimation & calculation');
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.equal(record.listed, true);
assert.equal(record.reviewedAt, null);
assert.equal(record.added, '2026-12-09T06:40:00Z');
assert.ok(record.method.includes('RFC 8446'), 'method names the TLS 1.3 record layer');
assert.ok(record.method.includes('RFC 5288'), 'method names the TLS 1.2 AES-GCM layout');
assert.ok(record.method.includes('browser'), 'method documents local execution');
assert.ok(record.guidance.length > 150, 'guidance covers the limits');
assert.ok(record.guidance.length < 600, 'guidance stays short enough for the banner');
assert.equal(record.sources.length, 5, 'five sources are cited');
assert.ok(record.sources.every((source) => /^https:\/\//.test(source.url)), 'sources carry fetched URLs');
const kinds = (kind) => record.testCases.filter((testCase) => testCase.kind === kind).length;
assert.equal(record.testCases.length, 28, 'catalog case count');
assert.equal(kinds('golden'), 8, 'eight golden cases');
assert.equal(kinds('boundary'), 8, 'eight boundary cases');
assert.equal(kinds('validation'), 12, 'twelve validation cases');

let checked = 0;
for (const testCase of record.testCases){
  const data = {
    payload: testCase.input.payload,
    maxrecord: testCase.input.maxrecord,
    mss: testCase.input.mss,
    mode: testCase.input.mode
  };
  if (testCase.kind === 'validation'){
    assert.equal(failure(data), testCase.expectedError, testCase.name);
    continue;
  }
  const actual = run(data);
  for (const [key, expected] of Object.entries(testCase.expected)){
    assert.deepEqual(actual[key], expected, testCase.name + ' ' + key);
    checked += 1;
  }
}

// The new record's slug, name and aliases must not collide with any other record.
const keyOwners = new Map();
for (const tool of catalog.tools){
  for (const key of [tool.slug, tool.name].concat(tool.aliases || [])){
    const folded = String(key).toLowerCase();
    if (!keyOwners.has(folded)) keyOwners.set(folded, new Set());
    keyOwners.get(folded).add(tool.slug);
  }
}
for (const key of [record.slug, record.name].concat(record.aliases)){
  assert.deepEqual(Array.from(keyOwners.get(String(key).toLowerCase())), [slug], 'catalog key is unique: ' + key);
}
assert.equal(new Set(record.aliases).size, record.aliases.length, 'aliases are internally unique');
assert.equal(new Set(record.tags).size, record.tags.length, 'tags are internally unique');
for (const tag of ['networking', 'tls', 'record-layer', 'framing']){
  assert.ok(record.tags.includes(tag), 'new tag present: ' + tag);
}
assert.equal(catalog.tools.length, 2851, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2590, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Networking').length, 71, 'Networking count');

// ---- Page contract: shared assets, labelled controls, no storage or network.
const markupIds = [...html.matchAll(/\sid="([^"]+)"/g)].map((match) => match[1]);
assert.equal(new Set(markupIds).size, markupIds.length, 'no duplicate element ids');
const requestedIds = [...html.matchAll(/getElementById\("([^"]+)"\)/g)].map((match) => match[1]);
assert.ok(requestedIds.length >= 8, 'the page looks up its controls');
for (const id of requestedIds) assert.ok(markupIds.includes(id), 'script looks up a missing element id: ' + id);
for (const id of ['payload', 'maxrecord', 'mss', 'mode']){
  assert.ok(new RegExp('<label for="' + id + '">').test(html), 'labelled control: ' + id);
}
assert.ok(/<select id="mode">/.test(html), 'the protection is a select');
for (const value of ['tls13', 'tls12-gcm', 'tls12-chacha', 'tls12-ccm8']){
  assert.ok(new RegExp('value="' + value + '"').test(html), 'mode offered: ' + value);
}
assert.equal((html.match(/<input /g) || []).length, 3, 'three numeric inputs');
assert.ok(/aria-live="polite"/.test(html), 'results are announced');
assert.ok(/role="alert"/.test(html), 'errors are announced');
assert.equal((html.match(/<caption>/g) || []).length, 1, 'the table is captioned');
assert.ok(/<th scope="row">/.test(html), 'the table carries row headers');
assert.ok(/\/assets\/style\.css/.test(html), 'shared stylesheet');
assert.ok(/\/assets\/theme-init\.js/.test(html) && /\/assets\/app\.js/.test(html), 'shared scripts');
assert.ok(/<main>/.test(html) && /<h1>/.test(html), 'landmark and heading');
assert.ok(/min-height:44px/.test(html), 'controls keep a touch-sized target');
assert.ok(/focus-visible/.test(html), 'keyboard focus is visible');
assert.ok(/max-width:100%/.test(html), 'the selects do not outgrow their cells');
assert.ok(/var\(--on-accent/.test(html), 'the primary button uses the on-accent token');
assert.equal((html.match(/<form /g) || []).length, 1, 'one form');
assert.ok(!/fetch\s*\(|XMLHttpRequest|localStorage|sessionStorage|indexedDB|sendBeacon|new Function|eval\s*\(/.test(html),
  'no network, storage or dynamic evaluation');
assert.ok(!/https?:\/\//.test(html), 'no external URLs');
assert.ok(!/<img\b|<iframe\b|@import/.test(html), 'no foreign assets');
assert.ok(!/[^\x00-\x7F]/.test(html), 'the page source stays ASCII');
assert.ok(html.includes('RFC 8446') && html.includes('RFC 5288') && html.includes('RFC 7905'),
  'the method names the standards');
assert.ok(checked > 80, 'the catalog replays more than eighty field expectations');

console.log('tls-record-framing-planner: all checks passed (' + swept + ' sweep cases, ' + checked + ' catalog fields)');
