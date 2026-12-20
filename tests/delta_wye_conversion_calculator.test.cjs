/* Regression checks for the delta-wye conversion core and its catalog cases. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'delta-wye-conversion-calculator';
const html = fs.readFileSync(path.join(root, `frontend/tools/${slug}/index.html`), 'utf8');
const start = html.indexOf('/* delta-wye-core:start */');
const end = html.indexOf('/* delta-wye-core:end */');
assert.ok(start > -1 && end > start, 'delta-wye core markers missing');
const core = html.slice(start, end + '/* delta-wye-core:end */'.length);
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = DeltaWyeCore;', sandbox);
const C = sandbox.module.exports;

const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const matches = catalog.tools.filter((tool) => tool.slug === slug);
assert.equal(matches.length, 1, 'catalog slug must exist exactly once');
const entry = matches[0];

const run = (input) => C.build({ ...C.DEFAULTS, ...input });
const failure = (input) => {
  try {
    run(input);
  } catch (error) {
    return error.message;
  }
  return null;
};
const near = (actual, expected, label, eps = 1e-9) => {
  assert.ok(
    Math.abs(actual - expected) <= eps * Math.max(1, Math.abs(expected)),
    `${label}: expected ${expected}, got ${actual}`
  );
};

// --- Independent reference: nodal analysis of the resistor graph, not the conversion formulas. ---
function solveLinear(A, b) {
  const n = A.length;
  const M = A.map((row, i) => [...row, b[i]]);
  for (let col = 0; col < n; col += 1) {
    let pivot = col;
    for (let r = col + 1; r < n; r += 1) if (Math.abs(M[r][col]) > Math.abs(M[pivot][col])) pivot = r;
    [M[col], M[pivot]] = [M[pivot], M[col]];
    const d = M[col][col];
    for (let r = col + 1; r < n; r += 1) {
      const f = M[r][col] / d;
      for (let c = col; c <= n; c += 1) M[r][c] -= f * M[col][c];
    }
  }
  const x = new Array(n).fill(0);
  for (let i = n - 1; i >= 0; i -= 1) {
    let s = M[i][n];
    for (let c = i + 1; c < n; c += 1) s -= M[i][c] * x[c];
    x[i] = s / M[i][i];
  }
  return x;
}
function pairResistance(nodeCount, edges, p, q) {
  const L = Array.from({ length: nodeCount }, () => new Array(nodeCount).fill(0));
  for (const [i, j, R] of edges) {
    const g = 1 / R;
    L[i][i] += g; L[j][j] += g; L[i][j] -= g; L[j][i] -= g;
  }
  const nodes = [...Array(nodeCount).keys()].filter((k) => k !== q);
  const A = nodes.map((r) => nodes.map((c) => L[r][c]));
  const b = nodes.map((k) => (k === p ? 1 : 0));
  const x = solveLinear(A, b);
  return x[nodes.indexOf(p)];
}
const deltaEdges = (rab, rbc, rca) => [[0, 1, rab], [1, 2, rbc], [2, 0, rca]];
const wyeEdges = (ra, rb, rc) => [[0, 3, ra], [1, 3, rb], [2, 3, rc]];
function nodalPair(nodeCount, edges, p, q) {
  return pairResistance(nodeCount, edges, p, q);
}
function oracle(mode, a, b, c) {
  let delta;
  let wye;
  if (mode === 'd2y') {
    delta = [a, b, c];
    const S = a + b + c;
    wye = [a * c / S, a * b / S, b * c / S];
  } else {
    wye = [a, b, c];
    const P = a * b + b * c + c * a;
    delta = [P / c, P / a, P / b];
  }
  const pairs = [[0, 1], [1, 2], [2, 0]];
  for (const [i, j] of pairs) {
    const d = nodalPair(3, deltaEdges(...delta), i, j);
    const w = nodalPair(4, wyeEdges(...wye), i, j);
    near(d, w, `nodal equivalence ${mode} ${a}/${b}/${c} pair ${i}-${j}`, 1e-7);
  }
  const o = mode === 'd2y' ? wye : delta;
  const abPair = nodalPair(3, deltaEdges(...delta), 0, 1);
  return { o1: o[0], o2: o[1], o3: o[2], abPair };
}

// Documented anchor: delta 10, 20, 30 ohms -> wye 5, 3.333, 10 ohms.
const defaults = run({});
assert.equal(defaults.mode, 'd2y');
near(defaults.o1, 5, 'default wye a', 1e-12);
near(defaults.o2, 10 / 3, 'default wye b', 1e-12);
near(defaults.o3, 10, 'default wye c', 1e-12);
near(defaults.pair, 25 / 3, 'default a-b check', 1e-12);
assert.equal(defaults.balanced, false);
assert.equal(defaults.warningCount, 0, 'the default network has no warning');
assert.match(defaults.summary, /Delta 10, 20, 30 ohms converts to a wye with R a 5 ohms, R b 3\.333 ohms and R c 10 ohms\./);
assert.ok(defaults.explanation.length >= 4, 'method lines missing');
assert.ok(defaults.explanation.some((line) => line.includes('S = R a-b + R b-c + R c-a = 10 + 20 + 30 = 60 ohms')));
assert.ok(defaults.explanation.some((line) => line.includes('both forms agree')));

// Balanced networks: one third going to wye, three times going to delta.
const balancedDelta = run({ r1: '30', r2: '30', r3: '30' });
assert.equal(balancedDelta.balanced, true);
near(balancedDelta.o1, 10, 'balanced delta wye a', 1e-12);
near(balancedDelta.o2, 10, 'balanced delta wye b', 1e-12);
near(balancedDelta.o3, 10, 'balanced delta wye c', 1e-12);
near(balancedDelta.pair, 20, 'balanced delta a-b check', 1e-12);
const balancedWye = run({ mode: 'y2d', r1: '10', r2: '10', r3: '10' });
assert.equal(balancedWye.balanced, true);
near(balancedWye.o1, 30, 'balanced wye delta a-b', 1e-12);
near(balancedWye.o2, 30, 'balanced wye delta b-c', 1e-12);
near(balancedWye.o3, 30, 'balanced wye delta c-a', 1e-12);
near(balancedWye.pair, 20, 'balanced wye a-b check', 1e-12);
assert.match(balancedWye.summary, /Wye 10, 10, 10 ohms converts to a delta with R a-b 30 ohms, R b-c 30 ohms and R c-a 30 ohms\./);

// Wye to delta with unequal arms and the opposite-terminal rule.
const wyeToDelta = run({ mode: 'y2d', r1: '4', r2: '8', r3: '12' });
near(wyeToDelta.o1, 176 / 12, 'wye 4/8/12 delta a-b', 1e-12);
near(wyeToDelta.o2, 176 / 4, 'wye 4/8/12 delta b-c', 1e-12);
near(wyeToDelta.o3, 176 / 8, 'wye 4/8/12 delta c-a', 1e-12);
near(wyeToDelta.pair, 12, 'wye 4/8/12 a-b check', 1e-12);
assert.ok(wyeToDelta.explanation.some((line) => line.includes('P = R a R b + R b R c + R c R a = 4 x 8 + 8 x 12 + 12 x 4 = 176 ohms squared')));
assert.ok(wyeToDelta.explanation.some((line) => line.includes('R a-b = 176 / 12 = 14.667 ohms')));

// Decimal comma is accepted, and the labels follow the direction.
near(run({ r1: '1,5', r2: '2', r3: '3' }).o1, 1.5 * 3 / 6.5, 'comma first field', 1e-12);
assert.deepEqual(Array.from(C.LABELS.d2y), ['Resistance a-b', 'Resistance b-c', 'Resistance c-a']);
assert.deepEqual(Array.from(C.LABELS.y2d), ['Resistance a', 'Resistance b', 'Resistance c']);
assert.deepEqual(Array.from(C.OUTPUT_NAMES.d2y), ['Wye R a', 'Wye R b', 'Wye R c']);
assert.deepEqual(Array.from(C.OUTPUT_NAMES.y2d), ['Delta R a-b', 'Delta R b-c', 'Delta R c-a']);
assert.equal(failure({ mode: 'd2y', r1: '', r2: '20', r3: '30' }), 'Resistance a-b is required.');
assert.equal(failure({ mode: 'd2y', r1: '10', r2: 'twenty', r3: '30' }), 'Resistance b-c must be a number.');
assert.equal(failure({ mode: 'd2y', r3: '30.1234567' }), 'Resistance c-a must be a number.');
assert.equal(failure({ mode: 'd2y', r1: '0.00001' }), 'Resistance a-b must be from 0.0001 to 1000000 ohms.');
assert.equal(failure({ mode: 'y2d', r2: '1000001' }), 'Resistance b must be from 0.0001 to 1000000 ohms.');
assert.equal(failure({ mode: 'y2y' }), 'Conversion direction must be delta-to-wye or wye-to-delta.');

// Unbalance warning binds only above a 1000 to 1 spread.
const wide = run({ r1: '1', r2: '1', r3: '2000' });
assert.equal(wide.warningCount, 1);
assert.ok(wide.warnings[0].includes('2000 to 1 ratio'));
assert.equal(run({ r1: '1', r2: '1', r3: '1000' }).warningCount, 0, '1000 to 1 spread is not warned');

// Round trip through both directions recovers the original delta.
for (const [a, b, c] of [[10, 20, 30], [6, 12, 18], [4.7, 10, 22], [100, 100, 100], [470, 1000, 2200], [0.5, 1.2, 2.5]]) {
  const forward = run({ mode: 'd2y', r1: String(a), r2: String(b), r3: String(c) });
  const back = C.build({
    mode: 'y2d',
    r1: forward.o1.toFixed(6),
    r2: forward.o2.toFixed(6),
    r3: forward.o3.toFixed(6),
  });
  near(back.o1, a, `round trip ${a}/${b}/${c} a-b`, 1e-4);
  near(back.o2, b, `round trip ${a}/${b}/${c} b-c`, 1e-4);
  near(back.o3, c, `round trip ${a}/${b}/${c} c-a`, 1e-4);
}

// --- Sweep against the nodal oracle over both directions. ---
let compared = 0;
const grid = ['0.01', '0.5', '2', '10', '47', '100', '1000', '100000'];
for (const mode of ['d2y', 'y2d']) {
  for (let i = 0; i < grid.length; i += 1) {
    for (let j = 0; j < grid.length; j += 1) {
      for (let k = i; k < grid.length; k += 1) {
        const r1 = grid[i];
        const r2 = grid[j];
        const r3 = grid[k];
        const a = Number(r1);
        const b = Number(r2);
        const c = Number(r3);
        const want = oracle(mode, a, b, c);
        const got = run({ mode, r1, r2, r3 });
        near(got.o1, want.o1, `sweep o1 ${mode} ${r1}/${r2}/${r3}`, 1e-9);
        near(got.o2, want.o2, `sweep o2 ${mode} ${r1}/${r2}/${r3}`, 1e-9);
        near(got.o3, want.o3, `sweep o3 ${mode} ${r1}/${r2}/${r3}`, 1e-9);
        near(got.pair, want.abPair, `sweep pair ${mode} ${r1}/${r2}/${r3}`, 1e-9);
        // The converted wye shows Ra + Rb across a-b, and the converted delta shows its own parallel pair.
        const wyeSum = got.wye[0] + got.wye[1];
        const deltaPair = got.delta[0] * (got.delta[1] + got.delta[2]) / (got.delta[0] + got.delta[1] + got.delta[2]);
        near(wyeSum, got.pair, `wye sum ${mode} ${r1}/${r2}/${r3}`, 1e-9);
        near(deltaPair, got.pair, `delta pair ${mode} ${r1}/${r2}/${r3}`, 1e-9);
        compared += 1;
      }
    }
  }
}
assert.ok(compared >= 400, `sweep too small: ${compared}`);

// --- Catalog case replay. ---
assert.ok(Array.isArray(entry.testCases) && entry.testCases.length > 0, 'catalog cases missing');
let golden = 0;
let boundary = 0;
let validation = 0;
for (const testCase of entry.testCases) {
  if (testCase.kind === 'validation') {
    validation += 1;
    const message = failure(testCase.input);
    assert.ok(message !== null, `${testCase.name}: expected a refusal`);
    assert.equal(message, testCase.expectedError, `${testCase.name}: wrong message`);
    continue;
  }
  if (testCase.kind === 'golden') golden += 1;
  else if (testCase.kind === 'boundary') boundary += 1;
  else assert.fail(`${testCase.name}: unknown kind ${testCase.kind}`);
  const result = run(testCase.input);
  for (const [key, expected] of Object.entries(testCase.expected)) {
    assert.equal(typeof result[key], 'number', `${testCase.name} ${key} is not numeric`);
    near(result[key], expected, `${testCase.name} ${key}`, 1e-6);
  }
}
assert.equal(golden, 9);
assert.equal(boundary, 8);
assert.equal(validation, 14);
assert.equal(entry.testCases.length, 31);

// --- Static offline, accessibility and DOM-wiring contract. ---
assert.ok(!/fetch\(|XMLHttpRequest|localStorage|sessionStorage|indexedDB|navigator\.clipboard/.test(html), 'no network or storage');
assert.ok(!/<script[^>]+src="https?:/i.test(html), 'no remote scripts');
assert.ok(!/<link[^>]+href="https?:/i.test(html), 'no remote styles');
assert.ok(!/\son[a-z]+\s*=/i.test(html), 'no inline event handlers');
assert.ok(!/\beval\(|new Function/.test(html), 'no dynamic code evaluation');
assert.ok(html.includes('<form id="dw-form"'), 'form missing');
assert.ok(html.includes('aria-live="polite"'), 'live result missing');
assert.ok(html.includes('role="status"'), 'status role missing');
assert.ok(html.includes('@media(max-width:560px)'), 'mobile breakpoint missing');
assert.ok(html.includes('@media(max-width:780px)'), 'tablet breakpoint missing');
assert.ok(html.includes('min-height:44px'), '44 px controls required');
assert.ok(html.includes('max-width:none'), 'inputs must escape the shared 720 px cap');
for (const id of ['in-mode', 'in-r1', 'in-r2', 'in-r3']) {
  assert.ok(html.includes(`id="${id}"`), `control ${id} missing`);
  assert.ok(html.includes(`for="${id}"`), `label ${id} missing`);
}
for (const id of ['preset-classic', 'preset-balanced', 'preset-wye', 'calculate', 'reset']) {
  assert.ok(html.includes(`id="${id}"`), `button ${id} missing`);
}
const ids = Array.from(html.matchAll(/\sid="([^"]+)"/g), (match) => match[1]);
assert.equal(new Set(ids).size, ids.length, 'duplicate HTML id');
for (const match of html.matchAll(/getElementById\('([^']+)'\)/g)) {
  assert.ok(ids.includes(match[1]), `script references missing id ${match[1]}`);
}
assert.ok(html.includes('src="/assets/theme-init.js"'), 'theme bootstrap missing');
assert.ok(html.includes('href="/assets/style.css"'), 'shared stylesheet missing');
assert.ok(html.includes('src="/assets/tools.js"') && html.includes('src="/assets/app.js"'), 'shared scripts missing');
// The markup must open on the core defaults, not in a validation-error state.
assert.ok(html.includes('<option value="d2y" selected>'), 'delta-to-wye must be the default');
assert.ok(html.includes('<option value="y2d">'), 'wye-to-delta option missing');
for (const id of ['in-r1', 'in-r2', 'in-r3']) {
  assert.ok(html.includes(`id="${id}" type="number" min="0.0001" max="1000000" step="any"`), `${id} bounds missing`);
}
assert.ok(html.includes('id="in-r1" type="number" min="0.0001" max="1000000" step="any" value="10"'), 'r1 must default to 10 ohms');
assert.ok(html.includes('id="in-r2" type="number" min="0.0001" max="1000000" step="any" value="20"'), 'r2 must default to 20 ohms');
assert.ok(html.includes('id="in-r3" type="number" min="0.0001" max="1000000" step="any" value="30"'), 'r3 must default to 30 ohms');
assert.equal(C.DEFAULTS.mode, 'd2y');
assert.equal(C.DEFAULTS.r1, 10);
assert.equal(C.DEFAULTS.r3, 30);

// --- Catalog record contract. ---
assert.equal(entry.name, 'Delta-Wye Resistor Conversion Calculator');
assert.equal(entry.category, 'Electrical & Energy');
assert.equal(entry.subcategory, 'Estimation & calculation');
assert.equal(entry.risk, 'low');
assert.equal(entry.maturity, 'draft');
assert.equal(entry.reviewedAt, null);
assert.equal(entry.listed, true);
assert.equal(entry.sources.length, 1);
assert.match(entry.sources[0].url, /^https:\/\/en\.wikipedia\.org\/wiki\/Y-%CE%94_transform$/);
assert.ok(entry.method.includes('R_a = R_ab R_ca / S') && entry.method.includes('0.0001 to 1000000 ohms'));
assert.equal(new Set(entry.tags).size, entry.tags.length, 'duplicate tags');
assert.equal(new Set(entry.aliases).size, entry.aliases.length, 'duplicate aliases');
const pageDirs = fs.readdirSync(path.join(root, 'frontend', 'tools'), { withFileTypes: true })
  .filter((item) => item.isDirectory()).length;
assert.ok(pageDirs >= catalog.tools.filter((tool) => tool.listed !== false).length, 'every listed tool needs a page');
const allAliases = new Map();
for (const tool of catalog.tools) {
  for (const alias of tool.aliases || []) {
    const key = alias.toLowerCase();
    if (!allAliases.has(key)) allAliases.set(key, new Set());
    allAliases.get(key).add(tool.slug);
  }
}
for (const alias of entry.aliases) {
  const owners = allAliases.get(alias.toLowerCase());
  assert.deepEqual([...owners], [slug], `alias ${alias} must belong only to ${slug}`);
}
for (const value of [entry.slug, entry.name]) {
  const key = value.toLowerCase();
  const clash = catalog.tools.filter((tool) => tool.slug !== slug
    && (tool.slug.toLowerCase() === key || tool.name.toLowerCase() === key));
  assert.equal(clash.length, 0, `${value} clashes with ${clash.map((tool) => tool.slug).join(', ')}`);
}

console.log(`delta-wye conversion calculator: ${compared} sweep cases, ${golden} golden, ${boundary} boundary, ${validation} validation checks passed`);
