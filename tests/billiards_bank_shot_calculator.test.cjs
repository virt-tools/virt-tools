/* Regression checks for the billiards bank shot core, its catalog cases and the
   page's offline, no-storage contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'billiards-bank-shot-calculator';
const file = path.join(root, 'frontend/tools', slug, 'index.html');
const html = fs.readFileSync(file, 'utf8');
const start = html.indexOf('/* billiards-bank-core:start */');
const end = html.indexOf('/* billiards-bank-core:end */');
assert.ok(start > -1 && end > start, 'billiards bank core markers missing');
const core = html.slice(start, end);
const C = vm.runInThisContext('(function(){\n' + core + '\nreturn BankShotCore;\n})')();

const DEG = Math.PI / 180;
const closeTo = (actual, expected, label, epsilon) => assert.ok(
  Math.abs(actual - expected) < (epsilon === undefined ? 1e-9 : epsilon),
  label + ': ' + actual + ' vs ' + expected);

function run(input) {
  return C.analyze(input);
}

function failure(input) {
  try {
    run(input);
  } catch (error) {
    return error.message;
  }
  return null;
}

const base = { table: '9', pocket: 'tr', rail: 'bottom', unit: 'in', cueX: '60', cueY: '40', objX: '70', objY: '25' };

// Documented surface.
assert.deepEqual(Object.keys(C.UNITS).sort(), ['cm', 'in']);
assert.equal(C.UNITS.in.name, 'inches');
assert.equal(C.UNITS.cm.short, 'cm');
assert.deepEqual(Object.keys(C.TABLES).sort(), ['7', '8', '9']);
assert.equal(C.TABLES['7'].widthIn, 39);
assert.equal(C.TABLES['8'].lengthIn, 88);
assert.equal(C.TABLES['9'].widthIn, 50);
assert.equal(C.BALL_DIAMETER_IN, 2.25);
assert.deepEqual(Object.keys(C.POCKETS).sort(), ['bl', 'bm', 'br', 'tl', 'tm', 'tr']);
assert.deepEqual(Object.keys(C.RAILS).sort(), ['bottom', 'left', 'right', 'top']);
assert.deepEqual(Array.from(C.RAILS.bottom.pockets), ['bl', 'bm', 'br']);
assert.deepEqual(Array.from(C.RAILS.left.pockets), ['bl', 'tl']);
assert.equal(C.RAILS.top.ny, -1);
assert.equal(C.RAILS.right.nx, -1);
assert.match(C.MESSAGES.pocketOnRail, /sits on the \{rail\}/);
assert.match(C.MESSAGES.ballOnRail, /already against the \{rail\}/);
assert.match(C.MESSAGES.thinCut, /thin cut/);
assert.match(C.MESSAGES.glancing, /glancing angle/);
assert.equal(C.fill('the {rail} and {pocket}', { rail: 'bottom rail', pocket: 'top-left corner' }),
  'the bottom rail and top-left corner');

// Golden: the default bank on a 9 ft table.
const sized = run(base);
assert.equal(sized.unit, 'in');
assert.equal(sized.tableLabel, '9 ft');
assert.equal(sized.pocketName, 'top-right corner');
assert.equal(sized.railName, 'bottom rail');
closeTo(sized.bounceX, 79.845361, 'default bounce x', 1e-6);
closeTo(sized.bounceY, 1.125, 'default bounce y', 1e-9);
closeTo(sized.contactX, 79.845361, 'default contact x', 1e-6);
closeTo(sized.contactY, 0, 'default contact y');
closeTo(sized.objectToRail, 25.825312, 'default object to rail', 1e-6);
closeTo(sized.railToPocket, 52.867524, 'default rail to pocket', 1e-6);
closeTo(sized.incidenceDeg, 22.409837, 'default incidence', 1e-6);
closeTo(sized.outgoingDeg, 22.409837, 'default outgoing', 1e-6);
closeTo(sized.turnDeg, 135.180325, 'default turn', 1e-6);
closeTo(sized.diamondNumber, 6.387629, 'default diamond', 1e-6);
closeTo(sized.ghostX, 69.142235, 'default ghost x', 1e-6);
closeTo(sized.ghostY, 27.080081, 'default ghost y', 1e-6);
closeTo(sized.cutAngle, 12.873683, 'default cut', 1e-6);
closeTo(sized.aimOffset, 0.501305, 'default aim offset', 1e-6);
assert.equal(sized.feasible, true);
assert.deepEqual(Array.from(sized.warnings), []);

// A ball sitting square to the cushion comes straight back: no angle at all.
const square = run({ table: '9', pocket: 'tm', rail: 'bottom', unit: 'in', cueX: '40', cueY: '30', objX: '50', objY: '25' });
closeTo(square.bounceX, 50, 'square bounce x');
closeTo(square.incidenceDeg, 0, 'square incidence');
closeTo(square.outgoingDeg, 0, 'square outgoing');
closeTo(square.turnDeg, 180, 'square turn');
closeTo(square.diamondNumber, 4, 'square diamond');

// A glancing bank warns, and a cue ball on the pocket side cannot cut the ball.
const glancing = run({ table: '9', pocket: 'tl', rail: 'bottom', unit: 'in', cueX: '98', cueY: '7', objX: '95', objY: '5' });
assert.ok(glancing.incidenceDeg >= 60, 'glancing incidence');
assert.equal(glancing.warnings.length, 1, 'glancing warning count');
assert.match(glancing.warnings[0], /glancing angle/);
const blocked = run({ table: '9', pocket: 'tr', rail: 'bottom', unit: 'in', cueX: '72', cueY: '20', objX: '70', objY: '25' });
assert.equal(blocked.feasible, false);
assert.match(blocked.warnings[0], /No cut from here/);

// Centimetres are the same geometry at the exact 2.54 conversion.
const cm = run({ table: '9', pocket: 'tr', rail: 'bottom', unit: 'cm', cueX: '152.4', cueY: '101.6', objX: '177.8', objY: '63.5' });
closeTo(cm.tableLength, 254, 'cm length');
closeTo(cm.tableWidth, 127, 'cm width');
closeTo(cm.ballRadius, 2.8575, 'cm radius');
closeTo(cm.bounceX, sized.bounceX * 2.54, 'cm bounce', 1e-9);
closeTo(cm.cutAngle, sized.cutAngle, 'unit cut agreement', 1e-9);

// Decimal commas are accepted.
const comma = run({ table: '9', pocket: 'tr', rail: 'bottom', unit: 'in', cueX: '60,5', cueY: '40,5', objX: '70,5', objY: '25,5' });
assert.ok(comma.bounceX > 79 && comma.bounceX < 81, 'comma bounce');

// Validation refusals.
assert.equal(failure(Object.assign({}, base, { cueX: '' })), 'Enter a value for cue ball x in inches.');
assert.equal(failure(Object.assign({}, base, { objY: '   ' })), 'Enter a value for object ball y in inches.');
assert.equal(failure(Object.assign({}, base, { cueY: 'high' })), 'Cue ball y must be a number in inches.');
assert.equal(failure(Object.assign({}, base, { objX: '1e2' })), 'Object ball x must be a number in inches.');
assert.equal(failure(Object.assign({}, base, { cueX: '-5' })), 'Cue ball x must be a number in inches.');
assert.equal(failure(Object.assign({}, base, { cueX: '101' })), 'Cue ball x must be between 0 and 100 inches.');
assert.equal(failure(Object.assign({}, base, { cueY: '0.5' })),
  'The cue ball must be at least one ball radius (1.125 in) inside the rails.');
assert.equal(failure(Object.assign({}, base, { objX: '99.5' })),
  'The object ball must be at least one ball radius (1.125 in) inside the rails.');
assert.equal(failure(Object.assign({}, base, { objX: '70', objY: '25', cueX: '70', cueY: '25' })),
  'The cue ball and object ball cannot overlap; move them at least 2.25 in apart.');
assert.equal(failure(Object.assign({}, base, { pocket: 'br' })),
  'The bottom-right corner pocket sits on the bottom rail, so banking off that rail cannot reach it. Choose another rail or pocket.');
assert.equal(failure(Object.assign({}, base, { pocket: 'bl', rail: 'left' })),
  'The bottom-left corner pocket sits on the left rail, so banking off that rail cannot reach it. Choose another rail or pocket.');
assert.equal(failure(Object.assign({}, base, { objY: '1.125' })),
  'The object ball is already against the bottom rail, so there is no cushion to bank off. Move it off the rail.');
assert.equal(failure(Object.assign({}, base, { objX: '2', objY: '40', pocket: 'tl' })),
  'The bank point lands at the end of the bottom rail where no cushion is left to strike, so the ball cannot be sent to the mirrored pocket from here. Move the object ball or bank off another rail.');
assert.equal(failure({ table: '9', pocket: 'tr', rail: 'bottom', unit: 'cm', cueX: '', cueY: '40', objX: '70', objY: '25' }),
  'Enter a value for cue ball x in centimetres.');
assert.equal(failure({ table: '7', pocket: 'tr', rail: 'bottom', unit: 'in', cueX: '80', cueY: '25', objX: '70', objY: '25' }),
  'Cue ball x must be between 0 and 78 inches.');
assert.equal(failure({ table: '9', pocket: 'tr', rail: 'bottom', unit: 'cm', cueX: '150', cueY: '100', objX: '180', objY: '1' }),
  'The object ball must be at least one ball radius (2.858 cm) inside the rails.');

// Independent oracle: mirror the pocket, intersect the run to the mirror with the
// cushion line, and measure both angles with atan2 of a cross and a dot product.
function oracle(input) {
  const tables = { 7: [78, 39], 8: [88, 44], 9: [100, 50] };
  const pockets = { bl: [0, 0], bm: [0.5, 0], br: [1, 0], tl: [0, 1], tm: [0.5, 1], tr: [1, 1] };
  const normals = { bottom: [0, 1], top: [0, -1], left: [1, 0], right: [-1, 0] };
  const scale = input.unit === 'cm' ? 2.54 : 1;
  const [lengthIn, widthIn] = tables[input.table || '9'];
  const length = lengthIn * scale;
  const width = widthIn * scale;
  const radius = 1.125 * scale;
  const num = (value) => Number(String(value).replace(',', '.'));
  const cueX = num(input.cueX), cueY = num(input.cueY);
  const objX = num(input.objX), objY = num(input.objY);
  const [fx, fy] = pockets[input.pocket || 'tr'];
  const pocketX = fx * length, pocketY = fy * width;
  const rail = input.rail || 'bottom';
  const [nx, ny] = normals[rail];

  const mirror = rail === 'bottom' ? [pocketX, 2 * radius - pocketY]
    : rail === 'top' ? [pocketX, 2 * (width - radius) - pocketY]
      : rail === 'left' ? [2 * radius - pocketX, pocketY]
        : [2 * (length - radius) - pocketX, pocketY];
  const line = rail === 'bottom' ? radius
    : rail === 'top' ? width - radius
      : rail === 'left' ? radius : length - radius;

  const s = (rail === 'bottom' || rail === 'top')
    ? (line - objY) / (mirror[1] - objY)
    : (line - objX) / (mirror[0] - objX);
  const bounceRaw = [objX + s * (mirror[0] - objX), objY + s * (mirror[1] - objY)];
  const bounce = (rail === 'bottom' || rail === 'top')
    ? [bounceRaw[0], line] : [line, bounceRaw[1]];

  const cross = (a, b) => a[0] * b[1] - a[1] * b[0];
  const dot = (a, b) => a[0] * b[0] + a[1] * b[1];
  const unitise = (v) => {
    const n = Math.hypot(v[0], v[1]);
    return [v[0] / n, v[1] / n];
  };

  const incoming = unitise([bounce[0] - objX, bounce[1] - objY]);
  const rebound = unitise([pocketX - bounce[0], pocketY - bounce[1]]);
  const incidence = Math.atan2(Math.abs(cross(incoming, [nx, ny])), dot([-incoming[0], -incoming[1]], [nx, ny])) / DEG;
  const outgoing = Math.atan2(Math.abs(cross(rebound, [nx, ny])), dot(rebound, [nx, ny])) / DEG;
  const contact = rail === 'bottom' ? [bounce[0], 0]
    : rail === 'top' ? [bounce[0], width]
      : rail === 'left' ? [0, bounce[1]] : [length, bounce[1]];
  const spacing = (rail === 'bottom' || rail === 'top') ? length / 8 : width / 4;
  const ghost = [objX - 2 * radius * incoming[0], objY - 2 * radius * incoming[1]];
  const aim = [ghost[0] - cueX, ghost[1] - cueY];
  const cut = Math.atan2(Math.abs(cross(aim, incoming)), dot(aim, incoming)) / DEG;

  return {
    bounceX: bounce[0], bounceY: bounce[1], contactX: contact[0], contactY: contact[1],
    along: rail === 'bottom' || rail === 'top' ? bounce[0] : bounce[1],
    objectToRail: Math.hypot(bounce[0] - objX, bounce[1] - objY),
    railToPocket: Math.hypot(pocketX - bounce[0], pocketY - bounce[1]),
    incidenceDeg: incidence, outgoingDeg: outgoing, turnDeg: 180 - 2 * incidence,
    diamondSpacing: spacing,
    diamondNumber: (rail === 'bottom' || rail === 'top' ? bounce[0] : bounce[1]) / spacing,
    ghostX: ghost[0], ghostY: ghost[1], cueDistance: Math.hypot(aim[0], aim[1]),
    cutAngle: cut, feasible: cut <= 90 + 1e-9,
    aimOffset: 2 * radius * Math.sin(cut * DEG),
  };
}

// Invariants over a grid of tables, rails, pockets and ball positions.
const tables = ['7', '8', '9'];
const rails = ['bottom', 'top', 'left', 'right'];
const pockets = ['bl', 'bm', 'br', 'tl', 'tm', 'tr'];
const railPockets = {
  bottom: ['bl', 'bm', 'br'], top: ['tl', 'tm', 'tr'],
  left: ['bl', 'tl'], right: ['br', 'tr'],
};
const objFractions = [[0.18, 0.24], [0.34, 0.71], [0.62, 0.38], [0.81, 0.66], [0.5, 0.5]];
const cueFractions = [[0.12, 0.12], [0.7, 0.8], [0.45, 0.6], [0.9, 0.3]];
let checked = 0;
for (const table of tables) {
  const { lengthIn, widthIn } = C.TABLES[table];
  for (const rail of rails) {
    for (const pocket of pockets) {
      if (railPockets[rail].includes(pocket)) continue;
      for (const [ox, oy] of objFractions) {
        for (const [cx, cy] of cueFractions) {
          const input = {
            table, rail, pocket, unit: 'in',
            cueX: String(cx * lengthIn), cueY: String(cy * widthIn),
            objX: String(ox * lengthIn), objY: String(oy * widthIn),
          };
          const result = run(input);
          const expected = oracle(input);
          const label = table + '/' + rail + '/' + pocket + ' ' + JSON.stringify(input);
          for (const key of Object.keys(expected)) {
            if (typeof expected[key] === 'boolean') {
              assert.equal(result[key], expected[key], label + ' ' + key);
            } else {
              closeTo(result[key], expected[key], label + ' ' + key,
                key === 'cutAngle' || key === 'aimOffset' ? 1e-6 : 1e-9);
            }
          }
          // The ball touches the cushion at exactly one radius, on the banked rail.
          closeTo(Math.hypot(result.bounceX - result.contactX, result.bounceY - result.contactY),
            result.ballRadius, label + ' contact separation');
          // The angle off the normal is the same coming in and going out.
          closeTo(result.outgoingDeg, result.incidenceDeg, label + ' reflection law', 1e-9);
          closeTo(result.turnDeg, 180 - 2 * result.incidenceDeg, label + ' turn', 1e-9);
          // The bounce sits on the straight line from the object ball to the mirrored pocket.
          const mirrorX = result.mirrorX, mirrorY = result.mirrorY;
          const lineA = [mirrorX - result.objX, mirrorY - result.objY];
          const lineB = [result.bounceX - result.objX, result.bounceY - result.objY];
          closeTo(lineA[0] * lineB[1] - lineA[1] * lineB[0], 0, label + ' mirror collinear', 1e-9);
          // Reflecting the rebound about the normal recovers the incoming direction.
          const nx = C.RAILS[rail].nx, ny = C.RAILS[rail].ny;
          const inX = (result.bounceX - result.objX) / result.objectToRail;
          const inY = (result.bounceY - result.objY) / result.objectToRail;
          const outX = (result.pocketX - result.bounceX) / result.railToPocket;
          const outY = (result.pocketY - result.bounceY) / result.railToPocket;
          const dotOut = outX * nx + outY * ny;
          closeTo(inX, outX - 2 * dotOut * nx, label + ' reflected x', 1e-9);
          closeTo(inY, outY - 2 * dotOut * ny, label + ' reflected y', 1e-9);
          closeTo(result.objectTravel, result.objectToRail + result.railToPocket, label + ' travel sum');
          assert.ok(result.diamondNumber > 0 && result.diamondNumber < 8, label + ' diamond range');
          assert.ok(result.incidenceDeg >= 0 && result.incidenceDeg <= 90, label + ' incidence range');
          checked += 1;
        }
      }
    }
  }
}

// Inches and centimetres describe the same shot.
const inches = run(base);
const centimetres = run({
  table: '9', rail: 'bottom', pocket: 'tr', unit: 'cm',
  cueX: String(60 * 2.54), cueY: String(40 * 2.54), objX: String(70 * 2.54), objY: String(25 * 2.54),
});
closeTo(centimetres.cutAngle, inches.cutAngle, 'unit cut agreement');
closeTo(centimetres.incidenceDeg, inches.incidenceDeg, 'unit incidence agreement');
closeTo(centimetres.bounceX, inches.bounceX * 2.54, 'unit bounce agreement', 1e-9);
closeTo(centimetres.objectToRail, inches.objectToRail * 2.54, 'unit rail distance agreement', 1e-9);
closeTo(centimetres.diamondNumber, inches.diamondNumber, 'diamond is scale free', 1e-9);

// Catalog cases ship with the page and must agree with the core.
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const entry = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(entry, 'catalog entry missing');
assert.equal(entry.category, 'Sports & Outdoors');
assert.equal(entry.subcategory, 'Estimation & calculation');
assert.equal(entry.risk, 'low');
assert.equal(entry.maturity, 'draft');
assert.equal(entry.listed, true);
assert.ok(entry.testCases.length >= 12, 'expected at least twelve catalog cases');
const kinds = new Set(entry.testCases.map((testCase) => testCase.kind));
for (const kind of ['golden', 'boundary', 'validation']) assert.ok(kinds.has(kind), 'missing ' + kind + ' case');
for (const testCase of entry.testCases) {
  if (testCase.kind === 'validation') {
    assert.equal(failure(testCase.input), testCase.expectedError, testCase.name);
  } else {
    const result = run(testCase.input);
    for (const [key, value] of Object.entries(testCase.expected)) {
      if (typeof value === 'boolean') {
        assert.equal(result[key], value, testCase.name + ' ' + key);
      } else {
        closeTo(result[key], value, testCase.name + ' ' + key, 1e-6);
      }
    }
  }
}

// The page stays self-contained and offline.
assert.ok(!/fetch\(|XMLHttpRequest|localStorage|sessionStorage|indexedDB/.test(html), 'page must not use the network or storage');
assert.ok(!/<script[^>]+src="https?:/i.test(html), 'page must not load remote scripts');
assert.ok(!/<link[^>]+href="https?:/i.test(html), 'page must not load remote styles');
assert.ok(html.includes('<form id="bank-form"'), 'page form missing');
assert.ok(html.includes('aria-live="polite"'), 'result region must be announced');
assert.ok(html.includes('role="alert"'), 'error region must be announced');
for (const id of ['table', 'pocket', 'rail', 'unit', 'cueX', 'cueY', 'objX', 'objY', 'err', 'out', 'warn']) {
  assert.ok(html.includes('id="' + id + '"'), 'control ' + id + ' missing');
}
for (const id of ['bankIn', 'bankOut', 'aimLine', 'ghostBall', 'objectBall', 'cueBall', 'contactDot']) {
  assert.ok(html.includes('id="' + id + '"'), 'diagram node ' + id + ' missing');
}
assert.ok(!/\son[a-z]+\s*=/i.test(html), 'page must not use inline event handlers');
assert.ok(html.includes('Math.floor(high * 100) / 100'), 'clamping must round inward so a clamped field stays valid');

console.log('billiards bank shot calculator: ' + entry.testCases.length
  + ' catalog cases, ' + checked + ' grid rows and invariants passed');
