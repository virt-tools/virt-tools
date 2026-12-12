/* Regression checks for the tc TBF Shaper Calculator: the rate-to-bytes
   conversion, the burst and limit products, the rate/HZ minimum, the packet
   counts, the queue drain time, the refusals and the page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'tc-tbf-shaper-calculator';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* tbf-shaper-core:start */';
const endMarker = '/* tbf-shaper-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const coreSource = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\.|localStorage|sessionStorage|fetch\(|XMLHttpRequest/.test(coreSource),
  'the core stays free of DOM, storage and network access');
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(coreSource + '\nmodule.exports = TBFShaperCore;', sandbox);
const C = sandbox.module.exports;

const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record missing');
assert.equal(record.name, 'tc TBF Shaper Calculator');
assert.equal(record.category, 'IT & Networking');
assert.equal(record.subcategory, 'Estimation & calculation');
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.equal(record.reviewedAt, null);
assert.equal(record.listed, true);
for (const tag of ['it-networking', 'networking', 'linux', 'traffic-control', 'qdisc', 'tbf', 'token-bucket', 'shaping', 'bandwidth', 'reference']) {
  assert.ok(record.tags.includes(tag), `tag ${tag}`);
}
assert.ok(record.aliases.length >= 8, 'aliases cover the search spellings');
assert.ok(record.method.length > 700, 'method records the units, products, minimum and limits');
assert.equal(record.sources.length, 1, 'one tc-tbf manual source');
assert.match(record.sources[0].url, /^https:\/\/man7\.org\/linux\/man-pages\/man8\/tc-tbf\.8\.html$/, 'source URL');

assert.equal(catalog.tools.length, 2908, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2646, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'IT & Networking').length, 73, 'IT & Networking count');
assert.equal(catalog.tools.filter((tool) => tool.slug === slug).length, 1, 'the slug appears once');

// The slug, name and aliases must not be shared with another record.
for (const tool of catalog.tools) {
  if (tool.slug === slug) continue;
  const others = [tool.slug, tool.name, ...(tool.aliases || [])].map((value) => value.toLowerCase());
  for (const value of [record.slug, record.name, ...record.aliases]) {
    assert.ok(!others.includes(value.toLowerCase()), `"${value}" collides with ${tool.slug}`);
  }
}

// ---- Every published catalog case replays through the shipped core.
const kinds = { golden: 0, boundary: 0, validation: 0 };
const failureOf = (input) => {
  try {
    C.decode(input);
  } catch (error) {
    return error.message;
  }
  return null;
};
const near = (got, want) => Math.abs(got - want) <= 1e-9 * Math.max(1, Math.abs(want));
for (const testCase of record.testCases) {
  kinds[testCase.kind] += 1;
  if (testCase.kind === 'validation') {
    assert.equal(failureOf(testCase.input), testCase.expectedError, `${testCase.name}: refusal text`);
    continue;
  }
  const result = C.decode(testCase.input);
  for (const [key, expected] of Object.entries(testCase.expected)) {
    if (typeof expected === 'number') {
      assert.ok(near(result[key], expected), `${testCase.name}: ${key} was ${result[key]}, wanted ${expected}`);
    } else {
      assert.equal(result[key], expected, `${testCase.name}: ${key}`);
    }
  }
}
assert.equal(kinds.golden, 8, 'eight golden cases');
assert.equal(kinds.boundary, 7, 'seven boundary cases');
assert.equal(kinds.validation, 11, 'eleven validation cases');
assert.equal(record.testCases.length, 26, 'twenty-six catalog cases');

// ---- The default sample's figures and the printed command.
const def = C.decode(C.DEFAULT_INPUT);
assert.equal(def.headline, '62,500 B burst');
assert.equal(def.burstBytes, 62500);
assert.equal(def.burstPackets, 41);
assert.equal(def.minBurstBytes, 50000);
assert.equal(def.limitBytes, 1250000);
assert.equal(def.limitPackets, 833);
assert.equal(def.queueMs, 100);
assert.equal(def.warningCodes, '');
assert.equal(def.command, 'tc qdisc replace dev <iface> root tbf rate 100mbit burst 62500 limit 1250000');

// ---- A bucket that is exactly one packet is allowed; one byte less warns.
const onePacket = C.decode({ rate: '1.2', rateUnit: 'mbit', mtu: '1500', burstMs: '10', queueMs: '10', hz: '250' });
assert.equal(onePacket.burstBytes, 1500);
assert.equal(onePacket.burstPackets, 1);
assert.equal(onePacket.warningCodes, '');

// ---- Rounding up lengthens the drain time the page reports.
const rounded = C.decode({ rate: '1', rateUnit: 'kbit', mtu: '68', burstMs: '1', queueMs: '1', hz: '1000' });
assert.equal(rounded.limitBytes, 1);
assert.equal(rounded.queueMs, 8);
assert.equal(rounded.warningCodes, 'burst_below_mtu');

// ---- Unit switching changes the byte rate by three orders of magnitude.
const kbit = C.decode({ rate: '1', rateUnit: 'kbit', mtu: '1500', burstMs: '1000', queueMs: '1000', hz: '100' });
const gbit = C.decode({ rate: '1', rateUnit: 'gbit', mtu: '1500', burstMs: '1000', queueMs: '1000', hz: '100' });
assert.equal(gbit.burstBytes, kbit.burstBytes * 1000000);

// ---- The page contract: labelled controls, no external assets and no network.
assert.match(html, /<form id="tbf-form" novalidate>/, 'form');
assert.match(html, /<label class="f" for="rate">/, 'rate label');
assert.match(html, /<label class="f" for="mtu">/, 'MTU label');
assert.match(html, /<label class="f" for="burst-ms">/, 'bucket window label');
assert.match(html, /<label class="f" for="queue-ms">/, 'queue limit label');
assert.match(html, /<select id="rate-unit"/, 'rate unit select');
assert.match(html, /<option value="mbit" selected>Mbit\/s<\/option>/, 'Mbit/s is the default unit');
assert.match(html, /<select id="hz"/, 'HZ select');
assert.match(html, /<button type="submit" class="primary" id="submit">/, 'submit button');
assert.match(html, /aria-live="polite"/, 'live result region');
assert.ok(!/\bsrc="https?:/.test(html), 'no external script');
assert.ok(!/\bhref="https?:/.test(html), 'no external link');
assert.ok(!/fetch\(|XMLHttpRequest|WebSocket/.test(html), 'no network calls');

// ---- Every element id the page script reads exists in the markup.
const ids = new Set(Array.from(html.matchAll(/id="([^"]+)"/g), (match) => match[1]));
for (const match of html.matchAll(/getElementById\("([^"]+)"\)/g)) {
  assert.ok(ids.has(match[1]), `missing element #${match[1]}`);
}
