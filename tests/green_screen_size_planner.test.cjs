/* Green screen size and distance planner: pin the sensor table and the
   similar-triangle model against an independent derivation, replay the catalog
   cases, and check the page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'green-screen-size-planner';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const start = html.indexOf('/* green-screen-core:start */');
const end = html.indexOf('/* green-screen-core:end */');
assert.ok(start > -1 && end > start, 'core markers missing');
const coreText = html.slice(start, html.indexOf('*/', end) + 2);
vm.runInThisContext(coreText + '\n;globalThis.__greenCore = GreenScreenCore;');
const G = globalThis.__greenCore;

// ---- Independent reference: the active sensor dimensions as published in the
// cited table of sensor formats and sizes, transcribed separately here.
const REF_SENSORS = {
  'full-frame': { name: '35 mm full frame', width: 36, height: 24 },
  super35: { name: 'Super 35, 4-perf', width: 24.89, height: 18.66 },
  alexa: { name: 'ARRI ALEV III / RED HELIUM S35 (17:9)', width: 29.9, height: 15.77 },
  'red-6k': { name: 'RED DRAGON 6K S35', width: 30.7, height: 15.8 },
  'ursa-4.6k': { name: 'URSA Mini 4.6K (16:9)', width: 25.34, height: 14.25 },
  mft: { name: 'Micro Four Thirds', width: 17.3, height: 13 },
  'one-inch': { name: '1-inch', width: 13.2, height: 8.8 },
  custom: { name: 'Custom', width: 36, height: 24 }
};
const STANDOFFS = [0.5, 1, 1.5, 2, 2.5, 3, 4, 5];

const DEFAULTS = {
  sensor: 'full-frame', orientation: 'landscape', width: '36', height: '24',
  focal: '50', fill: '75', subjectHeight: '0.9', subjectWidth: '0.55', gap: '1.5'
};
const input = (over) => Object.assign({}, DEFAULTS, over || {});
const run = (over) => G.plan(input(over));
const failure = (over) => {
  try { run(over); return null; } catch (error) { return error.message; }
};
const near = (actual, expected, label, tolerance) => {
  const slack = (tolerance || 1e-9) * Math.abs(expected) + 1e-12;
  assert.ok(Math.abs(actual - expected) <= slack, `${label}: ${actual} != ${expected}`);
};

// ---- The shipped table is the reference transcription.
assert.equal(G.SENSORS.length, Object.keys(REF_SENSORS).length, 'sensor count');
for (const [id, ref] of Object.entries(REF_SENSORS)) {
  const sensor = G.SENSORS.find((item) => item.id === id);
  assert.ok(sensor, `missing ${id}`);
  assert.equal(sensor.name, ref.name, `${id} name`);
  near(sensor.width, ref.width, `${id} width`);
  near(sensor.height, ref.height, `${id} height`);
}
assert.equal(new Set(G.SENSORS.map((sensor) => sensor.id)).size, G.SENSORS.length, 'unique sensor ids');
assert.deepEqual(G.STANDOFFS, STANDOFFS, 'standoff list');

// ---- Independent formatting, so the display strings are not taken on trust.
const round = (value, places) => Math.round(value * Math.pow(10, places)) / Math.pow(10, places);
const lengthText = (metres) => metres < 1
  ? `${round(metres * 100, 0)} cm`
  : `${round(metres, 2).toFixed(2)} m`;
const sizeText = (w, h) => (w < 1 && h < 1)
  ? `${round(w * 100, 0)} cm \u00d7 ${round(h * 100, 0)} cm`
  : `${round(w, 2).toFixed(2)} m \u00d7 ${round(h, 2).toFixed(2)} m`;
const percentText = (fraction) => `${round(fraction * 100, 0)} %`;
assert.equal(G.formatLength(2.5), '2.50 m');
assert.equal(G.formatLength(0.9), '90 cm');

// ---- Similar triangles: the frame at any distance is the sensor extent times
// the distance over the focal length, and the subject height fills the frame
// height by construction.
const sensors = G.SENSORS.filter((sensor) => sensor.id !== 'custom');
const focals = [8, 18, 25, 35, 50, 85, 135];
const fills = [25, 50, 75, 100];
const gaps = [0, 0.5, 1.5, 3, 10];
let checked = 0;
for (const sensor of sensors) {
  for (const orientation of ['landscape', 'portrait']) {
    const sensorWidth = orientation === 'portrait' ? sensor.height : sensor.width;
    const sensorHeight = orientation === 'portrait' ? sensor.width : sensor.height;
    for (const focal of focals) {
      for (const fill of fills) {
        for (const gap of gaps) {
          const subjectHeight = 0.6 + (focal % 10) / 10;
          const subjectWidth = subjectHeight * 0.6;
          const result = run({
            sensor: sensor.id, orientation, focal: String(focal), fill: String(fill),
            subjectHeight: String(subjectHeight), subjectWidth: String(subjectWidth),
            gap: String(gap)
          });
          const distance = focal * subjectHeight / ((fill / 100) * sensorHeight);
          near(result.distance, distance, `${sensor.id} distance`);
          near(result.screenDistance, distance + gap, `${sensor.id} screen distance`);
          near(result.frameWidth, sensorWidth * distance / focal, `${sensor.id} frame width`);
          near(result.frameHeight, sensorHeight * distance / focal, `${sensor.id} frame height`);
          near(result.frameHeight, subjectHeight / (fill / 100), `${sensor.id} frame fill`);
          near(result.screenWidth, sensorWidth * (distance + gap) / focal, `${sensor.id} screen width`);
          near(result.screenHeight, sensorHeight * (distance + gap) / focal, `${sensor.id} screen height`);
          near(result.screenWidth, result.frameWidth * (distance + gap) / distance, `${sensor.id} screen ratio`);
          near(result.horizontalAngle, 2 * Math.atan(sensorWidth / (2 * focal)) * 180 / Math.PI,
            `${sensor.id} angle`);
          near(result.widthFraction, subjectWidth / (sensorWidth * distance / focal),
            `${sensor.id} width fraction`);
          assert.equal(result.screenText, sizeText(result.screenWidth, result.screenHeight), `${sensor.id} size text`);
          assert.equal(result.frameText, sizeText(result.frameWidth, result.frameHeight), `${sensor.id} frame text`);
          assert.equal(result.distanceText, lengthText(distance), `${sensor.id} distance text`);
          assert.equal(result.angleText, `${round(result.horizontalAngle, 1).toFixed(1)}\u00b0`, `${sensor.id} angle text`);
          assert.equal(result.widthFractionText, percentText(result.widthFraction), `${sensor.id} fraction text`);
          assert.equal(result.areaText, `${round(result.screenWidth * result.screenHeight, 2).toFixed(2)} m\u00b2`,
            `${sensor.id} area text`);
          assert.equal(result.standoffs.length, STANDOFFS.length, `${sensor.id} standoff rows`);
          result.standoffs.forEach((entry, index) => {
            const standoff = STANDOFFS[index];
            assert.equal(entry.gap, standoff, `${sensor.id} standoff value`);
            near(entry.width, sensorWidth * (distance + standoff) / focal, `${sensor.id} standoff width`);
            near(entry.height, sensorHeight * (distance + standoff) / focal, `${sensor.id} standoff height`);
            assert.equal(entry.text, sizeText(entry.width, entry.height), `${sensor.id} standoff text`);
            assert.equal(entry.area.toFixed(2), (entry.width * entry.height).toFixed(2), `${sensor.id} standoff area`);
          });
          const expectedWarningWidth = subjectWidth > result.frameWidth;
          const expectedWarningDistance = distance > G.MAX_CAMERA_DISTANCE;
          if (expectedWarningWidth) {
            assert.ok(result.warning && result.warning.includes('cropped'), `${sensor.id} crop warning`);
          } else if (expectedWarningDistance) {
            assert.ok(result.warning && result.warning.includes('away'), `${sensor.id} distance warning`);
          } else {
            assert.equal(result.warning, null, `${sensor.id} no warning`);
          }
          checked += 1;
        }
      }
    }
  }
}
assert.ok(checked >= 1400, `swept ${checked} set-ups`);

// ---- Portrait mode really swaps the sensor extents, so the frame turns tall.
const landscape = run({});
const portrait = run({ orientation: 'portrait' });
near(landscape.frameWidth / landscape.frameHeight, 36 / 24, 'landscape frame ratio');
near(portrait.frameWidth / portrait.frameHeight, 24 / 36, 'portrait frame ratio');
assert.equal(portrait.screenText, '1.52 m \u00d7 2.28 m');
assert.equal(portrait.frameText, '0.80 m \u00d7 1.20 m');

// ---- Anchors on the default and a full-body shot.
const waistUp = run({});
assert.equal(waistUp.distanceText, '2.50 m');
assert.equal(waistUp.screenText, '2.88 m \u00d7 1.92 m');
assert.equal(waistUp.frameText, '1.80 m \u00d7 1.20 m');
assert.equal(waistUp.areaText, '5.53 m\u00b2');
assert.equal(waistUp.angleText, '39.6\u00b0');
assert.equal(waistUp.widthFractionText, '31 %');
assert.equal(waistUp.verdict,
  'A 2.88 m \u00d7 1.92 m backdrop covers the frame with the screen 1.50 m behind the subject.');

const fullBody = run({ focal: '35', fill: '80', subjectHeight: '1.75', subjectWidth: '0.5' });
near(fullBody.distance, 35 * 1.75 / (0.8 * 24), 'full body distance');
assert.equal(fullBody.distanceText, '3.19 m');
assert.equal(fullBody.screenText, '4.82 m \u00d7 3.22 m');
assert.equal(fullBody.areaText, '15.51 m\u00b2');
assert.equal(fullBody.widthFractionText, '15 %');

// ---- A comma works as the decimal separator in every field.
const comma = run({ focal: '50,5', fill: '66,7', subjectHeight: '0,95', gap: '1,25' });
const commaDistance = 50.5 * 0.95 / (0.667 * 24);
near(comma.distance, commaDistance, 'comma distance');
assert.equal(comma.distanceText, lengthText(commaDistance));

// ---- A custom sensor reads its own pair.
const custom = run({ sensor: 'custom', width: '50', height: '25', focal: '100', fill: '100',
  subjectHeight: '1', subjectWidth: '0.5', gap: '5' });
near(custom.distance, 100 * 1 / (1 * 25), 'custom distance');
assert.equal(custom.screenText, '4.50 m \u00d7 2.25 m');
assert.equal(custom.angleText, '28.1\u00b0');
// A preset must ignore the custom boxes entirely.
const presetIgnoresBoxes = run({ sensor: 'mft', width: '3', height: '100' });
near(presetIgnoresBoxes.distance, 50 * 0.9 / (0.75 * 13), 'preset ignores custom boxes');

// ---- Warnings, not refusals, for a cropped subject and an absurd framing.
const cropped = run({ focal: '8', fill: '100', subjectHeight: '0.2', subjectWidth: '3', gap: '1' });
assert.equal(cropped.widthFraction, 10);
assert.equal(cropped.widthFractionText, '1000 %');
assert.equal(cropped.warning,
  'The subject is 1000 % of the frame width, so the sides are cropped; the backdrop still has to cover the whole frame.');

const distant = run({ sensor: 'one-inch', focal: '500', fill: '10', subjectHeight: '3',
  subjectWidth: '0.6', gap: '2' });
assert.ok(distant.distance > 1700);
assert.equal(distant.warning,
  'This framing puts the camera 1704.55 m away; check the focal length and the sensor size.');

// ---- Refusals.
assert.equal(failure({ focal: '' }), 'Enter the lens focal length in millimetres.');
assert.equal(failure({ focal: '   ' }), 'Enter the lens focal length in millimetres.');
assert.equal(failure({ focal: 'wide' }), 'Enter the focal length as a number of millimetres.');
assert.equal(failure({ focal: '3' }), 'Enter a focal length between 4 and 500 mm.');
assert.equal(failure({ focal: '501' }), 'Enter a focal length between 4 and 500 mm.');
assert.equal(failure({ fill: '9' }), 'Enter a frame fill between 10 and 100 %.');
assert.equal(failure({ fill: '101' }), 'Enter a frame fill between 10 and 100 %.');
assert.equal(failure({ fill: 'most' }), 'Enter the frame fill as a percentage.');
assert.equal(failure({ subjectHeight: '0.1' }), 'Enter a subject height between 0.2 and 3 m.');
assert.equal(failure({ subjectHeight: '' }), 'Enter the subject height in metres.');
assert.equal(failure({ subjectWidth: '3.5' }), 'Enter a subject width between 0.1 and 3 m.');
assert.equal(failure({ gap: '21' }), 'Enter a subject-to-screen distance between 0 and 20 m.');
assert.equal(failure({ sensor: 'medium-format' }), 'Choose a camera sensor from the list.');
assert.equal(failure({ orientation: 'square' }), 'Choose whether the camera is held in landscape or portrait.');
assert.equal(failure({ sensor: 'custom', width: '' }), 'Enter the sensor width in millimetres.');
assert.equal(failure({ sensor: 'custom', width: '2' }), 'Enter a sensor width between 3 and 100 mm.');
assert.equal(failure({ sensor: 'custom', height: '101' }), 'Enter a sensor height between 3 and 100 mm.');
assert.equal(failure({ sensor: 'custom', height: 'abc' }), 'Enter the sensor height as a number of millimetres.');

// ---- Catalog: one public low-risk record, aliases that collide with nothing.
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record');
assert.equal(record.name, 'Green Screen Size & Distance Planner');
assert.equal(record.category, 'Video');
assert.equal(record.subcategory, 'Planning');
assert.equal(record.listed, true);
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.equal(record.reviewedAt, null);
assert.ok(Array.isArray(record.sources) && record.sources.length > 0, 'sources');
for (const source of record.sources) assert.match(source.url, /^https:\/\//);
assert.ok(record.testCases.length >= 20, 'twenty documented cases');
assert.equal(catalog.tools.filter((tool) => tool.slug === slug).length, 1, 'slug unique');

const aliases = record.aliases.map((alias) => alias.toLowerCase());
assert.equal(new Set(record.aliases).size, record.aliases.length, 'alias strings unique on the record');
assert.equal(new Set(aliases).size, 3, 'three searchable alias phrases');
for (const tool of catalog.tools) {
  if (tool.slug === slug) continue;
  assert.notEqual(tool.name.toLowerCase(), record.name.toLowerCase(), `name clash with ${tool.slug}`);
  const otherAliases = (tool.aliases || []).map((alias) => alias.toLowerCase());
  for (const alias of aliases) {
    assert.ok(!otherAliases.includes(alias), `alias ${alias} clashes with ${tool.slug}`);
    assert.notEqual(tool.name.toLowerCase(), alias, `alias ${alias} repeats ${tool.slug}'s name`);
  }
  assert.ok(!(tool.tags || []).includes('green-screen'), `tag clash with ${tool.slug}`);
}

for (const testCase of record.testCases) {
  if (testCase.expectedError) {
    assert.equal(failure(testCase.input), testCase.expectedError, testCase.name);
    continue;
  }
  const result = run(testCase.input);
  for (const [key, expected] of Object.entries(testCase.expected)) {
    if (typeof expected === 'number') {
      near(result[key], expected, `${testCase.name}: ${key}`, 1e-6);
    } else {
      assert.equal(result[key], expected, `${testCase.name}: ${key}`);
    }
  }
}

// ---- Page contract: shared assets, labelled controls, explicit button types,
// no network references and no markup sinks.
assert.equal((html.match(/<h1\b/g) || []).length, 1, 'one page heading');
assert.ok(html.includes('/assets/style.css'), 'shared stylesheet');
assert.ok(html.includes('/assets/app.js'), 'shared shell');
assert.ok(html.includes('<div id="site-header"></div>'), 'shared header mount');
assert.ok(!/https?:\/\//.test(html), 'no network references on the page');
assert.ok(!/innerHTML|outerHTML|document\.write/.test(html), 'no markup sinks');
for (const id of ['in-sensor', 'in-orientation', 'in-width', 'in-height', 'in-focal', 'in-fill',
  'in-subject-height', 'in-subject-width', 'in-gap', 'out', 'err', 'standoffs', 'custom-fields']) {
  assert.ok(html.includes(`id="${id}"`), `control ${id}`);
}
for (const match of html.match(/<(?:input|select)\b[^>]*>/g) || []) {
  const id = (match.match(/id="([^"]+)"/) || [])[1];
  assert.ok(id && html.includes(`for="${id}"`), `label for ${id}`);
}
for (const match of html.match(/<button\b[^>]*>/g) || []) {
  assert.ok(/type="(?:button|submit|reset)"/.test(match), `button type: ${match}`);
}
assert.ok(html.includes('els.customFields.hidden = !custom'), 'the custom sensor boxes follow the sensor select');
assert.ok(html.includes('[els.orientation, els.width, els.height, els.focal, els.fill,'),
  'every control re-plans as it changes');
assert.ok(/id="in-focal"[^>]*inputmode="decimal"/.test(html), 'numeric keyboard on mobile');

console.log(slug + ': sensor table, ' + checked + ' swept set-ups, standoff table, portrait swap, ' +
  'warnings, refusals, catalog cases and page contract OK');
