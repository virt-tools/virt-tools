/* Chamfer calculator: the 45-degree equal-leg rule, the leg/hypotenuse
   relations at other angles, the removed-ring volume checked against a numeric
   integral, internal against external edges, the refusals, the catalog cases
   and the page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'chamfer-calculator';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* chamfer-core:start */';
const endMarker = '/* chamfer-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const coreSource = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(coreSource), 'the core stays free of DOM access');
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(coreSource + '\nmodule.exports = ChamferCore;', sandbox);
const C = sandbox.module.exports;

const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record exists');

const base = { unit: 'mm', edge: 'external', angle: 45, given: 'depth', value: 1, diameter: 20 };
const run = (overrides) => C.calculate(Object.assign({}, base, overrides || {}));
const failure = (overrides) => {
  try {
    run(overrides);
  } catch (error) {
    return error.message;
  }
  return 'no error';
};
const near = (actual, expected, tolerance, label) => {
  assert.ok(Math.abs(actual - expected) <= tolerance,
    (label || 'value') + ': ' + actual + ' is not within ' + tolerance + ' of ' + expected);
};

// ---- The 45-degree callout: equal legs, face = leg x sqrt(2), volume from the
//      ring between the shaft and the cone.
const def = run();
assert.equal(def.angle, 45);
assert.equal(def.axialDepth, 1);
assert.equal(def.radialWidth, 1);
near(def.faceWidth, Math.SQRT2, 1e-9, 'face width');
assert.equal(def.chamferDiameter, 18);
assert.equal(def.includedAngle, 90);
near(def.volume, Math.PI * 1 * 1 * (10 - 1 / 3), 1e-9, 'volume');
assert.equal(def.volumeBigUnit, 'cm\u00b3');
near(def.volumeBig, def.volume / 1000, 1e-12, 'cm3');
assert.equal(def.callout, '1 \u00d7 45\u00b0');
assert.equal(def.headline, '1 \u00d7 45\u00b0 shaft chamfer');
assert.equal(def.subline, '\u00d820 mm \u2192 \u00d818 mm \u00b7 30.4 mm\u00b3 removed');
assert.equal(run({ diameter: 4 }).chamferDiameter, 2);
assert.equal(run({ given: 'face', value: 1.414213562 }).axialDepth, 1);
assert.equal(run({ given: 'width', value: 3 }).axialDepth, 3);
assert.equal(run({ angle: '45\u00b0' }).axialDepth, 1);
assert.equal(run({ angle: ' 45 ' }).radialWidth, 1);

// ---- Any one leg fixes the other two: w = c tan(theta), f = c / cos(theta).
for (const angle of [1, 10, 22.5, 30, 37, 45, 55, 60, 75, 89]) {
  const theta = angle * Math.PI / 180;
  const result = run({ angle, value: 2, diameter: 40, edge: 'internal' });
  near(result.radialWidth, 2 * Math.tan(theta), 1e-8, 'width at ' + angle);
  near(result.faceWidth, 2 / Math.cos(theta), 1e-8, 'face at ' + angle);
  assert.equal(result.includedAngle, 2 * angle);
  near(result.chamferDiameter, 40 + 2 * result.radialWidth, 1e-8, 'chamfer diameter at ' + angle);
  // the same chamfer described by its width and by its face round trips
  const fromWidth = run({ angle, given: 'width', value: result.radialWidth, diameter: 40, edge: 'internal' });
  const fromFace = run({ angle, given: 'face', value: result.faceWidth, diameter: 40, edge: 'internal' });
  near(fromWidth.axialDepth, 2, 1e-7, 'depth from width at ' + angle);
  near(fromFace.axialDepth, 2, 1e-7, 'depth from face at ' + angle);
  near(fromFace.radialWidth, result.radialWidth, 1e-7, 'width from face at ' + angle);
}

// ---- The removed volume equals the ring integral, integrated numerically over
//      the chamfer length with a fine midpoint rule.
const ringVolume = (edge, radius, width, depth, steps) => {
  const step = depth / steps;
  let total = 0;
  for (let index = 0; index < steps; index += 1) {
    const z = (index + 0.5) * step;
    const cone = edge === 'external'
      ? radius - width + width * z / depth
      : radius + width * z / depth;
    total += Math.PI * Math.abs(radius * radius - cone * cone) * step;
  }
  return total;
};
for (const edge of ['external', 'internal']) {
  for (const angle of [15, 30, 45, 60, 75]) {
    for (const diameter of [4, 12.7, 50]) {
      const result = run({ edge, angle, diameter, value: diameter / 10 });
      const reference = ringVolume(edge, diameter / 2, result.radialWidth, result.axialDepth, 20000);
      near(result.volume, reference, Math.max(1e-6, reference * 1e-6), edge + ' ' + angle + ' ' + diameter);
    }
  }
}

// ---- Internal edges open the bore and remove slightly more material than an
//      external chamfer of the same size cuts off.
const hole = run({ edge: 'internal' });
assert.equal(hole.chamferDiameter, 22);
assert.equal(hole.radialWidth, 1);
assert.equal(hole.headline, '1 \u00d7 45\u00b0 hole chamfer');
near(hole.volume, Math.PI * 1 * 1 * (10 + 1 / 3), 1e-9, 'hole volume');
assert.ok(hole.volume > def.volume, 'the bore ring removes more than the shaft ring');
assert.equal(run({ edge: 'internal', diameter: 8, value: 0.5 }).chamferDiameter, 9);

// ---- Inches stay inches; the big unit switches to cubic inches.
const inch = run({ unit: 'in', value: 0.0625, diameter: 1.5 });
assert.equal(inch.unit, 'in');
near(inch.radialWidth, 0.0625, 1e-9, 'inch width');
near(inch.faceWidth, 0.0625 * Math.SQRT2, 1e-9, 'inch face');
near(inch.chamferDiameter, 1.375, 1e-9, 'inch diameter');
assert.equal(inch.volumeBigUnit, 'in\u00b3');
assert.equal(inch.volumeBig, inch.volume);
assert.equal(inch.subline, '\u00d81.5 in \u2192 \u00d81.375 in \u00b7 0.008948 in\u00b3 removed');

// ---- The comparison table: the same depth at 30, 45 and 60 degrees.
const table = run();
assert.equal(table.rows.length, 3);
assert.equal(JSON.stringify(table.rows.map((row) => row.angle)), '[30,45,60]');
const at45 = table.rows.find((row) => row.angle === 45);
assert.equal(at45.radialWidth, table.radialWidth);
assert.equal(at45.faceWidth, table.faceWidth);
assert.equal(at45.volume, table.volume);
assert.equal(table.rows.every((row) => row.axialDepth === table.axialDepth), true);
const at30 = table.rows.find((row) => row.angle === 30);
const at60 = table.rows.find((row) => row.angle === 60);
near(at30.radialWidth, Math.tan(30 * Math.PI / 180), 1e-9, 'table 30 width');
near(at60.radialWidth, Math.tan(60 * Math.PI / 180), 1e-9, 'table 60 width');
assert.ok(at30.radialWidth < at45.radialWidth && at45.radialWidth < at60.radialWidth,
  'a steeper chamfer takes more radius at the same depth');
near(at60.faceWidth, table.axialDepth / Math.cos(60 * Math.PI / 180), 1e-9, 'table 60 face');
const steep = run({ value: 9.9, diameter: 21 });
assert.equal(steep.rows.find((row) => row.angle === 60).valid, false,
  'a row that leaves no shaft is flagged');
assert.equal(steep.rows.find((row) => row.angle === 30).valid, true);
assert.equal(run({ edge: 'internal', value: 9.9, diameter: 21 }).rows.every((row) => row.valid), true,
  'an internal edge has no radius limit');

// ---- Invariants across the grid: dimensions stay positive and consistent.
let checked = 0;
for (const unit of ['mm', 'in']) {
  for (const edge of ['external', 'internal']) {
    for (const angle of [1, 5, 30, 45, 60, 85, 89]) {
      for (const diameter of [0.5, 3, 20, 400]) {
        for (const given of ['depth', 'width', 'face']) {
          const value = given === 'face' ? diameter / 4 : diameter / 8;
          let result;
          try {
            result = C.calculate({ unit, edge, angle, given, value, diameter });
          } catch (error) {
            assert.equal(edge, 'external', 'only an external edge refuses a wide chamfer');
            assert.match(error.message, /^A radial width of .* would leave no shaft on a .* diameter; keep it below .*\.$/);
            continue;
          }
          near(result.radialWidth, result.axialDepth * Math.tan(angle * Math.PI / 180), 1e-7,
            'width identity ' + unit + edge + angle);
          near(result.faceWidth, result.axialDepth / Math.cos(angle * Math.PI / 180), 1e-7,
            'face identity ' + unit + edge + angle);
          assert.ok(result.radialWidth > 0 && result.axialDepth > 0 && result.faceWidth > 0, 'positive legs');
          assert.ok(result.faceWidth >= result.axialDepth - 1e-12 && result.faceWidth >= result.radialWidth - 1e-12,
            'the face is the longest side');
          assert.ok(result.volume >= 0, 'volume is not negative');
          near(result.chamferDiameter, edge === 'external'
            ? diameter - 2 * result.radialWidth
            : diameter + 2 * result.radialWidth, 1e-8, 'chamfer diameter');
          checked += 1;
        }
      }
    }
  }
}

// ---- Numeric strings behave like numbers.
assert.deepEqual(C.calculate({ angle: '45', value: '1', diameter: '20' }), run());

// ---- Refusals.
assert.equal(failure({ unit: 'cm' }), 'Unit must be millimetres or inches.');
assert.equal(failure({ edge: 'shaft' }), 'Edge must be external (a shaft end) or internal (a hole mouth).');
assert.equal(failure({ given: 'length' }), 'Pick the dimension you know: axial depth, radial width or face width.');
assert.equal(failure({ angle: 0 }), 'The chamfer angle must be between 1 and 89 degrees from the axis.');
assert.equal(failure({ angle: 90 }), 'The chamfer angle must be between 1 and 89 degrees from the axis.');
assert.equal(failure({ angle: '' }), 'The chamfer angle must be between 1 and 89 degrees from the axis.');
assert.equal(failure({ angle: 'x' }), 'The chamfer angle must be between 1 and 89 degrees from the axis.');
assert.equal(failure({ angle: -45 }), 'The chamfer angle must be between 1 and 89 degrees from the axis.');
assert.equal(failure({ diameter: '' }), 'Enter the shaft diameter.');
assert.equal(failure({ edge: 'internal', diameter: '' }), 'Enter the hole diameter.');
assert.equal(failure({ diameter: 0 }), 'The shaft diameter must be a number from 0.01 to 10,000 mm.');
assert.equal(failure({ diameter: 10001 }), 'The shaft diameter must be a number from 0.01 to 10,000 mm.');
assert.equal(failure({ unit: 'in', diameter: 401 }), 'The shaft diameter must be a number from 0.0005 to 400 in.');
assert.equal(failure({ value: '' }), 'Enter the chamfer axial depth.');
assert.equal(failure({ given: 'face', value: '' }), 'Enter the chamfer face width.');
assert.equal(failure({ value: -1 }), 'The chamfer axial depth must be a number from 0.001 to 5,000 mm.');
assert.equal(failure({ value: 5001 }), 'The chamfer axial depth must be a number from 0.001 to 5,000 mm.');
assert.equal(failure({ unit: 'in', value: 201 }), 'The chamfer axial depth must be a number from 0.0001 to 200 in.');
assert.equal(failure({ given: 'width', value: 10, diameter: 20 }),
  'A radial width of 10 mm would leave no shaft on a 20 mm diameter; keep it below 10 mm.');
assert.equal(failure({ given: 'width', value: 11.2, diameter: 22 }),
  'A radial width of 11.2 mm would leave no shaft on a 22 mm diameter; keep it below 11 mm.');
assert.equal(run({ given: 'width', value: 9.999, diameter: 20 }).chamferDiameter, 0.002);
assert.equal(run({ edge: 'internal', given: 'width', value: 10, diameter: 20 }).chamferDiameter, 40);

// ---- Catalog record: counts, cases and metadata.
assert.equal(catalog.tools.length, 2796, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2535, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Mechanical & Structural Engineering').length, 69,
  'Mechanical & Structural Engineering count');
assert.equal(record.category, 'Mechanical & Structural Engineering');
assert.equal(record.subcategory, 'Estimation & calculation');
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.equal(record.reviewedAt, null);
assert.equal(record.listed, true);
assert.ok(record.method.length > 600);
assert.equal(record.sources.length, 2);
assert.equal(record.sources[0].url, 'https://en.wikipedia.org/wiki/Chamfer');
assert.equal(record.sources[1].url, 'https://mathworld.wolfram.com/ConicalFrustum.html');
assert.ok(record.tags.length === new Set(record.tags).size, 'tags are internally unique');
assert.ok(record.aliases.length === new Set(record.aliases).size, 'aliases are internally unique');

const kinds = record.testCases.reduce((acc, item) => {
  acc[item.kind] = (acc[item.kind] || 0) + 1;
  return acc;
}, {});
assert.deepEqual(kinds, { golden: 8, boundary: 7, validation: 14 });

for (const testCase of record.testCases) {
  if (testCase.kind === 'validation') {
    assert.equal(failure(testCase.input), testCase.expectedError, testCase.name);
    continue;
  }
  const actual = C.calculate(testCase.input);
  for (const [key, expected] of Object.entries(testCase.expected)) {
    assert.equal(JSON.stringify(actual[key]), JSON.stringify(expected), testCase.name + ': ' + key);
  }
}

// ---- Uniqueness across the catalog.
assert.equal(catalog.tools.filter((tool) => tool.name.toLowerCase() === record.name.toLowerCase()).length, 1);
for (const alias of record.aliases) {
  assert.equal(catalog.tools.filter((tool) =>
    (tool.aliases || []).some((item) => item.toLowerCase() === alias.toLowerCase())).length,
  1, 'alias is unique: ' + alias);
}

// ---- Page contract.
assert.match(html, /<html lang="en">/);
assert.match(html, /<meta name="viewport"/);
assert.match(html, /<link rel="stylesheet" href="\/assets\/style.css">/);
assert.match(html, /<script src="\/assets\/app.js"><\/script>/);
assert.match(html, /<div id="site-header"><\/div>/);
assert.match(html, /<h1>Chamfer Calculator<\/h1>/);
assert.match(html, /<form id="chamfer-form" novalidate>/);
assert.equal((html.match(/<h1/g) || []).length, 1, 'one page heading');
assert.equal((html.match(/<label\b[^>]*\bfor="/g) || []).length, 6, 'every control is labelled');
assert.equal((html.match(/<input/g) || []).length, 3);
assert.equal((html.match(/<select/g) || []).length, 3);
assert.equal((html.match(/<button type="submit">/g) || []).length, 1);
assert.equal((html.match(/<button type="button"/g) || []).length, 2);
assert.ok(!/\bfetch\(|XMLHttpRequest|import\s*\(|\beval\(|new Function|localStorage|sessionStorage/.test(html),
  'no network calls, no eval, no storage');
assert.ok(!/<iframe|<img|<canvas/.test(html), 'no embedded media');
assert.ok(!/https?:\/\/(?!www\.w3\.org)/.test(html), 'no external reference in the page');
assert.match(html, /nothing is stored and nothing is sent/i, 'the privacy note stays on the page');
assert.match(html, /min-height:46px/, 'controls keep a touch-sized target');
assert.equal((html.match(/\/\* chamfer-core:start \*\//g) || []).length, 1);
assert.equal((html.match(/\/\* chamfer-core:end \*\//g) || []).length, 1);

const ids = ['chamfer-form', 'unit', 'edge', 'diameter', 'angle', 'given', 'value', 'chamfer-err', 'chamfer-out'];
for (const id of ids) {
  assert.ok(html.includes('id="' + id + '"'), 'missing id ' + id);
}

console.log('chamfer calculator OK: ' + checked + ' sweep cases, ' + record.testCases.length +
  ' catalog cases, the 45-degree rule, the ring integral, refusals, uniqueness and page contract OK');
