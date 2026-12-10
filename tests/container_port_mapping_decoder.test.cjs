/* Container port mapping decoder: the short-syntax grammar restated from the
   Compose specification, the binding and privilege rules from the Docker port
   publishing page, an independent rebuild-and-compare sweep over generated
   mappings, the refusal cases, the catalog replay and the page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'container-port-mapping-decoder';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* port-map-core:start */';
const endMarker = '/* port-map-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(core), 'the core stays free of DOM access');
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = PortMap;', sandbox);
const C = sandbox.module.exports;

const plain = (value) => JSON.parse(JSON.stringify(value));
const run = (input) => plain(C.decode(input));
const failure = (input) => {
  try { run(input); } catch (error) { return error.message; }
  return null;
};

// ---- The grammar, restated: [IP:][HOST[-END]:]CONTAINER[-END][/tcp|udp].
assert.deepEqual(plain(C.PROTOCOLS), ['tcp', 'udp']);
assert.equal(C.DEFAULTS.spec, '127.0.0.1:8080:80');
assert.equal(C.rangeText({ from: 80, to: 80 }), '80');
assert.equal(C.rangeText({ from: 8000, to: 8003 }), '8000\u20138003');

// ---- The documented forms, decoded one at a time.
const golden = [
  // The default sample: loopback, 8080 on the host to 80 in the container.
  {
    input: { spec: '127.0.0.1:8080:80' },
    expected: {
      hostIp: '127.0.0.1', exposure: 'loopback', exposureText: 'This host only',
      bindText: 'loopback only (127.0.0.1)', hostText: '8080', containerText: '80',
      protocol: 'tcp', count: 1, ephemeral: false, warningCount: 0,
      mappingText: '8080 \u2192 80',
    },
  },
  // No host address: every address on the host, so the port leaves this machine.
  {
    input: { spec: '8080:80' },
    expected: {
      hostIp: null, exposure: 'all', bindText: 'every host address (0.0.0.0 and [::])',
      exposureText: 'Anywhere that reaches this host', hostText: '8080', containerText: '80',
      protocol: 'tcp', count: 1, ephemeral: false, warningCount: 1,
    },
  },
  // Container port only: the runtime allocates a host port at start.
  {
    input: { spec: '80' },
    expected: {
      hostIp: null, exposure: 'all', hostText: 'any free port', containerText: '80',
      protocol: 'tcp', count: 1, ephemeral: true, warningCount: 2,
      mappingText: 'any free port \u2192 80',
    },
  },
  // The protocol suffix.
  {
    input: { spec: '8080:80/udp' },
    expected: { protocol: 'udp', hostText: '8080', containerText: '80', count: 1, warningCount: 1 },
  },
  { input: { spec: '8080:80/TCP' }, expected: { protocol: 'tcp', warningCount: 1 } },
  // Equal ranges map n to n.
  {
    input: { spec: '8000-8003:8000-8003' },
    expected: {
      hostText: '8000\u20138003', containerText: '8000\u20138003', count: 4,
      hostFrom: 8000, hostTo: 8003, containerFrom: 8000, containerTo: 8003, warningCount: 1,
    },
  },
  {
    input: { spec: '9090-9091:8080-8081' },
    expected: { hostText: '9090\u20139091', containerText: '8080\u20138081', count: 2, warningCount: 1 },
  },
  // Bracketed IPv6, loopback and all-addresses forms.
  { input: { spec: '[::1]:8080:80' }, expected: { hostIp: '::1', exposure: 'loopback', warningCount: 0 } },
  { input: { spec: '[::]:8080:80' }, expected: { hostIp: '::', exposure: 'all-ipv6', warningCount: 1 } },
  { input: { spec: '0.0.0.0:8080:80' }, expected: { hostIp: '0.0.0.0', exposure: 'all-ipv4', warningCount: 1 } },
  // One named address is neither loopback nor all addresses.
  {
    input: { spec: '192.168.1.100:8080:80' },
    expected: {
      hostIp: '192.168.1.100', exposure: 'address',
      exposureText: 'What can reach 192.168.1.100', warningCount: 0,
    },
  },
  // A privileged host port warns; a privileged container port does not.
  { input: { spec: '80:8080' }, expected: { hostText: '80', containerText: '8080', warningCount: 2 } },
  { input: { spec: '49100:22' }, expected: { hostText: '49100', containerText: '22', warningCount: 1 } },
  // Loopback with no host port: both facts, one of them a warning.
  {
    input: { spec: '127.0.0.1::80' },
    expected: { hostIp: '127.0.0.1', hostText: 'any free port', ephemeral: true, warningCount: 1 },
  },
  // A wide range warns that every port has to be free.
  { input: { spec: '8000-8063:8000-8063' }, expected: { count: 64, warningCount: 2 } },
  // Surrounding whitespace is trimmed.
  { input: { spec: '  8080:80  ' }, expected: { hostText: '8080', containerText: '80', count: 1 } },
];
for (const { input, expected } of golden) {
  const result = run(input);
  for (const key of Object.keys(expected)) {
    assert.deepEqual(result[key], expected[key], JSON.stringify(input) + ' ' + key);
  }
  // The pair table always agrees with the headline count and stays in step.
  assert.equal(result.pairs.length, result.count, 'one pair per published port');
  for (let i = 0; i < result.pairs.length; i += 1) {
    const pair = result.pairs[i];
    assert.equal(pair.container, result.containerFrom + i, 'container ports are contiguous');
    if (pair.host !== null) assert.equal(pair.host, result.hostFrom + i, 'host ports are contiguous');
    else assert.equal(result.ephemeral, true, 'a missing host port is the ephemeral case');
  }
}

// ---- The refusal cases, each naming the field it refused.
const refusals = [
  [{ spec: '' }, 'Enter a port mapping such as 8080:80.'],
  [{ spec: '   ' }, 'Enter a port mapping such as 8080:80.'],
  [{ spec: '8080:/80' }, 'The protocol must be tcp or udp.'],
  [{ spec: '8080:' }, 'The container port is missing.'],
  [{ spec: '70000:80' }, 'The host port must be between 1 and 65535.'],
  [{ spec: '8080:70000' }, 'The container port must be between 1 and 65535.'],
  [{ spec: '0:80' }, 'The host port must be between 1 and 65535.'],
  [{ spec: '8180-8080:8080-8080' }, 'The host port starts at 8180, above the 8080 where its range ends.'],
  [{ spec: '8080-8081:80' }, 'The host range publishes 2 ports and the container range has 1; they must match, as in 8000-8003:8000-8003.'],
  [{ spec: '8080:80-83' }, 'The host range publishes 1 port and the container range has 4; they must match, as in 8000-8003:8000-8003.'],
  [{ spec: '8080:80/sctp' }, 'The protocol must be tcp or udp.'],
  [{ spec: '8080:80/tcp/udp' }, 'A port mapping carries at most one /protocol suffix.'],
  [{ spec: '8080:80/' }, 'Name the protocol after the slash: tcp or udp.'],
  [{ spec: '[::1:8080:80' }, 'Close the bracketed IPv6 address with ].'],
  [{ spec: '[10.0.0.1]:8080:80' }, 'The address in brackets is not an IPv6 address.'],
  [{ spec: '[::1]8080:80' }, 'Put a colon after the bracketed address, as in [::1]:8080:80.'],
  [{ spec: '::1:8080:80' }, 'Too many colon-separated parts: write [IP:]HOST:CONTAINER or CONTAINER, and wrap an IPv6 address in square brackets.'],
  [{ spec: '1.2.3.4.5:8080:80' }, "'1.2.3.4.5' is not an IPv4 address."],
  [{ spec: '256.0.0.1:8080:80' }, "'256.0.0.1' is not an IPv4 address."],
  [{ spec: 'abc:80' }, 'The host port must be a number between 1 and 65535, or a range like 8000-8003.'],
  [{ spec: '12345678901234567890:80' }, 'The host port must be a number between 1 and 65535, or a range like 8000-8003.'],
];
for (const [input, message] of refusals) {
  assert.equal(failure(input), message, JSON.stringify(input));
}

// ---- Independent rebuild: generate mappings, then predict the decode from the
// numbers alone and compare. Nothing here reuses the page's parser.
let swept = 0;
for (let host = 1; host <= 65535; host += 4093) {
  for (const span of [1, 3, 9]) {
    const container = 1024 + (span * 37) % 4096;
    const spec = `${host}-${host + span - 1}:${container}-${container + span - 1}`;
    const result = run({ spec });
    assert.equal(result.count, span, spec + ' count');
    assert.equal(result.hostFrom, host, spec + ' host start');
    assert.equal(result.hostTo, host + span - 1, spec + ' host end');
    assert.equal(result.containerFrom, container, spec + ' container start');
    assert.equal(result.containerTo, container + span - 1, spec + ' container end');
    assert.equal(result.pairs[0].host, host, spec + ' first pair');
    assert.equal(result.pairs[result.count - 1].host, host + span - 1, spec + ' last pair');
    assert.equal(result.protocol, 'tcp', spec + ' default protocol');
    assert.equal(result.ephemeral, false, spec + ' not ephemeral');
    if (host + span - 1 < 1024) assert.ok(result.warnings.some((line) => line.includes('privileged')), spec + ' privileged note');
    swept += 1;
  }
}
// Container-only ranges publish every container port on an allocated host port.
for (const [from, to] of [[1, 1], [80, 80], [3000, 3005], [50000, 50010]]) {
  const result = run({ spec: `${from}-${to}` });
  assert.equal(result.count, to - from + 1, `${from}-${to} count`);
  assert.equal(result.ephemeral, true, `${from}-${to} is ephemeral`);
  assert.equal(result.hostText, 'any free port');
  assert.ok(result.pairs.every((pair) => pair.host === null), `${from}-${to} has no host port`);
  assert.equal(result.pairs[0].container, from);
  assert.equal(result.pairs[result.count - 1].container, to);
}

// ---- Catalog: totals, the record and a replay of every declared case.
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record missing');
assert.equal(catalog.tools.length, 2873, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2612, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Developer').length, 72, 'Developer count');
assert.equal(record.name, 'Container Port Mapping Decoder');
assert.equal(record.category, 'Developer');
assert.equal(record.subcategory, 'Analysis & validation');
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.equal(record.reviewedAt, null);
assert.equal(record.listed, true);
for (const tag of ['docker', 'container', 'port', 'port-mapping', 'publish', 'compose']) {
  assert.ok(record.tags.includes(tag), 'tag ' + tag);
}
assert.ok(record.aliases.length >= 8, 'aliases cover the search spellings');
assert.ok(record.method.length > 1200, 'method records the grammar');
assert.ok(typeof record.guidance === 'string' && record.guidance.length > 60 && record.guidance.length < 500,
  'guidance states the limits and stays a banner');
assert.equal(record.sources.length, 3, 'three sources');
for (const source of record.sources) {
  assert.ok(source.url.startsWith('https://'), 'sources are https');
  assert.ok(source.title.length > 60, 'a source title says what it supports');
}
assert.ok(record.testCases.length >= 20, 'the record carries a full case set');
for (const testCase of record.testCases) {
  if (testCase.kind === 'refusal') {
    assert.equal(failure(testCase.input), testCase.expectedError, testCase.name);
  } else {
    const result = run(testCase.input);
    for (const key of Object.keys(testCase.expected)) {
      assert.deepEqual(result[key], testCase.expected[key], testCase.name + ' ' + key);
    }
  }
}

// ---- Page contract: one form, one control, the result, the pair table and the
// five documented forms.
assert.ok(html.includes('id="pm-form"'), 'form');
assert.ok(html.includes('id="spec"'), 'the control');
assert.ok(html.includes('aria-live="polite"'), 'the result is announced');
assert.ok(html.includes('id="pairs-body"'), 'the pair table body');
assert.ok(html.includes('id="reset"'), 'reset');
assert.ok(!/type="(?:number|range)"/.test(html), 'the mapping stays a text input');
assert.equal((html.match(/<tr><td class="mono">/g) || []).length, 5, 'the five documented forms');

console.log('container port mapping decoder: ' + record.testCases.length + ' catalog cases, '
  + golden.length + ' golden, ' + refusals.length + ' refusals, ' + swept + ' generated ranges');
