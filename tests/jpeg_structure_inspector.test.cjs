/* JPEG structure inspector: the marker walk, the frame and scan headers, the
   sampling naming, the quantization tables and their zigzag order, the libjpeg
   quality estimate (replayed against tables a real browser encoder wrote), the
   Huffman and application segments, the defect warnings, the refusals, every
   catalog case and the page contract.

   The test builds its own JPEG marker streams with Buffer, so its oracle works
   from the bytes it writes rather than from the page: every offset, length and
   field is known by construction. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'jpeg-structure-inspector';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* jpeg-structure-core:start */';
const endMarker = '/* jpeg-structure-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(core), 'the core stays free of DOM access');
const C = vm.runInThisContext('(function(){\n' + core + '\nreturn JpegStructureCore;\n})')();

const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'the catalog carries the tool');

// ---------- An independent JPEG writer, built on Buffer only.
const ZIGZAG = [
  0, 1, 8, 16, 9, 2, 3, 10, 17, 24, 32, 25, 18, 11, 4, 5,
  12, 19, 26, 33, 40, 48, 41, 34, 27, 20, 13, 6, 7, 14, 21, 28,
  35, 42, 49, 56, 57, 50, 43, 36, 29, 22, 15, 23, 30, 37, 44, 51,
  58, 59, 52, 45, 38, 31, 39, 46, 53, 60, 61, 54, 47, 55, 62, 63
];
const SOI = Buffer.from([0xff, 0xd8]);
const EOI = Buffer.from([0xff, 0xd9]);
const marker = (code, payload) => {
  const head = Buffer.alloc(4);
  head[0] = 0xff;
  head[1] = code;
  head.writeUInt16BE(payload.length + 2, 2);
  return Buffer.concat([head, payload]);
};
const standalone = (code) => Buffer.from([0xff, code]);
const dqt = (id, natural, precision = 0) => {
  const payload = [((precision << 4) | id) & 0xff];
  for (let i = 0; i < 64; i += 1) {
    const value = natural[ZIGZAG[i]];
    if (precision) {
      payload.push((value >> 8) & 0xff, value & 0xff);
    } else {
      payload.push(value & 0xff);
    }
  }
  return marker(0xdb, Buffer.from(payload));
};
const dht = (tableClass, id, symbols = [1, 2, 3]) => {
  const payload = [(tableClass << 4) | id];
  const counts = new Array(16).fill(0);
  counts[0] = symbols.length;
  payload.push(...counts, ...symbols);
  return marker(0xc4, Buffer.from(payload));
};
const sof = (code, width, height, components, precision = 8) => {
  const payload = [precision, (height >> 8) & 0xff, height & 0xff, (width >> 8) & 0xff, width & 0xff, components.length];
  for (const component of components) {
    payload.push(component.id, ((component.h << 4) | component.v) & 0xff, component.quantization || 0);
  }
  return marker(code, Buffer.from(payload));
};
const sos = (components, ss = 0, se = 63, ah = 0, al = 0) => {
  const payload = [components.length];
  for (const component of components) {
    payload.push(component.id, ((component.dcTable || 0) << 4) | (component.acTable || 0));
  }
  payload.push(ss, se, (ah << 4) | al);
  return marker(0xda, Buffer.from(payload));
};
const jfif = (units = 0, x = 1, y = 1, version = [1, 1]) => marker(0xe0, Buffer.from([
  0x4a, 0x46, 0x49, 0x46, 0x00, version[0], version[1], units, x >> 8, x & 0xff, y >> 8, y & 0xff, 0, 0
]));
const comment = (text) => marker(0xfe, Buffer.from(text, 'latin1'));
const scan = (...parts) => Buffer.concat(parts.map((part) => Buffer.from(part)));
const file = (...parts) => Buffer.concat(parts);

const YCC420 = [
  { id: 1, h: 2, v: 2, quantization: 0 },
  { id: 2, h: 1, v: 1, quantization: 1 },
  { id: 3, h: 1, v: 1, quantization: 1 }
];

// Table K.1 and K.2 of ITU-T T.81, natural order.
const K1 = [16, 11, 10, 16, 24, 40, 51, 61, 12, 12, 14, 19, 26, 58, 60, 55,
  14, 13, 16, 24, 40, 57, 69, 56, 14, 17, 22, 29, 51, 87, 80, 62,
  18, 22, 37, 56, 68, 109, 103, 77, 24, 35, 55, 64, 81, 104, 113, 92,
  49, 64, 78, 87, 103, 121, 120, 101, 72, 92, 95, 98, 112, 100, 103, 99];
const K2 = [17, 18, 24, 47, 99, 99, 99, 99, 18, 21, 26, 66, 99, 99, 99, 99,
  24, 26, 56, 99, 99, 99, 99, 99, 47, 66, 99, 99, 99, 99, 99, 99,
  99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99,
  99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99];

// libjpeg's jpeg_quality_scaling, written from the documented formula.
function libjpegTable(base, quality) {
  const scale = quality < 50 ? Math.floor(5000 / quality) : 200 - quality * 2;
  return base.map((value) => Math.min(255, Math.max(1, Math.floor((value * scale + 50) / 100))));
}

const plain = (value) => JSON.parse(JSON.stringify(value));
const inspect = (buffer) => plain(C.inspectBytes(new Uint8Array(buffer)));
const failure = (buffer) => {
  try { inspect(buffer); } catch (error) { return error.message; }
  return null;
};
const hexFailure = (text) => {
  try { C.parseHex(text); } catch (error) { return error.message; }
  return null;
};
function pick(report, dotted) {
  if (dotted.startsWith('field.')) {
    const row = report.metadata.find((entry) => entry.label === dotted.slice(6));
    return row ? row.value : undefined;
  }
  let value = report;
  for (const part of dotted.split('.')) {
    if (value === null || value === undefined) return undefined;
    value = value[part];
  }
  return value;
}

let checks = 0;
const ok = (condition, message) => { assert.ok(condition, message); checks += 1; };
const eq = (actual, expected, message) => { assert.equal(actual, expected, message); checks += 1; };
const deep = (actual, expected, message) => { assert.deepEqual(actual, expected, message); checks += 1; };

// ---------- 1. The quality estimate against a real encoder.
const fixtures = JSON.parse(fs.readFileSync(path.join(root, 'tests/fixtures/jpeg_quantization_tables.json'), 'utf8'));
eq(fixtures.qualities.length, 100, 'the recording covers every quality');
for (const entry of fixtures.qualities) {
  const stored = entry.table0.split(' ').map(Number);
  deep(C.scaledTable(C.BASE_LUMA, entry.quality), stored, `luminance table for quality ${entry.quality} matches Chromium`);
  const estimated = C.estimateQuality(stored);
  eq(estimated.quality, entry.quality, `quality ${entry.quality} is recovered from its luminance table`);
  eq(estimated.exact, true, `quality ${entry.quality} is an exact libjpeg match`);
  if (entry.table1) {
    const chroma = entry.table1.split(' ').map(Number);
    deep(C.scaledTable(C.BASE_CHROMA, entry.quality), chroma, `chrominance table for quality ${entry.quality} matches Chromium`);
    const chromaEstimate = C.estimateQuality(chroma);
    // The chrominance table saturates to all 255 at the lowest qualities, so
    // those few qualities are indistinguishable: any match must reproduce the
    // stored table, and above the saturation point the quality is exact.
    deep(C.scaledTable(C.BASE_CHROMA, chromaEstimate.quality), chroma, `chrominance table maps back to a quality that reproduces it (${entry.quality})`);
    if (entry.quality >= 4) {
      eq(chromaEstimate.quality, entry.quality, `quality ${entry.quality} is recovered from its chrominance table`);
    }
  }
}
// A table the encoder never wrote cannot be exact, so the nearest match is named.
const shifted = K1.map((value) => value + 7);
const custom = C.estimateQuality(shifted);
eq(custom.exact, false, 'a table nobody scaled is not an exact match');
ok(custom.meanError > 0, 'a custom table reports a positive mean difference');

// ---------- 2. A baseline file, field by field, against the bytes written.
const q75Y = libjpegTable(K1, 75);
const q75C = libjpegTable(K2, 75);
const baseline = file(
  SOI,
  jfif(1, 300, 200),
  dqt(0, q75Y),
  dqt(1, q75C),
  sof(0xc0, 320, 240, YCC420),
  dht(0, 0), dht(1, 0), dht(0, 1), dht(1, 1),
  sos([{ id: 1, dcTable: 0, acTable: 0 }, { id: 2, dcTable: 1, acTable: 1 }, { id: 3, dcTable: 1, acTable: 1 }]),
  scan([0x12, 0x34, 0xff, 0x00, 0x56, 0xff, 0xd0, 0x78]),
  EOI
);
const baseReport = inspect(baseline);
eq(baseReport.headline, '320 x 240 JPEG, 4:2:0, baseline', 'the headline names the size, sampling and scan kind');
eq(baseReport.subline, '11 segments, ' + baseReport.byteCount + ' bytes, quality 75, 2 quantization tables, 1 scan', 'the subline counts the segments');
eq(baseReport.segments.length, 11, 'eleven segments are listed');
eq(baseReport.segments[0].name, 'SOI', 'the first segment is the start-of-image marker');
eq(baseReport.segments[0].offset, 0, 'the start-of-image marker sits at offset 0');
eq(baseReport.segments[1].name, 'APP0', 'the JFIF application segment follows');
eq(baseReport.segments[2].name, 'DQT', 'the first quantization table follows');
eq(baseReport.segments[2].offset, 2 + 18, 'the first quantization table starts after SOI and APP0');
eq(baseReport.segments[2].length, 67, 'an 8-bit table segment is 67 bytes');
eq(baseReport.segments[4].code, 0xc0, 'the frame header is SOF0');
eq(baseReport.segments[5].length, 22, 'a Huffman segment with three symbols is 22 bytes');
eq(baseReport.segments[5].dataLength, 20, 'its payload is the length minus the two length bytes');
eq(baseReport.scans.length, 1, 'one scan is read');
eq(baseReport.scans[0].components.length, 3, 'the scan names three components');
eq(baseReport.scans[0].bytes, 8, 'the scan data runs to the end-of-image marker, counting the stuffed byte and the restart marker');
eq(baseReport.scans[0].restartMarkers, 1, 'the restart marker inside scan data is counted');
eq(baseReport.frame.width, 320, 'the width comes from the frame header');
eq(baseReport.frame.height, 240, 'the height comes from the frame header');
eq(baseReport.frame.componentCount, 3, 'three components are declared');
eq(baseReport.frame.components[0].blocksPerMcu, 4, 'a 2 x 2 luma component covers four blocks per MCU');
eq(baseReport.frame.sampling, '4:2:0', 'the sampling factors name 4:2:0');
eq(pick(baseReport, 'field.Sampling'), '4:2:0', 'the summary repeats the sampling name');
eq(pick(baseReport, 'field.Quality'), 'quality 75 (exact libjpeg table)', 'the tables recover the encoder quality');
eq(pick(baseReport, 'field.Density'), '300 x 200 dpi', 'JFIF unit 1 gives dots per inch');
eq(pick(baseReport, 'field.Colour model'), 'YCbCr (three components, JFIF convention)', 'three components without an Adobe segment are YCbCr');
eq(pick(baseReport, 'field.Scan type'), 'Baseline sequential DCT', 'the scan kind is the frame header kind');
eq(pick(baseReport, 'field.Huffman tables'), '4 (2 DC, 2 AC)', 'the four Huffman tables are counted by class');
eq(baseReport.quantization.length, 2, 'both quantization tables are decoded');
deep(baseReport.quantization[0].natural, q75Y, 'the table is written back into natural row-major order');
eq(baseReport.quantization[0].stored[2], q75Y[8], 'the stored order is the zigzag order');
eq(baseReport.quantization[0].quality.quality, 75, 'table 0 carries the quality');
eq(baseReport.quantization[1].quality.base, 'chrominance', 'table 1 is matched against the chrominance base');
eq(baseReport.warnings.length, 0, 'a clean file raises no warning');

// ---------- 3. Sampling factors name the subsampling.
const sampling = (components, expected, label) => {
  const report = inspect(file(SOI, dqt(0, q75Y), sof(0xc0, 16, 16, components), EOI));
  eq(report.frame.sampling, expected, label);
};
sampling([{ id: 1, h: 1, v: 1 }, { id: 2, h: 1, v: 1 }, { id: 3, h: 1, v: 1 }], '4:4:4', 'equal factors are 4:4:4');
sampling([{ id: 1, h: 2, v: 1 }, { id: 2, h: 1, v: 1 }, { id: 3, h: 1, v: 1 }], '4:2:2', 'two by one is 4:2:2');
sampling([{ id: 1, h: 2, v: 2 }, { id: 2, h: 1, v: 1 }, { id: 3, h: 1, v: 1 }], '4:2:0', 'two by two is 4:2:0');
sampling([{ id: 1, h: 1, v: 2 }, { id: 2, h: 1, v: 1 }, { id: 3, h: 1, v: 1 }], '4:4:0', 'one by two is 4:4:0');
sampling([{ id: 1, h: 4, v: 1 }, { id: 2, h: 1, v: 1 }, { id: 3, h: 1, v: 1 }], '4:1:1', 'four by one is 4:1:1');
sampling([{ id: 1, h: 4, v: 2 }, { id: 2, h: 1, v: 1 }, { id: 3, h: 1, v: 1 }], '4:1:0', 'four by two is 4:1:0');
sampling([{ id: 1, h: 2, v: 2 }, { id: 2, h: 2, v: 1 }, { id: 3, h: 1, v: 1 }], 'custom sampling', 'a chroma factor of its own is custom');
sampling([{ id: 1, h: 1, v: 1 }], 'greyscale, one component', 'one component is greyscale');
sampling([{ id: 1, h: 3, v: 3 }, { id: 2, h: 3, v: 3 }, { id: 3, h: 3, v: 3 }], '4:4:4', 'three-by-three equal factors are still 4:4:4');

// ---------- 4. Progressive scans and the spectral bytes.
const progressive = file(
  SOI,
  dqt(0, q75Y),
  dqt(1, q75C),
  sof(0xc2, 64, 48, YCC420),
  dht(0, 0), dht(1, 0), dht(0, 1), dht(1, 1),
  sos([{ id: 1, dcTable: 0, acTable: 0 }, { id: 2, dcTable: 1, acTable: 1 }, { id: 3, dcTable: 1, acTable: 1 }], 0, 0, 0, 1),
  scan([0x11, 0x22]),
  sos([{ id: 1, dcTable: 0, acTable: 0 }], 1, 5, 0, 1),
  scan([0x33]),
  sos([{ id: 1, acTable: 0 }], 6, 63, 2, 1),
  scan([0x44]),
  EOI
);
const progReport = inspect(progressive);
eq(progReport.frame.short, 'progressive', 'SOF2 is a progressive frame');
eq(progReport.frame.kind, 'Progressive DCT', 'the long name is spelled out');
eq(progReport.scans.length, 3, 'every scan is listed');
eq(progReport.scans[1].spectralStart, 1, 'the second scan keeps its spectral start');
eq(progReport.scans[1].spectralEnd, 5, 'the second scan keeps its spectral end');
eq(progReport.scans[2].approximationHigh, 2, 'the successive approximation high nibble is read');
eq(progReport.scans[2].approximationLow, 1, 'the successive approximation low nibble is read');
eq(progReport.scans[0].bytes, 2, 'each scan counts its own entropy bytes');
eq(progReport.headline, '64 x 48 JPEG, 4:2:0, progressive', 'the headline marks a progressive file');
eq(pick(progReport, 'field.Scans'), '3 scans of a progressive file', 'the scan count is reported');
// The second scan carries only DC, so its missing AC table is not a defect.
ok(!progReport.warnings.some((text) => /AC Huffman table/.test(text)), 'a DC-only scan needs no AC table');

// ---------- 5. Restart interval and arithmetic coding.
const withDri = inspect(file(SOI, dqt(0, q75Y), sof(0xc0, 32, 32, YCC420), marker(0xdd, Buffer.from([0x00, 0x04])), sos([{ id: 1 }]), scan([0xff, 0xd0, 0xff, 0xd1]), EOI));
eq(withDri.restartInterval, 4, 'the restart interval is read in MCUs');
eq(pick(withDri, 'field.Restart interval'), '4 MCUs', 'the summary states the restart interval');
const arithmetic = inspect(file(SOI, dqt(0, q75Y), sof(0xc9, 8, 8, [{ id: 1, h: 1, v: 1 }]), marker(0xcc, Buffer.from([0x00, 0x11, 0x10, 0x22])), sos([{ id: 1 }]), scan([0x01]), EOI));
eq(arithmetic.frame.coding, 'arithmetic', 'SOF9 declares arithmetic coding');
eq(arithmetic.arithmetic.length, 2, 'both conditioning tables are counted');
eq(pick(arithmetic, 'field.Arithmetic tables'), '2 conditioning tables', 'the summary names the arithmetic tables');

// ---------- 6. Application segments.
const app = inspect(file(
  SOI,
  marker(0xe1, Buffer.from([0x45, 0x78, 0x69, 0x66, 0x00, 0x00, 0x49, 0x49, 0x2a, 0x00])),
  marker(0xe1, Buffer.from('http://ns.adobe.com/xap/1.0/\u0000<x/>', 'latin1')),
  marker(0xee, Buffer.from([0x41, 0x64, 0x6f, 0x62, 0x65, 0x00, 0x64, 0x00, 0x00, 0x00, 0x00, 0x00])),
  marker(0xe2, Buffer.from([0x49, 0x43, 0x43, 0x5f, 0x50, 0x52, 0x4f, 0x46, 0x49, 0x4c, 0x45, 0x00, 0x01, 0x02, 0x41])),
  dqt(0, q75Y),
  sof(0xc0, 8, 8, YCC420),
  sos([{ id: 1 }]),
  scan([0x00]),
  EOI
));
eq(app.exifBytes, 4, 'the Exif payload size excludes the six-byte identifier');
eq(app.xmp, true, 'the XMP application segment is recognised');
eq(app.adobe.transform, 0, 'the Adobe transform byte is read');
eq(pick(app, 'field.Colour model'), 'RGB or CMYK (Adobe transform 0)', 'an Adobe transform of 0 is named');
eq(pick(app, 'field.Colour profile'), 'ICC, 1 chunk', 'the colour profile chunk is counted');
eq(app.icc.declared, 2, 'the declared chunk count is read');
ok(app.warnings.some((text) => text.includes('declares 2 chunks but 1 are present')), 'an incomplete profile is flagged');

// ---------- 7. A custom table, a 16-bit table and a comment.
const customReport = inspect(file(SOI, dqt(0, K1.map((value) => value + 9)), sof(0xc0, 8, 8, [{ id: 1, h: 1, v: 1 }]), comment('made for virt.tools'), EOI));
eq(customReport.quantization[0].quality.exact, false, 'a custom table is not an exact libjpeg match');
ok(/^custom table, nearest quality \d+ \(mean difference [\d.]+\)$/.test(pick(customReport, 'field.Quality')), 'the custom table names its nearest quality and difference');
eq(customReport.comments[0], 'made for virt.tools', 'the comment text is read');
eq(pick(customReport, 'field.Comments'), '1: made for virt.tools', 'the comment is summarised');
const big = inspect(file(SOI, dqt(0, K1.map((value) => value * 4), 1), sof(0xc0, 8, 8, [{ id: 1, h: 1, v: 1 }]), EOI));
eq(big.quantization[0].precision, 16, 'a 16-bit table keeps its precision');
eq(big.quantization[0].quality, null, 'no quality is estimated for a 16-bit table');
eq(pick(big, 'field.Quality'), 'not estimated for a 16-bit table', 'the summary says why the quality is missing');

// ---------- 8. Defects that are reported rather than refused.
const noEoi = inspect(file(SOI, dqt(0, q75Y), sof(0xc0, 8, 8, YCC420), sos([{ id: 1 }]), scan([0x12])));
ok(noEoi.warnings.some((text) => text.includes('no FF D9 end-of-image marker')), 'a missing end-of-image marker is flagged');
ok(noEoi.warnings.some((text) => text.includes('runs to the end of the file')), 'a scan that reaches the end is flagged');
const trailing = inspect(file(SOI, dqt(0, q75Y), sof(0xc0, 8, 8, YCC420), EOI, Buffer.from([1, 2, 3])));
eq(trailing.trailing, 3, 'the trailing bytes are counted');
ok(trailing.warnings.some((text) => text.includes('3 bytes follow the end-of-image marker')), 'trailing bytes are flagged');
const orphan = inspect(file(SOI, sof(0xc0, 8, 8, [{ id: 1, h: 1, v: 1, quantization: 3 }]), EOI));
ok(orphan.warnings.some((text) => text.includes('quantization table 3, which the file never defines')), 'an undefined quantization table is flagged');
const noFrame = inspect(file(SOI, dqt(0, q75Y), sos([{ id: 1 }]), scan([0x00]), EOI));
eq(noFrame.headline, 'JPEG without a readable frame header', 'a file without a frame header still lists its segments');
ok(noFrame.warnings.some((text) => text.includes('no frame header')), 'the missing frame header is flagged');
const duplicate = inspect(file(SOI, SOI, dqt(0, q75Y), sof(0xc0, 8, 8, YCC420), EOI));
ok(duplicate.warnings.some((text) => text.includes('Another FF D8')), 'a second start-of-image marker is flagged');
ok(duplicate.warnings.some((text) => text.includes('no scan')), 'a file without image data is flagged');
const zeroHeight = inspect(file(SOI, dqt(0, q75Y), sof(0xc0, 8, 0, YCC420), EOI));
ok(zeroHeight.warnings.some((text) => text.includes('height of 0')), 'a zero height is flagged');
const badFactors = inspect(file(SOI, dqt(0, q75Y), sof(0xc0, 8, 8, [{ id: 1, h: 5, v: 0 }]), EOI));
ok(badFactors.warnings.some((text) => text.includes('both must be 1 to 4')), 'an out-of-range sampling factor is flagged');
const unknown = inspect(file(SOI, marker(0xe9, Buffer.from([9, 9, 9])), dqt(0, q75Y), sof(0xc0, 8, 8, YCC420), EOI));
eq(unknown.segments[1].name, 'APP9', 'an unlisted application marker is still named');
eq(unknown.segments[1].dataLength, 3, 'its payload is skipped by its length');

// ---------- 9. Refusals.
eq(failure(Buffer.from([0xff, 0xd8])), 'The start-of-image marker is followed by no complete segment.', 'a bare start-of-image marker is refused');
eq(failure(Buffer.from([0xff])), 'A JPEG starts with the two-byte FF D8 marker, so at least 2 bytes are needed; 1 were given.', 'one byte is refused');
eq(failure(Buffer.from([0x89, 0x50, 0x4e, 0x47])), 'Those bytes are not a JPEG: the file does not start with the FF D8 start-of-image marker.', 'a PNG is refused by its signature');
ok(/declares 67 bytes, but the file ends inside it/.test(failure(file(SOI, dqt(0, q75Y).subarray(0, 20)))), 'a segment cut short is refused');
ok(/declares a length of 0; every segment is at least two bytes long/.test(failure(file(SOI, Buffer.from([0xff, 0xdb, 0x00, 0x00])))), 'a length below 2 is refused');
ok(/is not the 0xFF that starts a JPEG marker/.test(failure(file(SOI, Buffer.from([0x00, 0x01, 0xff, 0xd9])))), 'a byte that cannot open a marker is refused');
ok(/byte stuffing/.test(failure(file(SOI, Buffer.from([0xff, 0x00, 0xff, 0xd9])))), 'stuffed data outside a scan is refused');
eq(hexFailure('ffd8f'), 'The hex has 5 digits, an odd number; every byte needs two.', 'odd hex is refused');
eq(hexFailure('ff d8 zz'), "The hex contains 'z', which is not a hex digit.", 'a non-hex character is named');
eq(hexFailure('   '), 'Paste the JPEG bytes as hex first, or open a .jpg file.', 'a blank paste is refused');
eq(C.parseHex('ffd8 ff d9').length, 4, 'spaced and prefixed hex is accepted');
eq(C.parseHex('0xffd8').length, 2, 'a 0x prefix is accepted');

// ---------- 10. Catalog cases replay exactly.
assert.ok(Array.isArray(record.testCases) && record.testCases.length >= 10, 'the catalog carries the tool cases');
for (const testCase of record.testCases) {
  let bytes = null;
  try {
    bytes = C.parseHex(testCase.input.hex);
  } catch (error) {
    eq(error.message, testCase.expected.error, `${testCase.name}: the hex refusal message`);
    continue;
  }
  if (testCase.expected.error) {
    eq(failure(Buffer.from(bytes)), testCase.expected.error, `${testCase.name}: the refusal message`);
    continue;
  }
  if (testCase.expected.errorIncludes) {
    ok(failure(Buffer.from(bytes)).includes(testCase.expected.errorIncludes), `${testCase.name}: the refusal message`);
    continue;
  }
  const report = inspect(Buffer.from(bytes));
  for (const [key, value] of Object.entries(testCase.expected)) {
    if (key === 'error' || key === 'errorIncludes') continue;
    if (key === 'warningIncludes') {
      ok(report.warnings.some((text) => text.includes(value)), `${testCase.name}: ${key}`);
      continue;
    }
    deep(pick(report, key), value, `${testCase.name}: ${key}`);
  }
}

// ---------- 11. The page contract.
ok(html.includes('<title>JPEG Structure &amp; Quantization Inspector - Virtual Tools</title>'), 'the title names the tool');
eq((html.match(/<h1>/g) || []).length, 1, 'one page heading');
ok(html.includes('id="drop" role="button" tabindex="0"'), 'the drop zone is a keyboard reachable button');
ok(html.includes('aria-label="JPEG file"'), 'the file input has an accessible name');
ok(html.includes('type="button"'), 'the page buttons declare their type');
ok(html.includes('aria-live="polite"'), 'the status line is announced');
ok(!/innerHTML\s*=/.test(html), 'the page builds no markup from strings');
ok(html.includes('window.VT_JPEG_STRUCTURE_TEST'), 'the core is exposed for the browser probe');
eq(record.listed, true, 'the record is listed');
eq(record.category, 'Image', 'the tool sits in Image');
eq(record.risk, 'low', 'reading bytes is a low-risk tool');
eq(record.maturity, 'draft', 'the tool ships as a draft');
ok(record.sources.length >= 1, 'the record cites its specification');

console.log(`JPEG structure inspector: ${checks} assertions passed`);
