/* Cantilever snap-fit designer: replays every catalog case, re-derives the strain,
   undercut, length and force identities from the result instead of trusting the
   core, and pins the page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'snap-fit-joint-designer';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* snap-fit-core:start */';
const endMarker = '/* snap-fit-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\.|navigator\.|fetch\(|localStorage|XMLHttpRequest/.test(core),
  'the core stays free of DOM, storage and network access');

const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = SnapFitCore;', sandbox);
const C = sandbox.module.exports;

const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const entry = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(entry, 'catalog record missing');
assert.equal(catalog.tools.length, 3030, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed !== false).length, 2768, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Mechanical & Structural Engineering').length, 78,
  'Mechanical & Structural Engineering count');
assert.equal(entry.category, 'Mechanical & Structural Engineering', 'category');
assert.equal(entry.subcategory, 'Estimation & calculation', 'subcategory');
assert.equal(entry.risk, 'moderate', 'risk');
assert.equal(entry.maturity, 'draft', 'maturity');
assert.equal(entry.listed, true, 'listed');
assert.equal(entry.reviewedAt, null, 'not reviewed yet');
assert.equal(entry.testCases.length, 32, `expected 32 cases, found ${entry.testCases.length}`);
assert.equal(entry.testCases.filter((testCase) => testCase.kind === 'golden').length, 11, 'goldens pinned');
assert.equal(entry.testCases.filter((testCase) => testCase.kind === 'boundary').length, 8, 'boundaries pinned');
assert.equal(entry.testCases.filter((testCase) => testCase.kind === 'validation').length, 13, 'refusals pinned');
assert.ok(entry.sources.some((source) => /Plastic_Snap_fit_design\.pdf$/.test(source.url || '')),
  'the Bayer design guide is cited');
assert.ok(entry.sources.some((source) => /snap-fit-design-getting-the-strain-right/.test(source.url || '')),
  'the strain reference is cited');
assert.equal(entry.sources.length, 2, 'two sources');
assert.ok(/strain/.test(entry.description), 'description names the strain');
assert.ok(/undercut/.test(entry.description), 'description names the undercut');
assert.ok(/insertion/.test(entry.description), 'description names the insertion force');
assert.ok(typeof entry.method === 'string' && /0\.67/.test(entry.method), 'method is a plain string');
assert.equal(new Set(entry.aliases).size, entry.aliases.length, 'aliases are internally unique');
assert.equal(new Set(entry.tags).size, entry.tags.length, 'tags are internally unique');

// ---- No other record claims this slug, name or alias.
for (const other of catalog.tools) {
  if (other.slug === slug) continue;
  assert.notEqual(other.name.toLowerCase(), entry.name.toLowerCase(), `name claimed by ${other.slug}`);
  for (const alias of other.aliases || []) {
    assert.ok(!entry.aliases.map((value) => value.toLowerCase()).includes(alias.toLowerCase()),
      `alias ${alias} claimed by ${other.slug}`);
  }
  assert.notEqual(other.slug, slug, 'slug is unique');
}

const close = (actual, expected, label, tolerance = 0.02) => {
  assert.equal(typeof actual, 'number', `${label}: not a number`);
  assert.ok(Math.abs(actual - expected) <= tolerance,
    `${label}: expected ${expected}, got ${actual}`);
};

// ---- Catalog cases: every golden, boundary and refusal replayed through the page core.
for (const testCase of entry.testCases) {
  const label = testCase.name;
  const error = testCase.expected && testCase.expected.error;
  if (error) {
    assert.throws(() => C.run(testCase.input), (thrown) => thrown.message === error, label);
    continue;
  }
  const result = C.run(testCase.input);
  for (const [key, value] of Object.entries(testCase.expected)) {
    if (typeof value === 'number') close(result[key], value, `${label}: ${key}`);
    else assert.equal(result[key], value, `${label}: ${key}`);
  }
  assert.ok(Array.isArray(result.notes), `${label}: notes array`);
}

const base = {
  length: '12', thickness: '1.2', width: '6', undercut: '1', strainLimit: '2.5',
  leadAngle: '30', returnAngle: '45', friction: '0.3', modulus: '2000',
  section: 'constant', repeated: false
};
const run = (over) => C.run(Object.assign({}, base, over));

// ---- Independent reading of one plan: strain, limits and every force re-derived.
function audit(result, input) {
  const factor = input.section === 'tapered' ? 1.09 : 0.67;
  const limit = Number(input.strainLimit) / 100 * (input.repeated ? 0.6 : 1);
  const length = Number(input.length);
  const thickness = Number(input.thickness);
  const width = Number(input.width);
  const undercut = Number(input.undercut);
  const modulus = Number(input.modulus);
  const lead = Number(input.leadAngle) * Math.PI / 180;
  const mu = Number(input.friction);
  const strain = undercut * thickness / (factor * length * length);

  assert.equal(result.factor, factor, 'section factor');
  close(result.strain, strain * 100, 'root strain identity', 0.002);
  close(result.effectiveLimit, limit * 100, 'allowable strain identity');
  close(result.maxUndercut, factor * limit * length * length / thickness, 'longest undercut identity', 0.005);
  close(result.minLength, Math.sqrt(undercut * thickness / (factor * limit)), 'shortest arm identity', 0.02);
  close(result.margin, limit / strain, 'strain margin identity', 0.02);
  close(result.stress, modulus * strain, 'root stress identity', 0.06);
  close(result.force, modulus * width * thickness * thickness * strain / (6 * length), 'deflection force identity', 0.02);
  const rawForce = modulus * width * thickness * thickness * strain / (6 * length);
  close(result.insertion, rawForce * (mu + Math.tan(lead)) / (1 - mu * Math.tan(lead)), 'insertion force identity', 0.03);
  if (result.permanent) {
    assert.equal(result.separation, null, 'a permanent joint has no separation force');
  } else {
    const ret = Number(input.returnAngle) * Math.PI / 180;
    close(result.separation, rawForce * (mu + Math.tan(ret)) / (1 - mu * Math.tan(ret)), 'separation force identity', 0.03);
  }
  if (result.strain > limit * 100 + 1e-9) assert.equal(result.status, 'over', 'over band');
  else if (result.strain > limit * 90 - 1e-9) assert.equal(result.status, 'marginal', 'marginal band');
  else assert.equal(result.status, 'ok', 'ok band');
  assert.ok(result.maxUndercut > 0 && result.minLength > 0, 'positive limits');
}

// ---- A grid of arms, undercuts, limits, angles and moduli, held to the identities.
const lengths = ['2', '3', '4', '6', '8', '10', '12', '15', '20', '30', '45', '60', '90', '200'];
const thicknesses = ['0.2', '0.4', '0.6', '0.8', '1.0', '1.2', '1.6', '2.0', '3.0', '5.0'];
const undercuts = ['0.01', '0.05', '0.1', '0.3', '0.5', '1', '1.5', '2', '4'];
let plans = 0;
for (const length of lengths) {
  for (const thickness of thicknesses) {
    for (const undercut of undercuts) {
      for (const section of ['constant', 'tapered']) {
        for (const repeated of [false, true]) {
          const limit = ((plans % 9) + 1) / 2;
          const leadDeg = (plans % 12) * 5;
          const mu = ((plans % 9) * 0.1);
          if (1 - mu * Math.tan(leadDeg * Math.PI / 180) <= 0) {
            plans += 1;
            continue;
          }
          const input = {
            length, thickness, width: '6', undercut, strainLimit: String(limit),
            leadAngle: String(leadDeg), returnAngle: String(((plans * 7) % 13) * 6),
            friction: mu.toFixed(1), modulus: String(500 + (plans % 8) * 400),
            section, repeated
          };
          audit(C.run(input), input);
          plans += 1;
        }
      }
    }
  }
}
assert.ok(plans > 2000, `the grid covers ${plans} plans`);

// ---- A longer arm always lowers the strain, a thicker one raises it.
let previous = Infinity;
for (const length of ['4', '6', '8', '10', '12', '16', '20', '30']) {
  const strain = run({ length }).strain;
  assert.ok(strain < previous, `strain must fall as the arm lengthens (${length} mm)`);
  previous = strain;
}
assert.ok(run({ thickness: '2.4' }).strain > run({ thickness: '1.2' }).strain, 'thickness raises the strain');
assert.ok(run({ undercut: '2' }).strain > run({ undercut: '1' }).strain, 'undercut raises the strain');

// ---- The tapered section takes 1.09/0.67 of the deflection for the same strain.
const constant = run({});
const tapered = run({ section: 'tapered' });
assert.equal(constant.factor, 0.67, 'constant factor');
assert.equal(tapered.factor, 1.09, 'tapered factor');
close(constant.strain / tapered.strain, 1.09 / 0.67, 'section ratio', 0.002);
close(tapered.maxUndercut / constant.maxUndercut, 1.09 / 0.67, 'tapered undercut ratio', 0.002);

// ---- The default arm reads 1.244% against a 2.5% limit.
close(run({}).strain, 1.244, 'default strain', 0.001);
assert.equal(run({}).status, 'ok', 'default arm is inside the limit');
close(run({}).maxUndercut, 2.01, 'default longest undercut', 0.01);
close(run({}).minLength, 8.46, 'default shortest arm', 0.02);
assert.equal(run({ length: '6' }).status, 'over', 'halving the length cracks the arm');
assert.ok(/times the allowable strain/.test(run({ length: '6' }).notes[0]), 'the over note names the ratio');
assert.ok(/Lengthen the arm to at least 8\.5 mm/.test(run({ length: '6' }).notes[0]), 'the over note gives the arm');

// ---- Reuse takes 60% of the allowable strain and says so.
const reused = run({ repeated: true, strainLimit: '4' });
close(reused.effectiveLimit, 2.4, 'reuse limit');
assert.equal(reused.repeated, true, 'reuse flag');
assert.ok(reused.notes.some((note) => /60% of the single-assembly strain/.test(note)), 'the reuse note is shown');

// ---- A 90 degree return is permanent, a steeper friction term is too.
assert.equal(run({ returnAngle: '90' }).permanent, true, '90 degrees is permanent');
assert.equal(run({ returnAngle: '90' }).separation, null, 'no separation force at 90 degrees');
assert.equal(run({ returnAngle: '80', friction: '0.6' }).permanent, true, '0.6 friction jams an 80 degree return');
assert.equal(run({ returnAngle: '60', friction: '0.4' }).permanent, false, 'a 60 degree return with 0.4 friction releases');
assert.ok(run({ returnAngle: '60', friction: '0.4' }).separation > run({ returnAngle: '60', friction: '0.4' }).force,
  'the return face demands more than the deflection force');

// ---- Decimal commas are read, exponents and text are not.
assert.deepEqual(C.run(Object.assign({}, base, { length: '12,0' })), C.run(base));
for (const [field, value, message] of [
  ['length', '1', 'Arm length must be a number from 2 to 500 mm.'],
  ['length', '501', 'Arm length must be a number from 2 to 500 mm.'],
  ['thickness', '0', 'Root thickness must be a number from 0.2 to 20 mm.'],
  ['width', '0', 'Arm width must be a number from 0.2 to 200 mm.'],
  ['undercut', '0', 'Undercut must be a number from 0.01 to 20 mm.'],
  ['undercut', '0,0', 'Undercut must be a number from 0.01 to 20 mm.'],
  ['strainLimit', '0.1', 'Allowable strain must be a number from 0.2 to 20 %.'],
  ['leadAngle', '86', 'Lead angle must be a number from 0 to 85 °.'],
  ['returnAngle', '90.5', 'Return angle must be a number from 0 to 90 °.'],
  ['friction', '1.3', 'Friction coefficient must be a number from 0 to 1.2.'],
  ['modulus', '5', 'Secant modulus must be a number from 10 to 100000 MPa.'],
  ['modulus', '1e4', 'Secant modulus must be a number from 10 to 100000 MPa.'],
  ['length', '', 'Arm length must be a number from 2 to 500 mm.']
]) {
  assert.throws(() => run({ [field]: value }), (error) => error.message === message, `${field}=${value}`);
}
assert.throws(() => run({ leadAngle: '70', friction: '0.4' }),
  (error) => /A lead angle of 70° with a friction coefficient of 0\.4 has no finite insertion force/.test(error.message),
  'a jamming lead angle is refused');

// ---- Page contract: a labelled form, one action, a live result region.
assert.ok(/<form id="snap-form"/.test(html), 'form present');
for (const id of ['in-material', 'in-strain', 'in-section', 'in-length', 'in-thickness', 'in-width',
  'in-undercut', 'in-lead', 'in-return', 'in-friction', 'in-modulus']) {
  assert.ok(new RegExp(`<label[^>]*for="${id}"`).test(html), `label for ${id}`);
  assert.ok(new RegExp(`id="${id}"`).test(html), `control ${id}`);
}
assert.ok(/<button[^>]*type="submit"/.test(html), 'submit button');
assert.ok(/<button[^>]*type="button"[^>]*id="reset"/.test(html), 'reset button');
assert.ok(/id="out"[^>]*aria-live="polite"/.test(html) || /aria-live="polite"[^>]*id="out"/.test(html), 'result region is live');
assert.ok(/role="alert"/.test(html), 'error region is announced');
assert.ok(!/https?:\/\//.test(html), 'the page loads no external origin');
assert.ok(/<meta name="viewport"/.test(html), 'viewport meta');
assert.ok(/<h1>/.test(html), 'page heading');
assert.ok(!/class="[^"]*\bback\b/.test(html), 'no page-level back link');
assert.ok(!/<script[^>]+src="\/assets\/(?!theme-init|app)/.test(html), 'only the shared scripts load');

console.log(`snap-fit-joint-designer: ${entry.testCases.length} catalog cases, ${plans} grid plans and the page contract ok`);
