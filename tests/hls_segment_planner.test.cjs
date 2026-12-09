/* Regression checks for the HLS Segment Planner: the catalog cases, the
   whole-GOP segment grid, the target-duration rule, the window, refusals and
   the page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'hls-segment-planner';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* hls-segment-core:start */';
const endMarker = '/* hls-segment-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const coreSource = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\.|localStorage|sessionStorage|fetch\(|XMLHttpRequest/.test(coreSource),
  'the core stays free of DOM, storage and network access');
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(coreSource + '\nmodule.exports = HlsSegmentCore;', sandbox);
const C = sandbox.module.exports;

const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record missing');
assert.equal(record.name, 'HLS Segment Planner');
assert.equal(record.category, 'Video');
assert.equal(record.subcategory, 'Estimation & calculation');
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.equal(record.reviewedAt, null);
assert.equal(record.listed, true);
for (const tag of ['video', 'hls', 'streaming', 'playlist', 'segment', 'target-duration', 'keyframe']) {
  assert.ok(record.tags.includes(tag), `tag ${tag}`);
}
assert.ok(record.aliases.length >= 12, 'aliases cover the search spellings');
assert.ok(record.method.length > 900, 'method records the arithmetic');
assert.equal(record.sources.length, 2, 'two sources');
for (const source of record.sources) {
  assert.match(source.url, /^https:\/\//, 'every source has an https URL');
  assert.ok(source.title.length > 60, 'the source titles describe what they support');
}
assert.match(record.sources[0].url, /rfc8216\.txt$/, 'the first source is RFC 8216');
assert.match(record.sources[1].url, /hls-authoring-specification/, 'the second source is the Apple authoring spec');

assert.equal(catalog.tools.length, 2847, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2586, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Video').length, 70, 'Video count');

// The slug, name and aliases must not be shared with another record.
for (const tool of catalog.tools) {
  if (tool.slug === slug) continue;
  const others = [tool.slug, tool.name, ...(tool.aliases || [])].map((value) => value.toLowerCase());
  for (const value of [record.slug, record.name, ...record.aliases]) {
    assert.ok(!others.includes(value.toLowerCase()), `"${value}" collides with ${tool.slug}`);
  }
}

const build = (overrides = {}) => C.calculate({
  runtime: '1:00:00', frameRate: '25', segmentLength: '6', keyframeInterval: '2', window: '6', ...overrides,
});
const failure = (overrides) => {
  try {
    build(overrides);
  } catch (error) {
    return error.message;
  }
  return null;
};

const base = build();
assert.equal(base.totalFrames, 90000);
assert.equal(base.gopFrames, 50);
assert.equal(base.gopsPerSegment, 3);
assert.equal(base.segmentFrames, 150);
assert.equal(base.segmentSeconds, 6);
assert.equal(base.segments, 600);
assert.equal(base.lastFrames, 150);
assert.equal(base.targetDuration, 6);
assert.equal(base.driftMs, 0);
assert.equal(base.windowSegments, 6);
assert.equal(base.windowSeconds, 36);
assert.equal(base.shortRuntime, false);
assert.equal(base.longKeyframe, false);

const cases = { golden: 0, boundary: 0, validation: 0 };
for (const testCase of record.testCases) {
  cases[testCase.kind] += 1;
  if (testCase.kind === 'validation') {
    assert.equal(failure(testCase.input), testCase.expectedError, `${testCase.name}: refusal text`);
    continue;
  }
  const result = C.calculate(testCase.input);
  for (const [key, expected] of Object.entries(testCase.expected)) {
    const actual = result[key];
    if (expected === null) {
      assert.equal(actual, null, `${testCase.name}: ${key}`);
    } else if (typeof expected === 'number') {
      assert.ok(Math.abs(actual - expected) <= 1e-9 * Math.max(1, Math.abs(expected)),
        `${testCase.name}: ${key} expected ${expected}, got ${actual}`);
    } else {
      assert.equal(actual, expected, `${testCase.name}: ${key}`);
    }
  }
}
assert.equal(cases.golden, 9, 'nine golden cases');
assert.equal(cases.boundary, 7, 'seven boundary cases');
assert.equal(cases.validation, 15, 'fifteen validation cases');
assert.equal(record.testCases.length, 31, 'thirty-one catalog cases');

// ---- 23.976 fps: whole-frame segment overshoots six seconds, so the integer target is seven.
const ntsc = build({ frameRate: '23.976' });
assert.equal(ntsc.gopFrames, 48);
assert.equal(ntsc.segmentFrames, 144);
assert.ok(Math.abs(ntsc.segmentSeconds - 144 / 23.976) < 1e-12);
assert.equal(ntsc.targetDuration, 7);
assert.equal(ntsc.driftMs, 6);
assert.equal(ntsc.segments, 600);
assert.equal(ntsc.lastFrames, 58);

// ---- A tie takes the shorter GOP count, and a keyframe interval longer than the segment wins.
assert.equal(build({ segmentLength: '5' }).segmentFrames, 100);
assert.equal(build({ segmentLength: '5' }).driftMs, -1000);
assert.equal(build({ segmentLength: '6', keyframeInterval: '10', frameRate: '25' }).segmentFrames, 250);
assert.equal(build({ segmentLength: '6', keyframeInterval: '10', frameRate: '25' }).longKeyframe, true);

// ---- Identities across frame rates, segment lengths, keyframe intervals and runtimes.
const rates = ['23.976', '24', '25', '29.97', '30', '48', '50', '59.94', '60', '12.5'];
const runtimes = ['0.04', '0:02', '0:10', '1:00', '7:13.5', '2:00:00'];
let sweeps = 0;
for (const frameRate of rates) {
  for (const segmentLength of ['0.5', '2', '4', '6', '10', '15']) {
    for (const keyframeInterval of ['0.5', '1', '2', '6']) {
      for (const runtime of runtimes) {
        const result = build({ frameRate, segmentLength, keyframeInterval, runtime, window: '8' });
        assert.ok(result.totalFrames >= 1, 'at least one frame');
        assert.ok(result.gopFrames >= 1, 'a GOP is at least one frame');
        assert.equal(result.segmentFrames % result.gopFrames, 0, 'a segment is whole GOPs');
        assert.equal(result.segmentFrames, result.gopsPerSegment * result.gopFrames, 'segment arithmetic');
        assert.ok(result.segments >= 1, 'at least one segment');
        assert.ok(result.lastFrames >= 1 && result.lastFrames <= result.segmentFrames, 'last segment inside the grid');
        assert.ok(result.segments * result.segmentFrames >= result.totalFrames, 'the grid covers the runtime');
        assert.ok((result.segments - 1) * result.segmentFrames < result.totalFrames, 'the grid does not overshoot by a segment');
        const longestSeconds = result.segments === 1 ? result.lastSeconds : result.segmentSeconds;
        assert.ok(result.targetDuration >= longestSeconds - 1e-9, 'target duration reaches the longest segment');
        assert.ok(result.targetDuration < longestSeconds + 1 + 1e-9, 'target duration is the next whole second');
        assert.ok(result.windowSegments <= result.window, 'the window never exceeds the request');
        assert.ok(result.windowSegments <= result.segments, 'the window never exceeds the playlist');
        assert.ok(result.windowSeconds > 0, 'the window has duration');
        if (!result.longKeyframe) {
          const halfGopMs = result.gopFrames * 1000 / result.frameRate / 2;
          assert.ok(Math.abs(result.driftMs) <= halfGopMs + 1.5, 'the segment length is the nearest whole GOP');
        } else {
          assert.ok(result.driftMs >= 0, 'a long keyframe interval only lengthens the segment');
        }
        assert.equal(result.shortRuntime, result.totalFrames < result.segmentFrames, 'short-runtime flag');
        assert.equal(result.longKeyframe, result.gopFrames * 1000000 > Number(segmentLength) * 1000 * result.frameRate * 1000,
          'long-keyframe flag');
        sweeps += 1;
      }
    }
  }
}
assert.equal(sweeps, 1440, 'sweep coverage');

// ---- A longer runtime never needs fewer segments.
let seed = 0x1a2b3c;
const random = () => {
  seed = (1664525 * seed + 1013904223) >>> 0;
  return seed / 0x100000000;
};
let previousSegments = 0;
for (let step = 0; step < 200; step += 1) {
  const seconds = Math.round((step + 1) * 37.7 * 1000) / 1000;
  const result = build({ runtime: String(seconds) });
  assert.ok(result.segments >= previousSegments, 'segment count is monotone in runtime');
  previousSegments = result.segments;
}
for (let i = 0; i < 200; i += 1) {
  const frameRate = String(1 + Math.floor(random() * 239));
  const segmentLength = String(Math.round((1 + random() * 19) * 10) / 10);
  const keyframeInterval = String(Math.round((0.5 + random() * 5) * 10) / 10);
  const runtime = String(Math.round((0.1 + random() * 3600) * 1000) / 1000);
  const result = build({ frameRate, segmentLength, keyframeInterval, runtime });
  assert.ok(result.segmentFrames % result.gopFrames === 0, 'random grid is whole GOPs');
  assert.ok(result.targetDuration >= (result.segments === 1 ? result.lastSeconds : result.segmentSeconds) - 1e-9,
    'random target reaches the longest segment');
}

// ---- Refusal edges and accepted spellings beyond the catalog cases.
const extra = [
  [{ runtime: ' 1:00 ' }, null],
  [{ runtime: '01:00' }, null],
  [{ runtime: '1:02:03.004' }, null],
  [{ runtime: '90' }, null],
  [{ runtime: '0:06.5' }, null],
  [{ runtime: '1:2' }, 'Enter the runtime as seconds, MM:SS or HH:MM:SS, with at most three decimals.'],
  [{ runtime: '1::2' }, 'Enter the runtime as seconds, MM:SS or HH:MM:SS, with at most three decimals.'],
  [{ runtime: '-6' }, 'Enter the runtime as seconds, MM:SS or HH:MM:SS, with at most three decimals.'],
  [{ frameRate: ' 25 ' }, null],
  [{ frameRate: '025' }, null],
  [{ frameRate: '60.000' }, null],
  [{ frameRate: '1e2' }, 'The frame rate must be a number from 1 to 240 fps, with at most three decimals.'],
  [{ segmentLength: '0.1' }, null],
  [{ segmentLength: '60' }, null],
  [{ segmentLength: '60.001' }, 'The segment length must be from 0.1 to 60 seconds, with at most three decimals.'],
  [{ keyframeInterval: '0.09' }, 'The keyframe interval must be from 0.1 to 60 seconds, with at most three decimals.'],
  [{ window: '001' }, null],
  [{ window: '0' }, 'The live window must be a whole number of segments from 1 to 100.'],
  [{ window: '' }, 'The live window is required.'],
];
for (const [input, message] of extra) {
  assert.equal(failure(input), message, `extra refusal: ${JSON.stringify(input)}`);
}
assert.equal(build({ runtime: '0:06.5' }).totalFrames, 163, 'a fractional clock runtime keeps its milliseconds');
assert.equal(build({ runtime: '90' }).totalFrames, 2250, 'plain seconds are accepted');
assert.equal(build({ frameRate: '025' }).frameRate, 25, 'leading zeros are read as a number');
assert.equal(build({ window: '001' }).window, 1, 'a zero-padded window is a number');
assert.equal(build({ window: '1' }).windowCovered, false, 'a one-segment window does not cover the playlist');

// ---- Page contract.
for (const id of ['in-runtime', 'in-fps', 'in-segment', 'in-keyframe', 'in-window', 'hls-form', 'out', 'err', 'fps-list']) {
  assert.ok(html.includes(`id="${id}"`), `field ${id}`);
}
for (const id of ['in-runtime', 'in-fps', 'in-segment', 'in-keyframe', 'in-window']) {
  assert.ok(html.includes(`<label class="f" for="${id}">`), `label for ${id}`);
}
for (const value of ['23.976', '24', '25', '29.97', '30', '48', '50', '59.94', '60']) {
  assert.ok(html.includes(`<option value="${value}">`), `frame rate option ${value}`);
}
assert.match(html, /aria-live="polite"/, 'the result region announces changes');
assert.match(html, /aria-atomic="true"/, 'the result region is announced as a whole');
assert.match(html, /role="alert"/, 'the error region is announced');
assert.match(html, /<div id="site-header"><\/div>/, 'the shared header mount is present');
assert.ok(!/https?:\/\//.test(html.slice(html.indexOf('<body>'))), 'the page body has no external URLs');
assert.ok(!/\.back\b/.test(html), 'the page adds no back link');
assert.ok(!/src="\/assets\/(?!app|theme-init)/.test(html), 'the page loads only the shared scripts');
assert.ok(html.includes('color:var(--on-accent,#fff)'), 'the primary button uses the theme on-accent token');
assert.ok(html.includes('EXT-X-TARGETDURATION'), 'the page names the target-duration tag');
assert.ok(html.includes('does not encode'), 'the page states what it does not do');

console.log(`${slug}: ${record.testCases.length} catalog cases, ${sweeps} identity grids, `
  + 'monotonicity and random sweeps, refusals and page contract ok');
