/* Regression checks for the disc bitrate budget core and its catalog cases. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'blu-ray-disc-bitrate-budget';
const html = fs.readFileSync(path.join(root, `frontend/tools/${slug}/index.html`), 'utf8');
const startMarker = '/* disc-budget-core:start */';
const endMarker = '/* disc-budget-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'disc budget core markers missing');
const core = html.slice(start, end + endMarker.length);
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = DiscBudgetCore;', sandbox);
const C = sandbox.module.exports;

const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
assert.equal(catalog.tools.length, 3146, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2884, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Video').length, 79, 'Video count');
const matches = catalog.tools.filter((tool) => tool.slug === slug);
assert.equal(matches.length, 1, 'catalog slug must exist exactly once');
const entry = matches[0];

const close = (actual, expected, message) => assert.ok(Math.abs(actual - expected) <= 0.011,
  `${message}: ${actual} != ${expected}`);

// --- Fixed fixtures, expectations worked out by hand from the units. ---
// A decimal GB is 8,000 megabit-seconds; 5% of 50 GB leaves 47.5 GB = 380,000 Mbit-s.
// 90 min of one 640 kbps track is 0.432 GB; 47.068 GB over 5,400 s is 69.73 Mbps.
const first = C.calculate({ mode: 'budget', disc: 'bd50', minutes: '90', seconds: '0',
  tracks: '1', audioKbps: '640', overhead: '5' });
assert.equal(first.discLabel, 'BD-50');
close(first.usableGb, 47.5, 'half of the 5% allowance off 50 GB');
close(first.runtimeSeconds, 5400, 'ninety minutes in seconds');
close(first.audioGb, 0.432, '640 kbps for 5,400 s');
close(first.videoGb, 47.068, 'usable minus audio');
close(first.videoMbps, 69.73, 'video budget over the runtime');
close(first.videoKbps, 69730.4, 'kilobits per second');
close(first.videoMbPerMinute, 522.98, 'megabytes per minute at that rate');

// 8% off 25 GB is 23 GB; two 448 kbps tracks for 45 min are 0.3024 GB.
const second = C.calculate({ mode: 'budget', disc: 'bd25', minutes: '45', seconds: '0',
  tracks: '2', audioKbps: '448', overhead: '8' });
close(second.usableGb, 23, '8% off 25 GB');
close(second.audioKbpsTotal, 896, 'two tracks add up');
close(second.audioGb, 0.3024, '896 kbps for 2,700 s');
close(second.videoGb, 22.6976, 'usable minus audio');
close(second.videoMbps, 67.252, 'video budget over 2,700 s');

// A DVD-9 at 3% overhead keeps 8.245 GB; 384 kbps for two hours is 0.3456 GB.
const dvd = C.calculate({ mode: 'budget', disc: 'dvd9', minutes: '120', seconds: '0',
  tracks: '1', audioKbps: '384', overhead: '3' });
close(dvd.usableGb, 8.245, '3% off 8.5 GB');
close(dvd.audioGb, 0.3456, '384 kbps for 7,200 s');
close(dvd.videoGb, 7.8994, 'usable minus audio');
close(dvd.videoMbps, 8.777, 'about 8.8 Mbps of picture');

// With no audio the whole usable space is picture, and 4.465 GB over an hour is 9.922 Mbps.
const silent = C.calculate({ mode: 'budget', disc: 'dvd5', minutes: '60', seconds: '0',
  tracks: '0', audioKbps: '640', overhead: '5' });
assert.equal(silent.audioGb, 0, 'no tracks, no audio space');
close(silent.usableGb, 4.465, '5% off 4.7 GB');
close(silent.videoGb, 4.465, 'the whole usable space is picture');
close(silent.videoMbps, 9.922, '4.465 GB over 3,600 s');

// Three 1536 kbps tracks for 2.5 hours cost 5.184 GB of the 95 GB a BD-100 keeps.
const uhd = C.calculate({ mode: 'budget', disc: 'bd100', minutes: '150', seconds: '0',
  tracks: '3', audioKbps: '1536', overhead: '5' });
close(uhd.usableGb, 95, '5% off 100 GB');
close(uhd.audioKbpsTotal, 4608, 'three lossless tracks');
close(uhd.audioGb, 5.184, '4,608 kbps for 9,000 s');
close(uhd.videoGb, 89.816, 'usable minus audio');
close(uhd.videoMbps, 79.836, 'video budget over 9,000 s');

// 12% off 50 GB is 44 GB, and 1 h 35 min 30 s is 5,730 s, so the seconds field matters.
const ragged = C.calculate({ mode: 'budget', disc: 'bd50', minutes: '95', seconds: '30',
  tracks: '2', audioKbps: '768', overhead: '12' });
close(ragged.usableGb, 44, '12% off 50 GB');
close(ragged.runtimeSeconds, 5730, 'ninety-five and a half minutes');
close(ragged.audioGb, 1.10016, '1,536 kbps for 5,730 s');
close(ragged.videoGb, 42.89984, 'usable minus audio');
close(ragged.videoMbps, 59.895, 'video budget over 5,730 s');

// Going the other way: 47.5 GB at 24 Mbps plus 640 kbps holds 15,422 whole seconds.
const fixed = C.calculate({ mode: 'runtime', disc: 'bd50', tracks: '1', audioKbps: '640',
  overhead: '5', videoMbps: '24' });
assert.equal(fixed.maxRuntimeSeconds, 15422, 'seconds that fit at 24.64 Mbps combined');
assert.equal(fixed.maxRuntimeText, '4 h 17 min 2 s', 'the runtime is spelled out');
close(fixed.videoGb, 46.266, '24 Mbps for 15,422 s');
close(fixed.audioGb, 1.23376, '640 kbps for 15,422 s');
assert.ok(fixed.spareGb >= 0 && fixed.spareGb < 0.001, 'the truncated second leaves a sliver spare');

// 8.245 GB at 8.448 Mbps combined is 7,807 whole seconds.
const disc3 = C.calculate({ mode: 'runtime', disc: 'dvd9', tracks: '1', audioKbps: '448',
  overhead: '3', videoMbps: '8' });
assert.equal(disc3.maxRuntimeSeconds, 7807, 'seconds that fit on a DVD-9 at 8 Mbps');
assert.equal(disc3.maxRuntimeText, '2 h 10 min 7 s', 'runtime text');
close(disc3.videoGb, 7.807, 'video used');
close(disc3.audioGb, 0.437192, 'audio used');
close(disc3.spareGb, 0.000808, 'spare space');

// A high target rate on a big disc: 95 GB at 81.536 Mbps is 9,321 s.
const high = C.calculate({ mode: 'runtime', disc: 'bd100', tracks: '2', audioKbps: '768',
  overhead: '5', videoMbps: '80' });
assert.equal(high.maxRuntimeSeconds, 9321, 'seconds that fit at 80 Mbps');
assert.equal(high.maxRuntimeText, '2 h 35 min 21 s', 'runtime text');
close(high.videoGb, 93.21, 'video used');
close(high.audioGb, 1.789632, 'audio used');

// An average that would leave the picture nothing at all is refused rather than shown as zero.
assert.throws(() => C.calculate({ mode: 'budget', disc: 'dvd5', minutes: '120', seconds: '0',
  tracks: '4', audioKbps: '1536', overhead: '5' }),
  (error) => error.message === 'The audio alone does not fit on this disc at that runtime.',
  'four lossless tracks overflow a DVD-5 at two hours');

// Runtime formatting drops empty units but never hides the seconds behind a zero.
assert.equal(C.formatRuntime(45), '45 s');
assert.equal(C.formatRuntime(5400), '1 h 30 min');
assert.equal(C.formatRuntime(3600), '1 h');
assert.equal(C.formatRuntime(15422), '4 h 17 min 2 s');
assert.equal(C.formatSize(0.432), '0.43 GB');
assert.equal(C.formatSize(0.00024), '0.2 MB');

// --- Validation messages. ---
const errors = [
  [{ mode: 'budget', disc: 'bd50', minutes: '', seconds: '0', tracks: '1', audioKbps: '640', overhead: '5' }, 'Enter the runtime in whole minutes.'],
  [{ mode: 'budget', disc: 'bd50', minutes: '90.5', seconds: '0', tracks: '1', audioKbps: '640', overhead: '5' }, 'The runtime must be between 0 and 2,880 minutes.'],
  [{ mode: 'budget', disc: 'bd50', minutes: '2881', seconds: '0', tracks: '1', audioKbps: '640', overhead: '5' }, 'The runtime must be between 0 and 2,880 minutes.'],
  [{ mode: 'budget', disc: 'bd50', minutes: '90', seconds: '', tracks: '1', audioKbps: '640', overhead: '5' }, 'Enter the seconds, or 0.'],
  [{ mode: 'budget', disc: 'bd50', minutes: '90', seconds: '60', tracks: '1', audioKbps: '640', overhead: '5' }, 'Seconds must be between 0 and 59; use the minutes field for more.'],
  [{ mode: 'budget', disc: 'bd50', minutes: '90', seconds: '1.5', tracks: '1', audioKbps: '640', overhead: '5' }, 'Seconds must be between 0 and 59; use the minutes field for more.'],
  [{ mode: 'budget', disc: 'bd50', minutes: '0', seconds: '0', tracks: '1', audioKbps: '640', overhead: '5' }, 'Enter a runtime longer than 0 seconds.'],
  [{ mode: 'budget', disc: 'bd50', minutes: '90', seconds: '0', tracks: '', audioKbps: '640', overhead: '5' }, 'Enter the number of audio tracks, or 0.'],
  [{ mode: 'budget', disc: 'bd50', minutes: '90', seconds: '0', tracks: '9', audioKbps: '640', overhead: '5' }, 'Between 0 and 8 audio tracks can be budgeted.'],
  [{ mode: 'budget', disc: 'bd50', minutes: '90', seconds: '0', tracks: '1.5', audioKbps: '640', overhead: '5' }, 'Between 0 and 8 audio tracks can be budgeted.'],
  [{ mode: 'budget', disc: 'bd50', minutes: '90', seconds: '0', tracks: '1', audioKbps: '', overhead: '5' }, 'Enter the audio bitrate.'],
  [{ mode: 'budget', disc: 'bd50', minutes: '90', seconds: '0', tracks: '1', audioKbps: '10', overhead: '5' }, 'An audio bitrate must be between 32 and 6,144 kbps.'],
  [{ mode: 'budget', disc: 'bd50', minutes: '90', seconds: '0', tracks: '1', audioKbps: '640', overhead: '' }, 'Enter the overhead allowance.'],
  [{ mode: 'budget', disc: 'bd50', minutes: '90', seconds: '0', tracks: '1', audioKbps: '640', overhead: '31' }, 'The overhead allowance must be between 0 and 30%.'],
  [{ mode: 'runtime', disc: 'bd50', tracks: '1', audioKbps: '640', overhead: '5', videoMbps: '' }, 'Enter the target video bitrate.'],
  [{ mode: 'runtime', disc: 'bd50', tracks: '1', audioKbps: '640', overhead: '5', videoMbps: '0' }, 'The target video bitrate must be between 1 and 200 Mbps.'],
  [{ mode: 'runtime', disc: 'bd50', tracks: '1', audioKbps: '640', overhead: '5', videoMbps: '201' }, 'The target video bitrate must be between 1 and 200 Mbps.'],
  [{ mode: 'budget', disc: 'cd', minutes: '90', seconds: '0', tracks: '1', audioKbps: '640', overhead: '5' }, 'Pick one of the listed discs.'],
  [{ mode: 'budget', disc: 'bd50', minutes: 'ninety', seconds: '0', tracks: '1', audioKbps: '640', overhead: '5' }, 'Use digits only for the numbers.'],
  [{ mode: 'budget', disc: 'bd50', minutes: '-90', seconds: '0', tracks: '1', audioKbps: '640', overhead: '5' }, 'Use digits only for the numbers.'],
  [{ mode: 'size', disc: 'bd50', minutes: '90', seconds: '0', tracks: '1', audioKbps: '640', overhead: '5' }, 'Pick what you are planning: a runtime or a bitrate.']
];
for (const [input, message] of errors) {
  assert.throws(() => C.calculate(input), (error) => error.message === message,
    `expected "${message}" for ${JSON.stringify(input)}`);
}

// --- Generated plans: the invariants are checked, not the same expression. ---
let seed = 20261218;
const random = () => {
  seed = (seed * 1103515245 + 12345) % 2147483648;
  return seed / 2147483648;
};
const round = (value, places) => Math.round(value * Math.pow(10, places)) / Math.pow(10, places);
const discs = Object.keys(C.DISCS);
for (let index = 0; index < 200; index += 1) {
  const disc = discs[index % discs.length];
  const capacity = C.DISCS[disc].gb;
  const minutes = Math.floor(random() * 240);
  const seconds = Math.floor(random() * 60);
  const tracks = Math.floor(random() * 5);
  const audioKbps = Math.floor(64 + random() * 1400);
  const overhead = round(random() * 25, 1);
  const runtime = minutes * 60 + seconds;
  if (runtime < 1) continue;

  const usable = capacity * (1 - overhead / 100);
  const audioGb = tracks * audioKbps * runtime / 8000000;
  if (audioGb >= usable) {
    assert.throws(() => C.calculate({ mode: 'budget', disc, minutes: String(minutes), seconds: String(seconds),
      tracks: String(tracks), audioKbps: String(audioKbps), overhead: String(overhead) }),
      (error) => error.message === 'The audio alone does not fit on this disc at that runtime.',
      `case ${index} the audio overflow must be refused, not shown`);
    continue;
  }
  const plan = C.calculate({ mode: 'budget', disc, minutes: String(minutes), seconds: String(seconds),
    tracks: String(tracks), audioKbps: String(audioKbps), overhead: String(overhead) });
  assert.ok(Math.abs(plan.usableGb - usable) <= 0.00001,
    `case ${index} usable space from ${capacity} GB at ${overhead}%`);
  assert.ok(Math.abs(plan.audioGb - audioGb) <= 0.00001, `case ${index} audio share`);
  assert.ok(Math.abs(plan.videoGb - (usable - audioGb)) <= 0.00002,
    `case ${index} video takes the remainder`);
  assert.ok(Math.abs(plan.videoMbps - plan.videoGb * 8000 / runtime) <= 0.002,
    `case ${index} bitrate is the budget over the runtime`);
  assert.ok(plan.videoMbps > 0, `case ${index} a fitting plan has a bitrate`);
  assert.ok(Math.abs(plan.videoGb + plan.audioGb - plan.usableGb) <= 0.00002,
    `case ${index} the split closes the usable space`);

  const mbps = round(1 + random() * 60, 2);
  const fixed = C.calculate({ mode: 'runtime', disc, tracks: String(tracks),
    audioKbps: String(audioKbps), overhead: String(overhead), videoMbps: String(mbps) });
  const bitCapacity = usable * 8000 * 1000000;
  const rate = (mbps * 1000 + tracks * audioKbps) * 1000;
  assert.ok(fixed.maxRuntimeSeconds <= bitCapacity / rate + 1e-6,
    `case ${index} the runtime must fit the disc`);
  assert.ok(fixed.maxRuntimeSeconds + 1 > bitCapacity / rate,
    `case ${index} one more second must not fit`);
  assert.ok(fixed.spareGb >= 0 && fixed.spareGb < rate / 8e6 + 0.00001,
    `case ${index} the truncated second leaves less than one second of rate spare`);
  assert.ok(Math.abs(fixed.videoGb + fixed.audioGb + fixed.spareGb - fixed.usableGb) <= 0.00003,
    `case ${index} used plus spare closes the usable space`);
}

// --- Catalog cases replay through the same core. ---
for (const testCase of entry.testCases) {
  if (testCase.expectedError) {
    assert.throws(() => C.calculate(testCase.input), (error) => error.message === testCase.expectedError,
      `${testCase.name}: expected "${testCase.expectedError}"`);
    continue;
  }
  const output = C.calculate(testCase.input);
  for (const [key, want] of Object.entries(testCase.expected)) {
    assert.ok(key in output, `${testCase.name}: ${key} missing from the result`);
    if (typeof want === 'number') close(output[key], want, `${testCase.name} ${key}`);
    else assert.deepEqual(output[key], want, `${testCase.name} ${key}`);
  }
}

// --- Catalog and page contract. ---
assert.equal(entry.category, 'Video');
assert.equal(entry.subcategory, 'Estimation & calculation');
assert.equal(entry.risk, 'low');
assert.equal(entry.maturity, 'draft');
assert.equal(entry.listed, true);
assert.ok(entry.testCases.length >= 18, 'the catalog carries the worked cases and the refusals');
assert.ok(entry.sources.length >= 1 && entry.sources.every((source) => /^https:\/\//.test(source.url)));
for (const source of entry.sources) assert.ok(source.title && source.title.length > 20, 'a source needs a specific title');
assert.match(entry.method, /megabit-seconds/i);
assert.match(entry.method, /sends or stores nothing/i);
for (const alias of entry.aliases) assert.ok(alias.length > 3, 'aliases must be words');

assert.match(html, /<html lang="en">/);
assert.match(html, /<meta name="description" content="[^"]{80,}">/);
assert.match(html, /<h1>Blu-ray &amp; DVD Bitrate Budget<\/h1>/);
assert.match(html, /<select id="in-disc"/);
assert.match(html, /<input type="text" id="in-minutes"/);
assert.match(html, /<input type="text" id="in-seconds"/);
assert.match(html, /<input type="text" id="in-tracks"/);
assert.match(html, /<input type="text" id="in-audio"/);
assert.match(html, /<input type="text" id="in-overhead"/);
assert.match(html, /<input type="text" id="in-mbps"/);
assert.match(html, /<label for="in-disc">/);
assert.match(html, /<button type="submit" id="run">/);
assert.match(html, /role="status" aria-live="polite"/);
assert.match(html, /role="alert" aria-live="polite"/);
assert.match(html, /id="out" hidden aria-live="polite" aria-atomic="true"/);
assert.match(html, /<script src="\/assets\/app.js"><\/script>/);
assert.equal(/https?:\/\//.test(html), false, 'the page must not reference the network');
assert.equal(/<img|<iframe|fetch\(|XMLHttpRequest|localStorage/.test(html), false, 'the page stays self-contained');
