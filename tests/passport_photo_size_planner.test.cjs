/* Passport photo size planner: the fixture is produced by an exact Fraction
   reference from the published millimetre sizes (pixels = mm x dpi / 25.4,
   rounded half up), the identities that follow from it, the parsing contract,
   and the page and catalogue contracts. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'passport-photo-size-planner';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* passportphoto-core:start */';
const endMarker = '/* passportphoto-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const coreSource = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(coreSource), 'the core stays free of DOM access');
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(coreSource + '\nmodule.exports = PassportPhotoCore;', sandbox);
const C = sandbox.module.exports;

const fixture = JSON.parse(fs.readFileSync(path.join(root, 'tests/fixtures/passport_photo_vectors.json'), 'utf8'));
const near = (actual, expected, label, relative) => {
  const rel = relative === undefined ? 1e-9 : relative;
  assert.ok(Number.isFinite(actual), label + ': ' + actual + ' is not a finite number');
  assert.ok(Math.abs(actual - expected) <= rel * Math.max(1, Math.abs(expected)),
    label + ': ' + actual + ' is not within ' + rel + ' of ' + expected);
};
const failure = (input) => {
  try { C.analyze(input); } catch (error) { return error.message; }
  return null;
};

// ---- Constants the page turns on.
assert.equal(C.MM_PER_IN, 25.4, 'an inch is exactly 25.4 millimetres');
assert.equal(C.DPI_MIN, 150, 'lowest resolution');
assert.equal(C.DPI_MAX, 1200, 'highest resolution');
assert.deepEqual(Object.keys(C.STANDARDS), ['us', 'uk', 'ca', 'au'], 'the four cited standards');
assert.deepEqual(Object.keys(C.SHEETS), ['photo4x6', 'photo5x7', 'a4', 'letter'], 'the four sheets');

// ---- The published sizes, straight from the cited pages.
near(C.STANDARDS.us.widthMm, 50.8, 'the US photo is 2 inches wide');
near(C.STANDARDS.uk.heightMm, 45, 'the UK photo is 45 mm high');
near(C.STANDARDS.ca.widthMm, 50, 'the Canadian photo is 50 mm wide');
near(C.STANDARDS.au.headMinMm, 32, 'the Australian head band starts at 32 mm');

// ---- Pixel arithmetic: the default is exactly the official 600 x 600 US digital photo.
const us = C.analyze({ standard: 'us', dpi: '300', sheet: 'a4' });
assert.equal(us.pxW, 600, '2 in at 300 DPI is 600 px');
assert.equal(us.pxH, 600, 'square US photo');
assert.equal(us.headMinPx, 300, '1 in at 300 DPI');
assert.equal(us.headMaxPx, 413, '1 3/8 in at 300 DPI rounds up');
assert.equal(us.copies, 20, 'twenty US photos on A4');
assert.equal(C.pixels(45, 300), 531, '45 mm at 300 DPI rounds down');
assert.equal(C.pixels(45, 600), 1063, '45 mm at 600 DPI rounds up');

// ---- Identities: every case follows from the published sizes, not the page's own output.
for (const testCase of fixture.cases) {
  if (testCase.expectedError) continue;
  const value = C.analyze(testCase.input);
  near(value.widthIn * C.MM_PER_IN, value.widthMm, 'inches convert back in ' + testCase.name);
  near(value.heightIn * C.MM_PER_IN, value.heightMm, 'height converts back in ' + testCase.name);
  assert.ok(Number.isInteger(value.pxW) && Number.isInteger(value.pxH), 'whole pixels in ' + testCase.name);
  assert.ok(value.headMaxPx > value.headMinPx, 'the head band has width in ' + testCase.name);
  assert.ok(value.headMaxMm < value.heightMm, 'the crown band sits inside the frame in ' + testCase.name);
  assert.equal(value.copies, value.sheetCols * value.sheetRows, 'copies are the grid in ' + testCase.name);
  assert.ok(value.copies >= 1, 'at least one copy in ' + testCase.name);
}

// ---- The exact fixture: every golden, boundary and validation case.
const byKind = (kind) => fixture.cases.filter((testCase) => testCase.kind === kind).length;
assert.equal(fixture.cases.length, 31, 'catalog cases');
assert.equal(byKind('golden'), 16, 'golden cases');
assert.equal(byKind('boundary'), 5, 'boundary cases');
assert.equal(byKind('validation'), 10, 'validation cases');
for (const testCase of fixture.cases) {
  if (testCase.expectedError) {
    assert.equal(failure(testCase.input), testCase.expectedError, testCase.name);
    continue;
  }
  const value = C.analyze(testCase.input);
  for (const [key, expected] of Object.entries(testCase.expected)) {
    if (key === 'standard' || key === 'sheet') assert.equal(value[key], expected, testCase.name + '.' + key);
    else if (key === 'dpi' || key === 'pxW' || key === 'pxH' || key === 'headMinPx' || key === 'headMaxPx' ||
             key === 'sheetCols' || key === 'sheetRows' || key === 'copies') {
      assert.equal(value[key], expected, testCase.name + '.' + key);
    } else near(value[key], expected, testCase.name + '.' + key);
  }
}

// ---- Parsing: spaces and a leading zero are accepted, exponents and signs are not.
assert.equal(C.analyze({ standard: ' uk ', dpi: ' 0300 ', sheet: ' a4 ' }).dpi, 300, 'trimmed resolution');
assert.match(failure({ standard: 'us', dpi: '+300', sheet: 'a4' }), /Resolution must be a whole number/);
assert.match(failure({ standard: 'us', dpi: '3e2', sheet: 'a4' }), /Resolution must be a whole number/);
assert.match(failure({ standard: 'us', dpi: '  ', sheet: 'a4' }), /Resolution must be a whole number/);
assert.match(failure({ standard: 'US', dpi: '300', sheet: 'a4' }), /Choose one of the listed photo standards/);

// ---- Catalog contract.
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const matches = catalog.tools.filter((tool) => tool.slug === slug);
assert.equal(matches.length, 1, 'slug must exist exactly once');
const entry = matches[0];
assert.equal(entry.name, 'Passport & ID Photo Size Planner');
assert.equal(entry.category, 'Image');
assert.equal(entry.subcategory, 'Planning');
assert.equal(entry.risk, 'low');
assert.equal(entry.maturity, 'draft');
assert.equal(entry.reviewedAt, null);
assert.equal(entry.listed, true);
assert.equal(entry.legacyCategory, null);
assert.equal(new Set(entry.tags).size, entry.tags.length, 'duplicate tags');
assert.equal(new Set(entry.aliases).size, entry.aliases.length, 'duplicate aliases');
assert.ok(entry.tags.includes('passport-photo') && entry.tags.includes('photo-size'), 'tags name the subject');
assert.ok(entry.method.length > 800, 'method documents the sizes, the pixel math and the caveats');
assert.equal(entry.sources.length, 4);
assert.equal(entry.sources[0].url, 'https://travel.state.gov/en/passports/apply/help/photos.html');
assert.equal(entry.sources[1].url, 'https://www.gov.uk/photos-for-passports/photo-requirements');
assert.equal(entry.sources[2].url, 'https://www.canada.ca/en/immigration-refugees-citizenship/services/canadian-passports/photos.html');
assert.equal(entry.sources[3].url, 'https://www.passports.gov.au/help/passport-photos');
assert.ok(/25\.4/.test(entry.sources[0].title), 'the head band is cited');
assert.deepEqual(entry.testCases, fixture.cases, 'the catalog cases are the fixture cases');

// ---- Page contract: shared shell, accessible controls, no runtime foreign APIs.
assert.ok(!/fetch\(|XMLHttpRequest|localStorage|sessionStorage|indexedDB|WebSocket/.test(html), 'network or storage API found');
assert.ok(!/<script[^>]+src="https?:/i.test(html), 'remote script');
assert.ok(!/<link[^>]+href="https?:/i.test(html), 'remote stylesheet');
assert.ok(!/on(?:click|input|change|submit)=/i.test(html), 'inline handler');
assert.ok(!/\beval\s*\(|new\s+Function\b/.test(html), 'unsafe script evaluation');
assert.ok(html.includes('<form id="pp-form" novalidate>'), 'form missing');
assert.ok(html.includes('type="submit"'), 'submit missing');
assert.ok(html.includes('role="alert"'), 'error announcement missing');
assert.ok(html.includes('aria-live="polite" aria-atomic="true"'), 'result region missing');
assert.ok(html.includes('/assets/app.js') && html.includes('/assets/style.css'), 'shared shell assets missing');
assert.ok(html.includes('<option value="us" selected>'), 'the US standard is the default');
assert.ok(html.includes('min-height:44px'), 'controls must stay at a 44 px touch target');
assert.ok(/@media \(max-width:360px\)/.test(html), 'small-screen rule missing');
assert.ok(html.includes('var(--on-accent,#fff)'), 'the primary button uses the on-accent token');
assert.ok(!/style="[^"]*width:\s*\d{3,}px/.test(html), 'fixed wide inline styles');
for (const id of ['standard', 'dpi', 'sheet']) {
  assert.ok(html.includes('for="' + id + '"'), 'missing label for ' + id);
  assert.ok(html.includes('id="' + id + '"'), 'missing control ' + id);
}
for (const id of ['pp-form', 'pp-err', 'pp-out', 'pp-preview', 'reset', 'submit']) {
  assert.ok(html.includes('id="' + id + '"'), 'missing id ' + id);
}

const publicCount = catalog.tools.filter((tool) => tool.listed).length;
assert.equal(publicCount, 2588, 'public total');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Image').length, 71, 'Image count');

console.log('passport-photo: ' + fixture.cases.length + ' catalog cases, the Fraction fixture, the pixel identities and page contracts passed');
