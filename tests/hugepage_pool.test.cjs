/* Hugepage pool planner: replays every catalog case, recomputes page counts and the reservation
   from bytes in an independent evaluation, checks rounding, the tight and gigantic-page advice,
   the refusals and the offline page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'hugepage-pool-planner';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* hugepage-pool-core:start */';
const endMarker = '/* hugepage-pool-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\.|navigator\.|fetch\(|localStorage|XMLHttpRequest/.test(core),
  'the core stays free of DOM, storage and network access');

const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = HugepagePoolCore;', sandbox);
const C = sandbox.module.exports;

const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const entry = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(entry, 'catalog record missing');
assert.equal(catalog.tools.length, 2684, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2423, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'System').length, 64, 'System count');
assert.equal(entry.category, 'System', 'category');
assert.equal(entry.subcategory, 'Planning', 'subcategory');
assert.equal(entry.risk, 'low', 'risk');
assert.equal(entry.maturity, 'draft', 'maturity');
assert.equal(entry.listed, true, 'listed');
assert.equal(entry.sources.length, 1, 'the kernel hugetlb page is cited');
assert.ok(entry.sources.every((source) => /^https:\/\/docs\.kernel\.org\//.test(source.url)), 'sources are kernel docs');
assert.ok(entry.testCases.length >= 20, `expected at least 20 cases, found ${entry.testCases.length}`);
for (const kind of ['golden', 'boundary', 'validation']) {
  assert.ok(entry.testCases.some((testCase) => testCase.kind === kind), `${kind} cases are pinned`);
}
assert.equal(new Set(catalog.tools.map((tool) => tool.slug)).size, catalog.tools.length,
  'no duplicate slugs');
assert.equal(catalog.tools.filter((tool) => tool.name === entry.name).length, 1, 'unique name');
const folded = new Set();
for (const tool of catalog.tools) {
  if (tool.slug === slug) continue;
  folded.add(tool.name.toLowerCase());
  for (const alias of tool.aliases || []) folded.add(alias.toLowerCase());
  for (const tag of tool.tags || []) folded.add(tag.toLowerCase());
}
assert.ok(!folded.has(entry.name.toLowerCase()), 'name collides');
for (const alias of entry.aliases) assert.ok(!folded.has(alias.toLowerCase()), `alias collides: ${alias}`);

const close = (actual, expected, message) => {
  assert.ok(Number.isFinite(actual), `${message}: not a finite number`);
  const tolerance = Math.max(1e-9, Math.abs(expected) * 1e-9);
  assert.ok(Math.abs(actual - expected) <= tolerance, `${message}: ${actual} vs ${expected}`);
};

// ---- An independent evaluation from bytes: a 2 MiB page is 2 * 1024 * 1024 bytes, a 1 GiB page
// is 1024 MiB, and 4 KiB pages need one PTE per 4096 bytes.
const MIB = 1024 * 1024;
const number = (raw) => Number(String(raw == null ? '' : raw).replace(',', '.'));
const halfUp = (value, places) => {
  const factor = 10 ** places;
  const rounded = Math.floor(value * factor + 0.5) / factor;
  return rounded === 0 ? 0 : rounded;
};

// ---- Catalog cases: every golden, boundary and refusal.
for (const testCase of entry.testCases) {
  const label = testCase.name;
  if (testCase.expected.error) {
    assert.throws(() => C.calculate(testCase.input), (error) => error.message === testCase.expected.error, label);
    continue;
  }
  const result = C.calculate(testCase.input);
  for (const [key, value] of Object.entries(testCase.expected)) {
    if (typeof value === 'string') {
      assert.equal(result[key], value, `${label}: ${key}`);
    } else {
      close(result[key], value, `${label}: ${key}`);
    }
  }
}

// ---- Every accepted case agrees with the byte-level evaluation.
for (const testCase of entry.testCases) {
  if (testCase.expected.error) continue;
  const label = testCase.name;
  const result = C.calculate(testCase.input);
  const ramMib = halfUp(number(testCase.input.ramGiB) * 1024, 2);
  const poolBytes = number(testCase.input.pool2Mib) * MIB;
  const pages2M = Math.ceil(poolBytes / (2 * MIB));
  const pages1G = number(testCase.input.pages1G);
  const reservedMib = pages2M * 2 + pages1G * 1024;
  const reservedBytes = reservedMib * MIB;
  close(result.pages2M, pages2M, `${label}: 2 MiB pages from bytes`);
  close(result.pages1G, pages1G, `${label}: 1 GiB pages`);
  close(result.reservedMib, reservedMib, `${label}: reserved MiB`);
  close(result.remainingMib, halfUp(ramMib - reservedMib, 2), `${label}: remaining MiB`);
  close(result.percent, halfUp(reservedMib / ramMib * 100, 1), `${label}: percent of RAM`);
  close(result.slackMib, halfUp(pages2M * 2 - number(testCase.input.pool2Mib), 2), `${label}: rounding slack`);
  close(result.entries4K, reservedBytes / 4096, `${label}: 4 KiB entries`);
  close(result.entriesMixed, pages2M + pages1G, `${label}: huge page entries`);
  close(result.pteBytes4K, reservedBytes / 4096 * 8, `${label}: 4 KiB page tables`);
  close(result.pteBytesMixed, (pages2M + pages1G) * 8, `${label}: huge page tables`);
  assert.equal(result.sysctl, `sysctl -w vm.nr_hugepages=${pages2M}`, `${label}: sysctl line`);
  assert.equal(result.warnings.length, (pages1G > 0 ? 1 : 0) + (ramMib - reservedMib < 2048 ? 1 : 0),
    `${label}: warnings follow the pool and the remaining RAM`);
}

// ---- A 1 GiB pool costs eight bytes of page table per gigabyte instead of two MiB.
const gib = C.calculate({ ramGiB: '256', pool2Mib: '0', pages1G: '1' });
assert.equal(gib.entries4K, 262144, 'one GiB of 4 KiB pages needs 262,144 entries');
assert.equal(gib.entriesMixed, 1, 'one 1 GiB page is one entry');
assert.equal(gib.pteBytes4K, 2097152, '4 KiB page tables take two MiB');
assert.equal(gib.pteBytesMixed, 8, 'a 1 GiB page takes eight bytes');
assert.equal(gib.pteSavedBytes, 2097144, 'the saving is the difference');

// ---- Rounding: a request that is not a whole number of pages rounds up, never down.
const slack = C.calculate({ ramGiB: '64', pool2Mib: '1001', pages1G: '0' });
assert.equal(slack.pages2M, 501, '1,001 MiB needs 501 pages');
assert.equal(slack.reservedMib, 1002, '501 pages reserve 1,002 MiB');
assert.equal(slack.slackMib, 1, 'one MiB of slack');
assert.equal(C.calculate({ ramGiB: '64', pool2Mib: '1.5', pages1G: '0' }).pages2M, 1,
  'a sub-page request still needs one page');

// ---- The remaining-RAM advice turns on below 2 GiB, so exactly 2 GiB is not warned.
const exactlyTwo = C.calculate({ ramGiB: '64', pool2Mib: '0', pages1G: '62' });
assert.equal(exactlyTwo.remainingMib, 2048, '2 GiB left');
assert.equal(exactlyTwo.warnings.length, 1, 'only the gigantic-page note');
assert.ok(!exactlyTwo.warnings.some((text) => /cannot be swapped out/.test(text)),
  '2 GiB left is not tight');
const tight = C.calculate({ ramGiB: '64', pool2Mib: '0', pages1G: '63' });
assert.equal(tight.remainingMib, 1024, '1 GiB left');
assert.equal(tight.warnings.length, 2, '1 GiB left is tight, with the gigantic-page note');
assert.ok(tight.warnings.some((text) => /cannot be swapped out/.test(text)),
  'the tight warning explains the reservation');
const gigantic = C.calculate({ ramGiB: '64', pool2Mib: '0', pages1G: '2' });
assert.ok(/default_hugepagesz=1G hugepagesz=1G hugepages=2/.test(gigantic.warnings[0]),
  'the 1 GiB page warning names the boot parameters');
assert.equal(gigantic.bootLine, 'default_hugepagesz=1G hugepagesz=1G hugepages=2', 'boot command line');

// ---- A pool equal to all of the RAM is allowed and reported as 100 %; one byte more is refused.
const full = C.calculate({ ramGiB: '16', pool2Mib: '16384', pages1G: '0' });
assert.equal(full.percent, 100, 'the whole RAM is reserved');
assert.equal(full.remainingMib, 0, 'nothing is left');
assert.equal(full.warnings.length, 1, 'nothing left is tight');
assert.throws(() => C.calculate({ ramGiB: '16', pool2Mib: '16384', pages1G: '1' }),
  /The pools reserve 17 GiB, more than the 16 GiB of RAM\./, 'more than the RAM is refused');

// ---- Refusals beyond the catalog cases.
assert.throws(() => C.calculate({ ramGiB: '0.4', pool2Mib: '2', pages1G: '0' }),
  /Physical RAM must be a number from 0.5 to 16,384 GiB\./, 'RAM below the minimum is refused');
assert.throws(() => C.calculate({ ramGiB: '64', pool2Mib: '0', pages1G: '8193' }),
  /The 1 GiB page count must be a whole number from 0 to 8,192\./, 'too many 1 GiB pages');
assert.throws(() => C.calculate({ ramGiB: '64', pool2Mib: '0', pages1G: '-2' }),
  /The 1 GiB page count must be a whole number from 0 to 8,192\./, 'a negative page count');
assert.throws(() => C.calculate({ ramGiB: '64', pool2Mib: '0', pages1G: '1e1' }),
  /The 1 GiB page count must be a whole number from 0 to 8,192\./, 'exponent notation is refused');
assert.throws(() => C.calculate({ ramGiB: '64', pool2Mib: '0', pages1G: '0' }),
  /Enter a 2 MiB pool size or a 1 GiB page count/, 'an empty plan is refused');
assert.throws(() => C.calculate({ ramGiB: '', pool2Mib: '8192', pages1G: '0' }),
  /Enter the system's physical RAM\./, 'the first blank field is named');

// ---- Comma decimals describe the same plan.
const comma = C.calculate({ ramGiB: '63,5', pool2Mib: '1024', pages1G: '0' });
const dot = C.calculate({ ramGiB: '63.5', pool2Mib: '1024', pages1G: '0' });
assert.equal(comma.percent, dot.percent, 'comma and dot decimals agree');
assert.equal(comma.pages2M, 512, 'a 1,024 MiB pool is 512 pages');

// ---- Formatting helpers.
assert.equal(C.fixed(12.5, 1), '12.5', 'one decimal');
assert.equal(C.fixed(56, 2), '56', 'trailing zeros are dropped');
assert.equal(C.group(2097152), '2,097,152', 'thousands are grouped');
assert.equal(C.memoryText(8192), '8 GiB', 'whole GiB');
assert.equal(C.memoryText(1002), '1002 MiB', 'MiB below a GiB');
assert.equal(C.bytesText(16777216), '16 MiB', 'large page tables in MiB');
assert.equal(C.bytesText(16416), '16.03 KiB', 'small page tables in KiB');
assert.equal(C.bytesText(8), '8 B', 'a single entry in bytes');
assert.equal(C.leftText(65532), '63.99 GiB', 'the remaining RAM never rounds up to the full amount');
assert.equal(C.leftText(57344), '56 GiB', 'exact GiB keep no decimals');
assert.equal(C.leftText(1024), '1 GiB', 'a whole GiB');
assert.equal(C.percentText(0, 4), '<0.1%', 'a tiny pool is not shown as nothing');
assert.equal(C.percentText(12.5, 8192), '12.5%', 'a normal share keeps one decimal');

// ---- Determinism.
const once = JSON.stringify(C.calculate({ ramGiB: '31.5', pool2Mib: '3072', pages1G: '2' }));
const twice = JSON.stringify(C.calculate({ ramGiB: '31.5', pool2Mib: '3072', pages1G: '2' }));
assert.equal(once, twice, 'deterministic result');

// ---- Page contract: one self-contained page, shared shell, no remote resources.
assert.ok(/<html lang="en">/.test(html), 'language declared');
assert.ok(html.includes('name="viewport"'), 'viewport declared');
assert.ok(html.includes('/assets/style.css'), 'shared stylesheet');
assert.ok(html.includes('<div id="site-header"></div>'), 'shared header mount');
assert.ok(html.includes('/assets/app.js'), 'shared app script');
assert.ok(/<main[\s>]/.test(html), 'main landmark');
assert.ok(/<h1[^>]*>Hugepage Pool Planner<\/h1>/.test(html), 'page heading');
assert.ok(!/<script[^>]+src="(?:https?:)?\/\//.test(html), 'no remote scripts');
assert.ok(!/fetch\(|XMLHttpRequest|localStorage/.test(html.slice(html.indexOf('<body>'))),
  'no network or storage in the page');
assert.ok(!/<form[^>]+action=/.test(html), 'the form does not post anywhere');
assert.ok(!/class="back"|All tools/.test(html), 'the shell owns the back link');
for (const id of ['in-ram', 'in-pool', 'in-pages', 'out', 'err', 'warn']) {
  assert.ok(html.includes(`id="${id}"`), `control ${id}`);
}
assert.ok(html.includes('aria-live="polite"'), 'results are announced');
assert.ok(html.includes('role="alert"'), 'errors are announced');

console.log('hugepage pool planner: all assertions passed');
