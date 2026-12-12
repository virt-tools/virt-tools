/* EDID monitor capability decoder: the field offsets, the checksums, the
   CTA-861 data blocks, the exact rejection messages, the page contract and
   every catalog case. The builder below encodes EDIDs from the documented
   byte positions, independently of the page's decoder. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'edid-monitor-capability-decoder';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* edid-core:start */';
const endMarker = '/* edid-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const coreText = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(coreText), 'the core stays free of DOM access');
const sandbox = { Math, Number, String, Object, JSON, RegExp, Array, module: {} };
vm.createContext(sandbox);
vm.runInContext(coreText + '\nmodule.exports = EdidCore;', sandbox);
const C = sandbox.module.exports;

const decodeHex = (hex) => C.decode(hex);
const failure = (hex) => {
  try { C.decode(hex); } catch (error) { return error.message; }
  return null;
};

// ---- An independent encoder, written from the byte map, not the decoder.
function checksum(bytes) {
  let sum = 0;
  for (let i = 0; i < 127; i += 1) sum = (sum + bytes[i]) & 0xFF;
  bytes[127] = (256 - sum) & 0xFF;
  return bytes;
}

function mfgWord(text) {
  let v = 0;
  for (const ch of text) v = (v << 5) | (ch.charCodeAt(0) - 64);
  return v;
}

function descriptor(text, tag) {
  const b = Buffer.alloc(18, 0);
  b[3] = tag;
  Buffer.from(text.slice(0, 13), 'ascii').copy(b, 5);
  if (text.length < 13) { b[5 + text.length] = 0x0A; b.fill(0x20, 6 + text.length, 18); }
  return b;
}

function rangeDescriptor(minV, maxV, minH, maxH, clock10) {
  const b = Buffer.alloc(18, 0);
  b[3] = 0xFD;
  b[5] = minV; b[6] = maxV; b[7] = minH; b[8] = maxH; b[9] = clock10;
  b[10] = 0x01; b[11] = 0x0A;
  b.fill(0x20, 12, 18);
  return b;
}

function timingDescriptor(options) {
  const b = Buffer.alloc(18, 0);
  const clock = options.clock10;
  b[0] = clock & 0xFF;
  b[1] = (clock >> 8) & 0xFF;
  b[2] = options.ha & 0xFF;
  b[3] = options.hb & 0xFF;
  b[4] = ((options.ha >> 8) << 4) | (options.hb >> 8);
  b[5] = options.va & 0xFF;
  b[6] = options.vb & 0xFF;
  b[7] = ((options.va >> 8) << 4) | (options.vb >> 8);
  b[8] = 0x58; b[9] = 0x2C; b[10] = 0x45; b[11] = 0x00;
  b[12] = options.hmm & 0xFF; b[13] = options.vmm & 0xFF;
  b[14] = ((options.hmm >> 8) << 4) | (options.vmm >> 8);
  b[17] = options.flags == null ? 0x1E : options.flags;
  return b;
}

function buildBase(options) {
  const o = options;
  const b = Buffer.alloc(128, 0);
  Buffer.from([0x00, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0x00]).copy(b, 0);
  const word = mfgWord(o.mfg);
  b[8] = word >> 8; b[9] = word & 0xFF;
  b[10] = o.product & 0xFF; b[11] = (o.product >> 8) & 0xFF;
  b.writeUInt32LE(o.serial >>> 0, 12);
  b[16] = o.week; b[17] = (o.year - 1990) & 0xFF;
  b[18] = 1; b[19] = o.version || 4;
  b[20] = o.digital === false ? 0x18 : (0x80 | ((o.depth || 2) << 4) | (o.iface || 5));
  b[21] = o.hcm; b[22] = o.vcm; b[23] = o.gamma == null ? 120 : o.gamma;
  b[24] = o.features == null ? 0x0E : o.features;
  b[25] = 0xEE; b[26] = 0x91;
  [0xA3, 0x54, 0x4C, 0x99, 0x26, 0x0F, 0x50, 0x54].forEach((v, i) => { b[27 + i] = v; });
  b[35] = 0x21; b[36] = 0x08; b[37] = 0x00;
  const descs = o.descriptors;
  descs.forEach((d, i) => d.copy(b, 54 + 18 * i));
  b[126] = o.extensions || 0;
  return checksum(b);
}

function ctaBlock(vics, audio, speakers) {
  const payload = [];
  payload.push(0x40 | vics.length);
  vics.forEach((v, i) => payload.push(i === 0 ? (v | 0x80) : v));
  if (audio) {
    payload.push(0x20 | (audio.length * 3));
    audio.forEach((a) => payload.push(((a.format & 0x0F) << 3) | (a.channels - 1), a.rates, a.extra));
  }
  if (speakers) payload.push(0x80 | 3, speakers, 0x00, 0x00);
  const b = Buffer.alloc(128, 0);
  b[0] = 0x02; b[1] = 3; b[2] = 0; b[3] = 0x40;
  payload.forEach((v, i) => { b[4 + i] = v; });
  return checksum(b);
}

// ---- Seeded pseudo-random sweep: encode, decode, compare to the inputs.
let seed = 20261209;
function rand() {
  seed = (seed * 1103515245 + 12345) & 0x7FFFFFFF;
  return seed;
}
function pick(list) { return list[rand() % list.length]; }

let swept = 0;
for (let i = 0; i < 40; i += 1) {
  const mfg = String.fromCharCode(65 + (rand() % 26), 65 + (rand() % 26), 65 + (rand() % 26));
  const product = rand() % 0x10000;
  const serial = rand() % 0xFFFFFFFF;
  const week = pick([0, 1, 9, 27, 54, 0xFF]);
  const year = pick([1997, 2004, 2013, 2021, 2026]);
  const hcm = pick([28, 34, 52, 60, 71, 90]);
  const vcm = pick([16, 19, 29, 34, 40, 55]);
  const gamma = pick([100, 120, 180, 255]);
  const clock10 = pick([7425, 14850, 29700]);
  const ha = pick([1280, 1600, 1920, 2560]);
  const hb = pick([160, 280, 408]);
  const va = pick([720, 900, 1080, 1440]);
  const vb = pick([22, 30, 45]);
  const base = buildBase({
    mfg, product, serial, week, year, hcm, vcm, gamma,
    descriptors: [
      timingDescriptor({ clock10, ha, hb, va, vb, hmm: hcm * 10, vmm: vcm * 10 }),
      descriptor('SWEEP-' + i, 0xFC),
      descriptor('SER-' + i, 0xFF),
      rangeDescriptor(48, 75, 30, 85, 30)
    ]
  });
  const out = decodeHex(base.toString('hex'));
  assert.equal(out.base.manufacturer, mfg, 'manufacturer ' + i);
  assert.equal(out.base.productCode, '0x' + product.toString(16).toUpperCase().padStart(4, '0'), 'product ' + i);
  assert.equal(out.base.serialNumber, serial, 'serial ' + i);
  assert.equal(out.base.year, year, 'year ' + i);
  assert.equal(out.base.week, week === 0xFF ? null : week, 'week ' + i);
  assert.equal(out.base.modelYear, week === 0xFF, 'model flag ' + i);
  assert.equal(out.base.gamma, gamma === 255 ? null : Math.round((gamma + 100)) / 100, 'gamma ' + i);
  assert.equal(out.base.diagonalInches, Math.round(Math.sqrt(hcm * hcm + vcm * vcm) / 2.54 * 10) / 10, 'diagonal ' + i);
  assert.equal(out.base.name, 'SWEEP-' + i, 'name ' + i);
  assert.equal(out.base.preferred.width, ha, 'width ' + i);
  assert.equal(out.base.preferred.height, va, 'height ' + i);
  assert.equal(out.base.preferred.clockMhz, clock10 / 100, 'clock ' + i);
  assert.equal(out.base.preferred.refreshHz, Math.round(clock10 * 10000 / ((ha + hb) * (va + vb)) * 100) / 100, 'refresh ' + i);
  assert.equal(out.base.checksumOk, true, 'checksum ' + i);
  assert.equal(out.warnings.length, 0, 'no warnings ' + i);
  swept += 1;
}
assert.ok(swept >= 40, 'the sweep covers 40 dumps');

// ---- A known dump, field by field.
const EXAMPLE = '00ffffffffffff005a54341215cd5b070c220104a53c22780eee91a3544c99260f5054210800d1c00101010101010101010101010101023a801871382d40582c45000f282100001e000000fc0056542d3237205548440a202020000000ff00534e3132333435363738390a20000000fd00304b1e551e010a20202020202001ca02030060449061605f2309070783070000e20580e6060503968a1e000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000004a';
const example = decodeHex(EXAMPLE);
assert.equal(example.bytes, 256);
assert.equal(example.blockCount, 2);
assert.equal(example.base.manufacturer, 'VRT');
assert.equal(example.base.manufacturerId, '0x5A54');
assert.equal(example.base.productCode, '0x1234');
assert.equal(example.base.serialNumber, 123456789);
assert.equal(example.base.manufactured, '2024, week 12');
assert.equal(example.base.input, 'Digital, 8 bits per color, DisplayPort');
assert.equal(example.base.screenSize, '60 × 34 cm');
assert.equal(example.base.diagonalInches, 27.2);
assert.equal(example.base.aspect, '16:9');
assert.equal(example.base.gamma, 2.2);
assert.equal(example.base.preferred.label, '1920×1080 @ 60 Hz');
assert.equal(example.base.preferred.clockMhz, 148.5);
assert.equal(example.base.standard.join('|'), '1920×1080 @ 60 Hz');
assert.equal(example.base.established.join('|'), '640×480 @ 60 Hz|800×600 @ 60 Hz|1024×768 @ 60 Hz');
assert.equal(example.base.range.maxClockMhz, 300);
assert.equal(example.base.name, 'VT-27 UHD');
assert.equal(example.extensions.length, 1);
const cta = example.extensions[0];
assert.equal(cta.tag, 'CTA-861');
assert.equal(cta.checksumOk, true);
assert.equal(cta.video[0].vic, 16);
assert.equal(cta.video[0].native, true);
assert.equal(cta.video[1].name, '3840×2160 @ 60 Hz (16:9)');
assert.equal(cta.audio.join('|'), '2 ch LPCM, 48/44.1/32 kHz, 16/20/24-bit');
assert.equal(cta.hdr.join('|'), 'traditional gamma, SDR|PQ (SMPTE ST 2084)');
assert.equal(cta.colorimetry.join('|'), 'BT.2020 RGB');
assert.equal(cta.speakers.join('|'), 'front left/right|LFE|front center');
assert.equal(example.warnings.length, 0);

// The same bytes as pairs, commas and 0x prefixes decode identically.
const spaced = EXAMPLE.replace(/(..)/g, '0x$1 ').trim();
assert.equal(decodeHex(spaced).base.name, 'VT-27 UHD');

// ---- A bad checksum is a warning, not a refusal.
const broken = Buffer.from(EXAMPLE, 'hex');
broken[127] = (broken[127] + 1) & 0xFF;
const brokenOut = decodeHex(broken.toString('hex'));
assert.equal(brokenOut.base.checksumOk, false);
assert.ok(brokenOut.warnings[0].includes('checksum does not match'));

// ---- The VIC table names the tabulated formats and numbers the rest.
assert.equal(C.VICS[1], '640×480 @ 60 Hz (4:3)');
assert.equal(C.VICS[6], '720×480i @ 60 Hz (4:3)');
assert.equal(C.VICS[97], '3840×2160 @ 60 Hz (16:9)');
assert.equal(C.VICS[219], '4096×2160 @ 120 Hz (256:135)');
assert.equal(C.VICS[72], '1920×1080 @ 24 Hz (64:27)');

// ---- Exact rejections.
assert.equal(failure(''), 'Paste an EDID as hexadecimal bytes, starting with 00 ff ff ff ff ff ff 00.');
assert.equal(failure('   '), 'Paste an EDID as hexadecimal bytes, starting with 00 ff ff ff ff ff ff 00.');
assert.equal(failure('00 ff zz ff'), '"zz" is not hexadecimal. Use pairs of hexadecimal digits, with optional 0x prefixes.');
assert.equal(failure('00f'), 'The hexadecimal text has 3 digits, so the last byte is incomplete.');
assert.equal(failure('00'.repeat(127)), 'An EDID base block is 128 bytes; this input has 127.');
assert.equal(failure('00'.repeat(129)), 'An EDID is a whole number of 128-byte blocks; 129 bytes is not.');
assert.equal(failure('11'.repeat(128)), 'This does not start with the EDID header 00 ff ff ff ff ff ff 00, so it is not an EDID dump.');

// ---- Page markup: the documented contract.
for (const id of ['edid-form', 'edid-text', 'err', 'out', 'example', 'clear']) {
  assert.ok(html.includes(`id="${id}"`), 'missing element #' + id);
}
assert.ok(/<label for="edid-text">/.test(html), 'the input has a label');
assert.ok(/<option/.test(html) === false, 'no select is needed');
assert.ok(/id="out"[^>]*aria-live="polite"/.test(html), 'the result is announced');
assert.ok(/role="alert"/.test(html), 'errors are announced');
assert.ok(/<button type="submit">/.test(html), 'the decode button submits');
assert.ok(/<button type="button" class="ghost" id="example"/.test(html), 'the example is a plain button');
assert.ok(/<button type="button" class="ghost" id="clear"/.test(html), 'clear is a plain button');
assert.ok(!/\son(click|change|input|submit|load)=/.test(html), 'no inline event handlers');
assert.ok(!/fetch\(|XMLHttpRequest|localStorage|sessionStorage|navigator\.sendBeacon/.test(html),
  'the page makes no network or storage calls');
assert.ok(!/<script[^>]+src="https?:/.test(html), 'no third-party scripts');
assert.ok(html.includes('/assets/theme-init.js'), 'the theme is applied before paint');
assert.ok(html.includes('/assets/style.css'), 'the shared stylesheet is used');
assert.ok(html.includes('/assets/app.js'), 'the shared header is loaded');
assert.ok(html.includes('@media (max-width:560px)'), 'the layout reflows for phones');
assert.ok(html.includes('min-height:44px'), 'controls keep a 44 px target');
assert.ok(/addEventListener\("keydown"/.test(html) && /event\.ctrlKey \|\| event\.metaKey/.test(html),
  'Ctrl+Enter decodes from the textarea');
assert.ok(html.includes('00 ff ff ff ff ff ff 00'), 'the header is documented on the page');

// ---- Catalog record and every case in it must agree with the core.
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const pageDirs = fs.readdirSync(path.join(root, 'frontend', 'tools'), { withFileTypes: true })
  .filter((entry) => entry.isDirectory()).length;
assert.equal(catalog.tools.filter((tool) => tool.listed !== false).length, pageDirs,
  'every listed tool record has a page');
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record missing');
assert.equal(record.name, 'EDID Monitor Capability Decoder');
assert.equal(record.category, 'Video');
assert.equal(record.subcategory, 'Analysis & validation');
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.equal(record.listed, true);
assert.equal(record.reviewedAt, null);
assert.equal(record.legacyCategory, null);
assert.equal(new Set(record.tags).size, record.tags.length, 'tags are unique');
assert.equal(new Set(record.aliases).size, record.aliases.length, 'aliases are unique');
assert.ok(record.tags.includes('edid'));
assert.ok(record.tags.includes('cta-861'));
assert.ok(record.aliases.includes('EDID Decoder'));
assert.ok(record.method.length > 1200, 'the method documents the layout and its limits');
for (const phrase of ['bits 6-4 give the bit depth', 'checksum', 'CTA-861', 'no network or storage']) {
  assert.ok(record.method.includes(phrase), 'method states ' + phrase);
}
assert.equal(record.sources.length, 3, 'sources are cited');
for (const source of record.sources) assert.match(source.url, /^https:\/\//);
assert.ok(record.sources.some((source) => source.title.includes('Wikipedia')));
assert.ok(record.sources.some((source) => source.title.includes('drm_edid.c')));
assert.equal(catalog.tools.length, 2910, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2648, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Video').length, 72, 'Video count');
assert.equal(catalog.tools.filter((tool) => tool.slug === slug).length, 1, 'one record');
assert.equal(catalog.tools.filter((tool) => tool.name === record.name).length, 1, 'one name');
assert.equal(catalog.tools.filter((tool) => (tool.tags || []).includes('edid')).length, 1, 'one edid tag');

function compare(actual, expected, where) {
  if (Array.isArray(expected)) {
    assert.ok(Array.isArray(actual), where + ': not an array');
    assert.equal(actual.length, expected.length, where + ': length');
    expected.forEach((item, index) => compare(actual[index], item, where + '[' + index + ']'));
    return;
  }
  if (expected && typeof expected === 'object') {
    assert.ok(actual && typeof actual === 'object', where + ': not an object');
    for (const key of Object.keys(expected)) compare(actual[key], expected[key], where + '.' + key);
    return;
  }
  assert.deepEqual(actual, expected, where);
}

assert.equal(record.testCases.length, 23, 'catalog case count');
assert.equal(record.testCases.filter((testCase) => testCase.kind === 'golden').length, 7);
assert.equal(record.testCases.filter((testCase) => testCase.kind === 'boundary').length, 9);
assert.equal(record.testCases.filter((testCase) => testCase.kind === 'validation').length, 7);
for (const testCase of record.testCases) {
  const hex = testCase.input.hex;
  if (testCase.kind === 'validation') {
    assert.equal(failure(hex), testCase.expected.error, testCase.name);
    continue;
  }
  compare(C.decode(hex), testCase.expected, testCase.name);
}

console.log(slug + ': ' + record.testCases.length + ' catalog cases, ' + swept +
  ' swept dumps, the checksum rule, the VIC table and the page contract pass');
