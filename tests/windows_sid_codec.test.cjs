/* Regression checks for the Windows SID Codec: the MS-DTYP 2.4.2 binary layout and
   2.4.2.1 string syntax, published vectors, the well-known table, a seeded sweep
   against an independent byte model, the catalog cases, page contract and catalog
   integrity. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'windows-sid-codec';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* wsid-core:start */';
const endMarker = '/* wsid-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const coreSource = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\.|localStorage|fetch\(|XMLHttpRequest/.test(coreSource),
  'the core stays free of DOM, storage and network access');
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(coreSource + '\nmodule.exports = WindowsSidCore;', sandbox);
const C = sandbox.module.exports;

const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record missing');
assert.equal(record.name, 'Windows SID Codec');
assert.equal(record.category, 'IT & Networking');
assert.equal(record.subcategory, 'Conversion');
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.equal(record.reviewedAt, null);
assert.equal(record.listed, true);
assert.ok(record.tags.includes('sid') && record.tags.includes('windows'), 'tags name the domain');
assert.ok(record.aliases.length >= 8, 'aliases cover the search spellings');
assert.ok(record.method.length > 1800, 'method records the layout and the limits');
assert.ok(typeof record.guidance === 'string' && record.guidance.length > 60 && record.guidance.length < 500,
  'guidance states the limits in a short banner');
assert.equal(record.sources.length, 6, 'six sources');
for (const source of record.sources) {
  assert.match(source.url, /^https:\/\//, 'source has an https URL');
  assert.ok(source.title.length > 80, 'source title is specific');
}
assert.ok(record.sources.some((source) => source.url.includes('78eb9013')), 'MS-DTYP 2.4.2 is cited');
assert.ok(record.sources.some((source) => source.url.includes('c92a27b1')), 'MS-DTYP 2.4.2.1 is cited');
assert.ok(record.sources.some((source) => source.url.includes('f992ad60')), 'MS-DTYP 2.4.2.2 is cited');
assert.ok(record.sources.some((source) => source.url.includes('sid-components')), 'SID Components is cited');

assert.equal(catalog.tools.length, 3125, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2863, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'IT & Networking').length, 83, 'IT & Networking count');

// The slug, name and aliases must not be shared with another record.
for (const tool of catalog.tools) {
  if (tool.slug === slug) continue;
  const others = [tool.slug, tool.name, ...(tool.aliases || []), ...(tool.tags || [])].map((value) => value.toLowerCase());
  for (const value of [record.name, ...record.aliases]) {
    assert.ok(!others.includes(value.toLowerCase()), `"${value}" collides with ${tool.slug}`);
  }
}

const failure = (input) => {
  try {
    C.calculate(input);
  } catch (error) {
    return error.message;
  }
  return null;
};

// ---- Catalog cases replay exactly ----
const kinds = { golden: 0, boundary: 0, validation: 0 };
for (const testCase of record.testCases) {
  kinds[testCase.kind] = (kinds[testCase.kind] || 0) + 1;
  if (testCase.kind === 'validation') {
    const message = failure(testCase.input);
    assert.ok(message, `${testCase.name}: expected a refusal`);
    assert.ok(message.includes(testCase.expectedError),
      `${testCase.name}: "${message}" does not mention "${testCase.expectedError}"`);
    continue;
  }
  const result = C.calculate(testCase.input);
  for (const [key, expected] of Object.entries(testCase.expected)) {
    assert.equal(result[key], expected, `${testCase.name}: ${key}`);
  }
  assert.equal(result.rows.length, 9, `${testCase.name}: nine result rows`);
}
assert.equal(kinds.golden, 9, 'nine golden cases');
assert.equal(kinds.boundary, 7, 'seven boundary cases');
assert.equal(kinds.validation, 20, 'twenty validation cases');
assert.equal(record.testCases.length, 36, 'thirty-six catalog cases');

// ---- Published layout: revision, count, big-endian authority, little-endian sub-authorities ----
const admins = C.calculate({ direction: 'encode', sid: 'S-1-5-32-544' });
assert.equal(admins.hex, '01 02 00 00 00 00 00 05 20 00 00 00 20 02 00 00', 'the S-1-5-32-544 layout');
assert.equal(admins.sid, 'S-1-5-32-544');
assert.equal(admins.rows[6].value, 'Built-in administrators', 'well-known name row');
assert.equal(admins.rows[5].value, 'not a domain SID', 'no domain split for the built-in alias');
const backToSid = C.calculate({ direction: 'decode', hex: '01 02 00 00 00 00 00 05 20 00 00 00 20 02 00 00' });
assert.equal(backToSid.sid, 'S-1-5-32-544', 'decoding the same bytes returns the SID string');
assert.equal(backToSid.headline, 'S-1-5-32-544');
assert.equal(backToSid.summary, 'Revision 1, 5 (NT authority), 2 sub-authorities, 16 bytes — Built-in administrators.');
assert.equal(C.calculate({ direction: 'encode', sid: 'S-1-1-0' }).hex, '01 01 00 00 00 00 00 01 00 00 00 00', 'Everyone');
assert.equal(C.calculate({ direction: 'encode', sid: 'S-1-0-0' }).hex, '01 01 00 00 00 00 00 00 00 00 00 00', 'Null SID');
assert.equal(C.calculate({ direction: 'encode', sid: 'S-1-5-18' }).hex, '01 01 00 00 00 00 00 05 12 00 00 00', 'Local System, sub 18 = 0x12');
assert.equal(C.calculate({ direction: 'encode', sid: 'S-1-16-4096' }).hex, '01 01 00 00 00 00 00 10 00 10 00 00', 'Low integrity level');

// ---- Domain SID split and well-known names ----
const domain = C.calculate({ direction: 'encode', sid: 'S-1-5-21-1-2-3-512' });
assert.equal(domain.rows[5].value, 'S-1-5-21-1-2-3', 'domain SID is all but the last sub-authority');
assert.equal(domain.rows[4].value, '512', 'the RID is the last sub-authority');
assert.equal(domain.rows[6].value, 'Domain admins (domain RID 512)', 'domain RID name');
const unknownRid = C.calculate({ direction: 'encode', sid: 'S-1-5-21-1-2-3-1000' });
assert.equal(unknownRid.rows[6].value, 'not in the well-known table', 'unknown domain RID stays unnamed');
assert.equal(unknownRid.rows[5].value, 'S-1-5-21-1-2-3', 'domain SID still splits');
const longDomain = C.calculate({ direction: 'encode', sid: 'S-1-5-21-1-2-3-4-5' });
assert.equal(longDomain.rows[5].value, 'not a domain SID', 'six sub-authorities are not the five-part domain form');

// Every well-known entry round-trips to its own name.
const wellKnownKeys = Object.keys(C.WELL_KNOWN);
assert.equal(wellKnownKeys.length, 57, 'the well-known table has 57 entries');
for (const key of wellKnownKeys) {
  const encoded = C.calculate({ direction: 'encode', sid: key });
  const decoded = C.calculate({ direction: 'decode', hex: encoded.hex });
  assert.equal(decoded.sid, key, `${key} round-trips`);
  assert.equal(decoded.rows[6].value, C.WELL_KNOWN[key], `${key} is named from the table`);
}

// ---- Seeded sweep against an independent byte model ----
function referenceSid(authority, subs) {
  const head = authority >= 4294967296
    ? '0x' + BigInt(authority).toString(16).toUpperCase().padStart(12, '0')
    : String(authority);
  return ['S-1', head, ...subs].join('-');
}
function referenceHex(authority, subs) {
  const bytes = [1, subs.length];
  for (let shift = 40; shift >= 0; shift -= 8) bytes.push(Number((BigInt(authority) >> BigInt(shift)) & 255n));
  for (const value of subs) bytes.push(value & 255, (value >>> 8) & 255, (value >>> 16) & 255, (value >>> 24) & 255);
  return bytes.map((byte) => byte.toString(16).toUpperCase().padStart(2, '0')).join(' ');
}
function rng(seed) {
  let state = seed;
  return function () {
    state = (state + 0x6D2B79F5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const random = rng(20261220);
const authorities = [0, 1, 5, 16, 15, 281474976710655, 4294967295, 4294967296, 1099511627776];
for (let trial = 0; trial < 400; trial += 1) {
  const count = 1 + Math.floor(random() * 15);
  const authority = trial % 3 === 0
    ? authorities[trial % authorities.length]
    : Math.floor(random() * 281474976710656);
  const subs = [];
  for (let index = 0; index < count; index += 1) subs.push(Math.floor(random() * 4294967296));
  if (trial % 5 === 0) subs[0] = 0;
  if (trial % 7 === 0) subs[count - 1] = 4294967295;
  const sid = referenceSid(authority, subs);
  const encoded = C.calculate({ direction: 'encode', sid });
  assert.equal(encoded.sid, sid, `trial ${trial}: canonical string`);
  assert.equal(encoded.hex, referenceHex(authority, subs), `trial ${trial}: byte layout`);
  assert.equal(encoded.rows[7].value, (8 + 4 * count) + ' bytes', `trial ${trial}: length row`);
  const decoded = C.calculate({ direction: 'decode', hex: encoded.hex });
  assert.equal(decoded.sid, sid, `trial ${trial}: decode round-trip`);
  assert.equal(decoded.hex, encoded.hex, `trial ${trial}: hex round-trip`);
  assert.equal(decoded.rows[3].value, subs.join(', '), `trial ${trial}: sub-authority values`);
  assert.equal(decoded.rows[4].value, String(subs[count - 1]), `trial ${trial}: RID row`);
}

// ---- Hex input forms, limits and refusals ----
const compact = C.calculate({ direction: 'decode', hex: '01020000000000052000000020020000' });
assert.equal(compact.sid, 'S-1-5-32-544', 'compact hex without a separator');
assert.equal(compact.hex, '01 02 00 00 00 00 00 05 20 00 00 00 20 02 00 00', 'output is spaced uppercase hex');
assert.equal(C.calculate({ direction: 'decode', hex: '0x01,0x02,0x00,0x00,0x00,0x00,0x00,0x05,0x20,0x00,0x00,0x00,0x20,0x02,0x00,0x00' }).sid, 'S-1-5-32-544', '0x prefixed bytes');
assert.equal(C.calculate({ direction: 'decode', hex: '01-02-00-00-00-00-00-05-20-00-00-00-20-02-00-00' }).sid, 'S-1-5-32-544', 'dash separated bytes');
assert.equal(C.calculate({ direction: 'decode', hex: '  01 02 00 00 00 00 00 05 20 00 00 00 20 02 00 00  ' }).sid, 'S-1-5-32-544', 'outer whitespace is trimmed');
assert.equal(C.calculate({ direction: 'encode', sid: '  S-1-5-32-544  ' }).sid, 'S-1-5-32-544', 'trimmed SID string');
const sixParts = C.calculate({ direction: 'encode', sid: 'S-1-5-32-544-1' });
assert.equal(sixParts.sid, 'S-1-5-32-544-1', 'a sixth sub-authority is accepted');
assert.equal(sixParts.rows[5].value, 'not a domain SID', 'the five-part domain rule only applies to five sub-authorities');
assert.match(failure({ direction: 'decode', hex: '01 02 00 00 00 00 00 05 20 00 00 00 20 02 00 00 00' }), /17 were given/);
assert.match(failure({ direction: 'decode', hex: '01 01 ' + '00'.repeat(67) }), /at most 68 bytes/);
assert.match(failure({ direction: 'encode', sid: 'S-1-05-32' }), /leading zero/);
assert.match(failure({ direction: 'encode', sid: 'S-1-5-32-5x' }), /sub-authority/);
assert.match(failure({ direction: 'bogus', hex: '01 01 00 00 00 00 00 05 15 00 00 00' }), /Choose whether/);

// Authority 4 is flagged as unused in both directions.
assert.equal(C.calculate({ direction: 'encode', sid: 'S-1-4-1' }).warnings.length, 1, 'authority 4 warns');
assert.equal(C.calculate({ direction: 'encode', sid: 'S-1-5-21-1-2-3-512' }).warnings.length, 0, 'a normal SID has no warning');
const hexAuthority = C.calculate({ direction: 'encode', sid: 'S-1-0x000000000005-32-544' });
assert.equal(hexAuthority.sid, 'S-1-5-32-544', 'a 0x authority below 2^32 canonicalises to decimal');
assert.equal(hexAuthority.warnings.length, 1, 'and warns about the canonical form');
assert.equal(C.calculate({ direction: 'encode', sid: 'S-1-0xFFFFFFFFFFFF-1' }).sid, 'S-1-0xFFFFFFFFFFFF-1', 'the 0x form above 2^32');

// ---- Page contract ----
assert.match(html, /<label class="f" for="wsid-hex"/);
assert.match(html, /<label class="f" for="wsid-sid"/);
assert.match(html, /aria-pressed="true"/);
assert.match(html, /aria-live="polite"/);
assert.match(html, /min-height:46px/);
assert.match(html, /@media \(max-width:560px\)/);
assert.match(html, /value="01 02 00 00 00 00 00 05 20 00 00 00 20 02 00 00"/);
assert.ok(!/on(?:click|input|change|submit)\s*=/.test(html), 'no inline event handlers');
assert.ok(!/<script[^>]+src=["'][^"']*(?:cdn|googleapis|unpkg)/i.test(html), 'no CDN script');
const inline = html.slice(html.indexOf(startMarker));
assert.ok(!/fetch\(|XMLHttpRequest/.test(inline), 'the page script makes no network calls');
const ids = [...html.matchAll(/\bid="([^"]+)"/g)].map((match) => match[1]);
assert.equal(new Set(ids).size, ids.length, 'no duplicate element ids');

// The shipped samples decode cleanly before any user edits them.
const shippedHex = html.match(/id="wsid-hex"[^>]*value="([^"]+)"/)[1];
const shippedSid = html.match(/id="wsid-sid"[^>]*value="([^"]+)"/)[1];
const shippedDecoded = C.calculate({ direction: 'decode', hex: shippedHex });
assert.equal(shippedDecoded.sid, 'S-1-5-32-544', 'the shipped binary sample is the Administrators SID');
assert.equal(C.calculate({ direction: 'encode', sid: shippedSid }).sid, 'S-1-5-21-1004336348-1177238915-682003330-512', 'the shipped string sample encodes cleanly');

console.log('windows sid codec: 36 catalog cases, 9 golden, 7 boundary, 20 refusals, published vectors, 57 well-known names, 400-trial sweep and page contract pass');
