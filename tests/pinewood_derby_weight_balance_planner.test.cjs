/* Regression checks for the Pinewood Derby Weight & Balance Planner: the catalog
   cases, an independent weighted-mean oracle, a sweep of the accepted domain, the
   unit path, the refusals and the page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'pinewood-derby-weight-balance-planner';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* pinewood-derby-core:start */';
const endMarker = '/* pinewood-derby-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const coreSource = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\.|localStorage|sessionStorage|fetch\(|XMLHttpRequest/.test(coreSource),
  'the core stays free of DOM, storage and network access');
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(coreSource + '\nmodule.exports = PinewoodDerby;', sandbox);
const C = sandbox.module.exports;

const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record missing');
assert.equal(record.name, 'Pinewood Derby Weight & Balance Planner');
assert.equal(record.category, 'Crafts & Hobbies');
assert.equal(record.subcategory, 'Estimation & calculation');
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.equal(record.reviewedAt, null);
assert.equal(record.listed, true);
for (const tag of ['crafts-&-hobbies', 'estimation-calculation', 'pinewood-derby', 'ballast', 'weight', 'balance', 'centre-of-gravity', 'derby-car']) {
  assert.ok(record.tags.includes(tag), `tag ${tag}`);
}
assert.ok(record.aliases.length >= 6, 'aliases cover the search spellings');
assert.ok(record.method.length > 1200, 'method records the arithmetic');
assert.ok(typeof record.guidance === 'string' && record.guidance.length > 60 && record.guidance.length < 500,
  'guidance states the limits and stays a banner');
assert.equal(record.sources.length, 1, 'one source');
assert.match(record.sources[0].url, /^https:\/\//, 'source has an https URL');
assert.ok(record.sources[0].title.length > 80, 'source title is specific');
assert.match(record.sources[0].title, /five-ounce/i, 'the source names the weight limit it documents');

assert.equal(catalog.tools.length, 2809, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2548, 'public tools');
assert.equal(
  catalog.tools.filter((tool) => tool.category === 'Crafts & Hobbies').length,
  69,
  'Crafts & Hobbies count'
);

// The slug, name and aliases must not be shared with another record.
for (const tool of catalog.tools) {
  if (tool.slug === slug) continue;
  const others = [tool.slug, tool.name, ...(tool.aliases || []), ...(tool.tags || [])]
    .map((value) => value.toLowerCase());
  for (const value of [record.name, ...record.aliases]) {
    assert.ok(!others.includes(value.toLowerCase()), `"${value}" collides with ${tool.slug}`);
  }
}

const close = (actual, expected, label, tolerance = 1e-9) => {
  assert.ok(Number.isFinite(actual), `${label}: not finite (${actual})`);
  assert.ok(Math.abs(actual - expected) <= tolerance * Math.max(1, Math.abs(expected)),
    `${label}: ${actual} != ${expected}`);
};

const failure = (input) => {
  try {
    C.compute(input);
  } catch (error) {
    return error.message;
  }
  return null;
};

const numericKeys = ['ballastG', 'totalG', 'positionMm', 'comMm', 'rearLoadG', 'frontLoadG', 'frontShare'];

const kinds = { golden: 0, boundary: 0, validation: 0 };
for (const testCase of record.testCases) {
  kinds[testCase.kind] = (kinds[testCase.kind] || 0) + 1;
  if (testCase.kind === 'validation') {
    const message = failure(testCase.input);
    assert.ok(message, `${testCase.name}: expected a refusal`);
    assert.equal(message, testCase.expected.expectedError, `${testCase.name}: refusal text`);
    assert.ok(message.endsWith('.'), `${testCase.name}: the refusal is a full sentence`);
    continue;
  }
  const result = C.compute(testCase.input);
  for (const key of numericKeys) {
    close(result[key], testCase.expected[key], `${testCase.name}: ${key}`, 1e-6);
  }
  assert.equal(result.mode, testCase.expected.mode, `${testCase.name}: mode`);
}
assert.equal(kinds.golden, 6, 'six golden cases');
assert.equal(kinds.boundary, 4, 'four boundary cases');
assert.equal(kinds.validation, 17, 'seventeen validation cases');
assert.equal(record.testCases.length, 27, 'twenty-seven catalog cases');

// ---- Independent oracle: a weighted mean written a different way, on the
//      catalog's own units, must agree with the page for every accepted pair. ----
const G = 28.349523125;
const MM = 25.4;
const toGrams = (value, unit) => (unit === 'oz' ? value * G : value);
const toMm = (value, unit) => (unit === 'in' ? value * MM : value);

let pairs = 0;
for (const bodyMass of [10, 45, 60, 112.5, 200, 300]) {
  for (const bodyCom of [0, 12, 55, 90]) {
    for (const targetMass of [bodyMass + 0.5, bodyMass + 60, 400]) {
      for (const targetCom of [0, 25.4, 62]) {
        const unitCom = bodyCom;
        const wheelbase = 112;
        const overhang = 25;
        if (bodyCom > wheelbase || targetCom > wheelbase) continue;
        const ballast = targetMass - bodyMass;
        if (ballast < 0.1 || ballast > 300) continue;
        const x = (targetMass * targetCom - bodyMass * unitCom) / ballast;
        if (x < -overhang || x > wheelbase) continue;
        const result = C.compute({
          mode: 'add', massUnit: 'g', lenUnit: 'mm',
          bodyMass: String(bodyMass), bodyCom: String(unitCom),
          wheelbase: String(wheelbase), rearOverhang: String(overhang),
          targetMass: String(targetMass), targetCom: String(targetCom),
        });
        // Independent form of the same balance: start at the body's point and
        // shift it by the ballast's offset, weighted by the mass added.
        const independentCom = unitCom + (ballast * (x - unitCom)) / targetMass;
        close(result.comMm, independentCom, `oracle COM ${bodyMass}/${targetCom}`, 1e-9);
        close(result.ballastG, ballast, `oracle ballast ${bodyMass}/${targetMass}`, 1e-9);
        close(result.rearLoadG + result.frontLoadG, targetMass, `axle loads sum ${bodyMass}/${targetCom}`, 1e-9);
        close(result.rearLoadG, targetMass - result.frontLoadG, `rear is the rest ${bodyMass}/${targetCom}`, 1e-9);
        close(result.frontLoadG / targetMass, result.comMm / wheelbase, `front share ${bodyMass}/${targetCom}`, 1e-12);

        // Round trip: checking that ballast must return the target balance point.
        const back = C.compute({
          mode: 'check', massUnit: 'g', lenUnit: 'mm',
          bodyMass: String(bodyMass), bodyCom: String(unitCom),
          wheelbase: String(wheelbase), rearOverhang: String(overhang),
          ballastMass: String(ballast), ballastPos: String(x),
        });
        close(back.comMm, targetCom, `round trip ${bodyMass}/${targetCom}`, 1e-9);
        close(back.totalG, targetMass, `round trip total ${bodyMass}/${targetCom}`, 1e-9);
        pairs += 1;
      }
    }
  }
}
assert.ok(pairs > 40, `the sweep exercised ${pairs} accepted plans`);

// ---- Unit path: the same car entered in ounces and inches weighs the same. ----
for (const [grams, millimetres] of [[10, 0], [60, 55], [141.75, 25.4], [300, 110]]) {
  const metric = C.compute({
    mode: 'check', massUnit: 'g', lenUnit: 'mm',
    bodyMass: '60', bodyCom: '55', wheelbase: '112', rearOverhang: '25',
    ballastMass: String(grams), ballastPos: String(millimetres),
  });
  const imperial = C.compute({
    mode: 'check', massUnit: 'oz', lenUnit: 'in',
    bodyMass: String(60 / G), bodyCom: String(55 / MM), wheelbase: String(112 / MM), rearOverhang: String(25 / MM),
    ballastMass: String(grams / G), ballastPos: String(millimetres / MM),
  });
  close(imperial.totalG, metric.totalG, `unit path total ${grams}`, 1e-6);
  close(imperial.comMm, metric.comMm, `unit path balance ${grams}`, 1e-6);
  close(imperial.ballastG, metric.ballastG, `unit path ballast ${grams}`, 1e-6);
  close(toGrams(grams / G, 'oz'), grams, `ounce factor ${grams}`, 1e-12);
  if (millimetres > 0) close(toMm(millimetres / MM, 'in'), millimetres, `inch factor ${millimetres}`, 1e-12);
}

// ---- Refusal edges that the catalog does not already cover. ----
assert.equal(failure({ mode: 'add', massUnit: 'g', lenUnit: 'mm', bodyMass: '10', bodyCom: '0', wheelbase: '50', rearOverhang: '0', targetMass: '10.1', targetCom: '0' }), null, 'the minimum car is accepted');
assert.equal(failure({ mode: 'add', massUnit: 'g', lenUnit: 'mm', bodyMass: '300', bodyCom: '300', wheelbase: '300', rearOverhang: '60', targetMass: '400', targetCom: '300' }), null, 'the maximum car is accepted');
assert.equal(failure({ mode: 'add', massUnit: 'g', lenUnit: 'mm', bodyMass: '', bodyCom: '55', wheelbase: '112', rearOverhang: '25', targetMass: '141.75', targetCom: '25.4' }), 'Body mass is required.');
assert.equal(failure({ mode: 'add', massUnit: 'g', lenUnit: 'mm', bodyMass: '60', bodyCom: '55', wheelbase: '112', rearOverhang: '25', targetMass: '141.75', targetCom: '25.4', extra: 'ignored' }), null, 'unknown keys are ignored');
assert.equal(failure({ mode: 'check', massUnit: 'g', lenUnit: 'mm', bodyMass: '60', bodyCom: '55', wheelbase: '112', rearOverhang: '25', ballastMass: '0.09', ballastPos: '0' }), 'Ballast mass must be between 0.1 and 300 g.');
assert.equal(failure({ mode: 'check', massUnit: 'oz', lenUnit: 'in', bodyMass: '2.1', bodyCom: '2.17', wheelbase: '4.41', rearOverhang: '1', ballastMass: '0.005', ballastPos: '0.16' }), null, 'the smallest imperial ballast is accepted');
assert.equal(failure({ mode: 'check', massUnit: 'g', lenUnit: 'mm', bodyMass: '60', bodyCom: '55', wheelbase: '112', rearOverhang: '25', ballastMass: '81.75', ballastPos: '-25' }), null, 'ballast at the back of the body is accepted');
assert.equal(failure({ mode: 'add', massUnit: 'g', lenUnit: 'mm', bodyMass: '60', bodyCom: '62', wheelbase: '112', rearOverhang: '0', targetMass: '141.75', targetCom: '25.4' }), 'The ballast would have to sit outside the car to reach that balance; move the target balance or change the masses.', 'a body with no overhang cannot take ballast behind the axle');

// ---- Page contract. ----
assert.match(html, /<html lang="en">/, 'language declared');
assert.match(html, /name="viewport"/, 'viewport declared');
assert.match(html, /<main>/, 'main landmark');
assert.match(html, /<h1>Pinewood Derby Weight &amp; Balance Planner<\/h1>/, 'page heading');
assert.match(html, /<form id="derby-form" novalidate>/, 'form is marked novalidate');
assert.match(html, /<button type="submit" id="go">Find the ballast<\/button>/, 'submit button');
for (const id of ['mode', 'body-mass', 'mass-unit', 'body-com', 'wheelbase', 'rear-overhang', 'len-unit', 'target-mass', 'target-com', 'ballast-mass', 'ballast-pos']) {
  assert.match(html, new RegExp(`<label for="${id}">`), `label for ${id}`);
  assert.match(html, new RegExp(`id="${id}"`), `control ${id}`);
}
assert.match(html, /id="err" role="alert" aria-live="polite"/, 'errors are announced');
assert.match(html, /id="out" aria-live="polite" aria-atomic="true"/, 'result is announced');
assert.match(html, /<em>mx<\/em>&nbsp;\+&nbsp;<em>by<\/em>/, 'the page states the weighted-mean model');
assert.match(html, /statics only/, 'the page states it is statics only');
assert.match(html, /rules vary by pack/, 'the page says class rules vary');
assert.match(html, /nothing is sent or stored/, 'the local-only promise is stated');
assert.ok(!/src="https?:\/\//.test(html), 'no off-site script or image');
assert.ok(!/<a [^>]*href="https?:/.test(html), 'no off-site link in the page body');

console.log('pinewood-derby-weight-balance-planner: 27 catalog cases, weighted-mean oracle, ' +
  pairs + ' accepted plans, unit path, refusal edges and page contract OK');
