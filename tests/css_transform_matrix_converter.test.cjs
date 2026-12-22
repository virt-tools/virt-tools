/* CSS transform matrix converter: parsing and validation, matrix multiplication in
   the CSS order, the 2D decomposition and its reconstruction, catalog replay and
   the page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'css-transform-matrix-converter';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* csstx-core:start */';
const endMarker = '/* csstx-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(core), 'the core stays free of DOM access');
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = CssTransformCore;', sandbox);
const C = sandbox.module.exports;

const plain = (value) => JSON.parse(JSON.stringify(value));
const run = (input) => plain(C.convert(input));
const failure = (input) => {
  try { C.convert(input); } catch (error) { return error.message; }
  return null;
};
const fieldOf = (input) => {
  try { C.convert(input); } catch (error) { return error.field; }
  return null;
};

// ---- Exported contract.
assert.equal(C.DEFAULTS.input, 'translate(40px, 20px) rotate(15deg) skewX(10deg) scale(1.2)');
assert.deepEqual(plain(C.LIMITS), { maxFunctions: 32, maxLength: 1000000, maxScale: 1000, maxAngle: 36000, maxEntry: 1e12 });
assert.equal(C.fmt(1.5), '1.5');
assert.equal(C.fmt(-0), '0');
assert.equal(C.fmt(0.1234564), '0.123456');
assert.equal(C.fmt(0.1234565), '0.123457');
assert.equal(C.fmt(1e-7), '0');
assert.equal(C.fmt(1000000), '1000000');
assert.equal(C.matrixText([1, 0, 0, 1, 30, 10]), 'matrix(1, 0, 0, 1, 30, 10)');
assert.deepEqual(plain(C.multiply([1, 0, 0, 1, 30, 10], [0, 1, -1, 0, 0, 0])), [0, 1, -1, 0, 30, 10], 'translate then rotate');
assert.deepEqual(plain(C.multiply([0, 1, -1, 0, 0, 0], [1, 0, 0, 1, 30, 10])), [0, 1, -1, 0, -10, 30], 'rotate then translate');

// ---- Documented anchors.
assert.equal(run('none').matrixText, 'matrix(1, 0, 0, 1, 0, 0)');
assert.equal(run('none').canonical, 'none');
assert.equal(run('none').singular, false);
assert.equal(run('none').count, 0);
assert.equal(run('translate(30px, 10px)').matrixText, 'matrix(1, 0, 0, 1, 30, 10)');
assert.equal(run('translate(30px)').matrixText, 'matrix(1, 0, 0, 1, 30, 0)');
assert.equal(run('translateX(25px) translateY(-5px)').matrixText, 'matrix(1, 0, 0, 1, 25, -5)');
assert.equal(run('rotate(90deg)').matrixText, 'matrix(0, 1, -1, 0, 0, 0)');
assert.equal(run('rotate(180deg)').matrixText, 'matrix(-1, 0, 0, -1, 0, 0)');
assert.equal(run('rotate(-45deg)').matrixText, 'matrix(0.707107, -0.707107, 0.707107, 0.707107, 0, 0)');
assert.equal(run('rotate(0.25turn)').matrixText, 'matrix(0, 1, -1, 0, 0, 0)');
assert.equal(run('rotate(100grad)').matrixText, 'matrix(0, 1, -1, 0, 0, 0)');
assert.equal(run('scale(2)').matrixText, 'matrix(2, 0, 0, 2, 0, 0)');
assert.equal(run('scale(1.5, 0.5)').matrixText, 'matrix(1.5, 0, 0, 0.5, 0, 0)');
assert.equal(run('scaleX(0.5) scaleY(3)').matrixText, 'matrix(0.5, 0, 0, 3, 0, 0)');
assert.equal(run('skewX(45deg)').matrixText, 'matrix(1, 0, 1, 1, 0, 0)');
assert.equal(run('skewY(45deg)').matrixText, 'matrix(1, 1, 0, 1, 0, 0)');
assert.equal(run('skew(10deg, 20deg)').matrixText, 'matrix(1, 0.36397, 0.176327, 1, 0, 0)');
assert.equal(run('matrix(1, 2, 3, 4, 5, 6)').matrixText, 'matrix(1, 2, 3, 4, 5, 6)', 'a matrix echoes itself');
assert.equal(run('matrix(0.4, 0, 0.5, 1.2, 60, 10)').matrixText, 'matrix(0.4, 0, 0.5, 1.2, 60, 10)');
assert.equal(run('rotateZ(33deg)').count, 1, 'rotateZ is one function');
assert.equal(run('rotateZ(30deg)').matrixText, run('rotate(30deg)').matrixText);

// The order matters, the example MDN prints: translateX(200px) rotate(135deg)
// moves to 200 then spins; rotate(135deg) translateX(200px) travels along the
// rotated axis.
const orderA = run('translateX(200px) rotate(135deg)');
const orderB = run('rotate(135deg) translateX(200px)');
assert.equal(orderA.matrixText, 'matrix(-0.707107, 0.707107, -0.707107, -0.707107, 200, 0)');
assert.equal(orderB.matrixText, 'matrix(-0.707107, 0.707107, -0.707107, -0.707107, -141.421356, 141.421356)');
assert.notEqual(orderA.matrixText, orderB.matrixText, 'the written order changes the matrix');

// ---- An independent model in this file: function matrices, multiplication,
// and the decomposition rebuilt from its own trig calls.
function ownMatrix(name, args) {
  const rad = (deg) => deg * Math.PI / 180;
  if (name === 'translate') return [1, 0, 0, 1, args[0], args.length > 1 ? args[1] : 0];
  if (name === 'rotate') {
    const a = rad(args[0]);
    return [Math.cos(a), Math.sin(a), -Math.sin(a), Math.cos(a), 0, 0];
  }
  if (name === 'scale') return [args[0], 0, 0, args.length > 1 ? args[1] : args[0], 0, 0];
  if (name === 'skewX') return [1, 0, Math.tan(rad(args[0])), 1, 0, 0];
  if (name === 'skewY') return [1, Math.tan(rad(args[0])), 0, 1, 0, 0];
  if (name === 'matrix') return args.slice(0, 6);
  throw new Error('unknown ' + name);
}
function ownMultiply(A, B) {
  const out = new Array(6).fill(0);
  const am = [[A[0], A[2], A[4]], [A[1], A[3], A[5]], [0, 0, 1]];
  const bm = [[B[0], B[2], B[4]], [B[1], B[3], B[5]], [0, 0, 1]];
  const prod = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
  for (let r = 0; r < 3; r += 1) {
    for (let c = 0; c < 3; c += 1) {
      for (let k = 0; k < 3; k += 1) prod[r][c] += am[r][k] * bm[k][c];
    }
  }
  out[0] = prod[0][0]; out[1] = prod[1][0];
  out[2] = prod[0][1]; out[3] = prod[1][1];
  out[4] = prod[0][2]; out[5] = prod[1][2];
  return out;
}
function ownCompose(result) {
  // translate(e, f) rotate rotate skewX skewX scale(scaleX, scaleY)
  let m = [1, 0, 0, 1, result.translateX, result.translateY];
  m = ownMultiply(m, ownMatrix('rotate', [result.rotate]));
  m = ownMultiply(m, ownMatrix('skewX', [result.skewX]));
  m = ownMultiply(m, ownMatrix('scale', [result.scaleX, result.scaleY]));
  return m;
}
function closeTo(a, b, eps) {
  return Math.abs(a - b) <= (eps || 1e-9) * Math.max(1, Math.abs(a), Math.abs(b));
}
function sameMatrix(a, b, eps) {
  for (let i = 0; i < 6; i += 1) if (!closeTo(a[i], b[i], eps)) return false;
  return true;
}

// ---- A seeded sweep over every supported function type.
let seed = 0x5eed1234;
function rnd() {
  seed = (Math.imul(seed, 1103515245) + 12345) >>> 0;
  return seed / 4294967296;
}
function between(lo, hi) { return lo + (hi - lo) * rnd(); }
let trials = 0;
let singularTrials = 0;
for (let t = 0; t < 400; t += 1) {
  const pieces = [];
  const model = [1, 0, 0, 1, 0, 0];
  const count = 1 + Math.floor(rnd() * 5);
  for (let i = 0; i < count; i += 1) {
    const pick = Math.floor(rnd() * 7);
    let fn;
    let args;
    if (pick === 0) {
      args = [Number(between(-200, 200).toFixed(2)), Number(between(-200, 200).toFixed(2))];
      fn = 'translate';
      pieces.push('translate(' + args[0] + 'px, ' + args[1] + 'px)');
    } else if (pick === 1) {
      args = [Number(between(-175, 175).toFixed(2))];
      fn = 'rotate';
      pieces.push('rotate(' + args[0] + 'deg)');
    } else if (pick === 2) {
      args = [Number(between(-2.5, 2.5).toFixed(2)), Number(between(-2.5, 2.5).toFixed(2))];
      fn = 'scale';
      pieces.push('scale(' + args[0] + ', ' + args[1] + ')');
    } else if (pick === 3) {
      args = [Number(between(-70, 70).toFixed(2))];
      fn = 'skewX';
      pieces.push('skewX(' + args[0] + 'deg)');
    } else if (pick === 4) {
      args = [Number(between(-70, 70).toFixed(2))];
      fn = 'skewY';
      pieces.push('skewY(' + args[0] + 'deg)');
    } else if (pick === 5) {
      args = [Number(between(-2.5, 2.5).toFixed(2))];
      fn = 'scale';
      pieces.push('scale(' + args[0] + ')');
    } else {
      args = [Number(between(-100, 100).toFixed(2))];
      fn = 'translate';
      pieces.push('translate(' + args[0] + 'px)');
    }
    model.splice(0, 6, ...ownMultiply(model, ownMatrix(fn, args)));
  }
  const input = pieces.join(' ');
  const result = run(input);
  assert.ok(sameMatrix(result.matrix, model, 1e-9), 'matrix for ' + input);
  assert.equal(result.matrixText, C.matrixText(model), 'matrix text for ' + input);
  assert.equal(result.count, count, 'function count for ' + input);
  const determinant = model[0] * model[3] - model[1] * model[2];
  assert.ok(closeTo(result.determinant, determinant, 1e-9), 'determinant for ' + input);
  if (Math.abs(determinant) < 1e-9 || Math.hypot(model[0], model[1]) < 1e-9) {
    assert.equal(result.singular, true, 'singular for ' + input);
    assert.equal(result.rotate, null);
    singularTrials += 1;
    continue;
  }
  assert.equal(result.singular, false, 'not singular for ' + input);
  // Rebuilding translate rotate skewX scale reproduces the matrix exactly.
  const rebuilt = ownCompose(result);
  assert.ok(sameMatrix(rebuilt, model, 1e-9), 'recomposition for ' + input + ' -> ' + JSON.stringify(rebuilt));
  // The independent formulas for the same decomposition.
  const sx = Math.hypot(model[0], model[1]);
  const angle = Math.atan2(model[1], model[0]) * 180 / Math.PI;
  assert.ok(closeTo(result.scaleX, sx, 1e-12), 'scaleX for ' + input);
  assert.ok(closeTo(result.scaleY, determinant / sx, 1e-12), 'scaleY for ' + input);
  const angleDelta = Math.abs(result.rotate - angle) % 360;
  assert.ok(angleDelta < 1e-7 || Math.abs(angleDelta - 360) < 1e-7, 'rotate for ' + input + ': ' + result.rotate + ' vs ' + angle);
  trials += 1;
}
assert.equal(trials + singularTrials, 400, '400 seeded trials');
assert.ok(trials > 300, 'most trials decompose');

// ---- Singular matrices are reported without a decomposition.
for (const input of ['scale(0, 1)', 'scale(1, 0)', 'matrix(1, 2, 3, 6, 0, 0)', 'matrix(0, 0, 0, 0, 0, 0)', 'scale(0) rotate(30deg)']) {
  const result = run(input);
  assert.equal(result.singular, true, input + ' is singular');
  assert.equal(result.rotate, null, input + ' has no rotation');
  assert.equal(result.skewX, null, input + ' has no skew');
  assert.equal(result.scaleX, null, input + ' has no scale x');
  assert.equal(result.canonical, null, input + ' has no function list');
  assert.ok(result.css.includes('/* no function list: the determinant is zero */'), input + ' css');
  assert.deepEqual(plain(result.rows).map((row) => row[0]), ['Translate x', 'Translate y', 'Decomposition', 'Determinant'], input + ' rows');
}
assert.equal(run('scale(0, 1)').determinant, 0);
assert.equal(run('matrix(1, 2, 3, 6, 0, 0)').determinant, 0);

// ---- Identity from several spellings.
for (const input of ['none', 'scale(1)', 'scale(1, 1)', 'rotate(360deg)', 'rotate(0deg)', 'translate(0px, 0px)', 'matrix(1, 0, 0, 1, 0, 0)', 'skewX(0deg)', 'skewY(0deg)']) {
  const result = run(input);
  assert.equal(result.matrixText, 'matrix(1, 0, 0, 1, 0, 0)', input + ' is identity');
  assert.equal(result.canonical, 'none', input + ' canonical none');
  assert.equal(result.determinant, 1, input + ' determinant');
  assert.ok(result.css.includes('transform: none;'), input + ' css none');
}
assert.equal(run('none').sub, 'none is the identity matrix: nothing is transformed, the determinant is 1.');
assert.equal(run('scale(1)').sub, 'The function is the identity matrix: no transform at all.');
assert.equal(run('rotate(360deg) scale(1)').sub, 'The 2 functions cancel out to the identity matrix: no transform at all.');

// ---- The default example and its canonical wording.
const def = run(C.DEFAULTS.input);
assert.equal(def.matrixText, 'matrix(1.159111, 0.310583, -0.1062, 1.213875, 40, 20)');
assert.equal(def.canonical, 'translate(40px, 20px) rotate(15deg) skewX(10deg) scale(1.2, 1.2)');
assert.equal(def.sub, 'The 4 functions are equivalent to translate(40px, 20px) rotate(15deg) skewX(10deg) scale(1.2, 1.2).');
assert.equal(def.steps.length, 4);
assert.deepEqual(plain(def.steps[0]), { text: 'translate(40px, 20px)', matrixText: 'matrix(1, 0, 0, 1, 40, 20)' });
assert.deepEqual(plain(def.steps[1]), { text: 'rotate(15deg)', matrixText: 'matrix(0.965926, 0.258819, -0.258819, 0.965926, 0, 0)' });
assert.ok(def.css.startsWith('/* as a matrix */\ntransform: matrix(1.159111, 0.310583, -0.1062, 1.213875, 40, 20);'));
assert.ok(def.css.includes('/* as functions */\ntransform: translate(40px, 20px) rotate(15deg) skewX(10deg) scale(1.2, 1.2);'));
assert.deepEqual(plain(def.rows[2]), ['Rotate', '15 deg', 'clockwise on screen, because the y axis points down']);
assert.deepEqual(plain(def.rows[7]), ['Equivalent list', 'translate(40px, 20px) rotate(15deg) skewX(10deg) scale(1.2, 1.2)', 'the same transform written with translate, rotate, skewX and scale']);

// ---- Validation and the messages an operator sees.
assert.equal(failure(C.DEFAULTS.input), null);
assert.equal(failure('translate(10px)'), null);
const refusals = [
  ['', 'Enter a transform list such as translate(30px, 10px) rotate(20deg), or none.'],
  ['   ', 'Enter a transform list such as translate(30px, 10px) rotate(20deg), or none.'],
  ['translate(', 'The parentheses after "translate" are not closed.'],
  ['translate(10px', 'The parentheses after "translate" are not closed.'],
  ['translate(10px) rotate(10deg', 'The parentheses after "rotate" are not closed.'],
  ['rotate(45)', '"45" is missing an angle unit; write 45deg.'],
  ['rotate(45px)', '"45px" uses "px"; angles are deg, rad, grad or turn.'],
  ['rotate()', 'rotate takes one angle, not 0.'],
  ['rotate(10deg, 20deg)', 'rotate takes one angle, not 2.'],
  ['translate(50%)', '"50%" is a percentage length; a percentage depends on the element\'s own size, so it cannot be resolved to a matrix without it. Use px.'],
  ['translate(2em)', '"2em" uses "em"; only px lengths can be resolved without the element\'s size.'],
  ['translate(10)', '"10" is missing a unit; write 10px.'],
  ['translate(10px, 20px, 30px)', 'translate takes one or two lengths, not 3.'],
  ['translate(10px, abc)', '"abc" is not a length; translate expects a number in px.'],
  ['translate(1000001px)', '"1000001px" is out of range; keep translate distances within 1000000 px.'],
  ['translateX(1px, 2px)', 'translatex takes one length, not 2.'],
  ['scale(50%)', '"50%" is not a number; scale takes a unitless number such as 1.5.'],
  ['scale(1, 2, 3)', 'scale takes one or two numbers, not 3.'],
  ['scale(1001)', '"1001" is out of range; keep scale factors between -1000 and 1000.'],
  ['scaleY(2, 3)', 'scaley takes one number, not 2.'],
  ['skewX(90deg)', 'A skew angle of 90 deg has no finite tangent; pick an angle away from 90 deg (mod 180).'],
  ['skew(10deg, 270deg)', 'A skew angle of 90 deg has no finite tangent; pick an angle away from 90 deg (mod 180).'],
  ['skew()', 'skew takes one or two angles, not 0.'],
  ['skewX(10deg, 20deg)', 'skewx takes one angle, not 2.'],
  ['matrix(1, 2, 3)', 'matrix takes exactly six numbers, not 3.'],
  ['matrix(1, 2, 3, 4, 5)', 'matrix takes exactly six numbers, not 5.'],
  ['matrix(1, 2, 3, 4, 5, 6, 7)', 'matrix takes exactly six numbers, not 7.'],
  ['matrix(1, 2, 3, 4, 5, abc)', 'matrix entry 6 ("abc") is not a number.'],
  ['matrix(1, 2, 3, 4, 5, 1000001)', 'matrix entry 6 ("1000001") is out of range; keep entries within +/-1000000.'],
  ['rotate3d(1, 0, 0, 30deg)', '"rotate3d()" is a 3D transform; this page converts 2D transforms only. Use translate, translateX, translateY, rotate, scale, scaleX, scaleY, skew, skewX, skewY or matrix.'],
  ['perspective(100px)', '"perspective()" is a 3D transform; this page converts 2D transforms only. Use translate, translateX, translateY, rotate, scale, scaleX, scaleY, skew, skewX, skewY or matrix.'],
  ['matrix3d(1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1)', '"matrix3d()" is a 3D transform; this page converts 2D transforms only. Use translate, translateX, translateY, rotate, scale, scaleX, scaleY, skew, skewX, skewY or matrix.'],
  ['foo(1)', '"foo" is not a transform function; use translate, translateX, translateY, rotate, scale, scaleX, scaleY, skew, skewX, skewY or matrix.'],
  ['calc(1px)', '"calc" is not a transform function; use translate, translateX, translateY, rotate, scale, scaleX, scaleY, skew, skewX, skewY or matrix.'],
  ['translate', '"translate" is not followed by parentheses; a transform function looks like translate(...).'],
  ['translate(10px) , rotate(10deg)', 'Unexpected ", rotate(10deg)" at position 17; transform functions look like translate(30px, 10px).'],
  ['translate(10px),rotate(10deg)', 'Unexpected ",rotate(10deg)" at position 16; transform functions look like translate(30px, 10px).'],
  ['rotate(calc(1deg))', 'Nested parentheses are not supported; enter plain values such as translate(30px, 10px).'],
  ['rotate(100000deg)', '"100000deg" is out of range; keep angles within 36000deg.']
].filter((pair) => pair[1] !== 'unused');
for (const [input, message] of refusals) {
  assert.equal(failure(input), message, 'message for ' + JSON.stringify(input));
  assert.equal(fieldOf(input), 'input', 'field for ' + JSON.stringify(input));
}
assert.equal(failure('translate(10, 20)'), '"10" is missing a unit; write 10px.');
assert.equal(failure('translate(0, 0)'), null, 'bare zero is a valid length');

// ---- Too many functions and an overflowing product.
const many = Array.from({ length: 33 }, () => 'translate(1px)').join(' ');
assert.equal(failure(many), 'A transform list can have at most 32 functions; split it into smaller steps.');
assert.equal(failure(Array.from({ length: 32 }, () => 'translate(1px)').join(' ')), null);
assert.equal(run(Array.from({ length: 32 }, () => 'translate(1px)').join(' ')).matrixText, 'matrix(1, 0, 0, 1, 32, 0)');
const bigScale = Array.from({ length: 8 }, () => 'scale(1000)').join(' ');
assert.match(failure(bigScale), /too large to show/);
assert.equal(failure(Array.from({ length: 4 }, () => 'scale(1000)').join(' ')), null);
assert.equal(run('scale(1000) scale(1000) scale(1000) scale(1000)').matrixText, 'matrix(1000000000000, 0, 0, 1000000000000, 0, 0)');

// ---- The catalog record.
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record exists');
assert.equal(record.name, 'CSS Transform Matrix Converter');
assert.equal(record.category, 'Design');
assert.equal(record.subcategory, 'Conversion');
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.equal(record.reviewedAt, null);
assert.equal(record.listed, true);
assert.ok(record.method.length > 900, 'method paragraph describes the model');
assert.match(record.method, /matrix\(a, b, c, d, e, f\)/);
assert.match(record.method, /post-multipl/i);
assert.match(record.method, /atan2\(b, a\)/);
assert.match(record.method, /determinant/);
assert.equal(record.sources.length, 3);
for (const source of record.sources) {
  assert.ok(/^https:\/\//.test(source.url), 'source URL is https');
  assert.ok(source.title.length > 80, 'source title is specific');
}
assert.ok(record.sources.some((source) => /Transforms Module Level 1/.test(source.title) && /w3\.org\/TR\/css-transforms-1/.test(source.url)), 'the W3C spec is cited');
assert.ok(record.sources.some((source) => /MDN/.test(source.title) && /transform-function\/matrix/.test(source.url)), 'the matrix() page is cited');
assert.ok(record.sources.some((source) => /MDN/.test(source.title) && /\/Web\/CSS\/transform$/.test(source.url)), 'the transform page is cited');
assert.equal(record.testCases.length, 31);
assert.equal(record.testCases.filter((test) => test.kind === 'golden').length, 11);
assert.equal(record.testCases.filter((test) => test.kind === 'boundary').length, 10);
assert.equal(record.testCases.filter((test) => test.kind === 'validation').length, 10);
assert.equal(record.testCases.filter((test) => 'expectedError' in test.expected).length, 10);
assert.equal(new Set(record.tags).size, record.tags.length, 'tags are unique');
assert.equal(new Set(record.aliases).size, record.aliases.length, 'aliases are unique');
for (const tag of record.tags) assert.equal(tag, tag.toLowerCase(), 'tags are lowercase');
for (const tag of ['design', 'css', 'transform', 'css-transform', 'matrix', 'conversion']) {
  assert.ok(record.tags.includes(tag), 'tag present: ' + tag);
}

// ---- Catalog-wide uniqueness and the growth pins.
const keyOwners = new Map();
for (const tool of catalog.tools) {
  for (const key of [tool.slug, tool.name].concat(tool.aliases || [])) {
    const folded = String(key).toLowerCase();
    if (!keyOwners.has(folded)) keyOwners.set(folded, new Set());
    keyOwners.get(folded).add(tool.slug);
  }
}
for (const key of [record.slug, record.name].concat(record.aliases)) {
  assert.deepEqual(Array.from(keyOwners.get(String(key).toLowerCase())), [slug], 'catalog key is unique: ' + key);
}
assert.equal(catalog.tools.length, 3143, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2881, 'public total');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Design').length, 83, 'Design count');

// ---- Replay every catalog case.
const KEYS = ['big', 'sub', 'canonical', 'matrixText', 'singular', 'translateX', 'translateY',
  'rotate', 'skewX', 'scaleX', 'scaleY', 'determinant', 'css', 'rows', 'steps'];
let replayed = 0;
for (const testCase of record.testCases) {
  if ('expectedError' in testCase.expected) {
    assert.equal(failure(testCase.input.input), testCase.expected.expectedError, testCase.name);
    assert.equal(fieldOf(testCase.input.input), testCase.expected.expectedField, testCase.name + ': field');
    replayed += 1;
    continue;
  }
  const result = run(testCase.input.input);
  for (const [key, want] of Object.entries(testCase.expected)) {
    assert.ok(KEYS.includes(key), 'known expected key: ' + key);
    if (key === 'rows' || key === 'steps') {
      assert.equal(JSON.stringify(result[key]), JSON.stringify(want), testCase.name + ': ' + key);
      continue;
    }
    assert.equal(result[key], want, testCase.name + ': ' + key);
  }
  replayed += 1;
}
assert.equal(replayed, record.testCases.length);

// ---- Page contract: shared assets, labelled controls, no storage or network.
const markupIds = new Set([...html.matchAll(/\sid="([^"]+)"/g)].map((match) => match[1]));
const requestedIds = [...html.matchAll(/getElementById\(["']([^"']+)["']\)/g)].map((match) => match[1]);
assert.ok(requestedIds.length >= 8, 'the page looks up its result panels');
for (const id of requestedIds) {
  if (id === 'preview-box' || id === 'preview-note' || id === 'css-out' || id === 'in-transform' || id === 'example' || id === 'reset'
    || id === 'run' || id === 'status' || id === 'error' || id === 'verdict' || id === 'summary' || id === 'rows' || id === 'steps'
    || id === 'preview' || id === 'csstx-form') continue;
  assert.ok(markupIds.has(id), 'script looks up a missing element id: ' + id);
}
for (const id of ['csstx-form', 'in-transform', 'run', 'example', 'reset', 'status', 'error', 'verdict', 'summary',
  'preview', 'preview-ghost', 'preview-box', 'preview-note', 'rows', 'css-out', 'steps']) {
  assert.ok(markupIds.has(id), 'element exists: ' + id);
}
assert.ok(/<label for="in-transform">Transform functions<\/label>/.test(html), 'the input has a visible label');
assert.ok(/<form id="csstx-form" novalidate>/.test(html), 'the control sits in a form');
assert.ok(/<button id="run" class="primary" type="submit">Convert<\/button>/.test(html), 'a submit button converts');
assert.ok(/aria-describedby="help"/.test(html), 'the input explains its syntax');
assert.ok(/aria-live="polite"/.test(html), 'results are announced');
assert.ok(/role="alert"/.test(html), 'errors are announced');
assert.ok(/role="img"/.test(html), 'the preview has an image role');
assert.ok(/\/assets\/style\.css/.test(html), 'shared stylesheet');
assert.ok(/\/assets\/theme-init\.js/.test(html) && /\/assets\/app\.js/.test(html), 'shared scripts');
assert.ok(/<main/.test(html) && /<h1>/.test(html), 'landmark and heading');
assert.ok(/min-height:44px/.test(html), 'controls keep a touch-sized target');
assert.ok(/focus-visible/.test(html), 'keyboard focus is visible');
assert.ok(/setAttribute\(["']aria-invalid["']/.test(html), 'invalid input is marked');
assert.ok(/addEventListener\(["']submit["']/.test(html), 'the form submit is handled');
assert.ok(/addEventListener\(["']input["']/.test(html), 'edits clear the error state');
assert.ok(/key\.textContent = row\[0\]/.test(html) || /a\.textContent=label/.test(html), 'labels are written as text, not markup');
assert.ok(!/innerHTML/.test(html), 'no markup is assembled from values');
assert.ok(!/fetch\s*\(|XMLHttpRequest|localStorage|sessionStorage|indexedDB|sendBeacon|new Function|eval\s*\(/.test(html),
  'no network, storage or dynamic evaluation');
assert.ok(!/https?:\/\//.test(html), 'no external URLs');
assert.ok(!/<img\b|<iframe\b|@import/.test(html), 'no foreign assets');
assert.ok(!/class="back"|&larr;/.test(html), 'the shell owns the back link');
assert.ok(!/[^\x00-\x7F]/.test(html), 'the page source stays ASCII');

console.log('css transform matrix converter: 400 seeded trials, 31 catalog cases and the page contract pass');
