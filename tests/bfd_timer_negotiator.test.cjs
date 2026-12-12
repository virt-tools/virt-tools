/* BFD timer negotiator: an independent endpoint model of RFC 5880 timer
   negotiation, a grid sweep with the invariants the RFC sentences imply,
   the refusals, the catalog cases, the uniqueness guards and the page
   contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'bfd-timer-negotiator';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record exists');

const startMarker = '/* bfd-timers-core:start */';
const endMarker = '/* bfd-timers-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(core), 'the core stays free of DOM access');
const sandbox = { Math, Number, String, Object, JSON, RegExp, Array, Error, module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = BfdTimersCore;', sandbox);
const C = sandbox.module.exports;

const plain = (value) => JSON.parse(JSON.stringify(value));
const run = (input) => plain(C.analyze(input));
const failure = (input) => {
  try { run(input); } catch (error) { return error.message; }
  return null;
};
const pick = (object, dotted) => dotted.split('.').reduce((value, key) => (value == null ? value : value[key]), object);
const both = (tx, rx, mult) => ({ local: { tx: String(tx), rx: String(rx), mult: String(mult) },
  remote: { tx: String(tx), rx: String(rx), mult: String(mult) }, mode: 'async' });
// Microseconds to the millisecond string the page accepts.
const ms = (micros) => (micros / 1000).toFixed(3).replace(/\.?0+$/, '');

// ---- Exported contract.
assert.deepEqual(Object.keys(C).sort(),
  ['COMMON_US', 'DEFAULTS', 'LIMITS', 'MESSAGES', 'SAMPLE', 'analyze', 'formatMs', 'nextCommon',
    'parseMicros', 'parseMult']);
assert.equal(C.DEFAULTS.local.tx, 50);
assert.equal(C.DEFAULTS.mode, 'async');
assert.equal(C.LIMITS.maxMicros, 4294967295);

// ---- The common interval set, copied from RFC 7419 section 3 (in microseconds).
const RFC7419_US = [3300, 10000, 20000, 50000, 100000, 1000000, 10000000];
assert.deepEqual(Array.from(C.COMMON_US), RFC7419_US, 'the common interval set matches the RFC');

// ---- An endpoint model written from the RFC prose rather than from the page.
// Each endpoint advertises a desired transmit interval, a required receive
// interval and a detection multiplier. A side sends at the larger of its own
// desired interval and the peer's requirement; a peer requirement of zero
// silences it. In asynchronous mode a side times the peer out with the peer's
// multiplier against what the peer actually transmits, and in demand mode
// with its own multiplier against its own transmission rate.
const endpoint = (desired, required, mult) => ({ desired, required, mult });
function model(a, b, mode) {
  // The interval a side is expected to send at: the larger of its own desire
  // and the peer's requirement. Silence is a transmission rule, not a change
  // to the interval used in the detection arithmetic.
  const agreed = (side, peer) => Math.max(side.desired, peer.required);
  const transmits = (side, peer) => (peer.required === 0 ? null : agreed(side, peer));
  const detection = (side, peer) => (mode === 'demand'
    ? side.mult * agreed(side, peer)
    : peer.mult * agreed(peer, side));
  const jitter = (side, peer) => {
    const rate = transmits(side, peer);
    if (rate === null) return [null, null];
    return [Math.floor((rate * 3) / 4 + 0.5), side.mult === 1 ? Math.floor((rate * 9) / 10 + 0.5) : rate];
  };
  const aRate = transmits(a, b);
  const bRate = transmits(b, a);
  return {
    local: { transmitUs: aRate, detectionUs: detection(a, b), jitter: jitter(a, b) },
    remote: { transmitUs: bRate, detectionUs: detection(b, a) },
    commonInterval: RFC7419_US.includes(aRate) && RFC7419_US.includes(bRate),
    symmetric: aRate !== null && aRate === bRate,
  };
}

// ---- Grid sweep across the plausible timer range, both modes, both fields.
const INTERVALS = [1, 3300, 10000, 37000, 50000, 100000, 1000000, 4294967295];
const MULTIPLIERS = [1, 2, 3, 5, 255];
let sweep = 0;
for (const mode of ['async', 'demand']) {
  for (const ltx of INTERVALS) {
    for (const lrx of [...INTERVALS, 0]) {
      for (const rtx of INTERVALS) {
        for (const rrx of [...INTERVALS, 0]) {
          for (const lmult of MULTIPLIERS) {
            const rmult = MULTIPLIERS[(lmult + mode.length) % MULTIPLIERS.length];
            const local = endpoint(ltx, lrx, lmult);
            const remote = endpoint(rtx, rrx, rmult);
            const input = {
              local: { tx: ms(ltx), rx: ms(lrx), mult: String(lmult) },
              remote: { tx: ms(rtx), rx: ms(rrx), mult: String(rmult) },
              mode,
            };
            const actual = run(input);
            const expected = model(local, remote, mode);
            const where = `ltx=${ltx} lrx=${lrx} rtx=${rtx} rrx=${rrx} lmult=${lmult} rmult=${rmult} ${mode}`;
            assert.equal(actual.mode, mode, where);
            assert.equal(actual.local.transmitUs, expected.local.transmitUs, 'local transmit ' + where);
            assert.equal(actual.remote.transmitUs, expected.remote.transmitUs, 'remote transmit ' + where);
            assert.equal(actual.local.detectionUs, expected.local.detectionUs, 'local detection ' + where);
            assert.equal(actual.remote.detectionUs, expected.remote.detectionUs, 'remote detection ' + where);
            assert.deepEqual([actual.local.jitterLowUs, actual.local.jitterHighUs], expected.local.jitter,
              'jitter ' + where);
            assert.equal(actual.commonInterval, expected.commonInterval, 'common flag ' + where);
            assert.equal(actual.symmetric, expected.symmetric, 'symmetry flag ' + where);
            // The RFC sentences, stated as invariants on the result itself.
            if (actual.local.transmitUs !== null) {
              assert.ok(actual.local.transmitUs >= ltx, 'transmit is at least the desired rate ' + where);
              assert.ok(actual.local.transmitUs >= rrx, 'transmit is at least the peer requirement ' + where);
              assert.equal(actual.local.detectionUs,
                mode === 'demand'
                  ? lmult * Math.max(ltx, rrx)
                  : rmult * Math.max(lrx, rtx),
                'detection uses the multiplier of whoever counts ' + where);
              const measured = mode === 'demand' ? actual.local.transmitUs : actual.remote.transmitUs;
              if (measured !== null) {
                assert.ok(actual.local.detectionUs >= measured,
                  'detection covers at least one measured interval ' + where);
              }
              assert.ok(actual.local.jitterLowUs >= Math.floor(actual.local.transmitUs * 0.75),
                'jitter floor ' + where);
            } else {
              assert.equal(actual.local.jitterLowUs, null, 'silent direction has no jitter ' + where);
            }
            sweep += 1;
          }
        }
      }
    }
  }
}
assert.ok(sweep > 3000, 'the sweep is broad: ' + sweep);

// ---- Raising the peer's requirement never speeds up the local sender.
assert.equal(run({ local: { tx: '20', rx: '20', mult: '3' },
  remote: { tx: '50', rx: '0', mult: '3' }, mode: 'async' }).local.transmitUs, null,
'a peer requirement of zero silences the sender');
let previousRate = 0;
for (const rrx of [1, 3300, 10000, 50000, 1000000]) {
  const data = run({ local: { tx: '20', rx: '20', mult: '3' },
    remote: { tx: '50', rx: ms(rrx), mult: '3' }, mode: 'async' });
  assert.ok(data.local.transmitUs >= previousRate, 'monotonic in the peer requirement at ' + rrx);
  previousRate = data.local.transmitUs;
}

// ---- Published arithmetic: the three-times-fifty-millisecond default.
const classic = run(both(50, 50, 3));
assert.equal(classic.local.transmitUs, 50000);
assert.equal(classic.local.detectionUs, 150000);
assert.deepEqual([classic.local.jitterLowUs, classic.local.jitterHighUs], [37500, 50000]);
assert.equal(C.formatMs(classic.local.detectionUs), '150 ms');
assert.equal(C.formatMs(3300), '3.3 ms');
assert.equal(C.formatMs(1000000), '1,000 ms');
assert.equal(C.formatMs(1), '0.001 ms');
assert.equal(C.formatMs(null), 'none');

// ---- Rounding the millisecond input into whole microseconds.
assert.equal(C.parseMicros('3.3'), 3300);
assert.equal(C.parseMicros('0.001'), 1);
assert.equal(C.parseMicros('10000'), 10000000);
assert.equal(C.parseMicros('0', true), 0);
assert.equal(C.parseMicros('4294967.295'), 4294967295);

// ---- Mode changes the detection formula, not the transmission rate.
const demand = run({ local: { tx: '100', rx: '100', mult: '5' },
  remote: { tx: '100', rx: '100', mult: '2' }, mode: 'demand' });
assert.equal(demand.local.transmitUs, 100000);
assert.equal(demand.local.detectionUs, 500000, 'demand uses the local multiplier');
assert.equal(demand.remote.detectionUs, 200000, 'demand uses the neighbour multiplier for its own side');
const asyncSame = run({ local: { tx: '100', rx: '100', mult: '5' },
  remote: { tx: '100', rx: '100', mult: '2' }, mode: 'async' });
assert.equal(asyncSame.local.detectionUs, 200000, 'asynchronous uses the neighbour multiplier');
assert.equal(asyncSame.remote.detectionUs, 500000);

// ---- Notes: silence, asymmetry, the common set, the narrow band, the polls.
const silentNote = run(both(50, 50, 3));
assert.equal(silentNote.notes.filter((note) => note.level === 'warn').length, 0, 'the defaults are clean');
const silent = run({ local: { tx: '50', rx: '50', mult: '3' },
  remote: { tx: '50', rx: '0', mult: '3' }, mode: 'async' });
assert.equal(silent.local.transmitUs, null);
assert.ok(silent.notes.some((note) => note.level === 'warn' && /must not send periodic/.test(note.text)));
const odd = run(both(37, 37, 3));
assert.equal(odd.commonInterval, false);
assert.ok(odd.notes.some((note) => /not in the RFC 7419 common interval set/.test(note.text)));
assert.ok(odd.notes.some((note) => /settle at 50 ms/.test(note.text)));
const asymmetric = run({ local: { tx: '50', rx: '200', mult: '3' },
  remote: { tx: '50', rx: '10', mult: '3' }, mode: 'async' });
assert.equal(asymmetric.symmetric, false);
assert.ok(asymmetric.notes.some((note) => /different intervals/.test(note.text)));
const narrow = run(both(50, 50, 1));
assert.ok(narrow.notes.some((note) => /Detect Multiplier is 1/.test(note.text)));
assert.equal(narrow.local.jitterHighUs, 45000);
assert.ok(classic.notes.some((note) => /Poll Sequence/.test(note.text)));
assert.ok(run({ ...both(50, 50, 3), mode: 'demand' }).notes.some((note) => /Demand mode/.test(note.text)));

// ---- Refusals.
assert.equal(failure({ local: { tx: '', rx: '50', mult: '3' },
  remote: { tx: '50', rx: '50', mult: '3' }, mode: 'async' }), C.MESSAGES.empty);
assert.equal(failure({ local: { tx: '0', rx: '50', mult: '3' },
  remote: { tx: '50', rx: '50', mult: '3' }, mode: 'async' }), C.MESSAGES.zeroTx);
assert.equal(failure({ local: { tx: '-5', rx: '50', mult: '3' },
  remote: { tx: '50', rx: '50', mult: '3' }, mode: 'async' }), C.MESSAGES.negative);
assert.equal(failure({ local: { tx: '50x', rx: '50', mult: '3' },
  remote: { tx: '50', rx: '50', mult: '3' }, mode: 'async' }), C.MESSAGES.badNumber);
assert.equal(failure({ local: { tx: '50', rx: '50', mult: '0' },
  remote: { tx: '50', rx: '50', mult: '3' }, mode: 'async' }), C.MESSAGES.badMult);
assert.equal(failure({ local: { tx: '50', rx: '50', mult: '256' },
  remote: { tx: '50', rx: '50', mult: '3' }, mode: 'async' }), C.MESSAGES.badMult);
assert.equal(failure({ local: { tx: '5000000', rx: '50', mult: '3' },
  remote: { tx: '50', rx: '50', mult: '3' }, mode: 'async' }), C.MESSAGES.tooLarge);
assert.ok(C.nextCommon(37000) === 50000 && C.nextCommon(3300) === 3300, 'common interval ladder');

// ---- Catalog cases.
assert.equal(record.testCases.length, 20, 'the record ships twenty cases');
let counts = { golden: 0, boundary: 0, validation: 0 };
let checked = 0;
for (const testCase of record.testCases) {
  counts[testCase.kind] += 1;
  const message = failure(testCase.input);
  if (testCase.expectedError) {
    assert.equal(message, testCase.expectedError, testCase.name);
    continue;
  }
  assert.equal(message, null, testCase.name + ' should negotiate: ' + message);
  const result = run(testCase.input);
  for (const [target, expected] of Object.entries(testCase.expected)) {
    const actual = pick(result, target);
    if (typeof expected === 'number' && typeof actual === 'number') {
      assert.ok(Math.abs(actual - expected) <= 1e-9 * Math.max(1, Math.abs(expected)),
        `${testCase.name}: ${target} ${actual} vs ${expected}`);
    } else {
      assert.equal(actual, expected, `${testCase.name}: ${target}`);
    }
    checked += 1;
  }
}
assert.deepEqual(counts, { golden: 6, boundary: 7, validation: 7 }, 'case mix');

// ---- Counts the release ships.
assert.equal(catalog.tools.length, 2914, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2652, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Networking').length, 74, 'Networking count');

// ---- Uniqueness: no other record shares the slug, name, alias or tag set.
const others = catalog.tools.filter((tool) => tool.slug !== slug);
assert.ok(!others.some((tool) => tool.slug === slug));
assert.ok(!others.some((tool) => tool.name.toLowerCase() === record.name.toLowerCase()));
const aliases = new Set(others.flatMap((tool) => (tool.aliases || []).map((alias) => alias.toLowerCase())));
for (const alias of record.aliases) assert.ok(!aliases.has(alias.toLowerCase()), 'alias reused: ' + alias);
const tagSets = new Set(others.map((tool) => (tool.tags || []).slice().sort().join('|')));
assert.ok(!tagSets.has(record.tags.slice().sort().join('|')), 'the tag set is reused');
const conversions = JSON.parse(fs.readFileSync(path.join(root, 'data/generated-conversion-tools.json'), 'utf8'));
assert.ok(JSON.stringify(conversions).indexOf(slug) === -1, 'not a conversion redirect');
const workbenches = JSON.parse(fs.readFileSync(path.join(root, 'data/formula-workbenches.json'), 'utf8'));
assert.ok(JSON.stringify(workbenches).indexOf(slug) === -1, 'not a formula workbench');
for (const concept of ['bfd', 'bidirectional forwarding', 'detect multiplier', 'timer negotiation']) {
  const clash = others.filter((tool) => (tool.slug + ' ' + tool.name + ' ' + (tool.aliases || []).join(' '))
    .toLowerCase().indexOf(concept) > -1);
  assert.ok(clash.length === 0, 'concept already present: ' + concept + ' -> ' + clash.map((t) => t.slug));
}

// ---- The record is complete and conservative.
assert.equal(record.category, 'Networking');
assert.equal(record.subcategory, 'Planning');
assert.equal(record.listed, true);
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.ok(record.guidance && /round-trip/.test(record.guidance), 'the guidance names the limit');
assert.ok(record.method && record.method.length > 400, 'the method is documented');
assert.ok(!('testCaseCount' in record), 'testCaseCount belongs to tool-meta');
assert.ok(record.sources.length >= 2 && record.sources.every((source) => /^https:\/\//.test(source.url)),
  'both sources are cited');

// ---- Page contract: shared assets, labelled controls, no storage or network.
const markupIds = [...html.matchAll(/\sid="([^"]+)"/g)].map((match) => match[1]);
assert.equal(new Set(markupIds).size, markupIds.length, 'no duplicate element ids');
const requestedIds = [...html.matchAll(/getElementById\(['"]([^'"]+)['"]\)/g)].map((match) => match[1]);
assert.ok(requestedIds.length >= 10, 'the page looks up its controls');
for (const id of requestedIds) assert.ok(markupIds.includes(id), 'script looks up a missing element id: ' + id);
for (const field of ['in-local-tx', 'in-local-rx', 'in-local-mult', 'in-remote-tx', 'in-remote-rx',
  'in-remote-mult', 'in-mode']) {
  assert.ok(new RegExp(`<label for="${field}"`).test(html), 'labelled control: ' + field);
  assert.ok(new RegExp(`id="${field}"`).test(html), 'present control: ' + field);
}
assert.ok(/aria-live="polite"/.test(html), 'results are announced');
assert.ok(/role="alert"/.test(html), 'errors are announced');
assert.ok(/\/assets\/style\.css/.test(html), 'shared stylesheet');
assert.ok(/\/assets\/theme-init\.js/.test(html) && /\/assets\/app\.js/.test(html), 'shared scripts');
assert.ok(/<main\b/.test(html) && /<h1>/.test(html), 'landmark and heading');
assert.ok(/min-height:44px/.test(html), 'controls keep a touch-sized target');
assert.ok(/focus-visible/.test(html), 'keyboard focus is visible');
assert.ok(/overflow-wrap:anywhere/.test(html), 'long values wrap instead of clipping');
assert.ok(/max-width:none/.test(html), 'the shared 720 px input cap is lifted');
assert.ok(!/class="back"/.test(html), 'the shell injects the breadcrumb, so no page back link');
assert.ok(!/fetch\s*\(|XMLHttpRequest|localStorage|sessionStorage|indexedDB|sendBeacon|new Function|eval\s*\(/.test(html),
  'no network, storage or dynamic evaluation');
assert.ok(!/https?:\/\//.test(html), 'no external URLs');
assert.ok(!/<img\b|<iframe\b|@import/.test(html), 'no foreign assets');
assert.ok(!/[^\x00-\x7F]/.test(html), 'the page source stays ASCII');

console.log('bfd timer negotiator: ' + record.testCases.length + ' catalog cases ('
  + counts.golden + ' golden, ' + counts.boundary + ' boundary, ' + counts.validation + ' validation), '
  + checked + ' replayed fields, ' + sweep + ' grid points and the common-interval ladder pass');
