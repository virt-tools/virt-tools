/* Touch target size: the WCAG 2.2 size rule and spacing exception over a list of
   target boxes, the spacing geometry, validation, the published examples, an
   independent sampled-intersection oracle, catalog replay and the page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'touch-target-size-checker';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* touch-target-core:start */';
const endMarker = '/* touch-target-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\.|fetch\s*\(/.test(core), 'the core stays free of DOM and network access');
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = TouchTargetCore;', sandbox);
const C = sandbox.module.exports;

const plain = (value) => JSON.parse(JSON.stringify(value));
const run = (targets) => plain(C.calculate({ targets }));
const failure = (targets) => {
  try { C.calculate({ targets }); } catch (error) { return error.message; }
  return null;
};
const lines = (...rows) => rows.join('\n');
const statuses = (result) => plain(result.rows).map((row) => row[2]);

// ---- Exported contract.
assert.equal(C.AA, 24);
assert.equal(C.AAA, 44);
assert.equal(C.RADIUS, 12);
assert.deepEqual(plain(C.LIMITS), { targets: 200, size: 10000, coordinate: 100000, listed: 4 });

// ---- Number parsing: a px suffix is tolerated, anything else is not a number.
assert.equal(C.toNumber('20'), 20);
assert.equal(C.toNumber('20px'), 20);
assert.equal(C.toNumber(' 20 px '), 20);
assert.equal(C.toNumber('20.5'), 20.5);
assert.equal(C.toNumber('.5'), 0.5);
assert.equal(C.toNumber('+3'), 3);
assert.equal(C.toNumber('-4'), -4);
assert.equal(C.toNumber('1e3'), null, 'exponents are refused');
assert.equal(C.toNumber('20pxx'), null);
assert.equal(C.toNumber('0x10'), null);
assert.equal(C.toNumber(''), null);
assert.equal(C.toNumber('NaN'), null);

// ---- Point-to-box distance: zero inside, the edge gap outside, the diagonal at a corner.
assert.equal(C.boxDistance(5, 5, { left: 0, top: 0, width: 10, height: 10 }), 0);
assert.equal(C.boxDistance(10, 5, { left: 0, top: 0, width: 10, height: 10 }), 0, 'the edge belongs to the box');
assert.equal(C.boxDistance(14, 5, { left: 0, top: 0, width: 10, height: 10 }), 4);
assert.equal(C.boxDistance(13, 14, { left: 0, top: 0, width: 10, height: 10 }), 5, '3-4-5 at the corner');

// ---- WCAG's own examples.
// Figure 5: two 20 by 20 targets with a 4 px gap pass on spacing; with no gap they fail.
const fivesPass = run(lines('Bold, 20, 20, 0, 0', 'Italic, 20, 20, 24, 0'));
assert.equal(fivesPass.big, 'All 2 targets pass');
assert.deepEqual(statuses(fivesPass), ['spacing', 'spacing']);
const fivesFail = run(lines('Bold, 20, 20, 0, 0', 'Italic, 20, 20, 20, 0'));
assert.equal(fivesFail.big, '0 of 2 pass');
assert.deepEqual(statuses(fivesFail), ['fail', 'fail']);
assert.equal(fivesFail.rows[0][1], 'fail 4 px short', '20 px between centres is 4 px short of 24');
// Figure 10: a 16 by 16 target touching a 48 by 48 one fails; a 4 px gap lets it pass.
const touching = run(lines('Small, 16, 16, 0, 0', 'Large, 48, 48, 16, 0'));
assert.deepEqual(statuses(touching), ['fail', 'pass']);
assert.equal(touching.rows[0][1], 'fail 4 px short');
const gapped = run(lines('Small, 16, 16, 0, 0', 'Large, 48, 48, 20, 0'));
assert.deepEqual(statuses(gapped), ['spacing', 'pass']);
// The 24 by 24 size rule, and the AAA size.
const sized = run(lines('Undo, 24, 24, 0, 0', 'Save, 44, 44, 200, 0'));
assert.deepEqual(statuses(sized), ['pass', 'pass']);
assert.equal(sized.counts.aaa, 1);
assert.equal(sized.counts.sized, 2);
assert.equal(sized.sub, 'AA needs 24 x 24 CSS px. AAA (44 x 44): 1 of 2.');

// ---- Boundaries of the size rule.
assert.deepEqual(statuses(run('Narrow, 23.9, 24, 0, 0')), ['spacing'], '23.9 wide is undersized');
assert.deepEqual(statuses(run('Narrow, 24, 24, 0, 0')), ['pass'], '24 wide passes on size');
assert.deepEqual(statuses(run('Narrow, 24, 23.9, 0, 0')), ['spacing'], 'a short height is undersized too');
// Boundaries of the spacing rule: exactly 24 px between centres passes, less fails.
assert.deepEqual(statuses(run(lines('A, 20, 20, 0, 0', 'B, 20, 20, 24, 0'))), ['spacing', 'spacing']);
assert.deepEqual(statuses(run(lines('A, 20, 20, 0, 0', 'B, 20, 20, 23.9, 0'))), ['fail', 'fail']);
assert.equal(run(lines('A, 20, 20, 0, 0', 'B, 20, 20, 23.9, 0')).rows[0][1], 'fail 0.1 px short');
// An undersized target alone has nothing to collide with, so it passes on spacing.
assert.deepEqual(statuses(run('Alone, 8, 8, 0, 0')), ['spacing']);
assert.equal(run('Alone, 8, 8, 0, 0').big, '1 target passes');
// Overlapping boxes fail, and the shortfall is the distance between centres.
const overlap = run(lines('Menu, 20, 20, 0, 0', 'Overlay, 20, 20, 10, 0'));
assert.deepEqual(statuses(overlap), ['fail', 'fail']);
assert.equal(overlap.rows[0][1], 'fail 14 px short');
// A circle that would cut a large target's box fails even when the centres are far apart.
const wide = run(lines('Icon, 10, 10, 0, 0', 'Bar, 300, 20, 10, 0'));
assert.deepEqual(statuses(wide), ['fail', 'spacing'], 'the bar is undersized by height but clear of the icon');
assert.equal(wide.rows[0][1], 'fail 7 px short', 'centre 12 px from the bar edge is 7 px short of the radius');

// ---- Parsing: names, generated names, separators, comments and blank lines.
const named = run('Save, 40, 40, 0, 0');
assert.equal(named.rows[0][0], 'Save 40 x 40');
const unnamed = run('40, 40, 0, 0');
assert.equal(unnamed.rows[0][0], 'Target 1 40 x 40', 'four numbers get a generated name');
const emptyName = run(', 40, 40, 0, 0');
assert.equal(emptyName.rows[0][0], 'Target 1 40 x 40', 'an empty name falls back to the generated one');
const semicolons = run('Save; 40; 40; 0; 0');
assert.equal(semicolons.rows[0][0], 'Save 40 x 40', 'semicolons separate fields');
const tabs = run('Save\t40\t40\t0\t0');
assert.equal(tabs.rows[0][0], 'Save 40 x 40', 'tabs separate fields');
const commented = run(lines('# a toolbar', '', 'Save, 40, 40, 0, 0', ''));
assert.equal(commented.counts.targets, 1, 'comments and blank lines are skipped');
const decimals = run('Icon, 20.5, 24.25, 0.5, 0.75');
assert.equal(decimals.rows[0][0], 'Icon 20.5 x 24.25');
const labelsWithComma = run('Save, 40, 40, 0, 0\nLarge 2, 64, 64, 200, 0');
assert.equal(labelsWithComma.counts.targets, 2);
assert.equal(labelsWithComma.rows[1][0], 'Large 2 64 x 64', 'spaces in a name are kept');

// ---- Line numbers in refusals.
assert.equal(failure(lines('Save, 40, 40, 0, 0', 'Undo, 40, wide, 0, 0')),
  'Line 2 has a value that is not a number: wide.');

// ---- Counts and the summary sentence.
const mixed = run(lines('A, 40, 40, 0, 0', 'B, 20, 20, 100, 0', 'C, 20, 20, 124, 0', 'D, 10, 10, 200, 0', 'E, 10, 10, 210, 0'));
assert.deepEqual(mixed.counts, { targets: 5, sized: 1, spacing: 2, fail: 2, aaa: 0 });
assert.equal(mixed.big, '3 of 5 pass');
assert.equal(mixed.sub, 'AA needs 24 x 24 CSS px; 2 pass only on the 24 px spacing exception; 2 fail. AAA (44 x 44): 0 of 5.');
assert.ok(mixed.warning.startsWith('Failures: D needs '), 'the warning names the first failure');
assert.ok(mixed.warning.endsWith('E needs 14.0 px more clearance.'), 'the warning names every failure it lists');
assert.equal(run(lines('A, 20, 20, 0, 0', 'B, 20, 20, 24, 0')).warning, null, 'no warning when nothing fails');

// ---- Independent oracle: a sampled circle-versus-box intersection test.
// The analytic radius test is replaced by a 65 x 65 sample grid over the circle's
// bounding square plus the box corners: a pair is ambiguous when the analytic
// clearance sits within SAMPLE_TOLERANCE of tangency, and those pairs are skipped.
const SAMPLE_TOLERANCE = 0.6;
function sampledIntersects(cx, cy, box) {
  const radius = 12;
  const corners = [[box.left, box.top], [box.left + box.width, box.top],
    [box.left, box.top + box.height], [box.left + box.width, box.top + box.height]];
  for (const [x, y] of corners) {
    if ((x - cx) ** 2 + (y - cy) ** 2 < radius * radius) return true;
  }
  const steps = 64;
  for (let i = 0; i <= steps; i += 1) {
    for (let j = 0; j <= steps; j += 1) {
      const x = cx - radius + (2 * radius * i) / steps;
      const y = cy - radius + (2 * radius * j) / steps;
      if ((x - cx) ** 2 + (y - cy) ** 2 > radius * radius) continue;
      if (x >= box.left && x <= box.left + box.width && y >= box.top && y <= box.top + box.height) return true;
    }
  }
  return false;
}

let seed = 20261217;
function random() {
  seed = (seed * 1103515245 + 12345) % 2147483648;
  return seed / 2147483648;
}
function randomLayout(count) {
  // Tight clusters so that collisions and spacing failures are common.
  const targets = [];
  for (let i = 0; i < count; i += 1) {
    targets.push({
      label: 'T' + i,
      width: 8 + Math.round(random() * 34),
      height: 8 + Math.round(random() * 34),
      left: Math.round(random() * 70),
      top: Math.round(random() * 70)
    });
  }
  return targets;
}
const asText = (targets) => targets.map((t) => [t.label, t.width, t.height, t.left, t.top].join(', ')).join('\n');
const centreDistance = (a, b) => Math.hypot(a.left + a.width / 2 - (b.left + b.width / 2),
  a.top + a.height / 2 - (b.top + b.height / 2));

let compared = 0;
let skipped = 0;
let sampledPairs = 0;
let failedTargets = 0;
for (let trial = 0; trial < 400; trial += 1) {
  const targets = randomLayout(2 + Math.floor(random() * 5));
  let ambiguous = false;
  for (const a of targets) {
    if (a.width >= 24 && a.height >= 24) continue;
    for (const b of targets) {
      if (a === b) continue;
      const distance = C.boxDistance(a.left + a.width / 2, a.top + a.height / 2, b);
      if (Math.abs(distance - 12) < SAMPLE_TOLERANCE) ambiguous = true;
      if (!(b.width >= 24 && b.height >= 24) && Math.abs(centreDistance(a, b) - 24) < SAMPLE_TOLERANCE) ambiguous = true;
    }
  }
  if (ambiguous) { skipped += 1; continue; }
  const result = C.calculate({ targets: asText(targets) });
  const mine = targets.map((a, index) => {
    if (a.width >= 24 && a.height >= 24) return 'pass';
    let blocked = false;
    for (const b of targets) {
      if (a === b) continue;
      if (sampledIntersects(a.left + a.width / 2, a.top + a.height / 2, b)) { blocked = true; break; }
      if (!(b.width >= 24 && b.height >= 24) && centreDistance(a, b) < 24) { blocked = true; break; }
      sampledPairs += 1;
    }
    return blocked ? 'fail' : 'spacing';
  });
  assert.deepEqual(statuses(result), mine, 'sampled oracle agrees on trial ' + trial);
  failedTargets += mine.filter((state) => state === 'fail').length;
  compared += 1;
}
assert.ok(compared >= 100, 'the sampled oracle compared at least 100 layouts, got ' + compared);
assert.ok(failedTargets >= 100, 'the layouts exercise collisions, got ' + failedTargets + ' failing targets');
assert.ok(sampledPairs > 0);

// ---- Sample the primitive directly against the analytic distance function.
let primitive = 0;
for (let trial = 0; trial < 300; trial += 1) {
  const box = {
    left: Math.round(random() * 200) - 100,
    top: Math.round(random() * 200) - 100,
    width: 4 + Math.round(random() * 80),
    height: 4 + Math.round(random() * 80)
  };
  const cx = box.left + (random() * 2 - 1) * 120;
  const cy = box.top + (random() * 2 - 1) * 120;
  const distance = C.boxDistance(cx, cy, box);
  if (Math.abs(distance - 12) < SAMPLE_TOLERANCE) continue;
  assert.equal(sampledIntersects(cx, cy, box), distance < 12,
    'the sampled intersection agrees with the analytic distance at trial ' + trial);
  primitive += 1;
}
assert.ok(primitive >= 200, 'the primitive was cross-checked on at least 200 pairs, got ' + primitive);

// ---- Invariants: the rules are translation and uniform-scale invariant, and an
// isolated target cannot fail however far its neighbours are moved away.
for (let trial = 0; trial < 200; trial += 1) {
  const targets = randomLayout(1 + Math.floor(random() * 6));
  const base = statuses(C.calculate({ targets: asText(targets) }));
  const shifted = targets.map((t) => ({ ...t, left: t.left + 137, top: t.top - 211 }));
  assert.deepEqual(statuses(C.calculate({ targets: asText(shifted) })), base, 'translation keeps the verdicts');
  // Sizes stay fixed, so spreading the boxes apart can only add clearance: a target
  // that passes before the spread still passes after it, and one that fails keeps
  // failing when the layout is compressed.
  const spread = targets.map((t) => ({ ...t, left: t.left * 2, top: t.top * 2 }));
  const spreadStatuses = statuses(C.calculate({ targets: asText(spread) }));
  base.forEach((state, index) => {
    if (state !== 'fail') assert.equal(spreadStatuses[index], state, 'spreading keeps a passing target passing');
  });
  const packed = targets.map((t) => ({ ...t, left: t.left / 2, top: t.top / 2 }));
  const packedStatuses = statuses(C.calculate({ targets: asText(packed) }));
  base.forEach((state, index) => {
    if (state === 'fail') assert.equal(packedStatuses[index], 'fail', 'compressing keeps a failing target failing');
  });
}
const isolated = C.calculate({ targets: asText([
  { label: 'Solo', width: 12, height: 12, left: 1000, top: 1000 },
  { label: 'Far', width: 30, height: 30, left: 0, top: 0 }
]) });
assert.deepEqual(statuses(isolated), ['spacing', 'pass']);

// ---- Refusals.
assert.equal(failure('   '), 'Add at least one target: a name and four numbers per line.');
assert.equal(failure('Save, 20, 20'), 'Line 1 needs a name and four numbers, or four numbers: width, height, left, top.');
assert.equal(failure('Save, 20, 20, 0, 0, extra'), 'Line 1 needs a name and four numbers, or four numbers: width, height, left, top.');
assert.equal(failure('Save, 0, 20, 0, 0'), 'Line 1 has a width that must be greater than zero.');
assert.equal(failure('Save, 20, 0, 0, 0'), 'Line 1 has a height that must be greater than zero.');
assert.equal(failure('Save, 20, -4, 0, 0'), 'Line 1 has a height that must be greater than zero.');
assert.equal(failure('Save, 10001, 20, 0, 0'), 'Line 1 has a width above 10,000 CSS px.');
assert.equal(failure('Save, 20, 10001, 0, 0'), 'Line 1 has a height above 10,000 CSS px.');
assert.equal(failure('Save, 20, 20, 100001, 0'), 'Line 1 has a left position beyond 100,000 CSS px.');
assert.equal(failure('Save, 20, 20, 0, -100001'), 'Line 1 has a top position beyond 100,000 CSS px.');
assert.equal(failure('Save, 20, 20, 100000, 100000'), null, 'the coordinate limit itself is allowed');
assert.equal(failure('Save, 10000, 20, 0, 0'), null, 'the size limit itself is allowed');
const tooMany = [];
for (let i = 0; i < 201; i += 1) tooMany.push('T' + i + ', 20, 20, ' + i * 30 + ', 0');
assert.equal(failure(tooMany.join('\n')), 'Keep the list to 200 targets or fewer.');
assert.equal(C.calculate({ targets: tooMany.slice(0, 200).join('\n') }).counts.targets, 200);
const fieldOf = (targets) => {
  try { C.calculate({ targets }); } catch (error) { return error.field; }
  return null;
};
assert.equal(fieldOf(''), 'targets');

// ---- Catalog record and the counts the site pins.
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record exists');
assert.equal(record.category, 'Design');
assert.equal(record.risk, 'low');
assert.equal(record.listed, true);
assert.equal(record.sources.length, 3);
for (const source of record.sources) assert.ok(source.url.startsWith('https://www.w3.org/'), 'sources point at W3C');
assert.equal(catalog.tools.length, 3077, 'catalog total');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2815, 'public total');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Design').length, 80, 'Design count');
assert.ok(record.testCases.length >= 18);
for (const testCase of record.testCases) {
  assert.ok(['golden', 'boundary', 'validation'].includes(testCase.kind), 'known case kind: ' + testCase.kind);
}

// ---- Replay every catalog case.
const KEYS = ['big', 'sub', 'warning', 'counts', 'rows'];
let replayed = 0;
for (const testCase of record.testCases) {
  if ('expectedError' in testCase.expected) {
    assert.equal(failure(testCase.input.targets), testCase.expected.expectedError, testCase.name);
    if ('expectedField' in testCase.expected) {
      assert.equal(fieldOf(testCase.input.targets), testCase.expected.expectedField, testCase.name + ': field');
    }
    replayed += 1;
    continue;
  }
  const result = run(testCase.input.targets);
  for (const [key, want] of Object.entries(testCase.expected)) {
    assert.ok(KEYS.includes(key), 'known expected key: ' + key);
    assert.deepEqual(result[key], want, testCase.name + ': ' + key);
  }
  replayed += 1;
}
assert.equal(replayed, record.testCases.length);

// ---- Page contract: shared assets, labelled control, no storage, network or markup sinks.
const markupIds = new Set([...html.matchAll(/\sid="([^"]+)"/g)].map((match) => match[1]));
const requestedIds = [...html.matchAll(/getElementById\("([^"]+)"\)/g)].map((match) => match[1]);
assert.ok(requestedIds.length >= 4, 'the page looks up its result panels');
for (const id of requestedIds) assert.ok(markupIds.has(id), 'script looks up a missing element id: ' + id);
assert.ok(markupIds.has('in-targets'), 'the target list exists');
assert.ok(/<label for="in-targets"/.test(html), 'the target list has a visible label');
assert.ok(/<textarea id="in-targets"/.test(html), 'the target list is a textarea');
assert.ok(/aria-describedby="help"/.test(html), 'the control explains its limits');
assert.ok(/aria-live="polite"/.test(html), 'results are announced');
assert.ok(/role="alert"/.test(html), 'errors are announced');
assert.ok(/\/assets\/style\.css/.test(html), 'shared stylesheet');
assert.ok(/\/assets\/theme-init\.js/.test(html) && /\/assets\/app\.js/.test(html), 'shared scripts');
assert.ok(/<main>/.test(html) && /<h1>/.test(html), 'landmark and heading');
assert.ok(/min-height:172px/.test(html), 'the list keeps a usable hit area');
assert.ok(/focus-visible/.test(html), 'keyboard focus is visible');
assert.ok(/setAttribute\("aria-invalid"/.test(html), 'invalid input is marked');
assert.ok(/<p class="warn" id="warn" hidden>/.test(html), 'the warning starts hidden');
assert.ok(/\.warn\[hidden\]\{display:none\}/.test(html), 'a hidden warning is really removed');
assert.ok(/addEventListener\("input"/.test(html) && /addEventListener\("change"/.test(html), 'edits re-render');
assert.ok(/key\.textContent = row\[0\]/.test(html), 'labels are written as text, not markup');
assert.ok(!/innerHTML/.test(html), 'no markup is assembled from values');
assert.ok(!/fetch\s*\(|XMLHttpRequest|localStorage|sessionStorage|indexedDB|sendBeacon|new Function|eval\s*\(/.test(html),
  'no network, storage or dynamic evaluation');
assert.ok(!/https?:\/\//.test(html), 'no external URLs');
assert.ok(!/<img\b|<iframe\b|@import/.test(html), 'no foreign assets');
assert.ok(!/class="back"|&larr;/.test(html), 'the shell owns the back link');
assert.ok(!/[^\x00-\x7F]/.test(html), 'the page source stays ASCII');
assert.ok(html.indexOf('&mdash;') > 0, 'the em dash is an entity');

console.log('touch target size checker: sampled oracle over ' + compared + ' layouts (' + skipped +
  ' near-tangent skipped), ' + primitive + ' primitive pairs, ' + record.testCases.length +
  ' catalog cases and the page contract pass');
