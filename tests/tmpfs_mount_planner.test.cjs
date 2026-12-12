/* tmpfs size and inode planner: replays every catalog case, recomputes the
   kernel defaults and page rounding independently, checks the warning
   branches, the refusals and the offline page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'tmpfs-mount-planner';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* tmpfs-core:start */';
const endMarker = '/* tmpfs-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\.|navigator\.|fetch\(|localStorage|XMLHttpRequest/.test(core),
  'the core stays free of DOM, storage and network access');

const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = TmpfsCore;', sandbox);
const C = sandbox.module.exports;

const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
assert.equal(catalog.tools.length, 2914, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2652, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'System').length, 74, 'System count');
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record exists');
assert.equal(record.category, 'System');
assert.equal(record.listed, true);
assert.equal(record.risk, 'low');
assert.equal(record.sources.length, 1);
assert.equal(record.sources[0].url, 'https://man7.org/linux/man-pages/man5/tmpfs.5.html');
assert.ok(record.testCases.length >= 24, 'at least 24 catalog cases');
assert.ok(record.method.includes('size=50%') && record.method.includes('nr_inodes'),
  'the method states the documented defaults');

// ---- Replay every catalog case against the page core.
const planOf = (input) => C.plan(Object.assign({
  ramGiB: '16', pageKiB: '4', sizeMode: 'percent', size: '50', files: '0',
  avgKiB: '1', inodes: '', mode: '1777', mountPoint: '/tmp'
}, input));

for (const testCase of record.testCases) {
  if (testCase.kind === 'validation') {
    assert.throws(() => planOf(testCase.input), new RegExp(testCase.expectedError.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')),
      `${testCase.name} is refused`);
    continue;
  }
  const result = planOf(testCase.input);
  for (const [key, expected] of Object.entries(testCase.expected)) {
    if (key === 'warningCount') {
      assert.equal(result.warnings.length, expected, `${testCase.name}: warning count`);
    } else if (key === 'warningIncludes') {
      assert.ok(result.warnings.some((text) => text.includes(expected)),
        `${testCase.name}: a warning mentions ${expected}`);
    } else if (key === 'sizeBytesIsPageMultiple') {
      assert.equal(result.sizeBytes % result.pageBytes === 0, expected,
        `${testCase.name}: whole pages`);
    } else if (Array.isArray(expected)) {
      assert.deepEqual(Array.from(result[key]), expected, `${testCase.name}: ${key}`);
    } else {
      assert.deepEqual(result[key], expected, `${testCase.name}: ${key}`);
    }
  }
}

// ---- Independent recomputation of the documented defaults.
const GIB = 1073741824;
const pageBytes = (kiB) => kiB * 1024;
for (const ram of [1, 2, 4, 8, 16, 64, 512]) {
  for (const kiB of [4, 16, 64]) {
    const pages = Math.floor(ram * GIB / pageBytes(kiB));
    const d = C.defaults(ram, kiB);
    assert.equal(d.pages, pages, `pages for ${ram} GiB / ${kiB} KiB`);
    assert.equal(d.inodes, Math.floor(pages / 2), `inodes for ${ram} GiB / ${kiB} KiB`);
    assert.equal(d.sizeBytes, ram * GIB / 2, `default size for ${ram} GiB`);
    assert.equal(d.ramBytes, ram * GIB);
  }
}

// ---- The kernel rounds size up to whole pages.
assert.equal(C.roundToPage(4096, 4096), 4096);
assert.equal(C.roundToPage(4097, 4096), 8192);
assert.equal(C.roundToPage(1, 65536), 65536);
assert.equal(C.roundToPage(65537, 65536), 131072);

// ---- A percentage is applied to physical RAM, then rounded to pages.
for (const percent of [1, 10, 33, 50, 75, 100]) {
  const raw = 16 * GIB * percent / 100;
  const expected = Math.ceil(raw / 4096) * 4096;
  assert.equal(planOf({ size: String(percent) }).sizeBytes, expected,
    `${percent}% of 16 GiB rounds to whole pages`);
}

// ---- A fixed size keeps its exact MiB or KiB form.
assert.equal(C.sizeOption(1024 * 1048576), '1024m');
assert.equal(C.sizeOption(1536 * 1024), '1536k');
assert.equal(planOf({ sizeMode: 'mib', size: '1536' }).sizeForm, '1536m');

// ---- Each file's data is page-rounded before it is multiplied.
assert.equal(planOf({ files: '10', avgKiB: '1' }).perFileBytes, 4096);
assert.equal(planOf({ files: '10', avgKiB: '5' }).perFileBytes, 8192);
assert.equal(planOf({ files: '10', avgKiB: '5', pageKiB: '64' }).perFileBytes, 65536);
assert.equal(planOf({ files: '7', avgKiB: '5' }).dataBytes, 7 * 8192);

// ---- Utilisation grows with the file population and headroom shrinks.
let previous = -Infinity;
for (const files of [0, 1000, 100000, 500000]) {
  const r = planOf({ files: String(files), avgKiB: '4' });
  assert.ok(r.utilization >= previous, `utilisation rises at ${files} files`);
  assert.equal(r.inodeHeadroom, r.defaultInodes - files);
  previous = r.utilization;
}

// ---- nr_inodes 0 means no limit, and a manual limit is echoed exactly.
const unlimited = planOf({ inodes: '0', files: '999999' });
assert.equal(unlimited.inodesLimited, false);
assert.equal(unlimited.inodeHeadroom, null);
assert.equal(unlimited.inodeFits, true);
assert.ok(unlimited.mountOptions.includes('nr_inodes=0'));
assert.equal(planOf({ inodes: '12345' }).mountOptions, 'size=50%,nr_inodes=12345,mode=1777');

// ---- The mount point and mode reach the option string unchanged.
assert.equal(planOf({ mountPoint: '/run/build', mode: '0755' }).mountOptions,
  'size=50%,nr_inodes=2097152,mode=0755');

// ---- A zero-byte plan is impossible: percentages below 1 are refused, so the
// utilisation figure never divides by zero.
assert.ok(!planOf({ size: '1' }).warnings.some((text) => text.includes('ENOSPC')));

// ---- Warning branches are mutually consistent.
const shortInodes = planOf({ inodes: '10', files: '100' });
assert.equal(shortInodes.inodeFits, false);
assert.equal(shortInodes.warnings.length, 1);
const bigSize = planOf({ sizeMode: 'mib', size: '32768' });
assert.ok(bigSize.warnings.some((text) => text.includes('exceeds physical RAM')));
assert.ok(!bigSize.warnings.some((text) => text.includes('above the kernel')));

// ---- The page contract: self-contained, labelled and live.
assert.ok(html.includes('<form id="plan-form"'));
assert.ok(html.includes('aria-live="polite"'));
assert.ok(html.includes('role="alert"'));
assert.ok(!/\bon[a-z]+=/.test(html), 'no inline event handlers');
assert.ok(!/(?:src|href)="https?:/.test(html), 'no remote resources');
assert.ok(html.includes('<title>tmpfs Size &amp; Inode Planner'));
assert.ok(html.includes('name="description"'));
const labels = html.match(/<label class="f" for="[^"]+">/g) || [];
assert.equal(labels.length, 9, 'nine labelled controls');
for (const id of ['in-ram', 'in-page', 'in-point', 'in-size-mode', 'in-size', 'in-mode',
  'in-files', 'in-avg', 'in-inodes']) {
  assert.ok(html.includes(`id="${id}"`), `control ${id} exists`);
}
