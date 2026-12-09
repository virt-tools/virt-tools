/* Regression checks for the Slow-Motion Shoot Planner: the catalog cases, an
   independently arranged off-speed oracle over the accepted domain, the
   refusal edges and the page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'slow-motion-shoot-planner';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* slow-motion-core:start */';
const endMarker = '/* slow-motion-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const coreSource = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\.|localStorage|sessionStorage|fetch\(|XMLHttpRequest/.test(coreSource),
  'the core stays free of DOM, storage and network access');
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(coreSource + '\nmodule.exports = SlowMotionPlanner;', sandbox);
const C = sandbox.module.exports;

const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record missing');
assert.equal(record.name, 'Slow-Motion Shoot Planner');
assert.equal(record.category, 'Video');
assert.equal(record.subcategory, 'Planning');
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.equal(record.reviewedAt, null);
assert.equal(record.listed, true);
for (const tag of ['video', 'planning', 'slow-motion', 'off-speed', 'overcrank', 'frame-rate',
  'shutter-angle', 'high-speed']) {
  assert.ok(record.tags.includes(tag), `tag ${tag}`);
}
assert.ok(record.aliases.length >= 6, 'aliases cover the search spellings');
assert.ok(record.method.length > 1200, 'method records the arithmetic');
assert.ok(typeof record.guidance === 'string' && record.guidance.length > 60 && record.guidance.length < 500,
  'guidance states the limits and stays a banner');
assert.equal(record.sources.length, 2, 'two sources');
for (const source of record.sources) {
  assert.match(source.url, /^https:\/\//, 'every source has an https URL');
  assert.match(source.title, /Wikipedia/, 'the source names the reference');
}
assert.match(record.sources[0].title, /Slow motion/, 'the first source documents overcranking');
assert.match(record.sources[1].title, /Rotary disc shutter/, 'the second source documents shutter angle');

assert.equal(catalog.tools.length, 2851, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2590, 'public tools');
assert.equal(
  catalog.tools.filter((tool) => tool.category === 'Video').length,
  70,
  'Video count'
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
    C.plan(input);
  } catch (error) {
    return error.message;
  }
  return null;
};

const numericKeys = ['frames', 'timelineSeconds', 'slowdown', 'playbackPct', 'actionPerSecond',
  'exposureSeconds', 'exposureDenominator', 'frameIntervalMs', 'openPct'];
const flagKeys = ['realtime', 'undercrank', 'fullShutter'];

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
  const result = C.plan(testCase.input);
  for (const key of numericKeys) {
    close(result[key], testCase.expected[key], `${testCase.name}: ${key}`, 1e-6);
  }
  for (const key of flagKeys) {
    assert.equal(result[key], testCase.expected[key], `${testCase.name}: ${key}`);
  }
  assert.equal(result.frames, Math.round(result.capturedSeconds * result.record), `${testCase.name}: captured time matches the whole frames`);
  assert.equal(result.ladder.length, 5, `${testCase.name}: five ladder rungs`);
}
assert.equal(kinds.golden, 8, 'eight golden cases');
assert.equal(kinds.boundary, 6, 'six boundary cases');
assert.equal(kinds.validation, 11, 'eleven validation cases');
assert.equal(record.testCases.length, 25, 'twenty-five catalog cases');

// ---- Independent oracle. The playback stretch is assembled from the real time
//      that one timeline second shows (playback / record), and the recorded
//      duration is rebuilt from the frame count instead of the action time, so
//      a slip in either direction shows up as a mismatch.
function oracle(input) {
  const recordFps = Number(input.record);
  const playbackFps = Number(input.playback);
  const action = Number(input.action);
  const angle = Number(input.angle);
  const frames = Math.floor(action * recordFps + 0.5);
  const realPerTimelineSecond = playbackFps / recordFps;
  const timelineFromFrames = frames * (1 / playbackFps);
  const timelineFromAction = action / realPerTimelineSecond;
  const frameInterval = 1 / recordFps;
  const exposure = frameInterval * (angle / 360);
  return {
    frames,
    timelineSeconds: timelineFromFrames,
    timelineFromAction,
    slowdown: 1 / realPerTimelineSecond,
    playbackPct: realPerTimelineSecond * 100,
    actionPerSecond: realPerTimelineSecond,
    exposureSeconds: exposure,
    exposureDenominator: 1 / exposure,
    frameIntervalMs: frameInterval * 1000,
    openPct: exposure / frameInterval * 100
  };
}

let plans = 0;
let considered = 0;
const recordRates = [1, 12, 24, 25, 48, 50, 60, 96, 100, 120, 240, 480, 1000, 2000];
const playbackRates = [1, 23.976, 24, 25, 29.97, 30, 50, 59.94, 60, 240];
const actions = [0.6, 1, 2.5, 12, 120, 3600];
const angles = [1, 45, 90, 144, 172.8, 180, 270, 360];
for (const recordFps of recordRates) {
  for (const playbackFps of playbackRates) {
    const action = actions[considered % actions.length];
    const angle = angles[considered % angles.length];
    considered += 1;
    const input = {
      record: String(recordFps),
      playback: String(playbackFps),
      action: String(action),
      angle: String(angle)
    };
    const result = C.plan(input);
    const expected = oracle(input);
    for (const key of ['frames', 'timelineSeconds', 'slowdown', 'playbackPct', 'actionPerSecond',
      'exposureSeconds', 'exposureDenominator', 'frameIntervalMs', 'openPct']) {
      close(result[key], expected[key], `sweep ${plans} ${key}`, 1e-9);
    }
    // The frame count must divide into the timeline length at the playback rate.
    close(result.timelineSeconds * playbackFps, result.frames, `sweep ${plans}: frames per timeline`, 1e-9);
    // Unrounded, the clip is the real action time stretched by the slow-down factor.
    assert.ok(Math.abs(result.timelineSeconds - expected.timelineFromAction) <= 1 / playbackFps + 1e-9,
      `sweep ${plans}: timeline within one playback frame of the stretched action`);
    // The exposure can never exceed the frame interval, and the flags must agree with the ratio.
    assert.ok(result.exposureSeconds <= 1 / recordFps + 1e-12, `sweep ${plans}: exposure inside the frame`);
    assert.equal(result.realtime, Math.abs(result.slowdown - 1) < 1e-9, `sweep ${plans}: realtime flag`);
    assert.equal(result.undercrank, result.slowdown < 1 - 1e-9, `sweep ${plans}: undercrank flag`);
    assert.equal(result.fullShutter, angle >= 359.5, `sweep ${plans}: full shutter flag`);
    for (let index = 0; index < result.ladder.length; index += 1) {
      close(result.ladder[index].fps, result.ladder[index].factor * playbackFps, `sweep ${plans}: ladder`, 1e-12);
    }
    plans += 1;
  }
}
assert.ok(plans >= 120, `sweep coverage (${plans} of ${considered} combinations)`);

// ---- Refusals beyond the catalog cases. ----
const extra = [
  [{ record: '1e-3' }, 'Record frame rate must be from 1 to 2000 fps.'],
  [{ playback: '240.5' }, 'Playback frame rate must be from 1 to 240 fps.'],
  [{ action: '-2' }, 'Action duration must be from 0.01 to 3600 seconds.'],
  [{ angle: '-1' }, 'Shutter angle must be from 1 to 360 degrees.'],
  [{ record: '12'.repeat(13) }, 'Record frame rate is too long.'],
  [{ playback: 'NaN' }, 'Playback frame rate must be a number.'],
  [{ angle: '' }, 'Shutter angle is required.'],
  [{ record: '   ' }, 'Record frame rate is required.'],
  [{ record: '1', playback: '1', action: '0.4' }, 'The action is too short to record a whole frame at this rate.']
];
for (const [input, message] of extra) {
  const full = Object.assign({ record: '120', playback: '24', action: '2', angle: '180' }, input);
  assert.equal(failure(full), message, `extra refusal: ${JSON.stringify(input)}`);
}

// ---- Page contract. ----
for (const id of ['record', 'playback', 'action', 'angle', 'slowmo-form', 'go']) {
  assert.ok(html.includes(`id="${id}"`), `field ${id}`);
}
assert.match(html, /aria-live="polite"/, 'the result region announces changes');
assert.match(html, /role="alert"/, 'the error region is announced');
assert.match(html, /<label for="record">Record frame rate<\/label>/, 'the record field is labelled');
assert.ok(!/https?:\/\//.test(html.slice(html.indexOf('<body>'))), 'the page body has no external URLs');
assert.ok(html.includes('overcranking'), 'the page note names the method');
assert.ok(html.includes('1&ndash;2000'), 'the page note states the record-rate limit');
assert.ok(!/src="\/assets\/(?!app|theme-init)/.test(html), 'the page loads only the shared scripts');
assert.ok(html.includes('<div id="site-header"></div>'), 'the shared header mount is present');

console.log(`${slug}: ${record.testCases.length} catalog cases, ${plans} sweep plans, refusals and page contract ok`);
