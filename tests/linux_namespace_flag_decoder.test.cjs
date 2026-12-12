/* Linux namespace flag decoder: an independent bit table and decoder, the
   single-bit and combined sweeps, the refusals, the catalog cases, the
   uniqueness guards and the page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'linux-namespace-flag-decoder';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record exists');

const startMarker = '/* nsflags-core:start */';
const endMarker = '/* nsflags-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(core), 'the core stays free of DOM access');
const sandbox = { BigInt, Math, Number, String, Object, JSON, RegExp, Array, Error, module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = NsFlagsCore;', sandbox);
const C = sandbox.module.exports;

const plain = (value) => JSON.parse(JSON.stringify(value));
const run = (flags) => plain(C.decode(flags));
const failure = (flags) => {
  try { run(flags); } catch (error) { return error.message; }
  return null;
};
const pick = (object, dotted) => dotted.split('.').reduce((value, key) => (value == null ? value : value[key]), object);

// ---- Exported contract.
assert.deepEqual(Object.keys(C).sort(),
  ['LIMITS', 'MESSAGES', 'NAMESPACE_FLAGS', 'PROCESS_FLAGS', 'SAMPLE', 'SIGNALS', 'decode', 'group', 'hex', 'parse']);
assert.equal(C.SAMPLE, '0x7e020000');
assert.equal(C.LIMITS.maxLength, 240);

// ---- The flag table, written independently from the kernel's linux/sched.h.
const NS = [
  ['CLONE_NEWTIME', 0x00000080n, 'Time', '--time'],
  ['CLONE_NEWNS', 0x00020000n, 'Mount', '--mount'],
  ['CLONE_NEWCGROUP', 0x02000000n, 'Cgroup', '--cgroup'],
  ['CLONE_NEWUTS', 0x04000000n, 'UTS', '--uts'],
  ['CLONE_NEWIPC', 0x08000000n, 'IPC', '--ipc'],
  ['CLONE_NEWUSER', 0x10000000n, 'User', '--user'],
  ['CLONE_NEWPID', 0x20000000n, 'PID', '--pid'],
  ['CLONE_NEWNET', 0x40000000n, 'Network', '--net']
];
const PROC = [
  ['CLONE_VM', 0x00000100n], ['CLONE_FS', 0x00000200n], ['CLONE_FILES', 0x00000400n],
  ['CLONE_SIGHAND', 0x00000800n], ['CLONE_PIDFD', 0x00001000n], ['CLONE_PTRACE', 0x00002000n],
  ['CLONE_VFORK', 0x00004000n], ['CLONE_PARENT', 0x00008000n], ['CLONE_THREAD', 0x00010000n],
  ['CLONE_SYSVSEM', 0x00040000n], ['CLONE_SETTLS', 0x00080000n], ['CLONE_PARENT_SETTID', 0x00100000n],
  ['CLONE_CHILD_CLEARTID', 0x00200000n], ['CLONE_DETACHED', 0x00400000n], ['CLONE_UNTRACED', 0x00800000n],
  ['CLONE_CHILD_SETTID', 0x01000000n], ['CLONE_IO', 0x80000000n],
  ['CLONE_CLEAR_SIGHAND', 0x100000000n], ['CLONE_INTO_CGROUP', 0x200000000n]
];
// The published values must also be the ones the page ships.
assert.equal(C.NAMESPACE_FLAGS.length, NS.length);
assert.equal(C.PROCESS_FLAGS.length, PROC.length);
NS.forEach((row, index) => {
  const flag = C.NAMESPACE_FLAGS[index];
  assert.equal(flag.name, row[0]);
  assert.equal(String(BigInt(flag.bit)), String(row[1]), 'namespace bit for ' + row[0]);
  assert.equal(flag.namespace, row[2]);
  assert.equal(flag.option, row[3]);
});
PROC.forEach((row, index) => {
  const flag = C.PROCESS_FLAGS[index];
  assert.equal(flag.name, row[0]);
  assert.equal(String(BigInt(flag.bit)), String(row[1]), 'process bit for ' + row[0]);
});
assert.equal(new Set(NS.concat(PROC).map((row) => String(row[1]))).size, 27, 'every published bit is distinct');
assert.equal(NS.concat(PROC).length, 27);

function model(value) {
  const names = NS.filter((row) => (value & row[1]) !== 0n).map((row) => row[0]);
  const flags = PROC.filter((row) => (value & row[1]) !== 0n).map((row) => row[0]);
  const low = Number(value & 0xffn);
  const timeBit = (low & 0x80) !== 0;
  const signal = timeBit ? low & 0x7f : low;
  const known = NS.concat(PROC).reduce((mask, row) => mask | row[1], 0n);
  const spare = value & ~known & ~0xffn;
  return { namespaces: names, process: flags, signal: signal > 0 ? signal : 0, spare };
}

// ---- Single-bit sweep: every one of the 64 bits decodes to its own entry.
for (let bit = 0; bit < 64; bit += 1) {
  const value = 1n << BigInt(bit);
  const expected = model(value);
  const actual = run('0x' + value.toString(16));
  assert.deepEqual(actual.namespaces.map((flag) => flag.name), expected.namespaces, 'namespaces at bit ' + bit);
  assert.deepEqual(actual.process.map((flag) => flag.name), expected.process, 'process flags at bit ' + bit);
  if (bit === 7) {
    assert.equal(actual.signal, null, '0x80 is CLONE_NEWTIME, not signal 128');
  } else if (bit < 7 || bit === 6) {
    assert.equal(actual.signal.number, expected.signal, 'signal at bit ' + bit);
  } else {
    assert.equal(actual.signal, null, 'no signal above the low byte at bit ' + bit);
  }
  const unknown = actual.unknownBits.reduce((sum, bit) => sum | BigInt(bit), 0n);
  assert.equal(unknown, expected.spare, 'unknown bits at bit ' + bit);
}

// ---- Deterministic combined sweep against the independent model.
let state = 0x9e3779b97f4a7c15n;
const mask64 = 0xffffffffffffffffn;
for (let step = 0; step < 240; step += 1) {
  state = (state * 6364136223846793005n + 1442695040888963407n) & mask64;
  const value = state & (step % 3 === 0 ? 0x7fffffffn : mask64);
  const expected = model(value);
  const actual = run('0x' + value.toString(16));
  assert.deepEqual(actual.namespaces.map((flag) => flag.name), expected.namespaces);
  assert.deepEqual(actual.process.map((flag) => flag.name), expected.process);
  assert.equal(actual.value, '0x' + value.toString(16).padStart(16, '0'), 'value formatting');
  assert.equal(actual.decimal, value.toString(10), 'decimal formatting');
  const unknown = actual.unknownBits.reduce((sum, bit) => sum | BigInt(bit), 0n);
  assert.equal(unknown, expected.spare, 'unknown bits at step ' + step);
  if (expected.signal === 0) assert.equal(actual.signal, null);
  else assert.equal(actual.signal.number, expected.signal);
}

// ---- Name input: prefix optional, separators interchangeable, order free.
const named = run('newnet,newipc newuts|CLONE_NEWNS+CLONE_NEWUSER');
assert.equal(named.value, '0x000000005c020000');
assert.deepEqual(named.namespaces.map((flag) => flag.name),
  ['CLONE_NEWNS', 'CLONE_NEWUTS', 'CLONE_NEWIPC', 'CLONE_NEWUSER', 'CLONE_NEWNET']);
assert.equal(named.signal, null, 'a name list carries no signal byte');
assert.equal(named.command, 'unshare --mount --uts --ipc --net --user');
assert.deepEqual(run('clone_newpid').namespaces.map((flag) => flag.name), ['CLONE_NEWPID']);
assert.deepEqual(run('CLONE_VM CLONE_VM').process.map((flag) => flag.name), ['CLONE_VM']);

// ---- The kernel's refusals, each pinned to one flag combination.
const refusal = (flags, fragment) => {
  const notes = run(flags).notes.filter((note) => note.level === 'err').map((note) => note.text).join(' ');
  assert.ok(notes.indexOf(fragment) > -1, flags + ' reports ' + fragment + ': ' + notes);
};
refusal('CLONE_NEWPID, CLONE_THREAD', 'CLONE_NEWPID cannot be combined with CLONE_THREAD');
refusal('CLONE_NEWUSER, CLONE_PARENT', 'CLONE_NEWUSER cannot be combined with CLONE_THREAD or CLONE_PARENT');
refusal('CLONE_NEWUSER, CLONE_FS', 'CLONE_NEWUSER cannot be combined with CLONE_FS');
refusal('CLONE_NEWNS, CLONE_FS', 'CLONE_NEWNS and CLONE_FS cannot be combined');
refusal('CLONE_NEWIPC, CLONE_SYSVSEM', 'CLONE_NEWIPC cannot be combined with CLONE_SYSVSEM');
refusal('CLONE_CLEAR_SIGHAND, CLONE_SIGHAND', 'CLONE_CLEAR_SIGHAND and CLONE_SIGHAND');
assert.equal(run('CLONE_THREAD, CLONE_SIGHAND, CLONE_VM').notes.filter((note) => note.level !== 'info').length, 0,
  'a complete thread flag set has no warning');
assert.ok(run('CLONE_VM').notes.filter((note) => note.level !== 'info').length === 0, 'CLONE_VM alone is clean');

// ---- The command is only offered when unshare(2) would accept the value.
assert.equal(run('0x7e020000').command, 'unshare --mount --uts --ipc --net --pid --fork --user --cgroup');
assert.equal(run('0x20000011').command, null, 'a non-zero signal byte is not an unshare flag word');
assert.equal(run('0x00000080').command, 'unshare --time');
assert.equal(run('0x00000000').command, null, 'no namespace, no command');
assert.equal(run('CLONE_VM').command, null, 'process flags alone make no namespace command');

// ---- Refusals and limits.
assert.equal(failure(''), C.MESSAGES.empty);
assert.equal(failure('   '), C.MESSAGES.empty);
assert.equal(failure('0xnothex'), C.MESSAGES.badNumber);
assert.equal(failure('0x'), C.MESSAGES.badNumber);
assert.equal(failure('0x1' + '0'.repeat(16)), C.MESSAGES.overflow);
assert.equal(failure('CLONE_NEWFOO'), C.MESSAGES.unknownName + 'CLONE_NEWFOO.');
assert.equal(failure('x'.repeat(241)), C.MESSAGES.tooLong);

// ---- Catalog cases.
let counts = { golden: 0, boundary: 0, validation: 0 };
let checked = 0;
for (const testCase of record.testCases) {
  counts[testCase.kind] += 1;
  const message = failure(testCase.input.flags);
  if (testCase.expectedError) {
    assert.equal(message, testCase.expectedError, testCase.name);
    continue;
  }
  assert.equal(message, null, testCase.name + ' should decode: ' + message);
  const result = run(testCase.input.flags);
  for (const [target, expected] of Object.entries(testCase.expected)) {
    const actual = pick(result, target);
    if (typeof expected === 'number' && typeof actual === 'number') {
      assert.ok(Math.abs(actual - expected) <= 1e-9 * Math.max(1, Math.abs(expected)),
        `${testCase.name}: ${target} ${actual} vs ${expected}`);
    } else {
      assert.deepEqual(actual, expected, `${testCase.name}: ${target}`);
    }
    checked += 1;
  }
}
assert.ok(counts.golden >= 5 && counts.boundary >= 4 && counts.validation >= 4, JSON.stringify(counts));

// ---- Counts the release ships.
assert.equal(catalog.tools.length, 2914, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2652, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'System').length, 74,
  'System count');

// ---- Uniqueness: no other record shares the slug, name, alias or tag.
const others = catalog.tools.filter((tool) => tool.slug !== slug);
const names = new Set(others.map((tool) => tool.name.toLowerCase()));
const aliases = new Set(others.flatMap((tool) => (tool.aliases || []).map((alias) => alias.toLowerCase())));
const tags = new Set(others.flatMap((tool) => tool.tags || []));
const slugs = new Set(others.map((tool) => tool.slug));
assert.ok(!slugs.has(slug));
assert.ok(!names.has(record.name.toLowerCase()));
for (const alias of record.aliases) assert.ok(!aliases.has(alias.toLowerCase()), 'alias reused: ' + alias);
const tagSets = new Set(others.map((tool) => (tool.tags || []).slice().sort().join('|')));
assert.ok(!tagSets.has(record.tags.slice().sort().join('|')), 'the tag set is reused');
const conversions = JSON.parse(fs.readFileSync(path.join(root, 'data/generated-conversion-tools.json'), 'utf8'));
const conversionText = JSON.stringify(conversions);
assert.ok(conversionText.indexOf(slug) === -1, 'not a conversion redirect');
const workbenches = JSON.parse(fs.readFileSync(path.join(root, 'data/formula-workbenches.json'), 'utf8'));
assert.ok(JSON.stringify(workbenches).indexOf(slug) === -1, 'not a formula workbench');
for (const concept of ['namespace flag', 'clone flag', 'unshare', 'clone3', 'namespaces']) {
  const clash = others.filter((tool) => (tool.slug + ' ' + tool.name + ' ' + (tool.aliases || []).join(' '))
    .toLowerCase().indexOf(concept) > -1);
  assert.ok(clash.length === 0, 'concept already present: ' + concept + ' -> ' + clash.map((t) => t.slug));
}

// ---- The record is complete and conservative.
assert.equal(record.category, 'System');
assert.equal(record.listed, true, 'the tool is public, so its sitemap entry is generated');
assert.ok(['low', 'moderate'].includes(record.risk), 'risk stays conservative');
assert.equal(record.maturity, 'draft');
assert.ok(record.method && record.method.length > 200, 'the method is documented');
assert.ok(record.sources.length >= 2 && record.sources.every((source) => /^https:\/\//.test(source.url)),
  'the published sources are cited');
assert.ok(record.testCases.length >= 12);

// ---- Page contract: shared assets, labelled controls, no storage or network.
const markupIds = [...html.matchAll(/\sid="([^"]+)"/g)].map((match) => match[1]);
assert.equal(new Set(markupIds).size, markupIds.length, 'no duplicate element ids');
const requestedIds = [...html.matchAll(/getElementById\(['"]([^'"]+)['"]\)/g)].map((match) => match[1]);
assert.ok(requestedIds.length >= 7, 'the page looks up its controls');
for (const id of requestedIds) assert.ok(markupIds.includes(id), 'script looks up a missing element id: ' + id);
assert.ok(/<label for="in-flags">/.test(html) && /<input id="in-flags"/.test(html), 'the flags field is labelled');
assert.ok(/aria-live="polite"/.test(html), 'results are announced');
assert.ok(/role="alert"/.test(html), 'errors are announced');
assert.ok(/\/assets\/style\.css/.test(html), 'shared stylesheet');
assert.ok(/\/assets\/theme-init\.js/.test(html) && /\/assets\/app\.js/.test(html), 'shared scripts');
assert.ok(/<main\b/.test(html) && /<h1>/.test(html), 'landmark and heading');
assert.ok(/min-height:44px/.test(html), 'controls keep a touch-sized target');
assert.ok(/focus-visible/.test(html), 'keyboard focus is visible');
assert.ok(/overflow-wrap:anywhere/.test(html), 'long values wrap instead of clipping');
assert.ok(/overflow-x:auto/.test(html), 'tables scroll on a narrow screen');
assert.ok(!/class="back"/.test(html), 'the shell injects the breadcrumb, so no page back link');
assert.ok(!/fetch\s*\(|XMLHttpRequest|localStorage|sessionStorage|indexedDB|sendBeacon|new Function|eval\s*\(/.test(html),
  'no network, storage or dynamic evaluation');
assert.ok(!/https?:\/\//.test(html), 'no external URLs');
assert.ok(!/<img\b|<iframe\b|@import/.test(html), 'no foreign assets');
assert.ok(!/[^\x00-\x7F]/.test(html), 'the page source stays ASCII');

console.log('linux namespace flag decoder: ' + record.testCases.length + ' catalog cases ('
  + counts.golden + ' golden, ' + counts.boundary + ' boundary, ' + counts.validation + ' validation), '
  + checked + ' replayed fields, 64 single-bit positions and 240 combined flag words pass');
