/* Box template calculator: the blank, notch and fold-line model in both
   directions, the telescoping-lid clearance relation, the corner-square area,
   the refusals, every catalog case and the page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'box-template-calculator';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* boxtpl-core:start */';
const endMarker = '/* boxtpl-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const coreSource = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(coreSource), 'the core stays free of DOM access');
const sandbox = {};
vm.createContext(sandbox);
vm.runInContext(coreSource + '\nthis.C = BoxTemplateCore;', sandbox);
const C = sandbox.C;

const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record exists');

const base = { unit: 'in', lid: 'telescoping', length: '6', width: '4', depth: '2',
  thickness: '0.06', clearance: '0.02', skirt: '1.5' };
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
  assert.ok(Math.abs(actual - expected) <= tolerance * Math.max(1, Math.abs(expected)),
    (label || 'value') + ': ' + actual + ' is not within ' + tolerance + ' of ' + expected);
};

// ---- Default box: outside = inside + 2t, blank = outside + 2d, corners d x d.
const def = run();
assert.equal(def.unit, 'in');
assert.equal(def.lid, 'telescoping');
near(def.outerLength, 6.12, 1e-12, 'outer length');
near(def.outerWidth, 4.12, 1e-12, 'outer width');
near(def.outerHeight, 2.06, 1e-12, 'outer height');
near(def.baseBlankLength, 10.12, 1e-12, 'base blank length');
near(def.baseBlankWidth, 8.12, 1e-12, 'base blank width');
near(def.baseArea, 10.12 * 8.12 - 4 * 4, 1e-12, 'base area');
near(def.lidInnerLength, 6.16, 1e-12, 'lid inner length');
near(def.lidBlankLength, 9.28, 1e-12, 'lid blank length');
near(def.lidBlankWidth, 7.28, 1e-12, 'lid blank width');
near(def.lidArea, 9.28 * 7.28 - 4 * 2.25, 1e-12, 'lid area');
near(def.totalArea, def.baseArea + def.lidArea, 1e-12, 'total area');
assert.equal(def.headline, '10.12 \u00d7 8.12 in');
assert.equal(def.subline, 'base blank \u00b7 lid blank 9.28 \u00d7 7.28 in');

// ---- The blank folds back to exactly the inside the user entered.
for (const unit of ['in', 'cm']) {
  for (const depth of [0.5, 1, 2, 5, 12]) {
    for (const thickness of [0.02, 0.06, 0.125, 0.25, 1]) {
      for (const clearance of [0, 0.02, 0.1, 0.5]) {
        for (const skirt of [0.4, 1, 1.5, 3, 8]) {
          const res = C.calculate({
            unit, lid: 'telescoping', length: '7.5', width: '5.25', depth: String(depth),
            thickness: String(thickness), clearance: String(clearance), skirt: String(skirt)
          });
          const L = 7.5;
          const W = 5.25;
          const t = thickness;
          // unfolding the walls recovers the outside footprint, then the inside
          near(res.baseBlankLength - 2 * depth - 2 * t, L, 1e-12, 'inside length recovered');
          near(res.baseBlankWidth - 2 * depth - 2 * t, W, 1e-12, 'inside width recovered');
          near(res.outerHeight, depth + t, 1e-12, 'outside height');
          // the lid clears the base by exactly the clearance on every side
          near(res.lidInnerLength - res.outerLength, 2 * clearance, 1e-12, 'lid length clearance');
          near(res.lidInnerWidth - res.outerWidth, 2 * clearance, 1e-12, 'lid width clearance');
          near(res.lidBlankLength - res.lidInnerLength, 2 * t + 2 * skirt, 1e-12, 'lid blank build-up');
          near(res.lidBlankWidth - res.lidInnerWidth, 2 * t + 2 * skirt, 1e-12, 'lid blank width build-up');
          // corner squares come out of both blanks
          near(res.baseArea, res.baseBlankLength * res.baseBlankWidth - 4 * depth * depth, 1e-12, 'base area');
          near(res.lidArea, res.lidBlankLength * res.lidBlankWidth - 4 * skirt * skirt, 1e-12, 'lid area');
          near(res.totalArea, res.baseArea + res.lidArea, 1e-12, 'total area');
          assert.ok(res.baseArea > 0 && res.lidArea > 0, 'positive areas');
          assert.ok(res.baseBlankLength > res.baseBlankWidth, 'length leads the blank');
        }
      }
    }
  }
}

// ---- One more depth unit adds two units to the blank and to each notch.
const shallow = run({ depth: '2' });
const deep = run({ depth: '3' });
near(deep.baseBlankLength - shallow.baseBlankLength, 2, 1e-12, 'blank grows with depth');
near(deep.baseNotch - shallow.baseNotch, 1, 1e-12, 'notch grows with depth');
near(deep.outerHeight - shallow.outerHeight, 1, 1e-12, 'height grows with depth');

// ---- Tray mode drops the lid blank entirely.
const tray = run({ lid: 'tray' });
assert.equal(tray.lid, 'tray');
assert.equal(tray.lidBlankLength, null);
assert.equal(tray.lidArea, null);
assert.equal(tray.totalArea, tray.baseArea);
assert.equal(tray.subline, 'open tray \u00b7 no lid blank');
assert.equal(run({ lid: 'tray', skirt: '' }).baseArea, tray.baseArea);

// ---- Numeric strings, signs and a trailing dot are accepted as typed.
assert.equal(run({ length: '6.' }).insideLength, 6);
assert.equal(run({ width: '+4.5' }).insideWidth, 4.5);
assert.equal(run({ clearance: '' }).clearance, 0);
assert.equal(run({ clearance: ' 0.02 ' }).clearance, 0.02);

// ---- Grouping in the headline once a blank passes 1,000 in.
const huge = run({ unit: 'cm', length: '9999', width: '10', depth: '10', thickness: '1', clearance: '0', skirt: '5' });
assert.equal(huge.headline, '10,021 \u00d7 32 cm');

// ---- Refusals name the field and the limit.
assert.equal(failure({ length: 'six' }), 'Enter the length, width, depth and board thickness as numbers.');
assert.equal(failure({ width: '' }), 'Enter the length, width, depth and board thickness as numbers.');
assert.equal(failure({ thickness: 'thin' }), 'Enter the length, width, depth and board thickness as numbers.');
assert.equal(failure({ depth: '0' }), 'Inside length, width and depth must be greater than zero.');
assert.equal(failure({ length: '-4' }), 'Inside length, width and depth must be greater than zero.');
assert.equal(failure({ thickness: '0' }), 'Board thickness must be greater than zero.');
assert.equal(failure({ clearance: '-0.1' }), 'Lid clearance cannot be negative.');
assert.equal(failure({ clearance: 'tight' }), 'Lid clearance must be a number or left blank.');
assert.equal(failure({ skirt: '0' }), 'Lid skirt depth must be greater than zero.');
assert.equal(failure({ skirt: '' }), 'Enter the lid skirt depth as a number.');
assert.equal(failure({ length: '401' }), 'Keep each box dimension at or below 400 in.');
assert.equal(failure({ unit: 'cm', width: '10001' }), 'Keep each box dimension at or below 10000 cm.');
assert.equal(failure({ thickness: '4.5' }), 'Board thickness must be at or below 4 in.');
assert.equal(failure({ clearance: '5' }), 'Lid clearance must be at or below 4 in.');
assert.equal(failure({ skirt: '401' }), 'Lid skirt depth must be at or below 400 in.');
// a tray needs no skirt, so a blank skirt is not an error there
assert.ok(run({ lid: 'tray', skirt: '' }).baseArea > 0);

// ---- Catalog record: counts, cases and metadata.
assert.equal(catalog.tools.length, 2885, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2624, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Crafts & Hobbies').length, 73,
  'Crafts & Hobbies count');
assert.equal(record.category, 'Crafts & Hobbies');
assert.equal(record.subcategory, 'Planning');
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.equal(record.reviewedAt, null);
assert.equal(record.listed, true);
assert.ok(record.method.length > 600);
assert.equal(record.sources.length, 0, 'bespoke arithmetic carries no citation');
assert.ok(record.tags.length === new Set(record.tags).size, 'tags are internally unique');
assert.ok(record.aliases.length === new Set(record.aliases).size, 'aliases are internally unique');

const kinds = record.testCases.reduce((acc, item) => {
  acc[item.kind] = (acc[item.kind] || 0) + 1;
  return acc;
}, {});
assert.deepEqual(kinds, { golden: 9, boundary: 10, validation: 13 });

for (const testCase of record.testCases) {
  if (testCase.kind === 'validation') {
    assert.equal(failure(testCase.input), testCase.expectedError, testCase.name);
    continue;
  }
  const actual = C.calculate(testCase.input);
  for (const [key, want] of Object.entries(testCase.expected)) {
    if (typeof want === 'number') {
      near(actual[key], want, 1e-9, testCase.name + ' ' + key);
    } else {
      assert.equal(actual[key], want, testCase.name + ' ' + key);
    }
  }
}

// ---- The page keeps its single inline script, ARIA output and unit hooks.
assert.ok(html.includes('id="out" aria-live="polite"'), 'result region is announced');
assert.ok(html.includes('role="alert" aria-live="polite"'), 'error region is announced');
assert.equal((html.match(/<script(?![^>]*src=)/g) || []).length, 1, 'one inline script');
assert.ok(html.includes('data-unit'), 'unit labels follow the select');
assert.ok(!/https?:\/\//.test(html), 'no external request from the page');

console.log('box template calculator: ok');
