/* Regression checks for the ping output core and its catalog cases. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'ping-output-analyzer';
const html = fs.readFileSync(path.join(root, `frontend/tools/${slug}/index.html`), 'utf8');
const startMarker = '/* ping-output-core:start */';
const endMarker = '/* ping-output-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'ping output core markers missing');
const core = html.slice(start, end + endMarker.length);
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = PingOutputCore;', sandbox);
const C = sandbox.module.exports;

const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
assert.equal(catalog.tools.length, 2792, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2531, 'public tools');
const matches = catalog.tools.filter((tool) => tool.slug === slug);
assert.equal(matches.length, 1, 'catalog slug must exist exactly once');
const entry = matches[0];

const run = (text) => C.build({ text });
const close = (actual, expected, message) => assert.ok(Math.abs(actual - expected) <= 0.0015,
  `${message}: ${actual} != ${expected}`);

// --- Fixed fixtures, checked against an independent parser of the same text. ---
const local = [
  'PING 127.0.0.1 (127.0.0.1) 56(84) bytes of data.',
  '64 bytes from 127.0.0.1: icmp_seq=1 ttl=64 time=0.048 ms',
  '64 bytes from 127.0.0.1: icmp_seq=2 ttl=64 time=0.052 ms',
  '64 bytes from 127.0.0.1: icmp_seq=3 ttl=64 time=0.047 ms',
  '64 bytes from 127.0.0.1: icmp_seq=4 ttl=64 time=0.050 ms',
  '64 bytes from 127.0.0.1: icmp_seq=5 ttl=64 time=0.053 ms',
  '',
  '--- 127.0.0.1 ping statistics ---',
  '5 packets transmitted, 5 received, 0% packet loss, time 4005ms',
  'rtt min/avg/max/mdev = 0.047/0.050/0.053/0.002 ms',
  ''
].join('\n');
const localResult = run(local).primary;
assert.equal(localResult.target, '127.0.0.1');
assert.equal(localResult.address, '127.0.0.1');
assert.equal(localResult.sent, 5);
assert.equal(localResult.received, 5);
assert.equal(localResult.lossPct, 0);
assert.equal(localResult.rtt.source, 'replies');
close(localResult.rtt.min, 0.047, 'local min');
close(localResult.rtt.avg, 0.05, 'local avg');
close(localResult.rtt.max, 0.053, 'local max');
close(localResult.rtt.stddev, 0.002, 'local mdev');
close(localResult.jitter.mean, 0.0035, 'local mean change');
close(localResult.jitter.max, 0.005, 'local max change');
assert.equal(localResult.ttl.min, 64);
assert.equal(localResult.ttl.max, 64);
assert.equal(localResult.warnings.length, 0, 'a clean run must not warn');

const mac = [
  'PING 198.51.100.9 (198.51.100.9): 56 data bytes',
  '64 bytes from 198.51.100.9: icmp_seq=0 ttl=57 time=18.210 ms',
  'Request timeout for icmp_seq 1',
  '64 bytes from 198.51.100.9: icmp_seq=2 ttl=57 time=18.640 ms',
  '64 bytes from 198.51.100.9: icmp_seq=3 ttl=57 time=18.400 ms',
  '',
  '--- 198.51.100.9 ping statistics ---',
  '4 packets transmitted, 3 packets received, 25.0% packet loss',
  'round-trip min/avg/max/stddev = 18.210/18.417/18.640/0.176 ms',
  ''
].join('\n');
const macResult = run(mac).primary;
assert.equal(macResult.sent, 4);
assert.equal(macResult.received, 3);
assert.equal(macResult.lossPct, 25);
assert.equal(macResult.timeouts.length, 1, 'the macOS timeout line must be a timeout');
close(macResult.rtt.min, 18.21, 'mac min');
close(macResult.rtt.avg, 18.4167, 'mac avg');
close(macResult.rtt.max, 18.64, 'mac max');
close(macResult.rtt.stddev, 0.176, 'mac stddev');

const win = [
  'Pinging 192.0.2.44 with 32 bytes of data:',
  'Reply from 192.0.2.44: bytes=32 time=14ms TTL=54',
  'Reply from 192.0.2.44: bytes=32 time<1ms TTL=54',
  'Request timed out.',
  'Reply from 192.0.2.44: bytes=32 time=15ms TTL=54',
  '',
  'Ping statistics for 192.0.2.44:',
  '    Packets: Sent = 4, Received = 3, Lost = 1 (25% loss),',
  'Approximate round trip times in milli-seconds:',
  '    Minimum = 1ms, Maximum = 15ms, Average = 10ms',
  ''
].join('\n');
const winResult = run(win).primary;
assert.equal(winResult.sent, 4);
assert.equal(winResult.received, 3);
assert.equal(winResult.lossPct, 25);
assert.equal(winResult.rough, 1, 'time<1ms must be flagged');
close(winResult.rtt.min, 1, 'windows min');
close(winResult.rtt.avg, 10, 'windows avg');
close(winResult.rtt.max, 15, 'windows max');
close(winResult.rtt.stddev, 6.377, 'windows stddev');
assert.equal(winResult.ttl.min, 54);

const german = run('Ping wird ausgeführt für 10.0.0.5 mit 32 Bytes Daten:\n'
  + 'Antwort von 10.0.0.5: Bytes=32 Zeit=9ms TTL=64\n'
  + 'Antwort von 10.0.0.5: Bytes=32 Zeit=10ms TTL=64\n').primary;
assert.equal(german.target, '10.0.0.5');
assert.equal(german.received, 2);
close(german.rtt.avg, 9.5, 'german avg');

const spanish = run('Haciendo ping a 10.0.0.6 con 32 bytes de datos:\n'
  + 'Respuesta desde 10.0.0.6: bytes=32 tiempo=7ms TTL=63\n'
  + 'Respuesta desde 10.0.0.6: bytes=32 tiempo=8ms TTL=63\n').primary;
assert.equal(spanish.target, '10.0.0.6');
assert.equal(spanish.received, 2);
close(spanish.rtt.avg, 7.5, 'spanish avg');

const quiet = run('PING 127.0.0.1 (127.0.0.1) 56(84) bytes of data.\n'
  + '\n--- 127.0.0.1 ping statistics ---\n'
  + '4 packets transmitted, 4 received, 0% packet loss, time 3058ms\n'
  + 'rtt min/avg/max/mdev = 0.037/0.067/0.147/0.046 ms\n').primary;
assert.equal(quiet.rtt.source, 'summary', 'a quiet run must use the printed statistics');
assert.equal(quiet.jitter, null);
assert.ok(quiet.warnings.some((line) => line.includes('No reply lines were pasted')));

const replyOnly = run('64 bytes from 10.1.2.3: icmp_seq=1 ttl=63 time=1.200 ms\n'
  + '64 bytes from 10.1.2.3: icmp_seq=2 ttl=63 time=1.300 ms\n'
  + '64 bytes from 10.1.2.3: icmp_seq=4 ttl=63 time=1.500 ms\n').primary;
assert.equal(replyOnly.target, null, 'reply lines alone carry no target');
assert.equal(replyOnly.sent, 4, 'the gap in sequence numbers must count as a missing packet');
assert.equal(replyOnly.received, 3);
assert.equal(replyOnly.lossPct, 25);

const duplicate = run('PING 203.0.113.9 (203.0.113.9) 56(84) bytes of data.\n'
  + '64 bytes from 203.0.113.9: icmp_seq=1 ttl=57 time=5.100 ms (DUP!)\n'
  + '64 bytes from 203.0.113.9: icmp_seq=1 ttl=57 time=5.200 ms\n'
  + '\n--- 203.0.113.9 ping statistics ---\n'
  + '2 packets transmitted, 2 received, 0% packet loss\n'
  + 'rtt min/avg/max/mdev = 5.100/5.150/5.200/0.050 ms\n').primary;
assert.equal(duplicate.dups, 1);
assert.equal(duplicate.sent, 2);

const ttlChange = run('PING 203.0.113.5 (203.0.113.5) 56(84) bytes of data.\n'
  + '64 bytes from 203.0.113.5: icmp_seq=1 ttl=57 time=8.420 ms\n'
  + '64 bytes from 203.0.113.5: icmp_seq=2 ttl=56 time=8.510 ms\n').primary;
assert.equal(ttlChange.ttl.min, 56);
assert.equal(ttlChange.ttl.max, 57);
assert.ok(ttlChange.warnings.some((line) => line.includes('TTL changed')));

const twoRuns = run(local + '\n' + 'PING ::1 (::1) 56 data bytes\n'
  + '64 bytes from ::1: icmp_seq=1 ttl=64 time=0.036 ms\n');
assert.equal(twoRuns.runs.length, 2, 'both runs must be kept');
assert.ok(twoRuns.warnings.some((line) => line.includes('2 ping runs')));

const allLost = run('PING 192.0.2.1 (192.0.2.1) 56(84) bytes of data.\n'
  + '\n--- 192.0.2.1 ping statistics ---\n'
  + '3 packets transmitted, 0 received, 100% packet loss, time 2040ms\n');
assert.equal(allLost.primary.rtt, null);
assert.equal(allLost.primary.lossPct, 100);
assert.equal(allLost.primary.warnings.length, 1, 'a total loss must warn once');

const unreachable = run('PING 192.168.7.1 (192.168.7.1) 56(84) bytes of data.\n'
  + 'From 192.168.1.1 icmp_seq=1 Destination Host Unreachable\n'
  + 'From 192.168.1.1 icmp_seq=2 Destination Host Unreachable\n'
  + '\n--- 192.168.7.1 ping statistics ---\n'
  + '2 packets transmitted, 0 received, +2 errors, 100% packet loss, time 1010ms\n').primary;
assert.equal(unreachable.failures.length, 2, 'ICMP errors are not replies');
assert.equal(unreachable.sent, 2);

const pending = run('PING 192.0.2.1 (192.0.2.1) 56(84) bytes of data.\n'
  + 'no answer yet for icmp_seq=1\nno answer yet for icmp_seq=2\nno answer yet for icmp_seq=3\n').primary;
assert.equal(pending.sent, 3, 'the sequence span gives the sent count');
assert.equal(pending.received, 0);
assert.equal(pending.pending.length, 3);

const truncated = run(local.replace('5 packets transmitted, 5 received', '6 packets transmitted, 6 received'));
assert.ok(truncated.primary.warnings.some((line) => line.includes('disagree') || line.includes('counts 6 replies')));

// A refusal is a refusal: these must throw rather than report an empty run.
for (const text of ['', '   \n', 'hello world\nthis is not a ping\n',
  'PING 203.0.113.5 (203.0.113.5) 56(84) bytes of data.\n',
  '--- 203.0.113.5 ping statistics ---\n0 packets transmitted, 0 received, 100% packet loss\n']) {
  assert.throws(() => run(text), /Paste the output|No ping output|no packets transmitted/, `refusal for ${JSON.stringify(text.slice(0, 40))}`);
}

// --- Structural sweep: generated runs must satisfy the arithmetic they report. ---
let swept = 0;
for (let sent = 1; sent <= 40; sent += 1) {
  const values = [];
  const lines = [];
  for (let seq = 1; seq <= sent; seq += 1) {
    const value = Math.round((3 + ((seq * 37 + sent * 11) % 90) / 7) * 1000) / 1000;
    values.push(value);
    lines.push(`64 bytes from 203.0.113.${seq}: icmp_seq=${seq} ttl=57 time=${value.toFixed(3)} ms`);
  }
  const text = `PING 203.0.113.${sent} (203.0.113.${sent}) 56(84) bytes of data.\n${lines.join('\n')}\n`
    + `\n--- 203.0.113.${sent} ping statistics ---\n`
    + `${sent} packets transmitted, ${sent} received, 0% packet loss\n`;
  const result = run(text).primary;
  assert.equal(result.sent, sent, `sweep ${sent} sent`);
  assert.equal(result.received, sent, `sweep ${sent} received`);
  assert.equal(result.lossPct, 0, `sweep ${sent} loss`);
  assert.equal(result.replies.length, sent);
  const mean = values.reduce((sum, value) => sum + value, 0) / sent;
  const variance = values.reduce((sum, value) => sum + (value - mean) ** 2, 0) / sent;
  close(result.rtt.min, Math.min(...values), `sweep ${sent} min`);
  close(result.rtt.max, Math.max(...values), `sweep ${sent} max`);
  close(result.rtt.avg, mean, `sweep ${sent} avg`);
  close(result.rtt.stddev, Math.sqrt(variance), `sweep ${sent} stddev`);
  assert.ok(result.rtt.min <= result.rtt.avg && result.rtt.avg <= result.rtt.max, `sweep ${sent} order`);
  if (sent > 1) {
    let changes = 0;
    for (let index = 1; index < values.length; index += 1) changes += Math.abs(values[index] - values[index - 1]);
    close(result.jitter.mean, changes / (sent - 1), `sweep ${sent} mean change`);
  } else {
    assert.equal(result.jitter, null, 'one reply has no change to report');
  }
  swept += 1;
}
assert.ok(swept >= 40, `sweep too small: ${swept}`);

// --- Catalog case replay. ---
assert.ok(Array.isArray(entry.testCases) && entry.testCases.length > 0, 'catalog cases missing');
let golden = 0;
let boundary = 0;
let validation = 0;
for (const testCase of entry.testCases) {
  if (testCase.kind === 'validation') {
    validation += 1;
    assert.throws(() => run(testCase.input.text), (error) => {
      assert.equal(error.message, testCase.expectedError, `${testCase.name}: wrong message`);
      return true;
    }, `${testCase.name}: expected a refusal`);
    continue;
  }
  if (testCase.kind === 'golden') golden += 1;
  else if (testCase.kind === 'boundary') boundary += 1;
  else assert.fail(`${testCase.name}: unknown kind ${testCase.kind}`);
  const result = run(testCase.input.text);
  const primary = result.primary;
  const expected = testCase.expected;
  assert.equal(result.runs.length, expected.runs, `${testCase.name}: run count`);
  assert.equal(primary.sent, expected.sent, `${testCase.name}: sent`);
  assert.equal(primary.received, expected.received, `${testCase.name}: received`);
  close(primary.lossPct, expected.lossPct, `${testCase.name}: loss`);
  if (expected.min === null) {
    assert.equal(primary.rtt, null, `${testCase.name}: expected no latency`);
  } else {
    close(primary.rtt.min, expected.min, `${testCase.name}: min`);
    close(primary.rtt.avg, expected.avg, `${testCase.name}: avg`);
    close(primary.rtt.max, expected.max, `${testCase.name}: max`);
    close(primary.rtt.stddev, expected.stddev, `${testCase.name}: stddev`);
  }
}
assert.equal(golden, 9);
assert.equal(boundary, 9);
assert.equal(validation, 5);
assert.equal(entry.testCases.length, 23);

// --- Static offline, accessibility and DOM-wiring contract. ---
assert.ok(!/fetch\(|XMLHttpRequest|localStorage|sessionStorage|indexedDB|navigator\.clipboard/.test(html), 'no network or storage');
assert.ok(!/<script[^>]+src="https?:/i.test(html), 'no remote scripts');
assert.ok(!/<link[^>]+href="https?:/i.test(html), 'no remote styles');
assert.ok(!/\son[a-z]+\s*=/i.test(html), 'no inline event handlers');
assert.ok(!/\beval\(|new Function/.test(html), 'no dynamic code evaluation');
assert.ok(!/document\.|window\./.test(core), 'the core stays free of DOM access');
assert.ok(html.includes('<form id="ping-form"'), 'form missing');
assert.ok(html.includes('aria-live="polite"'), 'live result missing');
assert.ok(html.includes('role="status"'), 'status role missing');
assert.ok(html.includes('@media(max-width:640px)'), 'mobile breakpoint missing');
assert.ok(html.includes('@media(max-width:560px)'), 'stacked table breakpoint missing');
assert.ok(html.includes('min-height:44px'), '44 px controls required');
for (const id of ['in-output']) {
  assert.ok(html.includes(`id="${id}"`), `control ${id} missing`);
  assert.ok(html.includes(`for="${id}"`), `label ${id} missing`);
}
for (const id of ['preset-healthy', 'preset-loss', 'btn-analyze', 'btn-reset', 'chart', 'runs-table', 'replies-table']) {
  assert.ok(html.includes(`id="${id}"`), `element ${id} missing`);
}
const ids = Array.from(html.matchAll(/\sid="([^"]+)"/g), (match) => match[1]);
assert.equal(new Set(ids).size, ids.length, 'duplicate HTML id');
for (const match of html.matchAll(/getElementById\('([^']+)'\)/g)) {
  assert.ok(ids.includes(match[1]), `script references missing id ${match[1]}`);
}
assert.ok(html.includes('src="/assets/theme-init.js"'), 'theme bootstrap missing');
assert.ok(html.includes('href="/assets/style.css"'), 'shared stylesheet missing');
assert.ok(html.includes('src="/assets/tools.js"') && html.includes('src="/assets/app.js"'), 'shared scripts missing');

// --- Catalog record contract. ---
assert.equal(entry.name, 'Ping Output Analyzer');
assert.equal(entry.category, 'IT & Networking');
assert.equal(entry.subcategory, 'Analysis & validation');
assert.equal(entry.risk, 'low');
assert.equal(entry.maturity, 'draft');
assert.equal(entry.reviewedAt, null);
assert.equal(entry.listed, true);
assert.equal(entry.sources.length, 2);
assert.ok(entry.sources.every((source) => /^https:\/\//.test(source.url)), 'sources need URLs');
assert.ok(entry.method.includes('mdev') && entry.method.includes('timed out'), 'method must name the mdev definition and the timeout line');
assert.equal(new Set(entry.tags).size, entry.tags.length, 'duplicate tags');
assert.equal(new Set(entry.aliases).size, entry.aliases.length, 'duplicate aliases');
for (const value of [entry.slug, entry.name]) {
  const key = value.toLowerCase();
  const clash = catalog.tools.filter((tool) => tool.slug !== slug
    && (tool.slug.toLowerCase() === key || tool.name.toLowerCase() === key));
  assert.equal(clash.length, 0, `${value} clashes with ${clash.map((tool) => tool.slug).join(', ')}`);
}
const owners = new Map();
for (const tool of catalog.tools) {
  for (const alias of tool.aliases || []) {
    const key = alias.toLowerCase();
    if (!owners.has(key)) owners.set(key, new Set());
    owners.get(key).add(tool.slug);
  }
}
for (const alias of entry.aliases) {
  assert.deepEqual([...owners.get(alias.toLowerCase())], [slug], `alias ${alias} must belong only to ${slug}`);
}
const pageDirs = fs.readdirSync(path.join(root, 'frontend', 'tools'), { withFileTypes: true })
  .filter((item) => item.isDirectory()).length;
assert.equal(catalog.tools.filter((tool) => tool.listed !== false).length, pageDirs);

console.log(`ping output: 13 fixtures, ${swept} sweep runs, ${golden} golden, ${boundary} boundary, ${validation} validation checks passed`);
