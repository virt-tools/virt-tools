/* hibernation swap planner: the image/headroom budget, the two inverses, the
   share table and warning bands, an independent rebuild of every golden, the
   parser's refusals, the catalog cases, uniqueness and the page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'hibernation-swap-planner';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* hibernate-core:start */';
const endMarker = '/* hibernate-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(core), 'the core stays free of DOM access');
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = HibernateCore;', sandbox);
const C = sandbox.module.exports;

const plan = (input) => JSON.parse(JSON.stringify(C.plan(input)));
const refused = (input) => {
  try { C.plan(input); } catch (error) { return error.message; }
  return null;
};

// ---- The documented constants and input ranges.
assert.equal(C.kernelDefaultShare, 40, 'the kernel default image size is about two-fifths of RAM');
assert.deepEqual(Array.from(C.rowShares), [20, 30, 40, 50, 60]);
assert.deepEqual(Array.from(C.ramRange), [256, 4194304]);
assert.deepEqual(Array.from(C.swapRange), [0, 8388608]);
assert.deepEqual(Array.from(C.shareRange), [5, 95]);

// ---- The default: 16 GiB RAM, 8 GiB swap, a 40 % target.
const base = plan({ ram: '16384', swap: '8192', share: '40' });
assert.equal(base.imageMiB, 6553.6);
assert.equal(base.headroomMiB, 1638.4);
assert.equal(base.fits, true);
assert.equal(base.shortfallMiB, 0);
assert.equal(base.spareMiB, 1638.4);
assert.equal(base.maxRamMiB, 20480, '8 GiB of swap covers 20 GiB of RAM at 40 %');
assert.equal(base.maxSharePct, 50);
assert.equal(base.swapShare, 50);
assert.equal(base.imageBytes, 6871947674, '6,553.6 MiB in whole bytes, rounded half up');
assert.deepEqual(base.warnings, []);
assert.equal(base.rows.length, 5);
assert.deepEqual(base.rows.map((row) => row.share), [20, 30, 40, 50, 60]);
assert.deepEqual(base.rows.map((row) => row.fits), [true, true, true, true, false],
  'the table crosses the swap only at the 60 % row');
assert.equal(base.rows[4].headroomMiB, -1638.4);

// ---- The budget adds up: image plus headroom is the swap, and the verdict splits them.
assert.ok(Math.abs((base.imageMiB + base.headroomMiB) - base.swapMiB) < 1e-9);
assert.equal(base.spareMiB + base.shortfallMiB, Math.abs(base.headroomMiB));

// ---- An exact fit is a fit: headroom zero, no shortfall, no warning.
const exact = plan({ ram: '16384', swap: '8192', share: '50' });
assert.equal(exact.imageMiB, 8192);
assert.equal(exact.headroomMiB, 0);
assert.equal(exact.fits, true, 'a swap exactly the size of the image is not short');
assert.equal(exact.shortfallMiB, 0);
assert.equal(exact.spareMiB, 0);
assert.equal(exact.maxSharePct, 50);
assert.equal(exact.warnings.length, 1, 'a 50 % target is above the kernel default even when it fits');
assert.match(exact.warnings[0], /above the kernel default/);
assert.equal(plan({ ram: '16384', swap: '8191', share: '50' }).fits, false, 'one MiB less is short');
assert.equal(plan({ ram: '16384', swap: '8191', share: '50' }).shortfallMiB, 1);

// ---- A shortfall is reported as a positive distance and a warning.
const short = plan({ ram: '16384', swap: '4096', share: '40' });
assert.equal(short.imageMiB, 6553.6);
assert.equal(short.headroomMiB, -2457.6);
assert.equal(short.fits, false);
assert.equal(short.shortfallMiB, 2457.6);
assert.equal(short.spareMiB, 0);
assert.equal(short.maxRamMiB, 10240, '4 GiB of swap covers 10 GiB at 40 %');
assert.equal(short.maxSharePct, 25);
assert.equal(short.warnings.length, 1);
assert.match(short.warnings[0], /2\.4 GiB short of the 6\.4 GiB image target/);

// ---- No disk swap at all: the image has nowhere to go, whatever the target.
const none = plan({ ram: '8192', swap: '0', share: '40' });
assert.equal(none.imageMiB, 3276.8);
assert.equal(none.fits, false);
assert.equal(none.shortfallMiB, 3276.8);
assert.equal(none.maxRamMiB, 0);
assert.equal(none.maxSharePct, 0);
assert.equal(none.swapShare, 0);
assert.equal(none.warnings.length, 1, 'the missing-swap warning replaces the shortfall wording');
assert.match(none.warnings[0], /No swap on disk is entered/);
assert.ok(!/short of the/.test(none.warnings[0]));

// ---- Above the kernel default: a target over two-fifths explains itself.
const high = plan({ ram: '2048', swap: '2048', share: '60' });
assert.equal(high.imageMiB, 1228.8);
assert.equal(high.fits, true);
assert.equal(high.maxRamMiB, 3413.33);
assert.equal(high.maxSharePct, 100, 'the swap equals RAM, so a 100 % target would still fit');
assert.equal(high.warnings.length, 1);
assert.match(high.warnings[0], /above the kernel default of about two-fifths/);
assert.equal(plan({ ram: '2048', swap: '2048', share: '40' }).warnings.length, 0,
  'the default target itself does not warn');
assert.equal(plan({ ram: '2048', swap: '100', share: '41' }).warnings.length, 2,
  'above the default and short are two separate warnings');

// ---- The inverses agree with the forward budget.
for (const [ram, swap, share] of [[16384, 8192, 40], [32768, 16384, 31], [1024, 512, 55], [2048, 700, 37]]) {
  const got = plan({ ram: String(ram), swap: String(swap), share: String(share) });
  const atMaxRam = plan({ ram: String(Math.floor(got.maxRamMiB)), swap: String(swap), share: String(share) });
  const pastMaxRam = plan({ ram: String(Math.ceil(got.maxRamMiB) + 1), swap: String(swap), share: String(share) });
  assert.equal(atMaxRam.fits, true, 'the largest RAM still fits: ' + ram + '/' + share);
  assert.equal(pastMaxRam.fits, false, 'one MiB past it does not: ' + ram + '/' + share);
  const atMaxShare = plan({ ram: String(ram), swap: String(swap), share: String(Math.floor(got.maxSharePct)) });
  assert.equal(atMaxShare.fits, true, 'the highest whole target still fits: ' + ram + '/' + share);
  if (Math.ceil(got.maxSharePct) <= 95) {
    const pastMaxShare = plan({ ram: String(ram), swap: String(swap), share: String(Math.ceil(got.maxSharePct) + 1) });
    assert.equal(pastMaxShare.fits, false, 'one point past it does not: ' + ram + '/' + share);
  }
}

// ---- Independent rebuild: exact hundredths of a MiB, no page code.
const rebuild = (ram, swap, share) => {
  const imageHundredths = ram * share;          // image in MiB x 100
  const swapHundredths = swap * 100;
  const headHundredths = swapHundredths - imageHundredths;
  return {
    image: imageHundredths / 100,
    headroom: headHundredths / 100,
    fits: headHundredths >= 0,
    maxRam: swapHundredths * 100 / share / 100,
    maxShare: swapHundredths / ram
  };
};
for (const [ram, swap, share] of [[16384, 8192, 40], [32768, 16384, 40], [8192, 0, 40], [1024, 512, 40],
  [2048, 2048, 60], [4096, 512, 5], [4096, 8192, 95], [65536, 32768, 25], [256, 0, 5]]) {
  const got = plan({ ram: String(ram), swap: String(swap), share: String(share) });
  const ref = rebuild(ram, swap, share);
  assert.ok(Math.abs(got.imageMiB - ref.image) < 0.005, 'image ' + ram + '/' + share);
  assert.ok(Math.abs(got.headroomMiB - ref.headroom) < 0.005, 'headroom ' + ram + '/' + share);
  assert.equal(got.fits, ref.fits, 'verdict ' + ram + '/' + share);
  assert.ok(Math.abs(got.maxRamMiB - ref.maxRam) < 0.02, 'largest RAM ' + ram + '/' + share);
  assert.ok(Math.abs(got.maxSharePct - ref.maxShare) < 0.02, 'highest target ' + ram + '/' + share);
  assert.ok(Math.abs(got.imageBytes - Math.round(got.imageMiB * 1048576)) <= 1, 'byte value ' + ram + '/' + share);
  assert.ok(got.spareMiB >= 0 && got.shortfallMiB >= 0, 'both distances are never negative ' + ram + '/' + share);
  assert.ok(Math.abs((got.fits ? got.spareMiB : -got.shortfallMiB) - (swap - got.imageMiB)) < 0.02,
    'the verdict distance is the swap minus the image ' + ram + '/' + share);
}

// ---- A sweep over the whole target range: the image rises and the verdict flips once.
let flips = 0;
let previous = null;
for (let share = 5; share <= 95; share += 1) {
  const got = plan({ ram: '16384', swap: '8192', share: String(share) });
  assert.equal(got.rows.find((row) => row.share === share) === undefined, ![20, 30, 40, 50, 60].includes(share));
  if (previous) {
    assert.ok(got.imageMiB > previous.imageMiB, 'a larger target asks for a larger image at ' + share);
    assert.ok(got.maxSharePct === previous.maxSharePct, 'the highest target does not move with the target');
    if (got.fits !== previous.fits) flips += 1;
  }
  previous = got;
}
assert.equal(flips, 1, 'the verdict flips exactly once across the range');

// ---- The parser refuses rather than guesses.
assert.equal(refused({ ram: '', swap: '8192', share: '40' }), 'Enter the RAM size in MiB, such as 16384.');
assert.equal(refused({ ram: '16g', swap: '8192', share: '40' }),
  'Enter the RAM size as a whole number of MiB, such as 16384.');
assert.equal(refused({ ram: '255', swap: '8192', share: '40' }), 'Enter the RAM size from 256 to 4,194,304 MiB.');
assert.equal(refused({ ram: '4194305', swap: '8192', share: '40' }), 'Enter the RAM size from 256 to 4,194,304 MiB.');
assert.equal(refused({ ram: '16384', swap: '', share: '40' }),
  'Enter the swap size in MiB, such as 8192, or 0 for none.');
assert.equal(refused({ ram: '16384', swap: '-1', share: '40' }),
  'Enter the swap size as a whole number of MiB, such as 8192, or 0 for none.');
assert.equal(refused({ ram: '16384', swap: '8388609', share: '40' }),
  'Enter the swap size from 0 to 8,388,608 MiB.');
assert.equal(refused({ ram: '16384', swap: '8192', share: '4' }),
  'Enter the image target from 5 to 95 % of RAM.');
assert.equal(refused({ ram: '16384', swap: '8192', share: '40.5' }),
  'Enter the image target as a whole percentage of RAM, such as 40.');
assert.equal(refused({ ram: '16384', swap: '8192', share: '' }),
  'Enter the image target as a percentage of RAM, such as 40.');
assert.equal(plan({ ram: ' 16384 ', swap: '8192', share: '40' }).imageMiB, 6553.6,
  'surrounding spaces are accepted');

// ---- The catalog record and its cases.
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record exists');
assert.equal(catalog.tools.filter((tool) => tool.slug === slug).length, 1, 'the slug appears once');
assert.equal(record.name, 'Hibernation Swap Planner');
assert.equal(record.category, 'System');
assert.equal(record.subcategory, 'Planning');
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.equal(record.listed, true);
assert.equal(record.reviewedAt, null);
assert.equal(typeof record.method, 'string', 'method is a plain string');
assert.equal(typeof record.guidance, 'string', 'guidance is a plain string');
assert.ok(record.sources.length >= 2);
for (const source of record.sources) {
  assert.match(source.url, /^https:\/\//);
  assert.ok(source.title.length > 10);
}
const kinds = record.testCases.reduce((acc, item) => {
  acc[item.kind] = (acc[item.kind] || 0) + 1;
  return acc;
}, {});
assert.deepEqual(kinds, { golden: 8, boundary: 4, validation: 8 });

for (const testCase of record.testCases) {
  if (testCase.kind === 'validation') {
    assert.equal(refused(testCase.input), testCase.expectedError, testCase.name);
    continue;
  }
  const actual = plan(testCase.input);
  for (const [key, value] of Object.entries(testCase.expected)) {
    assert.deepEqual(actual[key], value, testCase.name + ': ' + key);
  }
  assert.ok(actual.rows.length === 5, testCase.name + ': the share table always has five rows');
}

// ---- Uniqueness across the catalog: name and aliases stay distinct.
assert.equal(catalog.tools.filter((tool) => tool.name.toLowerCase() === record.name.toLowerCase()).length, 1);
for (const alias of record.aliases) {
  const owners = catalog.tools.filter((tool) =>
    (tool.aliases || []).some((item) => item.toLowerCase() === alias.toLowerCase()));
  assert.deepEqual(owners.map((tool) => tool.slug), [slug], 'alias is unique: ' + alias);
}
for (const tag of record.tags) assert.ok(tag.length > 1);

// ---- Page contract: one self-contained page on the shared shell.
assert.match(html, /<html lang="en">/);
assert.match(html, /<meta name="viewport"/);
assert.match(html, /<link rel="stylesheet" href="\/assets\/style.css">/);
assert.match(html, /<script src="\/assets\/app.js"><\/script>/);
assert.match(html, /<div id="site-header"><\/div>/);
assert.match(html, /<h1>Hibernation Swap Planner<\/h1>/);
assert.match(html, /<form id="hibernate-form" novalidate>/);
assert.equal((html.match(/<h1/g) || []).length, 1, 'one page heading');
for (const id of ['ram', 'swap', 'share']) {
  assert.match(html, new RegExp('<label for="' + id + '">'), 'label for ' + id);
}
assert.match(html, /<input id="ram"[^>]*value="16384"/);
assert.match(html, /<input id="swap"[^>]*value="8192"/);
assert.match(html, /<input id="share"[^>]*value="40"/);
assert.equal((html.match(/<button type="submit">/g) || []).length, 1);
assert.ok(!/\bfetch\(|XMLHttpRequest|import\s*\(/.test(html), 'no network calls');
assert.ok(!/<iframe|<img|<canvas|<svg/.test(html), 'no embedded media');
assert.match(html, /aria-hidden="true"/, 'the usage bar is decorative');
assert.match(html, /nothing is sent anywhere else/i, 'the privacy note stays on the page');
assert.equal((html.match(/\/\* hibernate-core:start \*\//g) || []).length, 1);

console.log('hibernation-swap-planner: the image budget and its two inverses, the 40 % kernel default, '
  + 'the exact-fit edge, the share table, refusals, ' + record.testCases.length
  + ' catalog cases, uniqueness and page contract OK');
