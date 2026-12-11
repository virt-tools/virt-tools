/* Container loading calculator: catalog replay, an independent grid-packing
   reference, the payload cap, refusals and the page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'container-load-calculator';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* container-core:start */';
const endMarker = '/* container-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(core), 'the core stays free of DOM access');
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = ContainerCore;', sandbox);
const C = sandbox.module.exports;

const plain = (value) => JSON.parse(JSON.stringify(value));
const run = (input) => plain(C.run(input));
const failure = (input) => {
  try { run(input); } catch (error) { return error.message; }
  return null;
};
const near = (actual, expected, label, tolerance) => {
  const limit = tolerance === undefined ? 0.006 : tolerance;
  assert.ok(Math.abs(actual - expected) < limit, label + ': ' + actual + ' vs ' + expected);
};

// ---- An independent reference: build every ordering from the three edges
// and keep the best count, the shorter stack on a tie.
function referenceLoad(L, W, H, carton) {
  const orders = [];
  for (let a = 0; a < 3; a += 1) {
    for (let b = 0; b < 3; b += 1) {
      if (b === a) continue;
      for (let c = 0; c < 3; c += 1) {
        if (c === a || c === b) continue;
        orders.push([carton[a], carton[b], carton[c]]);
      }
    }
  }
  let best = null;
  for (const order of orders) {
    const along = Math.floor((L + 1e-9) / order[0]);
    const across = Math.floor((W + 1e-9) / order[1]);
    const layers = Math.floor((H + 1e-9) / order[2]);
    const perLayer = along * across;
    const total = perLayer * layers;
    if (!best || total > best.total
      || (total === best.total && layers < best.layers)
      || (total === best.total && layers === best.layers && perLayer > best.perLayer)) {
      best = { total, perLayer, layers, order };
    }
  }
  return best;
}

// ---- Exported contract.
assert.equal(C.LIMITS.containerMax, 2000);
assert.equal(C.LIMITS.cartonMax, 500);
assert.equal(typeof C.MESSAGES.noFit, 'string');
assert.deepEqual(plain(Object.keys(C)).sort(), ['LIMITS', 'MESSAGES', 'parseNumber', 'roundTo', 'run']);

const base = {
  containerLength: '589', containerWidth: '234', containerHeight: '238',
  cartonLength: '60', cartonWidth: '40', cartonHeight: '40'
};

// ---- Hand-worked 20 ft case: 9 along, 5 across, 5 layers.
const twenty = run(base);
assert.equal(twenty.cartons, 225);
assert.equal(twenty.perLayer, 45);
assert.equal(twenty.layers, 5);
assert.equal(twenty.along, 9);
assert.equal(twenty.across, 5);
assert.deepEqual(twenty.order, { length: 60, width: 40, height: 40 });
assert.equal(twenty.containerVolume, 32.8, '5.89 x 2.34 x 2.38 m');
assert.equal(twenty.cartonVolume, 0.096);
assert.equal(twenty.usedVolume, 21.6);
assert.equal(twenty.utilisation, 65.8);
assert.equal(twenty.totalWeight, null);
assert.deepEqual(twenty.warnings, []);

// ---- A 40 ft holds 20 along instead of 9.
const forty = run(Object.assign({}, base, { containerLength: '1203' }));
assert.equal(forty.cartons, 500);
assert.equal(forty.perLayer, 100);
assert.equal(forty.layers, 5);

// ---- The high cube ties on 600 cartons, so the shorter stack wins: 4 layers
// of 150 rather than 6 layers of 100.
const highCube = run(Object.assign({}, base, { containerLength: '1203', containerHeight: '269' }));
assert.equal(highCube.cartons, 600);
assert.equal(highCube.layers, 4, 'the tie-break prefers the shorter stack');
assert.equal(highCube.perLayer, 150);
assert.deepEqual(highCube.order, { length: 40, width: 40, height: 60 });

// ---- An exact fit uses every cubic centimetre.
const exact = run({
  containerLength: '600', containerWidth: '240', containerHeight: '240',
  cartonLength: '50', cartonWidth: '40', cartonHeight: '30'
});
assert.equal(exact.cartons, 576);
assert.equal(exact.utilisation, 100);
assert.equal(exact.usedVolume, 34.56);

// ---- The payload can be the binding limit.
const capped = run(Object.assign({}, base, { cartonWeight: '5', payload: '1000' }));
assert.equal(capped.cartons, 200, '1000 / 5');
assert.equal(capped.geometric, 225);
assert.equal(capped.weightLimited, true);
assert.equal(capped.totalWeight, 1000);
assert.equal(capped.usedVolume, 19.2);
assert.deepEqual(capped.warnings, ['The payload allows 200 cartons; the floor plan fits 225.']);

const loose = run(Object.assign({}, base, { cartonWeight: '12', payload: '26000' }));
assert.equal(loose.cartons, 225, 'the payload allows 2166, so space binds');
assert.equal(loose.weightLimited, false);
assert.equal(loose.totalWeight, 2700);
assert.deepEqual(loose.warnings, []);

// ---- Seeded sweep against the independent reference.
let seed = 20261130;
const random = () => {
  seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
  return seed / 4294967296;
};
for (let trial = 0; trial < 120; trial += 1) {
  const container = [80 + random() * 1400, 80 + random() * 400, 80 + random() * 400];
  const carton = [3 + random() * 180, 3 + random() * 180, 3 + random() * 180];
  const input = {
    containerLength: container[0].toFixed(1), containerWidth: container[1].toFixed(1),
    containerHeight: container[2].toFixed(1),
    cartonLength: carton[0].toFixed(1), cartonWidth: carton[1].toFixed(1), cartonHeight: carton[2].toFixed(1)
  };
  const edges = [Number(input.cartonLength), Number(input.cartonWidth), Number(input.cartonHeight)];
  const reference = referenceLoad(Number(input.containerLength), Number(input.containerWidth),
    Number(input.containerHeight), edges);
  if (reference.total < 1) {
    assert.match(failure(input), /does not fit inside a .* container in any orientation\.$/,
      'a carton with no way up is refused, trial ' + trial);
    continue;
  }
  const result = run(input);
  assert.equal(result.cartons, reference.total, 'sweep total, trial ' + trial);
  assert.equal(result.perLayer, reference.perLayer, 'sweep layer, trial ' + trial);
  assert.equal(result.layers, reference.layers, 'sweep layers, trial ' + trial);
  near(result.usedVolume, reference.total * edges[0] * edges[1] * edges[2] / 1000000,
    'sweep volume, trial ' + trial, 0.011);
  const box = [Number(input.containerLength), Number(input.containerWidth), Number(input.containerHeight)];
  const containerVolume = box[0] * box[1] * box[2] / 1000000;
  const exactUsed = reference.total * edges[0] * edges[1] * edges[2] / 1000000;
  near(result.utilisation, exactUsed / containerVolume * 100, 'sweep use, trial ' + trial, 0.06);
  assert.ok(result.usedVolume <= result.containerVolume + 0.011, 'the load never exceeds the box, trial ' + trial);
  assert.equal(result.cartons, result.perLayer * Math.floor(result.cartons / result.perLayer) + result.cartons % result.perLayer,
    'the total is a whole number of layers plus part of one, trial ' + trial);

  // With a weight pair, the cap is applied to the same geometric total.
  if (trial % 3 === 0 && reference.total > 1) {
    const kg = (0.2 + random() * 40).toFixed(2);
    const payload = Math.min(100000, Math.max(1, Number(kg) * Math.max(2, reference.total - 5))).toFixed(1);
    const cappedRun = run(Object.assign({}, input, { cartonWeight: kg, payload: payload }));
    const allowed = Math.floor(Number(payload) / Number(kg) + 1e-9);
    assert.equal(cappedRun.cartons, Math.min(reference.total, allowed), 'weight cap, trial ' + trial);
    assert.equal(cappedRun.weightLimited, allowed < reference.total, 'weight flag, trial ' + trial);
    near(cappedRun.totalWeight, cappedRun.cartons * Number(kg), 'total weight, trial ' + trial, 0.06);
  }
}

// ---- Refusals stay specific.
assert.equal(failure(Object.assign({}, base, { cartonHeight: '' })),
  'Carton height is empty; enter a number in cm.');
assert.equal(failure(Object.assign({}, base, { containerLength: '1,203' })),
  'Container internal length contains a thousands separator; write 1000, not 1,000.');
assert.equal(failure(Object.assign({}, base, { cartonWidth: '4e1' })),
  'Carton width uses an exponent; write a plain decimal number such as 1.2.');
assert.equal(failure(Object.assign({}, base, { cartonLength: '60.0.0' })),
  'Carton length has more than one decimal point.');
assert.equal(failure(Object.assign({}, base, { payload: '-10' })),
  'Payload limit cannot be negative.');
assert.equal(failure(Object.assign({}, base, { cartonLength: '600' })),
  'Carton length must be between 0.5 and 500 cm.');
assert.equal(failure(Object.assign({}, base, { containerWidth: '10' })),
  'Container internal width must be between 50 and 2000 cm.');
assert.equal(failure(Object.assign({}, base, { cartonLength: '490', cartonWidth: '300', cartonHeight: '40' })),
  'A 490 \u00d7 300 \u00d7 40 cm carton does not fit inside a 589 \u00d7 234 \u00d7 238 cm container in any orientation.');
assert.equal(failure(Object.assign({}, base, { cartonWeight: '12' })),
  'Enter both the carton weight and the payload limit, or leave both empty.');
assert.equal(failure(Object.assign({}, base, { payload: '26000' })),
  'Enter both the carton weight and the payload limit, or leave both empty.');
assert.equal(failure(Object.assign({}, base, { cartonWeight: '1000', payload: '500' })),
  "The payload limit is below one carton's gross weight.");
assert.equal(failure(Object.assign({}, base, { cartonWidth: 'abc' })),
  'Carton width must be a plain decimal number, not "abc".');

// ---- Limits are inclusive.
assert.equal(run({
  containerLength: '50', containerWidth: '50', containerHeight: '50',
  cartonLength: '0.5', cartonWidth: '0.5', cartonHeight: '0.5'
}).cartons, 1000000);
assert.equal(run({
  containerLength: '2000', containerWidth: '2000', containerHeight: '2000',
  cartonLength: '500', cartonWidth: '500', cartonHeight: '500'
}).cartons, 64);
assert.equal(run(Object.assign({}, base, { cartonLength: '294.5', cartonWidth: '234', cartonHeight: '238' })).cartons, 2,
  'two half-length cartons fill the length exactly');
assert.equal(run(Object.assign({}, base, { cartonWeight: '0.001', payload: '1' })).weightLimited, false,
  'the weight bounds are inclusive');

// ---- Catalog replay.
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record missing');
assert.equal(catalog.tools.filter((tool) => tool.slug === slug).length, 1, 'the slug appears once');
assert.equal(record.name, 'Container Loading Calculator');
assert.equal(record.category, 'Oil, Gas & Marine Engineering');
assert.equal(record.subcategory, 'Estimation & calculation');
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.equal(record.reviewedAt, null);
assert.equal(record.listed, true);
assert.deepEqual(record.sources, [], 'grid arithmetic, so no citation is invented');
assert.equal(record.testCases.length, 21, '21 catalog cases');
assert.equal(record.testCases.filter((entry) => entry.kind === 'golden').length, 8);
assert.equal(record.testCases.filter((entry) => entry.kind === 'boundary').length, 4);
assert.equal(record.testCases.filter((entry) => entry.kind === 'validation').length, 9);

for (const testCase of record.testCases) {
  const input = Object.assign({}, testCase.input);
  if (testCase.expected.error) {
    assert.equal(failure(input), testCase.expected.error, 'refusal: ' + testCase.name);
    continue;
  }
  const result = run(input);
  for (const key of ['cartons', 'perLayer', 'layers', 'usedVolume', 'utilisation', 'totalWeight', 'weightLimited']) {
    if (testCase.expected[key] !== undefined) {
      near(result[key], testCase.expected[key], testCase.name + ' ' + key, key === 'utilisation' ? 0.05 : 0.011);
    }
  }
  if (testCase.expected.warnings !== undefined) {
    assert.deepEqual(result.warnings, testCase.expected.warnings, testCase.name + ' warnings');
  }
}

// ---- The catalog is the single place a slug, name or alias may live.
const names = new Map();
for (const tool of catalog.tools) {
  for (const value of [tool.name, ...(tool.aliases || [])]) {
    const key = value.toLowerCase();
    if (!names.has(key)) names.set(key, new Set());
    names.get(key).add(tool.slug);
  }
}
for (const value of [record.name, ...record.aliases]) {
  const owners = names.get(value.toLowerCase());
  assert.equal(owners.size, 1, 'name or alias belongs to one tool: ' + value);
  assert.ok(owners.has(slug), 'name or alias belongs to this tool: ' + value);
}

// ---- Catalog totals and the category this tool joins.
assert.equal(catalog.tools.length, 2886, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2625, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Oil, Gas & Marine Engineering').length, 71, 'Oil count');

// ---- Page contract.
assert.ok(/<h1>Container Loading Calculator<\/h1>/.test(html), 'heading');
assert.ok(/<form id="load-form" novalidate>/.test(html), 'form');
for (const id of ['preset', 'c-length', 'c-width', 'c-height', 'b-length', 'b-width', 'b-height',
  'b-weight', 'payload', 'err', 'run', 'status', 'out', 'headline', 'stats', 'notes', 'warn']) {
  assert.ok(html.includes('id="' + id + '"'), 'element id: ' + id);
}
for (const label of ['Internal length (cm)', 'Internal width (cm)', 'Internal height (cm)',
  'Carton length (cm)', 'Carton width (cm)', 'Carton height (cm)', 'Carton gross weight (kg)', 'Payload limit (kg)']) {
  assert.ok(html.includes('>' + label + '</label>'), 'label: ' + label);
}
for (const preset of ['20 ft standard', '40 ft standard', '40 ft high cube', 'Custom']) {
  assert.ok(html.includes('>' + preset + '</option>'), 'preset: ' + preset);
}
assert.ok(/value="589"/.test(html) && /length: "1203"/.test(html) && /height: "269"/.test(html),
  'the presets carry their inside dimensions');
assert.ok(/<button type="submit" id="run">Work out the load<\/button>/.test(html), 'submit button');
assert.ok(/aria-live="polite"/.test(html), 'results are announced');
assert.ok(/\[hidden\]\{display:none !important\}/.test(html), 'hidden panels stay hidden');
assert.ok(/six ways to turn the carton/.test(html), 'the method note states the orientation search');
assert.ok(/lower bound when mixed orientations/.test(html), 'the method note states the packing limit');
assert.ok(/50 to 2,000 cm/.test(html), 'the container range is stated');
assert.ok(!/https?:\/\//.test(html), 'no off-site links or requests');
assert.ok(!/\son[a-z]+\s*=/i.test(html), 'no inline event handlers');
