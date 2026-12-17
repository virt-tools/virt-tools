/* Regression checks for the Kernel Command Line Builder: the catalog cases, the
   argument split, the documented shapes, the advisories, the tidy-up round trip
   and the page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'kernel-cmdline-builder';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const start = html.indexOf('/* kcmdline-core:start */');
const end = html.indexOf('/* kcmdline-core:end */');
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + '/* kcmdline-core:end */'.length);
assert.ok(!/document\.|window\.|fetch\(|localStorage|XMLHttpRequest/.test(core),
  'the core stays free of DOM, storage and network access');

const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = KernelCmdlineCore;', sandbox);
const C = sandbox.module.exports;

const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record missing');
assert.equal(record.name, 'Kernel Command Line Builder');
assert.equal(record.category, 'System', 'category');
assert.equal(record.subcategory, 'Analysis & validation', 'subcategory');
assert.equal(record.risk, 'low', 'risk');
assert.equal(record.maturity, 'draft');
assert.equal(record.reviewedAt, null);
assert.equal(record.listed, true);
assert.equal(record.legacyCategory, null);
assert.equal(new Set(record.tags).size, record.tags.length, 'duplicate tags');
assert.equal(new Set(record.aliases).size, record.aliases.length, 'duplicate aliases');
assert.ok(record.method.length > 1000, 'method documents the model and its limits');
for (const phrase of ['lone double dash', 'environment variable', 'rd. prefix', 'module',
  'mitigations=off', 'pcie_aspm=force', '0 to 7', 'attack-vector', 'unlisted', 'curated subset']) {
  assert.ok(record.method.includes(phrase), 'method names ' + phrase);
}
assert.ok(!/bearer|feedback/i.test(JSON.stringify(record)), 'no feedback identifiers');
assert.equal(record.sources.length, 3, 'three cited sources');
assert.deepEqual(record.sources.map((source) => source.url), [
  'https://www.kernel.org/doc/html/latest/admin-guide/kernel-parameters.html',
  'https://man7.org/linux/man-pages/man7/kernel-command-line.7.html',
  'https://man7.org/linux/man-pages/man7/bootparam.7.html'
]);
for (const source of record.sources) {
  assert.ok(source.title.length > 80, 'each source title says what it supports');
}
assert.equal(record.testCases.filter((testCase) => testCase.kind === 'golden').length, 10);
assert.equal(record.testCases.filter((testCase) => testCase.kind === 'validation').length, 11);

// ---- Uniqueness: one record, one page, and nothing else claims the capability.
assert.equal(catalog.tools.filter((tool) => tool.slug === slug).length, 1);
assert.equal(catalog.tools.filter((tool) => tool.name === record.name).length, 1);
const rivals = catalog.tools.filter((tool) => /kernel command line|kernel cmdline|cmdline|boot parameter|kernel-parameters|grub/i.test(
  [tool.slug, tool.name, tool.description, (tool.tags || []).join(' '), (tool.aliases || []).join(' ')].join(' ')));
assert.deepEqual(rivals.map((tool) => tool.slug), [slug], 'only the new record reads kernel boot parameters');
assert.equal(fs.readdirSync(path.join(root, 'frontend/tools')).filter((name) => name === slug).length, 1);

// ---- Catalog totals and the System count.
assert.equal(catalog.tools.length, 3030, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed !== false).length, 2768, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'System').length, 79, 'System count');

// ---- The catalog cases.
for (const testCase of record.testCases) {
  const label = testCase.name;
  if (testCase.expected.error) {
    assert.throws(
      () => C.analyze(testCase.input.line),
      (error) => {
        assert.equal(error.message, testCase.expected.error, `${label}: wrong refusal`);
        return true;
      },
      `${label}: expected a refusal`
    );
    continue;
  }
  const result = C.analyze(testCase.input.line);
  const want = testCase.expected;
  const map = { kernel: 'kernel', systemd: 'systemd', module: 'module', initrd: 'initrd', init: 'init', after: 'after' };
  for (const key of Object.keys(map)) {
    if (want[key] !== undefined) assert.equal(result.counts[key], want[key], `${label}: ${key} count`);
  }
  for (const key of ['parameters', 'invalid', 'unlisted', 'characters']) {
    if (want[key] !== undefined) assert.equal(result[key], want[key], `${label}: ${key}`);
  }
  if (want.warnings !== undefined) assert.equal(result.warnings.length, want.warnings, `${label}: advisories`);
  if (want.cleaned !== undefined) assert.equal(result.cleaned, want.cleaned, `${label}: tidied line`);
}

// ---- Every documented parameter carries a meaning, and the shapes hold.
const names = Object.keys(C.PARAMS);
assert.equal(names.length, 38, 'the curated table holds 38 options');
for (const name of names) {
  const spec = C.PARAMS[name];
  assert.ok(typeof spec.m === 'string' && spec.m.length > 20, `${name}: meaning`);
  assert.ok(spec.c === 'kernel' || spec.c === 'systemd', `${name}: origin`);
  if (spec.v === 'enum') {
    assert.ok(Array.isArray(spec.e) && spec.e.length >= 1, `${name}: enumerated values`);
    assert.equal(new Set(spec.e).size, spec.e.length, `${name}: duplicate values`);
    assert.equal(C.checkValue(name, spec, spec.e[0]), null, `${name}: first value accepted`);
    if (spec.dv) assert.ok(spec.e.includes(spec.dv), `${name}: default is a documented value`);
    if (!spec.extra) assert.notEqual(C.checkValue(name, spec, 'zzz-not-a-value'), null, `${name}: bogus value refused`);
  }
  if (spec.v === 'none') {
    assert.equal(C.checkValue(name, spec, null), null, `${name}: flag accepted`);
    assert.notEqual(C.checkValue(name, spec, 'x'), null, `${name}: flag with a value refused`);
  }
  if (spec.v === 'path') {
    assert.equal(C.checkValue(name, spec, '/sbin/init'), null, `${name}: absolute path accepted`);
    assert.notEqual(C.checkValue(name, spec, 'sbin/init'), null, `${name}: relative path refused`);
  }
  if (spec.v === 'int') {
    assert.equal(C.checkValue(name, spec, '0'), null, `${name}: zero accepted`);
    assert.notEqual(C.checkValue(name, spec, '1.5'), null, `${name}: fraction refused`);
    assert.notEqual(C.checkValue(name, spec, ''), null, `${name}: empty value refused`);
    if (spec.max !== undefined) assert.notEqual(C.checkValue(name, spec, String(spec.max + 1)), null, `${name}: above the maximum refused`);
    if (spec.min !== undefined && spec.min <= 0) assert.notEqual(C.checkValue(name, spec, String(spec.min - 1)), null, `${name}: below the minimum refused`);
  }
}
assert.equal(C.checkValue('loglevel', C.PARAMS.loglevel, '7'), null, 'loglevel 7 is the debug level');
assert.notEqual(C.checkValue('loglevel', C.PARAMS.loglevel, '8'), null, 'loglevel stops at 7');
assert.equal(C.checkValue('isolcpus', C.PARAMS.isolcpus, '2,4-6'), null, 'a cpu list');
assert.equal(C.checkValue('isolcpus', C.PARAMS.isolcpus, 'nohz,2-3'), null, 'a flagged cpu list');
assert.notEqual(C.checkValue('isolcpus', C.PARAMS.isolcpus, '2,,4'), null, 'a broken cpu list');
assert.equal(C.checkValue('module_blacklist', C.PARAMS.module_blacklist, 'pcspkr,snd_pcsp'), null, 'a module list');
assert.notEqual(C.checkValue('module_blacklist', C.PARAMS.module_blacklist, 'pcspkr, snd_pcsp'), null, 'a list with a space');
assert.equal(C.checkValue('nosmt', C.PARAMS.nosmt, null), null, 'nosmt alone');
assert.notEqual(C.checkValue('nosmt', C.PARAMS.nosmt, 'true'), null, 'nosmt only takes force');
assert.equal(C.checkValue('mitigations', C.PARAMS.mitigations, 'newthing=off'), null, 'attack-vector controls are not called wrong');

// ---- The argument split and the fallback to init.
const split = C.analyze('ro splash -- single');
assert.equal(split.counts.kernel, 1, 'kernel options before the separator');
assert.equal(split.counts.init, 1, 'splash falls through to init');
assert.equal(split.counts.after, 1, 'one argument after the separator');
assert.deepEqual(Array.from(split.rows.map((row) => row.read)), ['Kernel option', 'Passed to init', 'Separator', 'Argument to init']);
assert.equal(split.rows[0].what, C.PARAMS.ro.m, 'a known option carries its meaning');
assert.match(split.rows[1].what, /environment variable/, 'an unknown name explains the fallback');
assert.match(split.rows[3].what, /stops parsing/, 'the separator explains the stop');
const dotted = C.analyze('i915.enable_guc=2 rd.break');
assert.equal(dotted.rows[0].kind, 'module', 'a dotted name is a module parameter');
assert.equal(dotted.rows[1].kind, 'initrd', 'an rd. name belongs to the initramfs');

// ---- Advisories fire on the values they describe and never on a clean line.
const advisory = (line) => C.analyze(line).warnings;
assert.equal(advisory('mitigations=auto').length, 0, 'mitigations=auto is silent');
assert.equal(advisory('iommu=pt').length, 0, 'iommu=pt is silent');
assert.equal(advisory('pcie_aspm=off').length, 0, 'pcie_aspm=off is silent');
assert.match(advisory('mitigations=off')[0], /exposed to the CPU vulnerabilities/, 'mitigations=off is named');
assert.match(advisory('iommu=off')[0], /IOMMU uninitialised/, 'iommu=off is named');
assert.match(advisory('pcie_aspm=force')[0], /lock a machine up/, 'pcie_aspm=force is named');
assert.match(advisory('nowatchdog')[0], /lockup detectors/, 'nowatchdog is named');
assert.match(advisory('nokaslr')[0], /address space layout randomisation/, 'nokaslr is named');
assert.match(advisory('quiet debug').join(' '), /opposite directions/, 'quiet and debug disagree');
assert.match(advisory('quiet ignore_loglevel').join(' '), /opposite directions/, 'quiet and ignore_loglevel disagree');
assert.match(advisory('maxcpus=0').join(' '), /same as nosmp/, 'maxcpus=0 is the same as nosmp');
const twice = advisory('root=/dev/sda1 root=/dev/sdb1');
assert.equal(twice.length, 1, 'one duplicate note');
assert.match(twice[0], /more than once/, 'the duplicate is named');

// ---- Nothing is dropped or reordered by the tidy-up.
const messy = '  root=/dev/sda1   ro    quiet  ';
const tidy = C.analyze(messy);
assert.equal(tidy.cleaned, 'root=/dev/sda1 ro quiet', 'spacing is normalised');
assert.equal(tidy.parameters, 3, 'the arguments survive');
const dupes = C.analyze('root=/dev/sda1 root=/dev/sdb1');
assert.equal(dupes.cleaned, 'root=/dev/sda1 root=/dev/sdb1', 'duplicates are kept, not collapsed');
assert.equal(dupes.counts.kernel, 2, 'both duplicates are counted');

// ---- Quoting round trip: what the page prints is what it reads back.
let seed = 20261215;
const random = () => {
  seed = (seed * 1103515245 + 12345) % 2147483648;
  return seed / 2147483648;
};
const pool = ['ro', 'quiet', 'root=/dev/sda1', 'systemd.unit=multi-user.target', 'i915.enable_guc=2',
  'rd.break', 'splash', 'mitigations=off', 'isolcpus=2,4-6', 'say"hi', "it's", 'a b c', 'back\\slash', '--'];
for (let probe = 0; probe < 200; probe += 1){
  const count = 1 + Math.floor(random() * 5);
  const tokens = Array.from({ length: count }, () => pool[Math.floor(random() * pool.length)]);
  const line = tokens.map((token) => C.quoteToken(token)).join(' ');
  const back = C.tokenize(line);
  assert.deepEqual(Array.from(back), tokens, `round trip: ${line}`);
  const result = C.analyze(line);
  const total = result.counts.kernel + result.counts.systemd + result.counts.module +
    result.counts.initrd + result.counts.init + result.counts.after;
  const others = result.rows.filter((row) => row.kind === 'sep' || row.kind === 'empty').length;
  assert.equal(total + others, result.rows.length, `every token is accounted for: ${line}`);
}

// ---- Refusals that are not about a single value.
assert.throws(() => C.analyze(''), /Enter a kernel command line to check\./, 'an empty line is refused');
assert.throws(() => C.analyze('   \t '), /Enter a kernel command line to check\./, 'whitespace is refused');
assert.throws(() => C.analyze('ro quiet="oops'), /A quote is never closed/, 'an open quote is refused');
assert.throws(() => C.analyze("ro 'oops"), /single quote/, 'the refusal names the quote');

// ---- The page's own starting point.
const baseline = C.analyze(html.match(/<textarea[^>]*>([^<]*)<\/textarea>/)[1]);
assert.equal(baseline.parameters, 7, 'seven parameters in the example');
assert.equal(baseline.invalid, 0, 'the example has no invalid value');
assert.equal(baseline.warnings.length, 0, 'the example has nothing to warn about');
assert.equal(baseline.cleaned, 'root=/dev/nvme0n1p2 ro quiet splash intel_iommu=on iommu=pt mitigations=auto,nosmt');

// ---- Page contract: one h1, labelled controls, a live result and no remote assets.
assert.equal((html.match(/<h1>/g) || []).length, 1, 'one h1');
for (const id of ['cmdline', 'add-name', 'add-value']) {
  assert.ok(html.includes(`id="${id}"`), `control ${id} exists`);
  assert.ok(new RegExp(`<label for="${id}">`).test(html), `label for ${id}`);
}
assert.ok(/id="cmd-out"[^>]*aria-live="polite"/.test(html), 'the result is announced');
assert.ok(/id="cmd-err" role="alert"/.test(html), 'the error is an alert');
assert.ok(html.includes('min-height:46px'), 'controls keep a 44 px touch target');
assert.ok(html.includes('[hidden]{display:none !important}'), 'the empty table stays hidden on small screens');
assert.ok(!/https?:\/\/(?!www\.w3\.org\/2000\/svg)/.test(html), 'no remote assets or links in the page');
assert.ok(html.includes('<script src="/assets/app.js"></script>'), 'the shared shell loads');
assert.ok(!/onclick=/.test(html), 'no inline event handlers');
assert.ok(!/class="back"|Back to all tools/.test(html), 'the shell owns the back link');
assert.ok(html.includes('<meta name="description"'), 'the page is described');
assert.ok(/<table class="ref" id="cmd-table" hidden>/.test(html), 'the parameter table starts empty');
assert.ok(/<button type="button" id="add">/.test(html), 'the add button declares its type');
