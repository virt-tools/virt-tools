/* Video part split planner: keyframe-aligned cuts in both modes, the refusal
   wording, catalog replay, uniqueness and the page's offline contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'video-part-split-planner';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* split-core:start */';
const endMarker = '/* split-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(core), 'the core stays free of DOM access');
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = SplitCore;', sandbox);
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
const base = C.DEFAULTS;
const tcToFrames = (text, nominal) => {
  const [hh, mm, ss, ff] = text.split(':').map(Number);
  return ((hh * 60 + mm) * 60 + ss) * nominal + ff;
};

// ---- The shipped default: 1 h 30 min at 25 fps, 2 s GOP, four parts.
const def = run(base);
assert.equal(def.frames, 135000);
assert.equal(def.gopFrames, 50);
assert.equal(def.parts, 4);
assert.deepEqual(def.cuts, [0, 33750, 67500, 101250, 135000]);
assert.deepEqual(def.lengths, [33750, 33750, 33750, 33750]);
assert.equal(def.shortestSeconds, 1350);
assert.equal(def.longestSeconds, 1350);
assert.equal(def.lastSeconds, 1350);
assert.equal(def.firstStartTimecode, '00:00:00:00');
assert.equal(def.lastEndTimecode, '01:29:59:24');
assert.equal(def.warnings.length, 0);
assert.equal(def.statusKind, 'ok');
assert.equal(def.rows.length, 4);
assert.equal(def.rows[0].endTimecode, '00:22:29:24');
assert.equal(def.rows[1].startTimecode, '00:22:30:00');
assert.equal(def.rows[1].endFrame, 67500);
assert.equal(def.rows[3].lastFrame, 134999);
assert.ok(def.summary.includes('4 parts from a 1 h 30 min 0.00 s clip'), 'summary names the parts and clip');
assert.ok(def.summary.includes('keyframe 50 frames apart'), 'summary names the interval');
assert.ok(def.explanation.some((line) => line.includes('135000 frames')), 'explanation shows the frame count');
assert.ok(def.explanation.some((line) => line.includes('50 frames')), 'explanation shows the interval in frames');

// ---- Independent geometry for the equal-parts mode: every internal cut is the
// feasible keyframe closest to the even-share target, ties going later, and no
// part may drop below one full interval.
const nearestCut = (frames, parts, k, previous, position) => {
  const ideal = (position * frames) / parts;
  const low = Math.floor(previous / k) + 1;
  const top = Math.floor(frames / k) - (parts - position);
  let best = low;
  let bestDistance = Infinity;
  for (let index = low; index <= top; index += 1) {
    const distance = Math.abs(index * k - ideal);
    if (distance < bestDistance - 1e-9 || (Math.abs(distance - bestDistance) <= 1e-9 && index > best)) {
      best = index;
      bestDistance = distance;
    }
  }
  return best * k;
};

// ---- Seeded sweep: 300 plans remade from their raw inputs.
let seed = 20261203;
const rand = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
const rates = ['23.976', '24', '25', '29.97', '30', '48', '50', '59.94', '60'];
let checked = 0;
let refused = 0;
let cautions = 0;
while (checked < 300) {
  const durationSeconds = Math.round((5 + rand() * 20000) * 10) / 10;
  const fps = rates[Math.floor(rand() * rates.length)];
  const gop = Math.round((0.5 + rand() * 29.5) * 10) / 10;
  const mode = rand() < 0.5 ? 'parts' : 'length';
  const parts = String(2 + Math.floor(rand() * 40));
  const limit = Math.round((1 + rand() * 3000) * 10) / 10;
  const input = { duration: String(durationSeconds), fps, gop: String(gop), mode, parts, maxlen: String(limit) };
  let result;
  try {
    result = run(input);
  } catch (error) {
    assert.ok(error.message, 'a refused plan explains itself');
    refused += 1;
    continue;
  }
  const frames = Math.round(durationSeconds * Number(fps));
  const k = Math.max(1, Math.round(gop * Number(fps)));
  assert.equal(result.frames, frames, 'frame count: ' + JSON.stringify(input));
  assert.equal(result.gopFrames, k, 'interval in frames: ' + JSON.stringify(input));
  assert.equal(result.parts, result.cuts.length - 1, 'one row per part');
  assert.equal(result.cuts[0], 0, 'the first part starts at frame 0');
  assert.equal(result.cuts[result.cuts.length - 1], frames, 'the last part ends on the clip end');
  assert.equal(result.lengths.reduce((total, value) => total + value, 0), frames, 'parts add up to the clip');
  for (let i = 1; i < result.cuts.length - 1; i += 1) {
    assert.equal(result.cuts[i] % k, 0, 'every cut is a keyframe: ' + JSON.stringify(input));
    assert.ok(result.cuts[i] > result.cuts[i - 1], 'cuts run in order');
  }
  const nominal = Math.round(Number(fps));
  for (const row of result.rows) {
    assert.ok(row.startFrame < row.endFrame, 'parts are not empty');
    assert.equal(tcToFrames(row.startTimecode, nominal), row.startFrame, 'start timecode decodes to the frame');
    assert.equal(tcToFrames(row.endTimecode, nominal), row.endFrame - 1, 'end timecode decodes to the last frame');
    assert.ok(Math.abs(row.seconds - row.frames / Number(fps)) <= 0.02, 'running time follows the frame count');
  }
  if (mode === 'parts') {
    const n = Number(parts);
    assert.equal(result.parts, n, 'the asked part count is honoured');
    for (let i = 1; i < n; i += 1) {
      assert.equal(result.cuts[i], nearestCut(frames, n, k, result.cuts[i - 1], i), 'cut is the nearest feasible keyframe: ' + JSON.stringify(input));
    }
    assert.ok(result.lengths.every((length) => length >= k), 'every part keeps a full interval');
    const average = frames / n;
    assert.equal(result.warnings.length, Math.min(...result.lengths) / average < 0.9 ? 1 : 0,
      'caution follows the unevenness band: ' + JSON.stringify(input) + ' lengths ' + result.lengths.join(',') + ' average ' + average);
  } else {
    const limitFrames = Math.round(limit * Number(fps));
    assert.ok(limitFrames >= k, 'a workable limit is above the interval');
    assert.ok(result.lengths.every((length) => length <= limitFrames), 'no part exceeds the limit: ' + JSON.stringify(input));
    for (let i = 1; i < result.cuts.length - 1; i += 1) {
      const previous = result.cuts[i - 1];
      assert.ok(result.cuts[i] <= previous + limitFrames, 'the cut sits inside its window');
      assert.ok(result.cuts[i] + k > previous + limitFrames, 'the cut is the last keyframe in the window');
    }
    const lastSeconds = result.lengths[result.lengths.length - 1] / Number(fps);
    assert.equal(result.warnings.length, result.parts > 1 && lastSeconds < limit / 4 ? 1 : 0, 'caution follows the short final part');
  }
  if (result.warnings.length) cautions += 1;
  checked += 1;
}
assert.ok(checked === 300, 'the sweep ran 300 plans');
assert.ok(cautions > 10, 'the sweep exercises cautions: ' + cautions);

// ---- A block of plans that cannot be cut at all.
const impossible = [
  { duration: '0:30', fps: '25', gop: '2', mode: 'parts', parts: '16', maxlen: '10:00' },
  { duration: '0:10', fps: '60', gop: '5', mode: 'parts', parts: '3', maxlen: '10:00' },
  { duration: '1:00:00', fps: '25', gop: '10', mode: 'length', parts: '4', maxlen: '0:05' },
  { duration: '12:00:00', fps: '60', gop: '0.5', mode: 'length', parts: '4', maxlen: '1' },
];
for (const input of impossible) assert.ok(fail(input), 'an impossible plan is refused: ' + JSON.stringify(input));

// ---- The example button: a 1 h 2 min 15 s 23.976 fps recording under 10 min.
const example = run(C.EXAMPLE);
assert.equal(example.frames, 89550);
assert.equal(example.gopFrames, 48);
assert.equal(example.parts, 7);
assert.deepEqual(example.cuts, [0, 14352, 28704, 43056, 57408, 71760, 86112, 89550]);
assert.equal(example.longestSeconds, 598.6);
assert.equal(example.shortestSeconds, 143.39);
assert.equal(example.lastSeconds, 143.39);
assert.equal(example.warnings.length, 1);
assert.equal(example.statusKind, 'warning');
assert.ok(example.warnings[0].includes('under a quarter of the 10 min 0.00 s limit'), 'the short final part is called out');
assert.ok(example.summary.includes('none longer than 9 min 58.60 s'), 'the summary reports the longest part');

// ---- Nominal-rate timecode on a fractional frame rate.
const fraction = run({ duration: '1:00:00', fps: '23.976', gop: '2', mode: 'parts', parts: '6', maxlen: '10:00' });
assert.equal(fraction.rows[0].endTimecode, '00:09:59:23');
assert.equal(fraction.rows[1].startTimecode, '00:10:00:00');
assert.equal(fraction.rows[5].endTimecode, '00:59:56:09');
assert.ok(fraction.explanation.some((line) => line.includes('non-drop at the nominal 24 fps')), 'the timecode convention is explained');
assert.ok(def.explanation.some((line) => line.includes('non-drop at the nominal 25 fps rate')), 'an integer rate says so too');

// ---- A clip that already fits: one part and a plain status.
const fits = run({ duration: '10:00', fps: '25', gop: '2', mode: 'length', parts: '4', maxlen: '10:00' });
assert.equal(fits.parts, 1);
assert.deepEqual(fits.cuts, [0, 15000]);
assert.equal(fits.statusText, 'Whole clip fits one part');
assert.equal(fits.statusKind, 'ok');
assert.ok(fits.summary.includes('already fits one part'), 'the fit is stated');
assert.equal(fits.lastEndTimecode, '00:09:59:24');

// ---- Band boundary: exactly 90% of the even share does not warn.
const evenCuts = run({ duration: '0:30', fps: '25', gop: '2', mode: 'parts', parts: '10', maxlen: '10:00' });
assert.deepEqual(evenCuts.cuts, [0, 100, 150, 250, 300, 400, 450, 550, 600, 700, 750]);
assert.equal(evenCuts.shortestSeconds, 2);
assert.equal(evenCuts.longestSeconds, 4);
assert.equal(evenCuts.warnings.length, 1, 'the very uneven split warns');

// ---- Refusals, pinned by their exact wording.
assert.equal(fail(Object.assign({}, base, { duration: '' })), 'Enter the clip length.');
assert.equal(fail(Object.assign({}, base, { duration: '0' })),
  'The clip length must be from 1 second to 12 hours; 0 is outside that range.');
assert.equal(fail(Object.assign({}, base, { duration: '1h30' })),
  'Enter the clip length as hours:minutes:seconds, minutes:seconds or seconds; "1h30" is not a duration.');
assert.equal(fail(Object.assign({}, base, { duration: '99:00:00' })),
  'The clip length must be from 1 second to 12 hours; 99:00:00 is outside that range.');
assert.equal(fail(Object.assign({}, base, { fps: '26' })),
  'Choose a frame rate from the list; "26" is not one of the supported rates.');
assert.equal(fail(Object.assign({}, base, { gop: '0.2' })),
  'The keyframe interval must be from 0.5 to 30 seconds; 0.2 is outside that range.');
assert.equal(fail(Object.assign({}, base, { gop: 'fast' })),
  'Enter the keyframe interval as a number of seconds; "fast" is not a number.');
assert.equal(fail(Object.assign({}, base, { parts: '1' })),
  'The number of parts must be from 2 to 60; 1 is outside that range.');
assert.equal(fail(Object.assign({}, base, { parts: 'four' })),
  'Enter the number of parts as a whole number; "four" is not a whole number.');
assert.equal(fail(Object.assign({}, base, { mode: 'length', maxlen: '' })), 'Enter the longest part.');
assert.equal(fail(Object.assign({}, base, { mode: 'length', maxlen: '0:00' })),
  'The longest part must be from 1 second to 6 hours; 0:00 is outside that range.');
assert.equal(fail({ duration: '0:30', fps: '25', gop: '2', mode: 'parts', parts: '16', maxlen: '10:00' }),
  'A 750-frame clip at a 50-frame keyframe interval cannot be split into 16 parts that each keep a full keyframe interval; choose fewer parts or a shorter interval.');
assert.equal(fail({ duration: '1:00:00', fps: '25', gop: '10', mode: 'length', parts: '4', maxlen: '0:05' }),
  'A longest part of 5.00 s is shorter than the 250-frame keyframe interval, so no part could start on a keyframe after the first; lengthen the part or shorten the interval.');
assert.equal(fail({ duration: '12:00:00', fps: '60', gop: '0.5', mode: 'length', parts: '4', maxlen: '1' }),
  'That part length needs more than 120 parts; choose a longer part or split the clip in two passes.');
assert.equal(fail(Object.assign({}, base, { mode: 'clips' })), 'Choose splitting by number of parts or by longest part.');

// ---- Numbers and mixed duration forms are accepted directly.
assert.equal(run(Object.assign({}, base, { duration: 5400, fps: 25, gop: 2, parts: 4 })).frames, 135000);
assert.equal(run(Object.assign({}, base, { duration: '90:00' })).frames, 135000);
assert.equal(run(Object.assign({}, base, { duration: '1:30:00' })).frames, 135000);
assert.equal(run(Object.assign({}, base, { duration: '1:30' })).frames, 90 * 25);

// ---- Catalog replay: every recorded case, within the recorded precision.
const kinds = (kind) => entry.testCases.filter((testCase) => testCase.kind === kind).length;
assert.equal(entry.testCases.length, 20, 'the record carries the full case table');
assert.equal(kinds('golden'), 6);
assert.equal(kinds('boundary'), 6);
assert.equal(kinds('validation'), 8);
for (const testCase of entry.testCases) {
  if (testCase.expected.error) {
    assert.equal(fail(testCase.input), testCase.expected.error, testCase.name);
    continue;
  }
  const result = run(testCase.input);
  for (const [key, value] of Object.entries(testCase.expected)) {
    if (key === 'warnings') {
      assert.equal(result.warnings.length, value, testCase.name + ' warnings');
    } else if (key === 'cuts') {
      assert.deepEqual(result.cuts, value, testCase.name + ' cuts');
    } else {
      assert.equal(result[key], value, testCase.name + ' ' + key);
    }
  }
}

// ---- Uniqueness: no other record claims this slug, name or alias, and no
// other tool plans a video split.
const keyOwners = new Map();
for (const tool of catalog.tools) {
  for (const key of [tool.slug, tool.name].concat(tool.aliases || [])) {
    const folded = String(key).toLowerCase();
    if (!keyOwners.has(folded)) keyOwners.set(folded, new Set());
    keyOwners.get(folded).add(tool.slug);
  }
}
for (const key of [entry.slug, entry.name].concat(entry.aliases)) {
  assert.deepEqual(Array.from(keyOwners.get(String(key).toLowerCase())), [slug], 'catalog key is unique: ' + key);
}
assert.equal(new Set(entry.aliases).size, entry.aliases.length, 'aliases are internally unique');
assert.equal(new Set(entry.tags).size, entry.tags.length, 'tags are internally unique');
for (const tag of ['video', 'split', 'keyframe', 'timecode']) {
  assert.ok(entry.tags.includes(tag), 'new tag present: ' + tag);
}
for (const tool of catalog.tools) {
  if (tool.slug === slug) continue;
  const haystack = [tool.slug, tool.name, (tool.aliases || []).join(' ')].join(' ').toLowerCase();
  assert.ok(!/video split|split video|part split|segment split/.test(haystack), 'no duplicate tool: ' + tool.slug);
}
assert.equal(entry.category, 'Video');
assert.equal(entry.subcategory, 'Planning');
assert.equal(entry.risk, 'low');
assert.equal(entry.maturity, 'draft');
assert.equal(entry.listed, true);
assert.equal(entry.sources.length, 0, 'the arithmetic is bespoke, so nothing is cited');
assert.ok(typeof entry.method === 'string' && entry.method.length > 400, 'method explains the arithmetic');

// ---- Page contract: self-contained, offline, keyboard accessible.
assert.ok(!/fetch\(|XMLHttpRequest|localStorage|sessionStorage|indexedDB/.test(html), 'page must not use the network or storage');
assert.ok(!/<script[^>]+src="https?:/i.test(html), 'page must not load remote scripts');
assert.ok(!/<link[^>]+href="https?:/i.test(html), 'page must not load remote styles');
assert.ok(!/<[a-z][^>]*\son[a-z]+\s*=/i.test(html), 'page must not use inline event handlers');
assert.ok(html.includes('<div id="site-header"></div>'), 'shared header hook missing');
assert.ok(html.includes('<form id="split-form"'), 'split form missing');
assert.ok(html.includes('aria-live="polite"'), 'result region must be announced');
assert.ok(html.includes('role="alert"'), 'error region must be announced');
for (const id of ['in-duration', 'in-fps', 'in-gop', 'in-mode', 'in-parts', 'in-maxlen']) {
  assert.ok(html.includes('id="' + id + '"'), 'control ' + id + ' missing');
  assert.ok(html.includes('for="' + id + '"'), 'label for ' + id + ' missing');
}
assert.equal((html.match(/<button /g) || []).length, 3, 'one submit and two actions');
assert.ok(!/autocomplete="on"/.test(html), 'inputs are not autocompleted');
const scripts = [...html.matchAll(/<script(?![^>]*\bsrc=)[^>]*>/g)];
assert.equal(scripts.length, 1, 'one inline script');
assert.equal(html.lastIndexOf('<script'), html.lastIndexOf('<script>'), 'the inline core is the last script, as the CSP hash expects');
assert.ok(!html.includes('http://') && !html.includes('https://'), 'no absolute URLs in the page source');
assert.ok(!/unsafe-eval/.test(html), 'no eval permission requested');
assert.match(html, /min-height:44px/, 'touch targets keep a 44 px floor');

assert.equal(catalog.tools.length, 2822, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2561, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Video').length, 69, 'Video count');

console.log('video part split planner: ' + entry.testCases.length + ' catalog cases, ' + checked + ' seeded plans (' + refused + ' refused, ' + cautions + ' cautions), refusals and page contract pass');
