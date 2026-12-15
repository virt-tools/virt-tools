/* Image to PDF: the page layout model against an independent decimal oracle,
   the page-size definitions, contain/cover invariants over a sweep, the PDF
   byte structure, refusal messages, catalogue replay and the page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'image-to-pdf';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* image-to-pdf-core:start */';
const endMarker = '/* image-to-pdf-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(core), 'the core stays free of DOM access');
const C = vm.runInThisContext('(function(){\n' + core + '\nreturn ImagePdfCore;\n})')();

const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record exists');

const plain = (value) => JSON.parse(JSON.stringify(value));
const plan = (input) => plain(C.plan(input));
const failure = (input) => {
  try { plan(input); } catch (error) { return error.message; }
  return null;
};
const images = (...pairs) => pairs.map(([width, height]) => ({ width, height }));
const config = (pageSize, orientation, marginMm, fit) => ({ pageSize, orientation, marginMm, fit });

// ---------- The unit and the two sheet sizes.
assert.equal(C.PT_PER_MM, 72 / 25.4, 'one millimetre in points');
assert.equal(Math.round(C.PT_PER_MM * 1000) / 1000, 2.835, 'millimetre to point rounding');
const a4 = plan({ images: images([10, 10]), ...config('a4', 'portrait', '0', 'contain') });
assert.deepEqual([a4.pageWidthPt, a4.pageHeightPt], [595.28, 841.89], 'A4 in points');
const letter = plan({ images: images([10, 10]), ...config('letter', 'portrait', '0', 'contain') });
assert.deepEqual([letter.pageWidthPt, letter.pageHeightPt], [612, 792], 'US Letter in points');
const letterLandscape = plan({ images: images([10, 10]), ...config('letter', 'landscape', '0', 'contain') });
assert.deepEqual([letterLandscape.pageWidthPt, letterLandscape.pageHeightPt], [792, 612], 'landscape swaps the sides');

// ---------- Orientation rules.
const tall = plan({ images: images([900, 1600]), ...config('a4', 'auto', '0', 'contain') });
assert.equal(tall.landscapePages, 0, 'a tall image gets a portrait page');
const wide = plan({ images: images([1600, 900]), ...config('a4', 'auto', '0', 'contain') });
assert.equal(wide.landscapePages, 1, 'a wide image gets a landscape page');
const squareAuto = plan({ images: images([1000, 1000]), ...config('a4', 'auto', '0', 'contain') });
assert.equal(squareAuto.landscapePages, 0, 'a square image keeps the portrait page');
const mixed = plan({ images: images([800, 600], [600, 800], [1000, 1000]), ...config('a4', 'auto', '5', 'contain') });
assert.equal(mixed.pageCount, 3, 'one page per image');
assert.equal(mixed.landscapePages, 1, 'only the wide image turns');
assert.equal(mixed.pages.map((page) => page.orientation).join(','), 'landscape,portrait,portrait', 'per-page orientation');
assert.equal(plan({ images: images([600, 800]), ...config('a4', 'landscape', '0', 'contain') }).landscapePages, 1, 'a forced landscape page');
assert.equal(plan({ images: images([1600, 900]), ...config('a4', 'portrait', '0', 'contain') }).landscapePages, 0, 'a forced portrait page');

// ---------- Contain never crops and stays centred inside the margin.
const ASPECTS = [[1, 1], [4, 3], [3, 4], [3, 2], [2, 3], [16, 9], [9, 16], [100, 1], [1, 100], [2400, 1350], [1350, 2400]];
const MARGINS = ['0', '5', '10', '12.7', '25', '50'];
let sweep = 0;
for (const [w, h] of ASPECTS){
  for (const margin of MARGINS){
    for (const pageSize of ['a4', 'letter']){
      for (const orientation of ['auto', 'portrait', 'landscape']){
        for (const fit of ['contain', 'cover']){
          const report = plan({ images: images([w * 7, h * 7]), ...config(pageSize, orientation, margin, fit) });
          const page = report.pages[0];
          const marginPt = report.marginPt;
          const contentWidth = page.pageWidthPt - 2 * marginPt;
          const contentHeight = page.pageHeightPt - 2 * marginPt;
          const ratio = (w * 7) / (h * 7);
          if (fit === 'contain'){
            assert.ok(page.drawWidthPt <= contentWidth + 0.02, `${w}x${h} ${margin}mm ${pageSize} ${orientation}: width inside`);
            assert.ok(page.drawHeightPt <= contentHeight + 0.02, `${w}x${h} ${margin}mm ${pageSize} ${orientation}: height inside`);
            assert.ok(Math.abs(page.drawWidthPt - contentWidth) < 0.02 || Math.abs(page.drawHeightPt - contentHeight) < 0.02,
              `${w}x${h} ${margin}mm ${pageSize} ${orientation}: touches one edge`);
            assert.equal(page.clip, null, `${w}x${h} ${margin}mm: contain needs no clipping`);
          } else {
            assert.ok(page.drawWidthPt >= contentWidth - 0.02, `${w}x${h} ${margin}mm ${pageSize} ${orientation}: width covered`);
            assert.ok(page.drawHeightPt >= contentHeight - 0.02, `${w}x${h} ${margin}mm ${pageSize} ${orientation}: height covered`);
            assert.ok(page.clip, `${w}x${h} ${margin}mm: cover clips to the margin box`);
            assert.equal(page.clip.x, marginPt, `${w}x${h}: clip starts at the margin`);
            assert.ok(Math.abs(page.clip.width - contentWidth) < 0.02, `${w}x${h}: clip spans the content width`);
            assert.ok(Math.abs(page.clip.height - contentHeight) < 0.02, `${w}x${h}: clip spans the content height`);
          }
          if (page.drawWidthPt > 3 && page.drawHeightPt > 3){
            assert.ok(Math.abs(page.drawWidthPt / page.drawHeightPt - ratio) / ratio < 0.01, `${w}x${h}: aspect ratio kept`);
          }
          const centreX = page.drawXPt + page.drawWidthPt / 2;
          const centreY = page.drawYPt + page.drawHeightPt / 2;
          assert.ok(Math.abs(centreX - page.pageWidthPt / 2) < 0.02, `${w}x${h}: centred across`);
          assert.ok(Math.abs(centreY - page.pageHeightPt / 2) < 0.02, `${w}x${h}: centred down`);
          sweep += 1;
        }
      }
    }
  }
}
assert.equal(sweep, ASPECTS.length * MARGINS.length * 2 * 3 * 2, 'the whole configuration sweep ran');

// ---------- One page for each of a hundred images is the accepted limit.
const hundred = plan({ images: images(...Array.from({ length: 100 }, () => [1200, 800])), ...config('a4', 'auto', '10', 'contain') });
assert.equal(hundred.pageCount, 100, 'a hundred pages');
assert.equal(hundred.landscapePages, 100, 'every wide image turns its page');

// ---------- Refusals.
assert.equal(failure({ images: [], ...config('a4', 'auto', '10', 'contain') }), 'Add at least one image.');
assert.equal(failure({ ...config('a4', 'auto', '10', 'contain') }), 'Add at least one image.');
assert.equal(failure({ images: images(...Array.from({ length: 101 }, () => [10, 10])), ...config('a4', 'auto', '10', 'contain') }),
  'A PDF holds up to 100 images.');
assert.equal(failure({ images: images([10, 10]), ...config('a4', 'auto', '51', 'contain') }), 'Use a margin between 0 and 50 mm.');
assert.equal(failure({ images: images([10, 10]), ...config('a4', 'auto', '-1', 'contain') }), 'Use a margin between 0 and 50 mm.');
assert.equal(failure({ images: images([10, 10]), ...config('a4', 'auto', 'ten', 'contain') }), 'Use a margin between 0 and 50 mm.');
assert.equal(failure({ images: images([10, 10]), ...config('a4', 'auto', '', 'contain') }), 'Enter a page margin in millimetres, or use 0.');
assert.equal(failure({ images: images([10, 10]), ...config('a5', 'auto', '10', 'contain') }), 'Choose A4 or US Letter.');
assert.equal(failure({ images: images([10, 10]), ...config('a4', 'diagonal', '10', 'contain') }), 'Choose auto, portrait or landscape.');
assert.equal(failure({ images: images([10, 10]), ...config('a4', 'auto', '10', 'stretch') }), 'Choose fit inside or fill page.');
assert.equal(failure({ images: images([0, 10]), ...config('a4', 'auto', '10', 'contain') }), 'Every image needs a width and height in pixels.');
assert.equal(failure({ images: images([10, -4]), ...config('a4', 'auto', '10', 'contain') }), 'Every image needs a width and height in pixels.');
assert.equal(failure({ images: images([10, 'wide']), ...config('a4', 'auto', '10', 'contain') }), 'Every image needs a width and height in pixels.');

// ---------- The PDF byte structure.
const jpegOne = Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0xff, 0xd9]);
const jpegTwo = Uint8Array.from([0xff, 0xd8, 0x00, 0x01, 0x02, 0x03, 0xfe, 0xff, 0xd9]);
const layoutTwo = plan({ images: images([1200, 1800], [1600, 900]), ...config('a4', 'auto', '10', 'cover') });
const pdfPages = layoutTwo.pages.map((page, index) => ({
  jpeg: index === 0 ? jpegOne : jpegTwo,
  pixelWidth: 1200,
  pixelHeight: 1800,
  pageWidthPt: page.pageWidthPt,
  pageHeightPt: page.pageHeightPt,
  drawXPt: page.drawXPt,
  drawYPt: page.drawYPt,
  drawWidthPt: page.drawWidthPt,
  drawHeightPt: page.drawHeightPt,
  clip: page.clip
}));
const bytes = C.buildPdf(pdfPages);
const pdf = Buffer.from(bytes).toString('latin1');
assert.ok(pdf.startsWith('%PDF-1.4\n'), 'the file starts with a PDF header');
assert.ok(pdf.endsWith('%%EOF\n'), 'the file ends with the EOF marker');
assert.equal(pdf.indexOf('%PDF-1.4'), 0, 'the header is first');
assert.ok(pdf.includes('/Type /Catalog /Pages 2 0 R'), 'the catalog points at the page tree');
assert.ok(pdf.includes('/Count 2'), 'the page tree counts two pages');
assert.ok(pdf.includes('/Kids [3 0 R 6 0 R]'), 'the page tree lists both page objects');
assert.equal((pdf.match(/\/Type \/Page /g) || []).length, 2, 'two page objects');
assert.equal((pdf.match(/\/Type \/XObject \/Subtype \/Image/g) || []).length, 2, 'two image objects');
assert.equal((pdf.match(/\/Filter \/DCTDecode/g) || []).length, 2, 'both images use DCTDecode');
assert.ok(pdf.includes('/Width 1200 /Height 1800'), 'the image dictionary carries the pixel size');
assert.ok(pdf.includes('/Length ' + jpegOne.length + ' >>\nstream\n'), 'the first image length matches its bytes');
assert.ok(pdf.includes('/Length ' + jpegTwo.length + ' >>\nstream\n'), 'the second image length matches its bytes');
const firstAt = pdf.indexOf('%PDF-1.4') + jpegOne.length;
assert.ok(Buffer.from(bytes).includes(Buffer.from(jpegOne)), 'the first JPEG is embedded verbatim');
assert.ok(Buffer.from(bytes).includes(Buffer.from(jpegTwo)), 'the second JPEG is embedded verbatim');
assert.ok(pdf.includes('/MediaBox [0 0 595.28 841.89]'), 'the first page box is A4 portrait');
assert.ok(pdf.includes('/MediaBox [0 0 841.89 595.28]'), 'the second page box is A4 landscape');
assert.ok(pdf.includes('q\n28.35 28.35 538.58 785.2 re\nW n\n'), 'the first content stream clips to the A4 content box');

// Cross-reference table: every entry must point at its object header.
const xrefAt = pdf.lastIndexOf('\nxref\n');
assert.ok(xrefAt > 0, 'an xref table exists');
const startxrefAt = pdf.lastIndexOf('startxref\n');
const startxrefValue = Number(pdf.slice(startxrefAt + 'startxref\n'.length).split('\n')[0]);
assert.equal(startxrefValue, xrefAt + 1, 'startxref points at the xref keyword');
const xrefBody = pdf.slice(xrefAt + 1, pdf.indexOf('trailer', xrefAt));
const lines = xrefBody.split('\n');
assert.equal(lines[0], 'xref', 'xref keyword');
assert.equal(lines[1], '0 9', 'one free entry plus eight objects');
assert.equal(lines[2], '0000000000 65535 f ', 'the free entry');
const offsets = lines.slice(3, 11).map((line) => Number(line.slice(0, 10)));
offsets.forEach((offset, index) => {
  assert.ok(lineLooksLikeObject(pdf, offset, index + 1), `xref entry ${index + 1} points at its object header`);
});
function lineLooksLikeObject(text, offset, objectNumber){
  return text.slice(offset, offset + String(objectNumber).length + 6) === objectNumber + ' 0 obj';
}
assert.equal(xrefAt >= 0 && startxrefValue > 0, true, 'the table is reachable');

// The page geometry inside the file follows the plan, not the other way round.
const containBytes = C.buildPdf([{ jpeg: jpegOne, pixelWidth: 1200, pixelHeight: 1800,
  ...layoutTwo.pages[0], clip: null }]);
const containText = Buffer.from(containBytes).toString('latin1');
assert.ok(!/\nW n\n/.test(containText), 'a contained image needs no clip path');

// ---------- Catalogue replay against the decimal oracle.
const cases = { golden: 0, boundary: 0, validation: 0 };
for (const testCase of record.testCases){
  cases[testCase.kind] += 1;
  if (testCase.kind === 'validation'){
    assert.equal(failure(testCase.input), testCase.expected.error, testCase.name + ': refusal text');
    continue;
  }
  const report = plan(testCase.input);
  assert.equal(report.pageCount, testCase.expected.pageCount, testCase.name + ': pages');
  for (const [key, expected] of Object.entries(testCase.expected)){
    assert.equal(report[key], expected, testCase.name + ': ' + key);
  }
}
assert.ok(cases.golden >= 8, 'at least eight golden cases');
assert.ok(cases.boundary >= 6, 'at least six boundary cases');
assert.ok(cases.validation >= 4, 'at least four validation cases');

// ---------- The record and the page.
assert.equal(record.category, 'Image', 'category');
assert.equal(record.listed, true, 'listed');
assert.equal(record.risk, 'low', 'risk');
assert.equal(record.maturity, 'draft', 'maturity');
assert.ok(record.sources.length >= 2, 'cited sources');
assert.ok(record.sources.every((source) => /^https:\/\//.test(source.url)), 'sources are https');
assert.ok(record.sources.some((source) => /PDF 1\.7/.test(source.title)), 'the PDF specification is cited');
assert.ok(record.method && record.method.length > 400, 'method text');
assert.ok(record.description.length > 100, 'description');
assert.equal(record.aliases.length, new Set(record.aliases.map((alias) => alias.toLowerCase())).size, 'aliases are distinct');
assert.ok(record.aliases.includes('JPG to PDF'), 'alias present');
for (const tag of ['image', 'pdf', 'photos', 'conversion']){
  assert.ok(record.tags.includes(tag), 'tag: ' + tag);
}

assert.ok(html.includes('id="pdf-form"'), 'the form has an id');
assert.equal(/<button(?![^>]*\btype=)/.test(html), false, 'every button carries a type');
const ids = [...html.matchAll(/\sid="([^"]+)"/g)].map((match) => match[1]);
assert.equal(new Set(ids).size, ids.length, 'ids are unique');
assert.ok(html.includes('[hidden]{display:none!important}'), 'hidden wins over the shared display rules');
assert.ok(!/https?:\/\/(?!www\.w3\.org\/2000\/svg)/.test(html), 'no off-site URLs in the page');
assert.ok(html.includes('novalidate'), 'the form is novalidate');
assert.ok(/<label[^>]*for="in-page"/.test(html), 'the page size is labelled');
assert.ok(/<label[^>]*for="in-orientation"/.test(html), 'the orientation is labelled');
assert.ok(/<label[^>]*for="in-margin"/.test(html), 'the margin is labelled');
assert.ok(/<label[^>]*for="in-fit"/.test(html), 'the fit is labelled');
assert.ok(html.includes('aria-live="polite"'), 'results are announced');
assert.ok(html.includes('2,400'), 'the re-encode limit is stated');
assert.ok(html.includes('ISO 216'), 'the page size standard is named');

assert.equal(catalog.tools.length, 2985, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2723, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Image').length, 76, 'Image count');

console.log(`${slug}: ${record.testCases.length} catalog cases, ${sweep} layout configurations, the PDF structure and the page contract ok`);
