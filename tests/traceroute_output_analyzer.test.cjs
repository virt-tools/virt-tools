/* Regression checks for the traceroute output core and its catalog cases. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'traceroute-output-analyzer';
const html = fs.readFileSync(path.join(root, `frontend/tools/${slug}/index.html`), 'utf8');
const startMarker = '/* traceroute-output-core:start */';
const endMarker = '/* traceroute-output-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'traceroute output core markers missing');
const core = html.slice(start, end + endMarker.length);
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = TracerouteOutputCore;', sandbox);
const C = sandbox.module.exports;

const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
assert.equal(catalog.tools.length, 3117, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2855, 'public tools');
const matches = catalog.tools.filter((tool) => tool.slug === slug);
assert.equal(matches.length, 1, 'catalog slug must exist exactly once');
const entry = matches[0];

const run = (text) => C.build({ text });
const close = (actual, expected, message) => assert.ok(Math.abs(actual - expected) <= 0.0015,
  `${message}: ${actual} != ${expected}`);

// --- Fixed fixtures, expectations computed by hand from the printed probes. ---
const linux = [
  'traceroute to example.net (203.0.113.77), 30 hops max, 60 byte packets',
  ' 1  _gateway (192.168.1.1)  1.042 ms  1.008 ms  0.987 ms',
  ' 2  100.64.12.1 (100.64.12.1)  8.216 ms  8.104 ms  8.402 ms',
  ' 3  * * *',
  ' 4  ae1.core1.ams.example.net (198.51.100.9)  9.338 ms  9.204 ms  9.511 ms',
  ' 5  xe-0-0-0.edge2.fra.example.net (198.51.100.41)  15.720 ms  15.486 ms  16.011 ms',
  ' 6  203.0.113.77 (203.0.113.77)  16.204 ms  15.988 ms  16.352 ms',
  ''
].join('\n');
const linuxResult = run(linux);
assert.equal(linuxResult.header.target, 'example.net');
assert.equal(linuxResult.header.address, '203.0.113.77');
assert.equal(linuxResult.header.maxHops, 30);
assert.equal(linuxResult.result.hopCount, 6);
assert.equal(linuxResult.result.respondingCount, 5);
assert.equal(linuxResult.result.silentCount, 1);
assert.equal(linuxResult.result.probesSent, 18);
assert.equal(linuxResult.result.probesAnswered, 15);
close(linuxResult.result.lossPct, 16.667, 'linux loss');
assert.equal(linuxResult.result.reached, true);

const hop = (index) => linuxResult.hops[index - 1];
assert.equal(hop(1).host, '_gateway');
assert.equal(hop(1).address, '192.168.1.1');
assert.equal(hop(1).addressClass, 'private');
close(hop(1).average, (1.042 + 1.008 + 0.987) / 3, 'hop 1 average');
close(hop(1).min, 0.987, 'hop 1 minimum');
close(hop(1).max, 1.042, 'hop 1 maximum');
assert.equal(hop(1).increase, null, 'the first hop has nothing to compare with');
assert.equal(hop(2).addressClass, 'cgnat');
close(hop(2).average, (8.216 + 8.104 + 8.402) / 3, 'hop 2 average');
close(hop(2).increase, (8.216 + 8.104 + 8.402) / 3 - (1.042 + 1.008 + 0.987) / 3, 'hop 2 increase');
assert.equal(hop(3).average, null);
assert.equal(hop(3).missing, 3);
assert.equal(hop(3).silent, true);
assert.equal(hop(4).host, 'ae1.core1.ams.example.net');
close(hop(4).average, (9.338 + 9.204 + 9.511) / 3, 'hop 4 average');
close(hop(5).average, (15.720 + 15.486 + 16.011) / 3, 'hop 5 average');
close(hop(6).average, (16.204 + 15.988 + 16.352) / 3, 'hop 6 average');
close(linuxResult.result.endToEnd.average, (16.204 + 15.988 + 16.352) / 3, 'end to end average');
assert.equal(linuxResult.result.endToEnd.index, 6);
close(linuxResult.result.largestIncrease.delta, (8.216 + 8.104 + 8.402) / 3 - (1.042 + 1.008 + 0.987) / 3, 'largest increase');
assert.equal(linuxResult.result.largestIncrease.index, 2);
assert.ok(linuxResult.warnings.some((line) => line.includes('never answered')), 'a silent hop must be reported');
assert.ok(linuxResult.warnings.some((line) => line.includes('private, carrier-grade NAT')), 'private hops must be reported');
assert.deepEqual(Array.from(linuxResult.result.privateHops), [1, 2]);

const windows = [
  'Tracing route to example.net [203.0.113.77]',
  'over a maximum of 30 hops:',
  '',
  '  1    <1 ms    <1 ms    <1 ms  192.168.1.1',
  '  2     8 ms     8 ms     9 ms  100.64.12.1',
  '  3     *        *        *     Request timed out.',
  '  4     9 ms     9 ms    10 ms  198.51.100.9',
  '  5    16 ms    15 ms    16 ms  198.51.100.41',
  '  6    16 ms    16 ms    17 ms  203.0.113.77',
  '',
  'Trace complete.'
].join('\n');
const windowsResult = run(windows);
assert.equal(windowsResult.header.target, 'example.net');
assert.equal(windowsResult.header.address, '203.0.113.77');
assert.equal(windowsResult.header.maxHops, 30, 'the "over a maximum of" line carries the hop limit');
assert.equal(windowsResult.result.hopCount, 6);
assert.equal(windowsResult.result.reached, true);
const win1 = windowsResult.hops[0];
assert.equal(win1.probes.length, 3);
assert.equal(win1.probes.every((probe) => probe.rough), true);
close(win1.average, 0.5, 'a sub-millisecond probe counts as 0.5 ms');
assert.equal(win1.address, '192.168.1.1');
const win3 = windowsResult.hops[2];
assert.equal(win3.average, null);
assert.match(win3.note, /Request timed out/i);
close(windowsResult.hops[1].average, (8 + 8 + 9) / 3, 'windows hop 2 average');
close(windowsResult.hops[5].average, (16 + 16 + 17) / 3, 'windows hop 6 average');
close(windowsResult.result.lossPct, (3 * 100) / 18, 'windows loss');
assert.ok(windowsResult.warnings.some((line) => line.includes('<1 ms')), 'sub-millisecond probes must be flagged');
assert.equal(windowsResult.unrecognised.length, 0, 'the Windows header lines must not be reported as unreadable');

const partialText = [
  'traceroute to 198.51.100.200 (198.51.100.200), 30 hops max, 60 byte packets',
  ' 1  192.168.1.1 (192.168.1.1)  1.000 ms  0.900 ms  1.100 ms',
  ' 2  * 12.400 ms *',
  ' 3  * * *',
  ' 4  * * *'
].join('\n');
const partial = run(partialText);
assert.equal(partial.hops[1].probes.length, 3, 'a partly answered hop keeps all three probes');
assert.equal(partial.hops[1].missing, 2);
close(partial.hops[1].average, 12.4, 'only the answered probe enters the average');
assert.equal(partial.result.reached, false, 'nothing named the requested address');
assert.equal(partial.result.respondingCount, 2);
assert.equal(partial.result.probesAnswered, 4);
close(partial.result.largestIncrease.delta, 12.4 - 1.0, 'largest increase with a sparse hop');
assert.ok(partial.warnings.some((line) => line.includes('did not reach the destination')), 'an unreached destination must be reported');

const ipv6 = [
  'traceroute6 to 2001:db8:1::5 (2001:db8:1::5), 30 hops max, 60 byte packets',
  ' 1  2001:db8::1  0.412 ms  0.398 ms  0.421 ms',
  ' 2  2001:db8:1::5  4.120 ms  4.010 ms  4.260 ms'
].join('\n');
const v6 = run(ipv6);
assert.equal(v6.header.address, '2001:db8:1::5');
assert.equal(v6.hops[0].address, '2001:db8::1');
assert.equal(v6.hops[0].host, null, 'an IPv6 literal is an address, not a host name');
close(v6.hops[0].average, (0.412 + 0.398 + 0.421) / 3, 'ipv6 hop 1 average');
close(v6.hops[1].average, (4.120 + 4.010 + 4.260) / 3, 'ipv6 hop 2 average');
assert.equal(v6.result.reached, true);
assert.equal(v6.result.lossPct, 0);

const mpls = [
  'traceroute to 203.0.113.9 (203.0.113.9), 30 hops max, 60 byte packets',
  ' 1  10.0.0.1 (10.0.0.1)  0.512 ms  0.480 ms  0.501 ms',
  ' 2  172.16.4.1 (172.16.4.1)  3.204 ms  3.101 ms  3.310 ms',
  '  [MPLS: Label 24012 Exp 0]',
  ' 3  203.0.113.9 (203.0.113.9)  4.002 ms !H  3.880 ms !H  4.121 ms !H'
].join('\n');
const labelled = run(mpls);
assert.match(labelled.hops[1].note, /MPLS: Label 24012/, 'an MPLS continuation line belongs to the hop above it');
assert.equal(labelled.hops[2].note, '!H');
assert.equal(labelled.hops[2].probes.length, 3, 'the ICMP flag must not be read as a probe');
close(labelled.hops[2].average, (4.002 + 3.880 + 4.121) / 3, 'flagged hop average');
assert.ok(labelled.warnings.some((line) => line.includes('!H')), 'an ICMP error flag must be reported');

const loopback = 'traceroute to 127.0.0.1 (127.0.0.1), 30 hops max, 60 byte packets\n 1  127.0.0.1 (127.0.0.1)  0.031 ms  0.028 ms  0.030 ms';
const local = run(loopback);
assert.equal(local.hops[0].addressClass, 'loopback');
close(local.result.endToEnd.average, (0.031 + 0.028 + 0.030) / 3, 'loopback average');
assert.equal(local.result.largestIncrease, null, 'a single hop has no increase');
assert.equal(local.result.reached, true);

const singleProbe = 'traceroute to 203.0.113.5 (203.0.113.5), 30 hops max, 60 byte packets\n 1  192.168.0.1 (192.168.0.1)  2.0 ms\n 2  203.0.113.5 (203.0.113.5)  9.0 ms';
const sparse = run(singleProbe);
assert.equal(sparse.result.probesSent, 2);
assert.ok(sparse.warnings.some((line) => line.includes('single probe')), 'a one-probe path must say so');

const noHeader = run(' 1  10.0.0.1 (10.0.0.1)  1.5 ms  1.4 ms  1.6 ms\n 2  203.0.113.5 (203.0.113.5)  8.0 ms  8.2 ms  8.1 ms');
assert.equal(noHeader.header, null);
assert.equal(noHeader.result.hopCount, 2);
assert.equal(noHeader.result.reached, null);
assert.ok(noHeader.warnings.some((line) => line.includes('No traceroute header')), 'a missing header must be reported');

assert.throws(() => run(''), /Paste the output/);
assert.throws(() => run('   \n  '), /Paste the output/);
assert.throws(() => run('hello world\nnothing to see'), /No hops were recognised/);

// --- Synthetic paths: the printed probes are generated, so the arithmetic is checked independently. ---
let seed = 20261218;
const random = () => {
  seed = (seed * 1103515245 + 12345) % 2147483648;
  return seed / 2147483648;
};
const round = (value) => Math.round(value * 1000) / 1000;
for (let caseIndex = 0; caseIndex < 200; caseIndex += 1) {
  const hopCount = 1 + Math.floor(random() * 12);
  const lines = [`traceroute to 203.0.113.9 (203.0.113.9), ${hopCount} hops max, 60 byte packets`];
  const expected = [];
  for (let indexValue = 1; indexValue <= hopCount; indexValue += 1) {
    const probeCount = 1 + Math.floor(random() * 3);
    const silentHop = random() < 0.15;
    const values = [];
    const printed = [];
    for (let probe = 0; probe < probeCount; probe += 1) {
      if (!silentHop && random() > 0.25) {
        const value = round(0.2 + random() * 180);
        values.push(value);
        printed.push(`${value.toFixed(3)} ms`);
      } else {
        printed.push('*');
      }
    }
    const address = `198.51.100.${indexValue}`;
    const host = `hop${indexValue}.example.net`;
    lines.push(` ${indexValue}  ${host} (${address})  ${printed.join('  ')}`);
    const average = values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : null;
    expected.push({ index: indexValue, values, missing: probeCount - values.length, average });
  }
  const built = run(lines.join('\n'));
  let previous = null;
  let largest = null;
  for (const want of expected) {
    const got = built.hops[want.index - 1];
    assert.equal(got.index, want.index, `case ${caseIndex} hop order`);
    assert.equal(got.missing, want.missing, `case ${caseIndex} hop ${want.index} missing probes`);
    if (want.average === null) {
      assert.equal(got.average, null, `case ${caseIndex} hop ${want.index} should be silent`);
    } else {
      close(got.average, want.average, `case ${caseIndex} hop ${want.index} average (${want.values.join(',')})`);
      assert.ok(Math.abs(got.min - Math.min(...want.values)) <= 0.0015, `case ${caseIndex} hop ${want.index} minimum`);
      assert.ok(Math.abs(got.max - Math.max(...want.values)) <= 0.0015, `case ${caseIndex} hop ${want.index} maximum`);
    }
    const increase = want.average !== null && previous !== null ? want.average - previous : null;
    if (increase === null) {
      assert.equal(got.increase, null, `case ${caseIndex} hop ${want.index} increase`);
    } else {
      close(got.increase, increase, `case ${caseIndex} hop ${want.index} increase`);
      if (largest === null || increase > largest.delta) largest = { index: want.index, delta: increase };
    }
    if (want.average !== null) previous = want.average;
  }
  const answered = expected.reduce((sum, want) => sum + want.values.length, 0);
  const sent = expected.reduce((sum, want) => sum + want.values.length + want.missing, 0);
  assert.equal(built.result.probesAnswered, answered, `case ${caseIndex} answered probes`);
  assert.equal(built.result.probesSent, sent, `case ${caseIndex} sent probes`);
  close(built.result.lossPct, sent ? ((sent - answered) * 100) / sent : 0, `case ${caseIndex} loss`);
  if (largest === null) {
    assert.equal(built.result.largestIncrease, null, `case ${caseIndex} no increase`);
  } else {
    close(built.result.largestIncrease.delta, largest.delta, `case ${caseIndex} largest increase`);
    assert.equal(built.result.largestIncrease.index, largest.index, `case ${caseIndex} largest increase hop`);
  }
}

// --- Catalog cases replay through the same core. ---
const replay = (testCase) => {
  const output = C.build(testCase.input);
  for (const [key, want] of Object.entries(testCase.expected)) {
    const got = key in output.result ? output.result[key] : output.hops[0][key];
    if (typeof want === 'number' && typeof got === 'number') close(got, want, `${testCase.name} ${key}`);
    else assert.deepEqual(got, want, `${testCase.name} ${key}`);
  }
};
assert.ok(Array.isArray(entry.testCases) && entry.testCases.length >= 5, 'catalog cases');
for (const testCase of entry.testCases) replay(testCase);

// --- Catalog and page contract. ---
assert.equal(entry.category, 'IT & Networking');
assert.equal(entry.risk, 'low');
assert.equal(entry.listed, true);
assert.equal(entry.maturity, 'draft');
assert.ok(entry.sources.length >= 1 && entry.sources.every((source) => /^https:\/\//.test(source.url)));
for (const source of entry.sources) {
  assert.ok(source.title && source.title.length > 20, 'a source needs a specific title');
}
assert.match(entry.method, /probe/i);
assert.match(entry.guidance, /[Nn]othing|[Nn]o traceroute/);

assert.match(html, /<textarea id="in-output"/);
assert.match(html, /id="btn-analyze"[^>]*type="submit"/);
assert.match(html, /role="status" aria-live="polite"/);
assert.match(html, /id="hops-body"/);
assert.match(html, /id="hops-table"/);
assert.match(html, /<meta name="description" content="[^"]{80,}">/);
assert.match(html, /<script src="\/assets\/tools\.js"><\/script>/);
assert.match(html, /<script src="\/assets\/app\.js"><\/script>/);
assert.equal(/https?:\/\//.test(html), false, 'the page must not reference the network');
assert.equal(/<img|<iframe|fetch\(|XMLHttpRequest/.test(html), false, 'the page stays self-contained');
assert.match(html, /Ctrl|ctrlKey|metaKey/, 'the textarea offers a keyboard submit');
