/* Diffraction limit aperture: the Airy-disk arithmetic against the published
   first-minimum relation, the pixel-matched limits, the catalog replay and the
   page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'diffraction-limit-aperture-calculator';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* diffraction-core:start */';
const endMarker = '/* diffraction-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(core), 'the core stays free of DOM access');
const D = vm.runInThisContext('(function(){\n' + core + '\nreturn Diffraction;\n})', { filename: 'diffraction-core.js' })();
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record exists');

const close = (actual, expected, label, tolerance = 1e-9) => {
  assert.ok(Number.isFinite(actual), label + ': not finite');
  assert.ok(Math.abs(actual - expected) <= tolerance,
    label + ': expected ' + expected + ', got ' + actual);
};

// ---- The published first-minimum relation: the radius to the first dark ring
// is 1.22 x wavelength x f-number, so the ring diameter is twice that.
close(D.RAYLEIGH_FACTOR, 1.22, 'Rayleigh factor', 1e-12);
close(D.AIRY_FACTOR, 2 * D.RAYLEIGH_FACTOR, 'the diameter factor is twice the radius factor', 1e-12);

// ---- Aperture parsing accepts a bare number and the f/ forms.
assert.equal(D.parseAperture('8'), 8, 'bare number');
assert.equal(D.parseAperture('f/8'), 8, 'f/ form');
assert.equal(D.parseAperture('F2.8'), 2.8, 'capital F, no slash');
assert.equal(D.parseAperture(' f 5.6 '), 5.6, 'spaces and a lowercase f');
assert.equal(D.parseAperture('.95'), 0.95, 'leading decimal point');
assert.throws(() => D.parseAperture(''), /Enter an aperture f-number/);
assert.throws(() => D.parseAperture('wide'), /'wide' is not an aperture/);
assert.throws(() => D.parseAperture('8-11'), /'8-11' is not an aperture/);
assert.throws(() => D.parseAperture('f/'), /'f\/' is not an aperture/);

// ---- Independent oracle: work the relation in micrometres from a wavelength
// in nanometres, without reusing the page's constants beyond the definition.
const oracle = (aperture, wavelengthNm, pitch) => {
  const wavelengthUm = wavelengthNm / 1000;
  const diameter = 2 * 1.22 * wavelengthUm * aperture;
  return {
    diameter,
    radius: 1.22 * wavelengthUm * aperture,
    pixels: diameter / pitch,
    perPixel: 2 * 1.22 * wavelengthUm
  };
};
function makeRandom(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 4294967296;
  };
}
const random = makeRandom(20261202);
for (let index = 0; index < 300; index += 1) {
  const aperture = 1 + random() * 62;
  const wavelengthNm = 400 + random() * 350;
  const pitch = 1 + random() * 19;
  const result = D.analyze({ aperture, wavelengthNm, pixelPitchMicrons: pitch });
  const expected = oracle(aperture, wavelengthNm, pitch);
  close(result.airyDiameterUm, expected.diameter, 'airy diameter', 1e-9);
  close(result.rayleighRadiusUm, expected.radius, 'rayleigh radius', 1e-9);
  close(result.pixelsSpanned, expected.pixels, 'pixel span', 1e-9);
  // Each reported limit aperture puts a k-pixel disk on this sensor.
  close(result.limitAperture1px, expected.perPixel ? pitch / expected.perPixel : NaN, 'one-pixel limit', 1e-12);
  close(result.limitAperture2px, 2 * pitch / expected.perPixel, 'two-pixel limit', 1e-12);
  close(result.limitAperture3px, 3 * pitch / expected.perPixel, 'three-pixel limit', 1e-12);
  const atTwo = D.analyze({ aperture: result.limitAperture2px, wavelengthNm, pixelPitchMicrons: pitch });
  close(atTwo.pixelsSpanned, 2, 'the two-pixel aperture really spans two pixels', 1e-12);
  const doubled = D.analyze({ aperture: aperture * 2, wavelengthNm, pixelPitchMicrons: pitch });
  close(doubled.airyDiameterUm, result.airyDiameterUm * 2, 'the disk doubles with the f-number', 1e-9);
}

// ---- The visible band is narrower at the blue end.
const green = D.analyze({ aperture: 8, wavelengthNm: 550, pixelPitchMicrons: 4 });
const blue = D.analyze({ aperture: 8, wavelengthNm: 450, pixelPitchMicrons: 4 });
close(blue.airyDiameterUm / green.airyDiameterUm, 450 / 550, 'the disk scales with wavelength', 1e-12);
assert.ok(blue.limitAperture2px > green.limitAperture2px, 'blue light allows a wider aperture before the same blur');

// ---- The verdict follows the two-to-three pixel rule.
assert.equal(D.verdictFor(0.5), 'Pixel-limited');
assert.equal(D.verdictFor(1.999999), 'Pixel-limited');
assert.equal(D.verdictFor(2), 'At the limit');
assert.equal(D.verdictFor(2.999999), 'At the limit');
assert.equal(D.verdictFor(3), 'Diffraction-limited');
assert.equal(green.verdict, 'At the limit');
assert.equal(D.analyze({ aperture: 32, wavelengthNm: 550, pixelPitchMicrons: 4 }).verdict, 'Diffraction-limited');

// ---- Boundaries of the accepted ranges.
assert.equal(D.analyze({ aperture: 0.7, wavelengthNm: 380, pixelPitchMicrons: 0.5 }).aperture, 0.7);
assert.equal(D.analyze({ aperture: 128, wavelengthNm: 750, pixelPitchMicrons: 20 }).aperture, 128);
assert.throws(() => D.analyze({ aperture: 0, wavelengthNm: 550, pixelPitchMicrons: 4 }),
  /Enter an aperture above zero/);
assert.throws(() => D.analyze({ aperture: 0.5, wavelengthNm: 550, pixelPitchMicrons: 4 }),
  /between f\/0.7 and f\/128/);
assert.throws(() => D.analyze({ aperture: 8, wavelengthNm: 379, pixelPitchMicrons: 4 }),
  /between 380 and 750 nm/);
assert.throws(() => D.analyze({ aperture: 8, wavelengthNm: 751, pixelPitchMicrons: 4 }),
  /between 380 and 750 nm/);
assert.throws(() => D.analyze({ aperture: 8, wavelengthNm: 550, pixelPitchMicrons: 0.4 }),
  /between 0.5 and 20 micrometres/);
assert.throws(() => D.analyze({ aperture: 8, wavelengthNm: 550, pixelPitchMicrons: 21 }),
  /between 0.5 and 20 micrometres/);
assert.throws(() => D.analyze({ aperture: 8, wavelengthNm: 550, pixelPitchMicrons: NaN }),
  /pixel pitch in micrometres/);

// ---- Catalog metadata.
assert.equal(record.name, 'Diffraction Limit Aperture Calculator', 'name');
assert.equal(record.category, 'Image', 'Image category');
assert.equal(record.subcategory, 'Estimation & calculation', 'estimation subcategory');
assert.equal(record.risk, 'low', 'risk stays low: the page only reports an optical figure');
assert.equal(record.maturity, 'draft', 'maturity is draft like the other new pages');
assert.equal(record.reviewedAt, null, 'not yet reviewed');
assert.ok(record.description.length > 100, 'description states the inputs and outputs');
for (const word of ['Airy disk', 'pixel pitch', 'wavelength']) {
  assert.ok(record.description.includes(word), 'description mentions ' + word);
}
assert.equal(record.sources.length, 2, 'two sources');
for (const source of record.sources) {
  assert.match(source.url, /^https:\/\//, 'source has an https URL');
  assert.ok(source.title.length > 80, 'source title is specific');
}
assert.ok(record.sources.some((source) => source.url.includes('en.wikipedia.org/wiki/Airy_disk')), 'Airy disk source');
assert.ok(record.sources.some((source) => source.url.includes('cambridgeincolour.com')), 'pixel-size source');
assert.ok(/2\.44/.test(record.method), 'method states the ring-diameter factor');
assert.ok(/1\.22/.test(record.method), 'method states the ring-radius factor');
assert.ok(record.method.length > 600, 'the method explains the formulas and limits');
assert.equal(new Set(record.tags).size, record.tags.length, 'tags are internally unique');
assert.equal(new Set(record.aliases).size, record.aliases.length, 'aliases are internally unique');
for (const alias of ['Airy Disk Calculator', 'Diffraction Limit Calculator']) {
  assert.ok(record.aliases.includes(alias), 'alias present: ' + alias);
}
assert.equal(catalog.tools.length, 2781, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2520, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Image').length, 68, 'Image count');

// ---- Slug, name and aliases are unique across every record.
const owners = new Map();
for (const tool of catalog.tools) {
  for (const key of [tool.slug, tool.name].concat(tool.aliases || [])) {
    const folded = String(key).toLowerCase();
    if (!owners.has(folded)) owners.set(folded, new Set());
    owners.get(folded).add(tool.slug);
  }
}
for (const key of [record.slug, record.name].concat(record.aliases)) {
  assert.deepEqual(Array.from(owners.get(String(key).toLowerCase())), [slug], 'catalog key is unique: ' + key);
}

// ---- Replay every catalog test case.
let replayed = 0;
for (const testCase of record.testCases) {
  const input = testCase.input;
  if (testCase.kind === 'validation') {
    const run = () => {
      if (input.apertureText !== undefined) return D.parseAperture(input.apertureText);
      return D.analyze(input);
    };
    assert.throws(run, (error) => error.message === testCase.expectedError, testCase.name);
    replayed += 1;
    continue;
  }
  const result = D.analyze(input);
  for (const [field, expected] of Object.entries(testCase.expected)) {
    if (field === 'verdict') {
      assert.equal(result.verdict, expected, testCase.name + ' verdict');
    } else {
      close(result[field], expected, testCase.name + ' ' + field, 5e-6);
    }
    replayed += 1;
  }
}

// ---- Page contract: shared assets, labelled controls, no storage or network.
const markupIds = [...html.matchAll(/\sid="([^"]+)"/g)].map((match) => match[1]);
assert.equal(new Set(markupIds).size, markupIds.length, 'no duplicate element ids');
const requestedIds = [...html.matchAll(/getElementById\("([^"]+)"\)/g)].map((match) => match[1]);
assert.ok(requestedIds.length >= 12, 'the page looks up its controls');
for (const id of requestedIds) assert.ok(markupIds.includes(id), 'script looks up a missing element id: ' + id);
for (const label of ['for="aperture"', 'for="pitch"', 'for="wavelength"']) {
  assert.ok(html.includes('<label ' + label), 'control is labelled: ' + label);
}
assert.ok(/aria-describedby="aperture-hint"/.test(html), 'the aperture field explains its format');
assert.ok(/role="alert"/.test(html), 'errors are announced');
assert.ok(/aria-live="polite"/.test(html), 'results are announced');
assert.ok(/\/assets\/style\.css/.test(html), 'shared stylesheet');
assert.ok(/\/assets\/theme-init\.js/.test(html) && /\/assets\/app\.js/.test(html), 'shared scripts');
assert.ok(/<main>/.test(html) && /<h1>/.test(html), 'landmark and heading');
assert.ok(/min-height:44px/.test(html), 'controls keep a touch-sized target');
assert.ok(/focus-visible/.test(html), 'keyboard focus is visible');
assert.ok(/@media \(max-width:460px\)/.test(html), 'the layout collapses on narrow screens');
assert.ok(/overflow-wrap:anywhere/.test(html), 'long values wrap');
assert.ok(!/fetch\s*\(|XMLHttpRequest|localStorage|sessionStorage|indexedDB|sendBeacon|new Function|eval\s*\(/.test(html),
  'no network, storage or dynamic evaluation');
assert.ok(!/https?:\/\//.test(html), 'no external URLs');
assert.ok(!/<img\b|<iframe\b|@import|<link[^>]+href="(?!\/assets\/style\.css)/.test(html), 'no foreign assets');
assert.ok(!/[^\x00-\x7F]/.test(html), 'the page source stays ASCII');
assert.ok(!/\son[a-z]+="/i.test(html), 'no inline event handlers');

console.log('diffraction limit aperture: first-minimum relation over 300 seeded sensors, '
  + 'pixel-matched limits and ' + replayed + ' catalog fields replayed; page contract passes');
