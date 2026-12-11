/* VFX pull and handle planner: inclusive cut ranges, head and tail handles,
   the exact refusal wording, catalog replay, an independent frame-number
   oracle and the page's offline contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'vfx-pull-handle-planner';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* vfx-core:start */';
const endMarker = '/* vfx-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(core), 'the core stays free of DOM access');
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = VfxCore;', sandbox);
const C = sandbox.module.exports;

const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const entry = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(entry, 'catalog record missing');
const plain = (value) => JSON.parse(JSON.stringify(value));
const run = (input) => plain(C.build(input));
const fail = (input) => {
  try { C.build(input); } catch (error) { return error.message; }
  return null;
};

// ---- Independent timecode arithmetic: whole-second arithmetic first, then the
// frame field, with no shared code with the page.
const NOMINAL = { '23.976': 24, '24': 24, '25': 25, '29.97': 30, '30': 30, '48': 48, '50': 50, '59.94': 60, '60': 60 };
function tcToFrame(text, nominal) {
  const [hh, mm, ss, ff] = text.split(':').map(Number);
  return ((hh * 3600 + mm * 60 + ss) * nominal) + ff;
}
function frameToTc(frame, nominal) {
  const pad = (value) => String(value).padStart(2, '0');
  const ff = frame % nominal;
  const seconds = (frame - ff) / nominal;
  return pad(Math.floor(seconds / 3600)) + ':' + pad(Math.floor(seconds / 60) % 60) + ':' + pad(seconds % 60) + ':' + pad(ff);
}
function round2(value) { return Math.round(Number((value * 100).toFixed(6))) / 100; }

// ---- Catalog replay: every stored case, with its published expectation.
let golden = 0, boundary = 0, validation = 0;
for (const testCase of entry.testCases) {
  if (testCase.kind === 'golden') golden += 1;
  else if (testCase.kind === 'boundary') boundary += 1;
  else validation += 1;
  if (testCase.expectedError) {
    assert.equal(fail(testCase.input), testCase.expectedError, testCase.name);
    continue;
  }
  const result = run(testCase.input);
  for (const [key, value] of Object.entries(testCase.expected)) {
    if (key === 'warningCount') assert.equal(result.warnings.length, value, testCase.name + ': ' + key);
    else assert.equal(result[key], value, testCase.name + ': ' + key);
  }
}
assert.equal(golden, 10, 'ten golden cases');
assert.equal(boundary, 8, 'eight boundary cases');
assert.equal(validation, 18, 'eighteen validation cases');
assert.equal(entry.testCases.length, 36, 'every catalog case replays');

// ---- The shipped default: 01:00:10:00 to 01:00:12:11 at 25 fps with 8 + 8.
const def = run(C.DEFAULTS);
assert.equal(def.cutFrames, 62);
assert.equal(def.handleFrames, 16);
assert.equal(def.pullFirst, 90242);
assert.equal(def.pullLast, 90319);
assert.equal(def.pullFrames, 78);
assert.equal(def.inTc, '01:00:10:00');
assert.equal(def.outTc, '01:00:12:11');
assert.equal(def.pullInTc, '01:00:09:17');
assert.equal(def.pullOutTc, '01:00:12:19');
assert.equal(def.cutSeconds, 2.48);
assert.equal(def.pullSeconds, 3.12);
assert.equal(def.warnings.length, 0);
assert.equal(def.statusKind, 'ok');
assert.ok(def.summary.includes('78 frames'), 'the summary names the pull length');
assert.ok(def.summary.includes('62-frame cut'), 'the summary names the cut length');
assert.ok(def.explanation.some((line) => line.includes('90242')), 'the explanation shows the first frame');

// ---- Partial input is merged with the defaults table.
const partial = run({ head: '0', tail: '0' });
assert.equal(partial.pullFrames, 62);
assert.equal(partial.warnings.length, 1);
assert.ok(partial.warnings[0].includes('No handles'));

// ---- The example button: 23.976 fps, 120-frame cut, 12 + 12 handles.
const example = run(C.EXAMPLE);
assert.equal(example.cutFrames, 120);
assert.equal(example.pullFrames, 144);
assert.equal(example.pullFirst, 14388);
assert.equal(example.pullLast, 14531);
assert.equal(example.pullInTc, '00:09:59:12');
assert.equal(example.pullOutTc, '00:10:05:11');
assert.equal(example.cutSeconds, 5.01);
assert.equal(example.pullSeconds, 6.01);
assert.equal(example.warnings.length, 0);
assert.ok(example.explanation.some((line) => line.includes('nominal 24 fps')), 'fractional rates name the nominal rate');

// ---- Fractional-rate seconds use the actual rate, not the nominal label rate.
const fraction = run({ fps: '29.97', in: '00:00:00:00', out: '00:00:00:29', head: '0', tail: '0' });
assert.equal(fraction.cutFrames, 30);
assert.equal(fraction.cutSeconds, 1);
assert.equal(fraction.statusKind, 'warning');

// ---- Seeded sweep against the independent oracle: 300 pulls remade from raw
// frame numbers, with handles chosen to stay inside the day.
let seed = 20261207;
const rand = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
const rates = Object.keys(NOMINAL);
let checked = 0;
while (checked < 300) {
  const fps = rates[Math.floor(rand() * rates.length)];
  const nominal = NOMINAL[fps];
  const dayEnd = nominal * 86400;
  const inFrame = Math.floor(rand() * (dayEnd - 1));
  const cutFrames = 1 + Math.floor(rand() * Math.min(2000, dayEnd - inFrame));
  const outFrame = inFrame + cutFrames - 1;
  const head = Math.floor(rand() * Math.min(241, inFrame + 1));
  const tail = Math.floor(rand() * Math.min(241, dayEnd - 1 - outFrame + 1));
  const input = {
    fps,
    in: frameToTc(inFrame, nominal),
    out: frameToTc(outFrame, nominal),
    head: String(head),
    tail: String(tail)
  };
  const result = run(input);
  assert.equal(result.inFrame, inFrame, 'in frame: ' + JSON.stringify(input));
  assert.equal(result.outFrame, outFrame, 'out frame: ' + JSON.stringify(input));
  assert.equal(result.cutFrames, outFrame - inFrame + 1, 'inclusive cut: ' + JSON.stringify(input));
  assert.equal(result.pullFirst, inFrame - head, 'head extension: ' + JSON.stringify(input));
  assert.equal(result.pullLast, outFrame + tail, 'tail extension: ' + JSON.stringify(input));
  assert.equal(result.pullFrames, (outFrame - inFrame + 1) + head + tail, 'pull length: ' + JSON.stringify(input));
  assert.equal(result.pullInTc, frameToTc(inFrame - head, nominal), 'pull in label: ' + JSON.stringify(input));
  assert.equal(result.pullOutTc, frameToTc(outFrame + tail, nominal), 'pull out label: ' + JSON.stringify(input));
  assert.equal(result.cutSeconds, round2((outFrame - inFrame + 1) / Number(fps)), 'cut seconds: ' + JSON.stringify(input));
  assert.equal(result.pullSeconds, round2(((outFrame - inFrame + 1) + head + tail) / Number(fps)), 'pull seconds: ' + JSON.stringify(input));
  const expectedWarnings = (head + tail === 0 ? 1 : (head + tail > outFrame - inFrame + 1 ? 1 : 0)) + (cutFrames === 1 ? 1 : 0);
  assert.equal(result.warnings.length, expectedWarnings, 'warning count: ' + JSON.stringify(input));
  assert.equal(result.statusKind, expectedWarnings ? 'warning' : 'ok', 'status kind: ' + JSON.stringify(input));
  checked += 1;
}
assert.equal(checked, 300, 'the sweep ran 300 pulls');

// ---- Exact refusals at the boundaries.
assert.equal(fail({ fps: '25', in: '00:00:00:05', out: '00:00:01:00', head: '8', tail: '0' }),
  'The head handles (8 frames) start before 00:00:00:00; the most this cut can take is 5 frames.');
assert.equal(fail({ fps: '25', in: '23:59:59:00', out: '23:59:59:24', head: '0', tail: '1' }),
  'The tail handles (1 frame) run past 23:59:59:24, the last label at 25 fps; reduce them.');
assert.equal(fail({ fps: '24', in: '23:59:59:23', out: '23:59:59:23', head: '0', tail: '1' }),
  'The tail handles (1 frame) run past 23:59:59:23, the last label at 24 fps; reduce them.');
assert.equal(fail({ fps: '23.976', in: '01:00:10:24', out: '01:00:12:11', head: '8', tail: '8' }),
  'The cut in point frame field must be 00\u201323 at 23.976 fps; "01:00:10:24" is not a valid timecode.');

// ---- Catalog totals, categories and uniqueness.
assert.equal(catalog.tools.length, 2898, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2636, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Video').length, 72, 'Video count');
for (const tool of catalog.tools) {
  if (tool.slug === slug) continue;
  const others = [tool.slug, tool.name, ...(tool.aliases || [])].map((value) => value.toLowerCase());
  for (const value of [entry.slug, entry.name, ...entry.aliases]) {
    assert.ok(!others.includes(value.toLowerCase()), `"${value}" collides with ${tool.slug}`);
  }
}
assert.equal(entry.risk, 'low');
assert.equal(entry.maturity, 'draft');
assert.equal(entry.reviewedAt, null);
assert.equal(entry.category, 'Video');
assert.equal(entry.listed, true);
assert.ok(entry.method.length > 300, 'the method documents the model');
assert.ok(entry.description.includes('head and tail handles'), 'the description names the handles');

// ---- Sources: a fetched 200 reference for the standard being followed.
assert.ok(Array.isArray(entry.sources) && entry.sources.length >= 1, 'at least one source');
for (const source of entry.sources) {
  assert.match(source.url, /^https:\/\//, 'every source has an https URL');
  assert.match(source.title, /SMPTE/, 'the source names the timecode standard');
}
assert.match(entry.sources[0].url, /SMPTE_timecode/, 'the source is the SMPTE timecode article');

// ---- The page's offline contract and accessible shell.
assert.ok(!/\b(fetch|XMLHttpRequest|WebSocket|EventSource|localStorage|sessionStorage|indexedDB)\b/.test(html), 'no network or storage API');
assert.ok(!/\son[a-z]+\s*=/.test(html), 'no inline event handlers');
assert.ok(!/<script[^>]+src="https?:/.test(html), 'no third-party scripts');
assert.ok(html.includes('<div id="site-header"></div>'), 'shared header mount');
assert.ok(html.includes('aria-live="polite"'), 'status is announced');
assert.ok(html.includes('role="alert"'), 'errors are announced');
assert.ok((html.match(/<label\b/g) || []).length >= 5, 'every control has a label');
assert.ok(html.includes('min-height:44px'), 'controls keep a 44 px target');

console.log('vfx-pull-handle-planner: 36 catalog cases, 300 oracle pulls, refusals and offline contract OK');
