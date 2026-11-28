/* ci test shard planner: the longest-processing-time assignment, its parser and
   unit handling, the makespan/lower-bound algebra, an exhaustive optimum check on
   small instances, the random invariants, the catalog cases and the page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'ci-test-shard-planner';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* shard-core:start */';
const endMarker = '/* shard-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(core), 'the core stays free of DOM access');
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = ShardCore;', sandbox);
const C = sandbox.module.exports;

const plan = (input) => JSON.parse(JSON.stringify(C.plan(input)));
const refused = (input) => {
  try { C.plan(input); } catch (error) { return error.message; }
  return null;
};

const SAMPLE = [
  'checkout_flow 142', 'cart_test 65', 'payment_gateway 210', 'search_index 48',
  'profile_test 87', 'notifications 33', 'order_history 120', 'inventory_sync 76',
  'pricing_rules 95', 'email_receipt 28', 'admin_permissions 54', 'report_export 160'
].join('\n');

// ---- Documented constants and input ranges.
assert.equal(C.maxTests, 2000);
assert.equal(C.maxShards, 64);
assert.equal(C.maxName, 120);
assert.equal(C.maxMs, 86400000);
assert.equal(C.sweepMax, 12);
assert.equal(C.defaultHint, 'Paste one test per line as a name and a duration, such as login_test 1.5.');

// ---- The default sample: 12 tests, 4 shards.
const base = plan({ shards: '4', durations: SAMPLE });
assert.equal(base.testCount, 12);
assert.equal(base.shardCount, 4);
assert.equal(base.totalMs, 1118000, 'the pasted seconds become milliseconds');
assert.equal(base.makespanMs, 297000);
assert.equal(base.longestMs, 210000);
assert.equal(base.idealMs, 279500, 'the lower bound is the total work divided by four');
assert.equal(base.efficiencyPct, 94.1);
assert.equal(base.speedup, 3.76);
assert.equal(base.emptyShards, 0);
assert.deepEqual(base.shardTotalsMs, [275000, 297000, 277000, 269000]);
assert.deepEqual(base.warnings, []);
assert.deepEqual(base.shards[1].tests, ['report_export', 'inventory_sync', 'notifications', 'email_receipt'],
  'each shard list is in descending duration order');
assert.deepEqual(base.shards.map((shard) => shard.index), [1, 2, 3, 4]);
assert.equal(base.shards.reduce((sum, shard) => sum + shard.tests.length, 0), 12);
assert.ok(Math.abs(base.shards.reduce((sum, shard) => sum + shard.sharePct, 0) - 100) < 0.3,
  'the shares add up to about 100 %');
assert.equal(base.sweep.length, 12, 'the sweep covers 1 to 12 shards when there are 12 tests');
assert.equal(base.sweep[0].makespanMs, base.totalMs, 'one shard costs the whole suite');
assert.equal(base.sweep[0].speedup, 1);
assert.equal(base.sweep[3].makespanMs, base.makespanMs, 'the chosen count appears in the sweep');
assert.equal(base.sweep[11].makespanMs, base.longestMs, 'with one test per shard the slowest test decides');

// ---- The published five-job example: {8,5,4} and {7,6}, which is not the optimum.
const five = plan({ shards: '2', durations: 'a 4\nb 5\nc 6\nd 7\ne 8' });
assert.deepEqual(five.shardTotalsMs, [17000, 13000]);
assert.equal(five.makespanMs, 17000);
assert.equal(five.idealMs, 15000);
assert.equal(five.efficiencyPct, 88.2);
assert.equal(five.speedup, 1.76);
assert.equal(five.warnings.length, 0);

// ---- Units, separators, comments and whitespace.
assert.equal(plan({ shards: '3', durations: 'a 1500ms\nb 1.5s\nc 0.025m' }).totalMs, 4500);
assert.equal(plan({ shards: '2', durations: 'a 1500MS\nb 1.5S' }).totalMs, 3000, 'units are case insensitive');
assert.equal(plan({ shards: '2', durations: 'a\t2\nb, 1\nc;3' }).testCount, 3, 'tabs, commas and semicolons separate');
assert.equal(plan({ shards: '2', durations: '# comment\n\n  a 5  \n' }).totalMs, 5000, 'comments and blanks are skipped');
assert.equal(plan({ shards: '2', durations: 'a 1\r\nb 2\r\n' }).testCount, 2, 'CRLF line endings work');
assert.equal(plan({ shards: '1', durations: 'the whole checkout flow 60' }).shards[0].tests[0],
  'the whole checkout flow', 'the name may contain spaces');
assert.equal(plan({ shards: '1', durations: 'a 0.001s' }).totalMs, 1, 'one millisecond is the floor');

// ---- Rounding is half up to whole milliseconds.
assert.equal(plan({ shards: '1', durations: 'a 1.0004' }).totalMs, 1000);
assert.equal(plan({ shards: '1', durations: 'a 1.0005' }).totalMs, 1001);
assert.equal(plan({ shards: '1', durations: 'a 0.0005s' }).totalMs, 1);

// ---- The algebra holds: makespan is the largest shard, the bound is never beaten.
assert.ok(base.makespanMs >= base.idealMs);
assert.equal(base.makespanMs, Math.max(...base.shardTotalsMs));
assert.ok(base.efficiencyPct <= 100);
assert.ok(base.speedup >= 1);

// ---- Ties in duration are broken by name, then by input order.
const ties = plan({ shards: '2', durations: 'zeta 10\nalpha 10\nbeta 10\ngamma 10' });
assert.deepEqual(ties.shards[0].tests, ['alpha', 'gamma']);
assert.deepEqual(ties.shards[1].tests, ['beta', 'zeta']);
const sameName = plan({ shards: '2', durations: 'x 5\nx 5' });
assert.deepEqual(sameName.shardTotalsMs, [5000, 5000], 'equal names and durations split evenly');

// ---- An empty-shard request is allowed and reported, never guessed.
const wide = plan({ shards: '4', durations: 'a 2\nb 1' });
assert.equal(wide.emptyShards, 2);
assert.deepEqual(wide.shardTotalsMs, [2000, 1000, 0, 0]);
assert.equal(wide.shards[3].tests.length, 0);
assert.equal(wide.warnings.length, 2);
assert.match(wide.warnings[0], /2 of the 4 shards would start with nothing/);
assert.match(wide.warnings[1], /no split can finish faster/);
assert.equal(wide.efficiencyPct, 100, 'the slowest test is the bound when shards exceed tests');

// ---- The sweep never gets slower as shards are added, and its rows stay consistent.
for (const durations of [SAMPLE, 'a 9\nb 8\nc 7\nd 6\ne 5\nf 4\ng 3\nh 2\ni 1', 'a 30\nb 30\nc 30']) {
  const got = plan({ shards: '3', durations });
  for (let i = 1; i < got.sweep.length; i += 1) {
    assert.ok(got.sweep[i].makespanMs <= got.sweep[i - 1].makespanMs,
      'adding a shard never lengthens the makespan: ' + got.sweep[i].shards);
    assert.ok(got.sweep[i].speedup >= got.sweep[i - 1].speedup - 1e-9);
  }
  for (const row of got.sweep) {
    assert.ok(row.makespanMs >= Math.max(got.totalMs / row.shards, got.longestMs));
    assert.ok(row.efficiencyPct <= 100);
    assert.ok(row.speedup >= 1);
  }
}

// ---- Exhaustive optimum on small instances: LPT is a heuristic, so never better than optimal.
const bruteForce = (durations, machines) => {
  let best = Infinity;
  const bins = new Array(machines).fill(0);
  const walk = (index) => {
    if (index === durations.length) {
      best = Math.min(best, Math.max(...bins));
      return;
    }
    const seen = new Set();
    for (let bin = 0; bin < machines; bin += 1) {
      if (seen.has(bins[bin])) continue;
      seen.add(bins[bin]);
      bins[bin] += durations[index];
      walk(index + 1);
      bins[bin] -= durations[index];
    }
  };
  walk(0);
  return best;
};

const tinyCases = [
  { durations: [8, 7, 6, 5, 4], machines: 2 },
  { durations: [4, 3, 3, 2, 2, 2], machines: 3 },
  { durations: [10, 9, 8], machines: 2 },
  { durations: [7, 7, 7, 7], machines: 3 },
  { durations: [12, 5, 5, 5, 5], machines: 2 }
];
for (const item of tinyCases) {
  const input = { shards: String(item.machines), durations: item.durations.map((ms, i) => 't' + i + ' ' + (ms / 1000) + 's').join('\n') };
  const got = plan(input);
  const optimum = bruteForce(item.durations.map((ms) => ms), item.machines);
  assert.ok(got.makespanMs >= optimum, 'LPT cannot beat the optimum: ' + item.durations);
  const bound = (4 / 3 - 1 / (3 * item.machines)) * optimum;
  assert.ok(got.makespanMs <= bound + 1e-9, 'LPT stays inside its worst-case bound: ' + item.durations);
}

// ---- Random instances: every test lands once, the totals add up, the makespan is the max.
let seed = 123456789;
const nextRandom = () => {
  seed = (seed * 1103515245 + 12345) % 2147483648;
  return seed / 2147483648;
};
for (let round = 0; round < 200; round += 1) {
  const count = 1 + Math.floor(nextRandom() * 40);
  const shards = 1 + Math.floor(nextRandom() * 12);
  const lines = [];
  const expected = [];
  for (let i = 0; i < count; i += 1) {
    const ms = 1 + Math.floor(nextRandom() * 5000);
    expected.push(ms);
    lines.push('test_' + i + ' ' + ms + 'ms');
  }
  const got = plan({ shards: String(shards), durations: lines.join('\n') });
  assert.equal(got.totalMs, expected.reduce((a, b) => a + b, 0), 'round ' + round + ': total work');
  assert.equal(got.shards.reduce((sum, shard) => sum + shard.tests.length, 0), count, 'round ' + round + ': every test placed');
  assert.equal(new Set(got.shards.flatMap((shard) => shard.tests)).size, count, 'round ' + round + ': no test twice');
  assert.equal(got.makespanMs, Math.max(...got.shardTotalsMs), 'round ' + round + ': makespan');
  assert.ok(got.makespanMs >= Math.max(got.totalMs / shards, got.longestMs), 'round ' + round + ': bound');
  assert.ok(got.efficiencyPct <= 100 && got.efficiencyPct > 0, 'round ' + round + ': efficiency');
  const weight = new Map(lines.map((line) => {
    const parts = line.split(' ');
    return [parts[0], Number(parts[1].slice(0, -2))];
  }));
  for (const shard of got.shards) {
    const weights = shard.tests.map((name) => weight.get(name));
    for (let i = 1; i < weights.length; i += 1) {
      assert.ok(weights[i] <= weights[i - 1], 'round ' + round + ': a shard lists its tests longest first');
    }
  }
}

// ---- Durations are formatted for people, with the units carrying the meaning.
assert.equal(C.human(1), '1 ms');
assert.equal(C.human(999), '999 ms');
assert.equal(C.human(1000), '1 s');
assert.equal(C.human(1250), '1.3 s');
assert.equal(C.human(59999), '1m 00s', 'sixty seconds rolls into the minute form');
assert.equal(C.human(60000), '1m 00s');
assert.equal(C.human(297000), '4m 57s');
assert.equal(C.human(3600000), '1h 00m');
assert.equal(C.human(5400000), '1h 30m');
assert.equal(C.human(86400000), '24h 00m');

// ---- The parser refuses rather than guesses.
assert.equal(refused({ shards: '4', durations: '' }), C.defaultHint);
assert.equal(refused({ shards: '4', durations: '  \n# only a comment\n' }), C.defaultHint);
assert.equal(refused({ shards: '4', durations: '1.5' }),
  'Line 1: expected a test name followed by a duration, such as login_test 1.5.');
assert.equal(refused({ shards: '4', durations: 'login_test fast' }),
  "Line 1: 'fast' is not a duration; use seconds (1.5), milliseconds (850ms) or minutes (2m).");
assert.equal(refused({ shards: '4', durations: 'login_test 0' }),
  'Line 1: the duration must be greater than zero.');
assert.equal(refused({ shards: '4', durations: 'login_test -3' }),
  "Line 1: '-3' is not a duration; use seconds (1.5), milliseconds (850ms) or minutes (2m).");
assert.equal(refused({ shards: '4', durations: 'login_test 86401s' }),
  'Line 1: durations over 24 hours are not supported.');
assert.equal(refused({ shards: '4', durations: 'x'.repeat(121) + ' 1.5' }),
  'Line 1: the test name is longer than 120 characters.');
assert.equal(refused({ shards: '4', durations: 'x'.repeat(120) + ' 1.5' }), null, 'the limit itself is accepted');
assert.equal(refused({ shards: '', durations: 'a 1' }), 'Enter the number of shards, such as 4.');
assert.equal(refused({ shards: '2.5', durations: 'a 1' }), 'Enter the number of shards as a whole number, such as 4.');
assert.equal(refused({ shards: '0', durations: 'a 1' }), 'Enter the number of shards from 1 to 64.');
assert.equal(refused({ shards: '65', durations: 'a 1' }), 'Enter the number of shards from 1 to 64.');
assert.equal(refused({ shards: ' 4 ', durations: ' a 1 ' }), null, 'surrounding spaces are accepted');
assert.equal(refused({ shards: '4', durations: 'a 1\nb' }),
  'Line 2: expected a test name followed by a duration, such as login_test 1.5.', 'the line number is reported');

// ---- The catalog record and every case it carries.
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record exists');
assert.equal(catalog.tools.filter((tool) => tool.slug === slug).length, 1, 'the slug appears once');
assert.equal(record.name, 'CI Test Shard Planner');
assert.equal(record.category, 'Developer');
assert.equal(record.subcategory, 'Planning');
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.equal(record.listed, true);
assert.equal(record.reviewedAt, null);
assert.equal(typeof record.method, 'string', 'method is a plain string');
assert.equal(typeof record.guidance, 'string', 'guidance is a plain string');
assert.ok(record.method.length > 800, 'the method explains the arithmetic');
assert.equal(record.sources.length, 1);
assert.match(record.sources[0].url, /^https:\/\/en\.wikipedia\.org\/wiki\/Longest-processing-time-first_scheduling$/);
assert.match(record.sources[0].title, /Longest-processing-time-first/);
assert.match(html, /longest-processing-time/);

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
}

// ---- Uniqueness across the catalog: name and aliases stay distinct.
assert.equal(catalog.tools.filter((tool) => tool.name.toLowerCase() === record.name.toLowerCase()).length, 1);
for (const alias of record.aliases) {
  const owners = catalog.tools.filter((tool) =>
    (tool.aliases || []).some((item) => item.toLowerCase() === alias.toLowerCase()));
  assert.deepEqual(owners.map((tool) => tool.slug), [slug], 'alias is unique: ' + alias);
}
const tagOwners = catalog.tools.filter((tool) => (tool.tags || []).includes('shards'));
assert.ok(tagOwners.some((tool) => tool.slug === slug), 'the shards tag points at this tool');
assert.equal(new Set(record.tags).size, record.tags.length, 'no repeated tag');

// ---- Page contract: one self-contained page on the shared shell.
assert.match(html, /<html lang="en">/);
assert.match(html, /<meta name="viewport"/);
assert.match(html, /<link rel="stylesheet" href="\/assets\/style.css">/);
assert.match(html, /<script src="\/assets\/app.js"><\/script>/);
assert.match(html, /<div id="site-header"><\/div>/);
assert.match(html, /<h1>CI Test Shard Planner<\/h1>/);
assert.match(html, /<form id="shard-form" novalidate>/);
assert.equal((html.match(/<h1/g) || []).length, 1, 'one page heading');
for (const id of ['shards', 'durations']) {
  assert.match(html, new RegExp('<label for="' + id + '">'), 'label for ' + id);
}
assert.match(html, /<input id="shards"[^>]*value="4"/);
assert.match(html, /<textarea id="durations"[^>]*>/);
assert.ok(html.includes('payment_gateway 210'), 'the sample list is in the page');
assert.equal((html.match(/<button type="submit">/g) || []).length, 1);
assert.ok(!/\bfetch\(|XMLHttpRequest|import\s*\(/.test(html), 'no network calls');
assert.ok(!/<iframe|<img|<canvas|<svg/.test(html), 'no embedded media');
assert.match(html, /setAttribute\("aria-hidden", "true"\)/, 'the meters are decorative');
assert.match(html, /nothing is sent anywhere else/i, 'the privacy note stays on the page');
assert.equal((html.match(/\/\* shard-core:start \*\//g) || []).length, 1);
assert.equal((html.match(/\/\* shard-core:end \*\//g) || []).length, 1);
assert.ok((html.match(/id="([^"]+)"/g) || []).length >= 14);

console.log('ci-test-shard-planner: the LPT assignment, unit parsing, the bound and the sweep, '
  + 'an exhaustive optimum check, 200 random invariants, ' + record.testCases.length
  + ' catalog cases, uniqueness and page contract OK');
