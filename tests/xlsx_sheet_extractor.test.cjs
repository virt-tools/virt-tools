/* XLSX sheet extractor: the ZIP reader, the SpreadsheetML reader, the number
   format rules, both date systems, the refusals, the page contract and the
   catalog record. The writer below builds workbooks from the ECMA-376 part
   names and compresses them with node:zlib, so nothing here reuses the page's
   own inflate, XML scanner or date arithmetic. The six workbooks under
   tests/fixtures/xlsx were authored by openpyxl 3.1.5, and expected.json holds
   the values that were written into them, not the page's rendering. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const zlib = require('node:zlib');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'xlsx-sheet-extractor';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* xlsx-core:start */';
const endMarker = '/* xlsx-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const coreText = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\.|localStorage|sessionStorage|fetch\(|XMLHttpRequest/.test(coreText),
  'the core stays free of DOM, storage and network access');
const sandbox = {
  module: {}, console, Math, Number, String, Boolean, Object, Array, JSON, Date, RegExp, Error,
  Uint8Array, Int8Array, Uint16Array, Uint32Array, Int32Array, ArrayBuffer, Map, Set, isFinite, isNaN,
  parseInt, parseFloat, TextDecoder, TextEncoder, DecompressionStream, Blob, Response,
};
vm.createContext(sandbox);
vm.runInContext(coreText + '\nmodule.exports = XlsxCore;', sandbox);
const C = sandbox.module.exports;

const fixture = (name) => new Uint8Array(fs.readFileSync(path.join(root, 'tests/fixtures/xlsx', name)));
const expected = JSON.parse(fs.readFileSync(path.join(root, 'tests/fixtures/xlsx/expected.json'), 'utf8'));
const plain = (rows) => Array.from(rows, (row) => Array.from(row, (cell) => String(cell.text)));
const mergeList = (sheet) => Array.from(sheet.merges);
async function refusal(bytes) {
  try {
    const book = await C.openWorkbook(bytes);
    await C.readSheet(book, 0);
  } catch (error) { return error.message; }
  return null;
}

// ---------------------------------------------------------------------------
// An independent ZIP writer, from the PKWARE APPNOTE field offsets.
function zip(entries, options = {}) {
  const locals = [], centrals = [];
  let offset = 0;
  for (const entry of entries) {
    const name = Buffer.from(entry.name, 'utf8');
    const data = Buffer.isBuffer(entry.data) ? entry.data : Buffer.from(entry.data, 'utf8');
    const method = entry.method == null ? 8 : entry.method;
    const packed = method === 8 ? zlib.deflateRawSync(data, { level: 9 }) : data;
    const crc = entry.crc == null ? zlib.crc32(data) : entry.crc;
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(entry.flags || 0, 6);
    local.writeUInt16LE(method, 8);
    local.writeUInt32LE(crc >>> 0, 14);
    local.writeUInt32LE(packed.length, 18);
    local.writeUInt32LE(entry.size == null ? data.length : entry.size, 22);
    local.writeUInt16LE(name.length, 26);
    local.writeUInt16LE(0, 28);
    locals.push(local, name, packed);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(entry.flags || 0, 8);
    central.writeUInt16LE(method, 10);
    central.writeUInt32LE(crc >>> 0, 16);
    central.writeUInt32LE(packed.length, 20);
    central.writeUInt32LE(entry.size == null ? data.length : entry.size, 24);
    central.writeUInt16LE(name.length, 28);
    central.writeUInt32LE(offset, 42);
    centrals.push(central, name);
    offset += 30 + name.length + packed.length;
  }
  const directory = Buffer.concat(centrals);
  const tail = Buffer.alloc(22);
  tail.writeUInt32LE(0x06054b50, 0);
  tail.writeUInt16LE(options.count == null ? entries.length : options.count, 8);
  tail.writeUInt16LE(options.count == null ? entries.length : options.count, 10);
  tail.writeUInt32LE(directory.length, 12);
  tail.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, directory, tail]);
}

const XML_HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
const CONTENT_TYPES = `${XML_HEAD}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>__OVERRIDES__</Types>`;
const ROOT_RELS = `${XML_HEAD}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`;

function cellXml(cell) {
  const attrs = [`r="${cell.ref}"`];
  if (cell.t) attrs.push(`t="${cell.t}"`);
  if (cell.s != null) attrs.push(`s="${cell.s}"`);
  const inner = [];
  if (cell.f != null) inner.push(`<f>${cell.f}</f>`);
  if (cell.is != null) inner.push(`<is><t>${cell.is}</t></is>`);
  inner.push(cell.v == null ? '<v />' : `<v>${cell.v}</v>`);
  return `<c ${attrs.join(' ')}>${inner.join('')}</c>`;
}

function sheetXml(spec) {
  const rows = new Map();
  for (const cell of spec.cells || []) {
    const row = Number(cell.ref.replace(/[^0-9]/g, ''));
    if (!rows.has(row)) rows.set(row, []);
    rows.get(row).push(cell);
  }
  const body = [...rows.keys()].sort((a, b) => a - b)
    .map((row) => `<row r="${row}">${rows.get(row).map(cellXml).join('')}</row>`).join('');
  const dimension = spec.dimension ? `<dimension ref="${spec.dimension}"/>` : '';
  const merges = spec.merges && spec.merges.length
    ? `<mergeCells count="${spec.merges.length}">${spec.merges.map((ref) => `<mergeCell ref="${ref}"/>`).join('')}</mergeCells>`
    : '';
  return `${XML_HEAD}<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">${dimension}<sheetData>${body}</sheetData>${merges}</worksheet>`;
}

function stylesXml(spec = {}) {
  const formats = Object.entries(spec.formats || {});
  const numFmts = formats.length
    ? `<numFmts count="${formats.length}">${formats.map(([id, code]) => `<numFmt numFmtId="${id}" formatCode="${code}"/>`).join('')}</numFmts>`
    : '<numFmts count="0"/>';
  const xfs = (spec.xfs || [0]).map((id) => `<xf numFmtId="${id}" fontId="0" fillId="0" borderId="0" xfId="0"/>`).join('');
  return `${XML_HEAD}<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">${numFmts}<cellXfs count="${(spec.xfs || [0]).length}">${xfs}</cellXfs></styleSheet>`;
}

function workbook(spec = {}) {
  const sheets = spec.sheets || [{ name: 'Sheet1', cells: [{ ref: 'A1', t: 'inlineStr', is: 'hi' }] }];
  const parts = [], sheetTags = [], relTags = [], types = [];
  sheets.forEach((sheet, index) => {
    const id = `rId${index + 1}`;
    const target = sheet.target || `worksheets/sheet${index + 1}.xml`;
    const part = target.startsWith('/') ? target.slice(1) : `xl/${target}`;
    sheetTags.push(`<sheet name="${sheet.name}" sheetId="${index + 1}"${sheet.state ? ` state="${sheet.state}"` : ''} r:id="${id}"/>`);
    relTags.push(`<Relationship Id="${id}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="${target}"/>`);
    parts.push({ name: part, data: sheetXml(sheet) });
    types.push(`<Override PartName="/${part}" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`);
  });
  if (spec.shared) {
    parts.push({ name: 'xl/sharedStrings.xml', data: spec.shared });
    relTags.push('<Relationship Id="rIdS" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/sharedStrings" Target="sharedStrings.xml"/>');
  }
  if (spec.styles !== null) {
    parts.push({ name: 'xl/styles.xml', data: stylesXml(spec.styles || {}) });
    types.push('<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>');
  }
  parts.push({
    name: 'xl/workbook.xml',
    data: `${XML_HEAD}<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><workbookPr${spec.date1904 ? ' date1904="1"' : ''}/><sheets>${sheetTags.join('')}</sheets></workbook>`,
  });
  parts.push({
    name: 'xl/_rels/workbook.xml.rels',
    data: `${XML_HEAD}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${relTags.join('')}</Relationships>`,
  });
  return zip([
    { name: '[Content_Types].xml', data: CONTENT_TYPES.replace('__OVERRIDES__', types.join('')) },
    { name: '_rels/.rels', data: ROOT_RELS },
    ...parts,
  ]);
}

// ---------------------------------------------------------------------------
// Workbooks built from the part names, one per rule.
const cases = {
  'one inline string': () => workbook({}),
  'two sheets with relative targets': () => workbook({ sheets: [
    { name: 'First', cells: [{ ref: 'A1', t: 'inlineStr', is: 'one' }] },
    { name: 'Second', cells: [{ ref: 'B2', v: '42' }] },
  ] }),
  'a sheet stored under an absolute target': () => workbook({ sheets: [
    { name: 'Data', target: '/xl/worksheets/data.xml', cells: [{ ref: 'A1', t: 'inlineStr', is: 'absolute' }] },
  ] }),
  'a hidden sheet': () => workbook({ sheets: [{ name: 'Hidden', state: 'hidden', cells: [{ ref: 'A1', v: '1' }] }] }),
  'shared strings with runs and phonetics': () => workbook({
    sheets: [{ name: 'S', cells: [{ ref: 'A1', t: 's', v: '0' }, { ref: 'A2', t: 's', v: '1' }, { ref: 'A3', t: 's', v: '2' }] }],
    shared: `${XML_HEAD}<sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" count="3" uniqueCount="3"><si><r><rPr><b/></rPr><t>Bold</t></r><r><t xml:space="preserve"> tail</t></r></si><si><t>plain</t><rPh sb="0" eb="1"><t>ignore</t></rPh></si><si><t>&lt;tag&gt; &amp; more</t></si></sst>`,
  }),
  'inline strings with entities and preserved spaces': () => workbook({
    sheets: [{ name: 'S', cells: [
      { ref: 'A1', t: 'inlineStr', is: '&lt;a&gt; &amp; &quot;b&quot;' },
      { ref: 'A2', t: 'inlineStr', is: '  padded  ' },
    ] }],
  }),
  'booleans and errors': () => workbook({
    sheets: [{ name: 'S', cells: [{ ref: 'A1', t: 'b', v: '1' }, { ref: 'A2', t: 'b', v: '0' }, { ref: 'A3', t: 'e', v: '#DIV/0!' }] }],
  }),
  'a cached formula and an uncached one': () => workbook({
    sheets: [{ name: 'S', cells: [
      { ref: 'A1', v: '2' }, { ref: 'B1', v: '3' },
      { ref: 'C1', f: 'A1*B1', v: '6' }, { ref: 'D1', f: 'A1+B1' },
      { ref: 'E1', t: 'str', f: 'UPPER(A1)', v: 'TWO' },
    ] }],
  }),
  'dates, times and elapsed times': () => workbook({
    sheets: [{ name: 'S', cells: [
      { ref: 'A1', s: '3', v: '45292' }, { ref: 'A2', s: '4', v: '45292.5' },
      { ref: 'A3', s: '5', v: '0.75' }, { ref: 'A4', s: '6', v: '2.5' },
      { ref: 'A5', s: '7', v: '45292.25' }, { ref: 'A6', s: '2', v: '45292' },
    ] }],
    styles: {
      formats: { 164: 'yyyy-mm-dd', 165: 'yyyy-mm-dd hh:mm:ss', 166: 'hh:mm', 167: '[h]:mm:ss', 168: 'dd/mm/yyyy hh:mm' },
      xfs: [0, 14, 0, 164, 165, 166, 167, 168],
    },
  }),
  'the phantom 1900-02-29 and serial zero': () => workbook({
    sheets: [{ name: 'S', cells: [{ ref: 'A1', s: '1', v: '60' }, { ref: 'A2', s: '1', v: '0' }, { ref: 'A3', s: '1', v: '61' }] }],
    styles: { xfs: [0, 14] },
  }),
  'the last possible date': () => workbook({
    sheets: [{ name: 'S', cells: [{ ref: 'A1', s: '1', v: '2958465' }] }],
    styles: { xfs: [0, 14] },
  }),
  'a 1904 date system': () => workbook({
    date1904: true,
    sheets: [{ name: 'S', cells: [{ ref: 'A1', s: '1', v: '0' }, { ref: 'A2', s: '1', v: '43982' }] }],
    styles: { xfs: [0, 14] },
  }),
  'a declared dimension with empty cells': () => workbook({
    sheets: [{ name: 'S', dimension: 'A1:C3', cells: [{ ref: 'A1', t: 'inlineStr', is: 'x' }] }],
  }),
  'a row jump keeps empty rows': () => workbook({
    sheets: [{ name: 'S', cells: [{ ref: 'A1', v: '1' }, { ref: 'B1', v: '2' }, { ref: 'A3', v: '3' }] }],
  }),
  'merged ranges': () => workbook({
    sheets: [{ name: 'S', merges: ['A1:B2', 'C3:D4'], cells: [{ ref: 'A1', t: 'inlineStr', is: 'merged' }] }],
  }),
};
const refusalCases = {
  'an OLE .xls container': new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1, 0, 0, 0, 0]),
  'a ZIP64 sentinel count': zip([{ name: 'xl/workbook.xml', data: 'x' }], { count: 0xffff }),
  'an encrypted entry': zip([{ name: 'xl/workbook.xml', data: 'x', flags: 1 }]),
  'a wrong CRC': zip([{ name: 'xl/workbook.xml', data: 'x', crc: 0x12345678 }]),
  'a compression method this page does not read': zip([{ name: 'xl/workbook.xml', data: 'x', method: 12 }]),
  'an archive with no workbook part': zip([{ name: '[Content_Types].xml', data: 'x' }]),
  'a binary .xlsb workbook': zip([{ name: 'xl/workbook.bin', data: 'x' }]),
};
for (const [name, bytes] of Object.entries(refusalCases)) cases[name] = () => bytes;

(async () => {
  // ---- 1. The openpyxl workbooks against expected.json.
  let grids = 0;
  for (const [name, spec] of Object.entries(expected.fixtures)) {
    const book = await C.openWorkbook(fixture(name));
    assert.equal(book.date1904, spec.date1904, `${name}: date system`);
    assert.equal(book.sheets.length, spec.sheets.length, `${name}: sheet count`);
    for (let index = 0; index < spec.sheets.length; index += 1) {
      const want = spec.sheets[index];
      assert.equal(book.sheets[index].name, want.name, `${name}: sheet ${index} name`);
      assert.equal(book.sheets[index].state, want.state, `${name}: sheet ${index} state`);
      const sheet = await C.readSheet(book, index);
      assert.deepEqual(plain(sheet.grid), want.grid, `${name}: ${want.name} cells`);
      assert.deepEqual(mergeList(sheet), want.merges, `${name}: ${want.name} merged ranges`);
      assert.equal(sheet.rows, want.grid.length, `${name}: row count`);
      assert.equal(sheet.columns, want.grid[0].length, `${name}: column count`);
      grids += 1;
    }
  }
  assert.equal(grids, 10, 'every committed sheet was compared');

  // ---- 2. One workbook per rule.
  const one = await C.openWorkbook(cases['one inline string']());
  const sheetOne = await C.readSheet(one, 0);
  assert.deepEqual(plain(sheetOne.grid), [['hi']]);
  assert.equal(sheetOne.range, 'A1:A1');

  const two = await C.openWorkbook(cases['two sheets with relative targets']());
  assert.deepEqual(Array.from(two.sheets, (sheet) => sheet.name), ['First', 'Second']);
  assert.deepEqual(plain((await C.readSheet(two, 1)).grid), [['', ''], ['', '42']], 'a cell below the first row and right of the first column');

  const absolute = await C.openWorkbook(cases['a sheet stored under an absolute target']());
  assert.equal(absolute.sheets[0].path, 'xl/worksheets/data.xml');
  assert.deepEqual(plain((await C.readSheet(absolute, 0)).grid), [['absolute']]);

  const hidden = await C.openWorkbook(cases['a hidden sheet']());
  assert.equal((await C.readSheet(hidden, 0)).state, 'hidden');

  const shared = await C.openWorkbook(cases['shared strings with runs and phonetics']());
  assert.deepEqual(plain((await C.readSheet(shared, 0)).grid), [['Bold tail'], ['plain'], ['<tag> & more']],
    'rich-text runs join, phonetic runs are ignored and entities decode');

  const inline = await C.openWorkbook(cases['inline strings with entities and preserved spaces']());
  assert.deepEqual(plain((await C.readSheet(inline, 0)).grid), [['<a> & "b"'], ['  padded  ']]);

  const flags = await C.openWorkbook(cases['booleans and errors']());
  assert.deepEqual(plain((await C.readSheet(flags, 0)).grid), [['TRUE'], ['FALSE'], ['#DIV/0!']]);

  const formulas = await C.openWorkbook(cases['a cached formula and an uncached one']());
  const formulaSheet = await C.readSheet(formulas, 0);
  assert.deepEqual(plain(formulaSheet.grid), [['2', '3', '6', '=A1+B1', 'TWO']]);
  assert.equal(formulaSheet.warnings.uncached, 1, 'one formula without a stored result');

  const dates = await C.openWorkbook(cases['dates, times and elapsed times']());
  assert.deepEqual(plain((await C.readSheet(dates, 0)).grid),
    [['2024-01-01'], ['2024-01-01T12:00:00'], ['18:00:00'], ['60:00:00'], ['2024-01-01T06:00:00'], ['45292']],
    'a date, a datetime, a time, an elapsed time, a custom timestamp format and an unformatted number');

  const phantom = await C.openWorkbook(cases['the phantom 1900-02-29 and serial zero']());
  const phantomSheet = await C.readSheet(phantom, 0);
  assert.deepEqual(plain(phantomSheet.grid), [['60'], ['0'], ['1900-03-01']]);
  assert.equal(phantomSheet.warnings.badDate, 2, 'serial 60 and serial 0 are not calendar dates in the 1900 system');

  const last = await C.openWorkbook(cases['the last possible date']());
  assert.deepEqual(plain((await C.readSheet(last, 0)).grid), [['9999-12-31']]);

  const mac = await C.openWorkbook(cases['a 1904 date system']());
  assert.equal(mac.date1904, true);
  assert.deepEqual(plain((await C.readSheet(mac, 0)).grid), [['1904-01-01'], ['2024-06-01']]);

  const dimension = await C.openWorkbook(cases['a declared dimension with empty cells']());
  const dimensionSheet = await C.readSheet(dimension, 0);
  assert.deepEqual(plain(dimensionSheet.grid), [['x', '', ''], ['', '', ''], ['', '', '']], 'the declared dimension is kept');
  assert.equal(dimensionSheet.range, 'A1:C3');

  const jump = await C.openWorkbook(cases['a row jump keeps empty rows']());
  assert.deepEqual(plain((await C.readSheet(jump, 0)).grid), [['1', '2'], ['', ''], ['3', '']]);

  const merges = await C.openWorkbook(cases['merged ranges']());
  const mergeSheet = await C.readSheet(merges, 0);
  assert.deepEqual(mergeList(mergeSheet), ['A1:B2', 'C3:D4']);
  assert.deepEqual(plain(mergeSheet.grid),
    [['merged', '', '', ''], ['', '', '', ''], ['', '', '', ''], ['', '', '', '']],
    'merged cells keep only the top-left value and their span is part of the used area');

  // A stored (method 0) entry beside deflated ones.
  const stored = await C.openWorkbook(zip([
    { name: '[Content_Types].xml', data: CONTENT_TYPES.replace('__OVERRIDES__', '') },
    { name: '_rels/.rels', data: ROOT_RELS },
    { name: 'xl/workbook.xml', data: `${XML_HEAD}<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="S" sheetId="1" r:id="rId1"/></sheets></workbook>` },
    { name: 'xl/_rels/workbook.xml.rels', data: `${XML_HEAD}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="x" Target="worksheets/sheet1.xml"/></Relationships>` },
    { name: 'xl/worksheets/sheet1.xml', method: 0, data: `${XML_HEAD}<worksheet><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>stored</t></is></c></row></sheetData></worksheet>` },
  ]));
  assert.deepEqual(plain((await C.readSheet(stored, 0)).grid), [['stored']], 'a stored entry');

  // A sheet that is larger than the row limit stops at the limit and says so.
  const rows = [];
  for (let row = 1; row <= C.limits.rows + 2; row += 1) rows.push({ ref: `A${row}`, v: String(row) });
  const huge = await C.openWorkbook(workbook({ sheets: [{ name: 'S', cells: rows }] }));
  const hugeSheet = await C.readSheet(huge, 0);
  assert.equal(hugeSheet.rows, C.limits.rows, 'the row limit is enforced');
  assert.equal(hugeSheet.truncated, true, 'the truncation is reported');
  assert.equal(hugeSheet.grid[C.limits.rows - 1][0].text, String(C.limits.rows));

  // ---- 3. Refusals.
  const refusals = [
    [new Uint8Array([0x50, 0x4b, 0x03, 0x04, 1, 2, 3, 4, 5, 6, 7, 8]), 'too small', 'a short ZIP with no index'],
    [new Uint8Array(Buffer.from('this is not a workbook at all, just plain text bytes')), 'not an .xlsx workbook', 'plain text'],
    [cases['an OLE .xls container'](), 'OLE .xls', 'an OLE container'],
    [cases['a ZIP64 sentinel count'](), 'ZIP64', 'a ZIP64 sentinel'],
    [cases['an encrypted entry'](), 'encrypted', 'an encrypted entry'],
    [cases['a wrong CRC'](), 'CRC-32', 'a wrong CRC'],
    [cases['a compression method this page does not read'](), 'compression method 12', 'bzip2 inside the archive'],
    [cases['an archive with no workbook part'](), 'no xl/workbook.xml', 'no workbook part'],
    [cases['a binary .xlsb workbook'](), '.xlsb', 'a binary workbook'],
    [zip([{ name: 'xl/workbook.xml', data: '<workbook><sheets></workbook>' }]), 'out of order', 'unbalanced XML'],
    [zip([{ name: 'xl/workbook.xml', data: '<workbook><sheets><sheet name="A" r:id="rId1"/></sheets></workbook>' }]), 'missing from the archive', 'a sheet part that is absent'],
  ];
  for (const [bytes, phrase, label] of refusals) {
    const message = await refusal(bytes);
    assert.ok(message && message.includes(phrase), `${label}: expected "${phrase}", got "${message}"`);
  }
  const whole = workbook({});
  const cut = await refusal(whole.subarray(0, whole.length - 60));
  assert.ok(cut && /end-of-central-directory|damaged|truncated|unpacks/.test(cut), 'a truncated archive is refused: ' + cut);
  const shifted = Buffer.from(whole);
  shifted.writeUInt16LE(9, shifted.length - 22 + 10);
  const miscount = await refusal(new Uint8Array(shifted));
  assert.ok(miscount && /damaged|truncated|unpacks/.test(miscount), 'a wrong entry count is refused: ' + miscount);

  // ---- 4. CSV, column names and the formatting rules.
  assert.equal(C.sheetToCsv([[{ text: 'a' }, { text: 'b' }], [{ text: 'c' }, { text: 'd' }]]), 'a,b\nc,d\n');
  assert.equal(C.sheetToCsv([
    [{ text: 'has, comma' }, { text: 'has "quote"' }],
    [{ text: 'two\nlines' }, { text: '  padded  ' }],
  ]), '"has, comma","has ""quote"""\n"two\nlines","  padded  "\n');
  assert.equal(C.sheetToCsv([[{ text: '' }]]), '\n');
  assert.equal(C.csvField('plain'), 'plain');
  assert.equal(C.csvField('a"b'), '"a""b"');
  assert.equal(C.csvField('a\tb'), 'a\tb', 'a tab alone needs no quoting in CSV');

  assert.equal(C.columnName(1), 'A');
  assert.equal(C.columnName(26), 'Z');
  assert.equal(C.columnName(27), 'AA');
  assert.equal(C.columnName(16384), 'XFD');
  assert.equal(C.columnNumber('A1'), 1);
  assert.equal(C.columnNumber('XFD9'), 16384);
  assert.equal(C.columnNumber('9'), null);

  assert.equal(C.formatKind(14), 'date');
  assert.equal(C.formatKind(22), 'datetime');
  assert.equal(C.formatKind(46), 'duration');
  assert.equal(C.formatKind(0), null);
  assert.equal(C.formatKind(0, '0.00'), null);
  assert.equal(C.formatKind(0, '0.0%'), null);
  assert.equal(C.formatKind(0, '"day "0'), null, 'quoted text is not a date token');
  assert.equal(C.formatKind(0, 'yyyy-mm-dd'), 'date');
  assert.equal(C.formatKind(0, 'mm/dd/yyyy hh:mm'), 'datetime');
  assert.equal(C.formatKind(0, 'h:mm AM/PM'), 'time');
  assert.equal(C.formatKind(0, '[h]:mm'), 'duration');
  assert.equal(C.formatKind(0, '[Red]0;[Blue]-0'), null, 'a colour section is not a time marker');
  assert.equal(C.formatKind(0, 'mmmm yyyy'), 'date');
  assert.equal(C.formatKind(0, '[$-409]d-mmm-yy'), 'date');
  assert.equal(C.formatKind(0, '@'), null);

  assert.equal(C.formatSerial(45292, 'date', false), '2024-01-01');
  assert.equal(C.formatSerial(1, 'date', false), '1900-01-01');
  assert.equal(C.formatSerial(59, 'date', false), '1900-02-28');
  assert.equal(C.formatSerial(61, 'date', false), '1900-03-01');
  assert.equal(C.formatSerial(60, 'date', false), null);
  assert.equal(C.formatSerial(0, 'date', false), null);
  assert.equal(C.formatSerial(45292.5, 'datetime', false), '2024-01-01T12:00:00');
  assert.equal(C.formatSerial(1 / 86400, 'time', false), '00:00:01');
  assert.equal(C.formatSerial(1.5, 'duration', false), '36:00:00');
  assert.equal(C.formatSerial(-0.25, 'duration', false), '-06:00:00');
  assert.equal(C.formatSerial(2958465, 'date', false), '9999-12-31');
  assert.equal(C.formatSerial(0, 'date', true), '1904-01-01');
  assert.equal(C.crc32(new Uint8Array(Buffer.from('123456789'))), 0xcbf43926, 'the CRC-32 check value from the standard');

  // ---- 5. The page contract.
  for (const needle of ['<html lang="en"', 'name="viewport"', '/assets/style.css', '<main', '<h1',
    '<label for="file-input"', '<label for="sheet"', 'accept=".xlsx', 'aria-live="polite"']) {
    assert.ok(html.includes(needle), `page is missing ${needle}`);
  }
  assert.ok(!/innerHTML|outerHTML|insertAdjacentHTML|document\.write/.test(html), 'no raw HTML sinks');
  assert.ok(!/\beval\s*\(|new\s+Function\s*\(/.test(html), 'no runtime code compilation');
  assert.ok(!/https?:\/\//.test(html.slice(html.indexOf('<main'), html.indexOf('</main>'))), 'no remote asset in the page body');
  assert.ok(html.includes('type="button"'), 'buttons carry an explicit type');

  // ---- 6. The catalog record and its replayed cases.
  const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
  const record = catalog.tools.find((tool) => tool.slug === slug);
  assert.ok(record, 'catalog record exists');
  assert.equal(record.category, 'Data');
  assert.equal(record.subcategory, 'Conversion');
  assert.equal(record.listed, true);
  assert.equal(record.risk, 'low');
  assert.equal(record.maturity, 'draft');
  assert.ok(record.sources.length >= 2, 'the standard it follows is cited');
  assert.ok(record.testCases.length >= 8, 'the catalog carries cases');
  assert.ok(!record.testCases.some((testCase) => !testCase.input || !(testCase.input.case || testCase.input.workbook)),
    'every catalog case names a workbook');
  const otherNames = new Set(catalog.tools.filter((tool) => tool.slug !== slug).map((tool) => tool.name.toLowerCase()));
  assert.ok(!otherNames.has(record.name.toLowerCase()), 'the name is not used by another tool');
  const aliasSet = new Set(record.aliases);
  assert.equal(aliasSet.size, record.aliases.length, 'no duplicate alias');
  assert.ok(!record.aliases.some((alias) => alias.toLowerCase() === record.name.toLowerCase()), 'an alias does not repeat the name');
  for (const alias of record.aliases) {
    assert.ok(!otherNames.has(alias.toLowerCase()), `the alias "${alias}" is not another tool's name`);
  }

  let checked = 0;
  for (const testCase of record.testCases) {
    const name = testCase.input.case || testCase.input.workbook;
    assert.ok(cases[name], `catalog case "${name}" has a workbook here`);
    const want = testCase.expected || (testCase.expectedError ? { error: testCase.expectedError } : null);
    assert.ok(want, `${name}: expected values are published`);
    const bytes = cases[name]();
    if (want.error) {
      const message = await refusal(bytes);
      assert.ok(message && message.includes(want.error), `${name}: ${message}`);
    } else {
      const book = await C.openWorkbook(bytes);
      if (want.date1904 != null) assert.equal(book.date1904, want.date1904, `${name}: date system`);
      if (want.sheets) assert.deepEqual(Array.from(book.sheets, (sheet) => sheet.name), want.sheets, `${name}: sheet names`);
      const sheet = await C.readSheet(book, want.sheet || 0);
      if (want.states) assert.deepEqual([sheet.state], want.states, `${name}: sheet state`);
      if (want.range) assert.equal(sheet.range, want.range, `${name}: range`);
      assert.equal(sheet.rows, want.rows, `${name}: rows`);
      assert.equal(sheet.columns, want.columns, `${name}: columns`);
      assert.deepEqual(plain(sheet.grid), want.values, `${name}: cells`);
      if (want.uncached != null) assert.equal(sheet.warnings.uncached, want.uncached, `${name}: uncached formulas`);
      if (want.badDate != null) assert.equal(sheet.warnings.badDate, want.badDate, `${name}: undated serials`);
      if (want.merges) assert.deepEqual(mergeList(sheet), want.merges, `${name}: merged ranges`);
    }
    checked += 1;
  }
  assert.equal(checked, record.testCases.length);

  assert.equal(catalog.tools.length, 3072, 'catalog records');
  assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2810, 'public tools');
  assert.equal(catalog.tools.filter((tool) => tool.category === 'Data').length, 80, 'Data count');

  console.log(`${slug}: ${Object.keys(expected.fixtures).length} openpyxl workbooks, ${Object.keys(cases).length} built workbooks, ${checked} catalog cases`);
})().catch((error) => { console.error(error); process.exit(1); });
