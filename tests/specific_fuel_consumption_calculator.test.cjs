/* Specific fuel consumption calculator: mass rate, daily burn, bunker volume,
   fuel per nautical mile and passage fuel, every catalog case, the refusals and
   the page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'specific-fuel-consumption-calculator';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* sfoc-core:start */';
const endMarker = '/* sfoc-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const coreSource = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(coreSource), 'the core stays free of DOM access');
const sandbox = {};
vm.createContext(sandbox);
vm.runInContext(coreSource + '\nthis.C = SfocCore;', sandbox);
const C = sandbox.C;

const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record exists');

const base = { power: '12000', sfoc: '170', density: '850', speed: '', distance: '' };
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

// ---- Default: 12,000 kW at 170 g/kWh, density 850 kg/m3, no passage.
const def = run();
near(def.rateKgH, 2040, 1e-12, 'fuel rate');
near(def.perDayT, 48.96, 1e-12, 'daily burn');
near(def.volumeLh, 2400, 1e-12, 'volume rate');
near(def.volumeDayM3, 57.6, 1e-12, 'daily volume');
assert.equal(def.headline, '48.96 t/day');
assert.equal(def.subline, '2,040 kg/h at 170 g/kWh \u00d7 12,000 kW');
assert.equal(def.rateText, '2,040.00 kg/h');
assert.equal(def.perDayText, '48.96 t');
assert.equal(def.volumeText, '2,400.00 L/h');
assert.equal(def.volumeDayText, '57.60 m\u00b3');
assert.equal(def.perNmKg, null);
assert.equal(def.passageHours, null);
assert.equal(def.passageT, null);
assert.equal(def.perNmText, null);
assert.equal(def.hoursText, null);
assert.equal(def.passageText, null);

// ---- A speed alone gives fuel per nautical mile; a distance adds passage fuel.
const speedOnly = run({ speed: '15' });
near(speedOnly.perNmKg, 136, 1e-12, 'fuel per nautical mile');
assert.equal(speedOnly.perNmText, '136.00 kg/nm');
assert.equal(speedOnly.passageHours, null);
const passage = run({ speed: '15', distance: '3000' });
near(passage.passageHours, 200, 1e-12, 'passage hours');
near(passage.passageT, 408, 1e-12, 'passage fuel');
assert.equal(passage.hoursText, '200.00 h');
assert.equal(passage.passageText, '408.00 t');
const noDensity = run({ density: '', speed: '15', distance: '3000' });
assert.equal(noDensity.volumeLh, null);
assert.equal(noDensity.volumeText, null);
assert.equal(noDensity.volumeDayText, null);
assert.equal(noDensity.headline, '48.96 t/day');
near(noDensity.passageT, 408, 1e-12, 'passage fuel without a density');

// ---- The relations hold across power, SFOC, density and passage settings.
const fmt = (x, n) => C.fmt(x, n);
let sweep = 0;
for (const power of [0.1, 1, 150, 12000, 200000]) {
  for (const sfoc of [0.1, 50, 170, 1000]) {
    for (const density of ['', '500', '850', '1200']) {
      for (const leg of [{ speed: '', distance: '' }, { speed: '12.5', distance: '' }, { speed: '12.5', distance: '1000' }]) {
        {
          const res = C.calculate({
            power: String(power), sfoc: String(sfoc), density,
            speed: leg.speed, distance: leg.distance
          });
          const rate = sfoc * power / 1000;
          near(res.rateKgH, rate, 1e-12, 'sweep rate');
          near(res.perDayT, rate * 24 / 1000, 1e-12, 'sweep day');
          assert.equal(res.headline, fmt(rate * 24 / 1000, 2) + ' t/day', 'sweep headline');
          assert.equal(res.subline,
            C.fmtTrim(rate, 2) + ' kg/h at ' + C.fmtTrim(sfoc, 3) + ' g/kWh \u00d7 ' + C.fmtTrim(power, 2) + ' kW',
            'sweep subline');
          assert.equal(res.rateText, fmt(rate, 2) + ' kg/h', 'sweep rate text');
          assert.equal(res.perDayText, fmt(rate * 24 / 1000, 2) + ' t', 'sweep day text');
          if (density === '') {
            assert.equal(res.volumeLh, null, 'sweep no volume');
            assert.equal(res.volumeText, null, 'sweep no volume text');
            assert.equal(res.volumeDayText, null, 'sweep no daily volume text');
          } else {
            const d = Number(density);
            near(res.volumeLh, rate / d * 1000, 1e-12, 'sweep volume');
            near(res.volumeDayM3, rate * 24 / d, 1e-12, 'sweep daily volume');
            assert.equal(res.volumeText, fmt(rate / d * 1000, 2) + ' L/h', 'sweep volume text');
            assert.equal(res.volumeDayText, fmt(rate * 24 / d, 2) + ' m\u00b3', 'sweep daily volume text');
          }
          if (leg.speed === '') {
            assert.equal(res.perNmKg, null, 'sweep no distance per mile');
            assert.equal(res.hoursText, null, 'sweep no passage time');
          } else {
            near(res.perNmKg, rate / 12.5, 1e-12, 'sweep fuel per mile');
            assert.equal(res.perNmText, fmt(rate / 12.5, 2) + ' kg/nm', 'sweep fuel per mile text');
            if (leg.distance === '') {
              assert.equal(res.passageHours, null, 'sweep no passage without distance');
              assert.equal(res.passageText, null, 'sweep no passage fuel without distance');
            } else {
              const hours = 1000 / 12.5;
              near(res.passageHours, hours, 1e-12, 'sweep passage hours');
              near(res.passageT, rate * hours / 1000, 1e-12, 'sweep passage fuel');
              assert.equal(res.hoursText, fmt(hours, 2) + ' h', 'sweep hours text');
              assert.equal(res.passageText, fmt(rate * hours / 1000, 2) + ' t', 'sweep passage text');
            }
          }
          sweep++;
        }
      }
    }
  }
}
assert.equal(sweep, 240, 'sweep combinations');

// ---- Numeric strings, signs and spaces are accepted as typed.
assert.equal(C.parseNum('  +3.5 ', false), 3.5);
assert.equal(C.parseNum('13.', false), 13);
assert.equal(C.parseNum('', true), null);
assert.ok(Number.isNaN(C.parseNum('abc', false)));
assert.equal(run({ power: ' 9900 ' }).power, 9900);

// ---- Refusals name the field and the limit.
assert.equal(failure({ power: 'abc' }), 'Enter the brake power and specific fuel consumption as numbers.');
assert.equal(failure({ sfoc: '' }), 'Enter the brake power and specific fuel consumption as numbers.');
assert.equal(failure({ power: '0' }), 'The brake power must be greater than zero.');
assert.equal(failure({ power: '-5' }), 'The brake power must be greater than zero.');
assert.equal(failure({ power: '200001' }), 'Keep the brake power at or below 200,000 kW.');
assert.equal(failure({ sfoc: '0' }), 'The specific fuel consumption must be greater than zero.');
assert.equal(failure({ sfoc: '-1' }), 'The specific fuel consumption must be greater than zero.');
assert.equal(failure({ sfoc: '1001' }), 'Keep the specific fuel consumption at or below 1,000 g/kWh.');
assert.equal(failure({ density: 'diesel' }), 'Enter the fuel density as a number, or leave it blank.');
assert.equal(failure({ density: '499' }), 'Keep the fuel density between 500 and 1,200 kg/m\u00b3.');
assert.equal(failure({ density: '1201' }), 'Keep the fuel density between 500 and 1,200 kg/m\u00b3.');
assert.equal(failure({ distance: '3000' }), 'Enter a passage speed as well as the distance.');
assert.equal(failure({ speed: 'fast' }), 'Enter the passage speed and distance as numbers, or leave both blank.');
assert.equal(failure({ speed: '0', distance: '100' }), 'The passage speed must be greater than zero.');
assert.equal(failure({ speed: '61', distance: '100' }), 'Keep the passage speed at or below 60 knots.');
assert.equal(failure({ speed: '12', distance: '0' }), 'The passage distance must be greater than zero.');
assert.equal(failure({ speed: '12', distance: '50001' }), 'Keep the passage distance at or below 50,000 nautical miles.');

// ---- Catalog record: counts, cases and metadata.
assert.equal(catalog.tools.length, 2909, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2647, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Oil, Gas & Marine Engineering').length, 73,
  'Oil, Gas & Marine Engineering count');
assert.equal(record.category, 'Oil, Gas & Marine Engineering');
assert.equal(record.subcategory, 'Estimation & calculation');
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.equal(record.reviewedAt, null);
assert.equal(record.listed, true);
assert.ok(record.method.length > 600, 'method documents the model and limits');
assert.equal(record.sources.length, 2, 'two published sources');
for (const source of record.sources) {
  assert.ok(source.title.length > 20, 'source has a descriptive title');
  assert.ok(/^https:\/\//.test(source.url), 'source URL is absolute');
}
assert.ok(/brake-specific_fuel_consumption/i.test(record.sources[0].url), 'definition source is the BSFC article');
assert.ok(/man-es\.com/.test(record.sources[1].url), 'marine source is the MAN Energy Solutions paper');
assert.ok(record.tags.length === new Set(record.tags).size, 'tags are internally unique');
assert.ok(record.aliases.length === new Set(record.aliases).size, 'aliases are internally unique');

const kinds = record.testCases.reduce((acc, item) => {
  acc[item.kind] = (acc[item.kind] || 0) + 1;
  return acc;
}, {});
assert.deepEqual(kinds, { golden: 9, boundary: 10, validation: 17 });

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

// ---- The page keeps its single inline script, ARIA output and labelled fields.
assert.ok(html.includes('id="out" aria-live="polite"'), 'result region is announced');
assert.ok(html.includes('role="alert" aria-live="polite"'), 'error region is announced');
assert.equal((html.match(/<script(?![^>]*src=)/g) || []).length, 1, 'one inline script');
assert.ok(html.includes('color:var(--on-accent,#fff)'), 'primary button uses the on-accent token');
assert.ok(!/https?:\/\//.test(html), 'no external request from the page');
assert.ok(!/<a [^>]*href="\/tools\//.test(html), 'no hand-written tool links');

console.log('specific fuel consumption calculator: ok');
